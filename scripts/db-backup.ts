/**
 * Data backup without pg_dump: every row of every table in the `public` schema, as NDJSON, plus a
 * manifest (row counts, applied migrations, Postgres version). The schema itself is reproducible
 * from prisma/migrations (the manifest records which ones were applied).
 *
 *   npm run db:backup            → backups/<timestamp>/   (git-ignored: contains customer data)
 *
 * Uses DIRECT_URL (session pooler / direct connection), read-only, in one REPEATABLE READ
 * transaction so all tables come from the same moment.
 */
import { createWriteStream, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try {
  process.loadEnvFile(path.join(root, '.env'));
} catch {
  /* env from the shell */
}
const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
if (!url) throw new Error('DIRECT_URL is not set');

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const dir = path.join(root, 'backups', stamp);
mkdirSync(dir, { recursive: true });

const client = new pg.Client({ connectionString: url, ssl: url.includes('supabase') ? { rejectUnauthorized: false } : undefined });
await client.connect();
try {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const { rows: tables } = await client.query<{ name: string }>(
    `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY 1`,
  );
  const counts: Record<string, number> = {};
  for (const { name } of tables) {
    const out = createWriteStream(path.join(dir, `${name}.ndjson`));
    let n = 0;
    const batch = 2000;
    for (let offset = 0; ; offset += batch) {
      const { rows } = await client.query(`SELECT * FROM public."${name.replace(/"/g, '""')}" ORDER BY 1 OFFSET $1 LIMIT $2`, [offset, batch]);
      for (const r of rows) out.write(`${JSON.stringify(r)}\n`);
      n += rows.length;
      if (rows.length < batch) break;
    }
    await new Promise<void>((resolve) => out.end(resolve));
    counts[name] = n;
  }
  const migrations = (await client.query<{ migration_name: string }>(
    'SELECT migration_name FROM public._prisma_migrations WHERE finished_at IS NOT NULL ORDER BY migration_name',
  )).rows.map((r) => r.migration_name);
  const version = (await client.query<{ v: string }>('SELECT version() AS v')).rows[0]!.v;
  await client.query('COMMIT');
  writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ createdAt: new Date().toISOString(), host: new URL(url).host, version, migrations, counts }, null, 2));
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  console.log(`Backup written to ${dir}`);
  console.log(`${tables.length} tables, ${total} rows, ${migrations.length} migrations applied.`);
} finally {
  await client.end();
}
