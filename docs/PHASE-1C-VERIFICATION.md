# Phase 1C verification

Implemented and stopped at the Phase 1C review gate on Windows 11. Work and
verification ran on 2026-11-21–23. No Phase 1D work or Git commit was made.

## Scope and approved policies

Persistent guest/customer carts and idempotent login merge; variant inventory,
food lots, movements/reservations; percentage/flat coupons; authoritative
quote/checkout; immutable order snapshots; atomic stock/coupon/order/outbox;
COD and durable mock payments; signed inbox deduplication, retry/reconciliation
and safe expiry; cart, checkout and private receipt screens; independent worker.

User-approved local delivery is **622001 only, ₹30/order**. Other pincodes are
blocked. Food receipts require batch/expiry and reservations allocate earliest
eligible expiry first. Tax is an explicitly labelled synthetic 0% inclusive
fixture, not a GST classification or tax invoice. Nonzero inclusive/exclusive
tax arithmetic is tested separately. Checkout is restricted to local/test.

No paid account or external runtime integration is required. Fulfillment/admin
order operations, notifications, customer history and automatic polling remain
Phase 1D. Outbox events are durable; delivery is not implemented in this phase.

## Actual checks

| Command/check                                                     | Actual result                                                                                                          |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `pnpm.cmd check`                                                  | Passed formatting, lint, typecheck, 41 unit tests, then-current 49 PostgreSQL integration tests, and production build  |
| `pnpm.cmd test:integration` after adding worker recovery coverage | Passed all **50 tests in 5 files**, including the real worker process                                                  |
| Final formatting and lint                                         | Passed; ESLint reported zero warnings                                                                                  |
| Final affected typechecks                                         | Passed config/web/worker and test TypeScript checks                                                                    |
| Environment unit tests after source-only build fix                | All 13 passed                                                                                                          |
| Final production builds                                           | Passed affected config, worker and Next.js builds                                                                      |
| Explicit app migration and repeated seed                          | Passed; applied additive 0002, repeated migrations/seed were idempotent                                                |
| Production HTTP smoke                                             | All 8 groups passed through the Next.js proxy                                                                          |
| Browser purchase                                                  | Passed product → cart → quoted COD checkout → private receipt → cancellation                                           |
| Source-only offline install/build                                 | Passed frozen-lockfile install using 450 cached packages, zero downloads; packages/API/worker/web built without `.env` |
| Final `pnpm.cmd format:check` and `git diff --check`              | Passed after report/runbook updates                                                                                    |

The full `check` sequence ran before the final source-only environment fix, radio
layout adjustment and worker recovery test. Affected checks/builds and the full
integration suite were rerun after those changes; a second full `check` sequence
is not claimed. Unit total remains 41; integration total increased from 49 to 50.
The repository has not been staged, so `git diff --check` alone is not evidence
for untracked source; Prettier and the other checks cover those files.

## Correctness coverage

- Opaque HttpOnly guest credentials, unknown-cookie rotation, owner-only receipts,
  verified login merge, origin enforcement and strict quantity/amount boundaries.
- Concurrent cart edits and duplicate merges; carts never reserve stock.
- Duplicate checkout keys return one order; changed payloads conflict. Current
  publication/prices are re-read and confirmed quotes are checked server-side.
- Injected failure at the final cart-clear step rolls back order, stock, coupon
  and outbox together; the same idempotency key can then be retried successfully.
- Food receipt requirements, expired/unsellable lot exclusion, earliest-expiry
  allocation, immutable snapshots and PostgreSQL stock constraints.
- Coupon dates, minimums, caps, global/per-owner limits and exactly-once release.
- **100 contenders for one last unit: one successful reservation, 99 conflicts**,
  with no negative stock. **50 multiple-SKU contenders for five sets: five
  successes**, with reversed insertion order and no partial reservation.
- Mock success/decline/delay, duplicate and stale signed events, altered replay,
  provider response loss after capture, restart reconciliation, overlapping
  workers, cancellation tombstones, safe expiry and outage recovery.
- A separate real worker child process survives a database query timeout caused
  by a held table lock, then logs `WORKER_RECOVERED` in the same process after
  release. The test uses an isolated test schema and terminates its child.

Integration fixtures use the `_test` database, create isolated schemas and drop
them at teardown. The earlier 27 Phase 1A/1B integration tests remain included.
No production customer data was used.

## Migration, seed and compatibility

Migration 0001 is unchanged and was compared with the saved Phase 1B checkpoint.
Reviewed `0002_purchase.sql` adds domain tables, constraints, indexes and immutable
history guards. It was explicitly applied to the local app database and must not
be edited afterward. Startup does not run migrations; rollback retains additive
tables. See the [SQL review](../packages/database/migrations/README.md).

Repeated seed preserves the existing catalog and creates exactly 37 idempotent
stock receipts plus two demo coupons. Food fixtures expire 2027-11-22 UTC;
repeating seed does not replenish stock or change an existing receipt. Existing
health/readiness, auth, catalog and SEO behavior passed regression checks.

The source-only rehearsal initially exposed a Next.js build treating a literal
`.env` URL as a required asset. Workspace env loading now resolves the optional
path at runtime. Rebuilding without `.env` passed. No secret was copied into the
source-only rehearsal.

## Local runtime and retained evidence

Development and production web/API/worker startup were exercised. Production
HTTP groups covered probes, catalog/config, shipping/coupons/origin defense,
idempotent COD/private SSR/noindex, idempotent cancellation, mock decline,
delayed payment cancellation and released reservations/empty cart.

The browser flow placed a fictional COD order at ₹209.10 after `DEMO10` and ₹30
shipping, then cancelled it. Final payment radio alignment was visually checked.
The temporary cart item was removed. All four smoke/browser orders remain as
immutable local history: three cancelled, one payment-failed; all four stock
reservations are released. Final checks found no invalid stock balance or idle
database transaction.

Temporary web/API/worker processes are stopped; PostgreSQL remains running with
its persistent volume. API draining and worker shutdown were observed. Windows
PTY interruption exit codes reflect intentional Ctrl+C shutdown, not startup
failure. Worker pass failures occurred during an extended paused session; their
cause was not established. The focused recovery test above passed; no prolonged
soak-test claim is made.

Ignored local evidence:

- `.artifacts/phase1b-before-phase1c-20261121`: pre-change source checkpoint.
- `.artifacts/backups/saithoon-before-phase1c-20261122.dump`: pre-migration backup;
  no restore rehearsal is claimed.
- `.artifacts/phase1c-source-only-20261122`: offline source/build rehearsal.
- `.artifacts/phase1c-http-smoke.mjs` and `phase1c-http-result.json`: HTTP smoke.
- `.artifacts/phase1c-checkout-desktop.jpg` and `phase1c-receipt-cancelled.jpg`:
  browser verification screenshots.

## Handoff and limits

Use the [Windows runbook](../README.md) for exact toolchain activation, migration,
seed and separate `dev:api`, `dev:web`, `dev:worker` terminals. PostgreSQL starts
with `pnpm.cmd db:up`. The [API contract](API.md) and
[ADR-012](adr/012-phase-1c-purchase.md) document ownership, idempotency and policy.

Real gateway/tax/delivery approvals, refunds, production abuse controls,
deployment/recovery rehearsals and live integrations remain later gates.
Guest access requires the retained cookie; signing into a verified account
transfers guest orders. Guest coupon limits are per cart identity. COD stock
remains reserved until cancellation or later fulfillment operations. No external
Google OAuth or real payment integration was verified. ESLint 9 remains pinned
for the previously documented Next.js plugin compatibility constraint.

Next milestone is **Phase 1D**, only after a separate instruction: admin stock
and fulfillment operations, customer history/polling, notifications and complete
purchase-to-delivery E2E coverage. Suggested checkpoint, **not committed**:
`feat: implement Phase 1C local checkout and stock safeguards`.
