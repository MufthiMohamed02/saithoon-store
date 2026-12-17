# ADR-012: Phase 1C local purchase correctness

Status: implemented at the Phase 1C review gate. Shipping and lot-operation
selections were confirmed by the user below; tax policy remains unapproved for
real sales. Date: 2026-11-21; verification completed 2026-11-23.

## Scope and compatibility

Add cart, inventory, promotions, orders, payments and checkout application services
behind the existing Fastify API. Add a minimal independent reservation/reconciliation
worker. Keep Phase 1A/1B contracts and SQL unchanged. Use expansion migration 0002,
reviewed before application; do not migrate on startup or make Git commits.
The local Phase 1B source checkpoint is under ignored
`.artifacts/phase1b-before-phase1c-20261121` (no secrets/builds/Git metadata).

Guest cart credentials are random HttpOnly cookies; PostgreSQL stores their hash.
Customer carts use the verified session identity. Cart writes set absolute
quantities with optimistic versions. Login merge locks both owners in deterministic
order, merges once, caps a variant at 99 and rejects more than 30 variants without
partial changes. Carts never reserve stock. Guest order claims must use the same
transaction as successful cart merge through OrderService.

Checkout locks its idempotency key, cart, catalog rows, stock balances/lots,
then coupon. It re-reads authoritative catalog amounts and compares the current
quote with the confirmed quote. The order, immutable snapshots, stock reservation,
coupon claim, events/outbox and cart clear commit together. Provider requests run
only after commit. Failed transactions consume neither coupon nor inventory.

Mock payments need persistent provider-side state, correlated attempts, signed
webhook input and durable inbox deduplication. Browser callbacks never settle an
order. Expiry must reconcile/cancel with the provider before releasing stock;
unknown provider state keeps the reservation for safe retry. COD reservations do
not expire as unpaid online attempts. Fulfillment operations and periodic customer
order polling remain Phase 1D.

## Money and policy fixtures

Amounts are bounded integer paise with INR. Arithmetic uses integer/BigInt
operations, half-up rational rounding and deterministic largest-remainder coupon
allocation. Test both inclusive/exclusive tax arithmetic using synthetic rates;
do not infer real product GST rates or a legally approved display policy. A local
tax adapter identifies itself as a test fixture; real sales stay disabled until
shipping/tax/lot choices and production adapters pass their later gates.

## Business choices confirmed during Phase 1C (2026-11-21)

The user selected pincode-based delivery, initially **622001 only at 3000 paise
(₹30) per order**, and batch/expiry tracking for food. Other pincodes are rejected.
Rates are configurable; this is approval for the local demo, not a claim about
live coverage. Food reservations require tracked balances and allocate only
sellable, unexpired lots, earliest expiry then immutable lot ID. Non-food stock
may use variant totals. Final GST mappings remain open; the local runtime uses
an explicitly labelled synthetic 0% inclusive fixture, without tax invoices.

Inventory locks use an immutable lock key formed from the SKU at first receipt
and the variant UUID. A later catalog SKU rename cannot reverse the lock order
used to release an older order. Within a balance, lots lock by expiry then UUID.
Receipts validate the catalog type in the same transaction and require batch and
expiry for food. The first receipt fixes the tracking mode; changing mode requires
a future reviewed stock reconciliation rather than mixing balances and lots.

The persistent mock ledger is owned by the integration adapter. Its attempt UUID
is its idempotency key; cancellation of an unknown attempt writes a tombstone,
preventing a late create after stock release. Signed events are rechecked against
provider state, and their exact raw-body digest is recorded in the durable inbox.
Order row locks serialize settlement and append one event/outbox row per version.
Provider failures preserve pending stock and schedule another attempt; the worker
scans due attempts using bounded batches. Multiple workers may repeat provider
reads safely. It does not deliver notifications or consume the outbox in 1C.

The local shipping map is configurable through `SHIPPING_PINCODE_RATES`; it does
not require geolocation or an external service. Checkout is prohibited outside
local/test while this synthetic tax/payment setup is in use. Set
`CHECKOUT_ENABLED=false` to run the earlier catalog safely in other environments.
