import { randomUUID } from 'node:crypto';
import { and, asc, eq, lte, sql } from 'drizzle-orm';
import type { Database, Transaction } from '@saithoon/database';
import type { MockScenario } from '@saithoon/contracts';
import type { PaymentIntent, ProviderPayment } from '@saithoon/integrations';
import { ApplicationError } from '@saithoon/shared-kernel';
import { attempts, inbox } from './schema.js';
export type PaymentAttempt = typeof attempts.$inferSelect;
export const paymentIntent = (row: PaymentAttempt): PaymentIntent => ({
  attemptId: row.id,
  amountPaise: row.amountPaise,
  currency: row.currency,
  scenario: row.scenario,
});
export function createPaymentsService(
  database: Database,
  clock: () => Date = () => new Date(),
) {
  return {
    async create(
      tx: Transaction,
      orderId: string,
      amountPaise: number,
      scenario: MockScenario,
    ) {
      const [row] = await tx
        .insert(attempts)
        .values({
          id: randomUUID(),
          orderId,
          amountPaise,
          currency: 'INR',
          scenario,
          status: 'pending',
          nextCheckAt: clock(),
        })
        .returning();
      return row!;
    },
    async forOrder(orderId: string, tx: Database | Transaction = database) {
      const [row] = await tx
        .select()
        .from(attempts)
        .where(eq(attempts.orderId, orderId));
      return row ?? null;
    },
    async get(id: string) {
      const [row] = await database
        .select()
        .from(attempts)
        .where(eq(attempts.id, id));
      if (!row)
        throw new ApplicationError('NOT_FOUND', 'Payment attempt not found.');
      return row;
    },
    async observe(
      tx: Transaction,
      attempt: PaymentAttempt,
      result: ProviderPayment,
    ) {
      if (
        result.attemptId !== attempt.id ||
        result.amountPaise !== attempt.amountPaise ||
        result.currency !== attempt.currency ||
        (attempt.providerId && result.providerId !== attempt.providerId)
      )
        throw new ApplicationError(
          'CONFLICT',
          'Provider payment does not match this order.',
        );
      const [current] = await tx
        .select()
        .from(attempts)
        .where(eq(attempts.id, attempt.id))
        .for('update');
      if (!current) throw new Error('Missing payment attempt');
      if (current.status !== 'pending') {
        if (result.status !== 'pending' && result.status !== current.status)
          throw new ApplicationError(
            'CONFLICT',
            'Provider returned conflicting terminal payment states.',
          );
        return current.status;
      }
      await tx
        .update(attempts)
        .set({
          status: result.status,
          providerId: result.providerId,
          nextCheckAt: new Date(clock().getTime() + 5000),
          failures: 0,
        })
        .where(eq(attempts.id, attempt.id));
      return result.status;
    },
    async acceptEvent(
      tx: Transaction,
      eventId: string,
      attemptId: string,
      payloadHash: string,
    ) {
      const [saved] = await tx
        .insert(inbox)
        .values({ eventId, attemptId, payloadHash, receivedAt: clock() })
        .onConflictDoNothing()
        .returning();
      if (saved) return true;
      const [existing] = await tx
        .select()
        .from(inbox)
        .where(eq(inbox.eventId, eventId));
      if (
        existing?.attemptId !== attemptId ||
        existing.payloadHash !== payloadHash
      )
        throw new ApplicationError(
          'CONFLICT',
          'Provider event ID was reused with different contents.',
        );
      return false;
    },
    async due(limit = 20) {
      return database
        .select()
        .from(attempts)
        .where(
          and(
            eq(attempts.status, 'pending'),
            lte(attempts.nextCheckAt, clock()),
          ),
        )
        .orderBy(asc(attempts.nextCheckAt), asc(attempts.id))
        .limit(limit);
    },
    async retryLater(id: string) {
      await database
        .update(attempts)
        .set({
          failures: sql`${attempts.failures}+1`,
          nextCheckAt: new Date(clock().getTime() + 15_000),
        })
        .where(and(eq(attempts.id, id), eq(attempts.status, 'pending')));
    },
  };
}
export type PaymentsService = ReturnType<typeof createPaymentsService>;
