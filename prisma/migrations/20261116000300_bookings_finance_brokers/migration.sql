-- CreateEnum
CREATE TYPE "BookingStatus" AS ENUM ('PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "BookingPaymentStatus" AS ENUM ('UNPAID', 'PARTIALLY_PAID', 'PAID');

-- CreateEnum
CREATE TYPE "TransactionType" AS ENUM ('PAYMENT', 'REFUND');

-- CreateEnum
CREATE TYPE "TransactionCategory" AS ENUM ('BOOKING_AMOUNT', 'DOWN_PAYMENT', 'INSTALLMENT', 'ADDITIONAL', 'REFUND', 'OTHER');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE', 'OTHER');

-- CreateEnum
CREATE TYPE "TransactionStatus" AS ENUM ('PENDING', 'SUCCESS', 'FAILED', 'REFUNDED', 'REVERSED');

-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "RefundStatus" AS ENUM ('PENDING', 'PAID', 'CANCELLED');

-- CreateEnum
CREATE TYPE "BrokerStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "CommissionBasis" AS ENUM ('COLLECTED_AMOUNT', 'BOOKING_AMOUNT', 'AGREED_PRICE');

-- CreateEnum
CREATE TYPE "CommissionKind" AS ENUM ('DIRECT', 'UPLINE', 'REVERSAL', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "CommissionStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'PAYABLE', 'PAID', 'REVERSED');

-- CreateEnum
CREATE TYPE "PayoutStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'PAID', 'CANCELLED');

-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "booking_id" UUID;

-- AlterTable
ALTER TABLE "layouts" ADD COLUMN     "grid_columns" INTEGER NOT NULL DEFAULT 10;

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "dedupe_key" TEXT,
ADD COLUMN     "link" TEXT;

-- AlterTable
ALTER TABLE "properties" ADD COLUMN     "layout_col" INTEGER,
ADD COLUMN     "layout_row" INTEGER;

-- CreateTable
CREATE TABLE "bookings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "booking_number" TEXT NOT NULL,
    "project_id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "broker_id" UUID,
    "booking_date" DATE NOT NULL,
    "agreed_price" DECIMAL(16,2) NOT NULL,
    "booking_amount" DECIMAL(16,2) NOT NULL,
    "payment_status" "BookingPaymentStatus" NOT NULL DEFAULT 'UNPAID',
    "status" "BookingStatus" NOT NULL DEFAULT 'PENDING',
    "reference_number" TEXT,
    "notes" TEXT,
    "created_by_id" UUID,
    "confirmed_by_id" UUID,
    "confirmed_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "bookings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "allotments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "allotment_number" TEXT NOT NULL,
    "issued_by_id" UUID,
    "issued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "allotments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "installments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "installment_number" INTEGER NOT NULL,
    "due_date" DATE NOT NULL,
    "due_amount" DECIMAL(16,2) NOT NULL,
    "description" TEXT,
    "cancelled_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "installments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transactions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "transaction_number" TEXT NOT NULL,
    "booking_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "type" "TransactionType" NOT NULL,
    "category" "TransactionCategory" NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "payment_method" "PaymentMethod" NOT NULL,
    "transaction_reference" TEXT,
    "payment_date" DATE NOT NULL,
    "status" "TransactionStatus" NOT NULL DEFAULT 'PENDING',
    "notes" TEXT,
    "created_by_id" UUID,
    "verified_by_id" UUID,
    "verified_at" TIMESTAMPTZ(6),
    "status_reason" TEXT,
    "refund_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "receipts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "transaction_id" UUID NOT NULL,
    "receipt_number" TEXT NOT NULL,
    "issued_by_id" UUID,
    "issued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_adjustments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "created_by_id" UUID,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_cancellations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "refund_amount" DECIMAL(16,2) NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "requested_by_id" UUID,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "decision_remarks" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_cancellations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refunds" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "refund_number" TEXT NOT NULL,
    "booking_id" UUID NOT NULL,
    "transaction_id" UUID,
    "amount" DECIMAL(16,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "RefundStatus" NOT NULL DEFAULT 'PENDING',
    "created_by_id" UUID,
    "paid_by_id" UUID,
    "paid_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refunds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "broker_profiles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "broker_code" TEXT NOT NULL,
    "referral_code" TEXT NOT NULL,
    "upline_broker_id" UUID,
    "level_id" UUID NOT NULL,
    "joining_date" DATE NOT NULL,
    "status" "BrokerStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "broker_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "broker_referrals" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "broker_id" UUID NOT NULL,
    "from_upline_id" UUID,
    "to_upline_id" UUID,
    "reason" TEXT,
    "changed_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "broker_referrals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commission_levels" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "rank" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commission_levels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commission_rules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "level_id" UUID NOT NULL,
    "direct_rate" DECIMAL(6,3),
    "upline_rate" DECIMAL(6,3),
    "basis" "CommissionBasis" NOT NULL DEFAULT 'COLLECTED_AMOUNT',
    "cap_amount" DECIMAL(16,2),
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commission_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promotion_rules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "target_level_id" UUID NOT NULL,
    "min_personal_booking_value" DECIMAL(16,2),
    "min_personal_collected" DECIMAL(16,2),
    "min_team_bookings" INTEGER,
    "min_team_collected" DECIMAL(16,2),
    "min_active_team_members" INTEGER,
    "requires_approval" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "updated_by_id" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "promotion_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promotion_history" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "broker_id" UUID NOT NULL,
    "from_level_code" TEXT NOT NULL,
    "to_level_code" TEXT NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "metrics" JSONB NOT NULL DEFAULT '{}',
    "recommended_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "effective_date" DATE,
    "remarks" TEXT,

    CONSTRAINT "promotion_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commissions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "commission_number" TEXT NOT NULL,
    "dedupe_key" TEXT NOT NULL,
    "booking_id" UUID,
    "transaction_id" UUID,
    "broker_id" UUID NOT NULL,
    "selling_broker_id" UUID,
    "kind" "CommissionKind" NOT NULL,
    "upline_generation" INTEGER,
    "level_snapshot" TEXT NOT NULL,
    "rate_snapshot" DECIMAL(6,3) NOT NULL,
    "basis" "CommissionBasis",
    "rule_id" UUID,
    "eligible_amount" DECIMAL(16,2) NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "status" "CommissionStatus" NOT NULL DEFAULT 'PENDING',
    "reversal_of_id" UUID,
    "remarks" TEXT,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "payout_id" UUID,
    "paid_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commission_payouts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "payout_number" TEXT NOT NULL,
    "broker_id" UUID NOT NULL,
    "total_amount" DECIMAL(16,2) NOT NULL,
    "status" "PayoutStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
    "method" "PaymentMethod",
    "reference" TEXT,
    "notes" TEXT,
    "created_by_id" UUID,
    "approved_by_id" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "paid_by_id" UUID,
    "paid_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commission_payouts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "bookings_company_id_status_idx" ON "bookings"("company_id", "status");

-- CreateIndex
CREATE INDEX "bookings_company_id_customer_id_idx" ON "bookings"("company_id", "customer_id");

-- CreateIndex
CREATE INDEX "bookings_company_id_broker_id_idx" ON "bookings"("company_id", "broker_id");

-- CreateIndex
CREATE UNIQUE INDEX "bookings_company_id_booking_number_key" ON "bookings"("company_id", "booking_number");

-- CreateIndex
CREATE UNIQUE INDEX "bookings_id_company_id_key" ON "bookings"("id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "allotments_booking_id_company_id_key" ON "allotments"("booking_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "allotments_company_id_allotment_number_key" ON "allotments"("company_id", "allotment_number");

-- CreateIndex
CREATE INDEX "installments_company_id_due_date_idx" ON "installments"("company_id", "due_date");

-- CreateIndex
CREATE UNIQUE INDEX "installments_booking_id_installment_number_key" ON "installments"("booking_id", "installment_number");

-- CreateIndex
CREATE INDEX "transactions_company_id_booking_id_idx" ON "transactions"("company_id", "booking_id");

-- CreateIndex
CREATE INDEX "transactions_company_id_status_payment_date_idx" ON "transactions"("company_id", "status", "payment_date");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_company_id_transaction_number_key" ON "transactions"("company_id", "transaction_number");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_id_company_id_key" ON "transactions"("id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "receipts_transaction_id_company_id_key" ON "receipts"("transaction_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "receipts_company_id_receipt_number_key" ON "receipts"("company_id", "receipt_number");

-- CreateIndex
CREATE INDEX "booking_adjustments_company_id_booking_id_idx" ON "booking_adjustments"("company_id", "booking_id");

-- CreateIndex
CREATE INDEX "booking_cancellations_company_id_booking_id_idx" ON "booking_cancellations"("company_id", "booking_id");

-- At most one open (PENDING) cancellation request per booking.
CREATE UNIQUE INDEX "booking_cancellations_one_pending" ON "booking_cancellations"("booking_id") WHERE status = 'PENDING';

-- CreateIndex
CREATE INDEX "refunds_company_id_status_idx" ON "refunds"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_company_id_refund_number_key" ON "refunds"("company_id", "refund_number");

-- CreateIndex
CREATE INDEX "broker_profiles_company_id_upline_broker_id_idx" ON "broker_profiles"("company_id", "upline_broker_id");

-- CreateIndex
CREATE UNIQUE INDEX "broker_profiles_user_id_company_id_key" ON "broker_profiles"("user_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "broker_profiles_company_id_broker_code_key" ON "broker_profiles"("company_id", "broker_code");

-- CreateIndex
CREATE UNIQUE INDEX "broker_profiles_company_id_referral_code_key" ON "broker_profiles"("company_id", "referral_code");

-- CreateIndex
CREATE UNIQUE INDEX "broker_profiles_id_company_id_key" ON "broker_profiles"("id", "company_id");

-- CreateIndex
CREATE INDEX "broker_referrals_company_id_broker_id_idx" ON "broker_referrals"("company_id", "broker_id");

-- CreateIndex
CREATE UNIQUE INDEX "commission_levels_company_id_code_key" ON "commission_levels"("company_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "commission_levels_company_id_rank_key" ON "commission_levels"("company_id", "rank");

-- CreateIndex
CREATE UNIQUE INDEX "commission_levels_id_company_id_key" ON "commission_levels"("id", "company_id");

-- CreateIndex
CREATE INDEX "commission_rules_company_id_level_id_effective_from_idx" ON "commission_rules"("company_id", "level_id", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "commission_rules_id_company_id_key" ON "commission_rules"("id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "promotion_rules_company_id_target_level_id_key" ON "promotion_rules"("company_id", "target_level_id");

-- CreateIndex
CREATE INDEX "promotion_history_company_id_status_idx" ON "promotion_history"("company_id", "status");

-- CreateIndex
CREATE INDEX "promotion_history_company_id_broker_id_idx" ON "promotion_history"("company_id", "broker_id");

-- CreateIndex
CREATE INDEX "commissions_company_id_broker_id_status_idx" ON "commissions"("company_id", "broker_id", "status");

-- CreateIndex
CREATE INDEX "commissions_company_id_booking_id_idx" ON "commissions"("company_id", "booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "commissions_company_id_dedupe_key_key" ON "commissions"("company_id", "dedupe_key");

-- CreateIndex
CREATE UNIQUE INDEX "commissions_company_id_commission_number_key" ON "commissions"("company_id", "commission_number");

-- CreateIndex
CREATE INDEX "commission_payouts_company_id_status_idx" ON "commission_payouts"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "commission_payouts_company_id_payout_number_key" ON "commission_payouts"("company_id", "payout_number");

-- CreateIndex
CREATE UNIQUE INDEX "commission_payouts_id_company_id_key" ON "commission_payouts"("id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_company_id_user_id_dedupe_key_key" ON "notifications"("company_id", "user_id", "dedupe_key");

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_booking_id_company_id_fkey" FOREIGN KEY ("booking_id", "company_id") REFERENCES "bookings"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_property_id_company_id_fkey" FOREIGN KEY ("property_id", "company_id") REFERENCES "properties"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_customer_id_company_id_fkey" FOREIGN KEY ("customer_id", "company_id") REFERENCES "customers"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_broker_id_company_id_fkey" FOREIGN KEY ("broker_id", "company_id") REFERENCES "broker_profiles"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "allotments" ADD CONSTRAINT "allotments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "allotments" ADD CONSTRAINT "allotments_booking_id_company_id_fkey" FOREIGN KEY ("booking_id", "company_id") REFERENCES "bookings"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "installments" ADD CONSTRAINT "installments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "installments" ADD CONSTRAINT "installments_booking_id_company_id_fkey" FOREIGN KEY ("booking_id", "company_id") REFERENCES "bookings"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_booking_id_company_id_fkey" FOREIGN KEY ("booking_id", "company_id") REFERENCES "bookings"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_transaction_id_company_id_fkey" FOREIGN KEY ("transaction_id", "company_id") REFERENCES "transactions"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_adjustments" ADD CONSTRAINT "booking_adjustments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_adjustments" ADD CONSTRAINT "booking_adjustments_booking_id_company_id_fkey" FOREIGN KEY ("booking_id", "company_id") REFERENCES "bookings"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_cancellations" ADD CONSTRAINT "booking_cancellations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_cancellations" ADD CONSTRAINT "booking_cancellations_booking_id_company_id_fkey" FOREIGN KEY ("booking_id", "company_id") REFERENCES "bookings"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_booking_id_company_id_fkey" FOREIGN KEY ("booking_id", "company_id") REFERENCES "bookings"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "broker_profiles" ADD CONSTRAINT "broker_profiles_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "broker_profiles" ADD CONSTRAINT "broker_profiles_user_id_company_id_fkey" FOREIGN KEY ("user_id", "company_id") REFERENCES "users"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "broker_profiles" ADD CONSTRAINT "broker_profiles_upline_broker_id_company_id_fkey" FOREIGN KEY ("upline_broker_id", "company_id") REFERENCES "broker_profiles"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "broker_profiles" ADD CONSTRAINT "broker_profiles_level_id_company_id_fkey" FOREIGN KEY ("level_id", "company_id") REFERENCES "commission_levels"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "broker_referrals" ADD CONSTRAINT "broker_referrals_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "broker_referrals" ADD CONSTRAINT "broker_referrals_broker_id_company_id_fkey" FOREIGN KEY ("broker_id", "company_id") REFERENCES "broker_profiles"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_levels" ADD CONSTRAINT "commission_levels_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_rules" ADD CONSTRAINT "commission_rules_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_rules" ADD CONSTRAINT "commission_rules_level_id_company_id_fkey" FOREIGN KEY ("level_id", "company_id") REFERENCES "commission_levels"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_rules" ADD CONSTRAINT "promotion_rules_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_rules" ADD CONSTRAINT "promotion_rules_target_level_id_company_id_fkey" FOREIGN KEY ("target_level_id", "company_id") REFERENCES "commission_levels"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_history" ADD CONSTRAINT "promotion_history_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_history" ADD CONSTRAINT "promotion_history_broker_id_company_id_fkey" FOREIGN KEY ("broker_id", "company_id") REFERENCES "broker_profiles"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commissions" ADD CONSTRAINT "commissions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commissions" ADD CONSTRAINT "commissions_booking_id_company_id_fkey" FOREIGN KEY ("booking_id", "company_id") REFERENCES "bookings"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commissions" ADD CONSTRAINT "commissions_transaction_id_company_id_fkey" FOREIGN KEY ("transaction_id", "company_id") REFERENCES "transactions"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commissions" ADD CONSTRAINT "commissions_broker_id_company_id_fkey" FOREIGN KEY ("broker_id", "company_id") REFERENCES "broker_profiles"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commissions" ADD CONSTRAINT "commissions_rule_id_company_id_fkey" FOREIGN KEY ("rule_id", "company_id") REFERENCES "commission_rules"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commissions" ADD CONSTRAINT "commissions_payout_id_company_id_fkey" FOREIGN KEY ("payout_id", "company_id") REFERENCES "commission_payouts"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_payouts" ADD CONSTRAINT "commission_payouts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_payouts" ADD CONSTRAINT "commission_payouts_broker_id_company_id_fkey" FOREIGN KEY ("broker_id", "company_id") REFERENCES "broker_profiles"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- =====================================================================================
-- Security & integrity for bookings, finance, brokers and commission (hand-written)
-- =====================================================================================

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'bookings', 'allotments', 'installments', 'transactions', 'receipts', 'booking_adjustments',
    'booking_cancellations', 'refunds', 'broker_profiles', 'broker_referrals', 'commission_levels',
    'commission_rules', 'promotion_rules', 'promotion_history', 'commissions', 'commission_payouts'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON public.%I AS PERMISSIVE FOR ALL TO app_api
         USING (company_id = (SELECT app_private.current_company_id())
                OR (SELECT app_private.cross_tenant_allowed()))
         WITH CHECK (company_id = (SELECT app_private.current_company_id())
                OR (SELECT app_private.cross_tenant_allowed()))', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO app_api', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------- immutable financial history
-- Nothing financial is ever deleted by the application.
REVOKE DELETE ON public.bookings, public.allotments, public.installments, public.transactions, public.receipts,
  public.booking_adjustments, public.booking_cancellations, public.refunds, public.broker_profiles,
  public.broker_referrals, public.commission_levels, public.commission_rules, public.promotion_history,
  public.commissions, public.commission_payouts FROM app_api;

-- Transactions: amounts / dates / references are frozen; only the status trail can change.
REVOKE UPDATE ON public.transactions FROM app_api;
GRANT UPDATE (status, verified_by_id, verified_at, status_reason, refund_id) ON public.transactions TO app_api;

-- Commission ledger: amounts frozen; corrections are new REVERSAL / ADJUSTMENT rows.
REVOKE UPDATE ON public.commissions FROM app_api;
GRANT UPDATE (status, decided_by_id, decided_at, payout_id, paid_at) ON public.commissions TO app_api;

-- Commission rules: never edited, only closed (effective_to) and replaced.
REVOKE UPDATE ON public.commission_rules FROM app_api;
GRANT UPDATE (effective_to) ON public.commission_rules TO app_api;

-- Receipts, allotments and upline history are write-once.
REVOKE UPDATE ON public.receipts, public.allotments, public.broker_referrals FROM app_api;

-- ---------------------------------------------------------------- double booking & duplicates
-- At most one live booking per property, whatever the application does.
CREATE UNIQUE INDEX bookings_one_live_per_property ON public.bookings (property_id)
  WHERE status IN ('PENDING', 'CONFIRMED', 'COMPLETED');

-- The same payment reference cannot be recorded twice (per company + method), unless the earlier one failed.
CREATE UNIQUE INDEX transactions_unique_reference ON public.transactions
  (company_id, payment_method, lower(transaction_reference))
  WHERE type = 'PAYMENT' AND transaction_reference IS NOT NULL AND status <> 'FAILED';

-- One plot per grid cell inside a layout.
CREATE UNIQUE INDEX properties_grid_position_key ON public.properties (layout_id, layout_row, layout_col)
  WHERE layout_row IS NOT NULL AND layout_col IS NOT NULL;

-- ---------------------------------------------------------------- checks
ALTER TABLE public.bookings ADD CONSTRAINT bookings_amounts_chk
  CHECK (agreed_price > 0 AND booking_amount >= 0 AND booking_amount <= agreed_price);
ALTER TABLE public.transactions ADD CONSTRAINT transactions_amount_chk CHECK (amount > 0);
ALTER TABLE public.installments ADD CONSTRAINT installments_amount_chk CHECK (due_amount > 0 AND installment_number > 0);
ALTER TABLE public.refunds ADD CONSTRAINT refunds_amount_chk CHECK (amount > 0);
ALTER TABLE public.booking_cancellations ADD CONSTRAINT cancellations_refund_chk CHECK (refund_amount >= 0);
ALTER TABLE public.booking_adjustments ADD CONSTRAINT adjustments_amount_chk CHECK (amount <> 0);
ALTER TABLE public.commission_payouts ADD CONSTRAINT payouts_amount_chk CHECK (total_amount > 0);
ALTER TABLE public.commission_rules ADD CONSTRAINT commission_rules_rates_chk CHECK (
  (direct_rate IS NULL OR (direct_rate >= 0 AND direct_rate <= 100))
  AND (upline_rate IS NULL OR (upline_rate >= 0 AND upline_rate <= 100))
  AND (cap_amount IS NULL OR cap_amount >= 0)
  AND (effective_to IS NULL OR effective_to >= effective_from));
ALTER TABLE public.commission_levels ADD CONSTRAINT commission_levels_rank_chk CHECK (rank > 0);
ALTER TABLE public.layouts ADD CONSTRAINT layouts_grid_columns_chk CHECK (grid_columns BETWEEN 1 AND 100);
ALTER TABLE public.properties ADD CONSTRAINT properties_grid_chk
  CHECK (coalesce(layout_row, 0) >= 0 AND coalesce(layout_col, 0) >= 0);
ALTER TABLE public.broker_profiles ADD CONSTRAINT broker_not_own_upline_chk CHECK (upline_broker_id IS NULL OR upline_broker_id <> id);

-- Documents may now also belong to a booking (still exactly one owner).
ALTER TABLE public.documents DROP CONSTRAINT documents_single_owner_chk;
ALTER TABLE public.documents ADD CONSTRAINT documents_single_owner_chk
  CHECK (num_nonnulls(project_id, layout_id, property_id, customer_id, booking_id) = 1);
CREATE INDEX documents_company_id_booking_id_idx ON public.documents (company_id, booking_id);

-- ---------------------------------------------------------------- broker hierarchy: no cycles
CREATE OR REPLACE FUNCTION app_private.broker_no_cycle() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  cur uuid := NEW.upline_broker_id;
  hops int := 0;
BEGIN
  WHILE cur IS NOT NULL LOOP
    IF cur = NEW.id THEN
      RAISE EXCEPTION 'broker hierarchy cycle: % cannot be under its own downline', NEW.id USING ERRCODE = 'check_violation';
    END IF;
    hops := hops + 1;
    IF hops > 1000 THEN
      RAISE EXCEPTION 'broker hierarchy too deep' USING ERRCODE = 'check_violation';
    END IF;
    SELECT upline_broker_id INTO cur FROM public.broker_profiles WHERE id = cur;
  END LOOP;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_private.broker_no_cycle() FROM PUBLIC;

CREATE TRIGGER broker_no_cycle
  BEFORE INSERT OR UPDATE OF upline_broker_id ON public.broker_profiles
  FOR EACH ROW EXECUTE FUNCTION app_private.broker_no_cycle();

-- ---------------------------------------------------------------- defaults for existing companies
-- Levels P1–P3. Only P1 has a known rate (2 % direct, on collected money); P2/P3 stay unconfigured.
INSERT INTO public.commission_levels (company_id, code, name, rank)
SELECT c.id, l.code, l.code, l.rank
FROM public.companies c
CROSS JOIN (VALUES ('P1', 1), ('P2', 2), ('P3', 3)) AS l(code, rank)
ON CONFLICT DO NOTHING;

INSERT INTO public.commission_rules (company_id, level_id, direct_rate, basis, effective_from)
SELECT cl.company_id, cl.id, 2.000, 'COLLECTED_AMOUNT', DATE '2026-01-01'
FROM public.commission_levels cl
WHERE cl.code = 'P1'
  AND NOT EXISTS (SELECT 1 FROM public.commission_rules r WHERE r.level_id = cl.id);

-- ---------------------------------------------------------------- new permissions for existing companies
INSERT INTO public.permissions (key, module, scope, description) VALUES
  ('cancellations:approve', 'bookings', 'COMPANY', 'Approve or reject cancellations and refund amounts'),
  ('adjustments:approve', 'transactions', 'COMPANY', 'Approve price adjustments on bookings'),
  ('promotions:manage', 'brokers', 'COMPANY', 'Evaluate, approve and reject broker promotions')
ON CONFLICT (key) DO NOTHING;
UPDATE public.permissions SET description = 'Request booking cancellation' WHERE key = 'bookings:cancel';

INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM public.roles r CROSS JOIN public.permissions p
WHERE r.key = 'COMPANY_ADMIN' AND r.scope = 'COMPANY'
  AND p.key IN ('cancellations:approve', 'adjustments:approve', 'promotions:manage')
ON CONFLICT DO NOTHING;

INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM public.roles r CROSS JOIN public.permissions p
WHERE r.key = 'MANAGER' AND r.scope = 'COMPANY' AND p.key = 'bookings:cancel'
ON CONFLICT DO NOTHING;
