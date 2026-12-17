import {
  pgTable,
  uuid,
  text,
  integer,
  timestamp,
  jsonb,
  unique,
} from 'drizzle-orm/pg-core';
import type { Order, Address, Totals, OrderItem } from '@saithoon/contracts';
export const orders = pgTable(
  'orders_orders',
  {
    id: uuid('id').primaryKey(),
    ownerKey: text('owner_key').notNull(),
    userId: text('user_id'),
    idempotencyOwnerKey: text('idempotency_owner_key').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    requestHash: text('request_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
    paymentMethod: text('payment_method')
      .$type<Order['paymentMethod']>()
      .notNull(),
    paymentStatus: text('payment_status')
      .$type<Order['paymentStatus']>()
      .notNull(),
    fulfillmentStatus: text('fulfillment_status')
      .$type<Order['fulfillmentStatus']>()
      .notNull(),
    reservationExpiresAt: timestamp('reservation_expires_at', {
      withTimezone: true,
    }),
    address: jsonb('address').$type<Address>().notNull(),
    lines: jsonb('lines').$type<OrderItem[]>().notNull(),
    totals: jsonb('totals').$type<Totals>().notNull(),
    couponCode: text('coupon_code'),
    shippingLabel: text('shipping_label').notNull(),
    taxPolicy: text('tax_policy').notNull(),
    version: integer('version').notNull(),
  },
  (table) => [unique().on(table.idempotencyOwnerKey, table.idempotencyKey)],
);
export const events = pgTable(
  'orders_events',
  {
    id: uuid('id').primaryKey(),
    orderId: uuid('order_id').notNull(),
    version: integer('version').notNull(),
    type: text('type').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    actor: text('actor').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  },
  (table) => [unique().on(table.orderId, table.version)],
);
export const outbox = pgTable('orders_outbox', {
  id: uuid('id').primaryKey(),
  orderId: uuid('order_id').notNull(),
  type: text('type').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  deliveredAt: timestamp('delivered_at', { withTimezone: true }),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  leaseToken: uuid('lease_token'),
  leasedUntil: timestamp('leased_until', { withTimezone: true }),
  lastError: text('last_error'),
});
export const commands = pgTable(
  'orders_commands',
  {
    id: uuid('id').primaryKey(),
    orderId: uuid('order_id').notNull(),
    key: text('key').notNull(),
    requestHash: text('request_hash').notNull(),
    result: jsonb('result').$type<Order>().notNull(),
  },
  (table) => [unique().on(table.orderId, table.key)],
);
