import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { getWebEnvironment } from '@saithoon/config';
import { AccountNav } from '../components/account-nav';
import './globals.css';

const env = getWebEnvironment();
export const metadata: Metadata = {
  metadataBase: new URL(env.PUBLIC_SITE_URL),
  title: {
    default: 'Saithoon.store | Everyday favourites',
    template: '%s | Saithoon.store',
  },
  description:
    'Explore savoury snacks, sweet favourites and pantry essentials from Saithoon.store.',
  robots: { index: env.APP_ENV === 'production', follow: true },
};
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a href="#main-content" className="skip-link">
          Skip to content
        </a>
        <div className="announcement">
          A little goodness, every day <span>·</span> Explore our demo
          collection
        </div>
        <header className="site-header">
          <Link href="/" className="brand">
            Saithoon<span>.store</span>
          </Link>
          <nav aria-label="Main navigation">
            <Link href="/catalog">The collection</Link>
            <Link href="/categories/snacks">Snacks</Link>
            <Link href="/categories/pantry">Pantry</Link>
            <Link href="/cart">Cart</Link>
          </nav>
          <AccountNav />
        </header>
        <main id="main-content">{children}</main>
        <footer className="site-footer">
          <div>
            <Link className="brand" href="/">
              Saithoon<span>.store</span>
            </Link>
            <p>
              For the familiar moments.
              <br />
              For the everyday favourites.
            </p>
          </div>
          <div>
            <p className="eyebrow">Explore</p>
            <Link href="/catalog">The collection</Link>
            <Link href="/account">Your account</Link>
            <Link href="/orders">Your orders</Link>
            <Link href="/policies">Demo store policies</Link>
          </div>
          <p className="footer-note">
            Local demo store. Product imagery, ingredients and labels are
            illustrative.
            <br />
            Demo checkout only. No real payments or delivery.
          </p>
        </footer>
      </body>
    </html>
  );
}
