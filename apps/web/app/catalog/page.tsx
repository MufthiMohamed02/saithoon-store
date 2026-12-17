import type { Metadata } from 'next';
import Link from 'next/link';
import { loadCategories, loadProducts, readFilters } from '../../lib/catalog';
import type { SearchParams } from '../../lib/catalog';
import { CatalogView } from '../../components/catalog-view';

export const dynamic = 'force-dynamic';
export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}): Promise<Metadata> {
  const params = await searchParams;
  return {
    title: 'The collection',
    alternates: { canonical: '/catalog' },
    ...(Object.values(params).some(Boolean)
      ? { robots: { index: false, follow: true } }
      : {}),
  };
}
export default async function CatalogPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  let query;
  try {
    query = readFilters(params);
  } catch {
    return (
      <section className="section-wrap empty-state">
        <h1>Check your filters</h1>
        <p>Use valid prices and one value per filter.</p>
        <Link href="/catalog">Reset filters →</Link>
      </section>
    );
  }
  const [result, categories] = await Promise.all([
    loadProducts(query),
    loadCategories(),
  ]);
  return (
    <div className="section-wrap">
      <div className="page-heading">
        <p className="eyebrow">Something for every day</p>
        <h1>The collection</h1>
        <p>Familiar flavours, little treats and pantry companions.</p>
      </div>
      <CatalogView result={result} categories={categories} params={params} />
    </div>
  );
}
