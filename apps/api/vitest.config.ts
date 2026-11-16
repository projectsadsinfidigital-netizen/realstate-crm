import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // Use the shared package's TypeScript source directly (no build step needed for tests).
    alias: {
      '@rems/shared-types': fileURLToPath(new URL('../../packages/shared-types/src/index.ts', import.meta.url)),
    },
  },
  test: {
    include: ['src/**/*.test.ts'],
    globalSetup: ['src/test/global-setup.ts'],
    setupFiles: ['src/test/setup-env.ts'],
    // All files share one database; run them one after another for determinism.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 180_000,
    env: {
      NODE_ENV: 'test',
      // Test-only values. Tokens are signed locally with this secret – no Supabase project needed.
      SUPABASE_URL: 'http://supabase.test',
      SUPABASE_JWT_SECRET: 'test-only-jwt-secret-with-at-least-32-chars',
      PLATFORM_ROOT_DOMAIN: 'rems.test',
      ALLOW_TENANT_HEADER: 'true',
      CORS_ORIGINS: 'http://localhost:5173',
    },
  },
});
