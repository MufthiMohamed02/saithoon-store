import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  cartSchema,
  cartItemWriteSchema,
  quoteRequestSchema,
  checkoutRequestSchema,
  quoteSchema,
  orderSchema,
  purchaseConfigSchema,
  uuidSchema,
  idempotencyKeySchema,
  apiErrorSchema,
  orderListSchema,
  orderListQuerySchema,
} from '@saithoon/contracts';
import { guestToken, guestPrincipal, userPrincipal } from '@saithoon/cart';
import type { CartPrincipal, CartService } from '@saithoon/cart';
import type { CheckoutService } from '@saithoon/checkout';
import type { CommerceDependencies } from './catalog-routes.js';
import { requestHeaders } from './catalog-routes.js';
import { ApplicationError } from '@saithoon/shared-kernel';
export interface PurchaseDependencies {
  checkout: CheckoutService;
  cart: CartService;
}
const json = (schema: z.ZodType) =>
  z.toJSONSchema(schema, { target: 'draft-7', io: 'input' });
const response = (schema: z.ZodType) => ({
  200: json(schema),
  400: json(apiErrorSchema),
  401: json(apiErrorSchema),
  403: json(apiErrorSchema),
  404: json(apiErrorSchema),
  409: json(apiErrorSchema),
});
export async function registerPurchaseRoutes(
  app: FastifyInstance,
  commerce: CommerceDependencies,
  deps: PurchaseDependencies,
) {
  const origin = new URL(commerce.publicUrl).origin,
    secure = origin.startsWith('https:'),
    cookieName = secure ? '__Host-saithoon_cart' : 'saithoon_cart';
  function token(request: FastifyRequest) {
    const entries = (request.headers.cookie ?? '')
      .split(';')
      .map((value) => value.trim().split('='));
    const values = entries
      .filter(([key]) => key === cookieName)
      .map(([, value]) => value);
    return values.length === 1 && /^[A-Za-z0-9_-]{43}$/.test(values[0] ?? '')
      ? values[0]!
      : null;
  }
  function setCookie(reply: FastifyReply, value: string, clear = false) {
    reply.header(
      'set-cookie',
      `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${clear ? 0 : 2592000}${secure ? '; Secure' : ''}`,
    );
  }
  async function principal(
    request: FastifyRequest,
    reply: FastifyReply,
    create = false,
  ): Promise<CartPrincipal> {
    const user = await commerce.identity.getUser(requestHeaders(request));
    if (user) return userPrincipal(user.id);
    const value = token(request);
    if (value) {
      const guest = guestPrincipal(value);
      if (await deps.cart.read(guest)) return guest;
    }
    const fresh = guestToken();
    if (create) setCookie(reply, fresh);
    return guestPrincipal(fresh);
  }
  function sameOrigin(request: FastifyRequest) {
    if (request.headers.origin !== origin)
      throw new ApplicationError(
        'FORBIDDEN',
        'A same-origin request is required.',
      );
  }
  const key = (request: FastifyRequest) =>
    idempotencyKeySchema.parse(request.headers['idempotency-key']);
  const ids = z.object({ id: uuidSchema });
  app.get(
    '/api/v1/checkout/config',
    { schema: { response: response(purchaseConfigSchema) } },
    async () => deps.checkout.config(),
  );
  app.get(
    '/api/v1/cart',
    { schema: { response: response(cartSchema) } },
    async (request, reply) =>
      deps.checkout.cart(await principal(request, reply)),
  );
  app.post(
    '/api/v1/cart/items',
    {
      onRequest: async (request) => sameOrigin(request),
      schema: {
        body: json(cartItemWriteSchema),
        response: response(cartSchema),
      },
    },
    async (request, reply) => {
      const input = cartItemWriteSchema.parse(request.body),
        owner = await principal(request, reply, true);
      await deps.checkout.setItem(
        owner,
        input.variantId,
        input.quantity,
        input.expectedVersion,
      );
      return deps.checkout.cart(owner);
    },
  );
  app.post(
    '/api/v1/cart/merge',
    {
      onRequest: async (request) => sameOrigin(request),
      schema: {
        body: json(z.strictObject({})),
        response: response(cartSchema),
      },
    },
    async (request, reply) => {
      const user = await commerce.identity.getUser(requestHeaders(request));
      if (!user)
        throw new ApplicationError(
          'UNAUTHENTICATED',
          'Sign in with a verified email first.',
        );
      const owner = userPrincipal(user.id),
        value = token(request);
      if (value) {
        await deps.checkout.merge(guestPrincipal(value), owner);
        setCookie(reply, '', true);
      }
      return deps.checkout.cart(owner);
    },
  );
  app.post(
    '/api/v1/checkout/quote',
    {
      onRequest: async (request) => sameOrigin(request),
      schema: {
        body: json(quoteRequestSchema),
        response: response(quoteSchema),
      },
    },
    async (request, reply) =>
      deps.checkout.quote(
        await principal(request, reply),
        quoteRequestSchema.parse(request.body),
      ),
  );
  app.post(
    '/api/v1/checkout',
    {
      onRequest: async (request) => sameOrigin(request),
      schema: {
        body: json(checkoutRequestSchema),
        response: response(orderSchema),
      },
    },
    async (request, reply) =>
      deps.checkout.place(
        await principal(request, reply),
        key(request),
        checkoutRequestSchema.parse(request.body),
      ),
  );
  app.get(
    '/api/v1/orders/:id',
    { schema: { params: json(ids), response: response(orderSchema) } },
    async (request, reply) =>
      deps.checkout.read(
        ids.parse(request.params).id,
        await principal(request, reply),
      ),
  );
  app.get(
    '/api/v1/orders',
    { schema: { response: response(orderListSchema) } },
    async (request) => {
      const user = await commerce.identity.getUser(requestHeaders(request));
      if (!user)
        throw new ApplicationError(
          'UNAUTHENTICATED',
          'Sign in to view your order history.',
        );
      const query = orderListQuerySchema
        .omit({ status: true })
        .parse(request.query);
      return deps.checkout.history(userPrincipal(user.id), query.page);
    },
  );
  for (const action of ['reconcile', 'cancel'] as const)
    app.post(
      `/api/v1/orders/:id/${action}`,
      {
        onRequest: async (request) => sameOrigin(request),
        schema: {
          params: json(ids),
          body: json(z.strictObject({})),
          response: response(orderSchema),
        },
      },
      async (request, reply) =>
        deps.checkout.action(
          ids.parse(request.params).id,
          await principal(request, reply),
          key(request),
          action,
        ),
    );
  // Encapsulation preserves exact signed bytes without changing the regular API JSON parser.
  await app.register(async (scope) => {
    scope.removeContentTypeParser('application/json');
    scope.addContentTypeParser(
      'application/json',
      { parseAs: 'buffer' },
      (_request, body, done) => done(null, body),
    );
    scope.post(
      '/api/v1/webhooks/mock',
      {
        bodyLimit: 8192,
        schema: { response: response(z.object({ received: z.boolean() })) },
      },
      async (request) => {
        const signature = request.headers['x-mock-signature'];
        if (typeof signature !== 'string' || !Buffer.isBuffer(request.body))
          throw new ApplicationError(
            'FORBIDDEN',
            'A signed provider request is required.',
          );
        return deps.checkout.webhook(request.body, signature);
      },
    );
  });
}
