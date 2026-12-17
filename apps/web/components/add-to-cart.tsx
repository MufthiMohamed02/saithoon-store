'use client';
import { useState } from 'react';
import Link from 'next/link';
import type { Cart } from '@saithoon/contracts';
import { clientApi } from '../lib/client-api';
export function AddToCart({
  variantId,
  available,
}: {
  variantId: string;
  available: boolean;
}) {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [error, setError] = useState('');
  async function add() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const cart = await clientApi<Cart>('/api/v1/cart'),
        quantity =
          (cart.lines.find((line) => line.variantId === variantId)?.quantity ??
            0) + 1;
      await clientApi<Cart>('/api/v1/cart/items', {
        method: 'POST',
        body: JSON.stringify({
          variantId,
          quantity,
          expectedVersion: cart.version,
        }),
      });
      setMessage('Added to your cart.');
      window.dispatchEvent(new Event('cart-updated'));
    } catch (error) {
      setError(
        error instanceof Error ? error.message : 'Unable to add this item.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="stack-actions">
      <button
        className="button"
        disabled={!available || busy}
        onClick={() => void add()}
      >
        {busy ? 'Adding…' : available ? 'Add to cart' : 'Currently unavailable'}
      </button>
      <p aria-live="polite">
        {message} {message && <Link href="/cart">View cart →</Link>}
      </p>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
