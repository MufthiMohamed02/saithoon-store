import { z } from 'zod';
import { uuidSchema } from './catalog.js';
import { orderSchema } from './purchase.js';

export const orderListQuerySchema = z.strictObject({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  status: orderSchema.shape.fulfillmentStatus.optional(),
});
export const orderListSchema = z.object({
  items: orderSchema.array(),
  page: z.number().int(),
  hasMore: z.boolean(),
});
export const orderEventSchema = z.object({
  id: uuidSchema,
  version: z.number().int(),
  type: z.string(),
  createdAt: z.iso.datetime(),
  actor: z.string(),
});
export const orderAuditSchema = z.object({
  order: orderSchema,
  events: orderEventSchema.array(),
});
export const fulfillmentInputSchema = z.strictObject({
  status: z.enum(['packed', 'shipped', 'delivered', 'cancelled']),
  expectedVersion: z.number().int().positive(),
  confirmCodCollected: z.boolean().default(false),
});
const reason = z.string().trim().min(3).max(300);
export const stockReceiptSchema = z.strictObject({
  variantId: uuidSchema,
  sku: z.string().min(1).max(100),
  quantity: z.number().int().min(1).max(1000000),
  reason,
  lot: z
    .strictObject({
      batchCode: z.string().trim().min(1).max(100),
      expiresAt: z.iso.datetime(),
    })
    .nullable(),
});
export const stockAdjustmentSchema = z.strictObject({
  expectedVersion: z.number().int().nonnegative(),
  lotId: uuidSchema.nullable(),
  quantityDelta: z
    .number()
    .int()
    .min(-1000000)
    .max(1000000)
    .refine((n) => n !== 0),
  reason,
});
export const lotStatusSchema = z.strictObject({
  expectedVersion: z.number().int().nonnegative(),
  sellable: z.boolean(),
  reason,
});
export const inventorySnapshotSchema = z.object({
  variantId: uuidSchema,
  tracked: z.boolean().nullable(),
  onHand: z.number().int(),
  reserved: z.number().int(),
  available: z.number().int(),
  version: z.number().int(),
  lots: z
    .object({
      id: uuidSchema,
      batchCode: z.string(),
      expiresAt: z.iso.datetime(),
      sellable: z.boolean(),
      onHand: z.number().int(),
      reserved: z.number().int(),
    })
    .array(),
  movements: z
    .object({
      id: uuidSchema,
      kind: z.string(),
      onHandDelta: z.number().int(),
      reservedDelta: z.number().int(),
      actor: z.string(),
      reason: z.string(),
      lotId: uuidSchema.nullable(),
      createdAt: z.iso.datetime(),
    })
    .array(),
});
export type FulfillmentInput = z.infer<typeof fulfillmentInputSchema>;
export type InventorySnapshot = z.infer<typeof inventorySnapshotSchema>;
export const inventoryViewSchema = inventorySnapshotSchema.extend({
  sku: z.string(),
  title: z.string(),
  label: z.string(),
  productType: z.enum(['food', 'general']),
});
export type StockAdjustment = z.infer<typeof stockAdjustmentSchema>;
export type OrderList = z.infer<typeof orderListSchema>;
export type OrderAudit = z.infer<typeof orderAuditSchema>;
