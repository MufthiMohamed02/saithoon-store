import { redirect } from 'next/navigation';
import { orderListSchema } from '@saithoon/contracts';
import { serverApi, ApiError } from '../../lib/api';
import { OrderListView } from '../../components/order-list';
export const metadata = {
  title: 'Your orders',
  robots: { index: false, follow: false },
};
export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const input = await searchParams,
    page = /^\d+$/.test(input.page ?? '')
      ? Math.max(1, Math.min(10000, Number(input.page)))
      : 1;
  const data = await serverApi(
    `/api/v1/orders?page=${page}`,
    orderListSchema,
    true,
  ).catch((error) => {
    if (error instanceof ApiError && error.status === 401) redirect('/sign-in');
    throw error;
  });
  return (
    <section className="section-wrap">
      <p className="eyebrow">Your account</p>
      <h1>Your orders</h1>
      <p>View your demo purchases and follow their progress.</p>
      <OrderListView data={data} />
    </section>
  );
}
