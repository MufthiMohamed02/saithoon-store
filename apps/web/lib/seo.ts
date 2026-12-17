import type { Product } from '@saithoon/contracts';
export function productJsonLd(product: Product, origin: string) {
  const url = `${origin}/products/${product.slug}`;
  return {
    '@context': 'https://schema.org',
    '@type': 'ProductGroup',
    name: product.title,
    description: product.description,
    productGroupID: product.id,
    url,
    brand: { '@type': 'Brand', name: 'Saithoon' },
    variesBy: ['https://schema.org/size'],
    image: product.media.map(
      (image) => `${origin}/api/v1/media/${image.storageKey}`,
    ),
    hasVariant: product.variants.map((variant) => ({
      '@type': 'Product',
      name: `${product.title} — ${variant.label}`,
      sku: variant.sku,
      productID: variant.id,
      size: variant.label,
      offers: {
        '@type': 'Offer',
        priceCurrency: 'INR',
        price: `${Math.floor(variant.pricePaise / 100)}.${String(variant.pricePaise % 100).padStart(2, '0')}`,
        url,
      },
    })),
  };
}
export function safeJsonLd(value: unknown): string {
  return JSON.stringify(value).replaceAll('<', '\\u003c');
}
