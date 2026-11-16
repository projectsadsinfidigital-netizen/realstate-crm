-- CreateEnum
CREATE TYPE "KycStatus" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED');

-- CreateEnum
CREATE TYPE "PaymentPurpose" AS ENUM ('NEW', 'RENEWAL', 'PLAN_CHANGE');

-- CreateEnum
CREATE TYPE "OwnershipVerificationStatus" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED');

-- CreateEnum
CREATE TYPE "DocumentCategory" AS ENUM ('PROJECT', 'LAYOUT_PLAN', 'PROPERTY', 'CUSTOMER_KYC', 'CUSTOMER_OTHER', 'BOOKING', 'ALLOTMENT_LETTER', 'AGREEMENT', 'PAYMENT_RECEIPT', 'OWNERSHIP', 'CANCELLATION', 'OTHER');

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "aadhaar_last4" CHAR(4),
ADD COLUMN     "kyc_status" "KycStatus" NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "kyc_verified_at" TIMESTAMPTZ(6),
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "pan_number" TEXT;

-- AlterTable
ALTER TABLE "properties" ADD COLUMN     "rate_unit" "AreaUnit";
UPDATE "properties" SET "rate_unit" = "area_unit" WHERE "rate_unit" IS NULL;
ALTER TABLE "properties" ALTER COLUMN "rate_unit" SET NOT NULL;

-- AlterTable
ALTER TABLE "subscription_payments" ADD COLUMN     "billing_cycle" "BillingCycle" NOT NULL,
ADD COLUMN     "gst_inclusive" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "gst_rate" DECIMAL(5,2) NOT NULL DEFAULT 0,
ADD COLUMN     "plan_id" UUID NOT NULL,
ADD COLUMN     "purpose" "PaymentPurpose" NOT NULL,
ADD COLUMN     "period_start" TIMESTAMPTZ(6),
ADD COLUMN     "period_end" TIMESTAMPTZ(6),
ALTER COLUMN "subscription_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "platform_settings" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updated_by_id" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "platform_settings_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "company_counters" (
    "company_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "company_counters_pkey" PRIMARY KEY ("company_id","key")
);

-- CreateTable
CREATE TABLE "ownership_records" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "percentage" DECIMAL(5,2) NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE,
    "verification_status" "OwnershipVerificationStatus" NOT NULL DEFAULT 'PENDING',
    "created_by_transfer_id" UUID,
    "ended_by_transfer_id" UUID,
    "notes" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ownership_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ownership_transfers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "transfer_number" TEXT NOT NULL,
    "transfer_date" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "approved_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ownership_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "category" "DocumentCategory" NOT NULL,
    "title" TEXT NOT NULL,
    "project_id" UUID,
    "layout_id" UUID,
    "property_id" UUID,
    "customer_id" UUID,
    "uploaded_by_id" UUID,
    "archived_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ownership_records_company_id_property_id_end_date_idx" ON "ownership_records"("company_id", "property_id", "end_date");

-- CreateIndex
CREATE INDEX "ownership_records_company_id_customer_id_idx" ON "ownership_records"("company_id", "customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "ownership_records_id_company_id_key" ON "ownership_records"("id", "company_id");

-- CreateIndex
CREATE INDEX "ownership_transfers_company_id_property_id_idx" ON "ownership_transfers"("company_id", "property_id");

-- CreateIndex
CREATE UNIQUE INDEX "ownership_transfers_company_id_transfer_number_key" ON "ownership_transfers"("company_id", "transfer_number");

-- CreateIndex
CREATE UNIQUE INDEX "ownership_transfers_id_company_id_key" ON "ownership_transfers"("id", "company_id");

-- CreateIndex
CREATE INDEX "documents_company_id_project_id_idx" ON "documents"("company_id", "project_id");

-- CreateIndex
CREATE INDEX "documents_company_id_property_id_idx" ON "documents"("company_id", "property_id");

-- CreateIndex
CREATE INDEX "documents_company_id_customer_id_idx" ON "documents"("company_id", "customer_id");

-- CreateIndex
CREATE INDEX "subscription_payments_status_idx" ON "subscription_payments"("status");

-- AddForeignKey
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_counters" ADD CONSTRAINT "company_counters_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ownership_records" ADD CONSTRAINT "ownership_records_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ownership_records" ADD CONSTRAINT "ownership_records_property_id_company_id_fkey" FOREIGN KEY ("property_id", "company_id") REFERENCES "properties"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ownership_records" ADD CONSTRAINT "ownership_records_customer_id_company_id_fkey" FOREIGN KEY ("customer_id", "company_id") REFERENCES "customers"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ownership_records" ADD CONSTRAINT "ownership_records_created_by_transfer_id_company_id_fkey" FOREIGN KEY ("created_by_transfer_id", "company_id") REFERENCES "ownership_transfers"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ownership_records" ADD CONSTRAINT "ownership_records_ended_by_transfer_id_company_id_fkey" FOREIGN KEY ("ended_by_transfer_id", "company_id") REFERENCES "ownership_transfers"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ownership_transfers" ADD CONSTRAINT "ownership_transfers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ownership_transfers" ADD CONSTRAINT "ownership_transfers_property_id_company_id_fkey" FOREIGN KEY ("property_id", "company_id") REFERENCES "properties"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_file_id_company_id_fkey" FOREIGN KEY ("file_id", "company_id") REFERENCES "files"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_project_id_company_id_fkey" FOREIGN KEY ("project_id", "company_id") REFERENCES "projects"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_layout_id_company_id_fkey" FOREIGN KEY ("layout_id", "company_id") REFERENCES "layouts"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_property_id_company_id_fkey" FOREIGN KEY ("property_id", "company_id") REFERENCES "properties"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_customer_id_company_id_fkey" FOREIGN KEY ("customer_id", "company_id") REFERENCES "customers"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =====================================================================================
-- Security & integrity for the new tables (hand-written)
-- =====================================================================================

-- Tenant isolation
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['company_counters', 'ownership_records', 'ownership_transfers', 'documents'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON public.%I AS PERMISSIVE FOR ALL TO app_api
         USING (company_id = (SELECT app_private.current_company_id())
                OR (SELECT app_private.cross_tenant_allowed()))
         WITH CHECK (company_id = (SELECT app_private.current_company_id())
                OR (SELECT app_private.cross_tenant_allowed()))', t);
  END LOOP;
END $$;

-- Platform settings: readable by the application, writable only in platform/system mode.
ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY catalog_read ON public.platform_settings FOR SELECT TO app_api USING (true);
CREATE POLICY catalog_write ON public.platform_settings FOR ALL TO app_api
  USING ((SELECT app_private.cross_tenant_allowed()))
  WITH CHECK ((SELECT app_private.cross_tenant_allowed()));

-- Explicit grants (default privileges cover them too; kept for clarity on other hosts).
GRANT SELECT, INSERT, UPDATE, DELETE ON public.platform_settings, public.company_counters,
  public.ownership_records, public.ownership_transfers, public.documents TO app_api;

-- History must never be destroyed by the application.
REVOKE DELETE ON public.ownership_records FROM app_api;
REVOKE UPDATE, DELETE ON public.ownership_transfers FROM app_api;
REVOKE DELETE ON public.documents, public.files FROM app_api;
REVOKE DELETE ON public.projects, public.layouts, public.properties, public.customers FROM app_api;
REVOKE DELETE ON public.subscriptions, public.subscription_payments FROM app_api;

-- Supabase Data API lockdown for the new tables (no-op on plain PostgreSQL).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON public.platform_settings, public.company_counters, public.ownership_records,
             public.ownership_transfers, public.documents FROM anon, authenticated';
  END IF;
END $$;

-- Invoice numbers: one platform-wide sequence.
CREATE SEQUENCE IF NOT EXISTS public.invoice_number_seq START 1;
GRANT USAGE, SELECT ON SEQUENCE public.invoice_number_seq TO app_api;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON SEQUENCE public.invoice_number_seq FROM anon, authenticated';
  END IF;
END $$;

-- A document belongs to exactly one record.
ALTER TABLE public.documents ADD CONSTRAINT documents_single_owner_chk
  CHECK (num_nonnulls(project_id, layout_id, property_id, customer_id) = 1);

-- Ownership sanity.
ALTER TABLE public.ownership_records ADD CONSTRAINT ownership_percentage_chk
  CHECK (percentage > 0 AND percentage <= 100);
ALTER TABLE public.ownership_records ADD CONSTRAINT ownership_dates_chk
  CHECK (end_date IS NULL OR end_date >= start_date);

-- Backstop for the service-level check: active ownership of a property never exceeds 100 %.
CREATE OR REPLACE FUNCTION app_private.ownership_total_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  total numeric;
BEGIN
  SELECT coalesce(sum(percentage), 0) INTO total
  FROM public.ownership_records
  WHERE property_id = NEW.property_id AND end_date IS NULL;
  IF total > 100 THEN
    RAISE EXCEPTION 'active ownership of property % would be % %%', NEW.property_id, total
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_private.ownership_total_check() FROM PUBLIC;

CREATE CONSTRAINT TRIGGER ownership_total_check
  AFTER INSERT OR UPDATE ON public.ownership_records
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION app_private.ownership_total_check();

-- Codes and money checks.
ALTER TABLE public.customers ADD CONSTRAINT customers_aadhaar_last4_chk
  CHECK (aadhaar_last4 IS NULL OR aadhaar_last4 ~ '^[0-9]{4}$');
ALTER TABLE public.subscription_payments ADD CONSTRAINT subscription_payments_gst_chk
  CHECK (gst_rate >= 0 AND gst_rate <= 100);
