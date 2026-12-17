import Link from 'next/link';
import { productListSchema } from '@saithoon/contracts';
import { formatInr } from '@saithoon/shared-kernel';
import { serverApi } from '../../lib/api';
import { requireAdminPage } from '../../lib/admin';
export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  await requireAdminPage();
  const params = await searchParams;
  const page = /^\d+$/.test(params.page ?? '')
    ? Math.max(1, Math.min(10000, Number(params.page)))
    : 1;
  const query = new URLSearchParams({
    pageSize: '20',
    page: String(page),
    ...(params.q ? { q: params.q.slice(0, 120) } : {}),
  });
  const result = await serverApi(
    `/api/v1/admin/products?${query}`,
    productListSchema,
    true,
  );
  return (
    <>
      <div className="section-heading">
        <div>
          <p className="eyebrow">Your collection</p>
          <h1>Products</h1>
          <p>{result.total} products, including drafts and archived items.</p>
        </div>
        <Link className="button" href="/admin/products/new">
          + New product
        </Link>
      </div>
      <form className="admin-search" method="get">
        <label htmlFor="admin-query" className="sr-only">
          Search products
        </label>
        <input
          id="admin-query"
          type="search"
          name="q"
          defaultValue={params.q}
          placeholder="Search the catalog"
        />
        <button className="button secondary">Search</button>
      </form>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Product</th>
              <th>Status</th>
              <th>Variants</th>
              <th>From</th>
              <th>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {result.items.map((product) => (
              <tr key={product.id}>
                <td>
                  <strong>{product.title}</strong>
                  <span className="table-sub">/{product.slug}</span>
                </td>
                <td>
                  <span className={`status-pill ${product.status}`}>
                    {product.status}
                  </span>
                </td>
                <td>
                  {product.variants.filter((variant) => variant.active).length}{' '}
                  active
                </td>
                <td>
                  {product.variants[0]
                    ? formatInr(product.variants[0].pricePaise)
                    : '—'}
                </td>
                <td>
                  <Link href={`/admin/products/${product.id}`}>Edit →</Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!result.items.length && (
          <p className="empty-state">
            No products found. Create your first product or change the search.
          </p>
        )}
      </div>
      <nav className="pagination" aria-label="Admin product pages">
        {page > 1 ? (
          <Link
            href={`/admin?${new URLSearchParams({ q: params.q ?? '', page: String(page - 1) })}`}
          >
            ← Previous
          </Link>
        ) : (
          <span />
        )}
        <span>Page {page}</span>
        {page * 20 < result.total ? (
          <Link
            href={`/admin?${new URLSearchParams({ q: params.q ?? '', page: String(page + 1) })}`}
          >
            Next →
          </Link>
        ) : (
          <span />
        )}
      </nav>
    </>
  );
}
