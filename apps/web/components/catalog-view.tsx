import Link from 'next/link';
import type { Category, ProductList } from '@saithoon/contracts';
import type { SearchParams } from '../lib/catalog';
import { ProductCard } from './product-card';

export function CatalogView({
  result,
  categories,
  params,
  basePath = '/catalog',
  fixedCategory = false,
}: {
  result: ProductList;
  categories: Category[];
  params: SearchParams;
  basePath?: string;
  fixedCategory?: boolean;
}) {
  const value = (key: string) =>
    typeof params[key] === 'string' ? params[key] : '';
  const pageLink = (page: number) => {
    const query = new URLSearchParams();
    for (const [key, item] of Object.entries(params))
      if (typeof item === 'string' && key !== 'page') query.set(key, item);
    query.set('page', String(page));
    return `${basePath}?${query}`;
  };
  return (
    <div className="catalog-layout">
      <aside className="filters" aria-label="Catalog filters">
        <form action={basePath} method="get">
          <h2>Find your favourite</h2>
          <label>
            Search
            <input
              type="search"
              name="q"
              defaultValue={value('q')}
              placeholder="Try banana chips"
              maxLength={120}
            />
          </label>
          {!fixedCategory && (
            <label>
              Category
              <select name="category" defaultValue={value('category')}>
                <option value="">All categories</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.slugPath}>
                    {category.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            Tag
            <select name="tag" defaultValue={value('tag')}>
              <option value="">All tags</option>
              {[
                ...new Set([
                  ...result.facets.tags.map((tag) => tag.slug),
                  ...(value('tag') ? [value('tag')] : []),
                ]),
              ].map((tag) => (
                <option key={tag} value={tag}>
                  {tag.replaceAll('-', ' ')}
                </option>
              ))}
            </select>
          </label>
          <fieldset>
            <legend>Price range (₹)</legend>
            <div className="field-pair">
              <label className="sr-only" htmlFor="minimum-price">
                Minimum price
              </label>
              <input
                id="minimum-price"
                name="min"
                inputMode="decimal"
                placeholder="Min"
                defaultValue={value('min')}
              />
              <label className="sr-only" htmlFor="maximum-price">
                Maximum price
              </label>
              <input
                id="maximum-price"
                name="max"
                inputMode="decimal"
                placeholder="Max"
                defaultValue={value('max')}
              />
            </div>
          </fieldset>
          <label>
            Availability
            <select name="availability" defaultValue={value('availability')}>
              <option value="">All products</option>
              <option value="available">Available</option>
              <option value="unavailable">Currently unavailable</option>
            </select>
          </label>
          <label>
            Sort by
            <select name="sort" defaultValue={value('sort') || 'newest'}>
              <option value="newest">Newest additions</option>
              <option value="name">Name: A to Z</option>
              <option value="price_asc">Price: low to high</option>
              <option value="price_desc">Price: high to low</option>
            </select>
          </label>
          <button className="button" type="submit">
            Apply filters
          </button>
          <Link className="clear-link" href={basePath}>
            Clear filters
          </Link>
        </form>
      </aside>
      <section className="catalog-results" aria-label="Products">
        <p className="result-count">
          {result.total} {result.total === 1 ? 'favourite' : 'favourites'} to
          explore
        </p>
        {result.items.length ? (
          <div className="product-grid">
            {result.items.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        ) : (
          <div className="empty-state">
            <h2>No matches this time.</h2>
            <p>
              Try another search or clear a filter to explore more of the
              collection.
            </p>
            <Link href={basePath}>View the collection →</Link>
          </div>
        )}
        {result.total > result.pageSize && (
          <nav className="pagination" aria-label="Product pages">
            {result.page > 1 ? (
              <Link href={pageLink(result.page - 1)}>← Previous</Link>
            ) : (
              <span />
            )}
            <span>
              Page {result.page} of {Math.ceil(result.total / result.pageSize)}
            </span>
            {result.page * result.pageSize < result.total ? (
              <Link href={pageLink(result.page + 1)}>Next →</Link>
            ) : (
              <span />
            )}
          </nav>
        )}
      </section>
    </div>
  );
}
