import { notFound } from 'next/navigation';
import { categorySchema, productSchema, uuidSchema } from '@saithoon/contracts';
import { serverApi } from '../../../../lib/api';
import { requireAdminPage } from '../../../../lib/admin';
import { ProductEditor } from '../../../../components/product-editor';
export default async function EditProduct({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ saved?: string }>;
}) {
  await requireAdminPage();
  const { id } = await params;
  if (id !== 'new' && !uuidSchema.safeParse(id).success) notFound();
  const [categories, product] = await Promise.all([
    serverApi('/api/v1/admin/categories', categorySchema.array(), true),
    id === 'new'
      ? Promise.resolve(null)
      : serverApi(`/api/v1/admin/products/${id}`, productSchema, true),
  ]);
  return (
    <>
      {(await searchParams).saved && (
        <p role="status" className="form-success">
          Product saved.
        </p>
      )}
      <ProductEditor
        key={`${product?.id ?? 'new'}:${product?.version ?? 0}`}
        product={product}
        categories={categories}
      />
    </>
  );
}
