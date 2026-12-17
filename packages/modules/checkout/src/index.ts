import { createHash, randomUUID } from 'node:crypto';
import type { Database, Transaction } from '@saithoon/database';
import {
  checkoutRequestSchema,
  quoteRequestSchema,
  idempotencyKeySchema,
  cartSchema,
  quoteSchema,
} from '@saithoon/contracts';
import type {
  CheckoutRequest,
  QuoteRequest,
  Order,
  Quote,
  MockScenario,
} from '@saithoon/contracts';
import type { CatalogService, CatalogPurchaseVariant } from '@saithoon/catalog';
import type { CartService, CartPrincipal, CartSnapshot } from '@saithoon/cart';
import type { InventoryService } from '@saithoon/inventory';
import type { PromotionsService } from '@saithoon/promotions';
import { toOrder } from '@saithoon/orders';
import type { OrdersService, StoredOrder } from '@saithoon/orders';
import { paymentIntent } from '@saithoon/payments';
import type { PaymentsService, PaymentAttempt } from '@saithoon/payments';
import { verifyMockWebhook } from '@saithoon/integrations';
import type {
  PaymentGateway,
  ProviderPayment,
  ShippingPolicy,
  TaxPolicy,
} from '@saithoon/integrations';
import {
  ApplicationError,
  allocatePaise,
  calculateLineTax,
  checkedPaise,
  multiplyPaise,
} from '@saithoon/shared-kernel';
export interface PurchaseSettings {
  enabled: boolean;
  localDemo: boolean;
  shipping: ShippingPolicy;
  tax: TaxPolicy;
  reservationMs: number;
  allowScenarios: boolean;
  defaultScenario: MockScenario;
  webhookSecret: string;
}
export interface CheckoutDependencies {
  database: Database;
  catalog: CatalogService;
  cart: CartService;
  inventory: InventoryService;
  promotions: PromotionsService;
  orders: OrdersService;
  payments: PaymentsService;
  gateway: PaymentGateway;
  settings: PurchaseSettings;
  clock?: () => Date;
}
const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function createCheckoutService(deps: CheckoutDependencies) {
  const {
      database,
      catalog,
      cart,
      inventory,
      promotions,
      orders,
      payments,
      gateway,
      settings,
    } = deps,
    clock = deps.clock ?? (() => new Date());
  function requireEnabled() {
    if (!settings.enabled)
      throw new ApplicationError(
        'FORBIDDEN',
        'Checkout is awaiting the store’s shipping and stock-policy setup.',
      );
  }
  async function price(
    tx: Database | Transaction,
    principal: CartPrincipal,
    snapshot: CartSnapshot,
    request: QuoteRequest,
    variants: CatalogPurchaseVariant[],
    lock = false,
  ) {
    if (!snapshot.lines.length)
      throw new ApplicationError('VALIDATION', 'Your cart is empty.');
    if (
      variants.length !== snapshot.lines.length ||
      variants.some((variant) => !variant.purchasable)
    )
      throw new ApplicationError(
        'CONFLICT',
        'An item is no longer available. Refresh your cart.',
      );
    const bases = variants.map((variant) => {
      const quantity = snapshot.lines.find(
        (line) => line.variantId === variant.variantId,
      )!.quantity;
      return {
        ...variant,
        quantity,
        subtotalPaise: multiplyPaise(variant.unitPricePaise, quantity),
      };
    });
    const subtotalPaise = checkedPaise(
      bases.reduce((sum, line) => sum + BigInt(line.subtotalPaise), 0n),
    );
    const coupon = await promotions.quote(
        tx,
        request.couponCode,
        principal.key,
        subtotalPaise,
        lock,
      ),
      discountPaise = coupon?.discountPaise ?? 0;
    const allocation = allocatePaise(
      discountPaise,
      bases.map((line) => ({ id: line.variantId, amount: line.subtotalPaise })),
    );
    const lines = bases
      .map((line) => {
        const discount = allocation.get(line.variantId)!,
          tax = settings.tax.rate(line.taxClassification),
          calculated = calculateLineTax(
            line.subtotalPaise - discount,
            tax.rateBps,
            tax.mode,
          );
        return {
          variantId: line.variantId,
          productId: line.productId,
          sku: line.sku,
          title: line.title,
          label: line.label,
          options: line.options,
          quantity: line.quantity,
          unitPricePaise: line.unitPricePaise,
          subtotalPaise: line.subtotalPaise,
          discountPaise: discount,
          taxPaise: calculated.taxPaise,
          taxRateBps: tax.rateBps,
          taxMode: tax.mode,
          totalPaise: calculated.totalPaise,
        };
      })
      .sort((a, b) => a.variantId.localeCompare(b.variantId));
    const shipping = settings.shipping.quote(request.address);
    if (!Number.isSafeInteger(shipping.amountPaise))
      throw new ApplicationError('VALIDATION', 'Invalid shipping quote.');
    const shippingPaise = checkedPaise(BigInt(shipping.amountPaise));
    const totals = {
      subtotalPaise,
      discountPaise,
      taxPaise: checkedPaise(
        lines.reduce((sum, line) => sum + BigInt(line.taxPaise), 0n),
      ),
      shippingPaise,
      totalPaise: checkedPaise(
        lines.reduce(
          (sum, line) => sum + BigInt(line.totalPaise),
          BigInt(shippingPaise),
        ),
      ),
      currency: 'INR' as const,
    };
    const core = {
      cartVersion: snapshot.version,
      lines,
      totals,
      couponCode: coupon?.code ?? null,
      shippingLabel: shipping.label,
      taxPolicy: settings.tax.label,
    };
    return {
      quote: quoteSchema.parse({
        ...core,
        quoteHash: digest({ address: request.address, ...core }),
      }),
      coupon,
    };
  }
  async function apply(
    tx: Transaction,
    row: StoredOrder,
    attempt: PaymentAttempt,
    result: ProviderPayment,
    reason: 'reconcile' | 'cancel' | 'expire',
    actor = 'payment-provider',
  ) {
    const status = await payments.observe(tx, attempt, result);
    if (row.paymentStatus !== 'pending' || status === 'pending') return row;
    const next =
      status === 'succeeded'
        ? 'paid'
        : status === 'failed'
          ? 'failed'
          : reason === 'expire'
            ? 'expired'
            : 'cancelled';
    if (next === 'paid') await promotions.settle(tx, row.id, 'consumed');
    else {
      await inventory.release(tx, row.id);
      await promotions.settle(tx, row.id, 'released');
    }
    return orders.transition(tx, row, next, actor);
  }
  async function providerResult(
    row: StoredOrder,
    attempt: PaymentAttempt,
    action: 'reconcile' | 'cancel',
  ) {
    const expired =
      row.reservationExpiresAt !== null && row.reservationExpiresAt <= clock();
    const reason =
      action === 'cancel' ? 'cancel' : expired ? 'expire' : 'reconcile';
    const intent = paymentIntent(attempt);
    // No application transaction is open during provider I/O. cancel creates a durable tombstone if create was lost.
    const result =
      reason === 'cancel' || reason === 'expire'
        ? await gateway.cancel(intent)
        : ((await gateway.inspect(intent)) ?? (await gateway.create(intent)));
    return { result, reason } as const;
  }
  async function reconcile(id: string, throwProviderErrors = false) {
    const row = await orders.get(database, id);
    if (row.paymentStatus !== 'pending') return toOrder(row);
    const attempt = await payments.forOrder(id);
    if (!attempt) throw new Error('Missing pending payment attempt');
    let observed: Awaited<ReturnType<typeof providerResult>>;
    try {
      observed = await providerResult(row, attempt, 'reconcile');
    } catch {
      if (throwProviderErrors)
        throw new Error('Provider reconciliation unavailable');
      await payments.retryLater(attempt.id);
      return toOrder(await orders.get(database, id));
    }
    return database.transaction(async (tx) =>
      toOrder(
        await apply(
          tx,
          await orders.get(tx, id, true),
          attempt,
          observed.result,
          observed.reason,
        ),
      ),
    );
  }
  return {
    config: () => ({
      enabled: settings.enabled,
      localDemo: settings.localDemo,
      paymentMethods: ['cod', 'mock'] as const,
      mockScenarios: settings.allowScenarios
        ? (['success', 'failure', 'delay'] as const)
        : [],
      shippingLabel: settings.shipping.label,
      taxPolicy: settings.tax.label,
    }),
    async cart(principal: CartPrincipal) {
      const snapshot = await cart.read(principal),
        lines = snapshot?.lines ?? [],
        variants = await catalog.readPurchaseVariants(
          lines.map((line) => line.variantId),
        ),
        available = await inventory.availability(
          lines.map((line) => line.variantId),
        );
      return cartSchema.parse({
        version: snapshot?.version ?? 0,
        currency: 'INR',
        lines: lines.map((line) => {
          const variant = variants.find(
              (item) => item.variantId === line.variantId,
            ),
            purchasable = variant?.purchasable ?? false;
          return {
            ...line,
            title: variant?.title ?? 'Unavailable item',
            label: variant?.label ?? '',
            sku: variant?.sku ?? '',
            slug: purchasable ? variant!.slug : null,
            unitPricePaise: purchasable ? variant!.unitPricePaise : null,
            availableQuantity: purchasable
              ? (available.get(line.variantId) ?? 0)
              : 0,
            purchasable,
            imageKey: purchasable ? variant!.imageKey : null,
          };
        }),
      });
    },
    async setItem(
      principal: CartPrincipal,
      variantId: string,
      quantity: number,
      version: number,
    ) {
      if (quantity > 0) {
        const [variant] = await catalog.readPurchaseVariants([variantId]);
        if (!variant?.purchasable)
          throw new ApplicationError('NOT_FOUND', 'Variant is not available.');
      }
      await cart.setItem(principal, variantId, quantity, version);
    },
    async merge(guest: CartPrincipal, customer: CartPrincipal) {
      return database.transaction(async (tx) => {
        const changed = await cart.merge(tx, guest, customer);
        if (changed) {
          await orders.claimGuest(
            tx,
            guest.key,
            customer.key,
            customer.userId!,
          );
          await promotions.claimGuest(tx, guest.key, customer.key);
        }
        return changed;
      });
    },
    async quote(principal: CartPrincipal, input: QuoteRequest): Promise<Quote> {
      requireEnabled();
      const request = quoteRequestSchema.parse(input),
        snapshot = await cart.read(principal);
      if (!snapshot?.lines.length)
        throw new ApplicationError('VALIDATION', 'Your cart is empty.');
      return database.transaction(
        async (tx) => {
          const variants = await catalog.readPurchaseVariants(
              snapshot.lines.map((line) => line.variantId),
              tx,
            ),
            available = await inventory.availability(
              snapshot.lines.map((line) => line.variantId),
              tx,
            );
          if (
            snapshot.lines.some(
              (line) => (available.get(line.variantId) ?? 0) < line.quantity,
            )
          )
            throw new ApplicationError(
              'CONFLICT',
              'An item is out of stock. Refresh your cart.',
            );
          return (await price(tx, principal, snapshot, request, variants))
            .quote;
        },
        { isolationLevel: 'repeatable read', accessMode: 'read only' },
      );
    },
    async place(
      principal: CartPrincipal,
      key: string,
      input: CheckoutRequest,
    ): Promise<Order> {
      requireEnabled();
      idempotencyKeySchema.parse(key);
      const request = checkoutRequestSchema.parse(input);
      if (
        (request.mockScenario && !settings.allowScenarios) ||
        (request.paymentMethod === 'cod' && request.mockScenario)
      )
        throw new ApplicationError(
          'VALIDATION',
          'Payment simulation is unavailable for this request.',
        );
      const requestHash = digest(request);
      const id = await database.transaction(async (tx) => {
        const replay = await orders.findIdempotent(
          tx,
          principal.key,
          key,
          requestHash,
        );
        if (replay) return replay.id;
        const snapshot = await cart.lock(tx, principal);
        if (!snapshot?.lines.length)
          throw new ApplicationError('VALIDATION', 'Your cart is empty.');
        if (snapshot.version !== request.cartVersion)
          throw new ApplicationError(
            'CONFLICT',
            'Your cart changed. Review a new quote.',
          );
        const variants = await catalog.readPurchaseVariants(
          snapshot.lines.map((line) => line.variantId),
          tx,
          true,
        );
        const plan = await inventory.prepare(
          tx,
          snapshot.lines.map((line) => ({
            ...line,
            requiresLot:
              variants.find((variant) => variant.variantId === line.variantId)
                ?.productType === 'food',
          })),
        );
        const { quote, coupon } = await price(
          tx,
          principal,
          snapshot,
          request,
          variants,
          true,
        );
        if (quote.quoteHash !== request.quoteHash)
          throw new ApplicationError(
            'CONFLICT',
            'Prices or checkout details changed. Review a new quote.',
          );
        const orderId = randomUUID();
        await orders.create(tx, {
          id: orderId,
          ownerKey: principal.key,
          userId: principal.userId,
          key,
          requestHash,
          quote,
          address: request.address,
          paymentMethod: request.paymentMethod,
          expiresAt:
            request.paymentMethod === 'mock'
              ? new Date(clock().getTime() + settings.reservationMs)
              : null,
        });
        await inventory.reserve(tx, orderId, plan);
        await promotions.claim(tx, coupon, principal.key, orderId);
        if (request.paymentMethod === 'mock')
          await payments.create(
            tx,
            orderId,
            quote.totals.totalPaise,
            request.mockScenario ?? settings.defaultScenario,
          );
        await cart.clear(tx, snapshot);
        return orderId;
      });
      return reconcile(id);
    },
    read: (id: string, principal: CartPrincipal) =>
      orders.owned(id, principal.key),
    history: (principal: CartPrincipal, page: number) =>
      orders.list(principal.key, page),
    async action(
      id: string,
      principal: CartPrincipal | null,
      key: string,
      action: 'reconcile' | 'cancel',
      admin?: { actor: string; expectedVersion: number; requestHash: string },
    ) {
      idempotencyKeySchema.parse(key);
      if (!principal && !admin)
        throw new ApplicationError(
          'FORBIDDEN',
          'Order authorization is required.',
        );
      const requestHash = admin?.requestHash ?? digest({ action });
      function check(row: StoredOrder) {
        if (principal) orders.authorize(row, principal.key);
      }
      function canAct(row: StoredOrder) {
        if (admin && row.version !== admin.expectedVersion)
          throw new ApplicationError(
            'CONFLICT',
            'Order changed. Refresh before updating.',
          );
        if (
          action === 'cancel' &&
          ['shipped', 'delivered'].includes(row.fulfillmentStatus)
        )
          throw new ApplicationError(
            'CONFLICT',
            'Shipped orders cannot be cancelled.',
          );
      }
      const initial = await database.transaction(async (tx) => {
        const row = await orders.get(tx, id, true);
        check(row);
        return { row, replay: await orders.command(tx, id, key, requestHash) };
      });
      if (initial.replay) return initial.replay;
      canAct(initial.row);
      if (action === 'cancel' && initial.row.paymentStatus === 'paid')
        throw new ApplicationError(
          'CONFLICT',
          'A paid order requires a refund workflow, which is not available in this local phase.',
        );
      const attempt =
        initial.row.paymentStatus === 'pending'
          ? await payments.forOrder(id)
          : null;
      let observed: Awaited<ReturnType<typeof providerResult>> | null = null;
      if (attempt) {
        try {
          observed = await providerResult(initial.row, attempt, action);
        } catch {
          await payments.retryLater(attempt.id);
          throw new ApplicationError(
            'CONFLICT',
            'Payment provider is unavailable. Stock remains reserved; retry with the same key.',
          );
        }
      }
      return database.transaction(async (tx) => {
        let row = await orders.get(tx, id, true);
        check(row);
        const replay = await orders.command(tx, id, key, requestHash);
        if (replay) return replay;
        canAct(row);
        if (attempt && observed)
          row = await apply(
            tx,
            row,
            attempt,
            observed.result,
            observed.reason,
            admin?.actor ?? principal!.key,
          );
        else if (action === 'cancel' && row.paymentStatus === 'cod_pending') {
          await inventory.release(tx, id);
          await promotions.settle(tx, id, 'released');
          row = await orders.transition(
            tx,
            row,
            'cancelled',
            admin?.actor ?? principal!.key,
          );
        }
        const result = toOrder(row);
        await orders.saveCommand(tx, id, key, requestHash, result);
        return result;
      });
    },
    async webhook(raw: Uint8Array, signature: string) {
      const event = verifyMockWebhook(
          raw,
          signature,
          settings.webhookSecret,
          clock(),
        ),
        attempt = await payments.get(event.attemptId);
      if (
        event.amountPaise !== attempt.amountPaise ||
        event.currency !== attempt.currency
      )
        throw new ApplicationError(
          'CONFLICT',
          'Webhook amount does not match the payment attempt.',
        );
      const result = await gateway.inspect(paymentIntent(attempt));
      if (!result || result.providerId !== event.providerId)
        throw new ApplicationError(
          'CONFLICT',
          'Provider has not confirmed this payment.',
        );
      await database.transaction(async (tx) => {
        const row = await orders.get(tx, attempt.orderId, true);
        const fresh = await payments.acceptEvent(
          tx,
          event.eventId,
          attempt.id,
          createHash('sha256').update(raw).digest('hex'),
        );
        if (fresh) await apply(tx, row, attempt, result, 'reconcile');
      });
      return { received: true };
    },
    async processDue(limit = 20) {
      const due = await payments.due(limit);
      let failures = 0;
      for (const attempt of due) {
        try {
          await reconcile(attempt.orderId, true);
        } catch {
          failures++;
          await payments.retryLater(attempt.id);
        }
      }
      return { checked: due.length, failures };
    },
  };
}
export type CheckoutService = ReturnType<typeof createCheckoutService>;
export * from './runtime.js';
