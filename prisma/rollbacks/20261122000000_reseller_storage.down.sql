-- Rollback of 20261122000000_reseller_storage (run as the database owner).
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f prisma/rollbacks/20261122000000_reseller_storage.down.sql
-- Drops the property_media table (rows only – the stored files stay in their buckets), the storage
-- read policy and helper. Supabase buckets are NOT deleted (they may hold files); empty them in the
-- dashboard first if you really want them gone.
-- Verified by `npm run db:verify-rollback -- 20261122000000_reseller_storage`.
BEGIN;

DO $$
BEGIN
  IF to_regclass('storage.objects') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS rems_tenant_read ON storage.objects';
  END IF;
END $$;

DROP FUNCTION IF EXISTS storage_policies.can_read_as(uuid, text, text);
DROP SCHEMA IF EXISTS storage_policies;

DROP TABLE IF EXISTS public.property_media;
DROP TYPE IF EXISTS "PropertyMediaKind";

DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    DELETE FROM public._prisma_migrations WHERE migration_name = '20261122000000_reseller_storage';
  END IF;
END $$;

COMMIT;
