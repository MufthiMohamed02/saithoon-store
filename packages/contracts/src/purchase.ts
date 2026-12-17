import { z } from 'zod';
import { attributesSchema, moneySchema, uuidSchema } from './catalog.js';

export const cartQuantitySchema = z.number().int().min(0).max(99);
export const cartItemWriteSchema = z.strictObject({
  variantId: uuidSchema,
  quantity: cartQuantitySchema,
  expectedVersion: z.number().int().min(0),
});
export const cartLineSchema = z.object({
  variantId: uuidSchema,
  quantity: z.number().int().min(1).max(99),
  title: z.string(),
  label: z.string(),
  sku: z.string(),
  slug: z.string().nullable(),
  unitPricePaise: moneySchema.nullable(),
  availableQuantity: z.number().int().min(0),
  purchasable: z.boolean(),
  imageKey: z.string().nullable(),
});
export const cartSchema = z.object({
  version: z.number().int().min(0),
  lines: cartLineSchema.array().max(30),
  currency: z.literal('INR'),
});
export const addressSchema = z.strictObject({
  name: z.string().trim().min(2).max(100),
  email: z.email().max(254),
  phone: z.string().regex(/^[6-9][0-9]{9}$/),
  line1: z.string().trim().min(3).max(200),
  line2: z.string().trim().max(200).default(''),
  city: z.string().trim().min(2).max(100),
  state: z.string().trim().min(2).max(100),
  pincode: z.string().regex(/^[1-9][0-9]{5}$/),
  country: z.literal('IN').default('IN'),
});
export const couponCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(3)
  .max(40)
  .regex(/^[A-Za-z0-9_-]+$/);
export const quoteRequestSchema = z.strictObject({
  address: addressSchema,
  couponCode: couponCodeSchema.nullable().default(null),
});
export const mockScenarioSchema = z.enum(['success', 'failure', 'delay']);
export const checkoutRequestSchema = quoteRequestSchema.extend({
  cartVersion: z.number().int().nonnegative(),
  quoteHash: z.string().regex(/^[a-f0-9]{64}$/),
  paymentMethod: z.enum(['cod', 'mock']),
  mockScenario: mockScenarioSchema.optional(),
});
export const idempotencyKeySchema = z
  .string()
  .min(8)
  .max(100)
  .regex(/^[A-Za-z0-9_-]+$/);
export const orderItemSchema = z.object({
  variantId: uuidSchema,
  productId: uuidSchema,
  sku: z.string(),
  title: z.string(),
  label: z.string(),
  options: attributesSchema,
  quantity: z.number().int().positive(),
  unitPricePaise: moneySchema,
  subtotalPaise: moneySchema,
  discountPaise: moneySchema,
  taxPaise: moneySchema,
  taxRateBps: z.number().int().min(0).max(10000),
  taxMode: z.enum(['inclusive', 'exclusive']),
  totalPaise: moneySchema,
});
export const totalsSchema = z.object({
  subtotalPaise: moneySchema,
  discountPaise: moneySchema,
  taxPaise: moneySchema,
  shippingPaise: moneySchema,
  totalPaise: moneySchema,
  currency: z.literal('INR'),
});
export const quoteSchema = z.object({
  cartVersion: z.number().int().nonnegative(),
  quoteHash: z.string(),
  lines: orderItemSchema.array().min(1).max(30),
  totals: totalsSchema,
  couponCode: z.string().nullable(),
  shippingLabel: z.string(),
  taxPolicy: z.string(),
});
export const paymentStatusSchema = z.enum([
  'cod_pending',
  'pending',
  'paid',
  'failed',
  'expired',
  'cancelled',
]);
export const orderSchema = z.object({
  id: uuidSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  paymentMethod: z.enum(['cod', 'mock']),
  paymentStatus: paymentStatusSchema,
  fulfillmentStatus: z.enum([
    'pending',
    'packed',
    'shipped',
    'delivered',
    'cancelled',
  ]),
  reservationExpiresAt: z.iso.datetime().nullable(),
  address: addressSchema,
  lines: orderItemSchema.array(),
  totals: totalsSchema,
  couponCode: z.string().nullable(),
  shippingLabel: z.string(),
  taxPolicy: z.string(),
  version: z.number().int().positive(),
});
export const purchaseConfigSchema = z.object({
  enabled: z.boolean(),
  localDemo: z.boolean(),
  paymentMethods: z.array(z.enum(['cod', 'mock'])),
  mockScenarios: mockScenarioSchema.array(),
  shippingLabel: z.string(),
  taxPolicy: z.string(),
});
export const mockWebhookSchema = z.strictObject({
  eventId: z.string().min(8).max(100),
  attemptId: uuidSchema,
  providerId: z.string().min(1).max(100),
  amountPaise: moneySchema,
  currency: z.literal('INR'),
  status: z.enum(['pending', 'succeeded', 'failed', 'cancelled']),
  timestamp: z.number().int().positive(),
});
export const couponInputSchema = z
  .strictObject({
    code: couponCodeSchema,
    kind: z.enum(['fixed', 'percentage']),
    value: z.number().int().positive().max(2147483647),
    capPaise: moneySchema.nullable().default(null),
    minSubtotalPaise: moneySchema.default(0),
    startsAt: z.iso.datetime(),
    endsAt: z.iso.datetime(),
    maxUses: z.number().int().positive().max(1000000),
    perOwnerLimit: z.number().int().positive().max(1000).default(1),
  })
  .refine(
    (value) => value.kind !== 'percentage' || value.value <= 10000,
    'Percentage uses basis points, at most 10000',
  )
  .refine(
    (value) => value.startsAt < value.endsAt,
    'Coupon end must follow start',
  );
export type Cart = z.infer<typeof cartSchema>;
export type Address = z.infer<typeof addressSchema>;
export type QuoteRequest = z.infer<typeof quoteRequestSchema>;
export type CheckoutRequest = z.infer<typeof checkoutRequestSchema>;
export type Quote = z.infer<typeof quoteSchema>;
export type Order = z.infer<typeof orderSchema>;
export type OrderItem = z.infer<typeof orderItemSchema>;
export type Totals = z.infer<typeof totalsSchema>;
export type CouponInput = z.infer<typeof couponInputSchema>;
export type MockScenario = z.infer<typeof mockScenarioSchema>;
