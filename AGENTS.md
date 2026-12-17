# Saithoon.store — Codex Engineering Instructions

> Read this file first. Then read `docs/ARCHITECTURE.md` and `docs/ROADMAP.md` before changing application code. These three documents are the project's initial architecture contract. Update them when approved decisions change.

## Product and target

Saithoon.store is a single-brand Indian online store, initially for foods, snacks and edible products, later extensible to non-food categories. Launch target: 50–500 SKUs; 100–1,000 daily users, with a path toward 1,000–10,000 daily users. Primary language English; prices in INR. Develop entirely on Windows 11 (Ryzen 5, 8–16 GB RAM) for ₹0 infrastructure spend. The project must be deployable to a Linux VPS through Docker Compose, and later a local K3s/Kubernetes cluster, without rewriting domain logic.

## Authoritative architectural choices

- TypeScript end to end; `pnpm` workspaces/lockfile.
- `apps/web`: Next.js App Router storefront and admin UI. SEO through SSR/caching and proper metadata.
- `apps/api`: Fastify **modular monolith**, owns business logic and `/api/v1/*` APIs.
- `apps/worker`: small independently started background-process entrypoint, reusing domain modules.
- PostgreSQL: **only authoritative** business database; Drizzle for schema and reviewed SQL migrations.
- Better Auth with PostgreSQL-backed sessions and server-side authorization.
- Phase 1 search: indexed SQL filters, PostgreSQL FTS/`pg_trgm`; no mandatory external search engine.
- Phase 1 jobs/events: transactional outbox, Postgres-backed worker; Phase 1 order status via polling, Phase 2 SSE with persistent replay.
- Payments, messaging, storage, search and other external systems MUST be accessed through interfaces/adapters. Local adapters (mock payment/COD, Mailpit/console, disk) first; production adapters later (Razorpay, SMTP, S3-compatible storage).
- **Do not add** microservices, Kubernetes, Kafka, Elasticsearch, Redis or a separate search server to the Phase 1 runtime by default. Add only after measurable need, behind interfaces.
- All development infrastructure must work on `localhost` without paid accounts or internet access *after package/container images have been installed*. External Google OAuth/Razorpay integrations require network access in production/test mode and must have local mocks.

## Working procedure for EVERY task

1. Locate the task in `docs/ROADMAP.md`. Do only the explicitly requested milestone; never silently start later phases.
2. Inspect relevant code, docs and migrations before editing. Briefly state the implementation plan and any important trade-offs.
3. Preserve public APIs and schema contracts; use additive changes, feature flags, expand/backfill/contract migrations and idempotent operations.
4. Keep domain code framework-agnostic. Business modules expose application services/interfaces; do not import other modules' repositories or tables directly for writes. Coordinate cross-module ACID operations through a shared transaction context.
5. Validate all boundaries (Zod or comparable schemas). Make authorization mandatory on every admin/customer-owned resource. Prefer secure cookie sessions over browser localStorage tokens.
6. Prefer simple solutions that fit 8 GB RAM. The default local runtime is native Node.js processes + a single PostgreSQL instance, with optional Mailpit. Provide Docker Compose parity when appropriate.
7. Add/update tests for success, validation, concurrent requests, idempotency, rollback and failure/retry behavior. Do not claim tests passed unless actually run.
8. Run available formatting, lint, typecheck, tests and build; report commands, results and blockers. Avoid marking a milestone complete with failing checks.
9. Update relevant architecture, decision, API and runbook documentation. Propose a Git checkpoint, but do not assume commits were made.
10. Stop at the milestone acceptance gate and report a precise handoff: changes, commands, tests, risks, unresolved choices, next milestone.

## Non-negotiable invariants

- Money is represented as integer paise plus currency (`INR`); no floating-point calculations for totals or GST. Use a tested precise money/tax calculation strategy.
- Product variants have independent immutable identifiers and globally unique SKUs; inventory belongs to variants, not products.
- Guest/cart quantities and browser-provided amounts are **never** authoritative at checkout.
- Inventory availability = `on_hand - reserved`. Enforce `on_hand >= 0`, `reserved >= 0`, `reserved <= on_hand` in PostgreSQL.
- Reserve stock atomically in a database transaction that also creates the order, coupon claim and durable outbox event; acquire locks in deterministic SKU/lot order. Reserve only eligible stock; never oversell.
- Never perform payment gateway requests, emails or other network calls inside an open database transaction.
- Online payment is not fulfilled based on a browser callback. Verify provider signatures, reconcile payment state and dedupe webhooks in a durable inbox. All checkout/payment/refund endpoints must support idempotency.
- Keep payment status and order fulfillment status separate. Persist immutable order-item pricing/tax/address snapshots and audit state transitions.
- Treat SSE/notifications as delivery mechanisms, never authoritative state. Durable order events support replay and polling fallback.
- Keep food-specific fields in optional food profiles/lots; generic catalog and variant schema must support non-food product lines without breaking changes.
- Use reviewed, forward-compatible migrations: expand → deploy compatible readers/writers → backfill → validate → contract later. No implicit destructive migration on app startup.
- Never commit `.env` secrets, real credentials, or raw production customer data. Include `.env.example` with safe placeholders.
- Never state "zero downtime guaranteed" for a single VPS; design for safe retry, graceful shutdown, and deploy/reconnect/recovery behavior.

## Repository target

```text
apps/{web,api,worker}/
packages/modules/{identity,catalog,inventory,cart,promotions,checkout,orders,payments,fulfillment,notifications,search}/
packages/{database,contracts,integrations,shared-kernel,ui}/
infra/{compose,caddy,scripts}/
tests/{integration,concurrency,e2e}/
docs/{ARCHITECTURE,ROADMAP}.md
```

This is a target layout; create folders incrementally rather than scaffolding empty abstractions for all modules.

## Decision gating / no guesses

The following decision status is authoritative. Local demo approvals do not approve real launch policies. Record assumptions in docs and avoid hard-coding choices that are difficult to reverse:

1. Shipping: Phase 1C local demo approved for pincode 622001 only at ₹30 per order; keep the pincode/paise map configurable. Real delivery coverage/terms remain open.
2. Food stock operations: Phase 1C batch/expiry tracking approved, reserving sellable unexpired stock by earliest expiry first. Admin receipt/dispatch workflows remain Phase 1D.
3. Tax: final product-specific GST and tax-inclusive display policy, pending professional verification.

Other launch tasks: verify applicable FSSAI, Legal Metrology, GST, consumer-policy, labeling and privacy duties. Do not present implementation defaults as legal advice.

## Phase progression

- Phase 1A: workspace, web/API health routes, PostgreSQL, env, lint/types/tests and local instructions.
- Phase 1B: identity, catalog, categories, variant SKU/prices and basic food metadata.
- Phase 1C: cart, inventory, coupons, checkout, COD/mock payment and concurrency safeguards.
- Phase 1D: admin, order transitions, order status polling, complete local purchase test.
- Phase 2: durable SSE + replay, enhanced facets, jobs, optional search engine based on measurements.
- Phase 3: Docker/staging hardening, production adapters, security, operational safety, migration and recovery rehearsals, K3s smoke tests if desired.
- Phase 4: VPS, DNS/HTTPS, verified live integrations and controlled launch.

**First Codex task:** Implement Phase 1A only. Before writing code, inspect the documentation. Report exactly how to run `web`, `api`, and PostgreSQL on localhost and which tests actually passed.
