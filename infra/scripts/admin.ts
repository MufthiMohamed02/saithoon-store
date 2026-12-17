import {
  getApiEnvironment,
  getIdentityEnvironment,
  getLocalPaths,
  loadWorkspaceEnv,
} from '@saithoon/config';
import { createDatabase } from '@saithoon/database';
import { createIdentity } from '@saithoon/identity';
import { LocalMailer } from '@saithoon/integrations';

loadWorkspaceEnv();
const email = process.argv.slice(2).filter((argument) => argument !== '--')[0];
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
  throw new Error('Usage: pnpm admin:grant -- email@example.com');
const database = createDatabase({
  connectionString: getApiEnvironment().DATABASE_URL,
  max: 1,
});
const env = getIdentityEnvironment();
try {
  const identity = createIdentity({
    database: database.db,
    mailer: new LocalMailer(getLocalPaths().mail),
    secret: env.AUTH_SECRET,
    publicUrl: env.PUBLIC_SITE_URL,
  });
  await identity.grantAdmin(email);
  console.info(
    'Administrator role granted to the verified account. Repeating this command is safe.',
  );
} finally {
  await database.close();
}
