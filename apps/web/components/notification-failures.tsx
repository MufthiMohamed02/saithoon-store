'use client';
import { useState } from 'react';
import Link from 'next/link';
import { clientApi } from '../lib/client-api';
export type FailedNotification = {
  id: string;
  orderId: string;
  attempts: number;
  lastError: string | null;
};
export function NotificationFailures({
  initial,
}: {
  initial: FailedNotification[];
}) {
  const [rows, setRows] = useState(initial),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function retry(id: string) {
    setBusy(true);
    setError('');
    try {
      await clientApi(`/api/v1/admin/notifications/${id}/retry`, {
        method: 'POST',
        body: '{}',
      });
      setRows(
        await clientApi<FailedNotification[]>(
          '/api/v1/admin/notifications/failed',
        ),
      );
    } catch {
      setError('Unable to queue this notification. Try again.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {rows.length === 0 && (
        <p className="panel">No notifications need manual retry.</p>
      )}
      {rows.map((row) => (
        <article className="panel order-card" key={row.id}>
          <div>
            <Link href={`/admin/orders/${row.orderId}`}>
              Order {row.orderId.slice(0, 8)}
            </Link>
            <p>
              {row.attempts} failed attempts · {row.lastError}
            </p>
          </div>
          <button
            className="button secondary"
            disabled={busy}
            onClick={() => void retry(row.id)}
          >
            Retry notification
          </button>
        </article>
      ))}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
