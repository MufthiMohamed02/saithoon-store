# Reviewed migrations

Run `pnpm.cmd db:migrate` explicitly before deploying the matching application.
Never use `drizzle-kit push` or migrate implicitly on application startup. SQL is
reviewed alongside the owning modules' Drizzle schemas; this first migration is
hand-authored to include checks, indexes, generated FTS and the cycle trigger.

## 0001_identity_catalog.sql review

- Expansion only: Phase 1A had no business tables. Existing `/health`, `/ready`
  and web `/health` contracts are unchanged. Old 1A binaries can run against it.
- Identity owns users, accounts, sessions and verification records. Unique email
  and provider/account constraints, session token uniqueness, foreign keys and
  application-only admin promotion protect identity relationships.
- Catalog owns categories, historical category/product aliases, products,
  variants, product/category and product/tag joins, optional food JSONB and media.
- UUID variant identifiers remain stable. SKU uniqueness includes retired
  variants; normalized uppercase SKUs and positive quantities are checked in SQL.
  Prices/MRP are nonnegative integer paise with INR currency and MRP >= price.
- Categories prohibit self/ancestor cycles. The application acquires advisory
  lock 741002 before tree reads/moves; the trigger is defense in depth. All writers
  must use the service's lock-before-read protocol, rather than direct SQL moves.
- GIN indexes the generated English FTS document. B-tree indexes cover variant
  prices, product status and category/tag joins. No extension or extra daemon is
  needed. Generic JSONB has bounded application validation, without speculative
  JSONB indexes or unapproved stock/tax/lot tables.
- Foreign keys use RESTRICT for catalog entities; archiving/retiring preserves
  IDs and aliases. Auth child rows cascade only on explicit account deletion.

The migration runner takes advisory lock 741001, creates a checksum ledger and
applies pending SQL atomically. It normalizes CRLF/LF before SHA-256 hashing.
Repeating the command is a no-op; changed or missing applied SQL is rejected.
Do not edit an applied migration. Add a numbered forward migration instead.
This small initial expansion is transactional; future large backfills/concurrent
index builds need a separately reviewed bounded rollout, not this blanket runner.

Rollback: roll back compatible binaries and retain these additive tables. There
is no automatic destructive down migration. Back up PostgreSQL and local media
before operational changes. Restore rehearsals and production deployment are
Phase 3 work. The tests apply this SQL to isolated real PostgreSQL schemas and
exercise uniqueness, races, rollback, category cycles and repeat migration.

## 0002_purchase.sql review

- Additive tables only; migration 0001 and its checksum are unchanged. Existing
  identity/catalog clients retain the same APIs and tables. Earlier binaries can
  run against the expansion. Keep it when rolling binaries back; no down migration.
- Cart owners are hashed guest credentials or verified user IDs. Versions guard
  absolute quantity changes; merge markers prevent consuming the guest cart twice.
- Orders retain immutable JSONB address, item, price, discount, tax and shipping
  snapshots. A trigger rejects snapshot edits; payment and fulfillment columns
  remain independent, with phase-appropriate checks. Unique owner/key pairs scope
  checkout replay. Order actions also retain immutable idempotent responses.
- Inventory balances/lots enforce `0 <= reserved <= on_hand`. Foreign keys retain
  catalog variants, orders and movement history. Receipt references are unique.
  Reservations and allocations are written with the order in one transaction.
  Cross-row lot/balance agreement is maintained by the inventory application
  service; direct counter edits are unsupported.
- Coupon counters and held/consumed/released claims update under a coupon lock.
  Limits count active claims; release decrements once, successful payment consumes
  the claim. Guest limits identify a cart token, not a physical person.
- Each order version has one audit event and durable outbox entry. Audit events,
  stock movements, inbox events and order commands are append-only in PostgreSQL.
  The outbox has a pending-delivery index; delivery is deferred to Phase 1D.
- Payment attempts, due/retry timestamps and signed webhook digests are durable.
  The mock provider ledger deliberately has no FK to application attempts, matching
  the independence of a remote provider. All adapter I/O occurs outside the
  checkout/order transaction; provider cancellation precedes stock release.
- A pending-attempt index supports the minimal worker. No migration occurs at
  API/worker startup; applying 0002 is an explicit prerequisite. SQL was reviewed
  alongside module schemas and exercised in isolated real PostgreSQL schemas.

This adds new domain tables, so there is no business-data backfill or destructive
contract step. Do not edit 0002 after it has been applied to the app database;
subsequent changes need a numbered migration. Production backup/restore and rolling
deployment rehearsals remain Phase 3 gates.
