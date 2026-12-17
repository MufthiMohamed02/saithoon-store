'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { clientApi } from '../lib/client-api';
export function SignOut() {
  const router = useRouter();
  const [error, setError] = useState('');
  return (
    <>
      <button
        className="button secondary"
        onClick={async () => {
          try {
            await clientApi('/api/auth/sign-out', {
              method: 'POST',
              body: '{}',
            });
            router.push('/sign-in');
            router.refresh();
          } catch {
            setError('Unable to sign out. Please retry.');
          }
        }}
      >
        Sign out
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
