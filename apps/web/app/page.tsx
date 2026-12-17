import Image from 'next/image';
import Link from 'next/link';
import type { Metadata } from 'next';
import { loadCategories, loadProducts } from '../lib/catalog';
import { ProductCard } from '../components/product-card';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { alternates: { canonical: '/' } };
export default async function Home() {
  const [collection, categories] = await Promise.all([
    loadProducts({ page: 1, pageSize: 6, sort: 'name' }),
    loadCategories(),
  ]);
  return (
    <>
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">Simple joys. Familiar flavours.</p>
          <h1>
            A little goodness.
            <br />
            <em>Every day.</em>
          </h1>
          <p>
            For the afternoon pause, the shared table, and the pantry you call
            your own. Find a few new favourites.
          </p>
          <Link href="/catalog" className="button">
            Explore the collection <span aria-hidden="true">↗</span>
          </Link>
          <span className="hero-note">Snacks · Sweets · Pantry essentials</span>
        </div>
        <div
          className="hero-art"
          aria-label="Illustrated Saithoon demo packaging"
        >
          <span className="hero-circle" />
          {collection.items
            .slice(0, 3)
            .map((product, index) =>
              product.media[0] ? (
                <Image
                  key={product.id}
                  className={`hero-pack hero-pack-${index}`}
                  src={`/api/v1/media/${product.media[0].storageKey}`}
                  alt={product.media[0].alt}
                  width={640}
                  height={720}
                  unoptimized
                  loading="eager"
                  priority={index === 1}
                />
              ) : null,
            )}
          <span className="hero-stamp">
            Made for
            <br />
            <em>everyday</em>
            <br />
            moments
          </span>
        </div>
      </section>
      <section className="category-strip" aria-label="Shop by category">
        {categories.map((category, index) => (
          <Link href={`/categories/${category.slugPath}`} key={category.id}>
            <span className="category-number">0{index + 1}</span>
            <span>{category.name}</span>
            <span aria-hidden="true">↗</span>
          </Link>
        ))}
      </section>
      <section className="section-wrap">
        <div className="section-heading">
          <div>
            <p className="eyebrow">Meet the collection</p>
            <h2>Find your everyday favourite.</h2>
          </div>
          <Link href="/catalog">
            View all products <span aria-hidden="true">→</span>
          </Link>
        </div>
        <div className="product-grid home-grid">
          {collection.items.map((product) => (
            <ProductCard key={product.id} product={product} />
          ))}
        </div>
      </section>
      <section className="story-banner">
        <p className="eyebrow">At the heart of Saithoon</p>
        <h2>
          Good food brings us
          <br />
          <em>a little closer.</em>
        </h2>
        <p>
          From a cup of tea with something crunchy to a small sweet shared with
          someone you love. There is room for a favourite in every day.
        </p>
        <Link href="/catalog">Find yours →</Link>
      </section>
    </>
  );
}
