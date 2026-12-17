import { z } from 'zod';

export const uuidSchema = z.uuid();
export const slugSchema = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const moneySchema = z.number().int().min(0).max(2_147_483_647);
const attributeValue = z.union([
  z.string().max(500),
  z.number().finite(),
  z.boolean(),
  z.array(z.string().max(100)).max(20),
]);
export const attributesSchema = z
  .record(z.string().min(1).max(60), attributeValue)
  .refine((value) => Object.keys(value).length <= 30, 'At most 30 attributes');

export const categoryInputSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    slug: slugSchema,
    description: z.string().trim().max(1000).default(''),
    parentId: uuidSchema.nullable().default(null),
    active: z.boolean().default(true),
  })
  .strict();
export const categoryUpdateSchema = categoryInputSchema.extend({
  expectedVersion: z.number().int().positive(),
});
export const categorySchema = categoryInputSchema.extend({
  id: uuidSchema,
  slugPath: z.string(),
  version: z.number().int(),
  updatedAt: z.iso.datetime(),
});

export const foodProfileSchema = z
  .object({
    ingredients: z.string().max(3000),
    allergens: z.array(z.string().trim().min(1).max(100)).max(30),
    nutrition: attributesSchema.default({}),
    dietaryType: z.enum([
      'vegetarian',
      'non_vegetarian',
      'vegan',
      'unspecified',
    ]),
    manufacturer: z.string().max(500),
    countryOfOrigin: z.string().max(100),
    storageInstructions: z.string().max(1000),
    shelfLifeDays: z.number().int().min(1).max(3650).nullable(),
    labelNotes: z.string().max(2000).default(''),
  })
  .strict();

export const variantInputSchema = z
  .object({
    id: uuidSchema.optional(),
    sku: z
      .string()
      .trim()
      .toUpperCase()
      .min(2)
      .max(64)
      .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/),
    label: z.string().trim().min(1).max(120),
    pricePaise: moneySchema,
    mrpPaise: moneySchema.nullable().default(null),
    currency: z.literal('INR').default('INR'),
    quantity: z.number().int().min(1).max(1_000_000),
    unit: z.enum(['g', 'kg', 'ml', 'l', 'piece']),
    weightGrams: z
      .number()
      .int()
      .positive()
      .max(1_000_000)
      .nullable()
      .default(null),
    options: attributesSchema.default({}),
    active: z.boolean().default(true),
    availability: z.enum(['available', 'unavailable']).default('available'),
    taxClassification: z.string().max(100).nullable().default(null),
  })
  .strict()
  .refine(
    (value) => value.mrpPaise === null || value.mrpPaise >= value.pricePaise,
    'MRP cannot be less than price',
  );
export const mediaInputSchema = z
  .object({
    storageKey: z.string().regex(/^[a-f0-9-]{36}\.(webp|png|jpg|svg)$/),
    alt: z.string().trim().min(1).max(200),
  })
  .strict();
export const productInputSchema = z
  .object({
    title: z.string().trim().min(1).max(160),
    slug: slugSchema,
    description: z.string().trim().max(10_000),
    status: z.enum(['draft', 'published', 'archived']).default('draft'),
    productType: z.enum(['food', 'general']),
    attributes: attributesSchema.default({}),
    categoryIds: z.array(uuidSchema).max(12).default([]),
    tags: z.array(slugSchema).max(20).default([]),
    variants: z.array(variantInputSchema).min(1).max(30),
    media: z.array(mediaInputSchema).max(8).default([]),
    foodProfile: foodProfileSchema.nullable().default(null),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (
      new Set(value.variants.map((variant) => variant.sku)).size !==
      value.variants.length
    )
      ctx.addIssue({
        code: 'custom',
        path: ['variants'],
        message: 'SKUs must be unique',
      });
    const ids = value.variants.flatMap((variant) =>
      variant.id ? [variant.id] : [],
    );
    if (new Set(ids).size !== ids.length)
      ctx.addIssue({
        code: 'custom',
        path: ['variants'],
        message: 'Variant IDs must be unique',
      });
    if (
      value.status === 'published' &&
      !value.variants.some(
        (variant) => variant.active && variant.pricePaise > 0,
      )
    )
      ctx.addIssue({
        code: 'custom',
        path: ['variants'],
        message: 'Publishing requires an active priced variant',
      });
    if (value.productType !== 'food' && value.foodProfile !== null)
      ctx.addIssue({
        code: 'custom',
        path: ['foodProfile'],
        message: 'Food profiles belong to food products',
      });
  });
export const productUpdateSchema = productInputSchema.safeExtend({
  expectedVersion: z.number().int().positive(),
});
export const productSchema = z.object({
  id: uuidSchema,
  title: z.string(),
  slug: z.string(),
  description: z.string(),
  status: z.enum(['draft', 'published', 'archived']),
  productType: z.enum(['food', 'general']),
  attributes: attributesSchema,
  version: z.number().int(),
  updatedAt: z.iso.datetime(),
  categories: z.array(categorySchema),
  tags: z.array(z.string()),
  variants: z.array(variantInputSchema.safeExtend({ id: uuidSchema })),
  media: z.array(mediaInputSchema),
  foodProfile: foodProfileSchema.nullable(),
});
export const catalogQuerySchema = z
  .object({
    q: z.string().trim().max(120).optional(),
    category: z.string().max(500).optional(),
    tag: slugSchema.optional(),
    minPrice: z.coerce.number().int().min(0).max(2_147_483_647).optional(),
    maxPrice: z.coerce.number().int().min(0).max(2_147_483_647).optional(),
    availability: z.enum(['available', 'unavailable']).optional(),
    sort: z
      .enum(['newest', 'price_asc', 'price_desc', 'name'])
      .default('newest'),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(12),
  })
  .strict()
  .refine(
    (value) =>
      value.minPrice === undefined ||
      value.maxPrice === undefined ||
      value.minPrice <= value.maxPrice,
    'Minimum price must not exceed maximum',
  );
export const productListSchema = z.object({
  items: z.array(productSchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
  facets: z.object({
    categories: z.array(
      z.object({
        slugPath: z.string(),
        name: z.string(),
        count: z.number().int(),
      }),
    ),
    tags: z.array(z.object({ slug: z.string(), count: z.number().int() })),
    availability: z.array(
      z.object({ value: z.string(), count: z.number().int() }),
    ),
  }),
});
export const versionSchema = z
  .object({ expectedVersion: z.number().int().positive() })
  .strict();
export const apiErrorSchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});
export const sessionUserSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.email(),
  emailVerified: z.boolean(),
  role: z.enum(['customer', 'admin']),
});
export const sessionResponseSchema = z.object({
  user: sessionUserSchema.nullable(),
});
export const sitemapSchema = z.object({
  products: z.array(
    z.object({ slug: slugSchema, updatedAt: z.iso.datetime() }),
  ),
  categories: categorySchema.array(),
});
export type ProductInput = z.infer<typeof productInputSchema>;
export type ProductUpdate = z.infer<typeof productUpdateSchema>;
export type Product = z.infer<typeof productSchema>;
export type CategoryInput = z.infer<typeof categoryInputSchema>;
export type CategoryUpdate = z.infer<typeof categoryUpdateSchema>;
export type Category = z.infer<typeof categorySchema>;
export type CatalogQuery = z.infer<typeof catalogQuerySchema>;
export type ProductList = z.infer<typeof productListSchema>;
export type SessionUser = z.infer<typeof sessionUserSchema>;
