'use client';
import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import Link from 'next/link';
import { inventorySnapshotSchema } from '@saithoon/contracts';
import type { InventorySnapshot } from '@saithoon/contracts';
import { clientApi } from '../lib/client-api';
type Pending = { path: string; method: string; body: unknown; key: string };
export function InventoryEditor({
  initial,
  sku,
  title,
  label,
  food,
}: {
  initial: InventorySnapshot;
  sku: string;
  title: string;
  label: string;
  food: boolean;
}) {
  const [stock, setStock] = useState(initial),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [tracked, setTracked] = useState(food || initial.tracked === true);
  const pending = useRef<Pending | null>(null);
  const base = `/api/v1/admin/inventory/${stock.variantId}`;
  async function send(attempt: Pending) {
    pending.current = attempt;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const next = inventorySnapshotSchema.parse(
        await clientApi(attempt.path, {
          method: attempt.method,
          headers: { 'Idempotency-Key': attempt.key },
          body: JSON.stringify(attempt.body),
        }),
      );
      setStock(next);
      setTracked(next.tracked === true);
      pending.current = null;
      setNotice('Stock update saved.');
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : 'Unable to save this stock update.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function refresh() {
    setBusy(true);
    setError('');
    try {
      const next = inventorySnapshotSchema.parse(await clientApi(base));
      setStock(next);
      setTracked(next.tracked === true || food);
      pending.current = null;
      setNotice('Stock refreshed.');
    } catch {
      setError('Unable to refresh stock.');
    } finally {
      setBusy(false);
    }
  }
  function submit(
    event: FormEvent<HTMLFormElement>,
    kind: 'receipt' | 'adjustment' | 'lot',
  ) {
    event.preventDefault();
    if (pending.current || busy) return;
    const form = new FormData(event.currentTarget),
      reason = String(form.get('reason') ?? '');
    try {
      const body =
        kind === 'receipt'
          ? {
              variantId: stock.variantId,
              sku,
              quantity: Number(form.get('quantity')),
              reason,
              lot: tracked
                ? {
                    batchCode: String(form.get('batchCode')),
                    expiresAt: new Date(
                      String(form.get('expiresAt')),
                    ).toISOString(),
                  }
                : null,
            }
          : kind === 'adjustment'
            ? {
                expectedVersion: stock.version,
                lotId: stock.tracked ? String(form.get('lotId')) : null,
                quantityDelta: Number(form.get('quantityDelta')),
                reason,
              }
            : {
                expectedVersion: stock.version,
                sellable: form.get('sellable') === 'true',
                reason,
              };
      void send({
        path:
          kind === 'receipt'
            ? '/api/v1/admin/inventory/receipts'
            : kind === 'adjustment'
              ? `${base}/adjustments`
              : `${base}/lots/${String(form.get('lotId'))}`,
        method: kind === 'lot' ? 'PATCH' : 'POST',
        body,
        key: crypto.randomUUID(),
      });
    } catch {
      setError('Check the supplied quantities, batch and expiry date.');
    }
  }
  const disabled = busy || pending.current !== null;
  function batchSelect() {
    return (
      <label>
        Batch
        <select name="lotId" required defaultValue={stock.lots[0]?.id}>
          {stock.lots.map((lot) => (
            <option value={lot.id} key={lot.id}>
              {lot.batchCode} · {lot.onHand} on hand / {lot.reserved} reserved
            </option>
          ))}
        </select>
      </label>
    );
  }
  function reasonField() {
    return (
      <label>
        Reason
        <input
          name="reason"
          required
          minLength={3}
          maxLength={300}
          placeholder="Receipt reference or reason for change"
        />
      </label>
    );
  }
  return (
    <>
      <p className="eyebrow">Variant inventory</p>
      <h1>{title}</h1>
      <p>
        {label} · <strong>{sku}</strong>
      </p>
      <dl className="stock-summary">
        <div>
          <dt>On hand</dt>
          <dd data-testid="stock-on-hand">{stock.onHand}</dd>
        </div>
        <div>
          <dt>Reserved</dt>
          <dd data-testid="stock-reserved">{stock.reserved}</dd>
        </div>
        <div>
          <dt>Eligible available</dt>
          <dd>{stock.available}</dd>
        </div>
      </dl>
      {notice && (
        <p role="status" className="form-success">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {pending.current && !busy && (
        <button className="button" onClick={() => void send(pending.current!)}>
          Retry the same stock update
        </button>
      )}
      <button
        className="text-button"
        disabled={busy}
        onClick={() => void refresh()}
      >
        Refresh stock / discard pending update
      </button>
      <div className="operations-forms">
        <form className="panel" onSubmit={(event) => submit(event, 'receipt')}>
          <h2>Receive stock</h2>
          <fieldset disabled={disabled}>
            <label>
              Quantity received
              <input
                type="number"
                name="quantity"
                min={1}
                max={1000000}
                required
                defaultValue={1}
              />
            </label>
            {stock.tracked === null && !food && (
              <label className="inline-check">
                <input
                  type="checkbox"
                  checked={tracked}
                  onChange={(event) => setTracked(event.target.checked)}
                />
                Track batches for this variant
              </label>
            )}
            {tracked && (
              <>
                <label>
                  Batch code
                  <input name="batchCode" maxLength={100} required />
                </label>
                <label>
                  Expiry (local date and time)
                  <input type="datetime-local" name="expiresAt" required />
                </label>
              </>
            )}
            {reasonField()}
            <button className="button">Receive stock</button>
          </fieldset>
        </form>
        {stock.tracked !== null && (
          <form
            className="panel"
            onSubmit={(event) => submit(event, 'adjustment')}
          >
            <h2>Adjust physical count</h2>
            <p className="small">
              Use a signed change, such as −2 for damaged units. Reserved units
              cannot be removed.
            </p>
            <fieldset disabled={disabled}>
              {stock.tracked && batchSelect()}
              <label>
                Quantity change
                <input
                  name="quantityDelta"
                  type="number"
                  min={-1000000}
                  max={1000000}
                  required
                />
              </label>
              {reasonField()}
              <button className="button secondary">Save adjustment</button>
            </fieldset>
          </form>
        )}
        {stock.tracked && (
          <form className="panel" onSubmit={(event) => submit(event, 'lot')}>
            <h2>Batch eligibility</h2>
            <p className="small">
              Blocking a batch prevents checkout and shipment. Existing
              reservations remain held until cancelled or resolved.
            </p>
            <fieldset disabled={disabled}>
              {batchSelect()}
              <label>
                Eligibility
                <select name="sellable">
                  <option value="false">Blocked / not sellable</option>
                  <option value="true">Sellable if unexpired</option>
                </select>
              </label>
              {reasonField()}
              <button className="button secondary">Update eligibility</button>
            </fieldset>
          </form>
        )}
      </div>
      {stock.lots.length > 0 && (
        <>
          <h2>Batches</h2>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Batch</th>
                  <th>Expiry</th>
                  <th>On hand</th>
                  <th>Reserved</th>
                  <th>Eligibility</th>
                </tr>
              </thead>
              <tbody>
                {stock.lots.map((lot) => (
                  <tr key={lot.id}>
                    <td>{lot.batchCode}</td>
                    <td>{new Date(lot.expiresAt).toLocaleString('en-IN')}</td>
                    <td>{lot.onHand}</td>
                    <td>{lot.reserved}</td>
                    <td>
                      {lot.sellable ? 'Sellable if unexpired' : 'Blocked'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <h2>Recent stock audit</h2>
      <p className="small muted">
        Latest 100 movements. Earlier records remain retained.
      </p>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Time</th>
              <th>Action</th>
              <th>Physical Δ</th>
              <th>Reserved Δ</th>
              <th>Reason / actor</th>
            </tr>
          </thead>
          <tbody>
            {stock.movements.map((row) => (
              <tr key={row.id}>
                <td>{new Date(row.createdAt).toLocaleString('en-IN')}</td>
                <td>{row.kind}</td>
                <td>{row.onHandDelta}</td>
                <td>{row.reservedDelta}</td>
                <td>
                  {row.reason}
                  <small className="table-sub">{row.actor}</small>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Link href="/admin/inventory">Back to inventory</Link>
    </>
  );
}
