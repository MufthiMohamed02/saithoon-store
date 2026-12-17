import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { Database, Transaction } from '@saithoon/database';
import { ApplicationError } from '@saithoon/shared-kernel';
import { carts, cartItems } from './schema.js';
export type CartPrincipal = { key: string; userId: string | null };
export type CartSnapshot = {
  id: string;
  version: number;
  lines: { variantId: string; quantity: number }[];
};
export const guestToken = () => randomBytes(32).toString('base64url');
export const guestPrincipal = (token: string): CartPrincipal => ({
  key: `guest:${createHash('sha256').update(token).digest('hex')}`,
  userId: null,
});
export const userPrincipal = (userId: string): CartPrincipal => ({
  key: `user:${userId}`,
  userId,
});
export function createCartService(
  database: Database,
  clock: () => Date = () => new Date(),
) {
  const expiry = () => new Date(clock().getTime() + 30 * 24 * 60 * 60 * 1000);
  async function ownerLocks(tx: Transaction, keys: string[]) {
    for (const key of [...new Set(keys)].sort())
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`cart:${key}`},0))`,
      );
  }
  async function read(
    tx: Database | Transaction,
    principal: CartPrincipal,
    lock = false,
  ): Promise<CartSnapshot | null> {
    const query = tx
      .select()
      .from(carts)
      .where(eq(carts.ownerKey, principal.key));
    const [cart] = lock ? await query.for('update') : await query;
    if (!cart || cart.mergedInto) return null;
    if (cart.expiresAt <= clock())
      return principal.userId
        ? { id: cart.id, version: cart.version + 1, lines: [] }
        : null;
    const lines = await tx
      .select({ variantId: cartItems.variantId, quantity: cartItems.quantity })
      .from(cartItems)
      .where(eq(cartItems.cartId, cart.id));
    return {
      id: cart.id,
      version: cart.version,
      lines: lines.sort((a, b) => a.variantId.localeCompare(b.variantId)),
    };
  }
  async function ensure(tx: Transaction, principal: CartPrincipal) {
    await tx
      .insert(carts)
      .values({
        id: randomUUID(),
        ownerKey: principal.key,
        expiresAt: expiry(),
      })
      .onConflictDoNothing();
    const [row] = await tx
      .select()
      .from(carts)
      .where(eq(carts.ownerKey, principal.key))
      .for('update');
    if (!row || row.mergedInto)
      throw new ApplicationError(
        'CONFLICT',
        'This guest cart has already been merged.',
      );
    if (row.expiresAt <= clock()) {
      await tx.delete(cartItems).where(eq(cartItems.cartId, row.id));
      await tx
        .update(carts)
        .set({ expiresAt: expiry(), version: row.version + 1 })
        .where(eq(carts.id, row.id));
    }
    return (await read(tx, principal, true))!;
  }
  return {
    read: (principal: CartPrincipal) =>
      database.transaction((tx) => read(tx, principal), {
        isolationLevel: 'repeatable read',
        accessMode: 'read only',
      }),
    lock: async (tx: Transaction, principal: CartPrincipal) => {
      await ownerLocks(tx, [principal.key]);
      return read(tx, principal, true);
    },
    async setItem(
      principal: CartPrincipal,
      variantId: string,
      quantity: number,
      expectedVersion: number,
    ) {
      if (!Number.isInteger(quantity) || quantity < 0 || quantity > 99)
        throw new ApplicationError(
          'VALIDATION',
          'Choose a quantity between 0 and 99.',
        );
      return database.transaction(async (tx) => {
        await ownerLocks(tx, [principal.key]);
        const cart = await ensure(tx, principal);
        if (cart.version !== expectedVersion)
          throw new ApplicationError(
            'CONFLICT',
            'Your cart changed. Refresh it before editing.',
          );
        const previous = cart.lines.find(
          (line) => line.variantId === variantId,
        );
        if (!previous && quantity > 0 && cart.lines.length >= 30)
          throw new ApplicationError(
            'VALIDATION',
            'A cart can contain at most 30 different variants.',
          );
        if (previous?.quantity === quantity || (!previous && quantity === 0))
          return cart;
        if (quantity === 0)
          await tx
            .delete(cartItems)
            .where(
              and(
                eq(cartItems.cartId, cart.id),
                eq(cartItems.variantId, variantId),
              ),
            );
        else
          await tx
            .insert(cartItems)
            .values({ cartId: cart.id, variantId, quantity })
            .onConflictDoUpdate({
              target: [cartItems.cartId, cartItems.variantId],
              set: { quantity },
            });
        await tx
          .update(carts)
          .set({ version: cart.version + 1, expiresAt: expiry() })
          .where(eq(carts.id, cart.id));
        return (await read(tx, principal))!;
      });
    },
    /** Caller can claim guest orders through OrderService in this same transaction. */
    async merge(
      tx: Transaction,
      guest: CartPrincipal,
      customer: CartPrincipal,
    ): Promise<boolean> {
      if (guest.userId || !customer.userId)
        throw new ApplicationError(
          'FORBIDDEN',
          'A verified customer is required to merge a guest cart.',
        );
      await ownerLocks(tx, [guest.key, customer.key]);
      const [source] = await tx
        .select()
        .from(carts)
        .where(eq(carts.ownerKey, guest.key))
        .for('update');
      if (!source || source.expiresAt <= clock()) return false;
      const target = await ensure(tx, customer);
      if (source.mergedInto) {
        if (source.mergedInto !== target.id)
          throw new ApplicationError(
            'FORBIDDEN',
            'This guest cart is no longer available.',
          );
        return false;
      }
      const sourceItems = await tx
        .select()
        .from(cartItems)
        .where(eq(cartItems.cartId, source.id));
      const combined = new Map(
        target.lines.map((line) => [line.variantId, line.quantity]),
      );
      for (const line of sourceItems)
        combined.set(
          line.variantId,
          Math.min(99, (combined.get(line.variantId) ?? 0) + line.quantity),
        );
      if (combined.size > 30)
        throw new ApplicationError(
          'VALIDATION',
          'Reduce either cart to merge within the 30-variant limit.',
        );
      for (const [variantId, quantity] of [...combined].sort(([a], [b]) =>
        a.localeCompare(b),
      ))
        await tx
          .insert(cartItems)
          .values({ cartId: target.id, variantId, quantity })
          .onConflictDoUpdate({
            target: [cartItems.cartId, cartItems.variantId],
            set: { quantity },
          });
      await tx
        .update(carts)
        .set({ version: target.version + 1, expiresAt: expiry() })
        .where(eq(carts.id, target.id));
      await tx.delete(cartItems).where(eq(cartItems.cartId, source.id));
      await tx
        .update(carts)
        .set({ mergedInto: target.id, version: source.version + 1 })
        .where(eq(carts.id, source.id));
      return true;
    },
    async clear(tx: Transaction, cart: CartSnapshot) {
      await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
      await tx
        .update(carts)
        .set({ version: cart.version + 1, expiresAt: expiry() })
        .where(eq(carts.id, cart.id));
    },
  };
}
export type CartService = ReturnType<typeof createCartService>;
