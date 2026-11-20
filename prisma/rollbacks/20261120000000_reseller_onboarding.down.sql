-- Rollback of 20261120000000_reseller_onboarding (run as the database owner).
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f prisma/rollbacks/20261120000000_reseller_onboarding.down.sql
-- Verified by `npm run db:verify-rollback -- 20261120000000_reseller_onboarding`.
BEGIN;
DROP FUNCTION IF EXISTS app_private.reseller_set_company_status(uuid, "CompanyStatus");
DROP FUNCTION IF EXISTS app_private.reseller_company_summaries();
DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    DELETE FROM public._prisma_migrations WHERE migration_name = '20261120000000_reseller_onboarding';
  END IF;
END $$;
COMMIT;
