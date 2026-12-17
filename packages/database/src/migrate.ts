import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { sql } from 'drizzle-orm';
import type { Database } from './index.js';

/** Explicit only: never called by an app entrypoint. SQL files are immutable once applied. */
export async function migrate(database: Database): Promise<string[]> {
  const folder = new URL('../migrations/', import.meta.url);
  const files = (await readdir(folder))
    .filter((name) => /^\d{4}_.+\.sql$/.test(name))
    .sort();
  const migrations = await Promise.all(
    files.map(async (name) => {
      const content = (
        await readFile(new URL(name, folder), 'utf8')
      ).replaceAll('\r\n', '\n');
      return {
        name,
        content,
        checksum: createHash('sha256').update(content).digest('hex'),
      };
    }),
  );
  return database.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(741001)`);
    await tx.execute(
      sql`create table if not exists saithoon_migrations (name text primary key, checksum text not null, applied_at timestamptz not null default now())`,
    );
    const applied = await tx.execute<{ name: string; checksum: string }>(
      sql`select name, checksum from saithoon_migrations order by name`,
    );
    for (const prior of applied.rows) {
      if (
        !migrations.some(
          (migration) =>
            migration.name === prior.name &&
            migration.checksum === prior.checksum,
        )
      )
        throw new Error(`Applied migration changed or missing: ${prior.name}`);
    }
    const completed: string[] = [];
    for (const migration of migrations) {
      if (applied.rows.some((prior) => prior.name === migration.name)) continue;
      await tx.execute(sql.raw(migration.content));
      await tx.execute(
        sql`insert into saithoon_migrations (name, checksum) values (${migration.name}, ${migration.checksum})`,
      );
      completed.push(migration.name);
    }
    return completed;
  });
}
