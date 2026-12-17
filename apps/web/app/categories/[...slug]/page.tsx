import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import Link from 'next/link';
import { ApiError } from '../../../lib/api';
import { loadCategory, loadProducts, readFilters } from '../../../lib/catalog';
import type { SearchParams } from '../../../lib/catalog';
import { CatalogView } from '../../../components/catalog-view';

export const dynamic = 'force-dynamic';
type Props = {
  params: Promise<{ slug: string[] }>;
  searchParams: Promise<SearchParams>;
};
async function categoryFor(slug: string[]) {
  try {
    return await loadCategory(slug.join('/'));
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  }
}
export async function generateMetadata({
  params,
  searchParams,
}: Props): Promise<Metadata> {
  const category = await categoryFor((await params).slug);
  return {
    title: category.name,
    description: category.description,
    alternates: { canonical: `/categories/${category.slugPath}` },
    ...(Object.values(await searchParams).some(Boolean)
      ? { robots: { index: false, follow: true } }
      : {}),
  };
}
export default async function CategoryPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const category = await categoryFor(slug);
  if (category.slugPath !== slug.join('/'))
    permanentRedirect(`/categories/${category.slugPath}`);
  const filters = await searchParams;
  let query;
  try {
    query = readFilters(filters, category.slugPath);
  } catch {
    return (
      <section className="section-wrap empty-state">
        <h1>Check your filters</h1>
        <Link href={`/categories/${category.slugPath}`}>Reset filters →</Link>
      </section>
    );
  }
  const result = await loadProducts(query);
  return (
    <div className="section-wrap">
      <div className="page-heading">
        <Link className="breadcrumb" href="/catalog">
          The collection /
        </Link>
        <h1>{category.name}</h1>
        <p>{category.description}</p>
      </div>
      <CatalogView
        result={result}
        categories={[]}
        params={filters}
        fixedCategory
        basePath={`/categories/${category.slugPath}`}
      />
    </div>
  );
}
