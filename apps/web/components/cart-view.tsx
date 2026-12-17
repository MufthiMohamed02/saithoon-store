'use client';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import Link from 'next/link';
import type { Cart } from '@saithoon/contracts';
import { formatInr } from '@saithoon/shared-kernel';
import { clientApi } from '../lib/client-api';
export function CartView({ initial }: { initial: Cart }) {
  const [cart, setCart] = useState(initial),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    const reload = () => {
      void clientApi<Cart>('/api/v1/cart')
        .then(setCart)
        .catch(() => {});
    };
    window.addEventListener('cart-updated', reload);
    return () => window.removeEventListener('cart-updated', reload);
  }, []);
  async function update(variantId: string, quantity: number) {
    setBusy(true);
    setError('');
    try {
      setCart(
        await clientApi<Cart>('/api/v1/cart/items', {
          method: 'POST',
          body: JSON.stringify({
            variantId,
            quantity,
            expectedVersion: cart.version,
          }),
        }),
      );
    } catch (error) {
      setError(
        error instanceof Error ? error.message : 'Unable to update your cart.',
      );
      setCart(await clientApi<Cart>('/api/v1/cart'));
    } finally {
      setBusy(false);
    }
  }
  function submit(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    void update(id, Number(new FormData(event.currentTarget).get('quantity')));
  }
  return (
    <>
      <div className="section-heading">
        <div>
          <p className="eyebrow">Your everyday favourites</p>
          <h1>Your cart</h1>
        </div>
        <Link href="/catalog">Keep browsing →</Link>
      </div>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {!cart.lines.length ? (
        <div className="panel">
          <h2>A little room for something good.</h2>
          <p>Your cart is empty.</p>
          <Link className="button" href="/catalog">
            Explore the collection
          </Link>
        </div>
      ) : (
        <div className="purchase-grid">
          <div className="cart-lines">
            {cart.lines.map((line) => (
              <article className="cart-line" key={line.variantId}>
                <div>
                  <h2>
                    {line.slug ? (
                      <Link href={`/products/${line.slug}`}>{line.title}</Link>
                    ) : (
                      line.title
                    )}
                  </h2>
                  <p>{line.label}</p>
                  <p>
                    {line.unitPricePaise !== null
                      ? formatInr(line.unitPricePaise)
                      : 'Unavailable'}{' '}
                    <span className="muted small">each</span>
                  </p>
                  {(!line.purchasable ||
                    line.availableQuantity < line.quantity) && (
                    <p className="form-error">
                      {line.availableQuantity} currently available. Update or
                      remove this item.
                    </p>
                  )}
                </div>
                <form
                  onSubmit={(event) => submit(event, line.variantId)}
                  className="quantity-form"
                >
                  <label htmlFor={`qty-${line.variantId}`}>Quantity</label>
                  <input
                    key={`${line.variantId}-${cart.version}`}
                    id={`qty-${line.variantId}`}
                    name="quantity"
                    type="number"
                    min="1"
                    max="99"
                    defaultValue={line.quantity}
                    required
                  />
                  <button className="button button-small" disabled={busy}>
                    Update
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    onClick={() => void update(line.variantId, 0)}
                  >
                    Remove
                  </button>
                </form>
              </article>
            ))}
          </div>
          <aside className="panel purchase-summary">
            <h2>Ready to try it?</h2>
            <p>
              Delivery and your final total are confirmed at checkout. Items in
              a cart are not reserved.
            </p>
            <Link className="button" href="/checkout">
              Continue to checkout →
            </Link>
            <p className="small muted">
              Local demo only. No real payment or delivery.
            </p>
          </aside>
        </div>
      )}
    </>
  );
}
