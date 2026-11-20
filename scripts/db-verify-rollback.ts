/**
 * Proves a migration's rollback script on a throwaway PostgreSQL (embedded-postgres, no Docker).
 *
 *   npm run db:verify-rollback -- 20261119000000_reseller_core
 *
 *  1. applies every migration before the target           → fingerprint A
 *  2. applies the target (+ a little sample data)          → fingerprint B (must differ from A)
 *  3. runs prisma/rollbacks/<target>.down.sql              → fingerprint C (must equal A)
 *  4. applies the target again                             → fingerprint D (must equal B)
 *  5. applies the remaining migrations, then compares the database with schema.prisma
 *     (`prisma migrate diff`) and prints any drift.
 *
 * A fingerprint covers tables, columns, constraints, indexes, RLS flags, policies, triggers,
 * functions (body hash, SECURITY DEFINER, settings, ACL), enum labels and table privileges.
 * Never point this at a real database – it always creates its own.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = path.join(root, 'prisma', 'migrations');
const rollbacksDir = path.join(root, 'prisma', 'rollbacks');

const target = process.argv[2];
if (!target) {
  console.error('Usage: npm run db:verify-rollback -- <migration_name>');
  process.exit(2);
}
const all = readdirSync(migrationsDir, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();
const idx = all.indexOf(target);
if (idx < 0) throw new Error(`Unknown migration ${target}`);
const sampleFile = path.join(rollbacksDir, `${target}.sample.sql`);

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    });
  });
}

const FINGERPRINT = `
SELECT 'col ' || table_schema || '.' || table_name || '.' || column_name || ' ' || data_type || ' ' || udt_name
       || ' null=' || is_nullable || ' def=' || coalesce(column_default, '')
FROM information_schema.columns WHERE table_schema IN ('public', 'app_private')
UNION ALL
SELECT 'con ' || n.nspname || '.' || c.relname || '.' || k.conname || ' ' || pg_get_constraintdef(k.oid)
FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
UNION ALL
SELECT 'idx ' || indexdef FROM pg_indexes WHERE schemaname = 'public'
UNION ALL
SELECT 'rls ' || c.relname || ' ' || c.relrowsecurity::text || ' acl=' || coalesce(c.relacl::text, '')
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r'
UNION ALL
SELECT 'pol ' || tablename || '.' || policyname || ' ' || permissive || ' ' || roles::text || ' ' || cmd
       || ' q=' || coalesce(qual, '') || ' c=' || coalesce(with_check, '')
FROM pg_policies WHERE schemaname = 'public'
UNION ALL
SELECT 'trg ' || pg_get_triggerdef(t.oid) FROM pg_trigger t WHERE NOT t.tgisinternal
UNION ALL
SELECT 'fn ' || n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') '
       || md5(p.prosrc) || ' lang=' || l.lanname || ' def=' || p.prosecdef::text || ' vol=' || p.provolatile::text
       || ' cfg=' || coalesce(p.proconfig::text, '') || ' acl=' || coalesce(p.proacl::text, '')
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace JOIN pg_language l ON l.oid = p.prolang
WHERE n.nspname IN ('public', 'app_private')
UNION ALL
SELECT 'enum ' || t.typname || ' ' || string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder)
FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid GROUP BY t.typname
`;

async function fingerprint(client: pg.Client): Promise<string[]> {
  const { rows } = await client.query<{ line: string }>(`SELECT line FROM (${FINGERPRINT}) f(line) ORDER BY 1`);
  return rows.map((r) => r.line);
}

function diff(a: string[], b: string[]) {
  const sa = new Set(a);
  const sb = new Set(b);
  return {
    missing: a.filter((x) => !sb.has(x)),
    extra: b.filter((x) => !sa.has(x)),
  };
}

function report(label: string, expected: string[], actual: string[]): boolean {
  const d = diff(expected, actual);
  if (!d.missing.length && !d.extra.length) {
    console.log(`  ✔ ${label}`);
    return true;
  }
  console.log(`  ✘ ${label}`);
  for (const m of d.missing.slice(0, 40)) console.log(`      - ${m}`);
  for (const e of d.extra.slice(0, 40)) console.log(`      + ${e}`);
  return false;
}

/** Same bookkeeping table `prisma migrate deploy` creates (one migration references it). */
const PRISMA_MIGRATIONS = `CREATE TABLE IF NOT EXISTS _prisma_migrations (
  id VARCHAR(36) PRIMARY KEY NOT NULL, checksum VARCHAR(64) NOT NULL, finished_at TIMESTAMPTZ,
  migration_name VARCHAR(255) NOT NULL, logs TEXT, rolled_back_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(), applied_steps_count INTEGER NOT NULL DEFAULT 0)`;

async function apply(client: pg.Client, name: string) {
  await client.query(readFileSync(path.join(migrationsDir, name, 'migration.sql'), 'utf8'));
  await client.query(
    `INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, applied_steps_count)
     VALUES (gen_random_uuid()::text, 'verify', now(), $1, 1)`,
    [name],
  );
}

async function main() {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'rems-rollback-pg-'));
  const port = await freePort();
  const server = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: 'postgres',
    password: 'postgres',
    port,
    persistent: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C', '--set=TimeZone=UTC'],
    onLog: () => {},
  });
  let ok = true;
  try {
    await server.initialise();
    await server.start();
    await server.createDatabase('rollback_check');
    const url = `postgresql://postgres:postgres@127.0.0.1:${port}/rollback_check`;
    const client = new pg.Client({ connectionString: url });
    client.on('error', () => {}); // the server is stopped in `finally`
    await client.connect();

    console.log(`Rollback check for ${target}`);
    await client.query(PRISMA_MIGRATIONS);
    for (const m of all.slice(0, idx)) await apply(client, m);
    const A = await fingerprint(client);

    await apply(client, target);
    try {
      await client.query(readFileSync(sampleFile, 'utf8'));
      console.log('  · sample data inserted');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    const B = await fingerprint(client);
    if (diff(A, B).extra.length === 0) {
      console.log('  ✘ the migration changed nothing?');
      ok = false;
    }

    await client.query(readFileSync(path.join(rollbacksDir, `${target}.down.sql`), 'utf8'));
    ok = report('rollback restores the previous schema exactly', A, await fingerprint(client)) && ok;

    await apply(client, target);
    ok = report('the migration applies again after the rollback', B, await fingerprint(client)) && ok;

    for (const m of all.slice(idx + 1)) await apply(client, m);
    await client.end();

    // Drift between the migrations and schema.prisma (known, intentional items are listed in
    // prisma/rollbacks/known-drift.txt).
    const prismaCli = path.join(root, 'node_modules', 'prisma', 'build', 'index.js');
    const out = execFileSync(
      process.execPath,
      [prismaCli, 'migrate', 'diff', '--from-config-datasource', '--to-schema', 'prisma/schema.prisma', '--script'],
      { cwd: root, env: { ...process.env, DIRECT_URL: url, DATABASE_URL: url }, encoding: 'utf8' },
    );
    const known = readFileSync(path.join(rollbacksDir, 'known-drift.txt'), 'utf8')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'))
      .map((l) => new RegExp(l));
    const statements = out
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('--'))
      .filter((l) => !known.some((re) => re.test(l)));
    if (statements.length) {
      console.log('  ✘ schema.prisma and the migrations differ:');
      for (const s of statements.slice(0, 60)) console.log(`      ${s}`);
      ok = false;
    } else {
      console.log('  ✔ schema.prisma matches the migrations (entries in known-drift.txt ignored)');
    }
  } catch (e) {
    console.error('  ✘ failed:', (e as Error).message, (e as { where?: string }).where ?? '');
    ok = false;
  } finally {
    await server.stop().catch(() => {});
    try {
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch {
      /* Windows file locks – harmless */
    }
  }
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
