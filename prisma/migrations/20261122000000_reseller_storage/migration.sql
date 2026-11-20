-- =====================================================================================
-- Reseller module – Phase 5: storage.
--
-- Buckets (object keys always start with the owning tenant's id):
--   reseller-logos      public   <reseller_id>/logo-<uuid>.<png|jpg|webp>          ≤ 1 MB
--   reseller-assets     private  <reseller_id>/kyc/<uuid>.<pdf|jpg|png>           ≤ 10 MB  (KYC)
--   reseller-invoices   private  <reseller_id>/<invoice_id>.pdf                    ≤ 5 MB
--   agency-documents    private  <company_id>/<uuid>.<pdf|jpg|png>                ≤ 10 MB  (agreements, ID proofs)
--   property-media      public   <company_id>/<project_id>/<uuid>.<jpg|png|webp|pdf> ≤ 20 MB (listing photos, brochures)
--
-- The API uploads with the server key and hands out 60-second signed URLs for private files.
-- On Supabase the buckets also carry size / type limits, and storage.objects gets read policies
-- based on tenant ownership (defence in depth – no write policies: only the server writes).
-- On plain PostgreSQL (tests) the storage part is skipped.
--
-- Rollback: prisma/rollbacks/20261122000000_reseller_storage.down.sql
-- =====================================================================================

-- ------------------------------------------------------------------ public listing media
CREATE TYPE "PropertyMediaKind" AS ENUM ('PHOTO', 'BROCHURE');

CREATE TABLE "property_media" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "property_id" UUID,
    "kind" "PropertyMediaKind" NOT NULL,
    "title" TEXT,
    "bucket" TEXT NOT NULL,
    "object_key" TEXT NOT NULL,
    "original_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "checksum_sha256" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "uploaded_by_id" UUID,
    "archived_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "property_media_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "property_media_size_chk" CHECK (size_bytes >= 0),
    CONSTRAINT "property_media_key_chk" CHECK (object_key LIKE company_id::text || '/' || project_id::text || '/%')
);
CREATE UNIQUE INDEX "property_media_bucket_object_key_key" ON "property_media"("bucket", "object_key");
CREATE INDEX "property_media_company_id_project_id_idx" ON "property_media"("company_id", "project_id");
ALTER TABLE "property_media" ADD CONSTRAINT "property_media_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "property_media" ADD CONSTRAINT "property_media_project_id_company_id_fkey" FOREIGN KEY ("project_id", "company_id") REFERENCES "projects"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "property_media" ADD CONSTRAINT "property_media_property_id_company_id_fkey" FOREIGN KEY ("property_id", "company_id") REFERENCES "properties"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "property_media" ADD CONSTRAINT "property_media_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE public.property_media ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.property_media AS PERMISSIVE FOR ALL TO app_api
  USING (company_id = (SELECT app_private.current_company_id()) OR (SELECT app_private.cross_tenant_allowed()))
  WITH CHECK (company_id = (SELECT app_private.current_company_id()) OR (SELECT app_private.cross_tenant_allowed()));
-- Brokers only see media of their assigned projects (same rule as projects).
CREATE POLICY broker_project_scope ON public.property_media AS RESTRICTIVE FOR ALL TO app_api
  USING (app_private.current_broker_id() IS NULL OR project_id IN (SELECT app_private.broker_visible_project_ids()))
  WITH CHECK (app_private.current_broker_id() IS NULL OR project_id IN (SELECT app_private.broker_visible_project_ids()));
REVOKE DELETE ON public.property_media FROM app_api;

-- ------------------------------------------------------------------ storage read rules
-- A dedicated schema holding only this function, so the Supabase "authenticated" role can call it
-- from a storage policy without seeing anything in app_private.
CREATE SCHEMA IF NOT EXISTS storage_policies;
REVOKE ALL ON SCHEMA storage_policies FROM PUBLIC;

-- May the Supabase Auth user p_uid read object p_name in bucket p_bucket? First path segment = owner.
CREATE OR REPLACE FUNCTION storage_policies.can_read_as(p_uid uuid, p_bucket text, p_name text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  owner_id uuid;
BEGIN
  IF p_bucket IN ('reseller-logos', 'property-media') THEN
    RETURN true; -- public buckets
  END IF;
  IF p_uid IS NULL OR p_name IS NULL OR split_part(p_name, '/', 1) !~ '^[0-9a-f-]{36}$' THEN
    RETURN false;
  END IF;
  owner_id := split_part(p_name, '/', 1)::uuid;
  IF p_bucket IN ('reseller-assets', 'reseller-invoices') THEN
    RETURN EXISTS (SELECT 1 FROM public.reseller_users ru JOIN public.resellers r ON r.id = ru.reseller_id
                   WHERE ru.auth_user_id = p_uid AND ru.reseller_id = owner_id AND ru.status = 'ACTIVE'
                     AND ru.role = 'RESELLER_ADMIN' AND r.status IN ('PENDING', 'ACTIVE', 'SUSPENDED'));
  ELSIF p_bucket = 'agency-documents' THEN
    RETURN EXISTS (SELECT 1 FROM public.users u
                   WHERE u.auth_user_id = p_uid AND u.company_id = owner_id AND u.status = 'ACTIVE' AND u.reseller_user_id IS NULL)
        OR EXISTS (SELECT 1 FROM public.reseller_users ru
                   WHERE ru.auth_user_id = p_uid AND app_private.reseller_user_can_access_company(ru.id, owner_id));
  END IF;
  RETURN false;
END $$;
REVOKE ALL ON FUNCTION storage_policies.can_read_as(uuid, text, text) FROM PUBLIC;

DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NULL OR to_regclass('storage.objects') IS NULL THEN
    RAISE NOTICE 'Supabase Storage not present: buckets and storage policies skipped.';
    RETURN;
  END IF;

  INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES
    ('reseller-logos', 'reseller-logos', true, 1048576, ARRAY['image/png', 'image/jpeg', 'image/webp']),
    ('reseller-assets', 'reseller-assets', false, 10485760, ARRAY['application/pdf', 'image/jpeg', 'image/png']),
    ('reseller-invoices', 'reseller-invoices', false, 5242880, ARRAY['application/pdf']),
    ('agency-documents', 'agency-documents', false, 10485760, ARRAY['application/pdf', 'image/jpeg', 'image/png']),
    ('property-media', 'property-media', true, 20971520, ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
  ON CONFLICT (id) DO UPDATE
    SET public = EXCLUDED.public, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

  EXECUTE 'GRANT USAGE ON SCHEMA storage_policies TO authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION storage_policies.can_read_as(uuid, text, text) TO authenticated';
  EXECUTE 'DROP POLICY IF EXISTS rems_tenant_read ON storage.objects';
  EXECUTE $p$
    CREATE POLICY rems_tenant_read ON storage.objects FOR SELECT TO authenticated
      USING (bucket_id IN ('reseller-assets', 'reseller-invoices', 'agency-documents')
             AND storage_policies.can_read_as(auth.uid(), bucket_id, name))
  $p$;
  -- No INSERT / UPDATE / DELETE policies for these buckets: uploads go through the API only.
END $$;
