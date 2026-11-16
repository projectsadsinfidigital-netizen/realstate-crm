import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/generated/**',
      '**/coverage/**',
      // Legacy frontend prototype (kept until the new app replaces it).
      'client/**',
      'shared/**',
      // Old single web app – replaced by apps/marketing, apps/super-admin and apps/tenant (delete once no dev server uses it).
      'apps/web/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-console': 'off',
    },
  },
  {
    files: ['apps/{marketing,super-admin,tenant}/**/*.{ts,tsx}', 'packages/{ui,utils}/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    // The API must never use the raw owner Prisma client â€“ only db.tenant/platform/system.
    files: ['apps/api/src/**/*.ts'],
    ignores: ['apps/api/src/shared/db.ts', 'apps/api/src/test/**', 'apps/api/src/**/*.test.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "NewExpression[callee.name='PrismaClient']",
          message: 'Use db.tenant / db.platform / db.system from shared/db.ts so RLS context is always set.',
        },
      ],
    },
  },
);
