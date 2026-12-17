import { z } from 'zod';
export * from './catalog.js';
export * from './purchase.js';
export * from './operations.js';

export const healthSchema = z.object({
  status: z.literal('ok'),
  service: z.enum(['api', 'web']),
});

export const readinessSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ready'),
    service: z.literal('api'),
    database: z.literal('up'),
  }),
  z.object({
    status: z.literal('not_ready'),
    service: z.literal('api'),
    database: z.literal('down'),
  }),
]);

export const healthJsonSchema = z.toJSONSchema(healthSchema, {
  target: 'draft-7',
});
export const readinessJsonSchema = z.toJSONSchema(readinessSchema, {
  target: 'draft-7',
});
