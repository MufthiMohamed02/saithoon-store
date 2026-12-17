import { notFound } from 'next/navigation';
import { orderAuditSchema, uuidSchema } from '@saithoon/contracts';
import { requireAdminPage } from '../../../../lib/admin';
import { serverApi, ApiError } from '../../../../lib/api';
import { AdminOrder } from '../../../../components/admin-order';
export default async function AdminOrderPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAdminPage();
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) notFound();
  const data = await serverApi(
    `/api/v1/admin/orders/${id}`,
    orderAuditSchema,
    true,
  ).catch((error) => {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  });
  return <AdminOrder key={id} initial={data} />;
}
