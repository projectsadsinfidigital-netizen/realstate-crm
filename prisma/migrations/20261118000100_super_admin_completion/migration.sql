-- =====================================================================================
-- Phase G: temporary limit overrides, reserved / previous subdomains.
-- =====================================================================================

-- Temporary capacity: an override stops applying at expires_at (null = permanent).
ALTER TABLE "tenant_limit_overrides" ADD COLUMN "expires_at" TIMESTAMPTZ(6);

-- Addresses no company may use (platform names added by the Super Admin, and previous
-- addresses of companies whose address was changed). Built-in names stay in code.
CREATE TABLE "reserved_subdomains" (
    "label" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "company_id" UUID,
    "reserved_by_email" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reserved_subdomains_pkey" PRIMARY KEY ("label"),
    CONSTRAINT "reserved_subdomains_label_chk" CHECK (label ~ '^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$')
);
CREATE INDEX "reserved_subdomains_company_id_idx" ON "reserved_subdomains"("company_id");
ALTER TABLE "reserved_subdomains" ADD CONSTRAINT "reserved_subdomains_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Platform-level table: only platform / system access (never a company workspace).
ALTER TABLE public.reserved_subdomains ENABLE ROW LEVEL SECURITY;
CREATE POLICY platform_only ON public.reserved_subdomains AS PERMISSIVE FOR ALL TO app_api
  USING ((SELECT app_private.cross_tenant_allowed()))
  WITH CHECK ((SELECT app_private.cross_tenant_allowed()));
