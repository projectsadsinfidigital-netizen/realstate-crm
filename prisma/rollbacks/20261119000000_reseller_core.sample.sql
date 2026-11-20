-- Sample rows used only by `npm run db:verify-rollback` (the rollback must work with data present).
INSERT INTO companies (id, name, slug, status, updated_at)
VALUES ('00000000-0000-4000-8000-00000000c001', 'Sample Builders', 'sample-builders', 'ACTIVE', now());
INSERT INTO reseller_plans (code, name, included_companies, monthly_price, annual_price, extra_company_price)
VALUES ('SAMPLE20', 'Sample 20', 20, 4999, 49990, 299);
INSERT INTO resellers (id, slug, name, email, status)
VALUES ('00000000-0000-4000-8000-00000000a001', 'sample-partner', 'Sample Partner', 'partner@example.com', 'ACTIVE');
INSERT INTO reseller_users (id, reseller_id, auth_user_id, email, full_name, role)
VALUES ('00000000-0000-4000-8000-00000000b001', '00000000-0000-4000-8000-00000000a001',
        '00000000-0000-4000-8000-00000000d001', 'admin@sample-partner.example', 'Sample Admin', 'RESELLER_ADMIN');
UPDATE resellers SET owner_reseller_user_id = '00000000-0000-4000-8000-00000000b001'
 WHERE id = '00000000-0000-4000-8000-00000000a001';
INSERT INTO reseller_agencies (reseller_id, company_id)
VALUES ('00000000-0000-4000-8000-00000000a001', '00000000-0000-4000-8000-00000000c001');
INSERT INTO reseller_domains (reseller_id, hostname)
VALUES ('00000000-0000-4000-8000-00000000a001', 'crm.sample-partner.example');
INSERT INTO platform_settings (key, value, updated_at) VALUES ('resellerTrialDays', '14', now());
