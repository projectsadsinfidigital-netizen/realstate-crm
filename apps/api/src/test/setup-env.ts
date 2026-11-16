import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inject } from 'vitest';

// Must run before any module imports src/config/env.ts.
process.env.DATABASE_URL = inject('databaseUrl');
process.env.STORAGE_DRIVER = 'local';
process.env.STORAGE_LOCAL_DIR = mkdtempSync(path.join(os.tmpdir(), 'rems-test-uploads-'));

// Supabase Auth admin → in-memory fake (no network in tests).
const { FakeAuthAdmin, setAuthAdmin } = await import('../shared/auth-admin.js');
setAuthAdmin(new FakeAuthAdmin());
