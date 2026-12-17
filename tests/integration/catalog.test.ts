import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { productInputSchema, categoryInputSchema } from '@saithoon/contracts';
import type { Product, ProductInput } from '@saithoon/contracts';
import { migrate, sql } from '@saithoon/database';
import { createFixture } from './helpers.js';

let fixture: Awaited<ReturnType<typeof createFixture>>;
let adminCookie: string;
let customerCookie: string;
const input = (overrides: Partial<ProductInput> = {}) =>
  productInputSchema.parse({
    title: 'Test snack',
    slug: `snack-${randomUUID()}`,
    description: 'Crunchy roasted chickpeas',
    status: 'published',
    productType: 'food',
    variants: [
      {
        sku: `TEST-${randomUUID()}`,
        label: '100 g pack',
        pricePaise: 12000,
        quantity: 100,
        unit: 'g',
      },
    ],
    ...overrides,
  });
// Explicitly build update inputs, keeping server-only fields out of strict schemas.
function edit(product: Product, overrides: Partial<ProductInput> = {}) {
  return {
    title: product.title,
    slug: product.slug,
    description: product.description,
    status: product.status,
    productType: product.productType,
    attributes: product.attributes,
    categoryIds: product.categories.map((category) => category.id),
    tags: product.tags,
    variants: product.variants,
    media: product.media,
    foodProfile: product.foodProfile,
    ...overrides,
    expectedVersion: product.version,
  };
}
beforeAll(async () => {
  fixture = await createFixture();
  adminCookie = await fixture.user('admin@example.test', true);
  customerCookie = await fixture.user('customer@example.test');
}, 20_000);
afterAll(async () => {
  await fixture?.close();
});

describe('Phase 1B catalog, authorization and migration', () => {
  it('reapplies reviewed migrations as a no-op and retains foundation probes', async () => {
    expect(await migrate(fixture.database.db)).toEqual([]);
    expect((await fixture.app.inject('/health')).statusCode).toBe(200);
    expect((await fixture.app.inject('/ready')).statusCode).toBe(200);
  });
  it('serializes repeated migration commands and rejects changed migration history', async () => {
    expect(
      await Promise.all([
        migrate(fixture.database.db),
        migrate(fixture.database.db),
      ]),
    ).toEqual([[], []]);
    const original = await fixture.database.db.execute<{ checksum: string }>(
      sql`select checksum from saithoon_migrations where name = '0001_identity_catalog.sql'`,
    );
    try {
      await fixture.database.db.execute(
        sql`update saithoon_migrations set checksum = 'tampered' where name = '0001_identity_catalog.sql'`,
      );
      await expect(migrate(fixture.database.db)).rejects.toThrow(
        'Applied migration changed or missing',
      );
    } finally {
      await fixture.database.db.execute(
        sql`update saithoon_migrations set checksum = ${original.rows[0]!.checksum} where name = '0001_identity_catalog.sql'`,
      );
    }
  });
  it('rejects anonymous, customer and cross-origin admin writes', async () => {
    const payload = input();
    for (const [cookie, origin, expected] of [
      ['', fixture.headers.origin, 401],
      [customerCookie, fixture.headers.origin, 403],
      [adminCookie, 'https://attacker.example', 403],
      [adminCookie, '', 403],
    ] as const) {
      const result = await fixture.app.inject({
        method: 'POST',
        url: '/api/v1/admin/products',
        headers: { cookie, ...(origin ? { origin } : {}) },
        payload,
      });
      expect(result.statusCode).toBe(expected);
    }
    expect(
      (
        await fixture.app.inject({
          url: '/api/v1/admin/products',
          headers: { cookie: customerCookie },
        })
      ).statusCode,
    ).toBe(403);
  });
  it('lets an administrator create a draft, publish it and archive it', async () => {
    const created = await fixture.app.inject({
      method: 'POST',
      url: '/api/v1/admin/products',
      headers: { ...fixture.headers, cookie: adminCookie },
      payload: input({ status: 'draft' }),
    });
    expect(created.statusCode, created.body).toBe(201);
    const draft = created.json<Product>();
    expect(
      (await fixture.app.inject(`/api/v1/products/${draft.slug}`)).statusCode,
    ).toBe(404);
    const published = await fixture.app.inject({
      method: 'PUT',
      url: `/api/v1/admin/products/${draft.id}`,
      headers: { ...fixture.headers, cookie: adminCookie },
      payload: edit(draft, { status: 'published' }),
    });
    expect(published.statusCode, published.body).toBe(200);
    expect(
      (await fixture.app.inject(`/api/v1/products/${draft.slug}`)).statusCode,
    ).toBe(200);
    const archive = await fixture.app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/products/${draft.id}`,
      headers: { ...fixture.headers, cookie: adminCookie },
      payload: { expectedVersion: published.json<Product>().version },
    });
    expect(archive.statusCode).toBe(200);
    expect(
      (await fixture.app.inject(`/api/v1/products/${draft.slug}`)).statusCode,
    ).toBe(404);
  });
  it('validates integer money, MRP and unknown fields at the API boundary', async () => {
    for (const bad of [
      { pricePaise: 1.1 },
      { pricePaise: -1 },
      { pricePaise: 1000, mrpPaise: 500 },
    ]) {
      const payload = input();
      Object.assign(payload.variants[0]!, bad);
      const response = await fixture.app.inject({
        method: 'POST',
        url: '/api/v1/admin/products',
        headers: { ...fixture.headers, cookie: adminCookie },
        payload,
      });
      expect(response.statusCode).toBe(400);
    }
    expect(
      (
        await fixture.app.inject({
          method: 'POST',
          url: '/api/v1/admin/products',
          headers: { ...fixture.headers, cookie: adminCookie },
          payload: { ...input(), stock: 999 },
        })
      ).statusCode,
    ).toBe(400);
  });
  it('enforces globally unique SKUs under concurrent creation with full rollback', async () => {
    const first = input();
    const second = input({ variants: first.variants });
    const outcomes = await Promise.allSettled([
      fixture.catalog.createProduct(first),
      fixture.catalog.createProduct(second),
    ]);
    expect(
      outcomes.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      outcomes.filter((result) => result.status === 'rejected'),
    ).toHaveLength(1);
    const result = await fixture.database.db.execute(
      sql`select count(*)::integer as count from catalog_products where slug in (${first.slug}, ${second.slug})`,
    );
    expect(result.rows).toEqual([{ count: 1 }]);
    const aliases = await fixture.database.db.execute(
      sql`select count(*)::integer as count from catalog_product_slugs where slug in (${first.slug}, ${second.slug})`,
    );
    expect(aliases.rows).toEqual([{ count: 1 }]);
  });
  it('normalizes HTTP SKU input and rejects a case-insensitive duplicate', async () => {
    const payload = input();
    payload.variants[0]!.sku = payload.variants[0]!.sku.toLowerCase();
    const created = await fixture.app.inject({
      method: 'POST',
      url: '/api/v1/admin/products',
      headers: { ...fixture.headers, cookie: adminCookie },
      payload,
    });
    expect(created.statusCode, created.body).toBe(201);
    expect(created.json<Product>().variants[0]!.sku).toBe(
      payload.variants[0]!.sku.toUpperCase(),
    );
    const duplicate = await fixture.app.inject({
      method: 'POST',
      url: '/api/v1/admin/products',
      headers: { ...fixture.headers, cookie: adminCookie },
      payload: {
        ...payload,
        slug: `other-${randomUUID()}`,
        variants: payload.variants.map((variant) => ({
          ...variant,
          sku: variant.sku.toUpperCase(),
        })),
      },
    });
    expect(duplicate.statusCode).toBe(409);
  });
  it('preserves variant IDs and allows only one concurrent edit from a given version', async () => {
    const product = await fixture.catalog.createProduct(input());
    const results = await Promise.allSettled([
      fixture.catalog.updateProduct(
        product.id,
        edit(product, { title: 'Edit one' }),
      ),
      fixture.catalog.updateProduct(
        product.id,
        edit(product, { title: 'Edit two' }),
      ),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    const saved = await fixture.catalog.getProduct(product.id, true);
    expect(saved.variants[0]?.id).toBe(product.variants[0]?.id);
    expect(saved.version).toBe(2);
    await expect(
      fixture.catalog.updateProduct(
        saved.id,
        edit(saved, {
          variants: [{ ...saved.variants[0]!, id: randomUUID() }],
        }),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
  });
  it('reserves historical product URLs and hides old URLs after unpublishing', async () => {
    const product = await fixture.catalog.createProduct(input());
    const changed = await fixture.catalog.updateProduct(
      product.id,
      edit(product, { slug: `renamed-${randomUUID()}` }),
    );
    expect((await fixture.catalog.getProduct(product.slug)).slug).toBe(
      changed.slug,
    );
    await expect(
      fixture.catalog.createProduct(input({ slug: product.slug })),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await fixture.catalog.updateProduct(
      changed.id,
      edit(changed, { status: 'draft' }),
    );
    await expect(
      fixture.catalog.getProduct(product.slug),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('rolls back a failed multi-variant update and preserves the previous version', async () => {
    const first = await fixture.catalog.createProduct(input());
    const second = await fixture.catalog.createProduct(input());
    await expect(
      fixture.catalog.updateProduct(
        first.id,
        edit(first, {
          title: 'Must roll back',
          variants: [{ ...first.variants[0]!, sku: second.variants[0]!.sku }],
        }),
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    const unchanged = await fixture.catalog.getProduct(first.id, true);
    expect(unchanged.title).toBe(first.title);
    expect(unchanged.version).toBe(first.version);
    expect(unchanged.variants[0]?.active).toBe(true);
  });
  it('prevents category cycles and redirects descendant paths after a parent rename', async () => {
    const root = await fixture.catalog.createCategory(
      categoryInputSchema.parse({ name: 'Root', slug: `root-${randomUUID()}` }),
    );
    const child = await fixture.catalog.createCategory(
      categoryInputSchema.parse({
        name: 'Child',
        slug: 'child',
        parentId: root.id,
      }),
    );
    const version = root.version;
    const rootInput = {
      name: root.name,
      slug: root.slug,
      description: root.description,
      parentId: root.parentId,
      active: root.active,
    };
    await expect(
      fixture.catalog.updateCategory(root.id, {
        ...rootInput,
        parentId: child.id,
        expectedVersion: version,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    const renamed = await fixture.catalog.updateCategory(root.id, {
      ...rootInput,
      slug: `tree-${randomUUID()}`,
      expectedVersion: version,
    });
    expect((await fixture.catalog.getCategory(child.slugPath)).slugPath).toBe(
      `${renamed.slugPath}/child`,
    );
    await fixture.catalog.updateCategory(root.id, {
      ...rootInput,
      slug: renamed.slug,
      active: false,
      expectedVersion: renamed.version,
    });
    await expect(
      fixture.catalog.getCategory(child.slugPath),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('serializes concurrent category moves so reciprocal parents cannot create a cycle', async () => {
    const a = await fixture.catalog.createCategory(
      categoryInputSchema.parse({ name: 'A', slug: `a-${randomUUID()}` }),
    );
    const b = await fixture.catalog.createCategory(
      categoryInputSchema.parse({ name: 'B', slug: `b-${randomUUID()}` }),
    );
    const results = await Promise.allSettled([
      fixture.catalog.updateCategory(a.id, {
        name: a.name,
        slug: a.slug,
        description: '',
        active: true,
        parentId: b.id,
        expectedVersion: 1,
      }),
      fixture.catalog.updateCategory(b.id, {
        name: b.name,
        slug: b.slug,
        description: '',
        active: true,
        parentId: a.id,
        expectedVersion: 1,
      }),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
  });
  it('filters published variants by category, tag, price, availability and indexed text search', async () => {
    const category = await fixture.catalog.createCategory(
      categoryInputSchema.parse({
        name: 'Filters',
        slug: `filters-${randomUUID()}`,
      }),
    );
    const tag = `tag-${randomUUID()}`;
    const child = await fixture.catalog.createCategory(
      categoryInputSchema.parse({
        name: 'Filter child',
        slug: 'child',
        parentId: category.id,
      }),
    );
    const product = await fixture.catalog.createProduct(
      input({
        title: 'Cardamom Crunch',
        categoryIds: [category.id, child.id],
        tags: [tag],
        variants: [
          {
            ...input().variants[0]!,
            pricePaise: 12500,
            availability: 'available',
          },
          {
            ...input().variants[0]!,
            pricePaise: 30000,
            availability: 'unavailable',
          },
        ],
      }),
    );
    const response = await fixture.app.inject(
      `/api/v1/products?category=${category.slugPath}&tag=${tag}&minPrice=12000&maxPrice=13000&availability=available&q=cardamom`,
    );
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().items.map((item: Product) => item.id)).toEqual([
      product.id,
    ]);
    expect(response.json().facets.categories[0].count).toBe(1);
    expect(response.json().facets.availability).toEqual([
      { value: 'available', count: 1 },
    ]);
    // Assigning both parent and child must not count the product twice.
    expect(response.json().facets.categories).toHaveLength(2);
    expect(
      (
        await fixture.app.inject(
          `/api/v1/products?tag=${tag}&maxPrice=13000&availability=unavailable`,
        )
      ).json().total,
    ).toBe(0);
    expect(
      (await fixture.app.inject('/api/v1/products?minPrice=100&maxPrice=1'))
        .statusCode,
    ).toBe(400);
  });
  it('supports non-food attributes and optional food profiles without schema changes', async () => {
    const product = await fixture.catalog.createProduct(
      input({
        productType: 'general',
        attributes: {
          material: 'glass',
          capacityMl: 500,
          dishwasherSafe: true,
          colors: ['clear', 'green'],
        },
      }),
    );
    expect((await fixture.catalog.getProduct(product.slug)).attributes).toEqual(
      product.attributes,
    );
    expect(product.foodProfile).toBeNull();
  });
  it('validates image uploads, protects writes and serves stored media safely', async () => {
    expect(
      (
        await fixture.app.inject({
          method: 'POST',
          url: '/api/v1/admin/media',
          headers: { 'content-type': 'image/png' },
          payload: Buffer.from('bad'),
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await fixture.app.inject({
          method: 'POST',
          url: '/api/v1/admin/media',
          headers: {
            ...fixture.headers,
            cookie: adminCookie,
            'content-type': 'image/png',
          },
          payload: Buffer.from('bad'),
        })
      ).statusCode,
    ).toBe(400);
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADklEQVQImWP4DwYMEAoAU7oL9W/sIDEAAAAASUVORK5CYII=',
      'base64',
    );
    const uploaded = await fixture.app.inject({
      method: 'POST',
      url: '/api/v1/admin/media',
      headers: {
        ...fixture.headers,
        cookie: adminCookie,
        'content-type': 'image/png',
      },
      payload: png,
    });
    expect(uploaded.statusCode, uploaded.body).toBe(201);
    const media = await fixture.app.inject(
      `/api/v1/media/${uploaded.json().key}`,
    );
    expect(media.statusCode).toBe(200);
    expect(media.headers['x-content-type-options']).toBe('nosniff');
    await expect(
      fixture.catalog.createProduct(
        input({
          media: [{ storageKey: `${randomUUID()}.webp`, alt: 'Missing' }],
        }),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
  });
  it('publishes OpenAPI contracts and excludes non-public products from sitemap', async () => {
    const draft = await fixture.catalog.createProduct(
      input({ status: 'draft' }),
    );
    const spec = await fixture.app.inject('/api/v1/openapi.json');
    expect(spec.statusCode).toBe(200);
    expect(spec.json().paths['/api/v1/products']).toBeDefined();
    const sitemap = await fixture.catalog.sitemap();
    expect(
      sitemap.products.some((product) => product.slug === draft.slug),
    ).toBe(false);
  });
});
