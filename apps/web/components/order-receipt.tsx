'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import type { Order } from '@saithoon/contracts';
import { orderSchema } from '@saithoon/contracts';
import { formatInr } from '@saithoon/shared-kernel';
import { clientApi } from '../lib/client-api';
import { PurchaseTotals } from './purchase-totals';
const statusText = {
  cod_pending: 'Demo order received',
  pending: 'Waiting for payment confirmation',
  paid: 'Demo payment confirmed',
  failed: 'Demo payment declined',
  expired: 'Payment reservation expired',
  cancelled: 'Order cancelled',
};
export function OrderReceipt({ initial }: { initial: Order }) {
  const [order, setOrder] = useState(initial),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    keys = useRef<Partial<Record<'reconcile' | 'cancel', string>>>({});
  const [pollError, setPollError] = useState(''),
    [unavailable, setUnavailable] = useState(false);
  const terminal = ['delivered', 'cancelled'].includes(order.fulfillmentStatus);
  useEffect(() => {
    if (terminal) return;
    let disposed = false,
      timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    async function poll() {
      if (document.visibilityState !== 'hidden') {
        try {
          const result = await fetch(`/api/v1/orders/${initial.id}`, {
            credentials: 'same-origin',
            cache: 'no-store',
            signal: AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(5000),
            ]),
          });
          if (result.status === 401 || result.status === 404) {
            if (!disposed) setUnavailable(true);
            return;
          }
          if (!result.ok) throw new Error('Status unavailable');
          const next = orderSchema.parse(await result.json());
          if (!disposed) {
            setOrder((current) =>
              next.version >= current.version ? next : current,
            );
            setPollError('');
          }
        } catch {
          if (!disposed)
            setPollError(
              'Status updates are temporarily unavailable. Retrying automatically.',
            );
        }
      }
      if (!disposed) timer = setTimeout(() => void poll(), 3000);
    }
    timer = setTimeout(() => void poll(), 3000);
    return () => {
      disposed = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [initial.id, terminal]);
  async function action(name: 'reconcile' | 'cancel') {
    setBusy(true);
    setError('');
    keys.current[name] ??= crypto.randomUUID();
    try {
      const next = orderSchema.parse(
        await clientApi<Order>(`/api/v1/orders/${order.id}/${name}`, {
          method: 'POST',
          headers: { 'Idempotency-Key': keys.current[name]! },
          body: '{}',
        }),
      );
      setOrder((current) => (next.version >= current.version ? next : current));
      delete keys.current[name];
    } catch (error) {
      setError(
        error instanceof Error ? error.message : 'Unable to check this order.',
      );
    } finally {
      setBusy(false);
    }
  }
  if (unavailable)
    return (
      <div role="alert" className="panel">
        <h1>Order access has changed</h1>
        <p>
          Sign in to the account that owns this order, or use its original guest
          browser.
        </p>
        <Link href="/sign-in">Sign in</Link>
      </div>
    );
  return (
    <>
      <p className="eyebrow">Your local demo order</p>
      <h1>{statusText[order.paymentStatus]}</h1>
      <p className="status-pill" role="status" aria-live="polite">
        Fulfillment: <strong>{order.fulfillmentStatus}</strong>
      </p>
      <p className="small muted">
        {terminal
          ? 'This order is complete.'
          : 'Status updates automatically every 3 seconds while this tab is visible.'}
      </p>
      {pollError && (
        <p role="status" className="form-error">
          {pollError}
        </p>
      )}
      <p className="muted">
        Reference <span className="order-reference">{order.id}</span>
      </p>
      <p>
        No real payment or delivery will take place. Keep this page to revisit
        your demo order.
      </p>
      <div className="purchase-grid">
        <div className="panel">
          <h2>Order details</h2>
          <ul className="order-lines">
            {order.lines.map((line) => (
              <li key={line.variantId}>
                <span>
                  {line.title}
                  <small>
                    {line.label} × {line.quantity}
                  </small>
                </span>
                <strong>{formatInr(line.totalPaise)}</strong>
              </li>
            ))}
          </ul>
          <h2>Delivery address</h2>
          <address>
            {order.address.name}
            <br />
            {order.address.line1}
            {order.address.line2 && (
              <>
                <br />
                {order.address.line2}
              </>
            )}
            <br />
            {order.address.city}, {order.address.state} {order.address.pincode}
          </address>
          <p className="small muted">{order.shippingLabel}</p>
        </div>
        <aside className="panel purchase-summary">
          <PurchaseTotals totals={order.totals} />
          <p className="small muted">{order.taxPolicy}</p>
          {order.paymentStatus === 'pending' && (
            <>
              <p>Confirmation is pending. You can check again safely.</p>
              <button
                className="button"
                disabled={busy}
                onClick={() => void action('reconcile')}
              >
                Check payment
              </button>
            </>
          )}
          {['pending', 'cod_pending'].includes(order.paymentStatus) &&
            ['pending', 'packed'].includes(order.fulfillmentStatus) && (
              <button
                className="text-button"
                disabled={busy}
                onClick={() => void action('cancel')}
              >
                Cancel this demo order
              </button>
            )}
          {['failed', 'expired', 'cancelled'].includes(order.paymentStatus) && (
            <p>
              Reserved stock has been released. Add items to your cart to try
              again.
            </p>
          )}
          <Link href="/catalog">Back to the collection →</Link>
          <Link href="/orders">Your order history</Link>
        </aside>
      </div>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </>
  );
}
