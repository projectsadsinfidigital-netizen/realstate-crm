-- =====================================================================================
-- Reseller (white-label partner) module – Phase 1: schema, access rules, guard triggers.
--
-- Hierarchy:  platform (Super Admin) → reseller → companies (builders)
--             companies without a reseller are "direct" and behave exactly as before.
--
-- Access model (the browser never reads tables – the Express API does, as app_api):
--   * app.reseller_user_id – set by the API from the verified token (never from the body).
--   * access_mode 'reseller' – reseller portal. Rows are limited to the signed-in reseller
--     user's reseller (and, for sub-resellers, to the companies assigned to them).
--   * access_mode 'tenant' + app.reseller_user_id – a reseller user working inside one of
--     their companies. app_private.current_company_id() returns the company only while the
--     reseller is ACTIVE, the company is linked to it and (sub-resellers) assigned to the
--     user – so every existing tenant policy covers reseller users without being rewritten.
--   * app.actor_user_id – users.id of the signed-in platform / company user (audit, guards).
--
-- Rollback: prisma/rollbacks/20261119000000_reseller_core.down.sql
-- =====================================================================================

-- ------------------------------------------------------------------ enums
CREATE TYPE "ResellerStatus" AS ENUM ('PENDING', 'ACTIVE', 'SUSPENDED', 'REJECTED', 'CANCELLED');
CREATE TYPE "ResellerUserRole" AS ENUM ('RESELLER_ADMIN', 'SUB_RESELLER_ADMIN');
CREATE TYPE "ResellerDomainStatus" AS ENUM ('PENDING', 'VERIFIED', 'FAILED', 'EXPIRED');
CREATE TYPE "ResellerInvoiceStatus" AS ENUM ('ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'VOID');
CREATE TYPE "ResellerInvoiceItemKind" AS ENUM ('BASE', 'EXTRA_COMPANIES', 'MESSAGE_USAGE', 'ADJUSTMENT');
CREATE TYPE "PartnerDocumentType" AS ENUM ('GST_CERTIFICATE', 'PAN_CARD', 'ADDRESS_PROOF', 'ID_PROOF', 'AGREEMENT', 'OTHER');
CREATE TYPE "DocumentReviewStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
CREATE TYPE "AuditActorType" AS ENUM ('PLATFORM_USER', 'RESELLER_USER', 'COMPANY_USER', 'SYSTEM', 'PUBLIC');

-- ------------------------------------------------------------------ tables
-- Partner packages (what the platform charges a reseller).
CREATE TABLE "reseller_plans" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "included_companies" INTEGER,
    "monthly_price" DECIMAL(12,2) NOT NULL,
    "annual_price" DECIMAL(12,2) NOT NULL,
    "extra_company_price" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "is_custom" BOOLEAN NOT NULL DEFAULT false,
    "is_featured" BOOLEAN NOT NULL DEFAULT false,
    "is_public" BOOLEAN NOT NULL DEFAULT true,
    "status" "PlanStatus" NOT NULL DEFAULT 'ACTIVE',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "features" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reseller_plans_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "reseller_plans_amounts_chk" CHECK (monthly_price >= 0 AND annual_price >= 0
      AND extra_company_price >= 0 AND coalesce(included_companies, 0) >= 0)
);
CREATE UNIQUE INDEX "reseller_plans_code_key" ON "reseller_plans"("code");

CREATE TABLE "resellers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "legal_name" TEXT,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "gstin" TEXT,
    "pan" TEXT,
    "address" TEXT,
    "city" TEXT,
    "state" TEXT,
    "pincode" TEXT,
    "status" "ResellerStatus" NOT NULL DEFAULT 'PENDING',
    "owner_reseller_user_id" UUID,
    "expected_companies" INTEGER,
    "application_note" TEXT,
    "approved_at" TIMESTAMPTZ(6),
    "approved_by_id" UUID,
    "rejected_at" TIMESTAMPTZ(6),
    "rejection_reason" TEXT,
    "suspended_at" TIMESTAMPTZ(6),
    "suspension_reason" TEXT,
    "archived_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "resellers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "resellers_slug_chk" CHECK (slug ~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$'),
    CONSTRAINT "resellers_email_lower_chk" CHECK (email = lower(email)),
    CONSTRAINT "resellers_expected_chk" CHECK (coalesce(expected_companies, 0) >= 0)
);
CREATE UNIQUE INDEX "resellers_slug_key" ON "resellers"("slug");
CREATE UNIQUE INDEX "resellers_owner_reseller_user_id_key" ON "resellers"("owner_reseller_user_id");
CREATE INDEX "resellers_status_idx" ON "resellers"("status");

-- People who work for a reseller. One Supabase Auth user belongs to at most one reseller.
-- Their role comes from this table only (never from the client).
CREATE TABLE "reseller_users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "reseller_id" UUID NOT NULL,
    "auth_user_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "full_name" TEXT NOT NULL,
    "phone" TEXT,
    "role" "ResellerUserRole" NOT NULL DEFAULT 'SUB_RESELLER_ADMIN',
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',
    "last_login_at" TIMESTAMPTZ(6),
    "invited_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reseller_users_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "reseller_users_email_lower_chk" CHECK (email = lower(email))
);
CREATE UNIQUE INDEX "reseller_users_auth_user_id_key" ON "reseller_users"("auth_user_id");
CREATE UNIQUE INDEX "reseller_users_email_key" ON "reseller_users"("email");
CREATE UNIQUE INDEX "reseller_users_id_reseller_id_key" ON "reseller_users"("id", "reseller_id");
CREATE INDEX "reseller_users_reseller_id_idx" ON "reseller_users"("reseller_id");

-- Which companies a reseller manages. Detaching keeps the row (history); a company has at
-- most one current reseller (partial unique index below).
CREATE TABLE "reseller_agencies" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "reseller_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "added_by_type" "AuditActorType" NOT NULL DEFAULT 'SYSTEM',
    "added_by_id" UUID,
    "note" TEXT,
    "attached_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "detached_at" TIMESTAMPTZ(6),
    "detached_reason" TEXT,

    CONSTRAINT "reseller_agencies_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "reseller_agencies_reseller_id_idx" ON "reseller_agencies"("reseller_id");
CREATE INDEX "reseller_agencies_company_id_idx" ON "reseller_agencies"("company_id");
CREATE UNIQUE INDEX "reseller_agencies_current_company_key" ON "reseller_agencies"("company_id") WHERE detached_at IS NULL;

-- Sub-reseller admins only see the companies assigned to them here.
CREATE TABLE "reseller_user_agencies" (
    "reseller_user_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "reseller_id" UUID NOT NULL,
    "assigned_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reseller_user_agencies_pkey" PRIMARY KEY ("reseller_user_id", "company_id")
);
CREATE INDEX "reseller_user_agencies_company_id_idx" ON "reseller_user_agencies"("company_id");
CREATE INDEX "reseller_user_agencies_reseller_id_idx" ON "reseller_user_agencies"("reseller_id");

-- The reseller's licence (one row per reseller, changed in place; history is in the audit log).
CREATE TABLE "reseller_subscriptions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "reseller_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "status" "SubscriptionStatus" NOT NULL,
    "billing_cycle" "BillingCycle" NOT NULL DEFAULT 'MONTHLY',
    "custom_monthly_price" DECIMAL(12,2),
    "custom_annual_price" DECIMAL(12,2),
    "custom_included_companies" INTEGER,
    "custom_extra_company_price" DECIMAL(12,2),
    "current_period_start" TIMESTAMPTZ(6) NOT NULL,
    "current_period_end" TIMESTAMPTZ(6) NOT NULL,
    "trial_ends_at" TIMESTAMPTZ(6),
    "grace_ends_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reseller_subscriptions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "reseller_subscriptions_period_chk" CHECK (current_period_end > current_period_start),
    CONSTRAINT "reseller_subscriptions_custom_chk" CHECK (
      coalesce(custom_monthly_price, 0) >= 0 AND coalesce(custom_annual_price, 0) >= 0
      AND coalesce(custom_included_companies, 0) >= 0 AND coalesce(custom_extra_company_price, 0) >= 0)
);
CREATE UNIQUE INDEX "reseller_subscriptions_reseller_id_key" ON "reseller_subscriptions"("reseller_id");
CREATE INDEX "reseller_subscriptions_status_idx" ON "reseller_subscriptions"("status");

CREATE TABLE "reseller_branding" (
    "reseller_id" UUID NOT NULL,
    "display_name" TEXT,
    "logo_object_key" TEXT,
    "primary_color" TEXT,
    "accent_color" TEXT,
    "support_email" TEXT,
    "support_phone" TEXT,
    "support_whatsapp" TEXT,
    "website_url" TEXT,
    "rera_number" TEXT,
    "footer_text" TEXT,
    "show_powered_by" BOOLEAN NOT NULL DEFAULT true,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reseller_branding_pkey" PRIMARY KEY ("reseller_id"),
    CONSTRAINT "reseller_branding_colors_chk" CHECK (
      (primary_color IS NULL OR primary_color ~ '^#[0-9a-fA-F]{6}$')
      AND (accent_color IS NULL OR accent_color ~ '^#[0-9a-fA-F]{6}$')),
    CONSTRAINT "reseller_branding_logo_key_chk" CHECK (
      logo_object_key IS NULL OR logo_object_key LIKE reseller_id::text || '/%')
);

CREATE TABLE "reseller_domains" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "reseller_id" UUID NOT NULL,
    "hostname" TEXT NOT NULL,
    "status" "ResellerDomainStatus" NOT NULL DEFAULT 'PENDING',
    "verification_token" TEXT NOT NULL DEFAULT replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "verified_at" TIMESTAMPTZ(6),
    "last_checked_at" TIMESTAMPTZ(6),
    "check_count" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "expires_at" TIMESTAMPTZ(6),
    "vercel_attached_at" TIMESTAMPTZ(6),
    "vercel_status" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reseller_domains_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "reseller_domains_hostname_chk" CHECK (
      hostname = lower(hostname)
      AND hostname ~ '^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$')
);
CREATE UNIQUE INDEX "reseller_domains_hostname_key" ON "reseller_domains"("hostname");
CREATE INDEX "reseller_domains_reseller_id_idx" ON "reseller_domains"("reseller_id");

CREATE TABLE "reseller_invoices" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "reseller_id" UUID NOT NULL,
    "subscription_id" UUID,
    "invoice_number" TEXT NOT NULL,
    "plan_id" UUID,
    "plan_name" TEXT NOT NULL,
    "billing_cycle" "BillingCycle" NOT NULL,
    "period_start" TIMESTAMPTZ(6) NOT NULL,
    "period_end" TIMESTAMPTZ(6) NOT NULL,
    "included_companies" INTEGER NOT NULL,
    "billable_companies" INTEGER NOT NULL,
    "extra_companies" INTEGER NOT NULL,
    "base_amount" DECIMAL(12,2) NOT NULL,
    "extra_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "usage_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "subtotal" DECIMAL(12,2) NOT NULL,
    "gst_rate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "tax_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "total_amount" DECIMAL(12,2) NOT NULL,
    "amount_paid" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "status" "ResellerInvoiceStatus" NOT NULL DEFAULT 'ISSUED',
    "issued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "due_date" TIMESTAMPTZ(6) NOT NULL,
    "paid_at" TIMESTAMPTZ(6),
    "voided_at" TIMESTAMPTZ(6),
    "void_reason" TEXT,
    "voided_by_id" UUID,
    "pdf_object_key" TEXT,
    "seller_snapshot" JSONB,
    "buyer_snapshot" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reseller_invoices_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "reseller_invoices_period_chk" CHECK (period_end > period_start),
    CONSTRAINT "reseller_invoices_counts_chk" CHECK (included_companies >= 0 AND billable_companies >= 0
      AND extra_companies >= 0),
    CONSTRAINT "reseller_invoices_amounts_chk" CHECK (
      base_amount >= 0 AND extra_amount >= 0 AND usage_amount >= 0 AND tax_amount >= 0 AND gst_rate >= 0
      AND subtotal = base_amount + extra_amount + usage_amount
      AND total_amount = subtotal + tax_amount
      AND amount_paid >= 0 AND amount_paid <= total_amount)
);
CREATE UNIQUE INDEX "reseller_invoices_invoice_number_key" ON "reseller_invoices"("invoice_number");
CREATE UNIQUE INDEX "reseller_invoices_id_reseller_id_key" ON "reseller_invoices"("id", "reseller_id");
-- One invoice per reseller per billing period (a voided invoice still occupies its period).
CREATE UNIQUE INDEX "reseller_invoices_reseller_id_period_start_key" ON "reseller_invoices"("reseller_id", "period_start");
CREATE INDEX "reseller_invoices_status_due_date_idx" ON "reseller_invoices"("status", "due_date");

CREATE TABLE "reseller_invoice_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "invoice_id" UUID NOT NULL,
    "reseller_id" UUID NOT NULL,
    "kind" "ResellerInvoiceItemKind" NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(12,2) NOT NULL,
    "unit_price" DECIMAL(12,2) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reseller_invoice_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "reseller_invoice_items_amount_chk" CHECK (quantity >= 0 AND unit_price >= 0 AND amount >= 0)
);
CREATE INDEX "reseller_invoice_items_invoice_id_idx" ON "reseller_invoice_items"("invoice_id");

CREATE TABLE "reseller_payments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "reseller_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "reference" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "paid_on" DATE NOT NULL,
    "notes" TEXT,
    "recorded_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reseller_payments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "reseller_payments_amount_chk" CHECK (amount > 0),
    CONSTRAINT "reseller_payments_method_chk" CHECK (method IN ('UPI', 'BANK_TRANSFER')),
    CONSTRAINT "reseller_payments_reference_chk" CHECK (length(btrim(reference)) BETWEEN 6 AND 64)
);
CREATE UNIQUE INDEX "reseller_payments_idempotency_key_key" ON "reseller_payments"("idempotency_key");
CREATE INDEX "reseller_payments_invoice_id_idx" ON "reseller_payments"("invoice_id");
CREATE INDEX "reseller_payments_reseller_id_idx" ON "reseller_payments"("reseller_id");
-- A UTR / bank reference can be used only once (case and spaces ignored).
CREATE UNIQUE INDEX "reseller_payments_reference_unique" ON "reseller_payments"(upper(replace(reference, ' ', '')));

CREATE TABLE "reseller_notifications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "reseller_id" UUID NOT NULL,
    "reseller_user_id" UUID,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "link" TEXT,
    "dedupe_key" TEXT,
    "read_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reseller_notifications_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "reseller_notifications_reseller_id_created_at_idx" ON "reseller_notifications"("reseller_id", "created_at" DESC);
CREATE UNIQUE INDEX "reseller_notifications_reseller_id_dedupe_key_key" ON "reseller_notifications"("reseller_id", "dedupe_key");

CREATE TABLE "reseller_support_tickets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "reseller_id" UUID NOT NULL,
    "company_id" UUID,
    "raised_by_id" UUID,
    "subject" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "status" "SupportTicketStatus" NOT NULL DEFAULT 'OPEN',
    "priority" "SupportTicketPriority" NOT NULL DEFAULT 'MEDIUM',
    "assigned_to_id" UUID,
    "resolved_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reseller_support_tickets_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "reseller_support_tickets_reseller_id_status_idx" ON "reseller_support_tickets"("reseller_id", "status");

-- Append-only.
CREATE TABLE "reseller_audit_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "reseller_id" UUID,
    "company_id" UUID,
    "actor_type" "AuditActorType" NOT NULL,
    "actor_user_id" UUID,
    "actor_reseller_user_id" UUID,
    "actor_email" TEXT,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT,
    "metadata" JSONB,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reseller_audit_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "reseller_audit_logs_reseller_id_created_at_idx" ON "reseller_audit_logs"("reseller_id", "created_at" DESC);
CREATE INDEX "reseller_audit_logs_company_id_created_at_idx" ON "reseller_audit_logs"("company_id", "created_at" DESC);

-- Reseller KYC documents (private bucket; keys start with the reseller id).
CREATE TABLE "reseller_documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "reseller_id" UUID NOT NULL,
    "doc_type" "PartnerDocumentType" NOT NULL,
    "title" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "object_key" TEXT NOT NULL,
    "original_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "checksum_sha256" TEXT,
    "status" "DocumentReviewStatus" NOT NULL DEFAULT 'PENDING',
    "review_note" TEXT,
    "reviewed_by_id" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "uploaded_by_id" UUID,
    "archived_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reseller_documents_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "reseller_documents_size_chk" CHECK (size_bytes >= 0),
    CONSTRAINT "reseller_documents_key_chk" CHECK (object_key LIKE reseller_id::text || '/%')
);
CREATE UNIQUE INDEX "reseller_documents_bucket_object_key_key" ON "reseller_documents"("bucket", "object_key");
CREATE INDEX "reseller_documents_reseller_id_idx" ON "reseller_documents"("reseller_id");

-- Company-level papers (agreement with the reseller, owner ID proofs). Keys start with the company id.
CREATE TABLE "agency_documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "reseller_id" UUID,
    "doc_type" "PartnerDocumentType" NOT NULL,
    "title" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "object_key" TEXT NOT NULL,
    "original_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "checksum_sha256" TEXT,
    "status" "DocumentReviewStatus" NOT NULL DEFAULT 'PENDING',
    "review_note" TEXT,
    "reviewed_by_id" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "uploaded_by_user_id" UUID,
    "uploaded_by_reseller_user_id" UUID,
    "archived_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agency_documents_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "agency_documents_size_chk" CHECK (size_bytes >= 0),
    CONSTRAINT "agency_documents_key_chk" CHECK (object_key LIKE company_id::text || '/%')
);
CREATE UNIQUE INDEX "agency_documents_bucket_object_key_key" ON "agency_documents"("bucket", "object_key");
CREATE INDEX "agency_documents_company_id_idx" ON "agency_documents"("company_id");

-- A reseller user working inside a company gets a hidden "partner support" user row there, so
-- created_by / audit references keep pointing at a real users.id. Only the server sets it.
ALTER TABLE "users" ADD COLUMN "reseller_user_id" UUID;
CREATE UNIQUE INDEX "users_company_id_reseller_user_id_key" ON "users"("company_id", "reseller_user_id");

-- ------------------------------------------------------------------ foreign keys
ALTER TABLE "resellers" ADD CONSTRAINT "resellers_owner_reseller_user_id_fkey" FOREIGN KEY ("owner_reseller_user_id") REFERENCES "reseller_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reseller_users" ADD CONSTRAINT "reseller_users_reseller_id_fkey" FOREIGN KEY ("reseller_id") REFERENCES "resellers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reseller_users" ADD CONSTRAINT "reseller_users_invited_by_id_fkey" FOREIGN KEY ("invited_by_id") REFERENCES "reseller_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "reseller_agencies" ADD CONSTRAINT "reseller_agencies_reseller_id_fkey" FOREIGN KEY ("reseller_id") REFERENCES "resellers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reseller_agencies" ADD CONSTRAINT "reseller_agencies_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reseller_user_agencies" ADD CONSTRAINT "reseller_user_agencies_reseller_user_id_reseller_id_fkey" FOREIGN KEY ("reseller_user_id", "reseller_id") REFERENCES "reseller_users"("id", "reseller_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "reseller_user_agencies" ADD CONSTRAINT "reseller_user_agencies_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reseller_user_agencies" ADD CONSTRAINT "reseller_user_agencies_reseller_id_fkey" FOREIGN KEY ("reseller_id") REFERENCES "resellers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reseller_subscriptions" ADD CONSTRAINT "reseller_subscriptions_reseller_id_fkey" FOREIGN KEY ("reseller_id") REFERENCES "resellers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reseller_subscriptions" ADD CONSTRAINT "reseller_subscriptions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "reseller_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reseller_branding" ADD CONSTRAINT "reseller_branding_reseller_id_fkey" FOREIGN KEY ("reseller_id") REFERENCES "resellers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reseller_domains" ADD CONSTRAINT "reseller_domains_reseller_id_fkey" FOREIGN KEY ("reseller_id") REFERENCES "resellers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reseller_invoices" ADD CONSTRAINT "reseller_invoices_reseller_id_fkey" FOREIGN KEY ("reseller_id") REFERENCES "resellers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reseller_invoices" ADD CONSTRAINT "reseller_invoices_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "reseller_subscriptions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "reseller_invoices" ADD CONSTRAINT "reseller_invoices_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "reseller_plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "reseller_invoice_items" ADD CONSTRAINT "reseller_invoice_items_invoice_id_reseller_id_fkey" FOREIGN KEY ("invoice_id", "reseller_id") REFERENCES "reseller_invoices"("id", "reseller_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reseller_payments" ADD CONSTRAINT "reseller_payments_invoice_id_reseller_id_fkey" FOREIGN KEY ("invoice_id", "reseller_id") REFERENCES "reseller_invoices"("id", "reseller_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reseller_payments" ADD CONSTRAINT "reseller_payments_reseller_id_fkey" FOREIGN KEY ("reseller_id") REFERENCES "resellers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reseller_payments" ADD CONSTRAINT "reseller_payments_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reseller_notifications" ADD CONSTRAINT "reseller_notifications_reseller_id_fkey" FOREIGN KEY ("reseller_id") REFERENCES "resellers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reseller_notifications" ADD CONSTRAINT "reseller_notifications_reseller_user_id_fkey" FOREIGN KEY ("reseller_user_id") REFERENCES "reseller_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "reseller_support_tickets" ADD CONSTRAINT "reseller_support_tickets_reseller_id_fkey" FOREIGN KEY ("reseller_id") REFERENCES "resellers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reseller_support_tickets" ADD CONSTRAINT "reseller_support_tickets_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reseller_support_tickets" ADD CONSTRAINT "reseller_support_tickets_raised_by_id_fkey" FOREIGN KEY ("raised_by_id") REFERENCES "reseller_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "reseller_support_tickets" ADD CONSTRAINT "reseller_support_tickets_assigned_to_id_fkey" FOREIGN KEY ("assigned_to_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "reseller_audit_logs" ADD CONSTRAINT "reseller_audit_logs_reseller_id_fkey" FOREIGN KEY ("reseller_id") REFERENCES "resellers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reseller_documents" ADD CONSTRAINT "reseller_documents_reseller_id_fkey" FOREIGN KEY ("reseller_id") REFERENCES "resellers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reseller_documents" ADD CONSTRAINT "reseller_documents_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "reseller_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "agency_documents" ADD CONSTRAINT "agency_documents_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "agency_documents" ADD CONSTRAINT "agency_documents_reseller_id_fkey" FOREIGN KEY ("reseller_id") REFERENCES "resellers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "users" ADD CONSTRAINT "users_reseller_user_id_fkey" FOREIGN KEY ("reseller_user_id") REFERENCES "reseller_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ------------------------------------------------------------------ context helpers
-- All SECURITY DEFINER helpers: owned by the migration role (bypasses RLS, so no policy ever
-- recurses), search_path pinned, EXECUTE granted to app_api only.

CREATE OR REPLACE FUNCTION app_private.current_reseller_user_id() RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$ SELECT nullif(current_setting('app.reseller_user_id', true), '')::uuid $$;

CREATE OR REPLACE FUNCTION app_private.current_actor_user_id() RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$ SELECT nullif(current_setting('app.actor_user_id', true), '')::uuid $$;

-- Reseller of the signed-in reseller user (reseller mode only), with the reseller's status.
CREATE OR REPLACE FUNCTION app_private.reseller_context()
RETURNS TABLE (reseller_id uuid, reseller_status "ResellerStatus", user_role "ResellerUserRole")
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  SELECT ru.reseller_id, r.status, ru.role
  FROM public.reseller_users ru
  JOIN public.resellers r ON r.id = ru.reseller_id
  WHERE current_setting('app.access_mode', true) = 'reseller'
    AND ru.id = app_private.current_reseller_user_id()
    AND ru.status = 'ACTIVE'
    AND r.status IN ('PENDING', 'ACTIVE', 'SUSPENDED')
$$;

-- Any non-closed reseller (used for reads a suspended reseller keeps: invoices, payments, profile).
CREATE OR REPLACE FUNCTION app_private.current_reseller_id() RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$ SELECT reseller_id FROM app_private.reseller_context() $$;

-- Only an ACTIVE reseller (everything that touches companies or changes data).
CREATE OR REPLACE FUNCTION app_private.active_reseller_id() RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$ SELECT reseller_id FROM app_private.reseller_context() WHERE reseller_status = 'ACTIVE' $$;

CREATE OR REPLACE FUNCTION app_private.current_reseller_status() RETURNS "ResellerStatus"
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$ SELECT reseller_status FROM app_private.reseller_context() $$;

CREATE OR REPLACE FUNCTION app_private.is_reseller_admin() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$ SELECT coalesce((SELECT user_role = 'RESELLER_ADMIN' FROM app_private.reseller_context()), false) $$;

-- Can this reseller user open this company? ACTIVE user, ACTIVE reseller, current link, and
-- (sub-reseller admins) an assignment.
CREATE OR REPLACE FUNCTION app_private.reseller_user_can_access_company(p_reseller_user_id uuid, p_company_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.reseller_users ru
    JOIN public.resellers r ON r.id = ru.reseller_id AND r.status = 'ACTIVE'
    JOIN public.reseller_agencies ra ON ra.reseller_id = ru.reseller_id
         AND ra.company_id = p_company_id AND ra.detached_at IS NULL
    WHERE ru.id = p_reseller_user_id
      AND ru.status = 'ACTIVE'
      AND (ru.role = 'RESELLER_ADMIN'
           OR EXISTS (SELECT 1 FROM public.reseller_user_agencies rua
                      WHERE rua.reseller_user_id = ru.id AND rua.company_id = p_company_id))
  )
$$;

-- Companies the signed-in reseller user may see in the reseller portal.
CREATE OR REPLACE FUNCTION app_private.reseller_visible_company_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  SELECT ra.company_id
  FROM app_private.reseller_context() ctx
  JOIN public.reseller_agencies ra ON ra.reseller_id = ctx.reseller_id AND ra.detached_at IS NULL
  WHERE ctx.reseller_status = 'ACTIVE'
    AND (ctx.user_role = 'RESELLER_ADMIN'
         OR EXISTS (SELECT 1 FROM public.reseller_user_agencies rua
                    WHERE rua.reseller_user_id = app_private.current_reseller_user_id()
                      AND rua.company_id = ra.company_id))
$$;

-- Extended tenant helper: unchanged for company users; for a reseller user inside a company
-- it returns the company only while access is allowed (otherwise NULL → no rows anywhere).
CREATE OR REPLACE FUNCTION app_private.current_company_id() RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = pg_catalog
AS $$
DECLARE
  cid uuid;
  ru uuid;
BEGIN
  IF current_setting('app.access_mode', true) IS DISTINCT FROM 'tenant' THEN
    RETURN NULL;
  END IF;
  cid := nullif(current_setting('app.company_id', true), '')::uuid;
  ru := app_private.current_reseller_user_id();
  IF cid IS NULL OR ru IS NULL THEN
    RETURN cid;
  END IF;
  IF app_private.reseller_user_can_access_company(ru, cid) THEN
    RETURN cid;
  END IF;
  RETURN NULL;
END $$;

-- Integer platform setting with a default (settings are JSON values).
CREATE OR REPLACE FUNCTION app_private.platform_setting_int(p_key text, p_default integer) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  SELECT coalesce((SELECT (value #>> '{}')::integer FROM public.platform_settings WHERE key = p_key), p_default)
$$;

-- ------------------------------------------------------------------ guard triggers
-- Guards restrict the application role (app_api). The database owner (migrations, seed, a DBA
-- in psql) is trusted. current_setting('role') reflects SET ROLE even inside SECURITY DEFINER.
CREATE OR REPLACE FUNCTION app_private.is_owner_session() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$ SELECT coalesce(current_setting('role', true), 'none') <> 'app_api' $$;

-- The server's own background / internal work (system mode) or the owner.
CREATE OR REPLACE FUNCTION app_private.is_server_mode() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$ SELECT coalesce(current_setting('app.access_mode', true), '') = 'system' OR app_private.is_owner_session() $$;

-- Platform staff, the server or the owner.
CREATE OR REPLACE FUNCTION app_private.is_platform_context() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$ SELECT app_private.cross_tenant_allowed() OR app_private.is_owner_session() $$;

-- 1. Reseller users: nobody changes their own role/status; reseller and auth link never change;
--    the reseller's owner stays an active RESELLER_ADMIN.
CREATE OR REPLACE FUNCTION app_private.reseller_users_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  owner_id uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.reseller_id IS DISTINCT FROM OLD.reseller_id OR NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id THEN
      RAISE EXCEPTION 'RESELLER_ASSIGNMENT_LOCKED: a reseller user cannot be moved to another reseller or login'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF OLD.id = app_private.current_reseller_user_id()
       AND (NEW.role IS DISTINCT FROM OLD.role OR NEW.status IS DISTINCT FROM OLD.status) THEN
      RAISE EXCEPTION 'SELF_ROLE_CHANGE: you cannot change your own role or status' USING ERRCODE = 'insufficient_privilege';
    END IF;
    SELECT owner_reseller_user_id INTO owner_id FROM public.resellers WHERE id = OLD.reseller_id;
    IF OLD.id = owner_id AND (NEW.role <> 'RESELLER_ADMIN' OR NEW.status <> 'ACTIVE') THEN
      RAISE EXCEPTION 'RESELLER_OWNER_PROTECTED: the reseller owner must stay an active reseller admin'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.id = app_private.current_reseller_user_id() THEN
      RAISE EXCEPTION 'SELF_ROLE_CHANGE: you cannot remove yourself' USING ERRCODE = 'insufficient_privilege';
    END IF;
    SELECT owner_reseller_user_id INTO owner_id FROM public.resellers WHERE id = OLD.reseller_id;
    IF OLD.id = owner_id THEN
      RAISE EXCEPTION 'RESELLER_OWNER_PROTECTED: the reseller owner cannot be removed' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER reseller_users_guard
  BEFORE UPDATE OR DELETE ON public.reseller_users
  FOR EACH ROW EXECUTE FUNCTION app_private.reseller_users_guard();

-- 2. Resellers: status / approval / owner only change in platform or system mode; slug never
--    changes outside system mode; the owner must be an active admin of the same reseller.
CREATE OR REPLACE FUNCTION app_private.resellers_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  o record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.slug IS DISTINCT FROM OLD.slug AND NOT app_private.is_server_mode() THEN
      RAISE EXCEPTION 'RESELLER_LOCKED: the reseller address (slug) cannot be changed' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NOT app_private.is_platform_context() AND (
         NEW.status IS DISTINCT FROM OLD.status
      OR NEW.owner_reseller_user_id IS DISTINCT FROM OLD.owner_reseller_user_id
      OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
      OR NEW.approved_by_id IS DISTINCT FROM OLD.approved_by_id
      OR NEW.rejected_at IS DISTINCT FROM OLD.rejected_at
      OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason
      OR NEW.suspended_at IS DISTINCT FROM OLD.suspended_at
      OR NEW.suspension_reason IS DISTINCT FROM OLD.suspension_reason
      OR NEW.archived_at IS DISTINCT FROM OLD.archived_at
      OR NEW.email IS DISTINCT FROM OLD.email) THEN
      RAISE EXCEPTION 'RESELLER_LOCKED: status, owner and approval fields are managed by the platform'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  IF NEW.owner_reseller_user_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.owner_reseller_user_id IS DISTINCT FROM OLD.owner_reseller_user_id) THEN
    SELECT reseller_id, role, status INTO o FROM public.reseller_users WHERE id = NEW.owner_reseller_user_id;
    IF NOT FOUND OR o.reseller_id <> NEW.id OR o.role <> 'RESELLER_ADMIN' OR o.status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'the reseller owner must be an active reseller admin of the same reseller'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER resellers_guard
  BEFORE INSERT OR UPDATE ON public.resellers
  FOR EACH ROW EXECUTE FUNCTION app_private.resellers_guard();

-- 3. Custom domains: verification fields are written by the server only (system mode).
--    Expired unverified claims (72 h) are released when someone else claims the host name.
CREATE OR REPLACE FUNCTION app_private.reseller_domains_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    DELETE FROM public.reseller_domains
     WHERE hostname = NEW.hostname AND status <> 'VERIFIED' AND expires_at IS NOT NULL AND expires_at < now();
    IF NOT app_private.is_server_mode() THEN
      NEW.status := 'PENDING';
      NEW.verification_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
      NEW.verified_at := NULL;
      NEW.last_checked_at := NULL;
      NEW.check_count := 0;
      NEW.last_error := NULL;
      NEW.vercel_attached_at := NULL;
      NEW.vercel_status := NULL;
      NEW.expires_at := now() + interval '72 hours';
    END IF;
    RETURN NEW;
  END IF;
  -- UPDATE
  IF NEW.hostname IS DISTINCT FROM OLD.hostname OR NEW.reseller_id IS DISTINCT FROM OLD.reseller_id THEN
    RAISE EXCEPTION 'DOMAIN_LOCKED: add a new domain instead of renaming one' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT app_private.is_server_mode() AND (
       NEW.status IS DISTINCT FROM OLD.status
    OR NEW.verification_token IS DISTINCT FROM OLD.verification_token
    OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
    OR NEW.last_checked_at IS DISTINCT FROM OLD.last_checked_at
    OR NEW.check_count IS DISTINCT FROM OLD.check_count
    OR NEW.last_error IS DISTINCT FROM OLD.last_error
    OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
    OR NEW.vercel_attached_at IS DISTINCT FROM OLD.vercel_attached_at
    OR NEW.vercel_status IS DISTINCT FROM OLD.vercel_status) THEN
    RAISE EXCEPTION 'DOMAIN_VERIFICATION_SERVER_ONLY: domain verification is done by the server'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER reseller_domains_guard
  BEFORE INSERT OR UPDATE ON public.reseller_domains
  FOR EACH ROW EXECUTE FUNCTION app_private.reseller_domains_guard();

-- 4. A host name belongs to exactly one tenant (company custom domains vs reseller domains).
CREATE OR REPLACE FUNCTION app_private.hostname_single_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('hostname:' || NEW.hostname, 0));
  IF TG_TABLE_NAME = 'domains' THEN
    IF EXISTS (SELECT 1 FROM public.reseller_domains WHERE hostname = NEW.hostname
               AND NOT (status <> 'VERIFIED' AND expires_at IS NOT NULL AND expires_at < now())) THEN
      RAISE EXCEPTION 'HOSTNAME_TAKEN: % is already used by another account', NEW.hostname USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF EXISTS (SELECT 1 FROM public.domains WHERE hostname = NEW.hostname) THEN
      RAISE EXCEPTION 'HOSTNAME_TAKEN: % is already used by another account', NEW.hostname USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER domains_hostname_single_owner
  BEFORE INSERT OR UPDATE OF hostname ON public.domains
  FOR EACH ROW EXECUTE FUNCTION app_private.hostname_single_owner();
CREATE TRIGGER reseller_domains_hostname_single_owner
  BEFORE INSERT OR UPDATE OF hostname ON public.reseller_domains
  FOR EACH ROW EXECUTE FUNCTION app_private.hostname_single_owner();

-- 5. Append-only tables (also enforced by REVOKE below; the trigger covers every role).
CREATE OR REPLACE FUNCTION app_private.append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION 'APPEND_ONLY: % rows cannot be changed or deleted', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER reseller_payments_append_only BEFORE UPDATE OR DELETE ON public.reseller_payments
  FOR EACH ROW EXECUTE FUNCTION app_private.append_only();
CREATE TRIGGER reseller_audit_logs_append_only BEFORE UPDATE OR DELETE ON public.reseller_audit_logs
  FOR EACH ROW EXECUTE FUNCTION app_private.append_only();
CREATE TRIGGER reseller_invoice_items_append_only BEFORE UPDATE OR DELETE ON public.reseller_invoice_items
  FOR EACH ROW EXECUTE FUNCTION app_private.append_only();

-- 6. Invoices: amounts and period never change after issue; paid money only goes up; VOID is
--    final and only allowed while nothing is paid; invoices are never deleted.
CREATE OR REPLACE FUNCTION app_private.reseller_invoices_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'INVOICE_LOCKED: invoices cannot be deleted (void them instead)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (NEW.reseller_id, NEW.subscription_id, NEW.invoice_number, NEW.plan_id, NEW.plan_name, NEW.billing_cycle,
      NEW.period_start, NEW.period_end, NEW.included_companies, NEW.billable_companies, NEW.extra_companies,
      NEW.base_amount, NEW.extra_amount, NEW.usage_amount, NEW.subtotal, NEW.gst_rate, NEW.tax_amount,
      NEW.total_amount, NEW.currency, NEW.issued_at, NEW.due_date, NEW.seller_snapshot::text, NEW.buyer_snapshot::text)
     IS DISTINCT FROM
     (OLD.reseller_id, OLD.subscription_id, OLD.invoice_number, OLD.plan_id, OLD.plan_name, OLD.billing_cycle,
      OLD.period_start, OLD.period_end, OLD.included_companies, OLD.billable_companies, OLD.extra_companies,
      OLD.base_amount, OLD.extra_amount, OLD.usage_amount, OLD.subtotal, OLD.gst_rate, OLD.tax_amount,
      OLD.total_amount, OLD.currency, OLD.issued_at, OLD.due_date, OLD.seller_snapshot::text, OLD.buyer_snapshot::text) THEN
    RAISE EXCEPTION 'INVOICE_LOCKED: an issued invoice cannot be changed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.amount_paid < OLD.amount_paid THEN
    RAISE EXCEPTION 'INVOICE_LOCKED: paid amount cannot go down' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'VOID' AND (NEW.status <> 'VOID' OR NEW.amount_paid <> OLD.amount_paid) THEN
    RAISE EXCEPTION 'INVOICE_LOCKED: a void invoice is final' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'VOID' AND OLD.status <> 'VOID' AND OLD.amount_paid > 0 THEN
    RAISE EXCEPTION 'INVOICE_LOCKED: an invoice with payments cannot be voided' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'PAID' AND NEW.status <> 'PAID' THEN
    RAISE EXCEPTION 'INVOICE_LOCKED: a paid invoice is final' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER reseller_invoices_guard BEFORE UPDATE OR DELETE ON public.reseller_invoices
  FOR EACH ROW EXECUTE FUNCTION app_private.reseller_invoices_guard();

-- 7. Company links: only to an ACTIVE reseller, never an archived company, trial limit, and only
--    the detach fields can change (moving = detach + new link).
CREATE OR REPLACE FUNCTION app_private.reseller_agencies_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  r_status "ResellerStatus";
  sub_status "SubscriptionStatus";
  c_status "CompanyStatus";
  used integer;
  trial_limit integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT status INTO r_status FROM public.resellers WHERE id = NEW.reseller_id FOR SHARE;
    IF r_status IS DISTINCT FROM 'ACTIVE' THEN
      RAISE EXCEPTION 'RESELLER_NOT_ACTIVE: companies can only be added to an active reseller' USING ERRCODE = 'check_violation';
    END IF;
    SELECT status INTO c_status FROM public.companies WHERE id = NEW.company_id;
    IF c_status = 'ARCHIVED' THEN
      RAISE EXCEPTION 'COMPANY_ARCHIVED: an archived company cannot be added to a reseller' USING ERRCODE = 'check_violation';
    END IF;
    SELECT status INTO sub_status FROM public.reseller_subscriptions WHERE reseller_id = NEW.reseller_id;
    IF sub_status = 'TRIAL' THEN
      trial_limit := app_private.platform_setting_int('resellerTrialCompanyLimit', 2);
      SELECT count(*) INTO used FROM public.reseller_agencies
       WHERE reseller_id = NEW.reseller_id AND detached_at IS NULL;
      IF used >= trial_limit THEN
        RAISE EXCEPTION 'TRIAL_COMPANY_LIMIT: a trial partner account can have at most % companies', trial_limit
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    NEW.detached_at := NULL;
    NEW.detached_reason := NULL;
    RETURN NEW;
  END IF;
  -- UPDATE
  IF NEW.reseller_id IS DISTINCT FROM OLD.reseller_id OR NEW.company_id IS DISTINCT FROM OLD.company_id
     OR NEW.attached_at IS DISTINCT FROM OLD.attached_at OR NEW.added_by_id IS DISTINCT FROM OLD.added_by_id
     OR NEW.added_by_type IS DISTINCT FROM OLD.added_by_type THEN
    RAISE EXCEPTION 'RESELLER_LINK_LOCKED: detach the company and add it again to move it' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.detached_at IS NOT NULL AND NEW.detached_at IS DISTINCT FROM OLD.detached_at THEN
    RAISE EXCEPTION 'RESELLER_LINK_LOCKED: a detached link cannot be re-attached' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER reseller_agencies_guard BEFORE INSERT OR UPDATE ON public.reseller_agencies
  FOR EACH ROW EXECUTE FUNCTION app_private.reseller_agencies_guard();

-- Detaching a company removes the reseller staff assignments for it.
CREATE OR REPLACE FUNCTION app_private.reseller_agencies_after_detach() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.detached_at IS NULL AND NEW.detached_at IS NOT NULL THEN
    DELETE FROM public.reseller_user_agencies WHERE reseller_id = OLD.reseller_id AND company_id = OLD.company_id;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER reseller_agencies_after_detach AFTER UPDATE OF detached_at ON public.reseller_agencies
  FOR EACH ROW EXECUTE FUNCTION app_private.reseller_agencies_after_detach();

-- 8. Staff assignments: reseller copied from the user; company must be linked to that reseller;
--    nobody assigns companies to themselves.
CREATE OR REPLACE FUNCTION app_private.reseller_user_agencies_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.reseller_user_id = app_private.current_reseller_user_id() THEN
    RAISE EXCEPTION 'SELF_ROLE_CHANGE: you cannot assign companies to yourself' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT reseller_id INTO NEW.reseller_id FROM public.reseller_users WHERE id = NEW.reseller_user_id;
  IF NEW.reseller_id IS NULL THEN
    RAISE EXCEPTION 'reseller user % does not exist', NEW.reseller_user_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.reseller_agencies
                 WHERE reseller_id = NEW.reseller_id AND company_id = NEW.company_id AND detached_at IS NULL) THEN
    RAISE EXCEPTION 'COMPANY_NOT_IN_RESELLER: this company is not managed by the reseller' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER reseller_user_agencies_guard BEFORE INSERT OR UPDATE ON public.reseller_user_agencies
  FOR EACH ROW EXECUTE FUNCTION app_private.reseller_user_agencies_guard();

-- 9. Partner support users inside a company: only the server links them, and the company
--    cannot edit or disable them (their access follows the reseller link instead).
CREATE OR REPLACE FUNCTION app_private.users_reseller_link_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
BEGIN
  IF app_private.is_server_mode() THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.reseller_user_id IS NOT NULL THEN
      RAISE EXCEPTION 'PARTNER_USER_LOCKED: partner support users are created by the server' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.reseller_user_id IS NOT NULL THEN
      RAISE EXCEPTION 'PARTNER_USER_LOCKED: partner support users are managed by the reseller' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN OLD;
  END IF;
  -- UPDATE
  IF (OLD.reseller_user_id IS NOT NULL OR NEW.reseller_user_id IS NOT NULL) AND (
       NEW.reseller_user_id IS DISTINCT FROM OLD.reseller_user_id
    OR NEW.email IS DISTINCT FROM OLD.email OR NEW.full_name IS DISTINCT FROM OLD.full_name
    OR NEW.status IS DISTINCT FROM OLD.status OR NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id
    OR NEW.company_id IS DISTINCT FROM OLD.company_id) THEN
    RAISE EXCEPTION 'PARTNER_USER_LOCKED: partner support users are managed by the reseller' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER users_reseller_link_guard BEFORE INSERT OR UPDATE OR DELETE ON public.users
  FOR EACH ROW EXECUTE FUNCTION app_private.users_reseller_link_guard();

-- 10. Company and platform users cannot change their own roles. The ownership-transfer function
--     (which legitimately moves the outgoing owner to Company Admin) marks its transaction.
CREATE OR REPLACE FUNCTION app_private.user_roles_no_self_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
DECLARE
  actor uuid := app_private.current_actor_user_id();
BEGIN
  IF actor IS NOT NULL AND coalesce(current_setting('app.ownership_transfer', true), '') <> 'on' THEN
    IF (TG_OP <> 'INSERT' AND OLD.user_id = actor) OR (TG_OP <> 'DELETE' AND NEW.user_id = actor) THEN
      RAISE EXCEPTION 'SELF_ROLE_CHANGE: you cannot change your own roles' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER user_roles_no_self_change BEFORE INSERT OR UPDATE OR DELETE ON public.user_roles
  FOR EACH ROW EXECUTE FUNCTION app_private.user_roles_no_self_change();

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
  -- The role swap that follows in this transaction may touch the caller's own roles.
  PERFORM set_config('app.ownership_transfer', 'on', true);
END $$;

-- 11. KYC review fields are set by the platform only.
CREATE OR REPLACE FUNCTION app_private.document_review_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
BEGIN
  IF app_private.is_platform_context() THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.status := 'PENDING';
    NEW.review_note := NULL;
    NEW.reviewed_by_id := NULL;
    NEW.reviewed_at := NULL;
  ELSIF NEW.status IS DISTINCT FROM OLD.status OR NEW.review_note IS DISTINCT FROM OLD.review_note
     OR NEW.reviewed_by_id IS DISTINCT FROM OLD.reviewed_by_id OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
     OR NEW.object_key IS DISTINCT FROM OLD.object_key OR NEW.bucket IS DISTINCT FROM OLD.bucket THEN
    RAISE EXCEPTION 'DOCUMENT_REVIEW_LOCKED: documents are reviewed by the platform' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER reseller_documents_review_guard BEFORE INSERT OR UPDATE ON public.reseller_documents
  FOR EACH ROW EXECUTE FUNCTION app_private.document_review_guard();
CREATE TRIGGER agency_documents_review_guard BEFORE INSERT OR UPDATE ON public.agency_documents
  FOR EACH ROW EXECUTE FUNCTION app_private.document_review_guard();

-- 12. Support tickets: a reseller can only raise tickets about its own companies.
CREATE OR REPLACE FUNCTION app_private.reseller_ticket_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.company_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.reseller_agencies
       WHERE reseller_id = NEW.reseller_id AND company_id = NEW.company_id AND detached_at IS NULL) THEN
    RAISE EXCEPTION 'COMPANY_NOT_IN_RESELLER: this company is not managed by the reseller' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT app_private.is_platform_context() AND TG_OP = 'UPDATE'
     AND NEW.assigned_to_id IS DISTINCT FROM OLD.assigned_to_id THEN
    RAISE EXCEPTION 'tickets are assigned by the platform' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER reseller_ticket_guard BEFORE INSERT OR UPDATE ON public.reseller_support_tickets
  FOR EACH ROW EXECUTE FUNCTION app_private.reseller_ticket_guard();

-- ------------------------------------------------------------------ privileges
REVOKE ALL ON FUNCTION
  app_private.current_reseller_user_id(), app_private.current_actor_user_id(),
  app_private.reseller_context(), app_private.current_reseller_id(), app_private.active_reseller_id(),
  app_private.current_reseller_status(), app_private.is_reseller_admin(),
  app_private.reseller_user_can_access_company(uuid, uuid), app_private.reseller_visible_company_ids(),
  app_private.platform_setting_int(text, integer), app_private.is_server_mode(),
  app_private.is_owner_session(), app_private.is_platform_context(),
  app_private.reseller_users_guard(), app_private.resellers_guard(), app_private.reseller_domains_guard(),
  app_private.hostname_single_owner(), app_private.append_only(), app_private.reseller_invoices_guard(),
  app_private.reseller_agencies_guard(), app_private.reseller_agencies_after_detach(),
  app_private.reseller_user_agencies_guard(), app_private.users_reseller_link_guard(),
  app_private.user_roles_no_self_change(), app_private.document_review_guard(), app_private.reseller_ticket_guard()
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  app_private.current_reseller_user_id(), app_private.current_actor_user_id(),
  app_private.reseller_context(), app_private.current_reseller_id(), app_private.active_reseller_id(),
  app_private.current_reseller_status(), app_private.is_reseller_admin(),
  app_private.reseller_user_can_access_company(uuid, uuid), app_private.reseller_visible_company_ids(),
  app_private.platform_setting_int(text, integer), app_private.is_server_mode(),
  app_private.is_owner_session(), app_private.is_platform_context()
TO app_api;

-- Append-only / never-deleted tables.
REVOKE UPDATE, DELETE ON public.reseller_payments, public.reseller_audit_logs, public.reseller_invoice_items FROM app_api;
REVOKE DELETE ON public.reseller_invoices, public.reseller_agencies, public.resellers FROM app_api;

-- Supabase Data API lockdown for the new tables (no-op on plain PostgreSQL).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated';
  END IF;
END $$;

-- ------------------------------------------------------------------ RLS policies
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'reseller_plans', 'resellers', 'reseller_users', 'reseller_agencies', 'reseller_user_agencies',
    'reseller_subscriptions', 'reseller_branding', 'reseller_domains', 'reseller_invoices',
    'reseller_invoice_items', 'reseller_payments', 'reseller_notifications', 'reseller_support_tickets',
    'reseller_audit_logs', 'reseller_documents', 'agency_documents'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY platform_all ON public.%I AS PERMISSIVE FOR ALL TO app_api
         USING ((SELECT app_private.cross_tenant_allowed()))
         WITH CHECK ((SELECT app_private.cross_tenant_allowed()))', t);
  END LOOP;
END $$;

-- Partner packages: public catalogue (the API filters to public + active ones).
CREATE POLICY catalog_read ON public.reseller_plans FOR SELECT TO app_api USING (true);

-- Reseller profile: members read (even while suspended); admins of an active reseller edit
-- (the guard trigger keeps status / slug / owner locked).
CREATE POLICY reseller_read ON public.resellers FOR SELECT TO app_api
  USING (id = (SELECT app_private.current_reseller_id()));
CREATE POLICY reseller_admin_update ON public.resellers FOR UPDATE TO app_api
  USING (id = (SELECT app_private.active_reseller_id()) AND (SELECT app_private.is_reseller_admin()))
  WITH CHECK (id = (SELECT app_private.active_reseller_id()) AND (SELECT app_private.is_reseller_admin()));

-- Team, branding, domains: members read; admins of an active reseller write.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['reseller_users', 'reseller_branding', 'reseller_domains'] LOOP
    EXECUTE format(
      'CREATE POLICY reseller_read ON public.%I FOR SELECT TO app_api
         USING (reseller_id = (SELECT app_private.current_reseller_id()))', t);
    EXECUTE format(
      'CREATE POLICY reseller_admin_write ON public.%I FOR ALL TO app_api
         USING (reseller_id = (SELECT app_private.active_reseller_id()) AND (SELECT app_private.is_reseller_admin()))
         WITH CHECK (reseller_id = (SELECT app_private.active_reseller_id()) AND (SELECT app_private.is_reseller_admin()))', t);
  END LOOP;
END $$;

-- Licence, invoices, items, payments: read-only for the reseller (also while suspended).
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['reseller_subscriptions', 'reseller_invoices', 'reseller_invoice_items', 'reseller_payments'] LOOP
    EXECUTE format(
      'CREATE POLICY reseller_read ON public.%I FOR SELECT TO app_api
         USING (reseller_id = (SELECT app_private.current_reseller_id()))', t);
  END LOOP;
END $$;

-- Company links: an active reseller sees the companies visible to the signed-in user; a company
-- sees its own link.
CREATE POLICY reseller_read ON public.reseller_agencies FOR SELECT TO app_api
  USING (company_id IN (SELECT app_private.reseller_visible_company_ids()));
CREATE POLICY tenant_read_own ON public.reseller_agencies FOR SELECT TO app_api
  USING (company_id = (SELECT app_private.current_company_id()));

-- Staff assignments: admins see and manage all; a sub-reseller sees its own.
CREATE POLICY reseller_read ON public.reseller_user_agencies FOR SELECT TO app_api
  USING (reseller_id = (SELECT app_private.active_reseller_id())
         AND ((SELECT app_private.is_reseller_admin())
              OR reseller_user_id = (SELECT app_private.current_reseller_user_id())));
CREATE POLICY reseller_admin_write ON public.reseller_user_agencies FOR ALL TO app_api
  USING (reseller_id = (SELECT app_private.active_reseller_id()) AND (SELECT app_private.is_reseller_admin()))
  WITH CHECK (reseller_id = (SELECT app_private.active_reseller_id()) AND (SELECT app_private.is_reseller_admin()));

-- Companies: the reseller portal can read the companies it may see.
CREATE POLICY company_read_reseller ON public.companies FOR SELECT TO app_api
  USING (id IN (SELECT app_private.reseller_visible_company_ids()));

-- Notifications: members read theirs (reseller-wide or addressed to them) and mark them read.
CREATE POLICY reseller_read ON public.reseller_notifications FOR SELECT TO app_api
  USING (reseller_id = (SELECT app_private.current_reseller_id())
         AND (reseller_user_id IS NULL OR reseller_user_id = (SELECT app_private.current_reseller_user_id())));
CREATE POLICY reseller_mark_read ON public.reseller_notifications FOR UPDATE TO app_api
  USING (reseller_id = (SELECT app_private.current_reseller_id())
         AND (reseller_user_id IS NULL OR reseller_user_id = (SELECT app_private.current_reseller_user_id())))
  WITH CHECK (reseller_id = (SELECT app_private.current_reseller_id())
         AND (reseller_user_id IS NULL OR reseller_user_id = (SELECT app_private.current_reseller_user_id())));

-- Support tickets: an active reseller's members, limited to companies they can see.
CREATE POLICY reseller_access ON public.reseller_support_tickets FOR ALL TO app_api
  USING (reseller_id = (SELECT app_private.active_reseller_id())
         AND (company_id IS NULL OR company_id IN (SELECT app_private.reseller_visible_company_ids())))
  WITH CHECK (reseller_id = (SELECT app_private.active_reseller_id())
         AND (company_id IS NULL OR company_id IN (SELECT app_private.reseller_visible_company_ids())));

-- Audit log: admins of an active reseller read; any reseller session may append its own entries.
CREATE POLICY reseller_read ON public.reseller_audit_logs FOR SELECT TO app_api
  USING (reseller_id = (SELECT app_private.active_reseller_id()) AND (SELECT app_private.is_reseller_admin()));
CREATE POLICY reseller_append ON public.reseller_audit_logs FOR INSERT TO app_api
  WITH CHECK (reseller_id = (SELECT app_private.current_reseller_id())
              AND actor_reseller_user_id = (SELECT app_private.current_reseller_user_id()));
-- Company workspaces may append entries about themselves (e.g. a partner visit).
CREATE POLICY tenant_append ON public.reseller_audit_logs FOR INSERT TO app_api
  WITH CHECK (company_id = (SELECT app_private.current_company_id()));

-- KYC: members read; admins upload / archive while pending or active (review is platform-only).
CREATE POLICY reseller_read ON public.reseller_documents FOR SELECT TO app_api
  USING (reseller_id = (SELECT app_private.current_reseller_id()));
CREATE POLICY reseller_admin_write ON public.reseller_documents FOR INSERT TO app_api
  WITH CHECK (reseller_id = (SELECT app_private.current_reseller_id())
              AND (SELECT app_private.is_reseller_admin())
              AND (SELECT app_private.current_reseller_status()) IN ('PENDING', 'ACTIVE'));
CREATE POLICY reseller_admin_archive ON public.reseller_documents FOR UPDATE TO app_api
  USING (reseller_id = (SELECT app_private.current_reseller_id()) AND (SELECT app_private.is_reseller_admin())
         AND (SELECT app_private.current_reseller_status()) IN ('PENDING', 'ACTIVE'))
  WITH CHECK (reseller_id = (SELECT app_private.current_reseller_id()) AND (SELECT app_private.is_reseller_admin()));

-- Company documents: the company itself (incl. partner users inside it) and the reseller portal.
CREATE POLICY tenant_isolation ON public.agency_documents FOR ALL TO app_api
  USING (company_id = (SELECT app_private.current_company_id()))
  WITH CHECK (company_id = (SELECT app_private.current_company_id()));
CREATE POLICY reseller_read ON public.agency_documents FOR SELECT TO app_api
  USING (company_id IN (SELECT app_private.reseller_visible_company_ids()));
CREATE POLICY reseller_upload ON public.agency_documents FOR INSERT TO app_api
  WITH CHECK (company_id IN (SELECT app_private.reseller_visible_company_ids())
              AND reseller_id = (SELECT app_private.active_reseller_id())
              AND uploaded_by_reseller_user_id = (SELECT app_private.current_reseller_user_id()));
CREATE POLICY reseller_archive ON public.agency_documents FOR UPDATE TO app_api
  USING (company_id IN (SELECT app_private.reseller_visible_company_ids())
         AND reseller_id = (SELECT app_private.active_reseller_id()))
  WITH CHECK (company_id IN (SELECT app_private.reseller_visible_company_ids())
              AND reseller_id = (SELECT app_private.active_reseller_id()));
