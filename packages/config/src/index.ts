import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { z } from 'zod';

type Environment = Record<string, string | undefined>;
const appEnv = z
  .enum(['local', 'test', 'staging', 'production'])
  .default('local');
const port = z.coerce.number().int().min(1).max(65_535);
const httpUrl = z.url({ protocol: /^https?$/ });
const databaseUrl = z.url({ protocol: /^postgres(ql)?$/ });

const webSchema = z.object({
  APP_ENV: appEnv,
  PUBLIC_SITE_URL: httpUrl.default('http://localhost:3000'),
  API_INTERNAL_URL: httpUrl.default('http://127.0.0.1:4000'),
});

const apiSchema = z.object({
  APP_ENV: appEnv,
  API_HOST: z.string().trim().min(1).default('127.0.0.1'),
  API_PORT: port.default(4000),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  DATABASE_URL: databaseUrl,
  DB_POOL_MAX: z.coerce.number().int().min(1).max(20).default(5),
});

function parse<T>(schema: z.ZodType<T>, env: Environment): T {
  const result = schema.safeParse(env);
  if (!result.success) {
    // Never include input values: database URLs may contain credentials.
    const keys = [
      ...new Set(result.error.issues.map((issue) => issue.path.join('.'))),
    ];
    throw new Error(
      `Invalid environment: ${keys.join(', ')}. Check .env.example.`,
    );
  }
  return result.data;
}

export function loadWorkspaceEnv(): void {
  // Keep optional local secrets out of the bundler's new-URL asset resolution.
  const path = resolve(workspaceRoot, '.env');
  if (existsSync(path)) loadEnvFile(path);
}

export function getWebEnvironment(env: Environment = process.env) {
  return parse(webSchema, env);
}

export function getApiEnvironment(env: Environment = process.env) {
  return parse(apiSchema, env);
}

export function getTestDatabaseUrl(env: Environment = process.env): string {
  const config = parse(z.object({ TEST_DATABASE_URL: databaseUrl }), env);
  const url = new URL(config.TEST_DATABASE_URL);
  if (!decodeURIComponent(url.pathname).endsWith('_test')) {
    throw new Error('TEST_DATABASE_URL must name a database ending in _test.');
  }
  return config.TEST_DATABASE_URL;
}

export type ApiEnvironment = ReturnType<typeof getApiEnvironment>;

export const workspaceRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../..',
);
const optionalSetting = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().min(1).optional(),
);
const identitySchema = z
  .object({
    APP_ENV: appEnv,
    PUBLIC_SITE_URL: httpUrl.default('http://localhost:3000'),
    AUTH_SECRET: z
      .string()
      .min(32)
      .refine(
        (value) => !value.includes('REPLACE_'),
        'Generate a secret with pnpm env:init',
      ),
    GOOGLE_CLIENT_ID: optionalSetting,
    GOOGLE_CLIENT_SECRET: optionalSetting,
  })
  .superRefine((value, ctx) => {
    if (
      Boolean(value.GOOGLE_CLIENT_ID) !== Boolean(value.GOOGLE_CLIENT_SECRET)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['GOOGLE_CLIENT_ID'],
        message: 'Both Google settings are required',
      });
    }
    if (
      value.APP_ENV === 'production' &&
      !value.PUBLIC_SITE_URL.startsWith('https://')
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['PUBLIC_SITE_URL'],
        message: 'HTTPS is required in production',
      });
    }
  });

export function getIdentityEnvironment(env: Environment = process.env) {
  return parse(identitySchema, env);
}
export function getLocalPaths(env: Environment = process.env) {
  return {
    uploads: resolve(workspaceRoot, env.UPLOAD_DIRECTORY || 'data/uploads'),
    mail: resolve(workspaceRoot, env.MAIL_DIRECTORY || 'data/mail'),
  };
}

const purchaseSchema = z
  .object({
    APP_ENV: appEnv,
    CHECKOUT_ENABLED: z
      .enum(['true', 'false'])
      .default('true')
      .transform((value) => value === 'true'),
    FULFILLMENT_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    SHIPPING_PINCODE_RATES: z.preprocess(
      (value) => {
        if (value === undefined || value === '') return { '622001': 3000 };
        if (typeof value !== 'string') return value;
        try {
          return JSON.parse(value) as unknown;
        } catch {
          return null;
        }
      },
      z
        .record(
          z.string().regex(/^[1-9][0-9]{5}$/),
          z.number().int().min(0).max(1000000),
        )
        .refine(
          (value) =>
            Object.keys(value).length > 0 && Object.keys(value).length <= 1000,
        ),
    ),
    RESERVATION_MINUTES: z.coerce.number().int().min(1).max(120).default(15),
    MOCK_PAYMENT_DELAY_SECONDS: z.coerce
      .number()
      .int()
      .min(1)
      .max(3600)
      .default(30),
    WORKER_INTERVAL_SECONDS: z.coerce.number().int().min(1).max(60).default(5),
  })
  .superRefine((value, ctx) => {
    if (value.FULFILLMENT_ENABLED && !['local', 'test'].includes(value.APP_ENV))
      ctx.addIssue({
        code: 'custom',
        path: ['FULFILLMENT_ENABLED'],
        message: 'Demo fulfillment is local/test only.',
      });
    if (value.CHECKOUT_ENABLED && !['local', 'test'].includes(value.APP_ENV))
      ctx.addIssue({
        code: 'custom',
        path: ['CHECKOUT_ENABLED'],
        message: 'Phase 1C checkout is a local demonstration only.',
      });
  });
export function getPurchaseEnvironment(env: Environment = process.env) {
  return parse(purchaseSchema, env);
}
