import {
  getApiEnvironment,
  getLocalPaths,
  loadWorkspaceEnv,
} from '@saithoon/config';
import { createDatabase } from '@saithoon/database';
import { createCatalogService } from '@saithoon/catalog';
import { DiskObjectStorage } from '@saithoon/integrations';
import { productInputSchema, categoryInputSchema } from '@saithoon/contracts';

loadWorkspaceEnv();
const env = getApiEnvironment();
if (!['local', 'test'].includes(env.APP_ENV))
  throw new Error('Demo seed is permitted only in local/test environments.');
const database = createDatabase({ connectionString: env.DATABASE_URL });
const storage = new DiskObjectStorage(getLocalPaths().uploads);
const catalog = createCatalogService(database.db, storage);
const examples = [
  ['Banana Chips', 'snacks', 'Banana, coconut oil, salt', 'banana', 8900],
  [
    'Pepper Murukku',
    'snacks',
    'Rice flour, gram flour, pepper, oil, salt',
    'pepper',
    7900,
  ],
  ['Roasted Chana', 'snacks', 'Chickpeas, salt', 'chana', 5900],
  [
    'Masala Peanuts',
    'snacks',
    'Peanuts, gram flour, spices, oil',
    'peanuts',
    6900,
  ],
  [
    'Ribbon Pakoda',
    'snacks',
    'Rice flour, gram flour, chilli, oil',
    'ribbon',
    8500,
  ],
  ['Spiced Cashews', 'snacks', 'Cashews, pepper, salt', 'cashews', 24900],
  ['Coconut Ladoo', 'sweets', 'Coconut, sugar, milk', 'coconut', 12900],
  ['Sesame Chikki', 'sweets', 'Sesame, jaggery', 'sesame', 9900],
  ['Peanut Chikki', 'sweets', 'Peanuts, jaggery', 'chikki', 8900],
  ['Mysore Pak', 'sweets', 'Gram flour, ghee, sugar', 'mysore', 15900],
  ['Jaggery Bites', 'sweets', 'Cane jaggery', 'jaggery', 7900],
  ['Dry Fruit Mix', 'sweets', 'Almonds, cashews, raisins', 'dry-fruit', 22900],
  ['Idli Podi', 'pantry', 'Lentils, chilli, sesame, salt', 'podi', 9900],
  [
    'Sambar Powder',
    'pantry',
    'Coriander, lentils, chilli, spices',
    'sambar',
    8900,
  ],
  ['Rasam Powder', 'pantry', 'Pepper, cumin, coriander, chilli', 'rasam', 7900],
  ['Filter Coffee', 'pantry', 'Roasted coffee', 'coffee', 18900],
  ['Millet Flour', 'pantry', 'Finger millet', 'millet', 6900],
  ['Turmeric Powder', 'pantry', 'Turmeric', 'turmeric', 5900],
] as const;
function illustration(title: string, index: number): Uint8Array {
  const colors = [
    '#c58a45',
    '#9d553c',
    '#768449',
    '#c49c68',
    '#65775a',
    '#ad744c',
  ];
  const color = colors[index % colors.length];
  return new TextEncoder().encode(
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="720" viewBox="0 0 640 720"><rect width="640" height="720" fill="#f1ebdd"/><ellipse cx="320" cy="609" rx="168" ry="25" fill="#ddd4c3"/><path d="M194 120 Q320 100 446 120 L464 600 Q320 620 176 600Z" fill="${color}"/><path d="M194 120 Q320 100 446 120 L448 150 Q320 133 192 150Z" fill="#ffffff" opacity=".25"/><rect x="205" y="230" width="230" height="242" rx="3" fill="#fcf8ed"/><text x="320" y="273" text-anchor="middle" fill="#283c2f" font-family="Georgia,serif" font-size="28">Saithoon</text><path d="M275 294h90" stroke="#b6a984"/><circle cx="320" cy="345" r="30" fill="${color}" opacity=".2"/><path d="M304 357q-6-36 28-40q4 30-28 40m0 0 20-27" stroke="${color}" stroke-width="3" fill="none"/>${title
      .split(' ')
      .map(
        (line, lineIndex) =>
          `<text x="320" y="${404 + lineIndex * 23}" text-anchor="middle" fill="#283c2f" font-family="Georgia,serif" font-size="21">${line}</text>`,
      )
      .join(
        '',
      )}<text x="320" y="549" text-anchor="middle" fill="#fff8ea" font-family="sans-serif" font-size="11" letter-spacing="2">DEMO PACKAGING</text></svg>`,
  );
}
try {
  const existingCategories = await catalog.listCategories(true);
  const categoryIds = new Map<string, string>();
  for (const [slug, name, description] of [
    ['snacks', 'Savoury snacks', 'A little crunch for your everyday pause.'],
    ['sweets', 'Sweet favourites', 'Small treats for moments worth sharing.'],
    ['pantry', 'Pantry essentials', 'Familiar ingredients for your kitchen.'],
    ['home', 'For the home', 'Everyday companions beyond the pantry.'],
  ] as const) {
    const category =
      existingCategories.find((item) => item.slug === slug) ??
      (await catalog.createCategory(
        categoryInputSchema.parse({ slug, name, description }),
      ));
    categoryIds.set(slug, category.id);
  }
  // Original URLs stay reserved after renames, so repeat seed also preserves renamed products.
  const existingSkus = new Set<string>();
  for (let page = 1; ; page++) {
    const existing = await catalog.listProducts(
      { page, pageSize: 50, sort: 'name' },
      true,
    );
    for (const product of existing.items)
      for (const variant of product.variants) existingSkus.add(variant.sku);
    if (page * existing.pageSize >= existing.total) break;
  }
  let created = 0;
  for (const [
    index,
    [title, category, ingredients, shortName, pricePaise],
  ] of examples.entries()) {
    const slug = title.toLowerCase().replaceAll(' ', '-');
    if (existingSkus.has(`ST-${shortName.toUpperCase()}-100`)) continue;
    const image = await storage.put(illustration(title, index), 'svg');
    const foodAllergens = /peanut/i.test(ingredients)
      ? ['Peanuts']
      : /milk|ghee/i.test(ingredients)
        ? ['Milk']
        : /sesame/i.test(ingredients)
          ? ['Sesame']
          : /cashew|almond/i.test(ingredients)
            ? ['Tree nuts']
            : [];
    await catalog.createProduct(
      productInputSchema.parse({
        title,
        slug,
        description: `${title}, a familiar favourite for your pantry. This is fictional demo catalog data for local development. Review ingredients and label details before publishing real products.`,
        status: index >= 16 ? 'draft' : 'published',
        productType: 'food',
        attributes: { demo: true },
        categoryIds: [categoryIds.get(category)],
        tags: [
          'demo',
          category === 'snacks'
            ? 'tea-time'
            : category === 'sweets'
              ? 'to-share'
              : 'kitchen',
        ],
        variants: [100, 250].map((weight, position) => ({
          sku: `ST-${shortName.toUpperCase()}-${weight}`,
          label: `${weight} g pack`,
          pricePaise: pricePaise * (position + 1),
          mrpPaise: (pricePaise + 1000) * (position + 1),
          quantity: weight,
          unit: 'g',
          weightGrams: weight,
          availability:
            index === 5 || index === 11 ? 'unavailable' : 'available',
        })),
        media: [
          {
            storageKey: image.key,
            alt: `Illustrated demo package of ${title}`,
          },
        ],
        foodProfile: {
          ingredients,
          allergens: foodAllergens,
          nutrition: {},
          dietaryType: 'vegetarian',
          manufacturer: 'Demo manufacturer — replace before launch',
          countryOfOrigin: 'India (demo)',
          storageInstructions:
            'Store in a cool, dry place. Demo guidance only.',
          shelfLifeDays: null,
          labelNotes:
            'Fictional label data. Nutrition, claims and regulatory declarations require verification.',
        },
      }),
    );
    created++;
  }
  if (!existingSkus.has('ST-JAR-500')) {
    const image = await storage.put(illustration('Storage Jar', 4), 'svg');
    await catalog.createProduct(
      productInputSchema.parse({
        title: 'Pantry Storage Jar',
        slug: 'pantry-storage-jar',
        description:
          'A fictional non-food item demonstrating a catalog that grows beyond food.',
        productType: 'general',
        status: 'published',
        attributes: {
          material: 'glass',
          capacityMl: 500,
          dishwasherSafe: true,
        },
        categoryIds: [categoryIds.get('home')],
        tags: ['demo', 'kitchen'],
        variants: [
          {
            sku: 'ST-JAR-500',
            label: '500 ml jar',
            quantity: 1,
            unit: 'piece',
            pricePaise: 19900,
          },
        ],
        media: [
          {
            storageKey: image.key,
            alt: 'Illustrated demo packaging for a storage jar',
          },
        ],
      }),
    );
    created++;
  }
  console.info(
    `Demo seed complete: ${created} new products. Existing products preserved. No accounts or credentials created.`,
  );
} finally {
  await database.close();
}
