-- =====================================================================================
-- 1. "Deleting" a company = archiving it (Super Admin). Nothing is removed; it can be restored.
-- 2. Company owners can ask the platform to close their company; the Super Admin decides.
-- =====================================================================================

ALTER TYPE "CompanyStatus" ADD VALUE IF NOT EXISTS 'ARCHIVED';

ALTER TABLE "companies" ADD COLUMN "archived_at" TIMESTAMPTZ(6);
ALTER TABLE "companies" ADD COLUMN "archive_reason" TEXT;

CREATE TABLE "company_closure_requests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "requested_by_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "decided_by_email" TEXT,
    "decision_note" TEXT,
    "decided_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "company_closure_requests_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "company_closure_requests_company_id_created_at_idx"
  ON "company_closure_requests"("company_id", "created_at" DESC);
CREATE INDEX "company_closure_requests_status_created_at_idx"
  ON "company_closure_requests"("status", "created_at" DESC);
-- At most one open request per company.
CREATE UNIQUE INDEX "company_closure_requests_one_pending"
  ON "company_closure_requests"("company_id") WHERE status = 'PENDING';

ALTER TABLE "company_closure_requests" ADD CONSTRAINT "company_closure_requests_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "company_closure_requests" ADD CONSTRAINT "company_closure_requests_requested_by_fkey"
  FOREIGN KEY ("requested_by_id", "company_id") REFERENCES "users"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "company_closure_requests" ADD CONSTRAINT "company_closure_requests_status_chk"
  CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'));

ALTER TABLE public.company_closure_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.company_closure_requests AS PERMISSIVE FOR ALL TO app_api
  USING (company_id = (SELECT app_private.current_company_id()) OR (SELECT app_private.cross_tenant_allowed()))
  WITH CHECK (company_id = (SELECT app_private.current_company_id()) OR (SELECT app_private.cross_tenant_allowed()));
-- Kept as history: never deleted; only the decision columns change.
REVOKE UPDATE, DELETE ON public.company_closure_requests FROM app_api;
GRANT SELECT, INSERT ON public.company_closure_requests TO app_api;
GRANT UPDATE (status, decided_by_email, decision_note, decided_at) ON public.company_closure_requests TO app_api;
