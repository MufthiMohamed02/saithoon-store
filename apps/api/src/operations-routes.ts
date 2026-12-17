import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  apiErrorSchema,
  fulfillmentInputSchema,
  orderSchema,
  orderAuditSchema,
  orderListSchema,
  orderListQuerySchema,
  inventoryViewSchema,
  stockReceiptSchema,
  stockAdjustmentSchema,
  lotStatusSchema,
  inventorySnapshotSchema,
  uuidSchema,
  idempotencyKeySchema,
} from '@saithoon/contracts';
import type { FulfillmentService } from '@saithoon/fulfillment';
import type { OrdersService } from '@saithoon/orders';
import type { InventoryService } from '@saithoon/inventory';
import { ApplicationError } from '@saithoon/shared-kernel';
import type { CommerceDependencies } from './catalog-routes.js';
import { requestHeaders } from './catalog-routes.js';
export interface OperationsDependencies {
  fulfillment: FulfillmentService;
  orders: OrdersService;
  inventory: InventoryService;
  enabled: boolean;
}
const json = (schema: z.ZodType) =>
  z.toJSONSchema(schema, { target: 'draft-7', io: 'input' });
const response = (schema: z.ZodType) => ({
  200: json(schema),
  400: json(apiErrorSchema),
  401: json(apiErrorSchema),
  403: json(apiErrorSchema),
  404: json(apiErrorSchema),
  409: json(apiErrorSchema),
});
const ids = z.object({ id: uuidSchema });
export async function registerOperationsRoutes(
  app: FastifyInstance,
  commerce: CommerceDependencies,
  deps: OperationsDependencies,
) {
  const { orders, inventory, fulfillment } = deps;
  const enabled = () => {
    if (!deps.enabled)
      throw new ApplicationError(
        'FORBIDDEN',
        'Operations are disabled during rollout.',
      );
  };
  app.get(
    '/api/v1/admin/orders',
    { schema: { response: response(orderListSchema) } },
    async (request) => {
      const query = orderListQuerySchema.parse(request.query);
      return orders.list(null, query.page, query.status);
    },
  );
  app.get(
    '/api/v1/admin/orders/:id',
    { schema: { params: json(ids), response: response(orderAuditSchema) } },
    async (request) => orders.audit(ids.parse(request.params).id),
  );
  app.patch(
    '/api/v1/admin/orders/:id/status',
    {
      schema: {
        params: json(ids),
        body: json(fulfillmentInputSchema),
        response: response(orderSchema),
      },
    },
    async (request) => {
      enabled();
      const user = await commerce.identity.requireAdmin(
        requestHeaders(request),
      );
      return fulfillment.transition(
        ids.parse(request.params).id,
        idempotencyKeySchema.parse(request.headers['idempotency-key']),
        `admin:${user.id}`,
        fulfillmentInputSchema.parse(request.body),
      );
    },
  );
  app.get(
    '/api/v1/admin/inventory/:id',
    { schema: { params: json(ids), response: response(inventoryViewSchema) } },
    async (request) => {
      const id = ids.parse(request.params).id;
      const [variant] = await commerce.catalog.readPurchaseVariants([id]);
      if (!variant)
        throw new ApplicationError('NOT_FOUND', 'Variant not found.');
      return {
        ...(await inventory.snapshot(id)),
        sku: variant.sku,
        title: variant.title,
        label: variant.label,
        productType: variant.productType,
      };
    },
  );
  app.post(
    '/api/v1/admin/inventory/receipts',
    {
      schema: {
        body: json(stockReceiptSchema),
        response: response(inventorySnapshotSchema),
      },
    },
    async (request) => {
      enabled();
      const user = await commerce.identity.requireAdmin(
        requestHeaders(request),
      );
      const input = stockReceiptSchema.parse(request.body);
      await inventory.receive(
        {
          ...input,
          reference: `admin-receipt:${idempotencyKeySchema.parse(request.headers['idempotency-key'])}`,
          lot: input.lot
            ? { ...input.lot, expiresAt: new Date(input.lot.expiresAt) }
            : null,
        },
        `admin:${user.id}`,
      );
      return inventory.snapshot(input.variantId);
    },
  );
  app.post(
    '/api/v1/admin/inventory/:id/adjustments',
    {
      schema: {
        params: json(ids),
        body: json(stockAdjustmentSchema),
        response: response(inventorySnapshotSchema),
      },
    },
    async (request) => {
      enabled();
      const user = await commerce.identity.requireAdmin(
        requestHeaders(request),
      );
      return inventory.adjust(
        ids.parse(request.params).id,
        idempotencyKeySchema.parse(request.headers['idempotency-key']),
        `admin:${user.id}`,
        stockAdjustmentSchema.parse(request.body),
      );
    },
  );
  app.patch(
    '/api/v1/admin/inventory/:id/lots/:lotId',
    {
      schema: {
        params: json(ids.extend({ lotId: uuidSchema })),
        body: json(lotStatusSchema),
        response: response(inventorySnapshotSchema),
      },
    },
    async (request) => {
      enabled();
      const user = await commerce.identity.requireAdmin(
        requestHeaders(request),
      );
      const { id, lotId } = ids
        .extend({ lotId: uuidSchema })
        .parse(request.params);
      return inventory.setLotStatus(
        id,
        lotId,
        idempotencyKeySchema.parse(request.headers['idempotency-key']),
        `admin:${user.id}`,
        lotStatusSchema.parse(request.body),
      );
    },
  );
  app.get(
    '/api/v1/admin/notifications/failed',
    {
      schema: {
        response: response(
          z
            .object({
              id: uuidSchema,
              orderId: uuidSchema,
              attempts: z.number().int(),
              lastError: z.string().nullable(),
            })
            .array(),
        ),
      },
    },
    async () => orders.notificationFailures(),
  );
  app.post(
    '/api/v1/admin/notifications/:id/retry',
    {
      schema: {
        params: json(ids),
        body: json(z.strictObject({})),
        response: response(z.object({ queued: z.boolean() })),
      },
    },
    async (request) => {
      enabled();
      await orders.retryNotification(ids.parse(request.params).id);
      return { queued: true };
    },
  );
}
