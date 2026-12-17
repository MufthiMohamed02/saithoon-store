-- Phase 1B expansion only. Apply explicitly with pnpm db:migrate.
-- Old Phase 1A binaries remain compatible: no existing table/column is changed.
CREATE TABLE identity_users (
  id text PRIMARY KEY, name text NOT NULL, email text NOT NULL UNIQUE,
  email_verified boolean NOT NULL DEFAULT false, image text,
  role text NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'admin')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX identity_users_normalized_email ON identity_users (lower(email));
CREATE TABLE identity_sessions (
  id text PRIMARY KEY, token text NOT NULL UNIQUE, expires_at timestamptz NOT NULL,
  user_id text NOT NULL REFERENCES identity_users(id) ON DELETE CASCADE,
  ip_address text, user_agent text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX identity_sessions_user ON identity_sessions(user_id);
CREATE INDEX identity_sessions_expiry ON identity_sessions(expires_at);
CREATE TABLE identity_accounts (
  id text PRIMARY KEY, account_id text NOT NULL, provider_id text NOT NULL,
  user_id text NOT NULL REFERENCES identity_users(id) ON DELETE CASCADE,
  access_token text, refresh_token text, id_token text, scope text, password text,
  access_token_expires_at timestamptz, refresh_token_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(provider_id, account_id)
);
CREATE INDEX identity_accounts_user ON identity_accounts(user_id);
CREATE TABLE identity_verifications (
  id text PRIMARY KEY, identifier text NOT NULL, value text NOT NULL, expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX identity_verifications_identifier ON identity_verifications(identifier);

CREATE TABLE catalog_categories (
  id uuid PRIMARY KEY, parent_id uuid REFERENCES catalog_categories(id) ON DELETE RESTRICT,
  name text NOT NULL, slug text NOT NULL, slug_path text NOT NULL UNIQUE,
  description text NOT NULL DEFAULT '', active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (id <> parent_id), CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);
CREATE INDEX catalog_categories_parent ON catalog_categories(parent_id);
CREATE TABLE catalog_category_slugs (
  slug text PRIMARY KEY, category_id uuid NOT NULL REFERENCES catalog_categories(id) ON DELETE RESTRICT
);
CREATE INDEX catalog_category_slugs_entity ON catalog_category_slugs(category_id);
CREATE FUNCTION catalog_reject_category_cycle() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(741002);
  IF NEW.parent_id IS NOT NULL AND EXISTS (
    WITH RECURSIVE ancestors AS (
      SELECT id, parent_id FROM catalog_categories WHERE id = NEW.parent_id
      UNION SELECT c.id, c.parent_id FROM catalog_categories c JOIN ancestors a ON c.id = a.parent_id
    ) SELECT 1 FROM ancestors WHERE id = NEW.id
  ) THEN RAISE EXCEPTION 'Category cycle' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER catalog_category_cycle BEFORE INSERT OR UPDATE OF parent_id ON catalog_categories
FOR EACH ROW EXECUTE FUNCTION catalog_reject_category_cycle();

CREATE TABLE catalog_products (
  id uuid PRIMARY KEY, title text NOT NULL, slug text NOT NULL UNIQUE, description text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  product_type text NOT NULL CHECK (product_type IN ('food', 'general')),
  attributes jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(attributes) = 'object'),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  search_document tsvector GENERATED ALWAYS AS (to_tsvector('english', title || ' ' || description)) STORED,
  CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);
CREATE INDEX catalog_products_search ON catalog_products USING gin(search_document);
CREATE INDEX catalog_products_status_created ON catalog_products(status, created_at DESC);
CREATE TABLE catalog_product_slugs (
  slug text PRIMARY KEY, product_id uuid NOT NULL REFERENCES catalog_products(id) ON DELETE RESTRICT
);
CREATE INDEX catalog_product_slugs_entity ON catalog_product_slugs(product_id);
CREATE TABLE catalog_variants (
  id uuid PRIMARY KEY, product_id uuid NOT NULL REFERENCES catalog_products(id) ON DELETE RESTRICT,
  sku text NOT NULL UNIQUE CHECK (sku = upper(sku) AND sku ~ '^[A-Z0-9][A-Z0-9_-]*$'), label text NOT NULL,
  price_paise integer NOT NULL CHECK (price_paise >= 0), mrp_paise integer CHECK (mrp_paise >= price_paise),
  currency text NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'), quantity integer NOT NULL CHECK (quantity > 0),
  unit text NOT NULL CHECK (unit IN ('g','kg','ml','l','piece')), weight_grams integer CHECK (weight_grams > 0),
  options jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(options) = 'object'), active boolean NOT NULL DEFAULT true,
  availability text NOT NULL DEFAULT 'available' CHECK (availability IN ('available', 'unavailable')),
  tax_classification text
);
CREATE INDEX catalog_variants_product ON catalog_variants(product_id);
CREATE INDEX catalog_variants_price ON catalog_variants(price_paise) WHERE active;
CREATE TABLE catalog_product_categories (
  product_id uuid NOT NULL REFERENCES catalog_products(id) ON DELETE RESTRICT,
  category_id uuid NOT NULL REFERENCES catalog_categories(id) ON DELETE RESTRICT, PRIMARY KEY(product_id, category_id)
);
CREATE INDEX catalog_product_categories_category ON catalog_product_categories(category_id, product_id);
CREATE TABLE catalog_tags (id uuid PRIMARY KEY, slug text NOT NULL UNIQUE);
CREATE TABLE catalog_product_tags (
  product_id uuid NOT NULL REFERENCES catalog_products(id) ON DELETE RESTRICT,
  tag_id uuid NOT NULL REFERENCES catalog_tags(id) ON DELETE RESTRICT, PRIMARY KEY(product_id, tag_id)
);
CREATE INDEX catalog_product_tags_tag ON catalog_product_tags(tag_id, product_id);
CREATE TABLE catalog_food_profiles (
  product_id uuid PRIMARY KEY REFERENCES catalog_products(id) ON DELETE RESTRICT,
  profile jsonb NOT NULL CHECK (jsonb_typeof(profile) = 'object')
);
CREATE TABLE catalog_media (
  id uuid PRIMARY KEY, product_id uuid NOT NULL REFERENCES catalog_products(id) ON DELETE RESTRICT,
  storage_key text NOT NULL, alt text NOT NULL CHECK (length(alt) > 0), position integer NOT NULL CHECK (position >= 0),
  UNIQUE(product_id, position)
);
