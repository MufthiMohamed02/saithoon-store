import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getTestDatabaseUrl, loadWorkspaceEnv } from '@saithoon/config';
import { createDatabase, sql } from '@saithoon/database';
import { buildApp } from '../../apps/api/src/app.js';

loadWorkspaceEnv();
// Missing/unavailable PostgreSQL fails this suite; never silently skip it.
const connectionString = getTestDatabaseUrl();
const database = createDatabase({ connectionString, max: 2 });
const app = buildApp({ database, logLevel: 'silent' });
const schema = sql.identifier(`foundation_${randomUUID().replaceAll('-', '')}`);
const table = sql`${schema}.probe`;

beforeAll(async () => {
  await database.check();
  await database.db.execute(sql`create schema ${schema}`);
  await database.db.execute(
    sql`create table ${table} (id integer primary key, value text not null)`,
  );
});

afterAll(async () => {
  try {
    await database.db.execute(sql`drop schema if exists ${schema} cascade`);
  } finally {
    await app.close();
  }
});

describe('real PostgreSQL foundation', () => {
  it('answers concurrent readiness probes through a bounded connection pool', async () => {
    const responses = await Promise.all(
      Array.from({ length: 12 }, () => app.inject('/ready')),
    );
    expect(responses.every((response) => response.statusCode === 200)).toBe(
      true,
    );
    expect(responses[0]?.json()).toEqual({
      status: 'ready',
      service: 'api',
      database: 'up',
    });
  });

  it('commits a transaction and reads it through another query', async () => {
    await database.db.transaction(async (tx) => {
      await tx.execute(
        sql`insert into ${table} (id, value) values (1, 'committed')`,
      );
    });
    const result = await database.db.execute(
      sql`select value from ${table} where id = 1`,
    );
    expect(result.rows).toEqual([{ value: 'committed' }]);
  });

  it('rolls back all writes after a constraint failure and reuses the connection', async () => {
    await expect(
      database.db.transaction(async (tx) => {
        await tx.execute(
          sql`insert into ${table} (id, value) values (2, 'rolled back')`,
        );
        await tx.execute(
          sql`insert into ${table} (id, value) values (2, 'duplicate')`,
        );
      }),
    ).rejects.toThrow();
    const result = await database.db.execute(
      sql`select * from ${table} where id = 2`,
    );
    expect(result.rows).toEqual([]);
    await expect(database.check()).resolves.toBeUndefined();
  });

  it('bounds slow queries and remains usable after cancellation', async () => {
    await expect(
      database.db.execute(sql`select pg_sleep(5)`),
    ).rejects.toThrow();
    await expect(database.check()).resolves.toBeUndefined();
  });

  it('returns 503 for a real connection failure while health stays alive', async () => {
    const invalidUrl = new URL(connectionString);
    invalidUrl.pathname = `/missing_${randomUUID().replaceAll('-', '')}_test`;
    const unavailable = createDatabase({
      connectionString: invalidUrl.toString(),
      max: 1,
    });
    const unavailableApp = buildApp({
      database: unavailable,
      logLevel: 'silent',
    });
    try {
      expect((await unavailableApp.inject('/ready')).statusCode).toBe(503);
      expect((await unavailableApp.inject('/health')).statusCode).toBe(200);
    } finally {
      await unavailableApp.close();
      await unavailable.close();
    }
  });
});
