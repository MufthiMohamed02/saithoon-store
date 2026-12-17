import { createHmac } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import {
  loadWorkspaceEnv,
  getApiEnvironment,
  getIdentityEnvironment,
  getPurchaseEnvironment,
  getLocalPaths,
} from '@saithoon/config';
import { createDatabase } from '@saithoon/database';
import { createCatalogService } from '@saithoon/catalog';
import { createPurchaseRuntime } from '@saithoon/checkout';
import { createNotificationsService } from '@saithoon/notifications';
import {
  DiskObjectStorage,
  pincodeShipping,
  demoTaxPolicy,
  LocalMailer,
} from '@saithoon/integrations';
loadWorkspaceEnv();
const env = getApiEnvironment(),
  identity = getIdentityEnvironment(),
  purchase = getPurchaseEnvironment();
const database = createDatabase({
  connectionString: env.DATABASE_URL,
  max: 2,
  onPoolError: () => log('warn', 'DATABASE_POOL_ERROR'),
});
const runtime = createPurchaseRuntime({
  database: database.db,
  catalog: createCatalogService(
    database.db,
    new DiskObjectStorage(getLocalPaths().uploads),
  ),
  mockDelayMs: purchase.MOCK_PAYMENT_DELAY_SECONDS * 1000,
  settings: {
    enabled: purchase.CHECKOUT_ENABLED,
    localDemo: true,
    shipping: pincodeShipping(purchase.SHIPPING_PINCODE_RATES),
    tax: demoTaxPolicy,
    reservationMs: purchase.RESERVATION_MINUTES * 60_000,
    allowScenarios: ['local', 'test'].includes(env.APP_ENV),
    defaultScenario: 'success',
    webhookSecret: createHmac('sha256', identity.AUTH_SECRET)
      .update('saithoon:mock-webhook:v1')
      .digest('hex'),
  },
});
const notifications = createNotificationsService(
  runtime.orders,
  new LocalMailer(getLocalPaths().mail, () =>
    log('info', 'LOCAL_MAIL_CAPTURED'),
  ),
  identity.PUBLIC_SITE_URL,
);
function log(level: string, code: string, extra: Record<string, unknown> = {}) {
  process.stdout.write(
    `${JSON.stringify({ level, service: 'worker', code, time: new Date().toISOString(), ...extra })}\n`,
  );
}
const controller = new AbortController();
let recovering = false;
const stop = () => controller.abort();
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
try {
  await database.check();
  log('info', 'WORKER_READY');
  while (!controller.signal.aborted) {
    try {
      const result = await runtime.checkout.processDue();
      if (recovering) log('info', 'WORKER_RECOVERED');
      recovering = false;
      if (result.checked)
        log(result.failures ? 'warn' : 'info', 'PAYMENTS_RECONCILED', result);
      if (purchase.FULFILLMENT_ENABLED) {
        const delivery = await notifications.processDue();
        if (delivery.checked)
          log(
            delivery.failures ? 'warn' : 'info',
            'NOTIFICATIONS_PROCESSED',
            delivery,
          );
      }
    } catch {
      recovering = true;
      log('error', 'WORKER_PASS_FAILED');
    }
    try {
      await delay(purchase.WORKER_INTERVAL_SECONDS * 1000, undefined, {
        signal: controller.signal,
      });
    } catch {
      if (!controller.signal.aborted) throw new Error('Worker delay failed');
    }
  }
} catch {
  log('error', 'WORKER_START_FAILED');
  process.exitCode = 1;
} finally {
  await database.close();
  log('info', 'WORKER_STOPPED');
}
