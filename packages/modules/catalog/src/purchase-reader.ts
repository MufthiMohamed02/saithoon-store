import { asc, eq, inArray } from 'drizzle-orm';
import type { Database, Transaction } from '@saithoon/database';
import type { ProductInput } from '@saithoon/contracts';
import { products, variants, media } from './schema.js';

export interface CatalogPurchaseVariant {
  variantId: string;
  productId: string;
  sku: string;
  title: string;
  slug: string;
  label: string;
  unitPricePaise: number;
  currency: 'INR';
  productType: 'food' | 'general';
  options: ProductInput['attributes'];
  taxClassification: string | null;
  purchasable: boolean;
  imageKey: string | null;
}
/** Catalog owns catalog locks/reads. Consumers never reach into its tables for writes. */
export async function readPurchaseVariants(
  db: Database | Transaction,
  ids: string[],
  lock = false,
): Promise<CatalogPurchaseVariant[]> {
  if (!ids.length) return [];
  if (lock) {
    const links = await db
      .select({ productId: variants.productId })
      .from(variants)
      .where(inArray(variants.id, ids));
    const productIds = [...new Set(links.map((row) => row.productId))].sort();
    if (productIds.length)
      await db
        .select({ id: products.id })
        .from(products)
        .where(inArray(products.id, productIds))
        .orderBy(asc(products.id))
        .for('share');
  }
  const query = db
    .select({ variant: variants, product: products })
    .from(variants)
    .innerJoin(products, eq(variants.productId, products.id))
    .where(inArray(variants.id, ids))
    .orderBy(asc(variants.sku));
  const rows = lock ? await query.for('share') : await query;
  const productIds = [...new Set(rows.map((row) => row.product.id))];
  const images = productIds.length
    ? await db
        .select()
        .from(media)
        .where(inArray(media.productId, productIds))
        .orderBy(asc(media.position))
    : [];
  return rows.map(({ variant, product }) => ({
    variantId: variant.id,
    productId: product.id,
    sku: variant.sku,
    title: product.title,
    slug: product.slug,
    label: variant.label,
    unitPricePaise: variant.pricePaise,
    currency: variant.currency,
    productType: product.productType,
    options: variant.options,
    taxClassification: variant.taxClassification,
    purchasable:
      product.status === 'published' &&
      variant.active &&
      variant.availability === 'available',
    imageKey:
      images.find((image) => image.productId === product.id)?.storageKey ??
      null,
  }));
}
