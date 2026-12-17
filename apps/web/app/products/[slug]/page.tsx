import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, permanentRedirect } from 'next/navigation';
import { getWebEnvironment } from '@saithoon/config';
import { loadProduct } from '../../../lib/catalog';
import { ApiError } from '../../../lib/api';
import { productJsonLd, safeJsonLd } from '../../../lib/seo';
import { ProductDetails } from '../../../components/product-details';

export const dynamic = 'force-dynamic';
type Props = { params: Promise<{ slug: string }> };
async function productFor(slug: string) {
  try {
    return await loadProduct(slug);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  }
}
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const product = await productFor((await params).slug);
  return {
    title: product.title,
    description: product.description.slice(0, 160),
    alternates: { canonical: `/products/${product.slug}` },
    openGraph: {
      title: product.title,
      description: product.description.slice(0, 160),
      url: `/products/${product.slug}`,
      images: product.media.map((image) => ({
        url: `/api/v1/media/${image.storageKey}`,
        alt: image.alt,
      })),
    },
  };
}
export default async function ProductPage({ params }: Props) {
  const { slug } = await params;
  const product = await productFor(slug);
  if (product.slug !== slug) permanentRedirect(`/products/${product.slug}`);
  return (
    <div className="section-wrap">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link href="/catalog">The collection</Link> /{' '}
        <span>{product.title}</span>
      </nav>
      <ProductDetails product={product} />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: safeJsonLd(
            productJsonLd(product, getWebEnvironment().PUBLIC_SITE_URL),
          ),
        }}
      />
    </div>
  );
}
