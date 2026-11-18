-- =====================================================================================
-- Phase F: buildings (towers / blocks with floors), expenses, expense permissions.
-- =====================================================================================

-- ------------------------------------------------------------------ buildings
CREATE TABLE "buildings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "floors_above_ground" INTEGER NOT NULL,
    "basements" INTEGER NOT NULL DEFAULT 0,
    "description" TEXT,
    "archived_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "buildings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "buildings_floors_chk" CHECK (floors_above_ground BETWEEN 0 AND 200 AND basements BETWEEN 0 AND 5)
);
CREATE UNIQUE INDEX "buildings_company_id_project_id_code_key" ON "buildings"("company_id", "project_id", "code");
CREATE UNIQUE INDEX "buildings_id_company_id_key" ON "buildings"("id", "company_id");
CREATE INDEX "buildings_company_id_project_id_idx" ON "buildings"("company_id", "project_id");
ALTER TABLE "buildings" ADD CONSTRAINT "buildings_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "buildings" ADD CONSTRAINT "buildings_project_id_company_id_fkey"
  FOREIGN KEY ("project_id", "company_id") REFERENCES "projects"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "properties" ADD COLUMN "building_id" UUID;
CREATE INDEX "properties_company_id_building_id_idx" ON "properties"("company_id", "building_id");
ALTER TABLE "properties" ADD CONSTRAINT "properties_building_id_company_id_fkey"
  FOREIGN KEY ("building_id", "company_id") REFERENCES "buildings"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE public.buildings ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.buildings AS PERMISSIVE FOR ALL TO app_api
  USING (company_id = (SELECT app_private.current_company_id()) OR (SELECT app_private.cross_tenant_allowed()))
  WITH CHECK (company_id = (SELECT app_private.current_company_id()) OR (SELECT app_private.cross_tenant_allowed()));
CREATE POLICY broker_project_scope ON public.buildings AS RESTRICTIVE FOR ALL TO app_api
  USING ((SELECT app_private.current_broker_id()) IS NULL OR project_id IN (SELECT app_private.broker_visible_project_ids()));
-- Buildings are archived, never deleted.
REVOKE DELETE ON public.buildings FROM app_api;

-- Existing units: turn each distinct (project, block) into a building and link its units.
WITH blocks AS (
  SELECT company_id, project_id, btrim(block) AS name,
         GREATEST(COALESCE(MAX(floor_number), 0), 0) AS top_floor,
         LEAST(GREATEST(-COALESCE(MIN(floor_number), 0), 0), 5) AS basements,
         row_number() OVER (PARTITION BY company_id, project_id ORDER BY btrim(block)) AS n
  FROM properties
  WHERE block IS NOT NULL AND btrim(block) <> ''
  GROUP BY company_id, project_id, btrim(block)
)
INSERT INTO buildings (company_id, project_id, name, code, floors_above_ground, basements, updated_at)
SELECT company_id, project_id, name, 'B' || n, LEAST(top_floor, 200), basements, now() FROM blocks;

UPDATE properties p SET building_id = b.id
FROM buildings b
WHERE b.company_id = p.company_id AND b.project_id = p.project_id AND b.name = btrim(p.block);

-- If old data repeats a unit number on the same floor, keep only the first one linked
-- (the others stay as they were, with their block text) so the rule below can apply.
UPDATE properties SET building_id = NULL
WHERE id IN (
  SELECT id FROM (
    SELECT id, row_number() OVER (PARTITION BY building_id, floor_number, lower(unit_number) ORDER BY created_at, id) AS rn
    FROM properties WHERE building_id IS NOT NULL AND unit_number IS NOT NULL
  ) d WHERE rn > 1
);

-- One unit number per floor of a building.
CREATE UNIQUE INDEX "properties_building_floor_unit_key"
  ON "properties"("building_id", "floor_number", lower("unit_number"))
  WHERE "building_id" IS NOT NULL AND "unit_number" IS NOT NULL;

-- ------------------------------------------------------------------ expenses
CREATE TABLE "expenses" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "expense_number" TEXT NOT NULL,
    "project_id" UUID,
    "category" TEXT NOT NULL,
    "expense_date" DATE NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "payment_method" "PaymentMethod" NOT NULL,
    "paid_to" TEXT NOT NULL,
    "reference_number" TEXT,
    "description" TEXT,
    "receipt_file_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'RECORDED',
    "void_reason" TEXT,
    "voided_at" TIMESTAMPTZ(6),
    "voided_by_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "expenses_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "expenses_values_chk" CHECK (
      amount > 0
      AND status IN ('RECORDED', 'VOID')
      AND (status = 'RECORDED' OR (void_reason IS NOT NULL AND voided_at IS NOT NULL))
      AND category IN ('LAND_PURCHASE', 'CONSTRUCTION', 'MATERIALS', 'LABOUR', 'APPROVALS_LEGAL', 'MARKETING',
                       'SALARIES', 'OFFICE_UTILITIES', 'TAXES_FEES', 'MAINTENANCE', 'OTHER'))
);
CREATE UNIQUE INDEX "expenses_company_id_expense_number_key" ON "expenses"("company_id", "expense_number");
CREATE INDEX "expenses_company_id_expense_date_idx" ON "expenses"("company_id", "expense_date" DESC);
CREATE INDEX "expenses_company_id_project_id_idx" ON "expenses"("company_id", "project_id");
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_project_id_company_id_fkey"
  FOREIGN KEY ("project_id", "company_id") REFERENCES "projects"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_receipt_file_id_company_id_fkey"
  FOREIGN KEY ("receipt_file_id", "company_id") REFERENCES "files"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_created_by_id_fkey"
  FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.expenses AS PERMISSIVE FOR ALL TO app_api
  USING (company_id = (SELECT app_private.current_company_id()) OR (SELECT app_private.cross_tenant_allowed()))
  WITH CHECK (company_id = (SELECT app_private.current_company_id()) OR (SELECT app_private.cross_tenant_allowed()));
-- Financial record: never deleted (voided instead).
REVOKE DELETE ON public.expenses FROM app_api;

-- ------------------------------------------------------------------ permissions
INSERT INTO public.permissions (key, module, scope, description) VALUES
  ('expenses:read', 'expenses', 'COMPANY', 'View expenses'),
  ('expenses:manage', 'expenses', 'COMPANY', 'Record, edit and void expenses')
ON CONFLICT (key) DO NOTHING;

-- Defaults for existing companies (owners can change admin roles afterwards):
-- owner + company admin: both; accountant: both; manager: read.
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM public.roles r CROSS JOIN public.permissions p
WHERE r.scope = 'COMPANY' AND r.key IN ('OWNER', 'COMPANY_ADMIN', 'ACCOUNTANT') AND p.key IN ('expenses:read', 'expenses:manage')
ON CONFLICT DO NOTHING;
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM public.roles r CROSS JOIN public.permissions p
WHERE r.scope = 'COMPANY' AND r.key = 'MANAGER' AND p.key = 'expenses:read'
ON CONFLICT DO NOTHING;

-- Plans that list their modules explicitly get the new "expenses" module switched on
-- (plans without module rows already include every module). The Super Admin can turn it off.
INSERT INTO public.plan_features (plan_id, feature_key, enabled)
SELECT DISTINCT plan_id, 'expenses', true FROM public.plan_features
ON CONFLICT (plan_id, feature_key) DO NOTHING;
