import { randomUUID } from 'node:crypto';
import { readPurchaseVariants } from './purchase-reader.js';
export type { CatalogPurchaseVariant } from './purchase-reader.js';
import { and, asc, count, desc, eq, gte, lte, inArray, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Database, Transaction } from '@saithoon/database';
import type { ObjectStorage } from '@saithoon/integrations';
import { ApplicationError } from '@saithoon/shared-kernel';
import {
  categoryInputSchema,
  categoryUpdateSchema,
  productInputSchema,
  productUpdateSchema,
  productSchema,
  catalogQuerySchema,
} from '@saithoon/contracts';
import type {
  Category,
  CategoryInput,
  CategoryUpdate,
  Product,
  ProductInput,
  ProductUpdate,
  CatalogQuery,
  ProductList,
} from '@saithoon/contracts';
import {
  categories,
  categorySlugs,
  products,
  productSlugs,
  variants,
  productCategories,
  tags,
  productTags,
  foodProfiles,
  media,
} from './schema.js';

type Db = Database | Transaction;
type CategoryRow = typeof categories.$inferSelect;
type ProductRow = typeof products.$inferSelect;

function categoryDto(row: CategoryRow): Category {
  return { ...row, updatedAt: row.updatedAt.toISOString() };
}
function visibleCategories(rows: CategoryRow[]): CategoryRow[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return rows.filter((row) => {
    const seen = new Set<string>();
    let current: CategoryRow | undefined = row;
    while (current) {
      if (!current.active || seen.has(current.id)) return false;
      seen.add(current.id);
      if (!current.parentId) return true;
      current = byId.get(current.parentId);
    }
    return false;
  });
}
function translateError(error: unknown): never {
  if (error instanceof ApplicationError) throw error;
  const outer = error as { code?: string; cause?: { code?: string } };
  const code = outer.cause?.code ?? outer.code;
  if (code === '23505')
    throw new ApplicationError(
      'CONFLICT',
      'A SKU or URL is already in use. Choose a different value.',
    );
  if (code === '23503' || code === '23514')
    throw new ApplicationError(
      'VALIDATION',
      'A referenced category or catalog value is invalid.',
    );
  throw error;
}

async function hydrate(
  db: Db,
  rows: ProductRow[],
  publicView: boolean,
): Promise<Product[]> {
  if (!rows.length) return [];
  const ids = rows.map((row) => row.id);
  const variantRows = await db
    .select()
    .from(variants)
    .where(
      and(
        inArray(variants.productId, ids),
        publicView ? eq(variants.active, true) : undefined,
      ),
    )
    .orderBy(asc(variants.pricePaise), asc(variants.sku));
  const allCategories = await db
    .select()
    .from(categories)
    .orderBy(asc(categories.slugPath));
  const allowedCategories = publicView
    ? visibleCategories(allCategories)
    : allCategories;
  const links = await db
    .select()
    .from(productCategories)
    .where(inArray(productCategories.productId, ids));
  const tagRows = await db
    .select({ productId: productTags.productId, slug: tags.slug })
    .from(productTags)
    .innerJoin(tags, eq(tags.id, productTags.tagId))
    .where(inArray(productTags.productId, ids))
    .orderBy(asc(tags.slug));
  const foods = await db
    .select()
    .from(foodProfiles)
    .where(inArray(foodProfiles.productId, ids));
  const images = await db
    .select()
    .from(media)
    .where(inArray(media.productId, ids))
    .orderBy(asc(media.position));
  return rows.map((row) =>
    productSchema.parse({
      ...row,
      updatedAt: row.updatedAt.toISOString(),
      variants: variantRows
        .filter((variant) => variant.productId === row.id)
        .map(({ productId: _productId, ...variant }) => variant),
      categories: allowedCategories
        .filter((category) =>
          links.some(
            (link) =>
              link.productId === row.id && link.categoryId === category.id,
          ),
        )
        .map(categoryDto),
      tags: tagRows
        .filter((tag) => tag.productId === row.id)
        .map((tag) => tag.slug),
      foodProfile:
        foods.find((food) => food.productId === row.id)?.profile ?? null,
      media: images
        .filter((image) => image.productId === row.id)
        .map(({ storageKey, alt }) => ({ storageKey, alt })),
    }),
  );
}

export function createCatalogService(
  database: Database,
  storage: ObjectStorage,
) {
  async function saveCategory(
    input: CategoryInput,
    id: string,
    expectedVersion?: number,
  ): Promise<Category> {
    try {
      return await database.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(741002)`);
        const rows = await tx.select().from(categories);
        const existing = rows.find((row) => row.id === id);
        if (expectedVersion !== undefined && !existing)
          throw new ApplicationError('NOT_FOUND', 'Category not found.');
        if (existing && existing.version !== expectedVersion)
          throw new ApplicationError(
            'CONFLICT',
            'This category changed. Reload before saving.',
          );
        if (input.parentId && !rows.some((row) => row.id === input.parentId))
          throw new ApplicationError(
            'VALIDATION',
            'Parent category not found.',
          );
        const proposed: CategoryRow = {
          ...input,
          id,
          slugPath: '',
          version: (existing?.version ?? 0) + 1,
          updatedAt: new Date(),
        };
        const map = new Map(rows.map((row) => [row.id, row]));
        map.set(id, proposed);
        function pathFor(
          categoryId: string,
          trail = new Set<string>(),
        ): string {
          if (trail.has(categoryId))
            throw new ApplicationError(
              'VALIDATION',
              'A category cannot be its own ancestor.',
            );
          const row = map.get(categoryId);
          if (!row)
            throw new ApplicationError(
              'VALIDATION',
              'Parent category not found.',
            );
          trail.add(categoryId);
          return row.parentId
            ? `${pathFor(row.parentId, trail)}/${row.slug}`
            : row.slug;
        }
        const changes = [...map.values()]
          .map((row) => ({ row, path: pathFor(row.id) }))
          .filter(({ row, path }) => row.id === id || row.slugPath !== path)
          .sort((a, b) => a.row.id.localeCompare(b.row.id));
        for (const change of changes) {
          if (change.path.length > 500)
            throw new ApplicationError(
              'VALIDATION',
              'Category path is too long.',
            );
          const [owner] = await tx
            .select()
            .from(categorySlugs)
            .where(eq(categorySlugs.slug, change.path));
          if (owner && owner.categoryId !== change.row.id)
            throw new ApplicationError(
              'CONFLICT',
              'This category URL belongs to another category.',
            );
        }
        const finalPath = pathFor(id);
        if (!existing)
          await tx
            .insert(categories)
            .values({ ...proposed, slugPath: finalPath });
        for (const { row, path } of changes) {
          if (existing || row.id !== id)
            await tx
              .update(categories)
              .set({
                ...(row.id === id ? input : {}),
                slugPath: path,
                updatedAt: new Date(),
                version: row.id === id ? proposed.version : row.version + 1,
              })
              .where(eq(categories.id, row.id));
          await tx
            .insert(categorySlugs)
            .values({ slug: path, categoryId: row.id })
            .onConflictDoNothing();
        }
        const [saved] = await tx
          .select()
          .from(categories)
          .where(eq(categories.id, id));
        return categoryDto(saved!);
      });
    } catch (error) {
      return translateError(error);
    }
  }

  async function saveProduct(
    input: ProductInput,
    id: string,
    expectedVersion?: number,
  ): Promise<Product> {
    // Storage can become a network adapter later. Validate objects before opening a DB transaction.
    for (const image of input.media) {
      if (!(await storage.read(image.storageKey)))
        throw new ApplicationError(
          'VALIDATION',
          'Upload the product image before attaching it.',
        );
    }
    try {
      return await database.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(products)
          .where(eq(products.id, id))
          .for('update');
        if (expectedVersion !== undefined && !existing)
          throw new ApplicationError('NOT_FOUND', 'Product not found.');
        if (existing && existing.version !== expectedVersion)
          throw new ApplicationError(
            'CONFLICT',
            'This product changed. Reload before saving.',
          );
        const previousVariants = await tx
          .select()
          .from(variants)
          .where(eq(variants.productId, id));
        for (const variant of input.variants)
          if (
            variant.id &&
            !previousVariants.some((previous) => previous.id === variant.id)
          )
            throw new ApplicationError(
              'VALIDATION',
              'Variant identifiers cannot be reassigned or supplied for new variants.',
            );
        const [owner] = await tx
          .select()
          .from(productSlugs)
          .where(eq(productSlugs.slug, input.slug));
        if (owner && owner.productId !== id)
          throw new ApplicationError(
            'CONFLICT',
            'This URL belongs to another product.',
          );
        const productValues = {
          title: input.title,
          slug: input.slug,
          description: input.description,
          status: input.status,
          productType: input.productType,
          attributes: input.attributes,
          updatedAt: new Date(),
        };
        if (existing)
          await tx
            .update(products)
            .set({ ...productValues, version: existing.version + 1 })
            .where(eq(products.id, id));
        else await tx.insert(products).values({ ...productValues, id });
        await tx
          .insert(productSlugs)
          .values({ slug: input.slug, productId: id })
          .onConflictDoNothing();
        const [claimedSlug] = await tx
          .select()
          .from(productSlugs)
          .where(eq(productSlugs.slug, input.slug));
        if (claimedSlug?.productId !== id)
          throw new ApplicationError(
            'CONFLICT',
            'This URL belongs to another product.',
          );
        // Omitted variants are retired, preserving identifiers for future order/inventory references.
        await tx
          .update(variants)
          .set({ active: false })
          .where(eq(variants.productId, id));
        for (const variant of [...input.variants].sort((a, b) =>
          a.sku.localeCompare(b.sku),
        )) {
          const { id: variantId, ...values } = variant;
          if (variantId)
            await tx
              .update(variants)
              .set(values)
              .where(
                and(eq(variants.id, variantId), eq(variants.productId, id)),
              );
          else
            await tx
              .insert(variants)
              .values({ ...values, id: randomUUID(), productId: id });
        }
        await tx
          .delete(productCategories)
          .where(eq(productCategories.productId, id));
        const categoryIds = [...new Set(input.categoryIds)];
        if (categoryIds.length)
          await tx
            .insert(productCategories)
            .values(
              categoryIds.map((categoryId) => ({ productId: id, categoryId })),
            );
        await tx.delete(productTags).where(eq(productTags.productId, id));
        for (const slug of [...new Set(input.tags)].sort()) {
          await tx
            .insert(tags)
            .values({ id: randomUUID(), slug })
            .onConflictDoNothing();
          const [tag] = await tx.select().from(tags).where(eq(tags.slug, slug));
          await tx
            .insert(productTags)
            .values({ productId: id, tagId: tag!.id });
        }
        await tx.delete(foodProfiles).where(eq(foodProfiles.productId, id));
        if (input.foodProfile)
          await tx
            .insert(foodProfiles)
            .values({ productId: id, profile: input.foodProfile });
        await tx.delete(media).where(eq(media.productId, id));
        if (input.media.length)
          await tx.insert(media).values(
            input.media.map((image, position) => ({
              ...image,
              id: randomUUID(),
              productId: id,
              position,
            })),
          );
        const [saved] = await tx
          .select()
          .from(products)
          .where(eq(products.id, id));
        return (await hydrate(tx, [saved!], false))[0]!;
      });
    } catch (error) {
      return translateError(error);
    }
  }

  return {
    readPurchaseVariants: (
      ids: string[],
      tx: Database | Transaction = database,
      lock = false,
    ) => readPurchaseVariants(tx, ids, lock),
    createCategory: (input: CategoryInput) =>
      saveCategory(categoryInputSchema.parse(input), randomUUID()),
    updateCategory: (id: string, input: CategoryUpdate) => {
      const parsed = categoryUpdateSchema.parse(input);
      const { expectedVersion, ...values } = parsed;
      return saveCategory(values, id, expectedVersion);
    },
    async listCategories(includeInactive = false): Promise<Category[]> {
      const rows = await database
        .select()
        .from(categories)
        .orderBy(asc(categories.slugPath));
      return (includeInactive ? rows : visibleCategories(rows)).map(
        categoryDto,
      );
    },
    async getCategory(path: string): Promise<Category> {
      return database.transaction(
        async (tx) => {
          const [alias] = await tx
            .select()
            .from(categorySlugs)
            .where(eq(categorySlugs.slug, path));
          const all = visibleCategories(await tx.select().from(categories));
          const row = all.find((category) => category.id === alias?.categoryId);
          if (!row)
            throw new ApplicationError('NOT_FOUND', 'Category not found.');
          return categoryDto(row);
        },
        { isolationLevel: 'repeatable read', accessMode: 'read only' },
      );
    },
    createProduct: (input: ProductInput) =>
      saveProduct(productInputSchema.parse(input), randomUUID()),
    updateProduct: (id: string, input: ProductUpdate) => {
      const parsed = productUpdateSchema.parse(input);
      const { expectedVersion, ...values } = parsed;
      return saveProduct(values, id, expectedVersion);
    },
    async archiveProduct(id: string, expectedVersion: number): Promise<void> {
      const changed = await database
        .update(products)
        .set({
          status: 'archived',
          version: sql`${products.version} + 1`,
          updatedAt: new Date(),
        })
        .where(and(eq(products.id, id), eq(products.version, expectedVersion)))
        .returning({ id: products.id });
      if (!changed.length)
        throw new ApplicationError(
          'CONFLICT',
          'Product missing or changed. Reload before archiving.',
        );
    },
    async getProduct(idOrSlug: string, admin = false): Promise<Product> {
      return database.transaction(
        async (tx) => {
          const [row] = admin
            ? await tx.select().from(products).where(eq(products.id, idOrSlug))
            : await tx
                .select({ product: products })
                .from(productSlugs)
                .innerJoin(products, eq(productSlugs.productId, products.id))
                .where(
                  and(
                    eq(productSlugs.slug, idOrSlug),
                    eq(products.status, 'published'),
                  ),
                )
                .then((results) => results.map((result) => result.product));
          if (!row)
            throw new ApplicationError('NOT_FOUND', 'Product not found.');
          const result = (await hydrate(tx, [row], !admin))[0]!;
          if (!admin && !result.variants.length)
            throw new ApplicationError('NOT_FOUND', 'Product not found.');
          return result;
        },
        { isolationLevel: 'repeatable read', accessMode: 'read only' },
      );
    },
    async listProducts(
      query: CatalogQuery,
      admin = false,
    ): Promise<ProductList> {
      const filter = catalogQuerySchema.parse(query);
      return database.transaction(
        async (tx) => {
          const usableCategories = visibleCategories(
            await tx.select().from(categories),
          );
          const conditions: SQL[] = [];
          if (!admin) conditions.push(eq(products.status, 'published'));
          if (filter.q)
            conditions.push(
              sql`search_document @@ websearch_to_tsquery('english', ${filter.q})`,
            );
          if (filter.category) {
            const ids = usableCategories
              .filter(
                (category) =>
                  category.slugPath === filter.category ||
                  category.slugPath.startsWith(`${filter.category}/`),
              )
              .map((category) => category.id);
            conditions.push(
              ids.length
                ? sql`${products.id} in (select product_id from catalog_product_categories where ${inArray(productCategories.categoryId, ids)})`
                : sql`false`,
            );
          }
          if (filter.tag)
            conditions.push(
              sql`exists (select 1 from catalog_product_tags pt join catalog_tags t on t.id = pt.tag_id where pt.product_id = ${products.id} and t.slug = ${filter.tag})`,
            );
          if (
            !admin ||
            filter.minPrice !== undefined ||
            filter.maxPrice !== undefined ||
            filter.availability
          ) {
            conditions.push(sql`exists (select 1 from catalog_variants v where v.product_id = ${products.id} and v.active
            ${filter.minPrice !== undefined ? sql`and v.price_paise >= ${filter.minPrice}` : sql``}
            ${filter.maxPrice !== undefined ? sql`and v.price_paise <= ${filter.maxPrice}` : sql``}
            ${filter.availability ? sql`and v.availability = ${filter.availability}` : sql``})`);
          }
          const where = and(...conditions);
          const minimumPrice = sql`(select min(v.price_paise) from catalog_variants v where v.product_id = ${products.id} and v.active)`;
          const ordering =
            filter.sort === 'price_asc'
              ? asc(minimumPrice)
              : filter.sort === 'price_desc'
                ? desc(minimumPrice)
                : filter.sort === 'name'
                  ? asc(products.title)
                  : desc(products.createdAt);
          const rows = await tx
            .select()
            .from(products)
            .where(where)
            .orderBy(ordering, asc(products.id))
            .limit(filter.pageSize)
            .offset((filter.page - 1) * filter.pageSize);
          const [total] = await tx
            .select({ value: count() })
            .from(products)
            .where(where);
          const matchedIds = tx
            .select({ id: products.id })
            .from(products)
            .where(where);
          const categoryLinks = await tx
            .select()
            .from(productCategories)
            .where(inArray(productCategories.productId, matchedIds));
          const tagCounts = await tx
            .select({ slug: tags.slug, count: count() })
            .from(productTags)
            .innerJoin(tags, eq(tags.id, productTags.tagId))
            .where(inArray(productTags.productId, matchedIds))
            .groupBy(tags.slug)
            .orderBy(asc(tags.slug));
          const availabilityCounts = await tx
            .select({
              value: variants.availability,
              count: sql<number>`count(distinct ${variants.productId})::integer`,
            })
            .from(variants)
            .where(
              and(
                eq(variants.active, true),
                inArray(variants.productId, matchedIds),
                filter.minPrice !== undefined
                  ? gte(variants.pricePaise, filter.minPrice)
                  : undefined,
                filter.maxPrice !== undefined
                  ? lte(variants.pricePaise, filter.maxPrice)
                  : undefined,
                filter.availability
                  ? eq(variants.availability, filter.availability)
                  : undefined,
              ),
            )
            .groupBy(variants.availability);
          return {
            items: await hydrate(tx, rows, !admin),
            total: total?.value ?? 0,
            page: filter.page,
            pageSize: filter.pageSize,
            facets: {
              categories: usableCategories.flatMap((category) => {
                const descendantIds = new Set(
                  usableCategories
                    .filter(
                      (item) =>
                        item.id === category.id ||
                        item.slugPath.startsWith(`${category.slugPath}/`),
                    )
                    .map((item) => item.id),
                );
                const matchedProducts = new Set(
                  categoryLinks
                    .filter((link) => descendantIds.has(link.categoryId))
                    .map((link) => link.productId),
                );
                return matchedProducts.size
                  ? [
                      {
                        name: category.name,
                        slugPath: category.slugPath,
                        count: matchedProducts.size,
                      },
                    ]
                  : [];
              }),
              tags: tagCounts,
              availability: availabilityCounts,
            },
          };
        },
        { isolationLevel: 'repeatable read', accessMode: 'read only' },
      );
    },
    async sitemap(): Promise<{
      products: { slug: string; updatedAt: string }[];
      categories: Category[];
    }> {
      const rows = await database
        .select({ slug: products.slug, updatedAt: products.updatedAt })
        .from(products)
        .where(
          and(
            eq(products.status, 'published'),
            sql`exists (select 1 from catalog_variants v where v.product_id = ${products.id} and v.active)`,
          ),
        );
      const allCategories = await database.select().from(categories);
      return {
        products: rows.map((row) => ({
          ...row,
          updatedAt: row.updatedAt.toISOString(),
        })),
        categories: visibleCategories(allCategories).map(categoryDto),
      };
    },
  };
}

export type CatalogService = ReturnType<typeof createCatalogService>;
