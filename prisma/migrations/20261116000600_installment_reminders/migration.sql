-- =====================================================================================
-- Installment reminders sent to customers (email / in-app), automatic or manual.
-- Append-only log; the unique key makes the automatic job idempotent.
-- =====================================================================================

CREATE TABLE "installment_reminders" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "installment_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "recipient" TEXT,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "amount_due" DECIMAL(16,2) NOT NULL,
    "due_date" DATE NOT NULL,
    "dedupe_key" TEXT,
    "trigger" TEXT NOT NULL,
    "sent_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "installment_reminders_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "installment_reminders_installment_id_channel_dedupe_key_key"
  ON "installment_reminders"("installment_id", "channel", "dedupe_key");
CREATE INDEX "installment_reminders_company_id_customer_id_created_at_idx"
  ON "installment_reminders"("company_id", "customer_id", "created_at" DESC);
CREATE INDEX "installment_reminders_company_id_created_at_idx"
  ON "installment_reminders"("company_id", "created_at" DESC);

ALTER TABLE "installment_reminders" ADD CONSTRAINT "installment_reminders_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "installment_reminders" ADD CONSTRAINT "installment_reminders_installment_fkey"
  FOREIGN KEY ("installment_id") REFERENCES "installments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "installment_reminders" ADD CONSTRAINT "installment_reminders_customer_fkey"
  FOREIGN KEY ("customer_id", "company_id") REFERENCES "customers"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "installment_reminders" ADD CONSTRAINT "installment_reminders_values_chk" CHECK (
  kind IN ('DUE_SOON', 'DUE_TODAY', 'OVERDUE', 'MANUAL')
  AND channel IN ('EMAIL', 'IN_APP')
  AND status IN ('PENDING', 'SENT', 'LOGGED', 'FAILED', 'SKIPPED')
  AND trigger IN ('AUTO', 'MANUAL')
  AND amount_due >= 0);

ALTER TABLE public.installment_reminders ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.installment_reminders AS PERMISSIVE FOR ALL TO app_api
  USING (company_id = (SELECT app_private.current_company_id()) OR (SELECT app_private.cross_tenant_allowed()))
  WITH CHECK (company_id = (SELECT app_private.current_company_id()) OR (SELECT app_private.cross_tenant_allowed()));
-- Append-only log: a row is inserted as PENDING (which also claims the dedupe key, so two job
-- runs cannot both send), then only its delivery result may be filled in. Never deleted.
REVOKE UPDATE, DELETE ON public.installment_reminders FROM app_api;
GRANT SELECT, INSERT ON public.installment_reminders TO app_api;
GRANT UPDATE (status, error) ON public.installment_reminders TO app_api;
