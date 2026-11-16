-- =====================================================================================
-- Phase C: package limits.
--
--   * plan_limits             – one row per plan + limit key (replaces the plans.max_* columns,
--                               so a new limit type needs no schema change)
--   * tenant_limit_overrides  – Super Admin override of one limit for one company
--
-- Semantics: no row / NULL = unlimited, 0 = not included, n = at most n.
-- Enforcement takes a transaction-scoped advisory lock per (company, limit) before counting,
-- so two simultaneous creates cannot both pass the check (see entitlements.ts).
-- =====================================================================================

CREATE TABLE "plan_limits" (
    "plan_id" UUID NOT NULL,
    "limit_key" TEXT NOT NULL,
    "max_value" INTEGER,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "plan_limits_pkey" PRIMARY KEY ("plan_id","limit_key")
);
ALTER TABLE "plan_limits" ADD CONSTRAINT "plan_limits_plan_id_fkey"
  FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "tenant_limit_overrides" (
    "company_id" UUID NOT NULL,
    "limit_key" TEXT NOT NULL,
    "max_value" INTEGER,
    "reason" TEXT NOT NULL,
    "set_by_id" UUID,
    "set_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_limit_overrides_pkey" PRIMARY KEY ("company_id","limit_key")
);
ALTER TABLE "tenant_limit_overrides" ADD CONSTRAINT "tenant_limit_overrides_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tenant_limit_overrides" ADD CONSTRAINT "tenant_limit_overrides_set_by_id_fkey"
  FOREIGN KEY ("set_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Valid keys and values.
ALTER TABLE "plan_limits" ADD CONSTRAINT "plan_limits_key_chk"
  CHECK (limit_key IN ('projects', 'admins', 'brokers', 'customers', 'properties', 'storageMb'));
ALTER TABLE "plan_limits" ADD CONSTRAINT "plan_limits_value_chk" CHECK (max_value IS NULL OR max_value >= 0);
ALTER TABLE "tenant_limit_overrides" ADD CONSTRAINT "tenant_limit_overrides_key_chk"
  CHECK (limit_key IN ('projects', 'admins', 'brokers', 'customers', 'properties', 'storageMb'));
ALTER TABLE "tenant_limit_overrides" ADD CONSTRAINT "tenant_limit_overrides_value_chk" CHECK (max_value IS NULL OR max_value >= 0);
ALTER TABLE "tenant_limit_overrides" ADD CONSTRAINT "tenant_limit_overrides_reason_chk" CHECK (length(btrim(reason)) >= 3);

-- ------------------------------------------------------------------ RLS
-- Plan limits are a global catalogue: everyone reads, only platform/system writes.
ALTER TABLE public.plan_limits ENABLE ROW LEVEL SECURITY;
CREATE POLICY catalog_read ON public.plan_limits FOR SELECT TO app_api USING (true);
CREATE POLICY catalog_write ON public.plan_limits FOR ALL TO app_api
  USING ((SELECT app_private.cross_tenant_allowed()))
  WITH CHECK ((SELECT app_private.cross_tenant_allowed()));

-- Overrides: a company can read its own; only the platform (Super Admin) can change them.
ALTER TABLE public.tenant_limit_overrides ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_read_own ON public.tenant_limit_overrides FOR SELECT TO app_api
  USING (company_id = (SELECT app_private.current_company_id()) OR (SELECT app_private.cross_tenant_allowed()));
CREATE POLICY platform_write ON public.tenant_limit_overrides FOR ALL TO app_api
  USING ((SELECT app_private.cross_tenant_allowed()))
  WITH CHECK ((SELECT app_private.cross_tenant_allowed()));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.plan_limits, public.tenant_limit_overrides TO app_api;

-- ------------------------------------------------------------------ data: move plan columns
INSERT INTO "plan_limits" ("plan_id", "limit_key", "max_value", "updated_at")
SELECT p.id, v.key, v.val, now()
FROM "plans" p
CROSS JOIN LATERAL (VALUES
  ('admins', p.max_users),
  ('brokers', p.max_brokers),
  ('projects', p.max_projects),
  ('properties', p.max_properties),
  ('storageMb', p.storage_limit_mb)
) AS v(key, val)
WHERE v.val IS NOT NULL;

ALTER TABLE "plans" DROP CONSTRAINT IF EXISTS "plans_limits_chk";
ALTER TABLE "plans" DROP COLUMN "max_users",
                    DROP COLUMN "max_brokers",
                    DROP COLUMN "max_projects",
                    DROP COLUMN "max_properties",
                    DROP COLUMN "storage_limit_mb";
