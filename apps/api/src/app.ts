import Fastify from 'fastify';
import type { ApiEnvironment } from '@saithoon/config';
import { healthJsonSchema, readinessJsonSchema } from '@saithoon/contracts';
import type { DatabaseHealth } from '@saithoon/database';
import swagger from '@fastify/swagger';
import { registerCatalogRoutes } from './catalog-routes.js';
import type { CommerceDependencies } from './catalog-routes.js';
import { registerPurchaseRoutes } from './purchase-routes.js';
import type { PurchaseDependencies } from './purchase-routes.js';
import { registerOperationsRoutes } from './operations-routes.js';
import type { OperationsDependencies } from './operations-routes.js';

export function buildApp(options: {
  database: DatabaseHealth;
  logLevel: ApiEnvironment['LOG_LEVEL'];
  commerce?: CommerceDependencies;
  purchase?: PurchaseDependencies;
  operations?: OperationsDependencies;
}) {
  const app = Fastify({
    logger: {
      level: options.logLevel,
      redact: [
        'req.headers.authorization',
        'req.headers.cookie',
        'res.headers["set-cookie"]',
      ],
      serializers: {
        req: (request) => ({
          method: request.method,
          url: String(request.url).split('?')[0] ?? '/',
          hostname: request.hostname,
          remoteAddress: request.ip,
        }),
      },
    },
    requestTimeout: 10_000,
    connectionTimeout: 10_000,
    forceCloseConnections: 'idle',
    return503OnClosing: true,
    bodyLimit: 128 * 1024,
    ajv: {
      customOptions: {
        removeAdditional: false,
        coerceTypes: false,
        useDefaults: false,
      },
    },
  });

  if (options.commerce) {
    app.register(swagger, {
      openapi: { info: { title: 'Saithoon.store API', version: '1.0.0' } },
    });
    app.register(async (scope) => {
      await registerCatalogRoutes(scope, options.commerce!);
      if (options.operations)
        await registerOperationsRoutes(
          scope,
          options.commerce!,
          options.operations,
        );
      if (options.purchase)
        await registerPurchaseRoutes(
          scope,
          options.commerce!,
          options.purchase,
        );
      scope.get('/api/v1/openapi.json', { schema: { hide: true } }, async () =>
        app.swagger(),
      );
    });
  }

  app.addHook('onClose', async () => options.database.close());

  app.get(
    '/health',
    { schema: { response: { 200: healthJsonSchema } } },
    async (_request, reply) => {
      reply.header('Cache-Control', 'no-store');
      return { status: 'ok', service: 'api' };
    },
  );

  app.get(
    '/ready',
    {
      schema: {
        response: { 200: readinessJsonSchema, 503: readinessJsonSchema },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      try {
        await options.database.check();
        return { status: 'ready', service: 'api', database: 'up' };
      } catch {
        // Connection errors may contain passwords/hosts; expose only a stable status.
        request.log.warn(
          { code: 'DATABASE_UNAVAILABLE' },
          'Readiness check failed',
        );
        return reply
          .code(503)
          .send({ status: 'not_ready', service: 'api', database: 'down' });
      }
    },
  );

  return app;
}
