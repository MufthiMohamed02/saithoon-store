import { orderListSchema, orderSchema } from '@saithoon/contracts';
import { serverApi } from '../../../lib/api';
import { requireAdminPage } from '../../../lib/admin';
import { OrderListView } from '../../../components/order-list';
export default async function AdminOrders({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; status?: string }>;
}) {
  await requireAdminPage();
  const input = await searchParams,
    page = /^\d+$/.test(input.page ?? '')
      ? Math.max(1, Math.min(10000, Number(input.page)))
      : 1;
  const parsed = orderSchema.shape.fulfillmentStatus.safeParse(input.status),
    status = parsed.success ? parsed.data : '';
  const query = new URLSearchParams({
    page: String(page),
    ...(status ? { status } : {}),
  });
  const data = await serverApi(
    `/api/v1/admin/orders?${query}`,
    orderListSchema,
    true,
  );
  return (
    <>
      <p className="eyebrow">Operations</p>
      <h1>Orders</h1>
      <form className="admin-search" method="get">
        <label htmlFor="order-filter">Fulfillment status</label>
        <select id="order-filter" name="status" defaultValue={status}>
          <option value="">All orders</option>
          {orderSchema.shape.fulfillmentStatus.options.map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
        <button className="button secondary">Filter</button>
      </form>
      <OrderListView data={data} admin status={status} />
    </>
  );
}
