-- Rollback of 20261121000000_reseller_billing (run as the database owner).
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f prisma/rollbacks/20261121000000_reseller_billing.down.sql
-- Removes the billing functions, the daily job, invoice counters and message usage (data!), and
-- restores the Phase 1 reseller guard. Invoices and payments themselves belong to Phase 1 tables.
-- Verified by `npm run db:verify-rollback -- 20261121000000_reseller_billing`.
BEGIN;

DO $$
BEGIN
  IF to_regnamespace('cron') IS NOT NULL THEN
    BEGIN
      PERFORM cron.unschedule('reseller-billing-daily');
    EXCEPTION WHEN others THEN
      RAISE NOTICE 'no pg_cron job to remove (%)', SQLERRM;
    END;
  END IF;
END $$;

DROP FUNCTION IF EXISTS app_private.record_message_usage(uuid, "MessageChannel", integer, text);
DROP FUNCTION IF EXISTS app_private.reseller_void_invoice(uuid, text);
DROP FUNCTION IF EXISTS app_private.reseller_record_payment(uuid, numeric, "PaymentMethod", text, date, text, text);
DROP FUNCTION IF EXISTS app_private.reseller_billing_run(timestamptz, uuid);
DROP FUNCTION IF EXISTS app_private.reseller_reactivate(uuid);
DROP FUNCTION IF EXISTS app_private.reseller_reactivate_internal(uuid, timestamptz, boolean);
DROP FUNCTION IF EXISTS app_private.reseller_issue_invoice(uuid, timestamptz, timestamptz, timestamptz);
DROP FUNCTION IF EXISTS app_private.next_reseller_invoice_number(timestamptz);
DROP FUNCTION IF EXISTS app_private.reseller_notify(uuid, text, text, text, text);
DROP FUNCTION IF EXISTS app_private.actor_has_platform_permission(text);
DROP FUNCTION IF EXISTS app_private.billing_cycle_interval("BillingCycle");
DROP FUNCTION IF EXISTS app_private.setting_int_array(text, integer[]);
DROP FUNCTION IF EXISTS app_private.setting_text(text, text);

DROP TABLE IF EXISTS public.message_usage;
DROP FUNCTION IF EXISTS app_private.message_usage_guard();
DROP TYPE IF EXISTS "MessageChannel";
DROP TABLE IF EXISTS public.reseller_invoice_counters;

DELETE FROM public.platform_settings
 WHERE key IN ('resellerPaymentTermsDays', 'resellerWhatsappRate', 'resellerSmsRate');

-- Phase 1 guard (without suspension_kind), then the column.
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

ALTER TABLE public.resellers DROP CONSTRAINT IF EXISTS resellers_suspension_kind_chk;
ALTER TABLE public.resellers DROP COLUMN IF EXISTS suspension_kind;

DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    DELETE FROM public._prisma_migrations WHERE migration_name = '20261121000000_reseller_billing';
  END IF;
END $$;

COMMIT;