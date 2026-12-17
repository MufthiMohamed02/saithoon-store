import { getApiEnvironment, loadWorkspaceEnv } from '@saithoon/config';
import { createDatabase, migrate } from '@saithoon/database';

loadWorkspaceEnv();
const database = createDatabase({
  connectionString: getApiEnvironment().DATABASE_URL,
  max: 1,
  statementTimeoutMs: 30_000,
});
try {
  const applied = await migrate(database.db);
  console.info(
    applied.length
      ? `Applied: ${applied.join(', ')}`
      : 'All reviewed migrations are already applied.',
  );
} finally {
  await database.close();
}
