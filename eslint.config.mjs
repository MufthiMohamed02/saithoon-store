import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import next from 'eslint-config-next/core-web-vitals';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/.next/**',
      '**/node_modules/**',
      '.tools/**',
      '.pnpm-store/**',
      '.artifacts/**',
      '**/next-env.d.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...next.map((config) => ({ ...config, files: ['apps/web/**/*.{ts,tsx}'] })),
  { settings: { next: { rootDir: 'apps/web/' } } },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '@saithoon/database',
                '@saithoon/catalog',
                '@saithoon/catalog/*',
                '@saithoon/identity',
                '@saithoon/identity/*',
                '@saithoon/cart',
                '@saithoon/inventory',
                '@saithoon/promotions',
                '@saithoon/checkout',
                '@saithoon/orders',
                '@saithoon/payments',
                '@saithoon/fulfillment',
                '@saithoon/notifications',
                '**/modules/**',
              ],
              message:
                'The web app must use HTTP contracts, not backend modules or tables.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['packages/modules/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                'fastify',
                'next',
                'next/*',
                'react',
                '**/apps/**',
                '@saithoon/*/schema',
                '../*/schema*',
                '../../*/src/*',
              ],
              message:
                'Domain modules own their tables; framework composition belongs in apps and cross-module work uses application services.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_' },
      ],
    },
  },
);
