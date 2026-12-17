import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { sql, migrate } from '@saithoon/database';
import {
  addressSchema,
  productInputSchema,
  couponInputSchema,
} from '@saithoon/contracts';
import type {
  CheckoutRequest,
  QuoteRequest,
  Product,
} from '@saithoon/contracts';
import { guestPrincipal, guestToken, userPrincipal } from '@saithoon/cart';
import type { CartPrincipal } from '@saithoon/cart';
import { createCheckoutService } from '@saithoon/checkout';
import {
  PostgresMockPaymentGateway,
  signMockWebhook,
} from '@saithoon/integrations';
import { paymentIntent } from '@saithoon/payments';
import { createFixture, publicOrigin } from './helpers.js';

let fixture: Awaited<ReturnType<typeof createFixture>>;
let now = new Date('2026-11-21T12:00:00Z');
const clock = () => new Date(now);
const address = addressSchema.parse({
  name: 'Local Tester',
  email: 'purchase@example.test',
  phone: '9000000000',
  line1: '1 Test Road',
  city: 'Pudukkottai',
  state: 'Tamil Nadu',
  pincode: '622001',
});
const request: QuoteRequest = { address, couponCode: null };
const guest = () => guestPrincipal(guestToken());
beforeAll(async () => {
  fixture = await createFixture({ clock, mockDelayMs: 30_000 });
}, 20_000);
afterAll(async () => {
  await fixture?.close();
});
async function product(stock = 10, food = false, variantCount = 1) {
  const item = await fixture.catalog.createProduct(
    productInputSchema.parse({
      title: 'Checkout fixture',
      slug: `checkout-${randomUUID()}`,
      description: 'Fictional checkout integration data.',
      status: 'published',
      productType: food ? 'food' : 'general',
      variants: Array.from({ length: variantCount }, (_, i) => ({
        sku: `CHECK-${randomUUID()}-${i}`,
        label: `Pack ${i + 1}`,
        quantity: 1,
        unit: 'piece',
        pricePaise: 10001 + i,
      })),
    }),
  );
  if (stock)
    for (const variant of item.variants)
      await fixture.purchase.inventory.receive({
        variantId: variant.id,
        sku: variant.sku,
        quantity: stock,
        reference: `fixture:${variant.id}`,
        lot: food
          ? {
              batchCode: 'FRESH',
              expiresAt: new Date(now.getTime() + 86_400_000),
            }
          : null,
      });
  return item;
}
async function fill(
  owner: CartPrincipal,
  item: Product,
  quantity = 1,
  reverse = false,
) {
  let version = (await fixture.purchase.checkout.cart(owner)).version;
  for (const variant of reverse
    ? [...item.variants].reverse()
    : item.variants) {
    await fixture.purchase.checkout.setItem(
      owner,
      variant.id,
      quantity,
      version,
    );
    version++;
  }
}
async function ready(
  owner: CartPrincipal,
  input: QuoteRequest = request,
): Promise<CheckoutRequest> {
  const quote = await fixture.purchase.checkout.quote(owner, input);
  return {
    ...input,
    cartVersion: quote.cartVersion,
    quoteHash: quote.quoteHash,
    paymentMethod: 'cod',
  };
}
async function counts(orderId: string) {
  const result = await fixture.database.db.execute<{
    events: number;
    outbox: number;
  }>(
    sql`select (select count(*)::int from orders_events where order_id=${orderId}) as events,(select count(*)::int from orders_outbox where order_id=${orderId}) as outbox`,
  );
  return result.rows[0]!;
}
async function coupon(overrides: Record<string, unknown> = {}) {
  const input = couponInputSchema.parse({
    code: `DEMO-${randomUUID().slice(0, 8)}`,
    kind: 'percentage',
    value: 1000,
    capPaise: 2000,
    minSubtotalPaise: 0,
    startsAt: new Date(now.getTime() - 60_000).toISOString(),
    endsAt: new Date(now.getTime() + 86_400_000).toISOString(),
    maxUses: 20,
    perOwnerLimit: 1,
    ...overrides,
  });
  await fixture.purchase.promotions.create(input);
  return input;
}

describe('Phase 1C transactional purchase', () => {
  it('adds the expansion explicitly and leaves earlier probes and migration history compatible', async () => {
    expect(await migrate(fixture.database.db)).toEqual([]);
    expect((await fixture.app.inject('/health')).statusCode).toBe(200);
    expect((await fixture.app.inject('/ready')).statusCode).toBe(200);
  });
  it('uses opaque HttpOnly guest cookies, rejects cross-origin edits and untrusted totals', async () => {
    const item = await product(),
      variant = item.variants[0]!;
    const add = await fixture.app.inject({
      method: 'POST',
      url: '/api/v1/cart/items',
      headers: { origin: publicOrigin },
      payload: { variantId: variant.id, quantity: 2, expectedVersion: 0 },
    });
    expect(add.statusCode).toBe(200);
    const cookies = fixture.cookies(add);
    expect(cookies).toMatch(/^saithoon_cart=[A-Za-z0-9_-]{43}$/);
    expect(String(add.headers['set-cookie'])).toContain('HttpOnly');
    expect(String(add.headers['set-cookie'])).toContain('SameSite=Lax');
    expect(
      (
        await fixture.app.inject({
          method: 'POST',
          url: '/api/v1/cart/items',
          headers: { cookie: cookies, origin: 'https://evil.example' },
          payload: { variantId: variant.id, quantity: 3, expectedVersion: 1 },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await fixture.app.inject({
          method: 'POST',
          url: '/api/v1/checkout',
          headers: {
            cookie: cookies,
            origin: publicOrigin,
            'idempotency-key': randomUUID(),
          },
          payload: { ...request, totalPaise: 1 },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await fixture.app.inject({
          method: 'POST',
          url: '/api/v1/cart/items',
          headers: { cookie: cookies, origin: publicOrigin },
          payload: { variantId: variant.id, quantity: 1.5, expectedVersion: 1 },
        })
      ).statusCode,
    ).toBe(400);
    const stored = await fixture.database.db.execute<{ owner_key: string }>(
      sql`select owner_key from cart_carts where owner_key=${guestPrincipal(cookies.split('=')[1]!).key}`,
    );
    expect(stored.rows[0]?.owner_key).not.toContain(cookies.split('=')[1]);
  });
  it('prevents guest fixation and detects concurrent absolute cart edits', async () => {
    const item = await product(),
      variant = item.variants[0]!,
      unissued = guestToken();
    const response = await fixture.app.inject({
      method: 'POST',
      url: '/api/v1/cart/items',
      headers: { origin: publicOrigin, cookie: `saithoon_cart=${unissued}` },
      payload: { variantId: variant.id, quantity: 1, expectedVersion: 0 },
    });
    expect(response.statusCode).toBe(200);
    expect(fixture.cookies(response)).not.toContain(unissued);
    const owner = guest();
    await fill(owner, item);
    const results = await Promise.allSettled([
      fixture.purchase.checkout.setItem(owner, variant.id, 2, 1),
      fixture.purchase.checkout.setItem(owner, variant.id, 3, 1),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === 'rejected'),
    ).toHaveLength(1);
    expect(
      (await fixture.purchase.inventory.availability([variant.id])).get(
        variant.id,
      ),
    ).toBe(10);
  });
  it('merges carts and guest order ownership once, even with concurrent duplicate merges', async () => {
    const item = await product(),
      source = guest(),
      cookie = await fixture.user(`merge-${randomUUID()}@example.test`),
      session = await fixture.identity.getUser(new Headers({ cookie })),
      target = userPrincipal(session!.id);
    await fill(source, item);
    const input = await ready(source),
      order = await fixture.purchase.checkout.place(
        source,
        randomUUID(),
        input,
      );
    await fill(source, item, 2);
    await fill(target, item, 3);
    const results = await Promise.all([
      fixture.purchase.checkout.merge(source, target),
      fixture.purchase.checkout.merge(source, target),
    ]);
    expect(results.sort()).toEqual([false, true]);
    expect(
      (await fixture.purchase.checkout.cart(target)).lines[0]?.quantity,
    ).toBe(5);
    expect((await fixture.purchase.checkout.read(order.id, target)).id).toBe(
      order.id,
    );
    await expect(
      fixture.purchase.checkout.read(order.id, source),
    ).rejects.toThrow('not found');
    expect((await fixture.purchase.checkout.cart(source)).lines).toHaveLength(
      0,
    );
  });
  it('creates one COD order and outbox record under repeated identical checkout', async () => {
    const item = await product(),
      owner = guest();
    await fill(owner, item, 2);
    const input = await ready(owner),
      key = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        fixture.purchase.checkout.place(owner, key, input),
      ),
    );
    expect(new Set(results.map((order) => order.id)).size).toBe(1);
    const order = results[0]!;
    expect(order.totals).toMatchObject({
      subtotalPaise: 20002,
      shippingPaise: 3000,
      totalPaise: 23002,
      currency: 'INR',
    });
    expect(order.paymentStatus).toBe('cod_pending');
    expect(order.fulfillmentStatus).toBe('pending');
    expect(order.reservationExpiresAt).toBeNull();
    expect(await counts(order.id)).toEqual({ events: 1, outbox: 1 });
    expect((await fixture.purchase.checkout.cart(owner)).lines).toHaveLength(0);
    await expect(
      fixture.purchase.checkout.place(owner, key, {
        ...input,
        address: { ...address, line1: 'Different address' },
      }),
    ).rejects.toThrow('different checkout');
  });
  it('checks current catalog prices and visibility, and preserves historical snapshots', async () => {
    const item = await product(),
      owner = guest();
    await fill(owner, item);
    const input = await ready(owner),
      variant = item.variants[0]!;
    await fixture.database.db.execute(
      sql`update catalog_variants set price_paise=20001 where id=${variant.id}`,
    );
    await expect(
      fixture.purchase.checkout.place(owner, randomUUID(), input),
    ).rejects.toThrow('Prices');
    expect(
      (await fixture.purchase.inventory.availability([variant.id])).get(
        variant.id,
      ),
    ).toBe(10);
    const order = await fixture.purchase.checkout.place(
      owner,
      randomUUID(),
      await ready(owner),
    );
    await fixture.database.db.execute(
      sql`update catalog_variants set price_paise=30001 where id=${variant.id}`,
    );
    expect(
      (await fixture.purchase.checkout.read(order.id, owner)).lines[0]
        ?.unitPricePaise,
    ).toBe(20001);
    await expect(
      fixture.database.db.execute(
        sql`update orders_orders set address='{}'::jsonb where id=${order.id}`,
      ),
    ).rejects.toThrow();
    await expect(
      fixture.database.db.execute(
        sql`delete from orders_events where order_id=${order.id}`,
      ),
    ).rejects.toThrow();
    const another = guest();
    await fill(another, item);
    await fixture.catalog.archiveProduct(item.id, item.version);
    await expect(
      fixture.purchase.checkout.quote(another, request),
    ).rejects.toThrow('no longer available');
  });
  it('rolls back order, outbox, stock and coupon writes if the final cart clear fails', async () => {
    const item = await product(),
      owner = guest(),
      discount = await coupon();
    await fill(owner, item);
    const input = await ready(owner, { ...request, couponCode: discount.code }),
      key = randomUUID();
    await fixture.database.db.execute(
      sql`create function fixture_cart_fail() returns trigger language plpgsql as 'BEGIN RAISE EXCEPTION ''fixture failure''; END'; create trigger fixture_fail before delete on cart_items for each row execute function fixture_cart_fail()`,
    );
    try {
      await expect(
        fixture.purchase.checkout.place(owner, key, input),
      ).rejects.toThrow();
    } finally {
      await fixture.database.db.execute(
        sql`drop trigger fixture_fail on cart_items; drop function fixture_cart_fail()`,
      );
    }
    expect(
      (
        await fixture.purchase.inventory.availability(
          item.variants.map((v) => v.id),
        )
      ).get(item.variants[0]!.id),
    ).toBe(10);
    expect((await fixture.purchase.checkout.cart(owner)).lines).toHaveLength(1);
    const used = await fixture.database.db.execute<{ used: number }>(
      sql`select used from promotions_coupons where code=${discount.code}`,
    );
    expect(used.rows[0]?.used).toBe(0);
    const result = await fixture.purchase.checkout.place(owner, key, input);
    expect(result.paymentStatus).toBe('cod_pending');
  });
  it('allocates earliest eligible lots and enforces physical/reserved database invariants', async () => {
    const item = await product(0, true),
      variant = item.variants[0]!;
    for (const [batch, offset, quantity] of [
      ['EXPIRED', -1000, 10],
      ['LATER', 100000, 5],
      ['EARLY', 50000, 2],
    ] as const)
      await fixture.purchase.inventory.receive({
        variantId: variant.id,
        sku: variant.sku,
        quantity,
        reference: `${variant.id}:${batch}`,
        lot: { batchCode: batch, expiresAt: new Date(now.getTime() + offset) },
      });
    const owner = guest();
    await fill(owner, item, 3);
    const order = await fixture.purchase.checkout.place(
      owner,
      randomUUID(),
      await ready(owner),
    );
    const lots = await fixture.database.db.execute<{
      batch_code: string;
      reserved: number;
    }>(
      sql`select batch_code,reserved from inventory_lots where variant_id=${variant.id} order by batch_code`,
    );
    expect(lots.rows).toEqual([
      { batch_code: 'EARLY', reserved: 2 },
      { batch_code: 'EXPIRED', reserved: 0 },
      { batch_code: 'LATER', reserved: 1 },
    ]);
    expect(
      (await fixture.purchase.inventory.availability([variant.id])).get(
        variant.id,
      ),
    ).toBe(4);
    await expect(
      fixture.database.db.execute(
        sql`update inventory_balances set reserved=on_hand+1 where variant_id=${variant.id}`,
      ),
    ).rejects.toThrow();
    await expect(
      fixture.database.db.execute(
        sql`update inventory_lots set on_hand=-1 where variant_id=${variant.id}`,
      ),
    ).rejects.toThrow();
    await fixture.purchase.checkout.action(
      order.id,
      owner,
      randomUUID(),
      'cancel',
    );
    expect(
      (await fixture.purchase.inventory.availability([variant.id])).get(
        variant.id,
      ),
    ).toBe(7);
  });
  it('makes stock receipts idempotent and refuses untracked food at checkout', async () => {
    const item = await product(0),
      variant = item.variants[0]!,
      receipt = {
        variantId: variant.id,
        sku: variant.sku,
        quantity: 5,
        reference: randomUUID(),
        lot: null,
      };
    await Promise.all([
      fixture.purchase.inventory.receive(receipt),
      fixture.purchase.inventory.receive(receipt),
    ]);
    expect(
      (await fixture.purchase.inventory.availability([variant.id])).get(
        variant.id,
      ),
    ).toBe(5);
    await expect(
      fixture.purchase.inventory.receive({ ...receipt, quantity: 6 }),
    ).rejects.toThrow('different contents');
    // A later catalog-type change cannot make existing untracked balances eligible for food.
    await fixture.database.db.execute(
      sql`update catalog_products set product_type='food' where id=${item.id}`,
    );
    await expect(
      fixture.purchase.inventory.receive({
        ...receipt,
        reference: randomUUID(),
      }),
    ).rejects.toThrow('batch and expiry');
    const owner = guest();
    await fill(owner, item);
    await expect(
      fixture.purchase.checkout.place(owner, randomUUID(), await ready(owner)),
    ).rejects.toThrow('batch and expiry');
  });
  it('rejects unsupported delivery, expired coupons and minimum-subtotal failures', async () => {
    const item = await product(),
      owner = guest();
    await fill(owner, item);
    await expect(
      fixture.purchase.checkout.quote(owner, {
        ...request,
        address: { ...address, pincode: '622002' },
      }),
    ).rejects.toThrow('not available');
    for (const overrides of [
      { endsAt: new Date(now.getTime() - 1).toISOString() },
      { minSubtotalPaise: 100000 },
    ]) {
      const discount = await coupon(overrides);
      await expect(
        fixture.purchase.checkout.quote(owner, {
          ...request,
          couponCode: discount.code,
        }),
      ).rejects.toThrow('not eligible');
    }
  });
  it('serializes a global coupon limit and releases it once after cancellation', async () => {
    const item = await product(),
      discount = await coupon({ maxUses: 1 }),
      owners = [guest(), guest()];
    for (const owner of owners) await fill(owner, item);
    const requests = await Promise.all(
        owners.map((owner) =>
          ready(owner, { ...request, couponCode: discount.code }),
        ),
      ),
      results = await Promise.allSettled(
        owners.map((owner, i) =>
          fixture.purchase.checkout.place(owner, randomUUID(), requests[i]!),
        ),
      );
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    const winner = results.findIndex((result) => result.status === 'fulfilled'),
      order = (
        results[winner] as PromiseFulfilledResult<
          Awaited<ReturnType<typeof fixture.purchase.checkout.place>>
        >
      ).value;
    expect(order.totals.discountPaise).toBe(1000);
    const cancelKey = randomUUID();
    await Promise.all([
      fixture.purchase.checkout.action(
        order.id,
        owners[winner]!,
        cancelKey,
        'cancel',
      ),
      fixture.purchase.checkout.action(
        order.id,
        owners[winner]!,
        cancelKey,
        'cancel',
      ),
    ]);
    expect(await counts(order.id)).toEqual({ events: 2, outbox: 2 });
    expect(
      (
        await fixture.database.db.execute<{ used: number }>(
          sql`select used from promotions_coupons where code=${discount.code}`,
        )
      ).rows[0]?.used,
    ).toBe(0);
    const loser = owners[1 - winner]!;
    expect(
      (
        await fixture.purchase.checkout.place(
          loser,
          randomUUID(),
          await ready(loser, { ...request, couponCode: discount.code }),
        )
      ).couponCode,
    ).toBe(discount.code);
  });
  it('enforces per-owner coupon limits and exact flat/capped discounts', async () => {
    const item = await product(),
      owner = guest(),
      discount = await coupon({ kind: 'fixed', value: 5000, capPaise: 1234 });
    await fill(owner, item);
    const order = await fixture.purchase.checkout.place(
      owner,
      randomUUID(),
      await ready(owner, { ...request, couponCode: discount.code }),
    );
    expect(order.totals.discountPaise).toBe(1234);
    await fill(owner, item);
    await expect(
      fixture.purchase.checkout.quote(owner, {
        ...request,
        couponCode: discount.code,
      }),
    ).rejects.toThrow('limit');
  });
  it('never oversells the last unit with 100 concurrent checkout contenders', async () => {
    const item = await product(1),
      owners = Array.from({ length: 100 }, guest),
      requests: CheckoutRequest[] = [];
    // Keep setup outside the race; every contender reviewed the same available last unit.
    for (const owner of owners) {
      await fill(owner, item);
      requests.push(await ready(owner));
    }
    const results = await Promise.allSettled(
      owners.map((owner, i) =>
        fixture.purchase.checkout.place(owner, randomUUID(), requests[i]!),
      ),
    );
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(rejected).toHaveLength(99);
    for (const result of rejected)
      expect(result.reason).toMatchObject({ code: 'CONFLICT' });
    expect(
      (
        await fixture.database.db.execute<{
          on_hand: number;
          reserved: number;
        }>(
          sql`select on_hand,reserved from inventory_balances where variant_id=${item.variants[0]!.id}`,
        )
      ).rows,
    ).toEqual([{ on_hand: 1, reserved: 1 }]);
  }, 60_000);
  it('reserves multiple SKUs in consistent order with reversed cart insertion and 50 contenders', async () => {
    const item = await product(5, false, 2),
      owners = Array.from({ length: 50 }, guest),
      requests: CheckoutRequest[] = [];
    for (const [index, owner] of owners.entries()) {
      await fill(owner, item, 1, index % 2 === 0);
      requests.push(await ready(owner));
    }
    const results = await Promise.allSettled(
      owners.map((owner, i) =>
        fixture.purchase.checkout.place(owner, randomUUID(), requests[i]!),
      ),
    );
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(5);
    for (const result of results)
      if (result.status === 'rejected')
        expect(result.reason).toMatchObject({ code: 'CONFLICT' });
    for (const variant of item.variants)
      expect(
        (await fixture.purchase.inventory.availability([variant.id])).get(
          variant.id,
        ),
      ).toBe(0);
  }, 60_000);
});

describe('persistent mock payments and retry recovery', () => {
  it('marks provider-confirmed success paid and prevents unpaid cancellation logic on paid stock', async () => {
    const item = await product(),
      owner = guest();
    await fill(owner, item);
    const order = await fixture.purchase.checkout.place(owner, randomUUID(), {
      ...(await ready(owner)),
      paymentMethod: 'mock',
      mockScenario: 'success',
    });
    expect(order.paymentStatus).toBe('paid');
    expect(order.fulfillmentStatus).toBe('pending');
    expect(await counts(order.id)).toEqual({ events: 2, outbox: 2 });
    await expect(
      fixture.purchase.checkout.action(order.id, owner, randomUUID(), 'cancel'),
    ).rejects.toThrow('refund');
    expect(
      (
        await fixture.purchase.inventory.availability([item.variants[0]!.id])
      ).get(item.variants[0]!.id),
    ).toBe(9);
  });
  it('releases stock and coupon exactly once on definitive payment failure', async () => {
    const item = await product(),
      owner = guest(),
      discount = await coupon();
    await fill(owner, item);
    const input = {
        ...(await ready(owner, { ...request, couponCode: discount.code })),
        paymentMethod: 'mock' as const,
        mockScenario: 'failure' as const,
      },
      key = randomUUID();
    const order = await fixture.purchase.checkout.place(owner, key, input);
    expect(order.paymentStatus).toBe('failed');
    expect(order.fulfillmentStatus).toBe('cancelled');
    expect((await fixture.purchase.checkout.place(owner, key, input)).id).toBe(
      order.id,
    );
    expect(await counts(order.id)).toEqual({ events: 2, outbox: 2 });
    expect(
      (
        await fixture.purchase.inventory.availability([item.variants[0]!.id])
      ).get(item.variants[0]!.id),
    ).toBe(10);
    expect(
      (
        await fixture.database.db.execute<{ used: number }>(
          sql`select used from promotions_coupons where code=${discount.code}`,
        )
      ).rows[0]?.used,
    ).toBe(0);
  });
  it('recovers a provider success whose response was lost, across adapter restart', async () => {
    const item = await product(),
      owner = guest();
    await fill(owner, item);
    let lost = true;
    const gateway = {
      inspect: fixture.purchase.gateway.inspect.bind(fixture.purchase.gateway),
      cancel: fixture.purchase.gateway.cancel.bind(fixture.purchase.gateway),
      async create(
        intent: Parameters<typeof fixture.purchase.gateway.create>[0],
      ) {
        const result = await fixture.purchase.gateway.create(intent);
        if (lost) {
          lost = false;
          throw new Error('Simulated connection loss after capture');
        }
        return result;
      },
    };
    const checkout = createCheckoutService({
      ...fixture.purchase,
      database: fixture.database.db,
      catalog: fixture.catalog,
      settings: fixture.purchaseSettings,
      clock,
      gateway,
    });
    const input = {
        ...(await ready(owner)),
        paymentMethod: 'mock' as const,
        mockScenario: 'success' as const,
      },
      key = randomUUID(),
      pending = await checkout.place(owner, key, input);
    expect(pending.paymentStatus).toBe('pending');
    const attempt = (await fixture.purchase.payments.forOrder(pending.id))!,
      restarted = new PostgresMockPaymentGateway(
        fixture.database.db,
        clock,
        30_000,
      );
    expect((await restarted.inspect(paymentIntent(attempt)))?.status).toBe(
      'succeeded',
    );
    const recovered = await fixture.purchase.checkout.place(owner, key, input);
    expect(recovered.id).toBe(pending.id);
    expect(recovered.paymentStatus).toBe('paid');
    expect(await counts(pending.id)).toEqual({ events: 2, outbox: 2 });
  });
  it('deduplicates signed webhooks and ignores stale event status in favour of provider truth', async () => {
    const item = await product(),
      owner = guest();
    await fill(owner, item);
    const order = await fixture.purchase.checkout.place(owner, randomUUID(), {
        ...(await ready(owner)),
        paymentMethod: 'mock',
        mockScenario: 'delay',
      }),
      attempt = (await fixture.purchase.payments.forOrder(order.id))!;
    expect(order.paymentStatus).toBe('pending');
    now = new Date(now.getTime() + 31_000);
    const event = {
        eventId: randomUUID(),
        attemptId: attempt.id,
        providerId: `mock_${attempt.id}`,
        amountPaise: attempt.amountPaise,
        currency: 'INR',
        status: 'pending',
        timestamp: Math.floor(now.getTime() / 1000),
      },
      raw = Buffer.from(JSON.stringify(event)),
      signature = signMockWebhook(raw, fixture.purchaseSettings.webhookSecret);
    const send = () =>
      fixture.app.inject({
        method: 'POST',
        url: '/api/v1/webhooks/mock',
        headers: {
          'content-type': 'application/json',
          'x-mock-signature': signature,
        },
        payload: raw,
      });
    const results = await Promise.all([send(), send(), send()]);
    expect(results.map((result) => result.statusCode)).toEqual([200, 200, 200]);
    expect(
      (await fixture.purchase.checkout.read(order.id, owner)).paymentStatus,
    ).toBe('paid');
    expect(await counts(order.id)).toEqual({ events: 2, outbox: 2 });
    expect(
      (
        await fixture.app.inject({
          method: 'POST',
          url: '/api/v1/webhooks/mock',
          headers: {
            'content-type': 'application/json',
            'x-mock-signature': 'bad',
          },
          payload: raw,
        })
      ).statusCode,
    ).toBe(403);
    const altered = Buffer.from(
      JSON.stringify({ ...event, status: 'succeeded' }),
    );
    await expect(
      fixture.purchase.checkout.webhook(
        altered,
        signMockWebhook(altered, fixture.purchaseSettings.webhookSecret),
      ),
    ).rejects.toThrow('different contents');
  });
  it('reconciles a captured payment before expiry and keeps its inventory reserved', async () => {
    const item = await product(),
      owner = guest();
    await fill(owner, item);
    const order = await fixture.purchase.checkout.place(owner, randomUUID(), {
      ...(await ready(owner)),
      paymentMethod: 'mock',
      mockScenario: 'delay',
    });
    now = new Date(now.getTime() + 61_000);
    await Promise.all([
      fixture.purchase.checkout.processDue(),
      fixture.purchase.checkout.processDue(),
    ]);
    expect(
      (await fixture.purchase.checkout.read(order.id, owner)).paymentStatus,
    ).toBe('paid');
    expect(await counts(order.id)).toEqual({ events: 2, outbox: 2 });
    expect(
      (
        await fixture.purchase.inventory.availability([item.variants[0]!.id])
      ).get(item.variants[0]!.id),
    ).toBe(9);
  });
  it('expires pending reservations only after confirmed provider cancellation and rejects late create', async () => {
    const item = await product(),
      owner = guest();
    await fill(owner, item);
    const gateway = new PostgresMockPaymentGateway(
        fixture.database.db,
        clock,
        600_000,
      ),
      checkout = createCheckoutService({
        ...fixture.purchase,
        database: fixture.database.db,
        catalog: fixture.catalog,
        settings: fixture.purchaseSettings,
        clock,
        gateway,
      });
    const order = await checkout.place(owner, randomUUID(), {
      ...(await ready(owner)),
      paymentMethod: 'mock',
      mockScenario: 'delay',
    });
    now = new Date(now.getTime() + 61_000);
    await Promise.all([checkout.processDue(), checkout.processDue()]);
    expect((await checkout.read(order.id, owner)).paymentStatus).toBe(
      'expired',
    );
    expect(await counts(order.id)).toEqual({ events: 2, outbox: 2 });
    const attempt = (await fixture.purchase.payments.forOrder(order.id))!;
    expect((await gateway.create(paymentIntent(attempt))).status).toBe(
      'cancelled',
    );
    expect(
      (
        await fixture.purchase.inventory.availability([item.variants[0]!.id])
      ).get(item.variants[0]!.id),
    ).toBe(10);
  });
  it('keeps inventory reserved during provider outage, then cancels a never-created attempt safely', async () => {
    const item = await product(),
      owner = guest();
    await fill(owner, item);
    const unavailable = async () => {
        throw new Error('Simulated provider outage');
      },
      gateway = {
        create: unavailable,
        inspect: unavailable,
        cancel: unavailable,
      };
    const checkout = createCheckoutService({
      ...fixture.purchase,
      database: fixture.database.db,
      catalog: fixture.catalog,
      settings: fixture.purchaseSettings,
      clock,
      gateway,
    });
    const order = await checkout.place(owner, randomUUID(), {
      ...(await ready(owner)),
      paymentMethod: 'mock',
      mockScenario: 'success',
    });
    now = new Date(now.getTime() + 61_000);
    await checkout.processDue();
    expect((await checkout.read(order.id, owner)).paymentStatus).toBe(
      'pending',
    );
    expect(
      (
        await fixture.purchase.inventory.availability([item.variants[0]!.id])
      ).get(item.variants[0]!.id),
    ).toBe(9);
    const cancelled = await fixture.purchase.checkout.action(
      order.id,
      owner,
      randomUUID(),
      'cancel',
    );
    expect(cancelled.paymentStatus).toBe('cancelled');
    const attempt = (await fixture.purchase.payments.forOrder(order.id))!;
    expect(
      (await fixture.purchase.gateway.create(paymentIntent(attempt))).status,
    ).toBe('cancelled');
  });
  it('hides customer-owned orders and scopes idempotent actions to the same request', async () => {
    const item = await product(),
      owner = guest();
    await fill(owner, item);
    const order = await fixture.purchase.checkout.place(
        owner,
        randomUUID(),
        await ready(owner),
      ),
      other = guest();
    await expect(
      fixture.purchase.checkout.read(order.id, other),
    ).rejects.toThrow('not found');
    await expect(
      fixture.purchase.checkout.action(order.id, other, randomUUID(), 'cancel'),
    ).rejects.toThrow('not found');
    const key = randomUUID();
    await fixture.purchase.checkout.action(order.id, owner, key, 'reconcile');
    await expect(
      fixture.purchase.checkout.action(order.id, owner, key, 'cancel'),
    ).rejects.toThrow('different order action');
    expect(
      (await fixture.app.inject(`/api/v1/orders/${order.id}`)).statusCode,
    ).toBe(404);
  });
});
