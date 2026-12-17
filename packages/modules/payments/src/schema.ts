import { pgTable, uuid, text, integer, timestamp } from 'drizzle-orm/pg-core';
import type { MockScenario } from '@saithoon/contracts';
import type { ProviderPayment } from '@saithoon/integrations';
export const attempts = pgTable('payments_attempts', {
  id: uuid('id').primaryKey(),
  orderId: uuid('order_id').notNull().unique(),
  providerId: text('provider_id').unique(),
  amountPaise: integer('amount_paise').notNull(),
  currency: text('currency').$type<'INR'>().notNull(),
  scenario: text('scenario').$type<MockScenario>().notNull(),
  status: text('status').$type<ProviderPayment['status']>().notNull(),
  nextCheckAt: timestamp('next_check_at', { withTimezone: true }).notNull(),
  failures: integer('failures').notNull().default(0),
});
export const inbox = pgTable('payments_inbox', {
  eventId: text('event_id').primaryKey(),
  attemptId: uuid('attempt_id').notNull(),
  payloadHash: text('payload_hash').notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
});
