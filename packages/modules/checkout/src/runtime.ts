import type { Database } from '@saithoon/database';
import type { CatalogService } from '@saithoon/catalog';
import { createCartService } from '@saithoon/cart';
import { createInventoryService } from '@saithoon/inventory';
import { createPromotionsService } from '@saithoon/promotions';
import { createOrdersService } from '@saithoon/orders';
import { createPaymentsService } from '@saithoon/payments';
import { PostgresMockPaymentGateway } from '@saithoon/integrations';
import type { PaymentGateway } from '@saithoon/integrations';
import { createCheckoutService } from './index.js';
import type { PurchaseSettings } from './index.js';
export function createPurchaseRuntime(input: {
  database: Database;
  catalog: CatalogService;
  settings: PurchaseSettings;
  gateway?: PaymentGateway;
  clock?: () => Date;
  mockDelayMs?: number;
}) {
  const clock = input.clock ?? (() => new Date()),
    cart = createCartService(input.database, clock),
    inventory = createInventoryService(input.database, input.catalog, clock),
    promotions = createPromotionsService(input.database, clock),
    orders = createOrdersService(input.database, clock),
    payments = createPaymentsService(input.database, clock),
    gateway =
      input.gateway ??
      new PostgresMockPaymentGateway(input.database, clock, input.mockDelayMs);
  const checkout = createCheckoutService({
    ...input,
    clock,
    cart,
    inventory,
    promotions,
    orders,
    payments,
    gateway,
  });
  return { cart, inventory, promotions, orders, payments, gateway, checkout };
}
