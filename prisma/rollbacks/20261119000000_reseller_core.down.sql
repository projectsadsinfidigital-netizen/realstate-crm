-- =====================================================================================
-- Rollback of 20261119000000_reseller_core. Run as the database owner (postgres), with the
-- application stopped or on code that predates the reseller module:
--
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f prisma/rollbacks/20261119000000_reseller_core.down.sql
--
-- Removes every reseller table (and their data!), restores the two functions the migration
-- replaced, and forgets the migration so `prisma migrate deploy` can apply it again.
-- Verified on a throwaway database by `npm run db:verify-rollback`.
-- =====================================================================================
BEGIN;

-- Triggers on existing tables
DROP TRIGGER IF EXISTS users_reseller_link_guard ON public.users;
DROP TRIGGER IF EXISTS user_roles_no_self_change ON public.user_roles;
DROP TRIGGER IF EXISTS domains_hostname_single_owner ON public.domains;

-- Policy on an existing table
DROP POLICY IF EXISTS company_read_reseller ON public.companies;

-- Seeded catalogue rows that only make sense with the module
DELETE FROM public.user_roles WHERE role_id IN (SELECT id FROM public.roles WHERE company_id IS NULL AND key IN ('FINANCE', 'SUPPORT'));
DELETE FROM public.role_permissions WHERE permission_id IN (SELECT id FROM public.permissions WHERE key LIKE 'platform:reseller%');
DELETE FROM public.role_permissions WHERE role_id IN (SELECT id FROM public.roles WHERE company_id IS NULL AND key IN ('FINANCE', 'SUPPORT'));
DELETE FROM public.roles WHERE company_id IS NULL AND key IN ('FINANCE', 'SUPPORT');
DELETE FROM public.permissions WHERE key LIKE 'platform:reseller%';
DELETE FROM public.platform_settings WHERE key LIKE 'reseller%';

-- Partner support users inside companies: kept (records may point at them) but disabled.
UPDATE public.users SET status = 'DISABLED' WHERE reseller_user_id IS NOT NULL;
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_reseller_user_id_fkey;
DROP INDEX IF EXISTS public.users_company_id_reseller_user_id_key;
ALTER TABLE public.users DROP COLUMN IF EXISTS reseller_user_id;

-- Tables (children first)
DROP TABLE IF EXISTS public.agency_documents;
DROP TABLE IF EXISTS public.reseller_documents;
DROP TABLE IF EXISTS public.reseller_audit_logs;
DROP TABLE IF EXISTS public.reseller_support_tickets;
DROP TABLE IF EXISTS public.reseller_notifications;
DROP TABLE IF EXISTS public.reseller_payments;
DROP TABLE IF EXISTS public.reseller_invoice_items;
DROP TABLE IF EXISTS public.reseller_invoices;
DROP TABLE IF EXISTS public.reseller_domains;
DROP TABLE IF EXISTS public.reseller_branding;
DROP TABLE IF EXISTS public.reseller_subscriptions;
DROP TABLE IF EXISTS public.reseller_user_agencies;
DROP TABLE IF EXISTS public.reseller_agencies;
ALTER TABLE IF EXISTS public.resellers DROP CONSTRAINT IF EXISTS resellers_owner_reseller_user_id_fkey;
DROP TABLE IF EXISTS public.reseller_users;
DROP TABLE IF EXISTS public.resellers;
DROP TABLE IF EXISTS public.reseller_plans;

-- Restore the original definitions replaced by the migration
CREATE OR REPLACE FUNCTION app_private.current_company_id() RETURNS uuid
LANGUAGE sql STABLE
AS $$
  SELECT CASE
    WHEN current_setting('app.access_mode', true) = 'tenant'
      THEN nullif(current_setting('app.company_id', true), '')::uuid
  END
$$;
ALTER FUNCTION app_private.current_company_id() RESET search_path;

CREATE OR REPLACE FUNCTION app_private.set_company_owner(p_company_id uuid, p_user_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT app_private.cross_tenant_allowed()
     AND p_company_id IS DISTINCT FROM app_private.current_company_id() THEN
    RAISE EXCEPTION 'cannot change the owner of another company' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.companies SET owner_user_id = p_user_id, updated_at = now() WHERE id = p_company_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'company % does not exist', p_company_id USING ERRCODE = 'no_data_found';
  END IF;
END $$;

-- New helper / trigger functions
DROP FUNCTION IF EXISTS app_private.reseller_ticket_guard();
DROP FUNCTION IF EXISTS app_private.document_review_guard();
DROP FUNCTION IF EXISTS app_private.user_roles_no_self_change();
DROP FUNCTION IF EXISTS app_private.users_reseller_link_guard();
DROP FUNCTION IF EXISTS app_private.reseller_user_agencies_guard();
DROP FUNCTION IF EXISTS app_private.reseller_agencies_after_detach();
DROP FUNCTION IF EXISTS app_private.reseller_agencies_guard();
DROP FUNCTION IF EXISTS app_private.reseller_invoices_guard();
DROP FUNCTION IF EXISTS app_private.append_only();
DROP FUNCTION IF EXISTS app_private.hostname_single_owner();
DROP FUNCTION IF EXISTS app_private.reseller_domains_guard();
DROP FUNCTION IF EXISTS app_private.resellers_guard();
DROP FUNCTION IF EXISTS app_private.reseller_users_guard();
DROP FUNCTION IF EXISTS app_private.is_platform_context();
DROP FUNCTION IF EXISTS app_private.is_server_mode();
DROP FUNCTION IF EXISTS app_private.is_owner_session();
DROP FUNCTION IF EXISTS app_private.platform_setting_int(text, integer);
DROP FUNCTION IF EXISTS app_private.reseller_visible_company_ids();
DROP FUNCTION IF EXISTS app_private.reseller_user_can_access_company(uuid, uuid);
DROP FUNCTION IF EXISTS app_private.is_reseller_admin();
DROP FUNCTION IF EXISTS app_private.current_reseller_status();
DROP FUNCTION IF EXISTS app_private.active_reseller_id();
DROP FUNCTION IF EXISTS app_private.current_reseller_id();
DROP FUNCTION IF EXISTS app_private.reseller_context();
DROP FUNCTION IF EXISTS app_private.current_actor_user_id();
DROP FUNCTION IF EXISTS app_private.current_reseller_user_id();

-- Enums
DROP TYPE IF EXISTS "AuditActorType";
DROP TYPE IF EXISTS "DocumentReviewStatus";
DROP TYPE IF EXISTS "PartnerDocumentType";
DROP TYPE IF EXISTS "ResellerInvoiceItemKind";
DROP TYPE IF EXISTS "ResellerInvoiceStatus";
DROP TYPE IF EXISTS "ResellerDomainStatus";
DROP TYPE IF EXISTS "ResellerUserRole";
DROP TYPE IF EXISTS "ResellerStatus";

-- Let `prisma migrate deploy` apply the migration again later.
DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    DELETE FROM public._prisma_migrations WHERE migration_name = '20261119000000_reseller_core';
  END IF;
END $$;

COMMIT;
