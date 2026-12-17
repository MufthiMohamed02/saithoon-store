import { notFound } from 'next/navigation';
import { inventoryViewSchema, uuidSchema } from '@saithoon/contracts';
import { requireAdminPage } from '../../../../lib/admin';
import { serverApi, ApiError } from '../../../../lib/api';
import { InventoryEditor } from '../../../../components/inventory-editor';
export default async function StockPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAdminPage();
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) notFound();
  const data = await serverApi(
    `/api/v1/admin/inventory/${id}`,
    inventoryViewSchema,
    true,
  ).catch((error) => {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  });
  return (
    <InventoryEditor
      key={id}
      initial={data}
      sku={data.sku}
      title={data.title}
      label={data.label}
      food={data.productType === 'food'}
    />
  );
}
