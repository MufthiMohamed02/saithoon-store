import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  primaryKey,
  unique,
} from 'drizzle-orm/pg-core';
export const balances = pgTable('inventory_balances', {
  variantId: uuid('variant_id').primaryKey(),
  lockKey: text('lock_key').notNull().unique(),
  tracked: boolean('tracked').notNull(),
  onHand: integer('on_hand').notNull().default(0),
  reserved: integer('reserved').notNull().default(0),
  version: integer('version').notNull().default(0),
});
export const lots = pgTable(
  'inventory_lots',
  {
    id: uuid('id').primaryKey(),
    variantId: uuid('variant_id').notNull(),
    batchCode: text('batch_code').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    sellable: boolean('sellable').notNull().default(true),
    onHand: integer('on_hand').notNull().default(0),
    reserved: integer('reserved').notNull().default(0),
  },
  (table) => [unique().on(table.variantId, table.batchCode)],
);
export type Allocation = { lotId: string | null; quantity: number };
export const reservations = pgTable(
  'inventory_reservations',
  {
    orderId: uuid('order_id').notNull(),
    variantId: uuid('variant_id').notNull(),
    quantity: integer('quantity').notNull(),
    status: text('status').$type<'held' | 'released' | 'shipped'>().notNull(),
    allocations: jsonb('allocations').$type<Allocation[]>().notNull(),
  },
  (table) => [primaryKey({ columns: [table.orderId, table.variantId] })],
);
export const movements = pgTable('inventory_movements', {
  id: uuid('id').primaryKey(),
  variantId: uuid('variant_id').notNull(),
  reference: text('reference').notNull().unique(),
  requestHash: text('request_hash').notNull(),
  kind: text('kind')
    .$type<
      'receipt' | 'reserve' | 'release' | 'ship' | 'adjustment' | 'lot_status'
    >()
    .notNull(),
  actor: text('actor').notNull().default('system'),
  reason: text('reason').notNull().default(''),
  lotId: uuid('lot_id'),
  onHandDelta: integer('on_hand_delta').notNull(),
  reservedDelta: integer('reserved_delta').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
});
