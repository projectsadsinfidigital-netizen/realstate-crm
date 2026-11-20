-- =====================================================================================
-- Reseller module – Phase 3: licence billing.
--
-- The platform bills resellers only (resellers bill their builders themselves). Everything
-- that decides money runs in the database:
--   reseller_billing_run()     daily (pg_cron + API scheduler), safe to repeat, catches up
--   reseller_issue_invoice()   one invoice per reseller per period, GST from platform settings
--   reseller_record_payment()  manual UPI / bank transfer: idempotent, UTR once, no overpayment
--   reseller_void_invoice()    unpaid invoices only
--   reseller_reactivate*()     automatic after payment (billing suspensions) / Super Admin
--   record_message_usage()     WhatsApp / SMS per message, billed on the next invoice
-- The acting user always comes from app.actor_user_id (set from the verified token).
--
-- Rollback: prisma/rollbacks/20261121000000_reseller_billing.down.sql
-- =====================================================================================
-- ------------------------------------------------------------------ schema additions
-- Why a reseller is suspended: BILLING (automatic, lifted when paid) or MANUAL (Super Admin).
ALTER TABLE "resellers" ADD COLUMN "suspension_kind" TEXT;
ALTER TABLE "resellers" ADD CONSTRAINT "resellers_suspension_kind_chk"
  CHECK (suspension_kind IS NULL OR suspension_kind IN ('BILLING', 'MANUAL'));

-- Gap-free invoice numbers per Indian financial year (April–March): RL/2026-27/00001.
CREATE TABLE "reseller_invoice_counters" (
    "fy_label" TEXT NOT NULL,
    "last_value" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "reseller_invoice_counters_pkey" PRIMARY KEY ("fy_label"),
    CONSTRAINT "reseller_invoice_counters_value_chk" CHECK (last_value >= 0)
);

-- WhatsApp / SMS messages sent for a company, billed per message on the reseller's next invoice.
CREATE TYPE "MessageChannel" AS ENUM ('WHATSAPP', 'SMS');
CREATE TABLE "message_usage" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "reseller_id" UUID,
    "channel" "MessageChannel" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unit_price" DECIMAL(12,4) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "reference" TEXT,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "invoice_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "message_usage_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "message_usage_amount_chk" CHECK (quantity > 0 AND unit_price >= 0 AND amount >= 0)
);
CREATE INDEX "message_usage_reseller_id_invoice_id_idx" ON "message_usage"("reseller_id", "invoice_id");
CREATE INDEX "message_usage_company_id_occurred_at_idx" ON "message_usage"("company_id", "occurred_at");
ALTER TABLE "message_usage" ADD CONSTRAINT "message_usage_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "message_usage" ADD CONSTRAINT "message_usage_reseller_id_fkey" FOREIGN KEY ("reseller_id") REFERENCES "resellers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "message_usage" ADD CONSTRAINT "message_usage_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "reseller_invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE public.reseller_invoice_counters ENABLE ROW LEVEL SECURITY;
CREATE POLICY platform_all ON public.reseller_invoice_counters AS PERMISSIVE FOR ALL TO app_api
  USING ((SELECT app_private.cross_tenant_allowed())) WITH CHECK ((SELECT app_private.cross_tenant_allowed()));

ALTER TABLE public.message_usage ENABLE ROW LEVEL SECURITY;
CREATE POLICY platform_all ON public.message_usage AS PERMISSIVE FOR ALL TO app_api
  USING ((SELECT app_private.cross_tenant_allowed())) WITH CHECK ((SELECT app_private.cross_tenant_allowed()));
CREATE POLICY tenant_read ON public.message_usage FOR SELECT TO app_api
  USING (company_id = (SELECT app_private.current_company_id()));
CREATE POLICY reseller_read ON public.message_usage FOR SELECT TO app_api
  USING (company_id IN (SELECT app_private.reseller_visible_company_ids()));
REVOKE DELETE ON public.message_usage FROM app_api;

-- Usage rows are append-only; only the invoice link is set, once.
CREATE OR REPLACE FUNCTION app_private.message_usage_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'APPEND_ONLY: message usage cannot be deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.invoice_id IS NOT NULL
     OR (NEW.id, NEW.company_id, NEW.reseller_id, NEW.channel, NEW.quantity, NEW.unit_price, NEW.amount, NEW.reference, NEW.occurred_at, NEW.created_at)
        IS DISTINCT FROM
        (OLD.id, OLD.company_id, OLD.reseller_id, OLD.channel, OLD.quantity, OLD.unit_price, OLD.amount, OLD.reference, OLD.occurred_at, OLD.created_at) THEN
    RAISE EXCEPTION 'APPEND_ONLY: billed message usage cannot be changed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER message_usage_guard BEFORE UPDATE OR DELETE ON public.message_usage
  FOR EACH ROW EXECUTE FUNCTION app_private.message_usage_guard();

-- The suspension reason kind is platform-managed like the other suspension fields.
CREATE OR REPLACE FUNCTION app_private.resellers_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  o record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.slug IS DISTINCT FROM OLD.slug AND NOT app_private.is_server_mode() THEN
      RAISE EXCEPTION 'RESELLER_LOCKED: the reseller address (slug) cannot be changed' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NOT app_private.is_platform_context() AND (
         NEW.status IS DISTINCT FROM OLD.status
      OR NEW.owner_reseller_user_id IS DISTINCT FROM OLD.owner_reseller_user_id
      OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
      OR NEW.approved_by_id IS DISTINCT FROM OLD.approved_by_id
      OR NEW.rejected_at IS DISTINCT FROM OLD.rejected_at
      OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason
      OR NEW.suspended_at IS DISTINCT FROM OLD.suspended_at
      OR NEW.suspension_reason IS DISTINCT FROM OLD.suspension_reason
      OR NEW.archived_at IS DISTINCT FROM OLD.archived_at
      OR NEW.suspension_kind IS DISTINCT FROM OLD.suspension_kind
      OR NEW.email IS DISTINCT FROM OLD.email) THEN
      RAISE EXCEPTION 'RESELLER_LOCKED: status, owner and approval fields are managed by the platform'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  IF NEW.owner_reseller_user_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.owner_reseller_user_id IS DISTINCT FROM OLD.owner_reseller_user_id) THEN
    SELECT reseller_id, role, status INTO o FROM public.reseller_users WHERE id = NEW.owner_reseller_user_id;
    IF NOT FOUND OR o.reseller_id <> NEW.id OR o.role <> 'RESELLER_ADMIN' OR o.status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'the reseller owner must be an active reseller admin of the same reseller'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- ------------------------------------------------------------------ helpers
CREATE OR REPLACE FUNCTION app_private.setting_text(p_key text, p_default text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$ SELECT coalesce((SELECT value #>> '{}' FROM public.platform_settings WHERE key = p_key), p_default) $$;

CREATE OR REPLACE FUNCTION app_private.setting_int_array(p_key text, p_default integer[]) RETURNS integer[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  SELECT coalesce(
    (SELECT array_agg(x::integer) FROM public.platform_settings s, jsonb_array_elements_text(s.value) x
      WHERE s.key = p_key AND jsonb_typeof(s.value) = 'array'),
    p_default)
$$;

CREATE OR REPLACE FUNCTION app_private.billing_cycle_interval(p_cycle "BillingCycle") RETURNS interval
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $$ SELECT CASE WHEN p_cycle = 'ANNUAL' THEN interval '1 year' ELSE interval '1 month' END $$;

-- Is the caller a platform user holding this permission? (actor = app.actor_user_id, set by the
-- API from the verified token – never a function argument.)
CREATE OR REPLACE FUNCTION app_private.actor_has_platform_permission(p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  SELECT current_setting('app.access_mode', true) = 'platform' AND EXISTS (
    SELECT 1
    FROM public.users u
    JOIN public.user_roles ur ON ur.user_id = u.id
    JOIN public.role_permissions rp ON rp.role_id = ur.role_id
    JOIN public.permissions pm ON pm.id = rp.permission_id
    WHERE u.id = app_private.current_actor_user_id()
      AND u.company_id IS NULL AND u.status = 'ACTIVE' AND pm.key = p_key)
$$;

CREATE OR REPLACE FUNCTION app_private.reseller_notify(p_reseller_id uuid, p_type text, p_title text, p_body text, p_dedupe text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  INSERT INTO public.reseller_notifications (reseller_id, type, title, body, link, dedupe_key)
  VALUES (p_reseller_id, p_type, p_title, p_body, '/billing', p_dedupe)
  ON CONFLICT (reseller_id, dedupe_key) DO NOTHING;
  RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION app_private.next_reseller_invoice_number(p_issued timestamptz) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  d date := (p_issued AT TIME ZONE 'Asia/Kolkata')::date;
  y integer;
  fy text;
  n integer;
BEGIN
  y := CASE WHEN extract(month FROM d) >= 4 THEN extract(year FROM d)::integer ELSE extract(year FROM d)::integer - 1 END;
  fy := y::text || '-' || lpad(((y + 1) % 100)::text, 2, '0');
  INSERT INTO public.reseller_invoice_counters AS c (fy_label, last_value) VALUES (fy, 1)
  ON CONFLICT (fy_label) DO UPDATE SET last_value = c.last_value + 1
  RETURNING last_value INTO n;
  RETURN 'RL/' || fy || '/' || lpad(n::text, 5, '0');
END $$;

-- ------------------------------------------------------------------ invoice for one period
-- Bills in advance for [p_start, p_end): package price + extra companies (counted now, archived
-- excluded) + unbilled message usage from before the period. GST from platform settings.
-- Annual cycle: 10 × monthly (2 months free), also for extra companies. Returns NULL when the
-- period already has an invoice (one per reseller per period – also a unique index).
CREATE OR REPLACE FUNCTION app_private.reseller_issue_invoice(p_reseller_id uuid, p_start timestamptz, p_end timestamptz, p_now timestamptz)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  s public.reseller_subscriptions;
  p public.reseller_plans;
  r public.resellers;
  base numeric;
  included integer;
  extra_price numeric;
  factor integer;
  billable integer;
  extras integer;
  extra_amt numeric;
  usage_amt numeric;
  rate numeric := 0;
  sub numeric;
  tax numeric;
  gross numeric;
  inv_id uuid;
  num text;
  due timestamptz;
BEGIN
  IF EXISTS (SELECT 1 FROM public.reseller_invoices WHERE reseller_id = p_reseller_id AND period_start = p_start) THEN
    RETURN NULL;
  END IF;
  SELECT * INTO s FROM public.reseller_subscriptions WHERE reseller_id = p_reseller_id;
  SELECT * INTO p FROM public.reseller_plans WHERE id = s.plan_id;
  SELECT * INTO r FROM public.resellers WHERE id = p_reseller_id;

  base := CASE WHEN s.billing_cycle = 'ANNUAL' THEN coalesce(s.custom_annual_price, p.annual_price)
               ELSE coalesce(s.custom_monthly_price, p.monthly_price) END;
  included := coalesce(s.custom_included_companies, p.included_companies);
  extra_price := coalesce(s.custom_extra_company_price, p.extra_company_price);
  factor := CASE WHEN s.billing_cycle = 'ANNUAL' THEN 10 ELSE 1 END;
  SELECT count(*) INTO billable
    FROM public.reseller_agencies ra JOIN public.companies c ON c.id = ra.company_id
   WHERE ra.reseller_id = p_reseller_id AND ra.detached_at IS NULL AND c.status <> 'ARCHIVED';
  extras := CASE WHEN included IS NULL THEN 0 ELSE greatest(0, billable - included) END;
  extra_amt := round(extras * extra_price * factor, 2);
  SELECT coalesce(sum(amount), 0) INTO usage_amt FROM public.message_usage
   WHERE reseller_id = p_reseller_id AND invoice_id IS NULL AND occurred_at < p_start;

  IF app_private.setting_text('gstEnabled', 'true') = 'true' THEN
    rate := coalesce(nullif(app_private.setting_text('gstRatePercent', '18'), '')::numeric, 0);
  END IF;
  base := round(base, 2);
  IF app_private.setting_text('gstInclusive', 'false') = 'true' AND rate > 0 THEN
    gross := base + extra_amt + usage_amt;
    base := round(base * 100 / (100 + rate), 2);
    extra_amt := round(extra_amt * 100 / (100 + rate), 2);
    usage_amt := round(usage_amt * 100 / (100 + rate), 2);
    sub := base + extra_amt + usage_amt;
    tax := gross - sub;
  ELSE
    sub := base + extra_amt + usage_amt;
    tax := round(sub * rate / 100, 2);
  END IF;

  -- Due a few days after issue; a late (catch-up) invoice is never due in the past.
  due := greatest(p_start, p_now) + make_interval(days => app_private.platform_setting_int('resellerPaymentTermsDays', 7));
  num := app_private.next_reseller_invoice_number(p_now);
  INSERT INTO public.reseller_invoices (
    reseller_id, subscription_id, invoice_number, plan_id, plan_name, billing_cycle, period_start, period_end,
    included_companies, billable_companies, extra_companies, base_amount, extra_amount, usage_amount, subtotal,
    gst_rate, tax_amount, total_amount, currency, status, issued_at, due_date, seller_snapshot, buyer_snapshot)
  VALUES (
    p_reseller_id, s.id, num, p.id, p.name, s.billing_cycle, p_start, p_end,
    coalesce(included, billable), billable, extras, base, extra_amt, usage_amt, sub,
    rate, tax, sub + tax, p.currency, 'ISSUED', p_now, due,
    jsonb_build_object('name', app_private.setting_text('sellerName', ''), 'gstin', app_private.setting_text('sellerGstin', ''),
                       'address', app_private.setting_text('sellerAddress', '')),
    jsonb_build_object('name', r.name, 'legalName', r.legal_name, 'gstin', r.gstin, 'email', r.email, 'address', r.address,
                       'city', r.city, 'state', r.state, 'pincode', r.pincode))
  RETURNING id INTO inv_id;

  INSERT INTO public.reseller_invoice_items (invoice_id, reseller_id, kind, description, quantity, unit_price, amount, sort_order)
  VALUES (inv_id, p_reseller_id, 'BASE',
          p.name || ' – ' || CASE WHEN s.billing_cycle = 'ANNUAL' THEN 'annual' ELSE 'monthly' END || ' licence'
            || CASE WHEN included IS NULL THEN '' ELSE ' (' || included || ' companies included)' END,
          1, base, base, 1);
  IF extras > 0 THEN
    INSERT INTO public.reseller_invoice_items (invoice_id, reseller_id, kind, description, quantity, unit_price, amount, sort_order)
    VALUES (inv_id, p_reseller_id, 'EXTRA_COMPANIES', 'Additional companies beyond the package', extras,
            round(extra_amt / extras, 2), extra_amt, 2);
  END IF;
  IF usage_amt > 0 THEN
    INSERT INTO public.reseller_invoice_items (invoice_id, reseller_id, kind, description, quantity, unit_price, amount, sort_order)
    VALUES (inv_id, p_reseller_id, 'MESSAGE_USAGE', 'WhatsApp / SMS messages', 1, usage_amt, usage_amt, 3);
    UPDATE public.message_usage SET invoice_id = inv_id
     WHERE reseller_id = p_reseller_id AND invoice_id IS NULL AND occurred_at < p_start;
  END IF;

  PERFORM app_private.reseller_notify(p_reseller_id, 'INVOICE_ISSUED', 'Invoice ' || num || ' issued',
    'Amount ₹' || to_char(sub + tax, 'FM99999999990.00') || ', due ' || to_char(due AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY') || '.',
    'invoice:' || inv_id);
  RETURN inv_id;
END $$;

-- ------------------------------------------------------------------ reactivation
-- Lifts a BILLING suspension once no invoice is overdue any more (p_force: also a
-- MANUAL one – used by the Super Admin's reactivate). A lapsed period restarts today and is
-- invoiced at once (no charge for the suspended time).
CREATE OR REPLACE FUNCTION app_private.reseller_reactivate_internal(p_reseller_id uuid, p_now timestamptz, p_force boolean)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  r public.resellers;
  s public.reseller_subscriptions;
BEGIN
  SELECT * INTO r FROM public.resellers WHERE id = p_reseller_id FOR UPDATE;
  IF r.status <> 'SUSPENDED' OR (NOT p_force AND r.suspension_kind IS DISTINCT FROM 'BILLING') THEN
    RETURN false;
  END IF;
  -- Every overdue invoice must be settled (paid or voided) first – independent of the clock.
  IF NOT p_force AND EXISTS (SELECT 1 FROM public.reseller_invoices
                             WHERE reseller_id = p_reseller_id AND status = 'OVERDUE') THEN
    RETURN false;
  END IF;
  UPDATE public.resellers
     SET status = 'ACTIVE', suspended_at = NULL, suspension_reason = NULL, suspension_kind = NULL, updated_at = now()
   WHERE id = p_reseller_id;
  SELECT * INTO s FROM public.reseller_subscriptions WHERE reseller_id = p_reseller_id FOR UPDATE;
  IF FOUND THEN
    UPDATE public.reseller_subscriptions
       SET status = CASE WHEN status = 'TRIAL' THEN 'TRIAL'::"SubscriptionStatus"
                         WHEN EXISTS (SELECT 1 FROM public.reseller_invoices WHERE reseller_id = p_reseller_id AND status = 'OVERDUE')
                           THEN 'PAST_DUE'::"SubscriptionStatus" ELSE 'ACTIVE'::"SubscriptionStatus" END,
           current_period_start = CASE WHEN status <> 'TRIAL' AND current_period_end <= p_now THEN p_now ELSE current_period_start END,
           current_period_end = CASE WHEN status <> 'TRIAL' AND current_period_end <= p_now
                                     THEN p_now + app_private.billing_cycle_interval(billing_cycle) ELSE current_period_end END,
           updated_at = now()
     WHERE id = s.id
     RETURNING * INTO s;
    IF s.status <> 'TRIAL' AND s.current_period_start <= p_now THEN
      PERFORM app_private.reseller_issue_invoice(p_reseller_id, s.current_period_start, s.current_period_end, p_now);
    END IF;
  END IF;
  PERFORM app_private.reseller_notify(p_reseller_id, 'RESELLER_REACTIVATED', 'Your partner account is active again',
    'Thank you – company access has been restored.', 'reactivated:' || to_char(p_now, 'YYYYMMDDHH24MISS'));
  INSERT INTO public.reseller_audit_logs (reseller_id, actor_type, actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (p_reseller_id, CASE WHEN app_private.current_actor_user_id() IS NULL THEN 'SYSTEM' ELSE 'PLATFORM_USER' END::"AuditActorType",
          app_private.current_actor_user_id(), 'RESELLER_REACTIVATED', 'Reseller', p_reseller_id::text,
          jsonb_build_object('kind', r.suspension_kind, 'forced', p_force));
  RETURN true;
END $$;

-- Super Admin "reactivate" (platform users with resellers:manage only).
CREATE OR REPLACE FUNCTION app_private.reseller_reactivate(p_reseller_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT (app_private.actor_has_platform_permission('platform:resellers:manage') OR app_private.is_owner_session()) THEN
    RAISE EXCEPTION 'BILLING_NOT_ALLOWED: only the platform can reactivate a reseller' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN app_private.reseller_reactivate_internal(p_reseller_id, now(), true);
END $$;

-- ------------------------------------------------------------------ daily billing run
-- Safe to repeat (unique periods, deduplicated notifications, idempotent status changes) and
-- catches up missed periods. Called by pg_cron (as the owner) and by the API scheduler (system
-- mode). p_reseller_id limits the run to one reseller.
CREATE OR REPLACE FUNCTION app_private.reseller_billing_run(p_now timestamptz DEFAULT now(), p_reseller_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  s public.reseller_subscriptions;
  inv public.reseller_invoices;
  rid uuid;
  grace integer := app_private.platform_setting_int('resellerGraceDays', 7);
  reminder_days integer[] := app_private.setting_int_array('resellerReminderDays', ARRAY[7, 1, 0]);
  trials integer := 0;
  issued integer := 0;
  reminded integer := 0;
  overdue integer := 0;
  suspended integer := 0;
  guard integer;
  d integer;
  start_at timestamptz;
BEGIN
  IF NOT app_private.is_server_mode() THEN
    RAISE EXCEPTION 'BILLING_NOT_ALLOWED: the billing run is a server job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- One run at a time (pg_cron + API scheduler + manual trigger).
  IF NOT pg_try_advisory_xact_lock(hashtextextended('reseller-billing-run', 0)) THEN
    RETURN jsonb_build_object('skipped', true);
  END IF;

  -- 1. trials that ended become paid periods; 2. invoice every started period (catch-up)
  FOR s IN
    SELECT rs.* FROM public.reseller_subscriptions rs JOIN public.resellers r ON r.id = rs.reseller_id
     WHERE r.status = 'ACTIVE' AND rs.status IN ('TRIAL', 'ACTIVE', 'PAST_DUE')
       AND (p_reseller_id IS NULL OR rs.reseller_id = p_reseller_id)
     FOR UPDATE OF rs
  LOOP
    IF s.status = 'TRIAL' THEN
      start_at := coalesce(s.trial_ends_at, s.current_period_end);
      CONTINUE WHEN start_at > p_now;
      UPDATE public.reseller_subscriptions
         SET status = 'ACTIVE', current_period_start = start_at,
             current_period_end = start_at + app_private.billing_cycle_interval(billing_cycle), updated_at = now()
       WHERE id = s.id RETURNING * INTO s;
      trials := trials + 1;
    END IF;
    guard := 0;
    LOOP
      EXIT WHEN s.current_period_start > p_now OR guard >= 36;
      IF app_private.reseller_issue_invoice(s.reseller_id, s.current_period_start, s.current_period_end, p_now) IS NOT NULL THEN
        issued := issued + 1;
      END IF;
      EXIT WHEN s.current_period_end > p_now;
      UPDATE public.reseller_subscriptions
         SET current_period_start = s.current_period_end,
             current_period_end = s.current_period_end + app_private.billing_cycle_interval(billing_cycle), updated_at = now()
       WHERE id = s.id RETURNING * INTO s;
      guard := guard + 1;
    END LOOP;
  END LOOP;

  -- 3. due-soon reminders (days before the due date, India time)
  FOR inv IN
    SELECT * FROM public.reseller_invoices
     WHERE status IN ('ISSUED', 'PARTIALLY_PAID') AND due_date >= p_now - interval '1 day'
       AND (p_reseller_id IS NULL OR reseller_id = p_reseller_id)
  LOOP
    d := (inv.due_date AT TIME ZONE 'Asia/Kolkata')::date - (p_now AT TIME ZONE 'Asia/Kolkata')::date;
    IF d = ANY (reminder_days) AND app_private.reseller_notify(inv.reseller_id, 'INVOICE_DUE_SOON',
         'Invoice ' || inv.invoice_number || CASE WHEN d = 0 THEN ' is due today' ELSE ' is due in ' || d || ' day' || CASE WHEN d = 1 THEN '' ELSE 's' END END,
         'Amount due ₹' || to_char(inv.total_amount - inv.amount_paid, 'FM99999999990.00') || '.',
         'due:' || inv.id || ':' || d) THEN
      reminded := reminded + 1;
    END IF;
  END LOOP;

  -- 4. overdue marking
  FOR inv IN
    SELECT * FROM public.reseller_invoices
     WHERE status IN ('ISSUED', 'PARTIALLY_PAID') AND due_date < p_now
       AND (p_reseller_id IS NULL OR reseller_id = p_reseller_id)
     FOR UPDATE
  LOOP
    UPDATE public.reseller_invoices SET status = 'OVERDUE', updated_at = now() WHERE id = inv.id;
    UPDATE public.reseller_subscriptions SET status = 'PAST_DUE', updated_at = now()
     WHERE reseller_id = inv.reseller_id AND status = 'ACTIVE';
    PERFORM app_private.reseller_notify(inv.reseller_id, 'INVOICE_OVERDUE', 'Invoice ' || inv.invoice_number || ' is overdue',
      'Pay within ' || grace || ' days of the due date to keep company access.', 'overdue:' || inv.id);
    overdue := overdue + 1;
  END LOOP;

  -- 5. automatic suspension after the grace period
  FOR rid IN
    SELECT DISTINCT i.reseller_id FROM public.reseller_invoices i JOIN public.resellers r ON r.id = i.reseller_id
     WHERE i.status = 'OVERDUE' AND i.due_date + make_interval(days => grace) <= p_now AND r.status = 'ACTIVE'
       AND (p_reseller_id IS NULL OR i.reseller_id = p_reseller_id)
  LOOP
    UPDATE public.resellers
       SET status = 'SUSPENDED', suspended_at = p_now, suspension_kind = 'BILLING',
           suspension_reason = 'Licence invoice overdue beyond the ' || grace || '-day grace period', updated_at = now()
     WHERE id = rid;
    UPDATE public.reseller_subscriptions SET status = 'SUSPENDED', updated_at = now() WHERE reseller_id = rid;
    PERFORM app_private.reseller_notify(rid, 'RESELLER_SUSPENDED', 'Your partner account is suspended',
      'Company access is paused until the overdue invoice is paid. Your data is safe.', 'suspended:' || rid || ':' || to_char(p_now, 'YYYYMMDD'));
    INSERT INTO public.reseller_audit_logs (reseller_id, actor_type, action, entity_type, entity_id, metadata)
    VALUES (rid, 'SYSTEM', 'RESELLER_AUTO_SUSPENDED', 'Reseller', rid::text, jsonb_build_object('graceDays', grace));
    suspended := suspended + 1;
  END LOOP;

  RETURN jsonb_build_object('trialsConverted', trials, 'invoicesIssued', issued, 'remindersSent', reminded,
                            'markedOverdue', overdue, 'suspended', suspended);
END $$;

-- ------------------------------------------------------------------ payments (manual UPI / bank)
-- Actor = app.actor_user_id (platform user with reseller_billing:manage), never an argument.
-- Idempotent per key; a reference (UTR) is used once; never more than the amount due.
CREATE OR REPLACE FUNCTION app_private.reseller_record_payment(
  p_invoice_id uuid, p_amount numeric, p_method "PaymentMethod", p_reference text, p_paid_on date,
  p_idempotency_key text, p_notes text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  actor uuid := app_private.current_actor_user_id();
  inv public.reseller_invoices;
  existing public.reseller_payments;
  pay_id uuid;
  new_paid numeric;
  new_status "ResellerInvoiceStatus";
  reactivated boolean := false;
  ref text := btrim(p_reference);
BEGIN
  IF NOT (app_private.actor_has_platform_permission('platform:reseller_billing:manage') OR app_private.is_owner_session()) THEN
    RAISE EXCEPTION 'BILLING_NOT_ALLOWED: only platform finance can record payments' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_idempotency_key IS NULL OR length(btrim(p_idempotency_key)) < 8 THEN
    RAISE EXCEPTION 'PAYMENT_INVALID: an idempotency key is required' USING ERRCODE = 'check_violation';
  END IF;

  SELECT * INTO existing FROM public.reseller_payments WHERE idempotency_key = p_idempotency_key;
  IF FOUND THEN
    IF existing.invoice_id = p_invoice_id AND existing.amount = p_amount
       AND upper(replace(existing.reference, ' ', '')) = upper(replace(ref, ' ', '')) THEN
      SELECT * INTO inv FROM public.reseller_invoices WHERE id = p_invoice_id;
      RETURN jsonb_build_object('paymentId', existing.id, 'replay', true, 'invoiceStatus', inv.status,
                                'amountPaid', inv.amount_paid, 'reactivated', false);
    END IF;
    RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT: this idempotency key was used for a different payment' USING ERRCODE = 'check_violation';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 OR round(p_amount, 2) <> p_amount THEN
    RAISE EXCEPTION 'PAYMENT_INVALID: enter a positive amount with up to 2 decimals' USING ERRCODE = 'check_violation';
  END IF;
  IF p_method NOT IN ('UPI', 'BANK_TRANSFER') THEN
    RAISE EXCEPTION 'PAYMENT_INVALID: only UPI and bank transfer are accepted' USING ERRCODE = 'check_violation';
  END IF;
  IF p_paid_on > (now() AT TIME ZONE 'Asia/Kolkata')::date THEN
    RAISE EXCEPTION 'PAYMENT_INVALID: the payment date cannot be in the future' USING ERRCODE = 'check_violation';
  END IF;

  SELECT * INTO inv FROM public.reseller_invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PAYMENT_INVALID: invoice not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF inv.status IN ('VOID', 'PAID') THEN
    RAISE EXCEPTION 'PAYMENT_INVALID: this invoice is %', lower(inv.status::text) USING ERRCODE = 'check_violation';
  END IF;
  IF p_amount > inv.total_amount - inv.amount_paid THEN
    RAISE EXCEPTION 'OVERPAYMENT: at most ₹% is due on this invoice', to_char(inv.total_amount - inv.amount_paid, 'FM99999999990.00')
      USING ERRCODE = 'check_violation';
  END IF;

  BEGIN
    INSERT INTO public.reseller_payments (reseller_id, invoice_id, amount, method, reference, idempotency_key, paid_on, notes, recorded_by_id)
    VALUES (inv.reseller_id, inv.id, p_amount, p_method, ref, p_idempotency_key, p_paid_on, p_notes, actor)
    RETURNING id INTO pay_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'PAYMENT_REFERENCE_USED: this UTR / bank reference was already recorded' USING ERRCODE = 'check_violation';
  END;

  new_paid := inv.amount_paid + p_amount;
  new_status := CASE WHEN new_paid = inv.total_amount THEN 'PAID'
                     WHEN inv.status = 'OVERDUE' THEN 'OVERDUE' ELSE 'PARTIALLY_PAID' END;
  UPDATE public.reseller_invoices
     SET amount_paid = new_paid, status = new_status, paid_at = CASE WHEN new_status = 'PAID' THEN now() ELSE NULL END, updated_at = now()
   WHERE id = inv.id;

  IF new_status = 'PAID' THEN
    UPDATE public.reseller_subscriptions SET status = 'ACTIVE', updated_at = now()
     WHERE reseller_id = inv.reseller_id AND status = 'PAST_DUE'
       AND NOT EXISTS (SELECT 1 FROM public.reseller_invoices WHERE reseller_id = inv.reseller_id AND status = 'OVERDUE');
    PERFORM app_private.reseller_notify(inv.reseller_id, 'INVOICE_PAID', 'Invoice ' || inv.invoice_number || ' paid',
      'Thank you for your payment.', 'paid:' || inv.id);
  END IF;
  reactivated := app_private.reseller_reactivate_internal(inv.reseller_id, now(), false);

  INSERT INTO public.reseller_audit_logs (reseller_id, actor_type, actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (inv.reseller_id, CASE WHEN actor IS NULL THEN 'SYSTEM' ELSE 'PLATFORM_USER' END::"AuditActorType", actor,
          'RESELLER_PAYMENT_RECORDED', 'ResellerInvoice', inv.id::text,
          jsonb_build_object('paymentId', pay_id, 'amount', p_amount, 'method', p_method, 'reference', ref, 'status', new_status));
  RETURN jsonb_build_object('paymentId', pay_id, 'replay', false, 'invoiceStatus', new_status, 'amountPaid', new_paid,
                            'reactivated', reactivated);
END $$;

-- ------------------------------------------------------------------ void (unpaid only)
CREATE OR REPLACE FUNCTION app_private.reseller_void_invoice(p_invoice_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  actor uuid := app_private.current_actor_user_id();
  inv public.reseller_invoices;
  reactivated boolean;
BEGIN
  IF NOT (app_private.actor_has_platform_permission('platform:reseller_billing:manage') OR app_private.is_owner_session()) THEN
    RAISE EXCEPTION 'BILLING_NOT_ALLOWED: only platform finance can void invoices' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'PAYMENT_INVALID: a reason is required' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO inv FROM public.reseller_invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PAYMENT_INVALID: invoice not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF inv.status = 'VOID' THEN
    RAISE EXCEPTION 'INVOICE_LOCKED: this invoice is already void' USING ERRCODE = 'check_violation';
  END IF;
  IF inv.amount_paid > 0 THEN
    RAISE EXCEPTION 'INVOICE_LOCKED: an invoice with payments cannot be voided' USING ERRCODE = 'check_violation';
  END IF;
  UPDATE public.reseller_invoices
     SET status = 'VOID', voided_at = now(), void_reason = btrim(p_reason), voided_by_id = actor, updated_at = now()
   WHERE id = inv.id;
  -- Usage billed on a void invoice goes back to "unbilled"? No – it stays attached (voiding waives it).
  UPDATE public.reseller_subscriptions SET status = 'ACTIVE', updated_at = now()
   WHERE reseller_id = inv.reseller_id AND status = 'PAST_DUE'
     AND NOT EXISTS (SELECT 1 FROM public.reseller_invoices WHERE reseller_id = inv.reseller_id AND status = 'OVERDUE');
  reactivated := app_private.reseller_reactivate_internal(inv.reseller_id, now(), false);
  INSERT INTO public.reseller_audit_logs (reseller_id, actor_type, actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (inv.reseller_id, CASE WHEN actor IS NULL THEN 'SYSTEM' ELSE 'PLATFORM_USER' END::"AuditActorType", actor,
          'RESELLER_INVOICE_VOIDED', 'ResellerInvoice', inv.id::text, jsonb_build_object('reason', btrim(p_reason)));
  RETURN jsonb_build_object('invoiceStatus', 'VOID', 'reactivated', reactivated);
END $$;

-- ------------------------------------------------------------------ message usage (server only)
CREATE OR REPLACE FUNCTION app_private.record_message_usage(p_company_id uuid, p_channel "MessageChannel", p_quantity integer, p_reference text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  rid uuid;
  price numeric;
  new_id uuid;
BEGIN
  IF NOT app_private.is_server_mode() THEN
    RAISE EXCEPTION 'BILLING_NOT_ALLOWED: usage is recorded by the server' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'PAYMENT_INVALID: quantity must be positive' USING ERRCODE = 'check_violation';
  END IF;
  SELECT reseller_id INTO rid FROM public.reseller_agencies WHERE company_id = p_company_id AND detached_at IS NULL;
  price := coalesce(nullif(app_private.setting_text(CASE WHEN p_channel = 'WHATSAPP' THEN 'resellerWhatsappRate' ELSE 'resellerSmsRate' END, '0'), '')::numeric, 0);
  INSERT INTO public.message_usage (company_id, reseller_id, channel, quantity, unit_price, amount, reference)
  VALUES (p_company_id, rid, p_channel, p_quantity, price, round(p_quantity * price, 2), p_reference)
  RETURNING message_usage.id INTO new_id;
  RETURN new_id;
END $$;

-- ------------------------------------------------------------------ privileges
REVOKE ALL ON FUNCTION
  app_private.message_usage_guard(), app_private.setting_text(text, text), app_private.setting_int_array(text, integer[]),
  app_private.billing_cycle_interval("BillingCycle"), app_private.actor_has_platform_permission(text),
  app_private.reseller_notify(uuid, text, text, text, text), app_private.next_reseller_invoice_number(timestamptz),
  app_private.reseller_issue_invoice(uuid, timestamptz, timestamptz, timestamptz),
  app_private.reseller_reactivate_internal(uuid, timestamptz, boolean), app_private.reseller_reactivate(uuid),
  app_private.reseller_billing_run(timestamptz, uuid),
  app_private.reseller_record_payment(uuid, numeric, "PaymentMethod", text, date, text, text),
  app_private.reseller_void_invoice(uuid, text),
  app_private.record_message_usage(uuid, "MessageChannel", integer, text)
FROM PUBLIC;
-- Entry points only; the internal helpers run inside them with the owner's rights.
GRANT EXECUTE ON FUNCTION
  app_private.reseller_billing_run(timestamptz, uuid),
  app_private.reseller_record_payment(uuid, numeric, "PaymentMethod", text, date, text, text),
  app_private.reseller_void_invoice(uuid, text),
  app_private.reseller_reactivate(uuid),
  app_private.record_message_usage(uuid, "MessageChannel", integer, text)
TO app_api;

-- ------------------------------------------------------------------ daily schedule (pg_cron)
-- 00:30 UTC = 06:00 India. Where pg_cron is unavailable (plain PostgreSQL, tests) the API's
-- scheduler (LIFECYCLE_INTERVAL_MINUTES) runs the same function; both together are harmless.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    BEGIN
      CREATE EXTENSION IF NOT EXISTS pg_cron;
      PERFORM cron.schedule('reseller-billing-daily', '30 0 * * *', 'SELECT app_private.reseller_billing_run()');
    EXCEPTION WHEN others THEN
      RAISE NOTICE 'pg_cron job not created (%); the API scheduler runs reseller billing instead.', SQLERRM;
    END;
  END IF;
END $$;
