import Link from 'next/link';
import { redirect } from 'next/navigation';
import { sessionResponseSchema } from '@saithoon/contracts';
import { serverApi } from '../../lib/api';
import { SignOut } from '../../components/sign-out';
export const metadata = { title: 'Your account', robots: { index: false } };
export default async function Account() {
  const { user } = await serverApi(
    '/api/v1/session',
    sessionResponseSchema,
    true,
  );
  if (!user) redirect('/sign-in');
  return (
    <section className="auth-card">
      <p className="eyebrow">Your account</p>
      <h1>Hello, {user.name}.</h1>
      <p>{user.email}</p>
      <p className="form-success">Email verified</p>
      <div className="stack-actions">
        <Link className="button" href="/orders">
          Your orders
        </Link>
        {user.role === 'admin' && (
          <Link className="button" href="/admin">
            Manage the store
          </Link>
        )}
        <Link href="/catalog">Explore the collection</Link>
        <SignOut />
      </div>
    </section>
  );
}
