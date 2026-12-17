# Phase 1B verification

Windows 11 verification ran on 2026-11-20–21. Phase 1B is at its acceptance gate
for review; all required command-line checks passed.
Scope: identity, catalog/categories, variants, optional food metadata, admin
catalog management, browsing/filtering, SEO and local demo data. Phase 1C has not
started. No Git commit or staging operation was performed.

## Environment and compatibility

Node.js 26.13.1, pnpm 10.34.9, TypeScript 5.9.3, Next.js 16.4.6, React 19.3.1,
Fastify 5.12.8, Drizzle 0.45.4, pg 8.23.1 and the existing pinned PostgreSQL 18.1
container. Better Auth/Drizzle adapter 1.7.25, Sharp 0.35.5 and Fastify Swagger
9.9.4 are pinned additions. Existing ESLint 9.39.5 is retained for Next plugin
compatibility; its upstream deprecation remains the documented toolchain follow-up.

Phase 1A's 20 unit and five real-PostgreSQL integration tests remain included and
passing. Liveness/readiness/shutdown contracts are preserved. The original
[Phase 1A report](PHASE-1A-VERIFICATION.md) records its earlier persistence/outage
rehearsals; those results are historical, not newly claimed runs.

## Commands and results

| Command/check                               | Actual result                                                                      |
| ------------------------------------------- | ---------------------------------------------------------------------------------- |
| `pnpm.cmd install`                          | Passed; pinned lockfile updated                                                    |
| `pnpm.cmd check`                            | Passed: format, lint, types, unit/integration tests and production build           |
| `pnpm.cmd format:check`                     | Passed                                                                             |
| `pnpm.cmd lint`                             | Passed with zero warnings                                                          |
| `pnpm.cmd typecheck`                        | Passed for apps, shared packages, tests and scripts                                |
| `pnpm.cmd test`                             | **35 passed**, three files                                                         |
| `pnpm.cmd test:integration`                 | **27 passed**, three files, real PostgreSQL                                        |
| `pnpm.cmd build`                            | Passed; API compiled and Next production build completed with two workers          |
| `pnpm.cmd db:migrate`                       | Initial expansion applied; repeat passed with no pending migrations                |
| `pnpm.cmd db:seed`                          | Created 19 demo products; repeat passed with zero new products                     |
| `pnpm.cmd dev:api` / `pnpm.cmd dev:web`     | Started and exercised in browser                                                   |
| `pnpm.cmd start:api` / `pnpm.cmd start:web` | Passed; nine production HTTP smoke groups passed                                   |
| Source-only offline installation            | Passed; 450 packages reused, zero downloads                                        |
| Source-only production build                | Passed, including the final rendering adjustment                                   |
| Fresh Windows `env:init`, repeated          | Passed; blank CRLF secret generated, existing secret preserved without printing it |

The full check passed before the final rendering adjustment for HTTP status codes.
Formatting/lint/types/build and production HTTP checks passed again after that
adjustment. Test suites and backend behavior were unchanged by it. Final
documentation formatting was checked separately. `git diff --check` passed;
files remain untracked, so Prettier is the substantive source-format check.

The source-only rehearsal lives in ignored
`.artifacts/phase1b-source-only-20261120`. It excluded node_modules, compiled output,
`.next`, `.env`, media/mail, local tools and Git metadata. It ran:

```powershell
pnpm.cmd install --offline --frozen-lockfile --store-dir C:\dev\saithoon-store\.pnpm-store
pnpm.cmd env:init
pnpm.cmd build
```

This was a source-copy rehearsal, not a Git clone: the repository still has no
initial commit. The original portable toolchain was placed on PATH. No package
download was required. The main production build also ran with web/API stopped;
there is no build-time catalog or external-service dependency.

## What was tested

- Exact paise parsing (including smallest/largest valid amounts and invalid
  decimals), INR formatting, SKU normalization/duplicate validation, publication
  eligibility, configuration validation and safe JSON-LD serialization.
- Required email verification, prevention of signup role escalation, database
  password hashing, secure cookie attributes, immediate DB-role changes,
  sign-out/expiry, reset token single-use and session revocation, origin/callback
  protection and verification resend after simulated mail failure.
- Anonymous/customer/cross-origin admin denial; draft/publish/archive visibility;
  globally unique SKUs under simultaneous creation with full rollback; immutable
  variant IDs; only one successful edit from a shared version; rollback of nested
  variant changes; current/historical slug ownership and hiding after archive.
- Category cycles, descendant path redirects, hidden ancestors, reciprocal
  concurrent moves; combined FTS/category/tag/price/availability filters; matching
  the same variant; facet counts and parent/child deduplication; non-food JSONB.
- Real raster decoding, invalid/unauthorized uploads, safe media responses,
  missing attachment rejection, OpenAPI/public sitemap visibility, concurrent
  migration replay and rejection of changed migration history.

## Browser and runtime evidence

Observed homepage, catalog and category pages rendered seeded images, prices and
labels. A maximum ₹100 filter reduced the public catalog from 17 to 11 products.
Selecting Banana Chips' 250 g variant changed the price from ₹89.00 to ₹178.00 and
SKU from `ST-BANANA-100` to `ST-BANANA-250`. At a 390-pixel viewport, document width
and scroll width were both 375 pixels (scrollbar excluded), with no horizontal
overflow. The viewport override was reset.

A fictional local account was created, verified through captured mail, promoted
using the CLI and signed in through the browser. The admin UI created a draft,
published it, then saved a second edit. The public page displayed its ₹127.89
price. The browser automation stalled on the native archive confirmation dialog;
that UI interaction is **not claimed as passed**. The service archived the fixture,
and the temporary identity/account/sessions were removed. One clearly named
archived QA product remains as harmless local test data; it is not part of seed.
Automated integration coverage tests the archive API and resulting visibility.

All nine production HTTP smoke groups passed: unchanged web/API probes, public
catalog/media with integer INR paise, SSR canonical/variant JSON-LD, local
noindex/robots and public-only sitemap, anonymous admin API 401 and web 307,
draft API/page 404, historical product URL 308 to its current canonical URL, and
404 for current/historical URLs immediately after archive. The renamed QA item
was archived again after this test. No production customer data was used.

Temporary development and production web/API processes are stopped. API shutdown
logged `Draining API`; ports 3000/4000 are no longer listening. PostgreSQL remains
healthy on loopback port 5432 with its existing persistent volume. `.env`, local
mail/media, tools, package cache and verification artifacts remain Git-ignored.

## Issues found and fixed

- Fastify/AJV defaults inside nullable unions caused startup failure; disabled
  implicit defaults and let shared Zod boundary parsing apply them.
- Body coercion converted nullable MRP to zero; disabled body coercion and
  explicitly allowed/coerced numeric query strings only.
- Corrected query-wrapper TypeScript types and test-only declaration settings.
- A static directory URL in shared configuration was interpreted as a bundled
  asset by Turbopack; path resolution now uses the package location correctly.
- Error retry now refreshes server data; successive admin saves remount with the
  new aggregate version. Facets respect price eligibility and category descendants.
- Root streaming initially returned 200 before redirect/not-found decisions. The
  final rendering adjustment resolves metadata first and removes the global
  loading boundary, preserving intended HTTP status codes.

## Limits and review gate

Google OAuth is configured behind an optional provider but was not exercised
against Google. Offline email/password, local mail and disk media are the tested
paths. No real email, external payment/storage/search service or paid account is
required. Native PostgreSQL installation, Linux deployment, backup/restore, live
SEO crawling and production load/security rehearsals were not performed in 1B.

Manual availability is descriptive, not stock. Shipping, lots/expiry workflows and
GST policy remain open. Demo labels and images are fictional. Current auth limits
are process-local; media garbage collection, durable mail retries, coordinated
caching and production adapters remain later work. No checkout/cart/inventory,
order/payment or worker implementation was added.

Use [README](../README.md) for exact Windows initialization, separate-terminal
startup, captured mail and admin promotion. See [ADR-011](adr/011-phase-1b-catalog-identity.md),
[API contracts](API.md) and [migration review](../packages/database/migrations/README.md).
Suggested Git checkpoint after review: `feat: implement Phase 1B identity catalog and SEO`.
Stop at the Phase 1B acceptance gate; Phase 1C requires a separate instruction.
