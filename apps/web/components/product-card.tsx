import Image from 'next/image';
import Link from 'next/link';
import type { Product } from '@saithoon/contracts';
import { formatInr } from '@saithoon/shared-kernel';

export function ProductCard({ product }: { product: Product }) {
  const first = product.variants[0];
  return (
    <article className="product-card">
      <Link
        href={`/products/${product.slug}`}
        className="product-image"
        aria-label={`View ${product.title}`}
      >
        {product.media[0] ? (
          <Image
            src={`/api/v1/media/${product.media[0].storageKey}`}
            alt={product.media[0].alt}
            width={640}
            height={720}
            unoptimized
          />
        ) : (
          <span className="image-placeholder">
            Saithoon<span>{product.title}</span>
          </span>
        )}
        {!product.variants.some(
          (variant) => variant.availability === 'available',
        ) && <span className="image-badge">Currently unavailable</span>}
      </Link>
      <p className="card-category">
        {product.categories[0]?.name ?? 'The collection'}
      </p>
      <h3>
        <Link href={`/products/${product.slug}`}>{product.title}</Link>
      </h3>
      <div className="card-bottom">
        <p>
          {first ? formatInr(first.pricePaise) : ''}{' '}
          {product.variants.length > 1 && <span>onwards</span>}
        </p>
        <span>
          {product.variants.length}{' '}
          {product.variants.length === 1 ? 'size' : 'sizes'}
        </span>
      </div>
    </article>
  );
}
