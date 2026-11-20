-- =====================================================================================
-- Reseller module – Phase 2: onboarding helpers for the reseller portal.
--
--   app_private.reseller_company_summaries()  – the companies the signed-in reseller user may
--       see, with owner + usage counts (company tables stay closed in reseller mode; this
--       function returns only these columns, only for visible companies).
--   app_private.reseller_set_company_status(company, status) – a reseller admin pauses or
--       resumes one of its own companies (ACTIVE ↔ SUSPENDED only).
--
-- Rollback: prisma/rollbacks/20261120000000_reseller_onboarding.down.sql
-- =====================================================================================

CREATE OR REPLACE FUNCTION app_private.reseller_company_summaries()
RETURNS TABLE (
  company_id uuid,
  name text,
  slug text,
  status "CompanyStatus",
  city text,
  created_at timestamptz,
  attached_at timestamptz,
  owner_name text,
  owner_email text,
  users_count integer,
  projects_count integer,
  properties_count integer
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  SELECT c.id, c.name, c.slug, c.status, c.city, c.created_at, ra.attached_at,
         o.full_name, o.email,
         (SELECT count(*)::int FROM public.users u
           WHERE u.company_id = c.id AND u.reseller_user_id IS NULL AND u.status <> 'DISABLED'),
         (SELECT count(*)::int FROM public.projects p WHERE p.company_id = c.id AND p.archived_at IS NULL),
         (SELECT count(*)::int FROM public.properties pr WHERE pr.company_id = c.id AND pr.status <> 'CANCELLED')
  FROM app_private.reseller_visible_company_ids() v(id)
  JOIN public.companies c ON c.id = v.id
  JOIN public.reseller_agencies ra ON ra.company_id = c.id AND ra.detached_at IS NULL
  LEFT JOIN public.users o ON o.id = c.owner_user_id
$$;

CREATE OR REPLACE FUNCTION app_private.reseller_set_company_status(p_company_id uuid, p_status "CompanyStatus")
RETURNS "CompanyStatus"
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  old_status "CompanyStatus";
BEGIN
  IF p_status NOT IN ('ACTIVE', 'SUSPENDED') THEN
    RAISE EXCEPTION 'RESELLER_COMPANY_STATUS: a partner can only pause or resume a company' USING ERRCODE = 'check_violation';
  END IF;
  IF app_private.active_reseller_id() IS NULL OR NOT app_private.is_reseller_admin()
     OR NOT EXISTS (SELECT 1 FROM app_private.reseller_visible_company_ids() v(id) WHERE v.id = p_company_id) THEN
    RAISE EXCEPTION 'RESELLER_COMPANY_STATUS: not allowed for this company' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT status INTO old_status FROM public.companies WHERE id = p_company_id FOR UPDATE;
  IF old_status NOT IN ('ACTIVE', 'SUSPENDED') THEN
    RAISE EXCEPTION 'RESELLER_COMPANY_STATUS: this company is % and cannot be changed by its partner', old_status
      USING ERRCODE = 'check_violation';
  END IF;
  UPDATE public.companies SET status = p_status, updated_at = now() WHERE id = p_company_id;
  RETURN old_status;
END $$;

REVOKE ALL ON FUNCTION app_private.reseller_company_summaries(), app_private.reseller_set_company_status(uuid, "CompanyStatus") FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.reseller_company_summaries(), app_private.reseller_set_company_status(uuid, "CompanyStatus") TO app_api;
