'use client';
import { useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import type { Product } from '@saithoon/contracts';
import { formatInr } from '@saithoon/shared-kernel';
import { AddToCart } from './add-to-cart';

export function ProductDetails({ product }: { product: Product }) {
  const [variantId, setVariantId] = useState(product.variants[0]?.id);
  const [imageIndex, setImageIndex] = useState(0);
  const variant =
    product.variants.find((item) => item.id === variantId) ??
    product.variants[0];
  const image = product.media[imageIndex];
  return (
    <>
      <div className="product-detail">
        <div className="product-gallery">
          {image ? (
            <Image
              src={`/api/v1/media/${image.storageKey}`}
              alt={image.alt}
              width={640}
              height={720}
              unoptimized
              priority
            />
          ) : (
            <div className="image-placeholder">
              Saithoon<span>{product.title}</span>
            </div>
          )}
          {product.media.length > 1 && (
            <div className="thumbnails">
              {product.media.map((item, index) => (
                <button
                  key={item.storageKey}
                  onClick={() => setImageIndex(index)}
                  aria-label={`View image ${index + 1}`}
                  aria-pressed={index === imageIndex}
                >
                  <Image
                    src={`/api/v1/media/${item.storageKey}`}
                    alt={item.alt}
                    width={70}
                    height={80}
                    unoptimized
                  />
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="product-info">
          <p className="eyebrow">
            {product.categories[0]?.name ?? 'The collection'}
          </p>
          <h1>{product.title}</h1>
          <p className="product-description">{product.description}</p>
          {variant && (
            <>
              <p className="detail-price">
                {formatInr(variant.pricePaise)}{' '}
                {variant.mrpPaise !== null &&
                  variant.mrpPaise > variant.pricePaise && (
                    <del>{formatInr(variant.mrpPaise)}</del>
                  )}
              </p>
              <fieldset className="variant-options">
                <legend>Choose a size</legend>
                {product.variants.map((item) => (
                  <label
                    key={item.id}
                    className={variantId === item.id ? 'selected' : ''}
                  >
                    <input
                      type="radio"
                      name="variant"
                      value={item.id}
                      checked={variantId === item.id}
                      onChange={() => setVariantId(item.id)}
                    />
                    {item.label}
                  </label>
                ))}
              </fieldset>
              <p className="availability">
                <span aria-hidden="true">●</span>{' '}
                {variant.availability === 'available'
                  ? 'Available in the collection'
                  : 'Currently unavailable'}
              </p>
              <p className="muted small">SKU: {variant.sku}</p>
            </>
          )}
          {variant && (
            <AddToCart
              key={variant.id}
              variantId={variant.id}
              available={variant.availability === 'available'}
            />
          )}
          <div className="ordering-note">
            <strong>Try a local demo order.</strong>
            <p>
              No real payment or delivery. Stock and delivery availability are
              confirmed at checkout.
            </p>
          </div>
          <div className="tag-list">
            {product.tags.map((tag) => (
              <Link key={tag} href={`/catalog?tag=${tag}`}>
                {tag.replaceAll('-', ' ')}
              </Link>
            ))}
          </div>
        </div>
      </div>
      <section className="product-facts" aria-label="Product details">
        {product.foodProfile && (
          <>
            <div>
              <h2>Ingredients & allergens</h2>
              <p>{product.foodProfile.ingredients}</p>
              <p>
                <strong>Declared allergens:</strong>{' '}
                {product.foodProfile.allergens.length
                  ? product.foodProfile.allergens.join(', ')
                  : 'None listed; check the final label.'}
              </p>
              <p>{product.foodProfile.dietaryType.replaceAll('_', ' ')}</p>
            </div>
            <div>
              <h2>Good to know</h2>
              <p>{product.foodProfile.storageInstructions}</p>
              <p>{product.foodProfile.manufacturer}</p>
              <p>Origin: {product.foodProfile.countryOfOrigin}</p>
              {product.foodProfile.shelfLifeDays && (
                <p>Shelf life: {product.foodProfile.shelfLifeDays} days</p>
              )}
              <p className="small muted">{product.foodProfile.labelNotes}</p>
            </div>
            {Object.keys(product.foodProfile.nutrition).length > 0 && (
              <div>
                <h2>Nutrition</h2>
                <dl>
                  {Object.entries(product.foodProfile.nutrition).map(
                    ([key, value]) => (
                      <div key={key}>
                        <dt>{key}</dt>
                        <dd>{String(value)}</dd>
                      </div>
                    ),
                  )}
                </dl>
              </div>
            )}
          </>
        )}
        {Object.keys(product.attributes).filter((key) => key !== 'demo')
          .length > 0 && (
          <div>
            <h2>Details</h2>
            <dl>
              {Object.entries(product.attributes)
                .filter(([key]) => key !== 'demo')
                .map(([key, value]) => (
                  <div key={key}>
                    <dt>{key}</dt>
                    <dd>
                      {Array.isArray(value) ? value.join(', ') : String(value)}
                    </dd>
                  </div>
                ))}
            </dl>
          </div>
        )}
      </section>
    </>
  );
}
