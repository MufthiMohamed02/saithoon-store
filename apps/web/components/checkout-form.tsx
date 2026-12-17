'use client';
import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { addressSchema } from '@saithoon/contracts';
import type { Cart, Quote, CheckoutRequest, Order } from '@saithoon/contracts';
import { formatInr } from '@saithoon/shared-kernel';
import { clientApi } from '../lib/client-api';
import { PurchaseTotals } from './purchase-totals';
export function CheckoutForm({
  cart,
  enabled,
  taxPolicy,
}: {
  cart: Cart;
  enabled: boolean;
  taxPolicy: string;
}) {
  const router = useRouter(),
    [quote, setQuote] = useState<Quote | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [method, setMethod] = useState<'cod' | 'mock'>('cod'),
    [scenario, setScenario] = useState<'success' | 'failure' | 'delay'>(
      'success',
    );
  const formRef = useRef<HTMLFormElement>(null),
    [pending, setPending] = useState<{
      key: string;
      body: CheckoutRequest;
    } | null>(null);
  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setPending(null);
    const data = new FormData(event.currentTarget),
      parsed = addressSchema.safeParse(
        Object.fromEntries(
          [
            'name',
            'email',
            'phone',
            'line1',
            'line2',
            'city',
            'state',
            'pincode',
          ].map((key) => [key, String(data.get(key) ?? '')]),
        ),
      );
    if (!parsed.success) {
      setError(
        'Check your address, email, ten-digit mobile number and six-digit pincode.',
      );
      setBusy(false);
      return;
    }
    try {
      setQuote(
        await clientApi<Quote>('/api/v1/checkout/quote', {
          method: 'POST',
          body: JSON.stringify({
            address: parsed.data,
            couponCode: String(data.get('couponCode') ?? '').trim() || null,
          }),
        }),
      );
    } catch (error) {
      setQuote(null);
      setError(
        error instanceof Error ? error.message : 'Unable to quote your order.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function place() {
    if (!quote || !formRef.current) return;
    setBusy(true);
    setError('');
    try {
      let attempt = pending;
      if (!attempt) {
        const data = new FormData(formRef.current),
          address = addressSchema.parse(
            Object.fromEntries(
              [
                'name',
                'email',
                'phone',
                'line1',
                'line2',
                'city',
                'state',
                'pincode',
              ].map((key) => [key, String(data.get(key) ?? '')]),
            ),
          );
        attempt = {
          key: crypto.randomUUID(),
          body: {
            address,
            couponCode: quote.couponCode,
            cartVersion: quote.cartVersion,
            quoteHash: quote.quoteHash,
            paymentMethod: method,
            ...(method === 'mock' ? { mockScenario: scenario } : {}),
          },
        };
        setPending(attempt);
      }
      const result = await clientApi<Order>('/api/v1/checkout', {
        method: 'POST',
        headers: { 'Idempotency-Key': attempt.key },
        body: JSON.stringify(attempt.body),
      });
      router.push(`/orders/${result.id}`);
      router.refresh();
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : 'Unable to confirm your order. Retry uses the same request.',
      );
    } finally {
      setBusy(false);
    }
  }
  if (!enabled)
    return (
      <div className="panel">
        <h1>Checkout is paused</h1>
        <p>Please return when local checkout is enabled.</p>
        <Link href="/cart">Back to cart</Link>
      </div>
    );
  if (!cart.lines.length)
    return (
      <div className="panel">
        <h1>Your cart is empty</h1>
        <Link className="button" href="/catalog">
          Browse the collection
        </Link>
      </div>
    );
  return (
    <>
      <p className="eyebrow">One last step</p>
      <h1>Checkout</h1>
      <p className="muted">
        Local demo checkout. Use fictional details; no real payment or delivery
        takes place.
      </p>
      <div className="purchase-grid">
        <form
          ref={formRef}
          onSubmit={(event) => void review(event)}
          onChange={() => {
            if (quote) {
              setQuote(null);
              setPending(null);
            }
          }}
          className="panel checkout-address"
        >
          <h2>Delivery details</h2>
          <fieldset disabled={busy}>
            <div className="form-grid">
              <label>
                Name
                <input
                  name="name"
                  autoComplete="name"
                  minLength={2}
                  maxLength={100}
                  required
                />
              </label>
              <label>
                Email
                <input
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                />
              </label>
              <label>
                Mobile number
                <input
                  name="phone"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  pattern="[6-9][0-9]{9}"
                  placeholder="10 digits"
                  required
                />
              </label>
              <label>
                Pincode
                <input
                  name="pincode"
                  inputMode="numeric"
                  autoComplete="postal-code"
                  pattern="[1-9][0-9]{5}"
                  required
                />
              </label>
              <label className="full-width">
                Address
                <input
                  name="line1"
                  autoComplete="address-line1"
                  minLength={3}
                  maxLength={200}
                  required
                />
              </label>
              <label className="full-width">
                Address line 2 (optional)
                <input
                  name="line2"
                  autoComplete="address-line2"
                  maxLength={200}
                />
              </label>
              <label>
                City
                <input
                  name="city"
                  autoComplete="address-level2"
                  minLength={2}
                  required
                />
              </label>
              <label>
                State
                <input
                  name="state"
                  autoComplete="address-level1"
                  minLength={2}
                  required
                />
              </label>
              <label className="full-width">
                Coupon (optional)
                <input
                  name="couponCode"
                  maxLength={40}
                  autoComplete="off"
                  placeholder="Try DEMO10"
                />
              </label>
            </div>
            <button className="button" disabled={busy}>
              {busy ? 'Checking…' : 'Review delivery & total'}
            </button>
          </fieldset>
          <p className="small muted">
            India only. Delivery availability is checked by pincode.
          </p>
        </form>
        <aside className="panel purchase-summary">
          <h2>Your order</h2>
          <ul className="order-lines">
            {(quote?.lines ?? cart.lines).map((line) => (
              <li key={line.variantId}>
                <span>
                  {line.title}
                  <small>
                    {line.label} × {line.quantity}
                  </small>
                </span>
                {'totalPaise' in line && (
                  <strong>{formatInr(line.totalPaise)}</strong>
                )}
              </li>
            ))}
          </ul>
          {quote ? (
            <>
              <PurchaseTotals totals={quote.totals} />
              <p className="small muted">
                {quote.shippingLabel}
                <br />
                {quote.taxPolicy}
              </p>
              <fieldset
                disabled={busy || pending !== null}
                className="payment-choices"
              >
                <legend>Payment for this demo</legend>
                <label>
                  <input
                    type="radio"
                    checked={method === 'cod'}
                    onChange={() => setMethod('cod')}
                  />{' '}
                  Cash on delivery (demo)
                </label>
                <label>
                  <input
                    type="radio"
                    checked={method === 'mock'}
                    onChange={() => setMethod('mock')}
                  />{' '}
                  Simulated online payment
                </label>
                {method === 'mock' && (
                  <label>
                    Simulation result
                    <select
                      value={scenario}
                      onChange={(event) =>
                        setScenario(event.target.value as typeof scenario)
                      }
                    >
                      <option value="success">Success</option>
                      <option value="failure">Declined</option>
                      <option value="delay">Delayed confirmation</option>
                    </select>
                  </label>
                )}
              </fieldset>
              <button
                className="button"
                disabled={busy}
                onClick={() => void place()}
              >
                {busy
                  ? 'Placing order…'
                  : pending
                    ? 'Retry same checkout'
                    : `Place demo order · ${formatInr(quote.totals.totalPaise)}`}
              </button>
            </>
          ) : (
            <p>Enter your delivery details to review the final total.</p>
          )}
          {!quote && <p className="small muted">{taxPolicy}</p>}
          <Link href="/cart">Edit your cart</Link>
        </aside>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
