import { createHash, randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Database, Transaction } from '@saithoon/database';
import { ApplicationError } from '@saithoon/shared-kernel';
import {
  inventorySnapshotSchema,
  stockAdjustmentSchema,
  lotStatusSchema,
  idempotencyKeySchema,
} from '@saithoon/contracts';
import type { StockAdjustment } from '@saithoon/contracts';
import { balances, lots, movements, reservations } from './schema.js';
type Balance = typeof balances.$inferSelect;
type StockRows = (
  tx: Database | Transaction,
  ids: string[],
  lock: boolean,
) => Promise<Balance[]>;

export function createInventoryOperations(
  database: Database,
  clock: () => Date,
  stockRows: StockRows,
) {
  async function snapshot(variantId: string) {
    return database.transaction(
      async (tx) => {
        const [balance] = await stockRows(tx, [variantId], false);
        const batches = await tx
          .select()
          .from(lots)
          .where(eq(lots.variantId, variantId))
          .orderBy(asc(lots.expiresAt), asc(lots.id));
        const history = await tx
          .select()
          .from(movements)
          .where(eq(movements.variantId, variantId))
          .orderBy(desc(movements.createdAt), desc(movements.id))
          .limit(100);
        const available = !balance
          ? 0
          : balance.tracked
            ? batches
                .filter((lot) => lot.sellable && lot.expiresAt > clock())
                .reduce((sum, lot) => sum + lot.onHand - lot.reserved, 0)
            : balance.onHand - balance.reserved;
        return inventorySnapshotSchema.parse({
          variantId,
          tracked: balance?.tracked ?? null,
          onHand: balance?.onHand ?? 0,
          reserved: balance?.reserved ?? 0,
          version: balance?.version ?? 0,
          available,
          lots: batches.map((lot) => ({
            ...lot,
            expiresAt: lot.expiresAt.toISOString(),
          })),
          movements: history.map((row) => ({
            ...row,
            createdAt: row.createdAt.toISOString(),
          })),
        });
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }
  async function change(
    variantId: string,
    key: string,
    actor: string,
    input:
      | StockAdjustment
      | {
          expectedVersion: number;
          lotId: string;
          sellable: boolean;
          reason: string;
        },
  ) {
    idempotencyKeySchema.parse(key);
    const kind = 'sellable' in input ? 'lot_status' : 'adjustment';
    const reference = `admin-stock:${key}`;
    const hash = createHash('sha256')
      .update(JSON.stringify({ variantId, actor, input }))
      .digest('hex');
    await database.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${reference},0))`,
      );
      const [prior] = await tx
        .select()
        .from(movements)
        .where(eq(movements.reference, reference));
      if (prior) {
        if (prior.requestHash !== hash)
          throw new ApplicationError(
            'CONFLICT',
            'This stock action key was already used with different contents.',
          );
        return;
      }
      const [balance] = await stockRows(tx, [variantId], true);
      if (!balance || balance.version !== input.expectedVersion)
        throw new ApplicationError(
          'CONFLICT',
          'Stock changed or has no receipt. Refresh before adjusting.',
        );
      if (balance.tracked !== (input.lotId !== null))
        throw new ApplicationError(
          'VALIDATION',
          'Select a batch for tracked stock only.',
        );
      const [lot] = input.lotId
        ? await tx
            .select()
            .from(lots)
            .where(and(eq(lots.id, input.lotId), eq(lots.variantId, variantId)))
            .for('update')
        : [];
      if (input.lotId && !lot)
        throw new ApplicationError(
          'NOT_FOUND',
          'Batch not found for this variant.',
        );
      const delta = 'quantityDelta' in input ? input.quantityDelta : 0;
      if (
        balance.onHand + delta < balance.reserved ||
        balance.onHand + delta > 2147483647 ||
        (lot &&
          (lot.onHand + delta < lot.reserved ||
            lot.onHand + delta > 2147483647))
      )
        throw new ApplicationError(
          'CONFLICT',
          'An adjustment cannot remove reserved stock or exceed the stock limit.',
        );
      if (lot)
        await tx
          .update(lots)
          .set({
            onHand: lot.onHand + delta,
            ...('sellable' in input ? { sellable: input.sellable } : {}),
          })
          .where(eq(lots.id, lot.id));
      await tx
        .update(balances)
        .set({ onHand: balance.onHand + delta, version: balance.version + 1 })
        .where(eq(balances.variantId, variantId));
      await tx
        .insert(movements)
        .values({
          id: randomUUID(),
          variantId,
          reference,
          requestHash: hash,
          kind,
          onHandDelta: delta,
          reservedDelta: 0,
          actor,
          reason: input.reason,
          lotId: input.lotId,
          createdAt: clock(),
        });
    });
    return snapshot(variantId);
  }
  return {
    snapshot,
    adjust: (
      variantId: string,
      key: string,
      actor: string,
      input: StockAdjustment,
    ) => change(variantId, key, actor, stockAdjustmentSchema.parse(input)),
    setLotStatus: (
      variantId: string,
      lotId: string,
      key: string,
      actor: string,
      input: { expectedVersion: number; sellable: boolean; reason: string },
    ) =>
      change(variantId, key, actor, { ...lotStatusSchema.parse(input), lotId }),
    async ship(
      tx: Transaction,
      orderId: string,
      expectedLines: { variantId: string; quantity: number }[],
      actor: string,
    ) {
      const held = await tx
        .select()
        .from(reservations)
        .where(eq(reservations.orderId, orderId));
      if (
        held.length !== expectedLines.length ||
        held.some(
          (row) =>
            row.status !== 'held' ||
            !expectedLines.some(
              (line) =>
                line.variantId === row.variantId &&
                line.quantity === row.quantity,
            ),
        )
      )
        throw new ApplicationError(
          'CONFLICT',
          'The order does not have all required stock reservations.',
        );
      const rows = await stockRows(
        tx,
        held.map((row) => row.variantId),
        true,
      );
      for (const row of rows) {
        const reservation = held.find(
          (item) => item.variantId === row.variantId,
        )!;
        const lotIds = reservation.allocations.flatMap((item) =>
          item.lotId ? [item.lotId] : [],
        );
        const batches = lotIds.length
          ? await tx
              .select()
              .from(lots)
              .where(inArray(lots.id, lotIds))
              .orderBy(asc(lots.expiresAt), asc(lots.id))
              .for('update')
          : [];
        if (
          batches.some((lot) => !lot.sellable || lot.expiresAt <= clock()) ||
          batches.length !== lotIds.length
        )
          throw new ApplicationError(
            'CONFLICT',
            'A reserved batch has expired or is blocked. Do not ship this order.',
          );
        for (const allocation of reservation.allocations)
          if (allocation.lotId)
            await tx
              .update(lots)
              .set({
                onHand: sql`${lots.onHand}-${allocation.quantity}`,
                reserved: sql`${lots.reserved}-${allocation.quantity}`,
              })
              .where(eq(lots.id, allocation.lotId));
        const [changed] = await tx
          .update(reservations)
          .set({ status: 'shipped' })
          .where(
            and(
              eq(reservations.orderId, orderId),
              eq(reservations.variantId, row.variantId),
              eq(reservations.status, 'held'),
            ),
          )
          .returning();
        if (!changed)
          throw new ApplicationError(
            'CONFLICT',
            'Reservation changed. Refresh the order.',
          );
        await tx
          .update(balances)
          .set({
            onHand: sql`${balances.onHand}-${reservation.quantity}`,
            reserved: sql`${balances.reserved}-${reservation.quantity}`,
            version: sql`${balances.version}+1`,
          })
          .where(eq(balances.variantId, row.variantId));
        await tx
          .insert(movements)
          .values({
            id: randomUUID(),
            variantId: row.variantId,
            reference: `ship:${orderId}:${row.variantId}`,
            requestHash: orderId,
            kind: 'ship',
            actor,
            reason: 'Order shipped',
            onHandDelta: -reservation.quantity,
            reservedDelta: -reservation.quantity,
            createdAt: clock(),
          });
      }
    },
  };
}
