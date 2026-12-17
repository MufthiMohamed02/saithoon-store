import Link from 'next/link';
import { productListSchema } from '@saithoon/contracts';
import { requireAdminPage } from '../../../lib/admin';
import { serverApi } from '../../../lib/api';
export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  await requireAdminPage();
  const input = await searchParams;
  const page = /^\d+$/.test(input.page ?? '')
    ? Math.max(1, Math.min(10000, Number(input.page)))
    : 1;
  const query = new URLSearchParams({
    q: (input.q ?? '').slice(0, 120),
    page: String(page),
    pageSize: '20',
  });
  const data = await serverApi(
    `/api/v1/admin/products?${query}`,
    productListSchema,
    true,
  );
  return (
    <>
      <p className="eyebrow">Stock room</p>
      <h1>Inventory</h1>
      <p>
        Choose a variant to receive batches, adjust stock or inspect its audit
        trail.
      </p>
      <form className="admin-search">
        <label className="sr-only" htmlFor="inventory-search">
          Search inventory products
        </label>
        <input
          id="inventory-search"
          type="search"
          name="q"
          placeholder="Search products"
          defaultValue={input.q}
        />
        <button className="button secondary">Search</button>
      </form>
      <div className="order-list">
        {data.items.map((product) => (
          <article className="panel" key={product.id}>
            <h2>{product.title}</h2>
            <p className="small muted">
              {product.productType} · {product.status}
            </p>
            <ul className="variant-stock-links">
              {product.variants.map((variant) => (
                <li key={variant.id}>
                  <Link href={`/admin/inventory/${variant.id}`}>
                    {variant.label} · {variant.sku}
                  </Link>
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>
      {!data.items.length && <p>No matching products.</p>}
      <nav className="pagination" aria-label="Inventory product pages">
        {page > 1 && (
          <Link
            href={`?${new URLSearchParams({ q: input.q ?? '', page: String(page - 1) })}`}
          >
            Previous
          </Link>
        )}
        <span>Page {page}</span>
        {page * 20 < data.total && (
          <Link
            href={`?${new URLSearchParams({ q: input.q ?? '', page: String(page + 1) })}`}
          >
            Next
          </Link>
        )}
      </nav>
    </>
  );
}
