-- =====================================================================================
-- Phase B: tenant owner + broker project assignments.
--
--   * companies.owner_user_id   – exactly one owner per company; the owner cannot be
--                                 disabled, lose the OWNER role or be unset (triggers below).
--   * OWNER role per company    – all company permissions. "roles:manage" becomes owner-only.
--   * broker_projects           – which projects each broker may see. A RESTRICTIVE RLS policy
--                                 on projects / layouts / properties hides everything else when
--                                 the request runs as a broker (app.broker_id is set).
-- =====================================================================================

-- ------------------------------------------------------------------ owner column
ALTER TABLE "companies" ADD COLUMN "owner_user_id" UUID;
CREATE UNIQUE INDEX "companies_owner_user_id_key" ON "companies"("owner_user_id");
-- The owner must be a user of the same company.
ALTER TABLE "companies" ADD CONSTRAINT "companies_owner_user_id_fkey"
  FOREIGN KEY ("owner_user_id", "id") REFERENCES "users"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ------------------------------------------------------------------ broker_projects
CREATE TABLE "broker_projects" (
    "company_id" UUID NOT NULL,
    "broker_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "assigned_by_id" UUID,
    "assigned_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "broker_projects_pkey" PRIMARY KEY ("broker_id","project_id")
);
CREATE INDEX "broker_projects_company_id_project_id_idx" ON "broker_projects"("company_id", "project_id");
ALTER TABLE "broker_projects" ADD CONSTRAINT "broker_projects_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "broker_projects" ADD CONSTRAINT "broker_projects_broker_id_company_id_fkey"
  FOREIGN KEY ("broker_id", "company_id") REFERENCES "broker_profiles"("id", "company_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "broker_projects" ADD CONSTRAINT "broker_projects_project_id_company_id_fkey"
  FOREIGN KEY ("project_id", "company_id") REFERENCES "projects"("id", "company_id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE public.broker_projects ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.broker_projects AS PERMISSIVE FOR ALL TO app_api
  USING (company_id = (SELECT app_private.current_company_id()) OR (SELECT app_private.cross_tenant_allowed()))
  WITH CHECK (company_id = (SELECT app_private.current_company_id()) OR (SELECT app_private.cross_tenant_allowed()));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.broker_projects TO app_api;

-- ------------------------------------------------------------------ broker scope (RLS)
-- Set per transaction by the API for broker requests: set_config('app.broker_id', <id>, true).
CREATE OR REPLACE FUNCTION app_private.current_broker_id() RETURNS uuid
LANGUAGE sql STABLE
AS $$
  SELECT CASE
    WHEN current_setting('app.access_mode', true) = 'tenant'
      THEN nullif(current_setting('app.broker_id', true), '')::uuid
  END
$$;

-- Projects a broker may see: assigned ones, plus any project where they already have a
-- booking (so their own booking history keeps working after an assignment is removed).
CREATE OR REPLACE FUNCTION app_private.broker_visible_project_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE
AS $$
  SELECT bp.project_id FROM public.broker_projects bp WHERE bp.broker_id = app_private.current_broker_id()
  UNION
  SELECT b.project_id FROM public.bookings b WHERE b.broker_id = app_private.current_broker_id()
$$;

REVOKE ALL ON FUNCTION app_private.current_broker_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.broker_visible_project_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.current_broker_id() TO app_api;
GRANT EXECUTE ON FUNCTION app_private.broker_visible_project_ids() TO app_api;

-- RESTRICTIVE: combined with AND on top of tenant_isolation. No effect unless app.broker_id is set.
CREATE POLICY broker_project_scope ON public.projects AS RESTRICTIVE FOR ALL TO app_api
  USING ((SELECT app_private.current_broker_id()) IS NULL OR id IN (SELECT app_private.broker_visible_project_ids()));
CREATE POLICY broker_project_scope ON public.layouts AS RESTRICTIVE FOR ALL TO app_api
  USING ((SELECT app_private.current_broker_id()) IS NULL OR project_id IN (SELECT app_private.broker_visible_project_ids()));
CREATE POLICY broker_project_scope ON public.properties AS RESTRICTIVE FOR ALL TO app_api
  USING ((SELECT app_private.current_broker_id()) IS NULL OR project_id IN (SELECT app_private.broker_visible_project_ids()));

-- ------------------------------------------------------------------ data: OWNER role + owners
INSERT INTO "roles" ("company_id", "key", "name", "scope", "is_system", "updated_at")
SELECT c.id, 'OWNER', 'Owner', 'COMPANY', true, now() FROM "companies" c
ON CONFLICT ("company_id", "key") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r.id, p.id
FROM "roles" r
JOIN "permissions" p ON p.scope = 'COMPANY' AND p.key NOT LIKE 'self:%'
WHERE r.key = 'OWNER' AND r.scope = 'COMPANY'
ON CONFLICT DO NOTHING;

-- Existing companies: the earliest active Company Admin becomes the owner.
WITH first_admin AS (
  SELECT DISTINCT ON (u.company_id) u.company_id, u.id
  FROM "users" u
  JOIN "user_roles" ur ON ur.user_id = u.id
  JOIN "roles" r ON r.id = ur.role_id
  WHERE r.key = 'COMPANY_ADMIN' AND u.status = 'ACTIVE' AND u.company_id IS NOT NULL
  ORDER BY u.company_id, u.created_at, u.id
)
UPDATE "companies" c SET "owner_user_id" = f.id FROM first_admin f WHERE c.id = f.company_id;

-- The owner holds only the OWNER role.
DELETE FROM "user_roles" ur USING "companies" c WHERE ur.user_id = c.owner_user_id;
INSERT INTO "user_roles" ("user_id", "role_id")
SELECT c.owner_user_id, r.id
FROM "companies" c JOIN "roles" r ON r.company_id = c.id AND r.key = 'OWNER'
WHERE c.owner_user_id IS NOT NULL;

-- Deciding what admins may do is the owner's job.
DELETE FROM "role_permissions" rp
USING "roles" r, "permissions" p
WHERE rp.role_id = r.id AND rp.permission_id = p.id
  AND p.key = 'roles:manage' AND r.scope = 'COMPANY' AND r.key <> 'OWNER';

-- Existing brokers keep seeing what they see today: assign them to every current project.
INSERT INTO "broker_projects" ("company_id", "broker_id", "project_id")
SELECT b.company_id, b.id, p.id
FROM "broker_profiles" b
JOIN "projects" p ON p.company_id = b.company_id AND p.archived_at IS NULL
ON CONFLICT DO NOTHING;

-- ------------------------------------------------------------------ owner protection
-- 1. The owner cannot be disabled.
CREATE OR REPLACE FUNCTION app_private.protect_owner_status() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status <> 'ACTIVE' AND EXISTS (SELECT 1 FROM public.companies WHERE owner_user_id = NEW.id) THEN
    RAISE EXCEPTION 'OWNER_PROTECTED: the company owner cannot be disabled' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER users_protect_owner_status
  BEFORE UPDATE OF status ON public.users
  FOR EACH ROW EXECUTE FUNCTION app_private.protect_owner_status();

-- 2. The OWNER role belongs to exactly the user in companies.owner_user_id.
CREATE OR REPLACE FUNCTION app_private.protect_owner_role() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'UPDATE') THEN
    IF EXISTS (SELECT 1 FROM public.roles r WHERE r.id = OLD.role_id AND r.key = 'OWNER' AND r.scope = 'COMPANY')
       AND EXISTS (SELECT 1 FROM public.companies c WHERE c.owner_user_id = OLD.user_id) THEN
      RAISE EXCEPTION 'OWNER_PROTECTED: the owner role cannot be removed from the company owner'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    IF EXISTS (SELECT 1 FROM public.roles r WHERE r.id = NEW.role_id AND r.key = 'OWNER' AND r.scope = 'COMPANY')
       AND NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.owner_user_id = NEW.user_id) THEN
      RAISE EXCEPTION 'OWNER_PROTECTED: only the company owner can hold the owner role'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END $$;

CREATE TRIGGER user_roles_protect_owner
  BEFORE INSERT OR UPDATE OR DELETE ON public.user_roles
  FOR EACH ROW EXECUTE FUNCTION app_private.protect_owner_role();

-- 3. Once set, a company always has an owner, and it must be an active non-broker, non-customer member.
CREATE OR REPLACE FUNCTION app_private.protect_company_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.owner_user_id IS NULL THEN
    IF TG_OP = 'UPDATE' AND OLD.owner_user_id IS NOT NULL THEN
      RAISE EXCEPTION 'OWNER_PROTECTED: a company must keep an owner' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = NEW.owner_user_id AND u.status = 'ACTIVE') THEN
    RAISE EXCEPTION 'OWNER_INVALID: the owner must be an active user' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id = ur.role_id
    WHERE ur.user_id = NEW.owner_user_id AND r.key IN ('BROKER', 'CUSTOMER')
  ) THEN
    RAISE EXCEPTION 'OWNER_INVALID: a broker or customer cannot be the owner' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER companies_protect_owner
  BEFORE INSERT OR UPDATE OF owner_user_id ON public.companies
  FOR EACH ROW EXECUTE FUNCTION app_private.protect_company_owner();

-- 4. Changing the owner. Tenant mode cannot write the companies table, so ownership transfer
--    goes through this function, which only ever touches the caller's own company.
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
REVOKE ALL ON FUNCTION app_private.set_company_owner(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.set_company_owner(uuid, uuid) TO app_api;

REVOKE ALL ON FUNCTION app_private.protect_owner_status() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.protect_owner_role() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.protect_company_owner() FROM PUBLIC;
