import { notFound } from 'next/navigation';
import { orderSchema, uuidSchema } from '@saithoon/contracts';
import { serverApi, ApiError } from '../../../lib/api';
import { OrderReceipt } from '../../../components/order-receipt';
export const metadata = {
  title: 'Demo order',
  robots: { index: false, follow: false },
};
export default async function OrderPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) notFound();
  const order = await serverApi(
    `/api/v1/orders/${id}`,
    orderSchema,
    true,
  ).catch((error) => {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  });
  return (
    <section className="section-wrap">
      <OrderReceipt key={order.id} initial={order} />
    </section>
  );
}
