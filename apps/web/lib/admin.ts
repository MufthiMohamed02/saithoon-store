import { sessionResponseSchema } from '@saithoon/contracts';
import { redirect } from 'next/navigation';
import { serverApi } from './api';
export async function requireAdminPage() {
  const { user } = await serverApi(
    '/api/v1/session',
    sessionResponseSchema,
    true,
  );
  if (!user) redirect('/sign-in');
  if (user.role !== 'admin') redirect('/account');
  return user;
}
