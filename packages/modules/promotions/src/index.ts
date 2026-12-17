import { randomUUID } from 'node:crypto';
import { and, eq, ne, count, sql } from 'drizzle-orm';
import type { Database, Transaction } from '@saithoon/database';
import { couponInputSchema } from '@saithoon/contracts';
import type { CouponInput } from '@saithoon/contracts';
import { ApplicationError, roundRatio } from '@saithoon/shared-kernel';
import { coupons, claims } from './schema.js';
export type CouponQuote = {
  id: string;
  code: string;
  discountPaise: number;
} | null;
export function createPromotionsService(
  database: Database,
  clock: () => Date = () => new Date(),
) {
  return {
    async create(input: CouponInput) {
      const parsed = couponInputSchema.parse(input);
      const [saved] = await database
        .insert(coupons)
        .values({
          ...parsed,
          id: randomUUID(),
          startsAt: new Date(parsed.startsAt),
          endsAt: new Date(parsed.endsAt),
        })
        .onConflictDoNothing({ target: coupons.code })
        .returning();
      if (saved) return saved.id;
      const [existing] = await database
        .select()
        .from(coupons)
        .where(eq(coupons.code, parsed.code));
      if (
        !existing ||
        existing.kind !== parsed.kind ||
        existing.value !== parsed.value ||
        existing.capPaise !== parsed.capPaise ||
        existing.minSubtotalPaise !== parsed.minSubtotalPaise ||
        existing.maxUses !== parsed.maxUses ||
        existing.perOwnerLimit !== parsed.perOwnerLimit ||
        existing.startsAt.toISOString() !== parsed.startsAt ||
        existing.endsAt.toISOString() !== parsed.endsAt
      )
        throw new ApplicationError(
          'CONFLICT',
          'This coupon code already has different rules.',
        );
      return existing.id;
    },
    async quote(
      tx: Database | Transaction,
      code: string | null,
      ownerKey: string,
      subtotalPaise: number,
      lock = false,
    ): Promise<CouponQuote> {
      if (!code) return null;
      const query = tx
        .select()
        .from(coupons)
        .where(eq(coupons.code, code.toUpperCase()));
      const [coupon] = lock ? await query.for('update') : await query;
      const now = clock();
      if (
        !coupon ||
        coupon.startsAt > now ||
        coupon.endsAt <= now ||
        subtotalPaise < coupon.minSubtotalPaise ||
        coupon.used >= coupon.maxUses
      )
        throw new ApplicationError(
          'VALIDATION',
          'This coupon is not eligible for this order.',
        );
      const [usage] = await tx
        .select({ count: count() })
        .from(claims)
        .where(
          and(
            eq(claims.couponId, coupon.id),
            eq(claims.ownerKey, ownerKey),
            ne(claims.status, 'released'),
          ),
        );
      if ((usage?.count ?? 0) >= coupon.perOwnerLimit)
        throw new ApplicationError(
          'VALIDATION',
          'This coupon has reached its limit for this account or guest cart.',
        );
      return {
        id: coupon.id,
        code: coupon.code,
        discountPaise: Math.min(
          subtotalPaise,
          coupon.capPaise ?? subtotalPaise,
          coupon.kind === 'fixed'
            ? coupon.value
            : roundRatio(subtotalPaise, coupon.value, 10000),
        ),
      };
    },
    async claim(
      tx: Transaction,
      quote: CouponQuote,
      ownerKey: string,
      orderId: string,
    ) {
      if (!quote) return;
      // Checkout holds the coupon lock from quote(lock=true), after inventory locks.
      const [inserted] = await tx
        .insert(claims)
        .values({ orderId, couponId: quote.id, ownerKey, status: 'held' })
        .onConflictDoNothing()
        .returning();
      if (!inserted) return;
      const [updated] = await tx
        .update(coupons)
        .set({ used: sql`${coupons.used}+1` })
        .where(
          and(
            eq(coupons.id, quote.id),
            sql`${coupons.used}<${coupons.maxUses}`,
          ),
        )
        .returning();
      if (!updated)
        throw new ApplicationError(
          'CONFLICT',
          'This coupon was just used. Request a new quote.',
        );
    },
    async settle(
      tx: Transaction,
      orderId: string,
      status: 'consumed' | 'released',
    ) {
      const [claim] = await tx
        .select()
        .from(claims)
        .where(eq(claims.orderId, orderId));
      if (!claim) return;
      await tx
        .select({ id: coupons.id })
        .from(coupons)
        .where(eq(coupons.id, claim.couponId))
        .for('update');
      const [changed] = await tx
        .update(claims)
        .set({ status })
        .where(and(eq(claims.orderId, orderId), eq(claims.status, 'held')))
        .returning();
      if (changed && status === 'released')
        await tx
          .update(coupons)
          .set({ used: sql`${coupons.used}-1` })
          .where(eq(coupons.id, claim.couponId));
    },
    async claimGuest(tx: Transaction, guestKey: string, userKey: string) {
      await tx
        .update(claims)
        .set({ ownerKey: userKey })
        .where(eq(claims.ownerKey, guestKey));
    },
  };
}
export type PromotionsService = ReturnType<typeof createPromotionsService>;
