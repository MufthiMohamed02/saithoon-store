import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, isNull, lt, lte, or, sql } from 'drizzle-orm';
import type { Database, Transaction } from '@saithoon/database';
import { orderSchema } from '@saithoon/contracts';
import type {
  Order,
  Quote,
  Address,
  FulfillmentInput,
} from '@saithoon/contracts';
import { ApplicationError } from '@saithoon/shared-kernel';
import { orders, events, outbox, commands } from './schema.js';
export type StoredOrder = typeof orders.$inferSelect;
export function toOrder(row: StoredOrder): Order {
  return orderSchema.parse({
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    reservationExpiresAt: row.reservationExpiresAt?.toISOString() ?? null,
  });
}
export function createOrdersService(
  database: Database,
  clock: () => Date = () => new Date(),
) {
  async function record(
    tx: Transaction,
    row: StoredOrder,
    type: string,
    actor: string,
  ) {
    const id = randomUUID(),
      createdAt = clock(),
      payload = {
        orderId: row.id,
        version: row.version,
        paymentStatus: row.paymentStatus,
        fulfillmentStatus: row.fulfillmentStatus,
      };
    await tx.insert(events).values({
      id,
      orderId: row.id,
      version: row.version,
      type,
      createdAt,
      actor,
      payload,
    });
    await tx
      .insert(outbox)
      .values({
        id,
        orderId: row.id,
        type,
        createdAt,
        payload,
        nextAttemptAt: createdAt,
      });
  }
  async function get(tx: Database | Transaction, id: string, lock = false) {
    const query = tx.select().from(orders).where(eq(orders.id, id));
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw new ApplicationError('NOT_FOUND', 'Order not found.');
    return row;
  }
  function authorize(row: StoredOrder, ownerKey: string) {
    if (row.ownerKey !== ownerKey)
      throw new ApplicationError('NOT_FOUND', 'Order not found.');
  }
  return {
    get,
    authorize,
    async list(
      ownerKey: string | null,
      page: number,
      status?: Order['fulfillmentStatus'],
    ) {
      const rows = await database
        .select()
        .from(orders)
        .where(
          and(
            ownerKey === null ? undefined : eq(orders.ownerKey, ownerKey),
            status ? eq(orders.fulfillmentStatus, status) : undefined,
          ),
        )
        .orderBy(desc(orders.createdAt), desc(orders.id))
        .limit(21)
        .offset((page - 1) * 20);
      return {
        items: rows.slice(0, 20).map(toOrder),
        page,
        hasMore: rows.length > 20,
      };
    },
    async audit(id: string) {
      const row = await get(database, id);
      const history = await database
        .select()
        .from(events)
        .where(eq(events.orderId, id))
        .orderBy(asc(events.version));
      return {
        order: toOrder(row),
        events: history.map((event) => ({
          ...event,
          createdAt: event.createdAt.toISOString(),
        })),
      };
    },
    async fulfill(
      tx: Transaction,
      row: StoredOrder,
      input: FulfillmentInput,
      actor: string,
    ) {
      const next = {
        pending: 'packed',
        packed: 'shipped',
        shipped: 'delivered',
      } as const;
      if (
        input.expectedVersion !== row.version ||
        next[row.fulfillmentStatus as keyof typeof next] !== input.status ||
        !['cod_pending', 'paid'].includes(row.paymentStatus)
      )
        throw new ApplicationError(
          'CONFLICT',
          'Order changed or this fulfillment transition is not allowed. Refresh the order.',
        );
      const collects =
        input.status === 'delivered' && row.paymentMethod === 'cod';
      if (collects !== input.confirmCodCollected)
        throw new ApplicationError(
          'VALIDATION',
          collects
            ? 'Confirm demo COD collection before delivery.'
            : 'COD collection is only recorded on COD delivery.',
        );
      const [changed] = await tx
        .update(orders)
        .set({
          fulfillmentStatus: input.status,
          paymentStatus: collects ? 'paid' : row.paymentStatus,
          version: row.version + 1,
          updatedAt: clock(),
        })
        .where(and(eq(orders.id, row.id), eq(orders.version, row.version)))
        .returning();
      if (!changed)
        throw new ApplicationError(
          'CONFLICT',
          'Order changed. Refresh and retry.',
        );
      await record(tx, changed, `fulfillment.${input.status}`, actor);
      return changed;
    },
    async claimNotification() {
      return database.transaction(async (tx) => {
        const [event] = await tx
          .select()
          .from(outbox)
          .where(
            and(
              isNull(outbox.deliveredAt),
              lt(outbox.attempts, 8),
              lte(outbox.nextAttemptAt, clock()),
              or(isNull(outbox.leasedUntil), lte(outbox.leasedUntil, clock())),
            ),
          )
          .orderBy(asc(outbox.createdAt), asc(outbox.id))
          .limit(1)
          .for('update', { skipLocked: true });
        if (!event) return null;
        const token = randomUUID();
        await tx
          .update(outbox)
          .set({
            leaseToken: token,
            leasedUntil: new Date(clock().getTime() + 60_000),
            attempts: event.attempts + 1,
          })
          .where(eq(outbox.id, event.id));
        const order = await get(tx, event.orderId);
        return { event, token, order: toOrder(order) };
      });
    },
    async finishNotification(
      id: string,
      token: string,
      success: boolean,
      attempt: number,
    ) {
      await database
        .update(outbox)
        .set({
          leaseToken: null,
          leasedUntil: null,
          deliveredAt: success ? clock() : null,
          lastError: success ? null : 'MAIL_DELIVERY_FAILED',
          nextAttemptAt: new Date(
            clock().getTime() +
              Math.min(300_000, 1000 * 2 ** Math.min(attempt, 9)),
          ),
        })
        .where(and(eq(outbox.id, id), eq(outbox.leaseToken, token)));
    },
    async notificationFailures() {
      const result = await database
        .select({
          id: outbox.id,
          orderId: outbox.orderId,
          attempts: outbox.attempts,
          lastError: outbox.lastError,
        })
        .from(outbox)
        .where(and(isNull(outbox.deliveredAt), sql`${outbox.attempts}>=8`))
        .orderBy(asc(outbox.createdAt))
        .limit(100);
      return result;
    },
    async retryNotification(id: string) {
      await database
        .update(outbox)
        .set({
          attempts: 0,
          nextAttemptAt: clock(),
          lastError: null,
          leaseToken: null,
          leasedUntil: null,
        })
        .where(
          and(
            eq(outbox.id, id),
            isNull(outbox.deliveredAt),
            sql`${outbox.attempts}>=8`,
            or(isNull(outbox.leasedUntil), lte(outbox.leasedUntil, clock())),
          ),
        );
    },
    async owned(id: string, ownerKey: string) {
      const row = await get(database, id);
      authorize(row, ownerKey);
      return toOrder(row);
    },
    async findIdempotent(
      tx: Transaction,
      ownerKey: string,
      key: string,
      hash: string,
    ) {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`checkout:${ownerKey}:${key}`},0))`,
      );
      const [row] = await tx
        .select()
        .from(orders)
        .where(
          and(
            eq(orders.idempotencyOwnerKey, ownerKey),
            eq(orders.idempotencyKey, key),
          ),
        );
      if (row && row.requestHash !== hash)
        throw new ApplicationError(
          'CONFLICT',
          'This idempotency key was used for a different checkout.',
        );
      if (row) authorize(row, ownerKey);
      return row ?? null;
    },
    async create(
      tx: Transaction,
      input: {
        id: string;
        ownerKey: string;
        userId: string | null;
        key: string;
        requestHash: string;
        quote: Quote;
        address: Address;
        paymentMethod: Order['paymentMethod'];
        expiresAt: Date | null;
      },
    ) {
      const { quote } = input;
      const [row] = await tx
        .insert(orders)
        .values({
          id: input.id,
          ownerKey: input.ownerKey,
          userId: input.userId,
          idempotencyOwnerKey: input.ownerKey,
          idempotencyKey: input.key,
          requestHash: input.requestHash,
          createdAt: clock(),
          updatedAt: clock(),
          paymentMethod: input.paymentMethod,
          paymentStatus:
            input.paymentMethod === 'cod' ? 'cod_pending' : 'pending',
          fulfillmentStatus: 'pending',
          reservationExpiresAt: input.expiresAt,
          address: input.address,
          lines: quote.lines,
          totals: quote.totals,
          couponCode: quote.couponCode,
          shippingLabel: quote.shippingLabel,
          taxPolicy: quote.taxPolicy,
          version: 1,
        })
        .returning();
      if (!row) throw new Error('Order insert did not return a row');
      await record(tx, row, 'order.placed', input.ownerKey);
      return row;
    },
    async transition(
      tx: Transaction,
      row: StoredOrder,
      status: Order['paymentStatus'],
      actor: string,
    ) {
      if (row.paymentStatus === status) return row;
      const allowed =
        row.paymentStatus === 'pending'
          ? ['paid', 'failed', 'expired', 'cancelled']
          : row.paymentStatus === 'cod_pending'
            ? ['cancelled']
            : [];
      if (!allowed.includes(status))
        throw new ApplicationError(
          'CONFLICT',
          'This order cannot make that payment transition.',
        );
      if (!['pending', 'packed'].includes(row.fulfillmentStatus))
        throw new ApplicationError(
          'CONFLICT',
          'A shipped or delivered order cannot be cancelled.',
        );
      const cancelled = ['failed', 'expired', 'cancelled'].includes(status);
      const [changed] = await tx
        .update(orders)
        .set({
          paymentStatus: status,
          fulfillmentStatus: cancelled ? 'cancelled' : row.fulfillmentStatus,
          reservationExpiresAt: null,
          version: row.version + 1,
          updatedAt: clock(),
        })
        .where(and(eq(orders.id, row.id), eq(orders.version, row.version)))
        .returning();
      if (!changed)
        throw new ApplicationError('CONFLICT', 'Order changed. Retry safely.');
      await record(tx, changed, `payment.${status}`, actor);
      return changed;
    },
    async claimGuest(
      tx: Transaction,
      guestKey: string,
      userKey: string,
      userId: string,
    ) {
      // Owner changes do not alter immutable order/payment snapshots or idempotency scope.
      await tx
        .update(orders)
        .set({ ownerKey: userKey, userId })
        .where(eq(orders.ownerKey, guestKey));
    },
    async command(
      tx: Transaction,
      orderId: string,
      key: string,
      requestHash: string,
    ) {
      const [row] = await tx
        .select()
        .from(commands)
        .where(and(eq(commands.orderId, orderId), eq(commands.key, key)));
      if (row && row.requestHash !== requestHash)
        throw new ApplicationError(
          'CONFLICT',
          'This idempotency key was used for a different order action.',
        );
      return row?.result ?? null;
    },
    async saveCommand(
      tx: Transaction,
      orderId: string,
      key: string,
      requestHash: string,
      result: Order,
    ) {
      await tx
        .insert(commands)
        .values({ id: randomUUID(), orderId, key, requestHash, result });
    },
  };
}
export type OrdersService = ReturnType<typeof createOrdersService>;
