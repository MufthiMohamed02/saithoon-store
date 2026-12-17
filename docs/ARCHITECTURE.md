# Saithoon.store — Phase 0 Architecture Blueprint

**Status:** Architectural baseline for Phase 1 implementation; business-policy decisions below remain open.  
**Business:** Single-brand commerce in India; packaged foods/snacks first, non-food later.  
**Constraints:** ₹0 local development; Windows 11 Ryzen 5, 8–16 GB RAM; no paid SaaS dependency; reusable Docker/VPS/K3s topology; backward-compatible evolution.

## Phase 1C implementation decisions (2026-11-21–23)

Phase 1C adds cart, inventory, promotions, orders, payments and checkout modules,
the additive 0002 migration and an independently started native Node worker.
The user approved local demo delivery to **622001 only at ₹30**, with a configurable
pincode/paise map, and batch/expiry tracking for food. Earliest eligible expiry is
reserved first. Production coverage and professionally verified GST mappings stay
open; the local tax adapter is an explicit synthetic fixture. New checkout is
limited to local/test environments. [ADR-012](adr/012-phase-1c-purchase.md) records
locking, retries, ownership and mock-provider decisions; the [API](API.md) and
[Windows runbook](../README.md) contain the implemented contracts and commands.

The worker only reconciles pending payments and expiry in 1C. Immutable order
events and a durable outbox are already written atomically; notification delivery,
fulfillment administration and customer polling remain Phase 1D. The historical
Phase 1A/1B sections below describe their original gates. Phase 1C is implemented
at its review gate; [verification](PHASE-1C-VERIFICATION.md) records actual checks
and limitations.

## 1. Executive design

Use a **TypeScript modular monolith**: Next.js web application, separate Fastify business API, small worker, one PostgreSQL database, and interfaces for all external services. Physical separation of web/API/worker is for runtime resource isolation; business modules remain one codebase and one transactional system. Maintain a single public origin in production with Caddy forwarding `/api/*` to Fastify and other requests to Next.js.

### Technology decision (pin actual compatible stable patch versions in lockfile)

| Component     | Selection                                     | Rationale                                                      | Deferred alternative                     |
| ------------- | --------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------- |
| Web/SEO       | Next.js App Router, React, TypeScript         | Product/category SSR, cached pages, metadata, structured data  | SvelteKit                                |
| API           | Fastify + TypeScript + Zod/OpenAPI            | Explicit typed contracts, business isolation, efficient server | Next.js-only API, NestJS                 |
| DB            | PostgreSQL                                    | ACID, row locking, JSONB, FTS, GIN/B-tree, transactions        | Other OLTP databases                     |
| SQL layer     | Drizzle ORM + reviewed SQL migrations         | Typed schema without hiding transaction SQL                    | Prisma                                   |
| Auth          | Better Auth + DB sessions                     | Self-hosted sessions, email/password + Google provider         | Custom JWT auth                          |
| Search        | PostgreSQL FTS, `pg_trgm`, indexed SQL facets | 50–500 initial SKUs; no extra daemon                           | Meilisearch/Typesense if measured        |
| Cache         | Next.js cache, HTTP cache, DB indexes         | Avoid RAM/service cost in Phase 1                              | Redis if measured                        |
| Jobs/events   | Postgres outbox + PostgreSQL worker           | Persistent retries using existing database                     | Dedicated broker at scale                |
| Order updates | Phase 1 polling; Phase 2 SSE + replay         | Low write volume, simple browser compatibility                 | WebSockets if bidirectional needs emerge |
| File storage  | Local disk behind `ObjectStorage`             | Offline dev                                                    | S3-compatible provider/R2                |
| Email         | Console/Mailpit behind `Mailer`               | Local email capture                                            | SMTP/transactional provider              |
| Payments      | Mock and COD behind `PaymentGateway`          | Offline purchasing tests                                       | Razorpay (UPI/cards/netbanking)          |
| Edge/deploy   | Caddy + containers on VPS                     | Reverse proxy, TLS, self-hostable                              | Managed platforms later                  |

**Trade-offs:** A Next.js-only app uses fewer processes and moves faster initially, but a separate Fastify API keeps checkout and streaming independently deployable. SvelteKit/Fastify may run leaner but brings a different frontend ecosystem. Do not deploy Kubernetes for MVP. K3s is an optional later verification target, particularly costly on an 8 GB Windows/WSL2 setup.

## 2. System boundary and flows

```text
Browser (storefront/admin)
  -> same public origin / Caddy (prod)
       -> Next.js (SSR, SEO, UI, cache)
       -> /api/* -> Fastify API (auth, validation, domain modules, transactions, SSE)
                              |              |             |
                              v              v             v
                        PostgreSQL       Adapter ports    Worker
                   (orders/stock/events)  (payment/email/   (PG queue,
                                          storage/search)   retries)
```

In local development: native `web` and `api` Node.js processes, one PostgreSQL container or native service, optional Mailpit; proxy configuration optional until production-parity testing. No Redis/search container required in Phase 1.

**Phase 1A implementation:** `apps/web`, `apps/api`, and shared `config`,
`contracts`, and `database` packages are the initial workspace. Worker and domain
modules remain deferred. Local PostgreSQL 18.1 uses a digest-pinned Compose image
and persistent volume, with a separate integration-test database. There are no
business tables or automatic migrations yet. See [ADR-010](adr/010-phase-1a-foundation.md),
[operational API](API.md), and [Windows runbook](../README.md).

### Module boundaries

| Module        | Owns                                             | Key contracts                           |
| ------------- | ------------------------------------------------ | --------------------------------------- |
| Identity      | Accounts, sessions, roles                        | `SessionService`, permissions           |
| Catalog       | Categories, products, variants, tags, media refs | `CatalogReader`, `CatalogAdminService`  |
| Inventory     | Balances, lots, reservations, movements          | `reserve`, `release`, `ship`, `receive` |
| Cart          | Guest/user carts, merge                          | `getCart`, `mergeGuestCart`             |
| Promotions    | Coupons, eligibility, claims                     | `pricePromotion`, `claim`, `release`    |
| Checkout      | Synchronous order placement orchestration        | `placeOrder(idempotencyKey)`            |
| Orders        | Order lines, statuses, audit events              | `OrderService`, `OrderEventsReader`     |
| Payments      | Attempts, gateway calls, verified events         | `PaymentGateway` interface              |
| Fulfillment   | Pack, ship, deliver, return                      | Transition rules                        |
| Notifications | Outbox consumers, template/send                  | `Mailer` interface                      |
| Search        | Public search/facet read model                   | `CatalogSearch` interface               |
| Admin         | Authorized workflows only                        | Calls other modules' services           |

**Boundary enforcement:** No module reaches into another module's repository for writes. Coordinated checkout operations share a controlled PostgreSQL transaction context; this is intentional in a modular monolith and not a distributed saga. Framework/web concerns stay at entrypoint/adapters. Use dependency checks/lint rules to enforce import direction.

## 3. Data blueprint

### General modeling rules

- Relational normalized identifiers for customers, variants, prices, stock, categories, orders, coupon usage and payments.
- `products.attributes_jsonb` for validated category-specific descriptive attributes. `categories.attributes_schema` or a dedicated attribute-definition table defines allowed filters and value types. New non-food categories must not require reworking core product/order tables.
- All money as integer paise and explicit currency (`INR`). Never floating-point money math. Variant weights as integer grams or another explicit measure/unit.
- Ordered, stable public slug paths with redirect support. Category tree must prohibit cycles; products can appear in multiple categories.
- Avoid over-indexing JSONB. Add targeted JSONB GIN or expression indexes only for queried fields.

### Starting tables (logical schema, not migration SQL)

| Table                           | Notable fields/invariants                                                                                             |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `categories`                    | id, parent_id FK, slug, slug_path, name, attributes schema, active; reject cycles                                     |
| `products`                      | id, slug unique, title, body, status, product_type, attributes_jsonb, timestamps                                      |
| `product_categories`            | product_id FK, category_id FK, compound unique                                                                        |
| `tags`, `product_tags`          | tag taxonomy and many-to-many relation                                                                                |
| `product_variants`              | id, product_id, SKU globally unique, options_jsonb, quantity/unit, price_paise, mrp_paise, tax classification, status |
| `food_profiles`                 | product_id unique, ingredients, allergens, nutrition, veg/non-veg, labeling/manufacturer details                      |
| `product_media`                 | product_id, storage_key, alt, position                                                                                |
| `inventory_balances`            | variant_id unique, on_hand, reserved, version; `0 <= reserved <= on_hand`                                             |
| `inventory_lots`                | id, variant_id, batch_code, expiry/best-before, on_hand, reserved; eligible allocation                                |
| `inventory_movements`           | immutable stock adjustment journal, signed delta, reason, reference                                                   |
| `users`/auth tables             | Better Auth-owned schema, application profile/roles via documented extension points                                   |
| `carts`, `cart_items`           | guest token hash or user ID, expiration, variant/quantity unique per cart                                             |
| `coupons`, `coupon_redemptions` | type, value, constraints, dates, claims/redemptions, idempotent order links                                           |
| `orders`                        | customer/guest, address snapshot, payment_state, fulfillment_state, totals, currency, idempotency key                 |
| `order_items`                   | snapshot SKU/product name/unit price/tax/quantity and fulfillment data                                                |
| `payment_attempts`              | order, provider, external identifiers, amount, state, request correlation                                             |
| `order_events`                  | order ID, monotonic per-order or globally unique event seq, actor, type, payload                                      |
| `webhook_inbox`                 | provider + provider_event_id unique, signed payload digest/state, attempts                                            |
| `outbox_events`                 | aggregate, event key/type, JSON payload, created_at, delivery status/retries                                          |

**Schema notes:** A product may have multiple variants with independent prices and stock. An order stores historic snapshots, not only mutable catalog references. Do not blindly treat food attributes as universal; food profiles and batch management stay optional for future non-food categories. Stock balances and lot allocations must reconcile transactionally. When lot tracking policy is finalized, define the lot receipt/ship workflow and schema checks explicitly.

### Important database indexes

- Unique normalized SKU and public slug; price/status B-tree for published variants.
- Category/tag join indexes and order list `(customer_id, created_at)` plus fulfillment status indexes.
- FTS `tsvector` GIN index (for title/description) and optional trigram index on user-facing name/search fields.
- Carefully selected JSONB indexes only when exposed facets need them.
- Unique `(provider, provider_event_id)` webhook inbox; scoped unique checkout idempotency key; unique payment external ref when available.

## 4. Checkout, money, stock and payments

**Stock policy:** Maintain `on_hand` (physical) and `reserved` (committed pending fulfillment). Available = `on_hand - reserved`; never make a cart act as a reservation. At checkout, atomically reserve eligible variant/lot units. At shipment, decrement physical and reserved counters. At cancellation/definitive failed payment, release reserved counts. Expired and damaged food lots are not saleable.

Example reservation query for a single variant (real implementation also coordinates lots):

```sql
UPDATE inventory_balances
SET reserved = reserved + $1, version = version + 1
WHERE variant_id = $2 AND on_hand - reserved >= $1
RETURNING variant_id, on_hand, reserved;
```

**Transaction boundary:** Load authoritative prices and rules; within one PG transaction validate idempotency, acquire inventory/lot locks in sorted order, reserve eligible stock, create order + immutable items, claim coupon allowance, write order event and outbox entry; then commit. Roll back completely on failure. For multiple variants, lock consistently to minimize deadlocks. Add DB checks and negative-stock/concurrency tests.

**Outside transaction:** Call mock/Razorpay provider, send emails, send SSE, or other external I/O. Track payment attempt in durable state and reconcile if provider requests time out; avoid double creation or double capture. Online orders become packable only after server-verified payment. COD orders follow separate policy.

**Gateway risks:** Provider signature verification with raw callback body, duplicate/out-of-order webhooks, delayed success, refunds, stale stock reservations and eventual reconciliation. Persist webhook inbox events, operate with at-least-once semantics and idempotent state transitions. Never trust frontend success callback as final payment evidence. Unpaid-order reservation expiry should be configurable and reconciled with provider state, not blindly release paid inventory.

**State machines:** Fulfillment `PENDING -> PACKED -> SHIPPED -> DELIVERED`, with guarded cancellations and returns; payment statuses independent (`PENDING`, `AUTHORIZED`, `CAPTURED`, `FAILED`, `REFUNDED`, `COD_PENDING`, etc). Every transition has ownership/permission rules and an audit event.

## 5. API, auth, and SSE contracts

- Public versioned REST endpoints under `/api/v1`; validate input/output and generate OpenAPI spec. Prefer additive response fields, no surprise field renames/removals. Distinct stable domain error codes.
- Auth under `/api/auth/*` through Better Auth. Same-origin session cookies, `HttpOnly`, secure cookie settings in production, origin/CSRF defense, session revocation and action-level RBAC for admin. Guest cart tokens are opaque, random and revocable; merge on login must be idempotent.
- Selected HTTP operations:

| Method/path                             | Action                                            |
| --------------------------------------- | ------------------------------------------------- |
| `GET /api/v1/products`                  | Published products, filters, pagination           |
| `GET /api/v1/products/:slug`            | Product details and variants                      |
| `GET /api/v1/categories`                | Category hierarchy                                |
| `POST /api/v1/cart/items`               | Add/update an item (validate quantity)            |
| `POST /api/v1/checkout`                 | Idempotent order placement                        |
| `GET /api/v1/orders/:id`                | Authorized order details/polling                  |
| `GET /api/v1/orders/:id/events`         | Authorized SSE (Phase 2)                          |
| `PATCH /api/v1/admin/orders/:id/status` | Guarded admin transition                          |
| `POST /api/webhooks/razorpay`           | Provider-signed verification, not browser session |

### Real-time design

Persist each order event in the order database transaction. For Phase 1 polling, request order status with authenticated/authorized access. In Phase 2 SSE, emit ordered event IDs; honor `Last-Event-ID` / replay missed persisted records and send heartbeats. PostgreSQL LISTEN/NOTIFY may wake listeners but is not event storage. Use polling fallback, bounded connections and graceful drain. With one API process, application restart may disconnect streams: automatic reconnect/replay keeps logical state intact but does not preserve the original TCP socket. For multiple API processes, ensure event fan-out across processes and consider a separate event adapter.

### Background processing

Outbox and PostgreSQL-backed jobs provide durable at-least-once processing and retries for email, expiry handling, webhooks and search indexing. Consumers must be idempotent; implement max retry count, visibility/claim leases, poison-job review and recovery metrics. A worker can run as its own entrypoint while reusing backend packages.

## 6. Search, caching, SEO

Use stable category/tag joins and SQL price/availability filters, FTS and `pg_trgm` for search. Facet values must use typed, normalized definitions rather than arbitrary spelling variants in JSONB. Return correct counts under active filters. Add a Meilisearch/Typesense index only if measured relevance/latency necessitates it, populated from a durable outbox and never authoritative for stock.

Next.js renders SEO product/category pages, semantic headings, canonical URLs, product structured data including variants, metadata, XML sitemap and redirect handling for slug changes. Do not index infinite combinations of faceted filters. Cached product availability is advisory: checkout always rechecks PostgreSQL. Invalidate relevant Next.js caches after catalog changes; with future multi-instance web deployments, coordinate cache strategy explicitly.

## 7. Adapters and environment configuration

Declare internal ports such as `PaymentGateway`, `Mailer`, `ObjectStorage`, `CatalogSearch`, `DomainEventPublisher`; use dependency injection in app composition roots. Default implementations: mock+COD, Mailpit/console, disk, PG filters/FTS, PG outbox. Production implementations: Razorpay, SMTP, S3/R2 and optional external search. Changing a provider may require credentials, migrations or file transfer, but must not rewrite domain services.

Illustrative `.env.example` names:

```dotenv
APP_ENV=local
PUBLIC_SITE_URL=http://localhost:3000
API_INTERNAL_URL=http://localhost:4000
DATABASE_URL=postgresql://saithoon:saithoon@localhost:5432/saithoon
AUTH_SECRET=REPLACE_WITH_LONG_RANDOM_SECRET
AUTH_BASE_URL=http://localhost:3000
PAYMENT_PROVIDER=mock
STORAGE_PROVIDER=local
EMAIL_PROVIDER=mailpit
SEARCH_PROVIDER=postgres
EVENT_PROVIDER=postgres
CACHE_PROVIDER=none
UPLOAD_DIRECTORY=./data/uploads
SMTP_HOST=localhost
SMTP_PORT=1025
```

Do not commit real secrets. Google OAuth is external and cannot function entirely offline; provide local-only mock identities and local email/password for development. Similarly, mock Razorpay responses offline, and use provider test mode when networked integration testing becomes appropriate.

## 8. Runtime / deployment topology

### Laptop

Windows 11, 8–16 GB RAM. Initially use Node.js processes for web and API, a single PostgreSQL container or native PG, and Mailpit only when necessary. Resource-limit Docker/WSL2; do not start Redis, heavy search or K3s daily. Add Compose configurations for local database and later full production parity. Keep dev data in a persistent volume and explicitly document reset/seed/backup commands.

### VPS

Use pinned container images for web/API/worker, a PG data volume or separate self-hosted PG deployment, Caddy for automatic TLS, environment-mounted secrets, external/persistent media storage and off-host verified backups. Keep the public site same-origin. Deploy schema expansion before new binaries, allow old/new compatible code to coexist, and maintain a rollback procedure. Single-server hosting is not high availability; scale-out and overlapping instances are later tasks.

### Optional local K3s

The same OCI images can be used under K3s on a capable Linux VM/WSL2 or dedicated Linux host; add Kubernetes Deployments, Services, Ingress, Secrets, PVCs and health probes as infrastructure manifests, not as domain changes. PostgreSQL durability and PVC/backup semantics require specific attention. K3s is a Phase 3 exercise, not a Phase 1 requirement, and may be uncomfortable on 8 GB Windows RAM.

## 9. Non-breaking evolution policy

1. Expand schema with nullable/additive fields and indexes created using low-blocking patterns where needed.
2. Deploy readers/writers supporting both old and new forms. Version public APIs; add feature flags for rollout.
3. Backfill in bounded, restartable batches. Verify old/new behaviors.
4. Validate data, add tightened constraints safely; only remove old schema/fields after all supported callers and deployed instances have migrated.
5. Roll back binaries rather than assuming data-destructive down-migrations are safe. Never apply unreviewed migrations implicitly at app startup.

Real-time and queue handlers must survive retries and duplicate delivery. Preserve event sequence semantics and never remove event types still consumed by supported clients.

## 10. Performance and verification targets (goals, not guarantees)

- Launch 100–1,000 daily users; plan logical scale to 10,000; catalog 50–500 SKUs.
- Working assumption 90–95% reads (measure after launch).
- Warm product/catalog API p95 <300 ms; checkout DB transaction p95 <500 ms excluding gateways, measured on declared hardware.
- Load-test 50–100 colliding checkout requests; zero overselling or negative available inventory; idempotency on retries.
- Order status visible in ~2–5 seconds under normal conditions; reconnect replay complete in Phase 2.
- RPO goal <=24 h and RTO goal <=4 h only after backup/restore test proves feasibility; no single-VPS uptime guarantee.

Test: unit tests of domain rules; real-PG integration tests for locks, coupon limits and rollback; contract tests; E2E tests for guest merge, checkout, admin transitions; auth/CSRF/RBAC tests; load tests with k6 or equivalent; migration upgrade/rollback and backup/restore drills. CI locally first; remote CI within free limits if available.

## 11. Open business decisions and launch compliance

**Not yet decided; do not assume without recording a reversible implementation policy:**

1. Shipping: manual courier + flat fee vs pincode rules vs local delivery.
2. Lot operations: batch-code/expiry receipt and dispatch from launch, or schema-ready simple stock workflow initially. Because products are edible, prefer batch traceability and expiry-safe allocation even if admin UI is minimal.
3. Pricing/tax: final GST treatment, inclusive display, product-class mapping and invoices require verification.

**Pre-launch verification:** Applicable FSSAI obligations, packaged-food labeling (allergens, ingredients, nutrition, veg/non-veg, net weight, manufacturer/FSSAI data, expiry), Legal Metrology declarations, GST, consumer protection/returns, privacy/retention and payment-provider onboarding. Treat these as compliance review points, not as a substitute for professional legal/accounting advice.

## 12. Architecture decision log

| ID      | Decision                                                              | Status                               |
| ------- | --------------------------------------------------------------------- | ------------------------------------ |
| ADR-001 | TS Next.js + Fastify modular monolith                                 | Selected                             |
| ADR-002 | PostgreSQL transactionally authoritative                              | Selected                             |
| ADR-003 | Drizzle + controlled expand/contract migrations                       | Selected                             |
| ADR-004 | Better Auth DB-backed secure sessions                                 | Selected                             |
| ADR-005 | PostgreSQL search first                                               | Selected                             |
| ADR-006 | PG outbox and durable event log; polling then SSE                     | Selected                             |
| ADR-007 | Local mocks and port/adapters for vendor integration                  | Selected                             |
| ADR-008 | Docker/VPS first; K3s optional later                                  | Selected                             |
| ADR-009 | Shipping/lot operations/tax policy                                    | Pending business confirmation        |
| ADR-010 | Minimal Phase 1A workspace, operational probes and local DB lifecycle | Implemented; see verification report |
| ADR-011 | Phase 1B identity/catalog, local mail/media and dynamic SSR           | Implemented; see Phase 1B report     |

## 13. Implemented Phase 1B boundary

The blueprint above includes later milestones. The current implementation stops
at identity, categories, catalog variants, optional food profiles, admin catalog
management and public browsing/SEO. It adds only `identity` and `catalog` domain
modules plus shared contracts/kernel and local integrations. No inventory, cart,
checkout, payment, outbox, worker or order flow is implemented yet.

- Better Auth owns PostgreSQL-backed accounts/sessions; Fastify enforces current
  DB admin roles and same-origin writes. Next proxies `/api/*` on the browser's
  single origin, while SSR uses `API_INTERNAL_URL`. The CLI promotes verified
  admins; signup cannot choose a role. Optional Google remains off offline.
- Catalog aggregates are saved transactionally with optimistic versions and
  immutable variant IDs. SKU uniqueness, paise/MRP checks and foreign keys are
  enforced in PostgreSQL. Category moves serialize before reading the tree;
  historical product/category slug aliases remain reserved.
- Reviewed expansion SQL is explicit and checksum-tracked. Startup does not run
  migrations. See [migration review](../packages/database/migrations/README.md).
- PostgreSQL FTS and SQL filters provide search/facets without `pg_trgm` or another
  service being mandatory. Category counts include descendants. Price and manual
  availability filters match the same active variant. Availability is descriptive
  merchandising data until Phase 1C introduces authoritative stock.
- Food labels remain optional validated JSONB; generic attributes work for a
  non-food product. No category-specific advanced attribute facets, lot allocation
  or tax computation are included. Shipping, lot operations and tax policy stay open.
- Disk `ObjectStorage` and file-captured `Mailer` are behind interfaces. Media is
  checked before DB transactions; uploads are decoded and re-encoded. Auth mail
  is local, with explicit resend; durable notifications are a later milestone.
- Public Next pages use dynamic SSR and `no-store`, avoiding stale visibility
  before a cache/invalidation design is measured. Immutable images are cached.
  Canonicals, permanent historical redirects, sitemap and safe variant JSON-LD
  are present. Filtered views and local/test sites are noindex.

See [ADR-011](adr/011-phase-1b-catalog-identity.md) for trade-offs and
[API contracts](API.md) for implemented endpoints. Deployment adapters, shared
rate limiting, media cleanup, cache performance, live OAuth and production
recovery/security rehearsals remain later work, not completion claims for 1B.
