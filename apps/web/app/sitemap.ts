import type { MetadataRoute } from 'next';
import { getWebEnvironment } from '@saithoon/config';
import { sitemapSchema } from '@saithoon/contracts';
import { serverApi } from '../lib/api';

export const dynamic = 'force-dynamic';
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const data = await serverApi('/api/v1/sitemap', sitemapSchema);
  const origin = getWebEnvironment().PUBLIC_SITE_URL;
  return [
    { url: origin, changeFrequency: 'weekly', priority: 1 },
    { url: `${origin}/catalog`, changeFrequency: 'daily', priority: 0.9 },
    ...data.products.map((product) => ({
      url: `${origin}/products/${product.slug}`,
      lastModified: product.updatedAt,
    })),
    ...data.categories.map((category) => ({
      url: `${origin}/categories/${category.slugPath}`,
      lastModified: category.updatedAt,
    })),
  ];
}
