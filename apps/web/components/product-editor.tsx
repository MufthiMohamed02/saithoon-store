'use client';
import { useState } from 'react';
import type { FormEvent } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { productInputSchema } from '@saithoon/contracts';
import type { Category, Product, ProductInput } from '@saithoon/contracts';
import { parseRupees } from '@saithoon/shared-kernel';
import { clientApi } from '../lib/client-api';

const decimal = (amount: number) =>
  `${Math.floor(amount / 100)}.${String(amount % 100).padStart(2, '0')}`;
const emptyVariant = () => ({
  sku: '',
  label: '',
  pricePaise: 0,
  mrpPaise: null,
  currency: 'INR' as const,
  quantity: 100,
  unit: 'g' as const,
  weightGrams: null,
  options: {},
  active: true,
  availability: 'available' as const,
  taxClassification: null,
});
const foodDefault: NonNullable<ProductInput['foodProfile']> = {
  ingredients: '',
  allergens: [],
  nutrition: {},
  dietaryType: 'unspecified',
  manufacturer: '',
  countryOfOrigin: '',
  storageInstructions: '',
  shelfLifeDays: null,
  labelNotes: '',
};
const initialDraft = (product: Product | null): ProductInput =>
  product
    ? {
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
      }
    : {
        title: '',
        slug: '',
        description: '',
        status: 'draft',
        productType: 'food',
        attributes: {},
        categoryIds: [],
        tags: [],
        variants: [emptyVariant()],
        media: [],
        foodProfile: null,
      };

export function ProductEditor({
  product,
  categories,
}: {
  product: Product | null;
  categories: Category[];
}) {
  const [draft, setDraft] = useState(() => initialDraft(product));
  const [rows, setRows] = useState(() =>
    initialDraft(product).variants.map((value, index) => ({
      key: value.id ?? `new-${index}`,
      value,
      price: decimal(value.pricePaise),
      mrp: value.mrpPaise === null ? '' : decimal(value.mrpPaise),
      optionsJson: JSON.stringify(value.options, null, 2),
    })),
  );
  const [attributesJson, setAttributesJson] = useState(
    JSON.stringify(product?.attributes ?? {}, null, 2),
  );
  const [food, setFood] = useState(product?.foodProfile ?? foodDefault);
  const [hasFood, setHasFood] = useState(Boolean(product?.foodProfile));
  const [nutritionJson, setNutritionJson] = useState(
    JSON.stringify(product?.foodProfile?.nutrition ?? {}, null, 2),
  );
  const [tagText, setTagText] = useState(product?.tags.join(', ') ?? '');
  const [allergenText, setAllergenText] = useState(
    product?.foodProfile?.allergens.join(', ') ?? '',
  );
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const [error, setError] = useState('');
  function field<K extends keyof ProductInput>(key: K, value: ProductInput[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }
  function variantField<K extends keyof ProductInput['variants'][number]>(
    index: number,
    key: K,
    value: ProductInput['variants'][number][K],
  ) {
    setRows((current) =>
      current.map((row, position) =>
        position === index
          ? { ...row, value: { ...row.value, [key]: value } }
          : row,
      ),
    );
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const status =
        (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') ===
        'publish'
          ? 'published'
          : draft.status;
      const payload = productInputSchema.parse({
        ...draft,
        status,
        attributes: JSON.parse(attributesJson),
        tags: tagText
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean),
        variants: rows.map((row) => ({
          ...row.value,
          pricePaise: parseRupees(row.price),
          mrpPaise: row.mrp ? parseRupees(row.mrp) : null,
          options: JSON.parse(row.optionsJson),
        })),
        foodProfile:
          draft.productType === 'food' && hasFood
            ? {
                ...food,
                allergens: allergenText
                  .split(',')
                  .map((item) => item.trim())
                  .filter(Boolean),
                nutrition: JSON.parse(nutritionJson),
              }
            : null,
      });
      const saved = await clientApi<Product>(
        product
          ? `/api/v1/admin/products/${product.id}`
          : '/api/v1/admin/products',
        {
          method: product ? 'PUT' : 'POST',
          body: JSON.stringify({
            ...payload,
            ...(product ? { expectedVersion: product.version } : {}),
          }),
        },
      );
      router.push(`/admin/products/${saved.id}?saved=1`);
      router.refresh();
      setBusy(false);
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : 'Unable to save. Check your fields.',
      );
      setBusy(false);
    }
  }
  async function upload(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      if (file.size > 2 * 1024 * 1024)
        throw new Error('Choose an image smaller than 2 MB.');
      const image = await clientApi<{ key: string }>('/api/v1/admin/media', {
        method: 'POST',
        headers: { 'Content-Type': file.type },
        body: file,
      });
      setDraft((current) => ({
        ...current,
        media: [
          ...current.media,
          {
            storageKey: image.key,
            alt: (current.title || file.name).slice(0, 200),
          },
        ],
      }));
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Upload failed.');
    } finally {
      setBusy(false);
    }
  }
  async function archive() {
    if (
      !product ||
      !window.confirm(
        'Archive this product? It will disappear from the storefront.',
      )
    )
      return;
    setBusy(true);
    try {
      await clientApi(`/api/v1/admin/products/${product.id}`, {
        method: 'DELETE',
        body: JSON.stringify({ expectedVersion: product.version }),
      });
      router.push('/admin');
      router.refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to archive.');
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="product-editor">
      <div className="section-heading">
        <div>
          <Link className="breadcrumb" href="/admin">
            ← Products
          </Link>
          <h1>{product ? 'Edit product' : 'New product'}</h1>
          <p>Drafts stay private until you publish.</p>
        </div>
        <div className="button-row">
          <button className="button secondary" disabled={busy} type="submit">
            Save {draft.status === 'draft' ? 'draft' : 'changes'}
          </button>
          <button
            className="button"
            disabled={busy}
            type="submit"
            value="publish"
          >
            Save & publish
          </button>
        </div>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="editor-grid">
        <section className="panel">
          <h2>The essentials</h2>
          <label>
            Product title
            <input
              value={draft.title}
              onChange={(event) => field('title', event.target.value)}
              required
              maxLength={160}
            />
          </label>
          <label>
            URL slug
            <input
              value={draft.slug}
              onChange={(event) => field('slug', event.target.value)}
              required
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
              maxLength={80}
            />
            <span className="small muted">
              Lowercase words with hyphens. Previous URLs keep redirecting after
              a change.
            </span>
          </label>
          <label>
            Description
            <textarea
              rows={6}
              value={draft.description}
              onChange={(event) => field('description', event.target.value)}
              maxLength={10000}
            />
          </label>
          <div className="field-pair">
            <label>
              Product type
              <select
                value={draft.productType}
                onChange={(event) =>
                  field(
                    'productType',
                    event.target.value as ProductInput['productType'],
                  )
                }
              >
                <option value="food">Food</option>
                <option value="general">General / non-food</option>
              </select>
            </label>
            <label>
              Status
              <select
                value={draft.status}
                onChange={(event) =>
                  field('status', event.target.value as ProductInput['status'])
                }
              >
                <option value="draft">Draft</option>
                <option value="published">Published</option>
                <option value="archived">Archived</option>
              </select>
            </label>
          </div>
          <label>
            Tags (comma separated)
            <input
              value={tagText}
              onChange={(event) => setTagText(event.target.value)}
              placeholder="tea-time, to-share"
            />
            <span className="small muted">
              Use lowercase words and hyphens.
            </span>
          </label>
          <details>
            <summary>Descriptive attributes</summary>
            <label>
              Attributes JSON
              <textarea
                rows={5}
                value={attributesJson}
                onChange={(event) => setAttributesJson(event.target.value)}
              />
            </label>
            <p className="small muted">
              An object of text, numbers, booleans or lists of text. Suitable
              for food and non-food products.
            </p>
          </details>
        </section>
        <aside>
          <section className="panel">
            <h2>Categories</h2>
            {categories.map((category) => (
              <label className="check-label" key={category.id}>
                <input
                  type="checkbox"
                  checked={draft.categoryIds.includes(category.id)}
                  onChange={(event) =>
                    field(
                      'categoryIds',
                      event.target.checked
                        ? [...draft.categoryIds, category.id]
                        : draft.categoryIds.filter((id) => id !== category.id),
                    )
                  }
                />
                {category.slugPath}
                {!category.active && ' (hidden)'}
              </label>
            ))}
            {!categories.length && (
              <Link href="/admin/categories">Create a category first →</Link>
            )}
          </section>
          <section className="panel">
            <h2>Product images</h2>
            <p className="small muted">
              PNG, JPEG or WebP. Up to 2 MB per file; 8 images per product.
            </p>
            <label>
              Upload image
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={busy || draft.media.length >= 8}
                onChange={(event) => {
                  void upload(event.target.files?.[0]);
                  event.target.value = '';
                }}
              />
            </label>
            {draft.media.map((image, index) => (
              <div className="image-editor" key={image.storageKey}>
                <Image
                  src={`/api/v1/media/${image.storageKey}`}
                  alt={image.alt}
                  width={100}
                  height={110}
                  unoptimized
                />
                <label>
                  Image {index + 1} alternative text
                  <input
                    value={image.alt}
                    maxLength={200}
                    required
                    onChange={(event) =>
                      field(
                        'media',
                        draft.media.map((item, position) =>
                          position === index
                            ? { ...item, alt: event.target.value }
                            : item,
                        ),
                      )
                    }
                  />
                </label>
                <button
                  type="button"
                  className="text-button"
                  onClick={() =>
                    field(
                      'media',
                      draft.media.filter((_, position) => position !== index),
                    )
                  }
                >
                  Remove image
                </button>
              </div>
            ))}
          </section>
        </aside>
      </div>
      <section className="panel">
        <div className="section-heading">
          <div>
            <h2>Variants & prices</h2>
            <p className="small muted">
              Each variant has its own SKU and price. Availability is a catalog
              label; stock is managed in a later milestone.
            </p>
          </div>
          <button
            className="button secondary"
            type="button"
            disabled={rows.length >= 30}
            onClick={() =>
              setRows([
                ...rows,
                {
                  key: crypto.randomUUID(),
                  value: emptyVariant(),
                  price: '0.00',
                  mrp: '',
                  optionsJson: '{}',
                },
              ])
            }
          >
            + Add variant
          </button>
        </div>
        {rows.map((row, index) => (
          <fieldset className="variant-editor" key={row.key}>
            <legend>Variant {index + 1}</legend>
            <div className="form-grid">
              <label>
                SKU
                <input
                  value={row.value.sku}
                  required
                  maxLength={64}
                  onChange={(event) =>
                    variantField(index, 'sku', event.target.value.toUpperCase())
                  }
                />
              </label>
              <label>
                Label
                <input
                  value={row.value.label}
                  required
                  maxLength={120}
                  onChange={(event) =>
                    variantField(index, 'label', event.target.value)
                  }
                  placeholder="100 g pack"
                />
              </label>
              <label>
                Price (₹)
                <input
                  inputMode="decimal"
                  required
                  value={row.price}
                  onChange={(event) =>
                    setRows(
                      rows.map((item, position) =>
                        position === index
                          ? { ...item, price: event.target.value }
                          : item,
                      ),
                    )
                  }
                />
              </label>
              <label>
                MRP (₹, optional)
                <input
                  inputMode="decimal"
                  value={row.mrp}
                  onChange={(event) =>
                    setRows(
                      rows.map((item, position) =>
                        position === index
                          ? { ...item, mrp: event.target.value }
                          : item,
                      ),
                    )
                  }
                />
              </label>
              <label>
                Quantity
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={row.value.quantity}
                  onChange={(event) =>
                    variantField(index, 'quantity', Number(event.target.value))
                  }
                />
              </label>
              <label>
                Unit
                <select
                  value={row.value.unit}
                  onChange={(event) =>
                    variantField(
                      index,
                      'unit',
                      event.target.value as typeof row.value.unit,
                    )
                  }
                >
                  {['g', 'kg', 'ml', 'l', 'piece'].map((unit) => (
                    <option key={unit}>{unit}</option>
                  ))}
                </select>
              </label>
              <label>
                Weight (grams, optional)
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={row.value.weightGrams ?? ''}
                  onChange={(event) =>
                    variantField(
                      index,
                      'weightGrams',
                      event.target.value ? Number(event.target.value) : null,
                    )
                  }
                />
              </label>
              <label>
                Catalog availability
                <select
                  value={row.value.availability}
                  onChange={(event) =>
                    variantField(
                      index,
                      'availability',
                      event.target.value as typeof row.value.availability,
                    )
                  }
                >
                  <option value="available">Available</option>
                  <option value="unavailable">Unavailable</option>
                </select>
              </label>
            </div>
            <label className="check-label">
              <input
                type="checkbox"
                checked={row.value.active}
                onChange={(event) =>
                  variantField(index, 'active', event.target.checked)
                }
              />
              Active variant
            </label>
            <details>
              <summary>Variant metadata</summary>
              <label>
                Options JSON
                <textarea
                  value={row.optionsJson}
                  onChange={(event) =>
                    setRows(
                      rows.map((item, position) =>
                        position === index
                          ? { ...item, optionsJson: event.target.value }
                          : item,
                      ),
                    )
                  }
                  rows={3}
                />
              </label>
              <label>
                Tax classification (optional, pending verification)
                <input
                  value={row.value.taxClassification ?? ''}
                  onChange={(event) =>
                    variantField(
                      index,
                      'taxClassification',
                      event.target.value || null,
                    )
                  }
                  maxLength={100}
                />
              </label>
            </details>
            <button
              type="button"
              className="text-button danger"
              disabled={rows.length === 1}
              onClick={() =>
                setRows(rows.filter((_, position) => position !== index))
              }
            >
              Retire variant
            </button>
          </fieldset>
        ))}
      </section>
      {draft.productType === 'food' && (
        <section className="panel">
          <h2>Food & label information</h2>
          <label className="check-label">
            <input
              type="checkbox"
              checked={hasFood}
              onChange={(event) => setHasFood(event.target.checked)}
            />
            Include a food profile
          </label>
          {hasFood && (
            <>
              <div className="form-grid">
                <label>
                  Ingredients
                  <textarea
                    value={food.ingredients}
                    onChange={(event) =>
                      setFood({ ...food, ingredients: event.target.value })
                    }
                    rows={3}
                  />
                </label>
                <label>
                  Allergens (comma separated)
                  <textarea
                    value={allergenText}
                    onChange={(event) => setAllergenText(event.target.value)}
                    rows={3}
                  />
                </label>
                <label>
                  Dietary type
                  <select
                    value={food.dietaryType}
                    onChange={(event) =>
                      setFood({
                        ...food,
                        dietaryType: event.target
                          .value as typeof food.dietaryType,
                      })
                    }
                  >
                    {[
                      'unspecified',
                      'vegetarian',
                      'non_vegetarian',
                      'vegan',
                    ].map((value) => (
                      <option key={value} value={value}>
                        {value.replaceAll('_', ' ')}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Country of origin
                  <input
                    value={food.countryOfOrigin}
                    onChange={(event) =>
                      setFood({ ...food, countryOfOrigin: event.target.value })
                    }
                  />
                </label>
                <label>
                  Manufacturer details
                  <input
                    value={food.manufacturer}
                    onChange={(event) =>
                      setFood({ ...food, manufacturer: event.target.value })
                    }
                  />
                </label>
                <label>
                  Shelf life (days, optional)
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    value={food.shelfLifeDays ?? ''}
                    onChange={(event) =>
                      setFood({
                        ...food,
                        shelfLifeDays: event.target.value
                          ? Number(event.target.value)
                          : null,
                      })
                    }
                  />
                </label>
                <label>
                  Storage instructions
                  <textarea
                    value={food.storageInstructions}
                    onChange={(event) =>
                      setFood({
                        ...food,
                        storageInstructions: event.target.value,
                      })
                    }
                  />
                </label>
                <label>
                  Label notes
                  <textarea
                    value={food.labelNotes}
                    onChange={(event) =>
                      setFood({ ...food, labelNotes: event.target.value })
                    }
                  />
                </label>
              </div>
              <label>
                Nutrition JSON
                <textarea
                  value={nutritionJson}
                  onChange={(event) => setNutritionJson(event.target.value)}
                  rows={4}
                />
              </label>
              <p className="small muted">
                Product data and claims require review before launch. This form
                does not verify regulatory compliance.
              </p>
            </>
          )}
        </section>
      )}
      <div className="button-row">
        <button className="button" type="submit" disabled={busy}>
          Save product
        </button>
        {product && (
          <button
            className="button secondary danger"
            type="button"
            disabled={busy}
            onClick={archive}
          >
            Archive product
          </button>
        )}
      </div>
    </form>
  );
}
