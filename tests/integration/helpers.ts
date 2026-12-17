import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { getTestDatabaseUrl, loadWorkspaceEnv } from '@saithoon/config';
import { createDatabase, migrate, sql } from '@saithoon/database';
import { createCatalogService } from '@saithoon/catalog';
import { createIdentity } from '@saithoon/identity';
import type { MailMessage, ObjectStorage } from '@saithoon/integrations';
import {
  mediaTypes,
  pincodeShipping,
  demoTaxPolicy,
} from '@saithoon/integrations';
import { createPurchaseRuntime } from '@saithoon/checkout';
import { buildApp } from '../../apps/api/src/app.js';
import { createFulfillmentService } from '@saithoon/fulfillment';
import { createNotificationsService } from '@saithoon/notifications';

export const publicOrigin = 'http://localhost:3000';
export const testPassword = 'Local-test-password-48!';
export async function createFixture(
  options: {
    clock?: () => Date;
    mockDelayMs?: number;
    operationsEnabled?: boolean;
  } = {},
) {
  loadWorkspaceEnv();
  const url = getTestDatabaseUrl();
  const bootstrap = createDatabase({ connectionString: url, max: 1 });
  const schema = `phase1b_${randomUUID().replaceAll('-', '')}`;
  await bootstrap.db.execute(sql`create schema ${sql.identifier(schema)}`);
  const database = createDatabase({
    connectionString: url,
    schema,
    max: 5,
    statementTimeoutMs: 6000,
  });
  await migrate(database.db);
  const objects = new Map<string, { data: Uint8Array; contentType: string }>();
  const storage: ObjectStorage = {
    async put(data, extension) {
      const key = `${randomUUID()}.${extension}`;
      objects.set(key, { data, contentType: mediaTypes[extension] });
      return { key, contentType: mediaTypes[extension] };
    },
    async read(key) {
      return objects.get(key) ?? null;
    },
  };
  const messages: MailMessage[] = [];
  let failMail = false;
  const identity = createIdentity({
    database: database.db,
    secret: randomUUID() + randomUUID(),
    publicUrl: publicOrigin,
    mailer: {
      async send(message) {
        if (failMail) throw new Error('Simulated local mail failure');
        messages.push(message);
      },
    },
  });
  const catalog = createCatalogService(database.db, storage);
  const purchaseSettings = {
    enabled: true,
    localDemo: true,
    shipping: pincodeShipping({ '622001': 3000 }),
    tax: demoTaxPolicy,
    reservationMs: 60_000,
    allowScenarios: true,
    defaultScenario: 'success' as const,
    webhookSecret: 'integration-only-signed-mock-secret-12345',
  };
  const purchase = createPurchaseRuntime({
    database: database.db,
    catalog,
    settings: purchaseSettings,
    ...options,
  });
  const fulfillment = createFulfillmentService({
    ...purchase,
    database: database.db,
    enabled: options.operationsEnabled ?? true,
  });
  const notifications = createNotificationsService(
    purchase.orders,
    {
      async send(message) {
        if (failMail) throw new Error('Simulated local mail failure');
        if (
          !messages.some(
            (item) => item.idempotencyKey === message.idempotencyKey,
          )
        )
          messages.push(message);
      },
    },
    publicOrigin,
  );
  const app = buildApp({
    database,
    logLevel: 'silent',
    commerce: { catalog, identity, storage, publicUrl: publicOrigin },
    purchase,
    operations: {
      ...purchase,
      fulfillment,
      enabled: options.operationsEnabled ?? true,
    },
  });
  try {
    await app.ready();
  } catch (error) {
    await app.close();
    await database.close();
    await bootstrap.db.execute(
      sql`drop schema ${sql.identifier(schema)} cascade`,
    );
    await bootstrap.close();
    throw error;
  }
  const headers = { origin: publicOrigin, host: 'localhost:3000' };
  async function signUp(email: string, extra: Record<string, unknown> = {}) {
    return app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers,
      payload: {
        email,
        name: 'Local tester',
        password: testPassword,
        callbackURL: '/sign-in',
        ...extra,
      },
    });
  }
  async function verify(email: string) {
    const message = messages
      .filter((item) => item.to === email && item.subject.startsWith('Verify'))
      .at(-1);
    expect(message).toBeDefined();
    const url = new URL(message!.text);
    return app.inject({
      method: 'GET',
      url: `${url.pathname}${url.search}`,
      headers,
    });
  }
  async function login(email: string, password = testPassword) {
    return app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers,
      payload: { email, password },
    });
  }
  function cookies(response: { headers: Record<string, unknown> }): string {
    const setCookie = response.headers['set-cookie'];
    return (
      Array.isArray(setCookie)
        ? setCookie
        : typeof setCookie === 'string'
          ? [setCookie]
          : []
    )
      .map((cookie: string) => cookie.split(';')[0])
      .join('; ');
  }
  async function user(email: string, admin = false) {
    expect((await signUp(email)).statusCode).toBe(200);
    expect((await verify(email)).statusCode).toBe(302);
    if (admin) await identity.grantAdmin(email);
    const result = await login(email);
    expect(result.statusCode).toBe(200);
    return cookies(result);
  }
  return {
    database,
    schema,
    app,
    identity,
    catalog,
    purchase,
    purchaseSettings,
    fulfillment,
    notifications,
    storage,
    objects,
    messages,
    headers,
    signUp,
    verify,
    login,
    cookies,
    user,
    setMailFailure(value: boolean) {
      failMail = value;
    },
    async close() {
      await app.close();
      try {
        await bootstrap.db.execute(
          sql`drop schema ${sql.identifier(schema)} cascade`,
        );
      } finally {
        await bootstrap.close();
      }
    },
  };
}
