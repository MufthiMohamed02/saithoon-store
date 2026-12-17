'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { SessionUser } from '@saithoon/contracts';
import { clientApi } from '../lib/client-api';

export function AccountNav() {
  const pathname = usePathname();
  const [user, setUser] = useState<SessionUser | null>(null);
  useEffect(() => {
    let active = true;
    void clientApi<{ user: SessionUser | null }>('/api/v1/session')
      .then((data) => {
        if (active) setUser(data.user);
        if (data.user)
          void clientApi('/api/v1/cart/merge', { method: 'POST', body: '{}' })
            .then(() => window.dispatchEvent(new Event('cart-updated')))
            .catch(() => {});
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [pathname]);
  return (
    <Link className="account-link" href={user ? '/account' : '/sign-in'}>
      {user ? 'My account' : 'Sign in'} <span aria-hidden="true">↗</span>
    </Link>
  );
}
