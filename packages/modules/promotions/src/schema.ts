import { pgTable, uuid, text, integer, timestamp } from 'drizzle-orm/pg-core';
export const coupons = pgTable('promotions_coupons', {
  id: uuid('id').primaryKey(),
  code: text('code').notNull().unique(),
  kind: text('kind').$type<'fixed' | 'percentage'>().notNull(),
  value: integer('value').notNull(),
  capPaise: integer('cap_paise'),
  minSubtotalPaise: integer('min_subtotal_paise').notNull(),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
  maxUses: integer('max_uses').notNull(),
  perOwnerLimit: integer('per_owner_limit').notNull(),
  used: integer('used').notNull().default(0),
});
export const claims = pgTable('promotions_claims', {
  orderId: uuid('order_id').primaryKey(),
  couponId: uuid('coupon_id')
    .notNull()
    .references(() => coupons.id),
  ownerKey: text('owner_key').notNull(),
  status: text('status').$type<'held' | 'consumed' | 'released'>().notNull(),
});
