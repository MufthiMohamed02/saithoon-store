import { healthSchema } from '@saithoon/contracts';

export const dynamic = 'force-dynamic';

export function GET(): Response {
  return Response.json(healthSchema.parse({ status: 'ok', service: 'web' }), {
    headers: { 'Cache-Control': 'no-store' },
  });
}
