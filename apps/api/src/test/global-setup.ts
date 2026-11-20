/**
 * Starts a disposable PostgreSQL 17 (embedded-postgres, no Docker / no install), applies the
 * real Prisma migrations (including RLS) and runs the real seed. Set TEST_DATABASE_URL to use
 * an existing empty database instead (e.g. a Supabase branch) – it will be migrated and seeded.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';
import EmbeddedPostgres from 'embedded-postgres';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { runSeed } from '../../../../prisma/seed.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    });
  });
}

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

export default async function setup(project: TestProject) {
  let url = process.env.TEST_DATABASE_URL;
  let pg: EmbeddedPostgres | null = null;
  let dataDir: string | null = null;

  if (!url) {
    const port = await freePort();
    // Keep the data directory out of OneDrive/project folders (file locking).
    dataDir = mkdtempSync(path.join(os.tmpdir(), 'rems-test-pg-'));
    pg = new EmbeddedPostgres({
      databaseDir: dataDir,
      user: 'postgres',
      password: 'postgres',
      port,
      // We remove the directory ourselves (tolerating Windows file locks) in the teardown below.
      persistent: true,
      // Match Supabase: UTF-8 (Windows would otherwise default to WIN1252, which cannot store "₹").
      // Supabase runs in UTC. The Prisma pg adapter drops the session offset of database-generated
      // timestamps, so a local time zone (e.g. IST) would shift now()-based values in tests.
      initdbFlags: ['--encoding=UTF8', '--locale=C', '--set=TimeZone=UTC'],
      onLog: () => {},
    });
    await pg.initialise();
    await pg.start();
    await pg.createDatabase('rems_test');
    url = `postgresql://postgres:postgres@127.0.0.1:${port}/rems_test`;
  }

  const prismaCli = path.join(repoRoot, 'node_modules', 'prisma', 'build', 'index.js');
  execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
    cwd: repoRoot,
    env: { ...process.env, DIRECT_URL: url, DATABASE_URL: url },
    stdio: 'pipe',
  });

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    // Seed without Supabase linking: placeholder auth ids are used.
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    await runSeed(prisma);
  } finally {
    await prisma.$disconnect();
  }

  project.provide('databaseUrl', url);

  return async () => {
    if (pg) await pg.stop();
    if (dataDir) {
      try {
        // Windows may hold a lock on the data dir for a moment after Postgres stops.
        rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
      } catch {
        console.warn(`Could not remove temporary test database dir ${dataDir}; remove it manually.`);
      }
    }
  };
}
