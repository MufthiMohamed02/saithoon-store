import type { FastifyInstance, FastifyRequest, FastifyError } from 'fastify';
import { z } from 'zod';
import sharp from 'sharp';
import type { CatalogService } from '@saithoon/catalog';
import type { IdentityService } from '@saithoon/identity';
import type { ObjectStorage } from '@saithoon/integrations';
import { ApplicationError } from '@saithoon/shared-kernel';
import {
  categoryInputSchema,
  categoryUpdateSchema,
  categorySchema,
  productInputSchema,
  productUpdateSchema,
  productSchema,
  productListSchema,
  catalogQuerySchema,
  uuidSchema,
  versionSchema,
  sessionResponseSchema,
  sitemapSchema,
  apiErrorSchema,
} from '@saithoon/contracts';

export interface CommerceDependencies {
  catalog: CatalogService;
  identity: IdentityService;
  storage: ObjectStorage;
  publicUrl: string;
}
export function requestHeaders(request: FastifyRequest): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (Array.isArray(value))
      value.forEach((item) => headers.append(key, item));
    else if (value !== undefined) headers.set(key, value);
  }
  return headers;
}
const json = (schema: z.ZodType) =>
  z.toJSONSchema(schema, { target: 'draft-7', io: 'input' });
const idParams = z.object({ id: uuidSchema });
// Query numbers arrive as strings. Coerce them only in Zod, never nullable JSON-body values.
const queryNumber = z
  .union([z.string().regex(/^\d+$/), z.number().int()])
  .optional();
const catalogQueryJson = json(
  z.strictObject({
    ...catalogQuerySchema.shape,
    minPrice: queryNumber,
    maxPrice: queryNumber,
    page: queryNumber,
    pageSize: queryNumber,
  }),
);
const response = (schema: z.ZodType, status = 200) => ({
  [status]: json(schema),
  400: json(apiErrorSchema),
  401: json(apiErrorSchema),
  403: json(apiErrorSchema),
  404: json(apiErrorSchema),
  409: json(apiErrorSchema),
});

export async function registerCatalogRoutes(
  app: FastifyInstance,
  deps: CommerceDependencies,
): Promise<void> {
  const { catalog, identity, storage } = deps;
  const origin = new URL(deps.publicUrl).origin;
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ApplicationError) {
      const statuses = {
        VALIDATION: 400,
        NOT_FOUND: 404,
        CONFLICT: 409,
        UNAUTHENTICATED: 401,
        FORBIDDEN: 403,
      } as const;
      return reply
        .code(statuses[error.code])
        .send({ error: { code: error.code, message: error.message } });
    }
    const frameworkError = error as FastifyError;
    if (error instanceof z.ZodError || frameworkError.validation)
      return reply.code(400).send({
        error: {
          code: 'VALIDATION',
          message: 'Invalid request. Check the supplied fields.',
        },
      });
    if (frameworkError.statusCode && frameworkError.statusCode < 500)
      return reply.code(frameworkError.statusCode).send({
        error: {
          code: 'INVALID_REQUEST',
          message: 'The request could not be accepted.',
        },
      });
    request.log.error({ code: 'UNEXPECTED_ERROR' }, 'Request failed');
    return reply.code(500).send({
      error: { code: 'INTERNAL', message: 'Unable to complete the request.' },
    });
  });
  app.addHook('onRequest', async (request, reply) => {
    if (request.url.startsWith('/api/'))
      reply.header('Cache-Control', 'no-store');
    if (request.url.startsWith('/api/v1/admin/')) {
      await identity.requireAdmin(requestHeaders(request));
      if (
        !['GET', 'HEAD'].includes(request.method) &&
        request.headers.origin !== origin
      )
        throw new ApplicationError(
          'FORBIDDEN',
          'A same-origin request is required.',
        );
    }
  });
  app.route({
    method: ['GET', 'POST'],
    url: '/api/auth/*',
    schema: { hide: true },
    async handler(request, reply) {
      const headers = requestHeaders(request);
      const response = await identity.handle(
        new Request(new URL(request.url, origin), {
          method: request.method,
          headers,
          ...(request.method !== 'GET' && request.body !== undefined
            ? { body: JSON.stringify(request.body) }
            : {}),
        }),
      );
      reply.code(response.status);
      response.headers.forEach((value, key) => {
        if (key !== 'set-cookie') reply.header(key, value);
      });
      const cookies = response.headers.getSetCookie();
      if (cookies.length) reply.header('set-cookie', cookies);
      return reply.send(await response.text());
    },
  });
  app.get(
    '/api/v1/session',
    { schema: { response: response(sessionResponseSchema) } },
    async (request) =>
      sessionResponseSchema.parse({
        user: await identity.getUser(requestHeaders(request)),
      }),
  );
  app.get(
    '/api/v1/auth/config',
    {
      schema: { response: response(z.object({ googleEnabled: z.boolean() })) },
    },
    async () => ({ googleEnabled: identity.googleEnabled }),
  );
  app.get(
    '/api/v1/products',
    {
      schema: {
        querystring: catalogQueryJson,
        response: response(productListSchema),
      },
    },
    async (request) =>
      productListSchema.parse(
        await catalog.listProducts(catalogQuerySchema.parse(request.query)),
      ),
  );
  app.get(
    '/api/v1/products/:slug',
    {
      schema: {
        params: json(z.object({ slug: z.string().max(80) })),
        response: response(productSchema),
      },
    },
    async (request) =>
      catalog.getProduct((request.params as { slug: string }).slug),
  );
  app.get(
    '/api/v1/categories',
    { schema: { response: response(z.array(categorySchema)) } },
    async () => catalog.listCategories(),
  );
  app.get(
    '/api/v1/categories/resolve',
    {
      schema: {
        querystring: json(z.object({ path: z.string().min(1).max(500) })),
        response: response(categorySchema),
      },
    },
    async (request) =>
      catalog.getCategory((request.query as { path: string }).path),
  );
  app.get(
    '/api/v1/sitemap',
    {
      schema: {
        response: response(sitemapSchema),
      },
    },
    async () => sitemapSchema.parse(await catalog.sitemap()),
  );

  app.get(
    '/api/v1/admin/products',
    {
      schema: {
        querystring: catalogQueryJson,
        response: response(productListSchema),
      },
    },
    async (request) =>
      catalog.listProducts(catalogQuerySchema.parse(request.query), true),
  );
  app.get(
    '/api/v1/admin/products/:id',
    { schema: { params: json(idParams), response: response(productSchema) } },
    async (request) =>
      catalog.getProduct(idParams.parse(request.params).id, true),
  );
  app.post(
    '/api/v1/admin/products',
    {
      schema: {
        body: json(productInputSchema),
        response: response(productSchema, 201),
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(
          await catalog.createProduct(productInputSchema.parse(request.body)),
        ),
  );
  app.put(
    '/api/v1/admin/products/:id',
    {
      schema: {
        params: json(idParams),
        body: json(productUpdateSchema),
        response: response(productSchema),
      },
    },
    async (request) =>
      catalog.updateProduct(
        idParams.parse(request.params).id,
        productUpdateSchema.parse(request.body),
      ),
  );
  app.delete(
    '/api/v1/admin/products/:id',
    {
      schema: {
        params: json(idParams),
        body: json(versionSchema),
        response: response(z.object({ archived: z.literal(true) })),
      },
    },
    async (request) => {
      await catalog.archiveProduct(
        idParams.parse(request.params).id,
        versionSchema.parse(request.body).expectedVersion,
      );
      return { archived: true as const };
    },
  );
  app.get(
    '/api/v1/admin/categories',
    { schema: { response: response(z.array(categorySchema)) } },
    async () => catalog.listCategories(true),
  );
  app.post(
    '/api/v1/admin/categories',
    {
      schema: {
        body: json(categoryInputSchema),
        response: response(categorySchema, 201),
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(
          await catalog.createCategory(categoryInputSchema.parse(request.body)),
        ),
  );
  app.put(
    '/api/v1/admin/categories/:id',
    {
      schema: {
        params: json(idParams),
        body: json(categoryUpdateSchema),
        response: response(categorySchema),
      },
    },
    async (request) =>
      catalog.updateCategory(
        idParams.parse(request.params).id,
        categoryUpdateSchema.parse(request.body),
      ),
  );

  app.addContentTypeParser(
    ['image/png', 'image/jpeg', 'image/webp'],
    { parseAs: 'buffer', bodyLimit: 2 * 1024 * 1024 },
    (_request, body, done) => done(null, body),
  );
  app.post(
    '/api/v1/admin/media',
    {
      bodyLimit: 2 * 1024 * 1024,
      schema: {
        response: response(
          z.object({ key: z.string(), contentType: z.string() }),
          201,
        ),
      },
    },
    async (request, reply) => {
      if (
        !Buffer.isBuffer(request.body) ||
        !['image/png', 'image/jpeg', 'image/webp'].includes(
          request.headers['content-type'] ?? '',
        )
      )
        throw new ApplicationError(
          'VALIDATION',
          'Upload a PNG, JPEG or WebP image up to 2 MB.',
        );
      let data: Buffer;
      try {
        data = await sharp(request.body, {
          limitInputPixels: 16_000_000,
          animated: false,
        })
          .rotate()
          .resize({
            width: 1600,
            height: 1600,
            fit: 'inside',
            withoutEnlargement: true,
          })
          .webp({ quality: 85 })
          .toBuffer();
      } catch {
        throw new ApplicationError(
          'VALIDATION',
          'The uploaded file is not a supported image.',
        );
      }
      return reply.code(201).send(await storage.put(data, 'webp'));
    },
  );
  app.get(
    '/api/v1/media/:key',
    { schema: { params: json(z.object({ key: z.string().max(100) })) } },
    async (request, reply) => {
      const object = await storage.read(
        (request.params as { key: string }).key,
      );
      if (!object) throw new ApplicationError('NOT_FOUND', 'Image not found.');
      reply
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Security-Policy', "default-src 'none'; sandbox")
        .header('Cache-Control', 'public, max-age=31536000, immutable')
        .type(object.contentType);
      return reply.send(Buffer.from(object.data));
    },
  );
}
