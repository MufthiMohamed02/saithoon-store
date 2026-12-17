import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { expect, it } from 'vitest';
import { getTestDatabaseUrl } from '@saithoon/config';
import { sql } from '@saithoon/database';
import { createFixture } from './helpers.js';

it('the real worker survives a database query timeout and resumes in the same process', async () => {
  const fixture = await createFixture(),
    url = new URL(getTestDatabaseUrl());
  url.searchParams.set('options', `-c search_path=${fixture.schema},public`);
  const worker = spawn(
    process.execPath,
    [
      '--import',
      'tsx',
      fileURLToPath(
        new URL('../../apps/worker/src/server.ts', import.meta.url),
      ),
    ],
    {
      cwd: fileURLToPath(new URL('../..', import.meta.url)),
      env: {
        ...process.env,
        DATABASE_URL: url.toString(),
        WORKER_INTERVAL_SECONDS: '1',
        FULFILLMENT_ENABLED: 'false',
      },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let output = '';
  worker.stdout.setEncoding('utf8');
  worker.stdout.on('data', (chunk: string) => {
    output += chunk;
  });
  // Do not expose environment/connection details if a child fails during setup.
  worker.stderr.resume();
  async function waitFor(code: string) {
    const deadline = Date.now() + 12_000;
    while (!output.includes(`"code":"${code}"`)) {
      if (worker.exitCode !== null || Date.now() > deadline)
        throw new Error(`Worker did not reach ${code}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  try {
    await waitFor('WORKER_READY');
    await fixture.database.db.transaction(async (tx) => {
      await tx.execute(
        sql`lock table payments_attempts in access exclusive mode`,
      );
      await waitFor('WORKER_PASS_FAILED');
    });
    await waitFor('WORKER_RECOVERED');
    expect(worker.exitCode).toBeNull();
    expect(output).not.toContain('WORKER_START_FAILED');
    expect(output.indexOf('WORKER_RECOVERED')).toBeGreaterThan(
      output.indexOf('WORKER_PASS_FAILED'),
    );
  } finally {
    const exited = worker.exitCode === null ? once(worker, 'exit') : null;
    if (exited) {
      worker.kill();
      await exited;
    }
    await fixture.close();
  }
}, 30_000);
