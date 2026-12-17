import { cookies } from 'next/headers';
import { getWebEnvironment } from '@saithoon/config';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function serverApi<T>(
  path: string,
  schema: { parse(value: unknown): T },
  authenticated = false,
): Promise<T> {
  const response = await fetch(
    `${getWebEnvironment().API_INTERNAL_URL}${path}`,
    {
      cache: 'no-store',
      headers: authenticated ? { cookie: (await cookies()).toString() } : {},
      signal: AbortSignal.timeout(8000),
    },
  );
  if (!response.ok)
    throw new ApiError(
      response.status,
      response.status === 404
        ? 'Not found'
        : 'The store is temporarily unavailable. Please try again.',
    );
  return schema.parse(await response.json());
}
