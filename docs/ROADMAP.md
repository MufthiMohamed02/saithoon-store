# Saithoon.store — Four-Phase Engineering Roadmap

**Status:** Approved delivery sequence; the project must progress through acceptance gates without breaking earlier modules. Work is intended for OpenAI Codex on the user's Windows 11 laptop. Refer to `AGENTS.md` and `docs/ARCHITECTURE.md` for immutable initial constraints.

## Global definition of done

For each milestone: implementation + database migration review + tests + documentation + exact local run instructions; run formatting/lint/typecheck/unit/integration/build as appropriate, report results and failures honestly; preserve contract compatibility; provide a Git checkpoint; stop for milestone review. Do not automatically start the next phase.

## Phase 1 — Local MVP Core (₹0)

**Outcome:** Full local single-brand purchase journey with strong database correctness, catalog SEO, admin operations, mock payments and COD. Use no paid accounts or mandatory extra infrastructure.

### Phase 1A — Foundation (DO FIRST)

**Scope**

- Initialize Git-backed pnpm workspace, strict TypeScript and formatting/lint/test conventions.
- Create `apps/web` (Next.js), `apps/api` (Fastify), `apps/worker` only if useful for the minimal health/job skeleton, and shared contracts/database packages as required.
- Provision one local PostgreSQL instance via lightweight Compose or native PG; persistent data volume, documented startup/reset/seed commands.
- Add structured logging, central environment validation and `.env.example` without real secrets.
- Add web home placeholder, API `/health` and `/ready` endpoints, database readiness check, safe shutdown.
- Add basic CI-equivalent scripts (`lint`, `typecheck`, `test`, `build`), a first real Postgres integration test and a README with exact Windows PowerShell steps.
- Write a short ADR for anything diverging from Phase 0; pin tested stable dependency versions.

**Acceptance gate:** `web` and `api` run locally, DB persists restart, health/readiness work, checks pass, no missing secret/paid services and a clean clone can follow README steps. **Stop after Phase 1A; do not implement products or checkout yet.**

**Implementation progress (2026-11-15):** Phase 1A implemented and local acceptance
checks passed: formatting/lint/types, 20 unit tests, 5 real-PostgreSQL integration
tests, production build, development/production HTTP smoke checks, database
persistence and recovery, and a source-only offline frozen-lockfile rehearsal.
See [actual check results and limits](PHASE-1A-VERIFICATION.md). Stopped at this gate
for review before Phase 1B was explicitly authorized. Shipping, inventory-lot operations and tax
decisions remain open.

### Phase 1B — Identity, catalog and SEO

**Scope**

- Better Auth email/password sessions, local email confirmation/forgot-password capture, Google OAuth adapter/config but not required offline; admin role enforcement.
- Relational categories and product-category assignment; published/draft product states, tags, stable slugs and redirects.
- Variant SKUs with independent INR paise prices, MRP, pack weights/units, option metadata and images through `ObjectStorage` adapter.
- Optional food profiles for label attributes, ingredients, allergens and future lot/expiry features.
- Admin catalog CRUD and public catalog listing/detail, category/tag/basic price and availability facets.
- Next.js SSR/cached pages, canonical tags, sitemap and basic product/variant JSON-LD.
- Seed 15–30 realistic food demo products (non-sensitive test data) including multiple variant weights.

**Acceptance gate:** Admin can create/edit/publish products and variants; guest/customer can browse SEO-friendly pages and filter; unauthorized writes fail; tests confirm SKU uniqueness, product visibility and flexible non-food JSONB compatibility. No checkout yet.

**Implementation progress (2026-11-21):** Implemented and stopped at the Phase 1B
review gate. Formatting/lint/types, 35 unit tests, 27 real-PostgreSQL integration
tests, production build, nine production HTTP smoke groups and source-only
offline install/build passed. Better Auth/local mail, explicit identity/catalog expansion,
transactional admin editing, filters, dynamic SSR/SEO and 19 demo products are
present. See [Phase 1B verification](PHASE-1B-VERIFICATION.md) for actual results
and limitations. Work stopped at this gate before Phase 1C was explicitly authorized.

### Phase 1C — Cart, stock, coupons and checkout

**Scope**

- Guest cart with opaque token, persistent logged-in cart, idempotent merge at login; cart is not a stock reservation.
- Inventory balances, reservations, movements and optional lot allocations; enforce database stock invariants. Finalize lot operations policy before production data entry.
- Percentage/flat coupons with cap, date/usage limits and idempotent claim/release.
- Checkout services: server-side repricing and totals, serviceability/shipping policy, immutable order/address/item snapshot, atomic stock reservation, unique idempotency key, durable event/outbox write.
- COD and mock-online-payment gateway with configurable simulated success/failure/delay; separate payment/fulfillment state machines; reservation expiry and safe retry/reconciliation.
- Database concurrency tests targeting 50–100 checkout contenders for one last unit, multiple-SKU lock ordering, failure rollback and duplicate key/webhook handling.

**Acceptance gate:** Entire mock purchase survives retries and concurrent checkout without negative stock, double coupon use, duplicate order or double state transition; order math is deterministic in paise. Real gateway not required.

**Implementation progress (2026-11-23):** Implemented and stopped at the Phase 1C
review gate. Formatting/lint/types, 41 unit tests, 50 real-PostgreSQL integration
tests, production builds, eight production HTTP smoke groups, a browser COD
purchase/cancellation and source-only offline install/build passed. Coverage
includes 100 last-unit contenders, 50 multiple-SKU contenders, rollback,
idempotency, provider reconciliation and real worker database-timeout recovery.
User-approved local policy: pincode 622001 only, 3000 paise delivery, food
batch/expiry tracking with earliest eligible expiry. Tax remains a synthetic
local fixture pending professional verification. See [actual results and
limits](PHASE-1C-VERIFICATION.md), including the sequence of final reruns.
Temporary web/API/worker processes are stopped; PostgreSQL remains running.
No Phase 1D work or Git commit was made. Phase 1D requires a separate instruction.

### Phase 1D — Admin operations and local E2E

**Scope**

- Admin inventory receipts/adjustments and audit logs; order listing/details and guarded `Pending -> Packed -> Shipped -> Delivered` transitions with cancellation handling.
- Customer order history/detail and ~2–5-second polling fallback for status.
- Background email notifications via console/Mailpit, order event records, basic worker retry/expiry processing.
- Storefront UX cleanup: responsive cart, checkout address, empty/error/loading states, accessible forms, customer policy pages (placeholder where approval needed).
- Playwright or comparable E2E coverage: guest browse/cart/login merge/COD/mock checkout/admin pack/ship/deliver/customer status.

**Acceptance gate:** A new contributor can run the complete purchase and fulfillment locally from seed to delivery; lint/typecheck/build/E2E/concurrency tests pass; no paid services; docs and runbook reflect actual commands.

## Phase 2 — Local Real-Time and Enhanced Faceted Search

**Outcome:** Enrich, not replace, Phase 1 APIs.

- Introduce authorized SSE order-event endpoint under existing `/api/v1` contracts, durable event IDs, replay via `Last-Event-ID`, heartbeats, graceful disconnect/reconnect and polling fallback.
- Add PostgreSQL LISTEN/NOTIFY wakeups where useful, but retain persisted event rows as source of truth.
- Strengthen PostgreSQL-backed worker: visibility lease/retry/dead-letter monitoring, expiry jobs, delayed emails, outbox replay.
- Advanced search facets: normalized dietary attributes, ingredient/allergen filters, facet counts, query relevance and autocomplete; measure before deciding on a dedicated search engine.
- Cache invalidation and performance instrumentation; maintain accurate stock/price on checkout regardless of cached storefront.
- Add tests for missed SSE events, duplicate worker execution, stale search data and SQL facet correctness.

**Acceptance gate:** Phase 1 clients still work; SSE correctly recovers missed events; repeat jobs have no double side effects; measured query/stream performance meets documented budgets on declared hardware.

## Phase 3 — Production Hardening and Non-Breaking Migrations

**Outcome:** Production-rehearsed self-hosting, not live customer traffic yet.

- Create pinned production Docker images and Compose stack for web/API/worker/PostgreSQL/Caddy, health checks, persistent volumes and secret injection. Run a staging copy locally.
- Implement Razorpay **test-mode** gateway behind `PaymentGateway`; validate signatures and webhook inbox dedupe, timeout reconciliation and refund edge cases. Keep mock adapter for offline tests.
- Implement production-compatible SMTP and S3-compatible adapters; rehearsal includes migration of local media and validation of public URLs/metadata.
- Security review: session flags, CSRF/origin checks, rate limits, RBAC, upload hardening, sensitive-log redaction, admin audit, dependency scans.
- Expand/backfill/contract migration rehearsal with overlapping API versions, schema compatibility tests, rollout flag tests and recovery paths.
- Backups, point-in-time/recovery strategy as feasible, verified restore, health/metrics/log dashboards and on-call runbook.
- Stress/load tests, graceful API shutdown, SSE reconnect under deploy, gateway outages, DB restart and safe workers.
- **Optional K3s:** On sufficient Linux/WSL2 resources, deploy the same images with manifests/Helm/Kustomize; test PVC durability, readiness, ingress, rollouts, stream reconnection and cluster recovery. Keep daily development on Compose/native processes.

**Acceptance gate:** Production-like deployment works, fails safely and can be restored; old/new app versions survive supported schema rollout; real external provider test-mode integration verified; no hidden dependency on a paid platform.

## Phase 4 — Live Saithoon.store Launch

**Outcome:** Safe first customer purchase on `saithoon.store`.

- Select a suitable low-cost VPS/free tier based on Phase 3 measured RAM/CPU/IO; do not assume free tier is durable/always-on. Configure Hostinger DNS, Caddy HTTPS, restricted firewall, secrets and backups off-host.
- Deploy pinned images and verified compatible PostgreSQL version. Seed real catalog and transfer media; confirm images, redirects, sitemaps and SEO metadata.
- Complete business compliance review for India: food labeling/FSSAI as applicable, Legal Metrology, GST/invoices, shipping zones, consumer return/refund/privacy policies.
- Activate Razorpay live credentials and production webhook endpoint only after controlled end-to-end payment/refund verification; configure transactional mail domain/authentication.
- Execute smoke test: signup/login, browse, guest cart, coupon, stock competition, COD, live online payment, admin packing/shipping, customer notification, cancellation/refund/reconciliation.
- Watch logs, disk, backup job status, queue lag, payment mismatch counts, stock invariants and p95 API response time. Roll out gradually via flags where possible.

**Acceptance gate:** First real order verified through payment, inventory and fulfillment; backup/restore and incident response verified; customer policies are published; production monitoring is active. A single VPS has a recovery plan, **not** HA/zero-interruption guarantees.

## Mandatory non-breaking upgrade checklist

Before any phase-to-phase implementation:

1. List contracts and database tables touched, including consuming code and older clients.
2. Use additive schema/API changes first; feature flag behavior switches.
3. Write old+new compatibility tests; avoid default destructive migration.
4. Deploy expansion, compatible code, bounded backfill, validation and eventual contraction in that order.
5. Make event handlers, requests, payment callbacks and worker retries idempotent.
6. Test rolling deploy, stream disconnect/replay, cache staleness, worker restart, database failure and rollback where applicable.
7. Update `docs/ARCHITECTURE.md`, roadmap progress and ADR before closing the milestone.

## Unresolved decisions / next gates

- **Shipping:** Phase 1C local demo approved for 622001 at ₹30; other pincodes blocked. Real coverage and fulfillment terms remain a later business gate.
- **Inventory lots:** Phase 1C batch/expiry tracking approved for food, earliest eligible expiry first. Admin receipt/dispatch workflows remain Phase 1D.
- **Taxes:** final product GST mapping and price-inclusive display/invoice policies, professionally verified. Choose before accepting real orders.

Do not block Phase 1A on these. Make reversible defaults for tests only and document them as such.

## Original Phase 1A start prompt (historical)

> Read `AGENTS.md`, `docs/ARCHITECTURE.md`, and `docs/ROADMAP.md`. Implement **Phase 1A only** in this repository. First show your plan; then scaffold the pnpm workspace, Next.js web, Fastify API, one local PostgreSQL service, validated env, readiness/health, scripts, tests and Windows README. Run relevant checks and give exact commands/results. Stop at the Phase 1A acceptance gate; do not implement Phase 1B+ without review.
