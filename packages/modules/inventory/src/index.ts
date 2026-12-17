import { randomUUID, createHash } from 'node:crypto';
import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm';
import type { Database, Transaction } from '@saithoon/database';
import { ApplicationError } from '@saithoon/shared-kernel';
import { balances, lots, reservations, movements } from './schema.js';
import type { Allocation } from './schema.js';
import { createInventoryOperations } from './operations.js';
export type StockLine = {
  variantId: string;
  quantity: number;
  requiresLot: boolean;
};
export type ReservationPlan = {
  variantId: string;
  quantity: number;
  allocations: Allocation[];
}[];
export type Receipt = {
  variantId: string;
  sku: string;
  quantity: number;
  reference: string;
  lot: { batchCode: string; expiresAt: Date } | null;
  reason?: string;
};
export function createInventoryService(
  database: Database,
  catalog: {
    readPurchaseVariants(
      ids: string[],
      tx: Transaction,
      lock: boolean,
    ): Promise<{ sku: string; productType: 'food' | 'general' }[]>;
  },
  clock: () => Date = () => new Date(),
) {
  async function stockRows(
    tx: Database | Transaction,
    ids: string[],
    lock: boolean,
  ) {
    if (!ids.length) return [];
    const query = tx
      .select()
      .from(balances)
      .where(inArray(balances.variantId, ids))
      .orderBy(asc(balances.lockKey));
    return lock ? query.for('update') : query;
  }
  async function eligible(
    tx: Database | Transaction,
    variantId: string,
    lock: boolean,
  ) {
    const query = tx
      .select()
      .from(lots)
      .where(
        and(
          eq(lots.variantId, variantId),
          eq(lots.sellable, true),
          gt(lots.expiresAt, clock()),
        ),
      )
      .orderBy(asc(lots.expiresAt), asc(lots.id));
    return lock ? query.for('update') : query;
  }
  return {
    ...createInventoryOperations(database, clock, stockRows),
    async receive(input: Receipt, actor = 'system') {
      if (
        !Number.isInteger(input.quantity) ||
        input.quantity < 1 ||
        input.quantity > 1000000 ||
        !input.reference ||
        input.reference.length > 150 ||
        !input.sku ||
        input.sku.length > 100 ||
        (input.lot &&
          (!input.lot.batchCode.trim() ||
            input.lot.batchCode.length > 100 ||
            !Number.isFinite(input.lot.expiresAt.getTime())))
      )
        throw new ApplicationError('VALIDATION', 'Invalid stock receipt.');
      const hash = createHash('sha256')
        .update(JSON.stringify(input))
        .digest('hex');
      return database.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${`receipt:${input.reference}`},0))`,
        );
        const [previous] = await tx
          .select()
          .from(movements)
          .where(eq(movements.reference, input.reference));
        if (previous) {
          if (previous.requestHash !== hash)
            throw new ApplicationError(
              'CONFLICT',
              'Receipt reference already has different contents.',
            );
          return;
        }
        const [variant] = await catalog.readPurchaseVariants(
          [input.variantId],
          tx,
          true,
        );
        if (!variant || variant.sku !== input.sku)
          throw new ApplicationError(
            'VALIDATION',
            'Stock receipt must identify the current catalog variant and SKU.',
          );
        if (variant.productType === 'food' && !input.lot)
          throw new ApplicationError(
            'VALIDATION',
            'Food receipts require batch and expiry tracking.',
          );
        // Lock key is the original receipt SKU + immutable ID, retained even if the catalog SKU changes.
        await tx
          .insert(balances)
          .values({
            variantId: input.variantId,
            lockKey: `${input.sku}:${input.variantId}`,
            tracked: input.lot !== null,
          })
          .onConflictDoNothing();
        const [balance] = await stockRows(tx, [input.variantId], true);
        if (!balance || balance.tracked !== (input.lot !== null))
          throw new ApplicationError(
            'CONFLICT',
            'A variant cannot mix lot-tracked and untracked receipts.',
          );
        let receiptLotId: string | null = null;
        if (input.lot) {
          const [existing] = await tx
            .select()
            .from(lots)
            .where(
              and(
                eq(lots.variantId, input.variantId),
                eq(lots.batchCode, input.lot.batchCode),
              ),
            )
            .for('update');
          if (existing) {
            receiptLotId = existing.id;
            if (existing.expiresAt.getTime() !== input.lot.expiresAt.getTime())
              throw new ApplicationError(
                'CONFLICT',
                'Batch expiry cannot change on a repeated receipt.',
              );
            await tx
              .update(lots)
              .set({ onHand: sql`${lots.onHand}+${input.quantity}` })
              .where(eq(lots.id, existing.id));
          } else {
            receiptLotId = randomUUID();
            await tx.insert(lots).values({
              id: receiptLotId,
              variantId: input.variantId,
              batchCode: input.lot.batchCode,
              expiresAt: input.lot.expiresAt,
              onHand: input.quantity,
            });
          }
        }
        await tx
          .update(balances)
          .set({
            onHand: sql`${balances.onHand}+${input.quantity}`,
            version: sql`${balances.version}+1`,
          })
          .where(eq(balances.variantId, input.variantId));
        await tx.insert(movements).values({
          id: randomUUID(),
          variantId: input.variantId,
          reference: input.reference,
          requestHash: hash,
          kind: 'receipt',
          actor,
          reason: input.reason ?? 'Stock receipt',
          lotId: receiptLotId,
          onHandDelta: input.quantity,
          reservedDelta: 0,
          createdAt: clock(),
        });
      });
    },
    async availability(ids: string[], tx: Database | Transaction = database) {
      const rows = await stockRows(tx, ids, false),
        result = new Map<string, number>();
      for (const row of rows) {
        const available = row.tracked
          ? (await eligible(tx, row.variantId, false)).reduce(
              (n, lot) => n + lot.onHand - lot.reserved,
              0,
            )
          : row.onHand - row.reserved;
        result.set(
          row.variantId,
          Math.min(row.onHand - row.reserved, available),
        );
      }
      return result;
    },
    async prepare(
      tx: Transaction,
      lines: StockLine[],
    ): Promise<ReservationPlan> {
      if (
        !lines.length ||
        new Set(lines.map((line) => line.variantId)).size !== lines.length ||
        lines.some(
          (line) =>
            !Number.isInteger(line.quantity) ||
            line.quantity < 1 ||
            line.quantity > 99,
        )
      )
        throw new ApplicationError('VALIDATION', 'Invalid stock request.');
      const rows = await stockRows(
          tx,
          lines.map((line) => line.variantId),
          true,
        ),
        plan: ReservationPlan = [];
      if (rows.length !== lines.length)
        throw new ApplicationError(
          'CONFLICT',
          'An item has no available stock. Refresh your cart.',
        );
      for (const row of rows) {
        const quantity = lines.find(
          (line) => line.variantId === row.variantId,
        )!.quantity;
        if (
          lines.find((line) => line.variantId === row.variantId)!.requiresLot &&
          !row.tracked
        )
          throw new ApplicationError(
            'CONFLICT',
            'Food stock requires batch and expiry tracking before checkout.',
          );
        if (row.onHand - row.reserved < quantity)
          throw new ApplicationError(
            'CONFLICT',
            'An item is out of stock. Refresh your cart.',
          );
        const allocations: Allocation[] = [];
        let remaining = quantity;
        if (row.tracked) {
          for (const lot of await eligible(tx, row.variantId, true)) {
            const take = Math.min(remaining, lot.onHand - lot.reserved);
            if (take > 0) allocations.push({ lotId: lot.id, quantity: take });
            remaining -= take;
            if (!remaining) break;
          }
        } else {
          allocations.push({ lotId: null, quantity });
          remaining = 0;
        }
        if (remaining)
          throw new ApplicationError(
            'CONFLICT',
            'Not enough eligible unexpired stock.',
          );
        plan.push({ variantId: row.variantId, quantity, allocations });
      }
      return plan;
    },
    async reserve(tx: Transaction, orderId: string, plan: ReservationPlan) {
      // prepare() holds every balance/lot lock in this same transaction.
      for (const line of plan) {
        await tx
          .insert(reservations)
          .values({ ...line, orderId, status: 'held' });
        const [changed] = await tx
          .update(balances)
          .set({
            reserved: sql`${balances.reserved}+${line.quantity}`,
            version: sql`${balances.version}+1`,
          })
          .where(
            and(
              eq(balances.variantId, line.variantId),
              sql`${balances.onHand}-${balances.reserved}>=${line.quantity}`,
            ),
          )
          .returning();
        if (!changed)
          throw new ApplicationError(
            'CONFLICT',
            'Stock changed. Request a new quote.',
          );
        for (const allocation of line.allocations)
          if (allocation.lotId)
            await tx
              .update(lots)
              .set({ reserved: sql`${lots.reserved}+${allocation.quantity}` })
              .where(eq(lots.id, allocation.lotId));
        await tx.insert(movements).values({
          id: randomUUID(),
          variantId: line.variantId,
          reference: `reserve:${orderId}:${line.variantId}`,
          requestHash: orderId,
          kind: 'reserve',
          onHandDelta: 0,
          reservedDelta: line.quantity,
          createdAt: clock(),
        });
      }
    },
    async release(tx: Transaction, orderId: string) {
      const held = await tx
        .select()
        .from(reservations)
        .where(
          and(
            eq(reservations.orderId, orderId),
            eq(reservations.status, 'held'),
          ),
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
        const [changed] = await tx
          .update(reservations)
          .set({ status: 'released' })
          .where(
            and(
              eq(reservations.orderId, orderId),
              eq(reservations.variantId, row.variantId),
              eq(reservations.status, 'held'),
            ),
          )
          .returning();
        if (!changed) continue;
        const ids = reservation.allocations.flatMap((item) =>
          item.lotId ? [item.lotId] : [],
        );
        if (ids.length)
          await tx
            .select({ id: lots.id })
            .from(lots)
            .where(inArray(lots.id, ids))
            .orderBy(asc(lots.expiresAt), asc(lots.id))
            .for('update');
        for (const allocation of reservation.allocations)
          if (allocation.lotId)
            await tx
              .update(lots)
              .set({ reserved: sql`${lots.reserved}-${allocation.quantity}` })
              .where(eq(lots.id, allocation.lotId));
        await tx
          .update(balances)
          .set({
            reserved: sql`${balances.reserved}-${reservation.quantity}`,
            version: sql`${balances.version}+1`,
          })
          .where(eq(balances.variantId, row.variantId));
        await tx.insert(movements).values({
          id: randomUUID(),
          variantId: row.variantId,
          reference: `release:${orderId}:${row.variantId}`,
          requestHash: orderId,
          kind: 'release',
          onHandDelta: 0,
          reservedDelta: -reservation.quantity,
          createdAt: clock(),
        });
      }
    },
  };
}
export type InventoryService = ReturnType<typeof createInventoryService>;
