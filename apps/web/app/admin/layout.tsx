import type { ReactNode } from 'react';
import Link from 'next/link';
import { requireAdminPage } from '../../lib/admin';
export const metadata = {
  title: 'Store administration',
  robots: { index: false, follow: false },
};
export default async function AdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  await requireAdminPage();
  return (
    <div className="admin-wrap">
      <nav className="admin-nav" aria-label="Administration">
        <strong>Store studio</strong>
        <Link href="/admin">Products</Link>
        <Link href="/admin/categories">Categories</Link>
        <Link href="/admin/inventory">Inventory</Link>
        <Link href="/admin/orders">Orders</Link>
        <Link href="/admin/notifications">Notifications</Link>
        <Link href="/catalog">View storefront ↗</Link>
      </nav>
      {children}
    </div>
  );
}
