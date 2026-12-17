import {
  getApiEnvironment,
  getIdentityEnvironment,
  getLocalPaths,
  getPurchaseEnvironment,
  loadWorkspaceEnv,
} from '@saithoon/config';
import { createDatabase } from '@saithoon/database';
import { buildApp } from './app.js';
import { installShutdown } from './shutdown.js';
import { createIdentity } from '@saithoon/identity';
import { createCatalogService } from '@saithoon/catalog';
import {
  DiskObjectStorage,
  LocalMailer,
  pincodeShipping,
  demoTaxPolicy,
} from '@saithoon/integrations';
import { createHmac } from 'node:crypto';
import { createPurchaseRuntime } from '@saithoon/checkout';
import { createFulfillmentService } from '@saithoon/fulfillment';

loadWorkspaceEnv();
const env = getApiEnvironment();
const identityEnv = getIdentityEnvironment();
const purchaseEnv = getPurchaseEnvironment();
const paths = getLocalPaths();
const database = createDatabase({
  connectionString: env.DATABASE_URL,
  max: env.DB_POOL_MAX,
  onPoolError: () =>
    app.log.warn(
      { code: 'DATABASE_POOL_ERROR' },
      'Idle database connection lost',
    ),
});
const storage = new DiskObjectStorage(paths.uploads);
const identity = createIdentity({
  database: database.db,
  mailer: new LocalMailer(paths.mail),
  secret: identityEnv.AUTH_SECRET,
  publicUrl: identityEnv.PUBLIC_SITE_URL,
  ...(identityEnv.GOOGLE_CLIENT_ID && identityEnv.GOOGLE_CLIENT_SECRET
    ? {
        google: {
          clientId: identityEnv.GOOGLE_CLIENT_ID,
          clientSecret: identityEnv.GOOGLE_CLIENT_SECRET,
        },
      }
    : {}),
  logError: () =>
    app.log.error({ code: 'IDENTITY_ERROR' }, 'Identity operation failed'),
});
const catalog = createCatalogService(database.db, storage);
const purchase = createPurchaseRuntime({
  database: database.db,
  catalog,
  mockDelayMs: purchaseEnv.MOCK_PAYMENT_DELAY_SECONDS * 1000,
  settings: {
    enabled: purchaseEnv.CHECKOUT_ENABLED,
    localDemo: true,
    shipping: pincodeShipping(purchaseEnv.SHIPPING_PINCODE_RATES),
    tax: demoTaxPolicy,
    reservationMs: purchaseEnv.RESERVATION_MINUTES * 60_000,
    allowScenarios: ['local', 'test'].includes(env.APP_ENV),
    defaultScenario: 'success',
    webhookSecret: createHmac('sha256', identityEnv.AUTH_SECRET)
      .update('saithoon:mock-webhook:v1')
      .digest('hex'),
  },
});
const app = buildApp({
  database,
  logLevel: env.LOG_LEVEL,
  commerce: {
    identity,
    catalog,
    storage,
    publicUrl: identityEnv.PUBLIC_SITE_URL,
  },
  purchase,
  operations: {
    ...purchase,
    enabled: purchaseEnv.FULFILLMENT_ENABLED,
    fulfillment: createFulfillmentService({
      ...purchase,
      database: database.db,
      enabled: purchaseEnv.FULFILLMENT_ENABLED,
    }),
  },
});
installShutdown(app);

try {
  await app.listen({ host: env.API_HOST, port: env.API_PORT });
} catch {
  app.log.error('API listen failed; check API_HOST and API_PORT');
  await app.close();
  process.exitCode = 1;
}
