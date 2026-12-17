# Saithoon.store

Phase 1C: a Next.js storefront/catalog admin, Fastify business API, Better Auth,
PostgreSQL, persistent carts, batch stock, coupons and local demo checkout. COD
and a durable mock payment provider need no paid accounts. A small worker
reconciles pending payments and reservation expiry. Fulfillment administration,
customer order history/polling and notifications remain Phase 1D.
Read [AGENTS.md](AGENTS.md), [architecture](docs/ARCHITECTURE.md), and
[roadmap](docs/ROADMAP.md) before changing application code.

## Windows 11 prerequisites

- Git, Node.js **26.13.1 LTS**, and pnpm **10.34.9**.
- Docker Desktop running **Linux containers**, with Compose v2. Alternatively,
  use native PostgreSQL 18.1 (instructions below).
- Internet is required for the initial package/image downloads. After installation,
  local runtime, tests and builds need no paid accounts or external services.
- Ports 3000, 4000 and 5432 available. The applications and database bind to the
  loopback interface. No Mailpit, Redis, search service or Kubernetes is needed.

Install Node.js from the [official distribution](https://nodejs.org/dist/v26.13.1/),
open a fresh PowerShell terminal, then install pnpm once:

```powershell
npm.cmd install --global pnpm@10.34.9
node --version
pnpm.cmd --version
```

Use `pnpm.cmd` on Windows to avoid PowerShell execution-policy issues with `.ps1`
shims. On Linux, the same commands work with `pnpm`.

For this checkout, Codex downloaded a checksum-verified portable Node.js and pnpm
under ignored `.tools/` instead of changing the system installation. To use that
existing toolchain, run this in **each** new PowerShell terminal at the repo root:

```powershell
$env:Path = "${PWD}\.tools\node-v26.13.1-win-x64;${PWD}\.tools\pnpm\node_modules\.bin;$env:Path"
```

`.tools/` is machine-local and is not part of a clone; new contributors should use
the prerequisite installation steps above.

## First setup

From the cloned repository (for this machine, `C:\dev\saithoon-store`):

```powershell
Set-Location C:\dev\saithoon-store
pnpm.cmd install --frozen-lockfile
pnpm.cmd env:init
pnpm.cmd db:up
pnpm.cmd db:test:prepare
pnpm.cmd db:migrate
pnpm.cmd db:seed
```

`env:init` preserves existing settings, adds missing settings, and generates a
random local `AUTH_SECRET` when absent or still a placeholder. It never prints the
secret. The example's public database credentials are solely for local development. Shell environment
variables override the root `.env`. Applications validate only their own settings;
the web app never receives the database URL. Do not commit credentials or `.env`.

`db:up` waits for PostgreSQL health. Initialization creates `saithoon` and
`saithoon_test`. `db:test:prepare` safely creates the latter on older volumes too.
`db:migrate` explicitly applies reviewed, checksum-tracked SQL; startup never
migrates the database. Run it before the updated API. The expansion preserves the
Phase 1A probes. `db:seed` adds 18 fictional food products with 100 g/250 g variants,
one non-food jar and four categories. Two foods remain drafts; 17 products are
public. Repeating seed preserves existing products and creates no default account.
It is restricted to `APP_ENV=local` or `test`. See the
[migration review](packages/database/migrations/README.md).

Phase 1C also seeds 20 units per fictional `ST-*` variant through idempotent
receipts, food batch `DEMO-2026-11` expiring **2027-11-22 UTC**, and coupons
`DEMO10` (10%, capped at ₹50) / `DEMO30` (₹30 off), both requiring ₹100 in items.
Their per-cart/account demo limit is 20, total limit 10,000, ending 2030-01-01 UTC.
Repeated seed never replenishes consumed/reserved stock or overwrites an existing
receipt. Expired fixture batches remain ineligible; use a new reviewed receipt
reference for a future demo batch. Real receipt/adjustment UI is Phase 1D.

For an existing Phase 1B checkout, run `pnpm.cmd env:init`, `pnpm.cmd db:migrate`,
then `pnpm.cmd db:seed` before starting the updated applications. Migration 0001
is preserved; 0002 expands the schema. No automatic startup migration occurs.

## Start localhost services

Keep PostgreSQL running with `pnpm.cmd db:up`. Open three PowerShell terminals at
the repository root.

Terminal 1 — API:

```powershell
pnpm.cmd dev:api
```

Terminal 2 — web:

```powershell
pnpm.cmd dev:web
```

Terminal 3 — reservation/payment worker:

```powershell
Set-Location C:\dev\saithoon-store
$env:Path = "${PWD}\.tools\node-v26.13.1-win-x64;${PWD}\.tools\pnpm\node_modules\.bin;$env:Path"
pnpm.cmd dev:worker
```

Run the same `Set-Location` and portable toolchain activation in the API and web
terminals too. Start the dev commands sequentially; each compiles shared packages
before watching its own source. A shared rebuild can restart an API/worker watcher.

Visit [the storefront](http://localhost:3000) or [catalog](http://localhost:3000/catalog).
Use **localhost:3000** consistently for browser authentication, matching
`PUBLIC_SITE_URL`; mixing it with `127.0.0.1` creates a different cookie origin.
The web proxy forwards `/api/*` to Fastify, including session cookies. In another terminal:

```powershell
Invoke-RestMethod http://127.0.0.1:3000/health
Invoke-RestMethod http://127.0.0.1:4000/health
Invoke-RestMethod http://127.0.0.1:4000/ready
```

Expected: web/API health report `status: ok`; API readiness reports
`status: ready`, `database: up`. Business routes are under `/api/v1/*`.
The probes are public, minimal and uncached; see [API contract](docs/API.md).

Press **Ctrl+C** in each terminal to stop the applications. The API drains active
requests, closes its PostgreSQL pool, and has a 10-second shutdown deadline.
`pnpm.cmd db:stop` stops PostgreSQL while retaining data. `pnpm.cmd db:up` resumes it.

Shared packages compile before either dev command. After editing a shared package,
restart the dev command (or run `pnpm.cmd build:packages` and restart the app).
API source changes are watched by `tsx`; Next.js watches web source.

For a production-mode local smoke test (stop development servers first):

```powershell
pnpm.cmd build
pnpm.cmd start:api
# In another terminal:
pnpm.cmd start:web
# In a third terminal:
pnpm.cmd start:worker
```

## Try local checkout

1. Browse the catalog, choose a variant, add it to the cart, then open
   [checkout](http://localhost:3000/checkout). A cart does not reserve stock.
2. Use fictional delivery details and pincode **622001**. The approved local demo
   fee is **₹30 per order**; other pincodes are blocked. Review the server quote.
3. Optionally apply `DEMO10` or `DEMO30`. Choose demo COD or simulated payment:
   success, declined, or delayed (30 seconds by default). Nothing is charged.
4. Place the order. A lost response can be retried with the same request. The
   receipt is private to the guest cookie or verified account that owns it.
   Signing in merges the guest cart and transfers its orders once.
5. For pending payment, use **Check payment** or leave the worker running. Online
   reservations expire after 15 minutes only after the provider confirms no
   capture. Provider outages retain stock for safe reconciliation. COD holds do
   not expire automatically; cancel a demo COD receipt to release its stock.

The worker starts with `WORKER_READY`, logs bounded reconciliation results, and
stops on Ctrl+C after the current pass. A failed database pass logs
`WORKER_PASS_FAILED`; the next successful pass logs `WORKER_RECOVERED`.
It does not send email or advance order
fulfillment in this phase. Keep the receipt URL; account order history and
automatic status polling are Phase 1D.

`SHIPPING_PINCODE_RATES={"622001":3000}` configures paise fees. Food receipts require
batch/expiry and reserve sellable unexpired lots in earliest-expiry order. Taxes
use a labelled synthetic 0% inclusive fixture, **not a GST determination or tax
invoice**. Product-specific GST/display rules remain open before real sales.
`CHECKOUT_ENABLED=false` disables new checkout; Phase 1C checkout cannot be enabled
with `APP_ENV=staging` or `production`. A local production-mode Next build may
still use `APP_ENV=local`. No external gateway, messaging or shipping service is
required. Existing catalog availability is advisory; checkout rechecks actual
eligible inventory and prices.

Guest cookies last 30 days; losing/expiring the cookie loses anonymous access.
Verify an account and sign in to attach guest orders to it. Guest coupon limits
apply to the opaque cart identity, not a verified person. Deployment abuse controls
and retention policies remain production-hardening work.

## Local accounts and admin setup

1. Open [Create an account](http://localhost:3000/sign-up), use a local test email
   such as `owner@example.test`, and choose a password of at least 12 characters.
2. In a PowerShell terminal with the local toolchain active, run
   `pnpm.cmd mail:latest`. Open the captured verification URL in the same browser.
   Mail is written to ignored `data/mail/`; nothing is sent externally.
3. Sign in at [localhost:3000/sign-in](http://localhost:3000/sign-in).
4. Grant the verified account admin access from the trusted local terminal:

```powershell
pnpm.cmd admin:grant -- owner@example.test
```

5. Open [catalog administration](http://localhost:3000/admin). Create/edit products,
   variants and categories; save drafts, publish, or archive. Prices entered in
   rupees are parsed exactly into integer paise. Stale edits receive a conflict
   rather than overwriting another admin's changes. Hiding a category also hides
   its descendants; archive products separately to hide their direct URLs.

There is no public role-grant endpoint or default admin password. Role changes take
effect on the next request. Forgot-password links use the same captured mail;
resetting a password revokes existing sessions. Signing in before verification
sends a fresh confirmation email. Captured links are credentials: keep `data/mail`
private and remove expired messages when no longer needed. On Windows, directory
access follows the user's ACLs; Node's Unix file mode is not an ACL replacement.

Google OAuth is optional and disabled when its two environment values are blank.
To test it online, configure both values and register
`http://localhost:3000/api/auth/callback/google` with Google. Email/password is the
offline path; local tests use mock mail, not fake Google credentials. Real Google
login has not been verified in this milestone.

Media uploads accept PNG/JPEG/WebP up to 2 MB, decode at most 16 million pixels and
produce metadata-stripped WebP files in ignored `data/uploads`. Seed illustrations
are trusted local SVG files; arbitrary SVG uploads are rejected. Uploaded objects
are immutable and not deleted when removed from a product. Back up media alongside
PostgreSQL before transferring a catalog to another machine.

## Verification

```powershell
pnpm.cmd format:check
pnpm.cmd lint
pnpm.cmd typecheck
pnpm.cmd test
pnpm.cmd test:integration
pnpm.cmd build
# Or run all the above, stopping on any failure:
pnpm.cmd check
```

`pnpm.cmd format` applies formatting. Tests use one worker to reduce memory usage;
Next.js builds use at most two workers. PostgreSQL is capped at 512 MB and one CPU,
and the API pool defaults to five connections. Docker Desktop/WSL2 itself needs
additional memory; native PostgreSQL is the lighter alternative on an 8 GB laptop.

Unit tests cover environment validation, health contracts, concurrent probes,
readiness failure/retry, shutdown, money parsing and catalog validation. Integration tests require a real PostgreSQL
database and **fail rather than skip** when it is missing. `TEST_DATABASE_URL`
must explicitly name a database ending in `_test`. Each run creates a random
scratch schema, checks commit/rollback and query timeout behavior, then drops only
that schema. Phase 1B also tests auth/CSRF/roles, expiry/reset/revocation, catalog
visibility, concurrent SKU creation and edits, rollback, categories, facets, media
and migration replay. Phase 1C adds exact money allocation/tax fixtures, cart
ownership/merge, snapshots, stock/lot invariants, coupon limits, transactional
rollback, signed/duplicate webhooks, provider outages/restart recovery, expiry,
100-contender last-unit and 50-contender multiple-SKU checkout tests.

For repeat package installation without network access, after this machine has
cached all dependencies: `pnpm.cmd install --offline --frozen-lockfile`.
There are no remote fonts or build-time API calls. Optional Next.js telemetry can
be disabled for the current terminal with `$env:NEXT_TELEMETRY_DISABLED = '1'`.

Actual results and remaining acceptance items are recorded in
[Phase 1C verification](docs/PHASE-1C-VERIFICATION.md), with the earlier
[Phase 1B report](docs/PHASE-1B-VERIFICATION.md) and
[Phase 1A report](docs/PHASE-1A-VERIFICATION.md) retained as historical evidence.

## PostgreSQL operations

Compose uses the named volume `saithoon-local_postgres_data`, mounted at
`/var/lib/postgresql` for PostgreSQL 18. An exact image digest is pinned in
`infra/compose/compose.yaml`. `db:stop`, `db:down`, and container recreation preserve
that volume; changing a major PostgreSQL version requires an explicit upgrade.

```powershell
docker compose -f infra/compose/compose.yaml ps
docker compose -f infra/compose/compose.yaml logs --tail 50 postgres
docker compose -f infra/compose/compose.yaml restart postgres
pnpm.cmd db:up
```

To check recovery, stop PostgreSQL while the API runs. `/health` must remain 200;
`/ready` must return 503. Start PostgreSQL again and `/ready` must return 200 without
restarting the API. PowerShell's `Invoke-RestMethod` throws for the expected 503.

Create a local backup without PowerShell's binary redirection pitfalls:

```powershell
New-Item -ItemType Directory -Force .artifacts/backups
docker compose -f infra/compose/compose.yaml exec -T postgres pg_dump -U saithoon -d saithoon -Fc -f /tmp/saithoon.dump
docker compose -f infra/compose/compose.yaml cp postgres:/tmp/saithoon.dump .artifacts/backups/saithoon.dump
```

To restore into a **new empty** rehearsal database:

```powershell
docker compose -f infra/compose/compose.yaml exec -T postgres createdb -U saithoon saithoon_restore_test
docker compose -f infra/compose/compose.yaml cp .artifacts/backups/saithoon.dump postgres:/tmp/restore.dump
docker compose -f infra/compose/compose.yaml exec -T postgres pg_restore -U saithoon -d saithoon_restore_test --exit-on-error /tmp/restore.dump
```

To intentionally reset **all local application and test data**, stop the apps and
run the following destructive command only when that data is disposable:

```powershell
docker compose -f infra/compose/compose.yaml down --volumes
pnpm.cmd db:up
pnpm.cmd db:migrate
pnpm.cmd db:seed
```

For native PostgreSQL, skip Compose, start the PostgreSQL Windows service and use
`psql` as its administrator to create a local role and two databases once:

```sql
CREATE ROLE saithoon LOGIN PASSWORD 'saithoon_local_only';
CREATE DATABASE saithoon OWNER saithoon;
CREATE DATABASE saithoon_test OWNER saithoon;
```

Use the same `.env` URLs (or adjust the port). `db:seed`, tests and applications
work identically; use the native service tools and `pg_dump` for lifecycle/backups.

## Scope and next gate

Implementation details are in [ADR-012](docs/adr/012-phase-1c-purchase.md) and the
earlier [ADR-011](docs/adr/011-phase-1b-catalog-identity.md).
Public pages render on the server without shared caching, so publication and price
changes appear on the next request. Canonical URLs, historical-slug redirects,
sitemap and ProductGroup/variant JSON-LD are included. Local/test environments are
marked `noindex`; filtered URLs are not added to the sitemap.

Catalog availability remains an advisory label; cart/checkout use actual eligible
stock. The local shipping/food-lot choices above are approved; real GST mapping,
live delivery terms and compliance review remain open. Demo labels/images are
fictional and require replacement and business review. Stop at the Phase 1C gate;
Phase 1D requires a separate instruction. No Git commit is created automatically;
suggested checkpoint: `feat: implement Phase 1C local checkout and stock safeguards`.
