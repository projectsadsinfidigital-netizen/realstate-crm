-- =====================================================================================
-- Security layer: app_api role, Row Level Security, integrity triggers, partial indexes.
--
-- How it works
--   * Migrations and seeds run as the database owner (on Supabase: "postgres").
--   * At runtime the API connects as the owner but, inside every transaction, switches to
--     the restricted role app_api (set_config('role','app_api',true)) and sets:
--        app.access_mode = 'tenant' | 'platform' | 'system'
--        app.company_id  = <uuid>   (tenant mode only)
--   * app_api is subject to the RLS policies below. In tenant mode it can only see and
--     write rows whose company_id equals app.company_id.
--   * Supabase's Data API roles (anon, authenticated) get no table privileges at all:
--     the browser never reads tables directly – everything goes through the Express API.
-- =====================================================================================

-- ------------------------------------------------------------------ role
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_api') THEN
    CREATE ROLE app_api NOLOGIN NOBYPASSRLS;
  END IF;
END $$;

-- The connecting (owner) role must be allowed to SET ROLE app_api.
DO $$
BEGIN
  IF current_setting('server_version_num')::int >= 160000 THEN
    EXECUTE format('GRANT app_api TO %I WITH SET TRUE', current_user);
  ELSE
    EXECUTE format('GRANT app_api TO %I', current_user);
  END IF;
END $$;

-- ------------------------------------------------------------------ context helpers
CREATE SCHEMA IF NOT EXISTS app_private;
REVOKE ALL ON SCHEMA app_private FROM PUBLIC;
GRANT USAGE ON SCHEMA app_private TO app_api;

CREATE OR REPLACE FUNCTION app_private.current_company_id() RETURNS uuid
LANGUAGE sql STABLE
AS $$
  SELECT CASE
    WHEN current_setting('app.access_mode', true) = 'tenant'
      THEN nullif(current_setting('app.company_id', true), '')::uuid
  END
$$;

CREATE OR REPLACE FUNCTION app_private.cross_tenant_allowed() RETURNS boolean
LANGUAGE sql STABLE
AS $$
  SELECT coalesce(current_setting('app.access_mode', true), '') IN ('platform', 'system')
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app_private FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.current_company_id() TO app_api;
GRANT EXECUTE ON FUNCTION app_private.cross_tenant_allowed() TO app_api;

-- ------------------------------------------------------------------ privileges
GRANT USAGE ON SCHEMA public TO app_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_api;
-- Tables created by later migrations get the same grants. A test fails if any table
-- with a company_id column is missing RLS, so new tables cannot slip through.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_api;

REVOKE ALL ON public._prisma_migrations FROM app_api;
-- Append-only audit trail.
REVOKE UPDATE, DELETE ON public.audit_logs FROM app_api;
-- Permission catalogue is maintained by migrations / seed only.
REVOKE INSERT, UPDATE, DELETE ON public.permissions FROM app_api;
-- Companies are never hard-deleted by the application.
REVOKE DELETE ON public.companies FROM app_api;

-- Supabase Data API lockdown (no-op on plain PostgreSQL).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated';
    EXECUTE 'REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon, authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated';
  END IF;
END $$;

-- ------------------------------------------------------------------ RLS policies
-- Tenant-owned tables (company_id may be NULL only for platform rows, which tenant
-- mode can never see).
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'domains', 'users', 'roles', 'role_permissions', 'user_roles',
    'subscriptions', 'subscription_payments', 'company_settings', 'audit_logs',
    'notifications', 'files', 'support_tickets',
    'projects', 'layouts', 'properties', 'customers'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON public.%I AS PERMISSIVE FOR ALL TO app_api
         USING (company_id = (SELECT app_private.current_company_id())
                OR (SELECT app_private.cross_tenant_allowed()))
         WITH CHECK (company_id = (SELECT app_private.current_company_id())
                OR (SELECT app_private.cross_tenant_allowed()))', t);
  END LOOP;
END $$;

-- Companies: a tenant can read its own company row; changes need platform/system mode.
ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_read_own ON public.companies FOR SELECT TO app_api
  USING (id = (SELECT app_private.current_company_id()) OR (SELECT app_private.cross_tenant_allowed()));
CREATE POLICY company_write_platform ON public.companies FOR ALL TO app_api
  USING ((SELECT app_private.cross_tenant_allowed()))
  WITH CHECK ((SELECT app_private.cross_tenant_allowed()));

-- Global catalogues: everyone may read, only platform/system may write.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['plans', 'plan_features', 'permissions'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY catalog_read ON public.%I FOR SELECT TO app_api USING (true)', t);
    EXECUTE format(
      'CREATE POLICY catalog_write ON public.%I FOR ALL TO app_api
         USING ((SELECT app_private.cross_tenant_allowed()))
         WITH CHECK ((SELECT app_private.cross_tenant_allowed()))', t);
  END LOOP;
END $$;

-- Payment provider webhooks: platform/system only.
ALTER TABLE public.payment_webhook_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY webhook_platform_only ON public.payment_webhook_events FOR ALL TO app_api
  USING ((SELECT app_private.cross_tenant_allowed()))
  WITH CHECK ((SELECT app_private.cross_tenant_allowed()));

-- Prisma bookkeeping table: owner only (RLS on, no policies).
ALTER TABLE public._prisma_migrations ENABLE ROW LEVEL SECURITY;

-- ------------------------------------------------------------------ integrity triggers
-- user_roles.company_id must equal the user's company and the role's company.
CREATE OR REPLACE FUNCTION app_private.user_roles_set_company() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  user_company uuid;
  role_company uuid;
  role_scope "RoleScope";
BEGIN
  SELECT company_id INTO user_company FROM public.users WHERE id = NEW.user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'user % does not exist', NEW.user_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  SELECT company_id, scope INTO role_company, role_scope FROM public.roles WHERE id = NEW.role_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'role % does not exist', NEW.role_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF user_company IS DISTINCT FROM role_company THEN
    RAISE EXCEPTION 'user and role belong to different companies' USING ERRCODE = 'check_violation';
  END IF;
  IF (user_company IS NULL) <> (role_scope = 'PLATFORM') THEN
    RAISE EXCEPTION 'role scope does not match user type' USING ERRCODE = 'check_violation';
  END IF;
  NEW.company_id := user_company;
  RETURN NEW;
END $$;

CREATE TRIGGER user_roles_set_company
  BEFORE INSERT OR UPDATE ON public.user_roles
  FOR EACH ROW EXECUTE FUNCTION app_private.user_roles_set_company();

-- role_permissions.company_id copies the role's company; permission scope must match role scope.
CREATE OR REPLACE FUNCTION app_private.role_permissions_set_company() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  role_company uuid;
  role_scope "RoleScope";
  perm_scope "RoleScope";
BEGIN
  SELECT company_id, scope INTO role_company, role_scope FROM public.roles WHERE id = NEW.role_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'role % does not exist', NEW.role_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  SELECT scope INTO perm_scope FROM public.permissions WHERE id = NEW.permission_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'permission % does not exist', NEW.permission_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF perm_scope <> role_scope THEN
    RAISE EXCEPTION 'permission scope % cannot be granted to a % role', perm_scope, role_scope
      USING ERRCODE = 'check_violation';
  END IF;
  NEW.company_id := role_company;
  RETURN NEW;
END $$;

CREATE TRIGGER role_permissions_set_company
  BEFORE INSERT OR UPDATE ON public.role_permissions
  FOR EACH ROW EXECUTE FUNCTION app_private.role_permissions_set_company();

-- A role's scope must match whether it belongs to a company.
ALTER TABLE public.roles ADD CONSTRAINT roles_scope_company_chk
  CHECK ((scope = 'PLATFORM' AND company_id IS NULL) OR (scope = 'COMPANY' AND company_id IS NOT NULL));

REVOKE ALL ON FUNCTION app_private.user_roles_set_company() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.role_permissions_set_company() FROM PUBLIC;

-- ------------------------------------------------------------------ partial unique indexes
-- Platform users / roles have company_id NULL, which a normal UNIQUE does not cover.
CREATE UNIQUE INDEX users_platform_auth_user_key ON public.users (auth_user_id) WHERE company_id IS NULL;
CREATE UNIQUE INDEX users_platform_email_key ON public.users (email) WHERE company_id IS NULL;
CREATE UNIQUE INDEX roles_platform_key_key ON public.roles (key) WHERE company_id IS NULL;

-- No duplicate plot numbers within the same project + layout (case-insensitive).
CREATE UNIQUE INDEX properties_plot_number_key ON public.properties (
  company_id, project_id,
  coalesce(layout_id, '00000000-0000-0000-0000-000000000000'::uuid),
  lower(plot_number)
) WHERE plot_number IS NOT NULL;

-- ------------------------------------------------------------------ check constraints
ALTER TABLE public.companies ADD CONSTRAINT companies_slug_chk
  CHECK (slug ~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$');
ALTER TABLE public.domains ADD CONSTRAINT domains_hostname_lower_chk CHECK (hostname = lower(hostname));
ALTER TABLE public.users ADD CONSTRAINT users_email_lower_chk CHECK (email = lower(email));

ALTER TABLE public.plans ADD CONSTRAINT plans_prices_chk CHECK (monthly_price >= 0 AND annual_price >= 0);
ALTER TABLE public.plans ADD CONSTRAINT plans_limits_chk CHECK (
  coalesce(max_users, 0) >= 0 AND coalesce(max_brokers, 0) >= 0 AND coalesce(max_projects, 0) >= 0
  AND coalesce(max_properties, 0) >= 0 AND coalesce(storage_limit_mb, 0) >= 0);
ALTER TABLE public.subscriptions ADD CONSTRAINT subscriptions_period_chk
  CHECK (current_period_end > current_period_start AND price_snapshot >= 0);
ALTER TABLE public.subscription_payments ADD CONSTRAINT subscription_payments_amount_chk
  CHECK (amount >= 0 AND tax_amount >= 0 AND total_amount = amount + tax_amount);

ALTER TABLE public.properties ADD CONSTRAINT properties_amounts_chk
  CHECK (area > 0 AND rate_per_unit >= 0 AND total_price >= 0
         AND coalesce(carpet_area, 0) >= 0 AND coalesce(built_up_area, 0) >= 0);
ALTER TABLE public.layouts ADD CONSTRAINT layouts_total_plots_chk CHECK (coalesce(total_plots, 0) >= 0);
ALTER TABLE public.files ADD CONSTRAINT files_size_chk CHECK (size_bytes >= 0);
