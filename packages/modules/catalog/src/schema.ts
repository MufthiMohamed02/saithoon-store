import {
  pgTable,
  uuid,
  text,
  boolean,
  integer,
  jsonb,
  timestamp,
  primaryKey,
} from 'drizzle-orm/pg-core';
import type { ProductInput } from '@saithoon/contracts';

export const categories = pgTable('catalog_categories', {
  id: uuid('id').primaryKey(),
  parentId: uuid('parent_id'),
  name: text('name').notNull(),
  slug: text('slug').notNull(),
  slugPath: text('slug_path').notNull().unique(),
  description: text('description').notNull(),
  active: boolean('active').notNull(),
  version: integer('version').notNull().default(1),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});
export const categorySlugs = pgTable('catalog_category_slugs', {
  slug: text('slug').primaryKey(),
  categoryId: uuid('category_id')
    .notNull()
    .references(() => categories.id),
});
export const products = pgTable('catalog_products', {
  id: uuid('id').primaryKey(),
  title: text('title').notNull(),
  slug: text('slug').notNull().unique(),
  description: text('description').notNull(),
  status: text('status').$type<ProductInput['status']>().notNull(),
  productType: text('product_type')
    .$type<ProductInput['productType']>()
    .notNull(),
  attributes: jsonb('attributes').$type<ProductInput['attributes']>().notNull(),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});
export const productSlugs = pgTable('catalog_product_slugs', {
  slug: text('slug').primaryKey(),
  productId: uuid('product_id')
    .notNull()
    .references(() => products.id),
});
export const variants = pgTable('catalog_variants', {
  id: uuid('id').primaryKey(),
  productId: uuid('product_id')
    .notNull()
    .references(() => products.id),
  sku: text('sku').notNull().unique(),
  label: text('label').notNull(),
  pricePaise: integer('price_paise').notNull(),
  mrpPaise: integer('mrp_paise'),
  currency: text('currency').$type<'INR'>().notNull(),
  quantity: integer('quantity').notNull(),
  unit: text('unit')
    .$type<ProductInput['variants'][number]['unit']>()
    .notNull(),
  weightGrams: integer('weight_grams'),
  options: jsonb('options').$type<ProductInput['attributes']>().notNull(),
  active: boolean('active').notNull(),
  availability: text('availability')
    .$type<'available' | 'unavailable'>()
    .notNull(),
  taxClassification: text('tax_classification'),
});
export const productCategories = pgTable(
  'catalog_product_categories',
  {
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id),
  },
  (table) => [primaryKey({ columns: [table.productId, table.categoryId] })],
);
export const tags = pgTable('catalog_tags', {
  id: uuid('id').primaryKey(),
  slug: text('slug').notNull().unique(),
});
export const productTags = pgTable(
  'catalog_product_tags',
  {
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    tagId: uuid('tag_id')
      .notNull()
      .references(() => tags.id),
  },
  (table) => [primaryKey({ columns: [table.productId, table.tagId] })],
);
export const foodProfiles = pgTable('catalog_food_profiles', {
  productId: uuid('product_id')
    .primaryKey()
    .references(() => products.id),
  profile: jsonb('profile')
    .$type<NonNullable<ProductInput['foodProfile']>>()
    .notNull(),
});
export const media = pgTable('catalog_media', {
  id: uuid('id').primaryKey(),
  productId: uuid('product_id')
    .notNull()
    .references(() => products.id),
  storageKey: text('storage_key').notNull(),
  alt: text('alt').notNull(),
  position: integer('position').notNull(),
});
