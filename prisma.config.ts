import { defineConfig } from 'prisma/config';

// Prisma 7 no longer reads .env automatically. Node's built-in loader is enough.
try {
  process.loadEnvFile('.env');
} catch {
  // No .env file – rely on real environment variables (CI, hosting).
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx --conditions=source prisma/seed.ts',
  },
  datasource: {
    // Migrations need a direct / session-mode connection (not the transaction pooler).
    url: process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? '',
  },
});
