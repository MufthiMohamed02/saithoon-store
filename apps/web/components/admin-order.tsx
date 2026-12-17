'use client';
import { useRef, useState } from 'react';
import Link from 'next/link';
import { orderAuditSchema } from '@saithoon/contracts';
import type { OrderAudit, FulfillmentInput } from '@saithoon/contracts';
import { clientApi } from '../lib/client-api';
import { PurchaseTotals } from './purchase-totals';
export function AdminOrder({ initial }: { initial: OrderAudit }) {
  const [data, setData] = useState(initial),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [collected, setCollected] = useState(false);
  const pending = useRef<{ key: string; input: FulfillmentInput } | null>(null);
  const order = data.order;
  async function refresh() {
    const next = orderAuditSchema.parse(
      await clientApi(`/api/v1/admin/orders/${order.id}`),
    );
    setData(next);
    pending.current = null;
    setCollected(false);
  }
  async function update(status: FulfillmentInput['status']) {
    setBusy(true);
    setError('');
    pending.current ??= {
      key: crypto.randomUUID(),
      input: {
        status,
        expectedVersion: order.version,
        confirmCodCollected: status === 'delivered' && collected,
      },
    };
    try {
      await clientApi(`/api/v1/admin/orders/${order.id}/status`, {
        method: 'PATCH',
        headers: { 'Idempotency-Key': pending.current.key },
        body: JSON.stringify(pending.current.input),
      });
      await refresh();
    } catch (error) {
      setError(
        error instanceof Error ? error.message : 'Order could not be updated.',
      );
    } finally {
      setBusy(false);
    }
  }
  const next = { pending: 'packed', packed: 'shipped', shipped: 'delivered' }[
    order.fulfillmentStatus as 'pending' | 'packed' | 'shipped'
  ] as FulfillmentInput['status'] | undefined;
  const canAdvance = ['cod_pending', 'paid'].includes(order.paymentStatus);
  return (
    <>
      <p className="eyebrow">Order operations</p>
      <h1>Order {order.id.slice(0, 8)}</h1>
      <p className="order-reference">{order.id}</p>
      <div className="purchase-grid">
        <section className="panel">
          <h2>
            Fulfillment:{' '}
            <span data-testid="admin-fulfillment">
              {order.fulfillmentStatus}
            </span>
          </h2>
          <p>
            Payment: {order.paymentStatus.replaceAll('_', ' ')} · Version{' '}
            {order.version}
          </p>
          <p>
            Local demo only. Packing does not deduct physical stock; shipping
            does.
          </p>
          <div className="stack-actions">
            {next === 'delivered' && order.paymentMethod === 'cod' && (
              <label className="inline-check">
                <input
                  type="checkbox"
                  checked={collected}
                  onChange={(event) => setCollected(event.target.checked)}
                  disabled={busy}
                />
                Demo COD amount collected
              </label>
            )}
            {next && canAdvance && (
              <button
                className="button"
                disabled={
                  busy ||
                  pending.current !== null ||
                  (next === 'delivered' &&
                    order.paymentMethod === 'cod' &&
                    !collected)
                }
                onClick={() => void update(next)}
              >
                Mark {next}
              </button>
            )}
            {['pending', 'packed'].includes(order.fulfillmentStatus) &&
              ['pending', 'cod_pending'].includes(order.paymentStatus) && (
                <button
                  className="button secondary"
                  disabled={busy || pending.current !== null}
                  onClick={() => void update('cancelled')}
                >
                  Cancel unshipped order
                </button>
              )}
            {pending.current && !busy && (
              <button
                className="button"
                onClick={() => void update(pending.current!.input.status)}
              >
                Retry pending action
              </button>
            )}
            <button
              className="text-button"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void refresh()
                  .catch(() => setError('Could not refresh this order.'))
                  .finally(() => setBusy(false));
              }}
            >
              Refresh order / discard pending action
            </button>
          </div>
          {pending.current && error && (
            <p>
              Retry keeps the same action. Refresh before choosing a different
              action.
            </p>
          )}
          {error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
          <h2>Items</h2>
          <ul className="order-lines">
            {order.lines.map((line) => (
              <li key={line.variantId}>
                <span>
                  {line.title} · {line.label}
                  <small>{line.sku}</small>
                </span>
                <strong>× {line.quantity}</strong>
              </li>
            ))}
          </ul>
          <h2>Delivery address</h2>
          <address>
            {order.address.name}
            <br />
            {order.address.line1}
            <br />
            {order.address.line2 && (
              <>
                {order.address.line2}
                <br />
              </>
            )}
            {order.address.city}, {order.address.state} {order.address.pincode}
            <br />
            {order.address.phone}
          </address>
        </section>
        <aside className="panel">
          <PurchaseTotals totals={order.totals} />
          <p className="small muted">{order.taxPolicy}</p>
          <h2>Audit history</h2>
          <ol className="audit-list">
            {data.events.map((event) => (
              <li key={event.id}>
                <strong>{event.type.replaceAll('.', ' ')}</strong>
                <small>
                  {event.createdAt} · {event.actor}
                </small>
              </li>
            ))}
          </ol>
        </aside>
      </div>
      <Link href="/admin/orders">Back to orders</Link>
    </>
  );
}
