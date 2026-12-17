import {
  catalogQuerySchema,
  categorySchema,
  productListSchema,
  productSchema,
} from '@saithoon/contracts';
import type { CatalogQuery } from '@saithoon/contracts';
import { parseRupees } from '@saithoon/shared-kernel';
import { serverApi } from './api';

export type SearchParams = Record<string, string | string[] | undefined>;
export function readFilters(
  params: SearchParams,
  category?: string,
): CatalogQuery {
  const values: Record<string, unknown> = {};
  for (const key of ['q', 'category', 'tag', 'availability', 'sort', 'page']) {
    const value = params[key];
    if (Array.isArray(value))
      throw new Error('Use a single value for each filter.');
    if (value) values[key] = value;
  }
  for (const [key, field] of [
    ['min', 'minPrice'],
    ['max', 'maxPrice'],
  ] as const) {
    const value = params[key];
    if (Array.isArray(value))
      throw new Error('Use a single price for each filter.');
    if (value) values[field] = parseRupees(value);
  }
  if (category) values.category = category;
  return catalogQuerySchema.parse(values);
}
export function loadProducts(query: CatalogQuery) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query))
    if (value !== undefined) params.set(key, String(value));
  return serverApi(`/api/v1/products?${params}`, productListSchema);
}
export const loadCategories = () =>
  serverApi('/api/v1/categories', categorySchema.array());
export const loadProduct = (slug: string) =>
  serverApi(`/api/v1/products/${encodeURIComponent(slug)}`, productSchema);
export const loadCategory = (path: string) =>
  serverApi(
    `/api/v1/categories/resolve?path=${encodeURIComponent(path)}`,
    categorySchema,
  );
