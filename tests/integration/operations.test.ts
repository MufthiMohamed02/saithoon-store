import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, migrate } from '@saithoon/database';
import { addressSchema, productInputSchema } from '@saithoon/contracts';
import type { Order } from '@saithoon/contracts';
import { guestPrincipal, guestToken, userPrincipal } from '@saithoon/cart';
import { createFulfillmentService } from '@saithoon/fulfillment';
import { createNotificationsService } from '@saithoon/notifications';
import { createFixture, publicOrigin } from './helpers.js';

let f: Awaited<ReturnType<typeof createFixture>>,
  adminCookie: string,
  customerCookie: string;
let now = new Date();
const clock = () => new Date(now);
const actor = 'admin:integration';
const address = addressSchema.parse({
  name: 'Demo Recipient',
  email: 'operations@example.test',
  phone: '9000000000',
  line1: '1 Test Street',
  city: 'Pudukkottai',
  state: 'Tamil Nadu',
  pincode: '622001',
});
beforeAll(async () => {
  f = await createFixture({ clock, mockDelayMs: 30_000 });
  adminCookie = await f.user('operations-admin@example.test', true);
  customerCookie = await f.user('operations-customer@example.test');
}, 30_000);
afterAll(async () => {
  await f?.close();
});
async function stock(food = false, count = 10) {
  const product = await f.catalog.createProduct(
    productInputSchema.parse({
      title: 'Operations fixture',
      slug: `ops-${randomUUID()}`,
      description: 'Fictional operational test data.',
      status: 'published',
      productType: food ? 'food' : 'general',
      variants: [
        {
          sku: `OPS-${randomUUID()}`,
          label: 'One pack',
          quantity: 1,
          unit: 'piece',
          pricePaise: 10000,
        },
      ],
    }),
  );
  const variant = product.variants[0]!;
  await f.purchase.inventory.receive({
    variantId: variant.id,
    sku: variant.sku,
    reference: randomUUID(),
    quantity: count,
    lot: food
      ? {
          batchCode: 'TEST-BATCH',
          expiresAt: new Date(now.getTime() + 86_400_000),
        }
      : null,
  });
  return variant;
}
async function place(
  method: 'cod' | 'mock' = 'cod',
  food = false,
  scenario: 'success' | 'delay' = 'success',
) {
  const variant = await stock(food),
    owner = guestPrincipal(guestToken());
  await f.purchase.checkout.setItem(owner, variant.id, 1, 0);
  const quote = await f.purchase.checkout.quote(owner, {
    address,
    couponCode: null,
  });
  const order = await f.purchase.checkout.place(owner, randomUUID(), {
    address,
    couponCode: null,
    quoteHash: quote.quoteHash,
    cartVersion: quote.cartVersion,
    paymentMethod: method,
    ...(method === 'mock' ? { mockScenario: scenario } : {}),
  });
  return { order, owner, variant };
}
const advance = (
  order: Order,
  status: 'packed' | 'shipped' | 'delivered' | 'cancelled',
  key = randomUUID(),
  collected = false,
) =>
  f.fulfillment.transition(order.id, key, actor, {
    status,
    expectedVersion: order.version,
    confirmCodCollected: collected,
  });
async function counts(id: string) {
  return (
    await f.database.db.execute<{ events: number; outbox: number }>(
      sql`select (select count(*)::int from orders_events where order_id=${id}) events, (select count(*)::int from orders_outbox where order_id=${id}) outbox`,
    )
  ).rows[0]!;
}
describe('Phase 1D operations', () => {
  it('replays the expansion safely and protects every admin route and customer history', async () => {
    expect(await migrate(f.database.db)).toEqual([]);
    for (const url of [
      '/api/v1/admin/orders',
      `/api/v1/admin/orders/${randomUUID()}`,
      `/api/v1/admin/inventory/${randomUUID()}`,
      '/api/v1/admin/notifications/failed',
    ]) {
      expect((await f.app.inject(url)).statusCode).toBe(401);
      expect(
        (await f.app.inject({ url, headers: { cookie: customerCookie } }))
          .statusCode,
      ).toBe(403);
    }
    expect((await f.app.inject('/api/v1/orders')).statusCode).toBe(401);
    expect(
      (
        await f.app.inject({
          url: '/api/v1/admin/orders?page=oops',
          headers: { cookie: adminCookie },
        })
      ).statusCode,
    ).toBe(400);
    const denied = await f.app.inject({
      method: 'POST',
      url: '/api/v1/admin/inventory/receipts',
      headers: { cookie: adminCookie, origin: 'https://invalid.example' },
      payload: {},
    });
    expect(denied.statusCode).toBe(403);
  });
  it('fulfills COD once with immutable audit and explicit collection at delivery', async () => {
    const { order, variant } = await place('cod', true);
    const packed = await advance(order, 'packed');
    const key = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 20 }, () => advance(packed, 'shipped', key)),
    );
    expect(new Set(results.map((item) => item.version)).size).toBe(1);
    const shipped = results[0]!;
    const inventory = await f.purchase.inventory.snapshot(variant.id);
    expect(inventory).toMatchObject({ onHand: 9, reserved: 0 });
    expect(inventory.lots[0]).toMatchObject({ onHand: 9, reserved: 0 });
    expect(
      inventory.movements.filter((item) => item.kind === 'ship'),
    ).toHaveLength(1);
    await expect(advance(shipped, 'delivered')).rejects.toMatchObject({
      code: 'VALIDATION',
    });
    const delivered = await advance(shipped, 'delivered', randomUUID(), true);
    expect(delivered).toMatchObject({
      paymentStatus: 'paid',
      fulfillmentStatus: 'delivered',
      version: 4,
    });
    expect(await counts(order.id)).toEqual({ events: 4, outbox: 4 });
    expect(
      (await f.purchase.orders.audit(order.id)).events.at(-1),
    ).toMatchObject({ actor, type: 'fulfillment.delivered' });
  });
  it('blocks skipped, stale, unpaid online and invalid COD transitions', async () => {
    const { order } = await place();
    await expect(advance(order, 'shipped')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    const packed = await advance(order, 'packed');
    await expect(advance(order, 'packed')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    await expect(
      advance(packed, 'shipped', randomUUID(), true),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    const pending = await place('mock', false, 'delay');
    await expect(advance(pending.order, 'packed')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    const mock = await place('mock');
    const paidPacked = await advance(mock.order, 'packed');
    const paidShipped = await advance(paidPacked, 'shipped');
    expect((await advance(paidShipped, 'delivered')).paymentStatus).toBe(
      'paid',
    );
    await expect(advance(mock.order, 'cancelled')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });
  it('serializes shipment versus cancellation and never releases shipped stock', async () => {
    const { order, owner, variant } = await place();
    const packed = await advance(order, 'packed');
    const results = await Promise.allSettled([
      advance(packed, 'shipped'),
      f.purchase.checkout.action(order.id, owner, randomUUID(), 'cancel'),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    const current = await f.purchase.orders.owned(order.id, owner.key);
    const state = await f.purchase.inventory.snapshot(variant.id);
    expect(state.reserved).toBe(0);
    expect(state.onHand).toBe(current.fulfillmentStatus === 'shipped' ? 9 : 10);
    if (current.fulfillmentStatus === 'shipped')
      await expect(
        f.purchase.checkout.action(order.id, owner, randomUUID(), 'cancel'),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
  });
  it('rolls shipment counters and outbox back if saving the idempotent response fails', async () => {
    const { order, variant } = await place();
    const packed = await advance(order, 'packed'),
      key = randomUUID();
    await f.database.db.execute(
      sql`create function reject_ops_command() returns trigger language plpgsql as $$ begin raise exception 'injected command failure'; end; $$`,
    );
    await f.database.db.execute(
      sql`create trigger reject_ops_command before insert on orders_commands for each row execute function reject_ops_command()`,
    );
    try {
      await expect(advance(packed, 'shipped', key)).rejects.toThrow();
    } finally {
      await f.database.db.execute(
        sql`drop trigger reject_ops_command on orders_commands; drop function reject_ops_command()`,
      );
    }
    expect(await f.purchase.inventory.snapshot(variant.id)).toMatchObject({
      onHand: 10,
      reserved: 1,
    });
    expect(await counts(order.id)).toEqual({ events: 2, outbox: 2 });
    expect((await advance(packed, 'shipped', key)).fulfillmentStatus).toBe(
      'shipped',
    );
  });
  it('rejects altered action-key reuse and respects the operations rollout switch', async () => {
    const { order } = await place(),
      key = randomUUID();
    const packed = await advance(order, 'packed', key);
    await expect(advance(packed, 'shipped', key)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    const disabled = createFulfillmentService({
      ...f.purchase,
      database: f.database.db,
      enabled: false,
    });
    await expect(
      disabled.transition(packed.id, randomUUID(), actor, {
        status: 'shipped',
        expectedVersion: packed.version,
        confirmCodCollected: false,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  it('refuses expired or blocked reserved batches at shipment and can cancel unpaid packed stock', async () => {
    const { order, variant } = await place('cod', true);
    const packed = await advance(order, 'packed');
    let state = await f.purchase.inventory.snapshot(variant.id);
    const lot = state.lots[0]!;
    await f.purchase.inventory.setLotStatus(
      variant.id,
      lot.id,
      randomUUID(),
      actor,
      {
        expectedVersion: state.version,
        sellable: false,
        reason: 'Damaged packaging',
      },
    );
    await expect(advance(packed, 'shipped')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    state = await f.purchase.inventory.snapshot(variant.id);
    expect(state.available).toBe(0);
    await f.purchase.inventory.setLotStatus(
      variant.id,
      lot.id,
      randomUUID(),
      actor,
      {
        expectedVersion: state.version,
        sellable: true,
        reason: 'Inspection complete',
      },
    );
    const previousNow = now;
    now = new Date(lot.expiresAt);
    try {
      await expect(advance(packed, 'shipped')).rejects.toMatchObject({
        code: 'CONFLICT',
      });
    } finally {
      now = previousNow;
    }
    expect((await advance(packed, 'cancelled')).fulfillmentStatus).toBe(
      'cancelled',
    );
    expect(await f.purchase.inventory.snapshot(variant.id)).toMatchObject({
      onHand: 10,
      reserved: 0,
    });
  });
  it('makes receipts/adjustments idempotent, requires reasons and protects reserved counters', async () => {
    const { variant } = await place('cod', true);
    const snapshot = await f.purchase.inventory.snapshot(variant.id),
      lotId = snapshot.lots[0]!.id;
    const input = {
      expectedVersion: snapshot.version,
      lotId,
      quantityDelta: -10,
      reason: 'Count correction',
    };
    await expect(
      f.purchase.inventory.adjust(variant.id, randomUUID(), actor, input),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    const key = randomUUID();
    const changes = await Promise.all(
      Array.from({ length: 10 }, () =>
        f.purchase.inventory.adjust(variant.id, key, actor, {
          ...input,
          quantityDelta: -2,
        }),
      ),
    );
    expect(
      changes.every((value) => value.onHand === 8 && value.reserved === 1),
    ).toBe(true);
    await expect(
      f.purchase.inventory.adjust(variant.id, key, actor, {
        ...input,
        quantityDelta: -3,
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(
      f.purchase.inventory.adjust(variant.id, randomUUID(), actor, {
        ...input,
        quantityDelta: 2,
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    const body = {
      variantId: variant.id,
      sku: variant.sku,
      quantity: 2,
      reason: 'Additional received stock',
      lot: {
        batchCode: 'NEW-BATCH',
        expiresAt: new Date(now.getTime() + 172_800_000).toISOString(),
      },
    };
    const headers = {
      cookie: adminCookie,
      origin: publicOrigin,
      'idempotency-key': randomUUID(),
    };
    for (let i = 0; i < 2; i++)
      expect(
        (
          await f.app.inject({
            method: 'POST',
            url: '/api/v1/admin/inventory/receipts',
            headers,
            payload: body,
          })
        ).statusCode,
      ).toBe(200);
    const final = await f.purchase.inventory.snapshot(variant.id);
    expect(final.onHand).toBe(10);
    expect(
      final.movements.filter((item) => item.reason === body.reason),
    ).toHaveLength(1);
    expect(
      final.movements.find((item) => item.reason === body.reason)?.actor,
    ).toMatch(/^admin:/);
  });
  it('lists only owned orders after guest merge and exposes admin audit without owner internals', async () => {
    const { order, owner } = await place();
    const session = await f.app.inject({
      url: '/api/v1/session',
      headers: { cookie: customerCookie },
    });
    const customer = userPrincipal(session.json().user.id);
    await f.purchase.checkout.merge(owner, customer);
    const result = await f.app.inject({
      url: '/api/v1/orders',
      headers: { cookie: customerCookie },
    });
    expect(result.statusCode).toBe(200);
    expect(result.json().items.map((row: Order) => row.id)).toContain(order.id);
    expect(result.body).not.toContain('ownerKey');
    const other = await f.app.inject({
      url: '/api/v1/orders',
      headers: { cookie: adminCookie },
    });
    expect(other.json().items.map((row: Order) => row.id)).not.toContain(
      order.id,
    );
    const audit = await f.app.inject({
      url: `/api/v1/admin/orders/${order.id}`,
      headers: { cookie: adminCookie },
    });
    expect(audit.statusCode).toBe(200);
    expect(audit.json().events).toHaveLength(1);
  });
  it('sends committed outbox events once with concurrent consumers and survives delivery-before-ack failure', async () => {
    await place();
    await Promise.all([
      f.notifications.processDue(100),
      f.notifications.processDue(100),
    ]);
    const prior = f.messages.filter((message) => message.idempotencyKey);
    expect(new Set(prior.map((message) => message.idempotencyKey)).size).toBe(
      prior.length,
    );
    const fresh = await place();
    const claim = await f.purchase.orders.claimNotification();
    expect(claim?.event.orderId).toBe(fresh.order.id);
    const captures = new Set<string>();
    const worker = createNotificationsService(
      f.purchase.orders,
      {
        async send(message) {
          captures.add(message.idempotencyKey!);
        },
      },
      publicOrigin,
    );
    captures.add(claim!.event.id); // Simulate successful delivery followed by a lost acknowledgement.
    now = new Date(now.getTime() + 61_000);
    await worker.processDue();
    expect(captures.size).toBe(1);
    const row = await f.database.db.execute<{
      delivered: boolean;
      attempts: number;
    }>(
      sql`select delivered_at is not null as delivered, attempts from orders_outbox where id=${claim!.event.id}`,
    );
    expect(row.rows[0]).toEqual({ delivered: true, attempts: 2 });
    await f.purchase.orders.finishNotification(
      claim!.event.id,
      claim!.token,
      false,
      1,
    );
    expect(
      (
        await f.database.db.execute(
          sql`select delivered_at from orders_outbox where id=${claim!.event.id}`,
        )
      ).rows[0]!.delivered_at,
    ).not.toBeNull();
  });
  it('backs off failed mail, stops after eight attempts and supports admin retry after recovery', async () => {
    const { order } = await place();
    f.setMailFailure(true);
    try {
      for (let i = 0; i < 8; i++) {
        const pass = await f.notifications.processDue();
        expect(pass.failures).toBe(1);
        expect((await f.notifications.processDue()).checked).toBe(0);
        now = new Date(now.getTime() + 301_000);
      }
    } finally {
      f.setMailFailure(false);
    }
    const failures = await f.purchase.orders.notificationFailures();
    expect(failures.find((row) => row.orderId === order.id)?.attempts).toBe(8);
    expect((await f.notifications.processDue()).checked).toBe(0);
    const failed = failures.find((row) => row.orderId === order.id)!;
    const retry = await f.app.inject({
      method: 'POST',
      url: `/api/v1/admin/notifications/${failed.id}/retry`,
      headers: { cookie: adminCookie, origin: publicOrigin },
      payload: {},
    });
    expect(retry.statusCode).toBe(200);
    expect(await f.notifications.processDue()).toEqual({
      checked: 1,
      failures: 0,
    });
    expect(await f.purchase.orders.notificationFailures()).toEqual([]);
  });
});
