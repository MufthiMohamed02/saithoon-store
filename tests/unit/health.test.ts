import { afterEach, describe, expect, it, vi } from 'vitest';
import { healthSchema, readinessSchema } from '@saithoon/contracts';
import { buildApp } from '../../apps/api/src/app.js';
import { installShutdown } from '../../apps/api/src/shutdown.js';
import { GET } from '../../apps/web/app/health/route.js';

const apps: ReturnType<typeof buildApp>[] = [];
function setup() {
  const database = {
    check: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
  };
  const app = buildApp({ database, logLevel: 'silent' });
  apps.push(app);
  return { app, database };
}
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe('health contracts', () => {
  it('keeps liveness independent of PostgreSQL', async () => {
    const { app, database } = setup();
    database.check.mockRejectedValue(new Error('offline'));
    const response = await app.inject('/health');
    expect(response.statusCode).toBe(200);
    expect(healthSchema.parse(response.json())).toEqual({
      status: 'ok',
      service: 'api',
    });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(database.check).not.toHaveBeenCalled();
  });

  it('checks the database for each ready request', async () => {
    const { app, database } = setup();
    const responses = await Promise.all(
      Array.from({ length: 20 }, () => app.inject('/ready')),
    );
    for (const response of responses) {
      expect(response.statusCode).toBe(200);
      expect(readinessSchema.parse(response.json()).status).toBe('ready');
      expect(response.headers['cache-control']).toBe('no-store');
    }
    expect(database.check).toHaveBeenCalledTimes(20);
  });

  it('returns sanitized 503 and recovers on the next successful probe', async () => {
    const { app, database } = setup();
    database.check.mockRejectedValueOnce(
      new Error('postgresql://admin:secret@private-host/db'),
    );
    const failed = await app.inject('/ready');
    expect(failed.statusCode).toBe(503);
    expect(readinessSchema.parse(failed.json())).toEqual({
      status: 'not_ready',
      service: 'api',
      database: 'down',
    });
    expect(failed.body).not.toMatch(/secret|private-host/);
    expect((await app.inject('/ready')).statusCode).toBe(200);
  });

  it('does not expose future domain endpoints', async () => {
    const { app } = setup();
    expect((await app.inject('/api/v1/products')).statusCode).toBe(404);
  });

  it('drains pending requests before closing the pool once', async () => {
    const { app, database } = setup();
    let release!: () => void;
    let started!: () => void;
    const inFlight = new Promise<void>((resolve) => {
      started = resolve;
    });
    database.check.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
          started();
        }),
    );
    await app.ready();
    const response = app.inject('/ready').then((result) => result);
    await inFlight;
    const closing = app.close();
    expect(database.close).not.toHaveBeenCalled();
    release();
    expect((await response).statusCode).toBe(200);
    await closing;
    await app.close();
    expect(database.close).toHaveBeenCalledTimes(1);
  });

  it('registers and cleans up idempotent signal shutdown', async () => {
    const { app, database } = setup();
    const existing = process.listeners('SIGTERM');
    installShutdown(app);
    await app.ready();
    const handler = process
      .listeners('SIGTERM')
      .find((listener) => !existing.includes(listener));
    expect(handler).toBeDefined();
    handler?.('SIGTERM');
    handler?.('SIGTERM');
    await app.close();
    expect(database.close).toHaveBeenCalledTimes(1);
    expect(process.listeners('SIGTERM')).toEqual(existing);
  });

  it('serves an uncached web liveness response', async () => {
    const response = GET();
    expect(response.status).toBe(200);
    expect(healthSchema.parse(await response.json())).toEqual({
      status: 'ok',
      service: 'web',
    });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });
});
