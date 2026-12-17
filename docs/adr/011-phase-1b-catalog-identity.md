# ADR-011: Phase 1B identity, catalog and local SEO

Status: implementation choices within the approved architecture.
Date: 2026-11-20.

## Identity and local adapters

Better Auth 1.7.25 uses its Drizzle PostgreSQL adapter with transactions and DB
sessions. Email verification is required; passwords are handled by Better Auth.
Cookies are HttpOnly/SameSite=Lax, Secure with HTTPS. Cookie session caching is
disabled so role changes and revocation take effect immediately. Origin/CSRF
checking remains enabled even in tests. Customer is the only public signup role;
the trusted `admin:grant` CLI promotes an already verified account. Google is an
optional configured provider; automatic account linking is disabled.

All browser calls use Next's same-origin `/api/*` proxy. SSR uses the internal API
URL and forwards cookies only for authenticated calls. The web app cannot import
backend modules/tables. Fastify owns request validation and authorization. Domain
services expose interfaces without Fastify/Next imports. ESLint enforces these
entrypoint boundaries and rejects cross-module schema imports.

`Mailer` captures local mail as private ignored files; nothing is sent externally.
Better Auth schedules signup verification mail after its transaction. Mail failure
does not silently verify an account; verification can be resent. Reset links are
single-use and resetting revokes sessions. Durable notification retry/outbox
belongs to later milestones. Current auth rate limits are process-local and reset
on restart; production rate-limit/proxy review remains a Phase 3 task.

`ObjectStorage` has a disk adapter. Uploads are admin-only with origin checking,
size/pixel bounds, actual decoding and WebP re-encoding without metadata. Public
objects have immutable random keys, nosniff and restrictive CSP. Only the trusted
seed writes SVG. Removed/unattached media is retained; garbage collection and
provider transfer are later operational work. Storage reads finish before catalog
write transactions so a future network-backed adapter does not extend DB locks.

## Catalog consistency

Catalog writes update a complete aggregate in one transaction. Product row locks
and `expectedVersion` reject stale editors. Database uniqueness decides concurrent
SKU claims; a failed nested write rolls back products, variants and links. Retired
variants and archived products keep their identifiers. Slug aliases are reserved
forever and web pages redirect historical URLs to their current canonical URL.
Inactive category ancestors hide category descendants without implicitly changing
the publication state of independently addressable products.

Category moves serialize under one short advisory lock. Read aggregates use a
repeatable-read snapshot so variants and product status cannot come from different
committed versions. Prices are integer paise; decimal UI strings are parsed using
integer arithmetic. MRP is descriptive; no GST calculation or inclusive-pricing
policy is implied. General products have validated bounded JSONB attributes;
food label data is optional and does not create lot/expiry operations.

PostgreSQL FTS plus indexed relational filters handles current search. Price and
availability must match the same active variant. Facets count the filtered product
set; category counts include descendants and deduplicate multi-category products.
Availability is a manual merchandising label, not stock or a reservation. Phase
1C must introduce authoritative inventory separately and revalidate at checkout.

## Rendering and SEO

Next renders public data on each request (`no-store`/dynamic SSR). This deliberately
avoids stale publication/price state before a measured cache/invalidation strategy
exists; immutable images are cached. Build does not require the API or database.
Metadata is resolved before streaming for all user agents, and there is no global
loading boundary. This trades a short initial wait for reliable 404/308 statuses
on missing/renamed catalog URLs and redirect statuses on protected pages. Loading
boundaries added later must sit after authorization and canonical-path decisions.
Canonical metadata, category/product historical redirects, sitemap and escaped
ProductGroup/variant JSON-LD are included. Filtered views are noindex and canonical
to their base page; only public products/categories enter the sitemap. Local/test
sites are noindex. Live crawling and rich-result eligibility are not claimed.

No architectural platform changes, paid service, Redis, search daemon or worker
were introduced. Shipping, lot workflows and tax policy remain open. Phase 1C is
not authorized by this implementation and requires the next milestone instruction.
