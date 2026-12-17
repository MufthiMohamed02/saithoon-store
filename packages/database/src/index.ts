import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';

export interface DatabaseHealth {
  check(): Promise<void>;
  close(): Promise<void>;
}

export function createDatabase(options: {
  connectionString: string;
  max?: number;
  onPoolError?: () => void;
  schema?: string;
  statementTimeoutMs?: number;
}) {
  if (options.schema && !/^[a-z_][a-z0-9_]*$/.test(options.schema))
    throw new Error('Invalid database schema');
  const timeout = options.statementTimeoutMs ?? 2000;
  const pool = new pg.Pool({
    connectionString: options.connectionString,
    max: options.max ?? 5,
    connectionTimeoutMillis: 2000,
    idleTimeoutMillis: 10_000,
    statement_timeout: timeout,
    query_timeout: timeout + 500,
    ...(options.schema
      ? { options: `-c search_path=${options.schema},public` }
      : {}),
    application_name: 'saithoon',
  });
  // Idle connections can fail during a DB restart. The pool evicts them;
  // handling this event lets the next readiness probe reconnect safely.
  pool.on('error', () => options.onPoolError?.());
  const db = drizzle(pool);
  let closing: Promise<void> | undefined;

  return {
    db,
    async check(): Promise<void> {
      await db.execute(sql`select 1`);
    },
    close(): Promise<void> {
      closing ??= pool.end();
      return closing;
    },
  };
}

export { sql } from 'drizzle-orm';
export type Database = ReturnType<typeof createDatabase>['db'];
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
export * from './migrate.js';
