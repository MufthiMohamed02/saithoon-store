import {
  pgTable,
  uuid,
  text,
  integer,
  timestamp,
  primaryKey,
} from 'drizzle-orm/pg-core';
export const carts = pgTable('cart_carts', {
  id: uuid('id').primaryKey(),
  ownerKey: text('owner_key').notNull().unique(),
  version: integer('version').notNull().default(0),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  mergedInto: uuid('merged_into'),
});
export const cartItems = pgTable(
  'cart_items',
  {
    cartId: uuid('cart_id')
      .notNull()
      .references(() => carts.id),
    variantId: uuid('variant_id').notNull(),
    quantity: integer('quantity').notNull(),
  },
  (table) => [primaryKey({ columns: [table.cartId, table.variantId] })],
);
