import {
  loadWorkspaceEnv,
  getApiEnvironment,
  getLocalPaths,
} from '@saithoon/config';
import { createDatabase } from '@saithoon/database';
import { createCatalogService } from '@saithoon/catalog';
import { createInventoryService } from '@saithoon/inventory';
import { createPromotionsService } from '@saithoon/promotions';
import { DiskObjectStorage } from '@saithoon/integrations';
import { catalogQuerySchema, couponInputSchema } from '@saithoon/contracts';
loadWorkspaceEnv();
const env = getApiEnvironment();
if (!['local', 'test'].includes(env.APP_ENV))
  throw new Error(
    'Purchase fixtures are permitted only in local/test environments.',
  );
const database = createDatabase({ connectionString: env.DATABASE_URL });
try {
  const catalog = createCatalogService(
      database.db,
      new DiskObjectStorage(getLocalPaths().uploads),
    ),
    inventory = createInventoryService(database.db, catalog),
    promotions = createPromotionsService(database.db);
  let page = 1,
    receipts = 0;
  while (true) {
    const result = await catalog.listProducts(
      catalogQuerySchema.parse({ tag: 'demo', page, pageSize: 50 }),
      true,
    );
    for (const product of result.items)
      for (const variant of product.variants) {
        if (!variant.sku.startsWith('ST-')) continue;
        await inventory.receive({
          variantId: variant.id,
          sku: variant.sku,
          quantity: 20,
          reference: `demo-stock:v1:${variant.id}`,
          lot:
            product.productType === 'food'
              ? {
                  batchCode: 'DEMO-2026-11',
                  expiresAt: new Date('2027-11-22T00:00:00.000Z'),
                }
              : null,
        });
        receipts++;
      }
    if (page * 50 >= result.total) break;
    page++;
  }
  for (const [code, kind, value, capPaise] of [
    ['DEMO10', 'percentage', 1000, 5000],
    ['DEMO30', 'fixed', 3000, null],
  ] as const)
    await promotions.create(
      couponInputSchema.parse({
        code,
        kind,
        value,
        capPaise,
        minSubtotalPaise: 10000,
        startsAt: '2026-01-01T00:00:00.000Z',
        endsAt: '2030-01-01T00:00:00.000Z',
        maxUses: 10000,
        perOwnerLimit: 20,
      }),
    );
  console.info(
    `Purchase fixtures ready: ${receipts} idempotent receipts checked; DEMO10 and DEMO30 coupons. Existing receipts are never replenished. Food lot expiry: 2027-11-22 UTC. Fictional data only.`,
  );
} finally {
  await database.close();
}
