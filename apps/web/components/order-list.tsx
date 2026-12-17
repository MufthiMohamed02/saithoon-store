import Link from 'next/link';
import type { OrderList } from '@saithoon/contracts';
import { formatInr } from '@saithoon/shared-kernel';
export function OrderListView({
  data,
  admin = false,
  status = '',
}: {
  data: OrderList;
  admin?: boolean;
  status?: string;
}) {
  const base = admin ? '/admin/orders' : '/orders';
  const query = (page: number) =>
    `${base}?${new URLSearchParams({ page: String(page), ...(status ? { status } : {}) })}`;
  return (
    <>
      {data.items.length === 0 ? (
        <div className="panel">
          <h2>No orders here yet</h2>
          <p>
            {admin
              ? 'New orders will appear here.'
              : 'Place a demo order or sign in with the account used at checkout.'}
          </p>
          <Link href="/catalog">Browse the collection</Link>
        </div>
      ) : (
        <div className="order-list">
          {data.items.map((order) => (
            <article className="panel order-card" key={order.id}>
              <div>
                <p className="eyebrow">
                  {new Date(order.createdAt).toLocaleDateString('en-IN', {
                    timeZone: 'Asia/Kolkata',
                  })}
                </p>
                <h2>
                  <Link href={`${base}/${order.id}`}>
                    Order {order.id.slice(0, 8)}
                  </Link>
                </h2>
                <p>
                  {order.lines
                    .map((line) => `${line.title} × ${line.quantity}`)
                    .join(', ')}
                </p>
                <p className="small">
                  {order.paymentMethod === 'cod'
                    ? 'Cash on delivery'
                    : 'Mock payment'}{' '}
                  · {order.paymentStatus.replaceAll('_', ' ')}
                </p>
              </div>
              <div>
                <strong>{formatInr(order.totals.totalPaise)}</strong>
                <p className="status-pill">{order.fulfillmentStatus}</p>
              </div>
            </article>
          ))}
        </div>
      )}
      <nav className="pagination" aria-label="Order pages">
        {data.page > 1 && <Link href={query(data.page - 1)}>Previous</Link>}
        <span>Page {data.page}</span>
        {data.hasMore && <Link href={query(data.page + 1)}>Next</Link>}
      </nav>
    </>
  );
}
