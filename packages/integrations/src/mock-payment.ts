import { eq } from 'drizzle-orm';
import { pgTable, uuid, text, integer, timestamp } from 'drizzle-orm/pg-core';
import type { Database, Transaction } from '@saithoon/database';
import { ApplicationError } from '@saithoon/shared-kernel';
import type {
  PaymentGateway,
  PaymentIntent,
  ProviderPayment,
} from './payment.js';
const mockPayments = pgTable('integrations_mock_payments', {
  attemptId: uuid('attempt_id').primaryKey(),
  providerId: text('provider_id').notNull().unique(),
  amountPaise: integer('amount_paise').notNull(),
  currency: text('currency').$type<'INR'>().notNull(),
  scenario: text('scenario').$type<PaymentIntent['scenario']>().notNull(),
  status: text('status').$type<ProviderPayment['status']>().notNull(),
  settleAt: timestamp('settle_at', { withTimezone: true }).notNull(),
});
/** A local provider simulator with its own durable ledger, never called within the checkout transaction. */
export class PostgresMockPaymentGateway implements PaymentGateway {
  constructor(
    private database: Database,
    private clock: () => Date = () => new Date(),
    private delayMs = 30_000,
  ) {}
  private async run(
    intent: PaymentIntent,
    operation: 'create' | 'inspect' | 'cancel',
  ): Promise<ProviderPayment | null> {
    return this.database.transaction(async (tx) => {
      if (operation !== 'inspect')
        await tx
          .insert(mockPayments)
          .values({
            ...intent,
            providerId: `mock_${intent.attemptId}`,
            status: operation === 'cancel' ? 'cancelled' : 'pending',
            settleAt: new Date(
              this.clock().getTime() +
                (intent.scenario === 'delay' ? this.delayMs : 0),
            ),
          })
          .onConflictDoNothing();
      const [row] = await tx
        .select()
        .from(mockPayments)
        .where(eq(mockPayments.attemptId, intent.attemptId))
        .for('update');
      if (!row) return null;
      if (
        row.amountPaise !== intent.amountPaise ||
        row.currency !== intent.currency ||
        row.scenario !== intent.scenario
      )
        throw new ApplicationError(
          'CONFLICT',
          'Provider idempotency key has different contents.',
        );
      let status = row.status;
      if (status === 'pending' && row.settleAt <= this.clock())
        status = row.scenario === 'failure' ? 'failed' : 'succeeded';
      if (operation === 'cancel' && status === 'pending') status = 'cancelled';
      if (status !== row.status)
        await this.update(tx, intent.attemptId, status);
      return {
        attemptId: row.attemptId,
        providerId: row.providerId,
        amountPaise: row.amountPaise,
        currency: row.currency,
        status,
      };
    });
  }
  private async update(
    tx: Transaction,
    id: string,
    status: ProviderPayment['status'],
  ) {
    await tx
      .update(mockPayments)
      .set({ status })
      .where(eq(mockPayments.attemptId, id));
  }
  async create(intent: PaymentIntent) {
    return (await this.run(intent, 'create'))!;
  }
  async inspect(intent: PaymentIntent) {
    return this.run(intent, 'inspect');
  }
  async cancel(intent: PaymentIntent) {
    return (await this.run(intent, 'cancel'))!;
  }
}
