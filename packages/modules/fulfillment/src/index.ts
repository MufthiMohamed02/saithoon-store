import { createHash } from 'node:crypto';
import type { Database } from '@saithoon/database';
import {
  fulfillmentInputSchema,
  idempotencyKeySchema,
} from '@saithoon/contracts';
import type { FulfillmentInput } from '@saithoon/contracts';
import type { InventoryService } from '@saithoon/inventory';
import type { PromotionsService } from '@saithoon/promotions';
import { toOrder } from '@saithoon/orders';
import type { OrdersService } from '@saithoon/orders';
import type { CheckoutService } from '@saithoon/checkout';
import { ApplicationError } from '@saithoon/shared-kernel';

export function createFulfillmentService(deps: {
  database: Database;
  inventory: InventoryService;
  promotions: PromotionsService;
  orders: OrdersService;
  checkout: CheckoutService;
  enabled: boolean;
}) {
  return {
    async transition(
      id: string,
      key: string,
      actor: string,
      raw: FulfillmentInput,
    ) {
      if (!deps.enabled)
        throw new ApplicationError(
          'FORBIDDEN',
          'Fulfillment operations are disabled.',
        );
      idempotencyKeySchema.parse(key);
      const input = fulfillmentInputSchema.parse(raw);
      const requestHash = createHash('sha256')
        .update(JSON.stringify({ actor, input }))
        .digest('hex');
      if (input.status === 'cancelled') {
        if (input.confirmCodCollected)
          throw new ApplicationError(
            'VALIDATION',
            'Cancellation cannot collect COD.',
          );
        return deps.checkout.action(id, null, key, 'cancel', {
          actor,
          expectedVersion: input.expectedVersion,
          requestHash,
        });
      }
      return deps.database.transaction(async (tx) => {
        const row = await deps.orders.get(tx, id, true);
        const previous = await deps.orders.command(tx, id, key, requestHash);
        if (previous) return previous;
        // The order lock serializes shipping against cancellation and payment reconciliation.
        // Stock, coupon, status, audit and action response commit or roll back together.
        if (input.status === 'shipped') {
          await deps.inventory.ship(tx, row.id, row.lines, actor);
          await deps.promotions.settle(tx, row.id, 'consumed');
        }
        const changed = await deps.orders.fulfill(tx, row, input, actor);
        const result = toOrder(changed);
        await deps.orders.saveCommand(tx, id, key, requestHash, result);
        return result;
      });
    },
  };
}
export type FulfillmentService = ReturnType<typeof createFulfillmentService>;
