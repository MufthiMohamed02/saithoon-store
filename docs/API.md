# Local API contracts — Phase 1B

These public operational routes reveal no credentials, customer data, detailed
database errors or configuration. They preserve their Phase 1A behavior. Business
routes use `/api/v1`; Better Auth uses `/api/auth`. The browser calls the web origin
on port 3000, which proxies `/api/*` to Fastify on port 4000. No permissive CORS is
enabled. Server rendering calls the internal API directly.

| Service        | Method/path   | Success                                                  | Failure                                                        |
| -------------- | ------------- | -------------------------------------------------------- | -------------------------------------------------------------- |
| Web, port 3000 | `GET /health` | 200 `{"status":"ok","service":"web"}`                    | Process unreachable                                            |
| API, port 4000 | `GET /health` | 200 `{"status":"ok","service":"api"}`                    | Process unreachable/closing                                    |
| API, port 4000 | `GET /ready`  | 200 `{"status":"ready","service":"api","database":"up"}` | 503 `{"status":"not_ready","service":"api","database":"down"}` |

All probe responses have `Cache-Control: no-store`. Readiness executes `SELECT 1`
on each request through the shared Drizzle/pg pool. Acquisition and statement
timeouts are two seconds; the client query timeout is 2.5 seconds. A waiting
connection plus query can take roughly 4.5 seconds. Readiness checks connection
availability only; it does not verify future schema versions or business data.

Schemas live in `@saithoon/contracts` (Zod with JSON Schema for Fastify response
serialization). Unknown routes return Fastify's 404. The generated OpenAPI JSON is
at `GET /api/v1/openapi.json`. Auth endpoints retain Better Auth's native contract
and are not duplicated in the catalog OpenAPI document.

Fastify emits structured JSON logs with request IDs. Authorization and cookie
headers are redacted. Database connection failures log stable codes without raw
connection errors/URLs. Probe logging uses the configured `LOG_LEVEL`; the default
is `info`. SIGINT/SIGTERM drains requests before pool closure, with a 10-second
deadline. Hard process termination and power loss cannot drain requests.

## Public catalog and sessions

| Method/path                                  | Behavior                                                                       |
| -------------------------------------------- | ------------------------------------------------------------------------------ |
| `GET /api/v1/products`                       | Published products with active variants, pagination, filters and facet counts  |
| `GET /api/v1/products/:slug`                 | Current DTO for a current or historical slug; 404 for drafts/archived items    |
| `GET /api/v1/categories`                     | Visible category hierarchy as a flat array with `parentId` and `slugPath`      |
| `GET /api/v1/categories/resolve?path=snacks` | Resolves current/historical category paths, excluding inactive ancestors       |
| `GET /api/v1/sitemap`                        | Current public product/category URLs and update dates                          |
| `GET /api/v1/media/:key`                     | Immutable stored public image; 404 if absent/invalid key                       |
| `GET /api/v1/session`                        | `{ "user": null }` or verified current user/profile/role; never session tokens |
| `GET /api/v1/auth/config`                    | Whether optional Google sign-in is configured                                  |

Product query fields: `q` (English FTS, max 120 chars), `category` (full slug path,
includes descendants), `tag`, `minPrice`/`maxPrice` (integer paise),
`availability=available|unavailable`, `sort=newest|name|price_asc|price_desc`,
`page` (1–10000) and `pageSize` (1–50; default 12). The UI's `min`/`max` fields are
rupee decimal strings converted to API paise. Example:

```text
/api/v1/products?category=snacks&maxPrice=10000&availability=available&page=1
```

Price and availability conditions must match the same active variant. Results
include all active variants of each matching product. Sorting uses the minimum
active variant price, with a stable product-ID tie-breaker. Facets count distinct
matching products under the active filters, across all result pages. Category
counts include descendants; multiple assignments do not double-count. An available
catalog label describes merchandising only, not inventory or checkout eligibility.

Historical-slug API lookups return the canonical slug/path in the DTO. Next pages
issue permanent redirects. Public API responses are uncached except immutable
media. Customer and guest reads have the same catalog visibility.

## Authorized administration

Every `/api/v1/admin/*` route requires a verified DB session with current admin
role. Missing/unverified sessions get 401; customers get 403. Mutating requests
also require an exact `Origin` matching `PUBLIC_SITE_URL`. No browser-provided
role is trusted. No HTTP endpoint can grant admin access.

| Method/path                         | Behavior                                                                      |
| ----------------------------------- | ----------------------------------------------------------------------------- |
| `GET /api/v1/admin/products`        | Lists drafts/published/archived products including inactive variants          |
| `GET /api/v1/admin/products/:id`    | Full aggregate by immutable product UUID                                      |
| `POST /api/v1/admin/products`       | Create aggregate; 201                                                         |
| `PUT /api/v1/admin/products/:id`    | Save complete aggregate with `expectedVersion`; 409 for stale edit            |
| `DELETE /api/v1/admin/products/:id` | Archive with JSON `{ "expectedVersion": 1 }`; retains data/identifiers        |
| `GET /api/v1/admin/categories`      | All categories, including hidden ones                                         |
| `POST /api/v1/admin/categories`     | Create category; 201                                                          |
| `PUT /api/v1/admin/categories/:id`  | Edit/move/hide with `expectedVersion`; cycle or path conflicts rejected       |
| `POST /api/v1/admin/media`          | Raw PNG/JPEG/WebP body, matching Content-Type; 201 `{ "key", "contentType" }` |

The shared strict Zod schemas define full write bodies. Unknown body fields,
floating-point paise, invalid MRP, unsupported currency, duplicate variant IDs/SKUs
or a publication without an active variant are rejected. New variant IDs are
server-generated; updates must reuse IDs belonging to the product. Omitted
variants are retired, not deleted. SKUs are trimmed/uppercased and globally unique
even after retirement. Product states: `draft`, `published`, `archived`.
Food profiles are optional; `general` products support bounded descriptive JSONB.
Neither tax classification text nor shelf-life metadata calculates tax or manages
expiry/stock lots. Category hiding does not unpublish independent product URLs.

Catalog writes are atomic but create endpoints do not have an idempotency-key
protocol in 1B. A retry of a successful create conflicts on the reserved slug/SKU;
read the existing item before retrying. Versioned updates protect against repeated
stale writes. Checkout/payment idempotency is Phase 1C scope.

Errors have `{ "error": { "code", "message" } }`: `VALIDATION` (400),
`UNAUTHENTICATED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `CONFLICT` (409),
`INVALID_REQUEST` (other HTTP input errors) or sanitized `INTERNAL` (500).
Body coercion is disabled: JSON null is not changed into zero. Only numeric query
strings are explicitly coerced by Zod. Image limit: 2 MB and 16 million pixels;
actual decoding/re-encoding rejects spoofed raster data. User SVG is unsupported.

## Better Auth

UI operations use POST `/api/auth/sign-up/email`, `/sign-in/email`, `/sign-out`,
`/request-password-reset`, `/reset-password` and optional `/sign-in/social` under
the same `/api/auth` base. Confirmation links use GET `/api/auth/verify-email`.
Verification resending is `/api/auth/send-verification-email`; unverified sign-in
also resends. Better Auth validates its own request/response contracts and returns
its own error shape. Password reset tokens are single-use and revoke all sessions.

Request logging excludes query strings (which may contain verification/reset
tokens), cookies and authorization headers. Local mail logs only the file path;
`mail:latest` intentionally shows the selected captured link in the trusted local
terminal. Google needs network and real test configuration; offline development
uses email/password and captured mail.

## Phase 1C cart and purchase API

All purchase responses are `no-store`. JSON boundaries are strict Zod contracts;
unknown amounts/totals, fractional quantities and unsupported fields fail with 400. Every browser mutation requires the exact configured `Origin`. Guest access
uses a random 32-byte `HttpOnly; SameSite=Lax` cookie (`Secure` and `__Host-` name
under HTTPS), stored only as a hash in PostgreSQL. Unissued/expired tokens cannot
fix a new cart identity. Verified sessions select the persistent customer cart.

| Method/path                         | Behavior                                                                                                        |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/cart`                  | Current cart/version, advisory unit prices and eligible quantities                                              |
| `POST /api/v1/cart/items`           | `{variantId, quantity:0..99, expectedVersion}`; zero removes, stale version gives 409                           |
| `POST /api/v1/cart/merge`           | Empty JSON body; verified login required; one-time transactional guest merge and order claim                    |
| `GET /api/v1/checkout/config`       | Demo/enablement, payment options, shipping and tax labels                                                       |
| `POST /api/v1/checkout/quote`       | `{address,couponCode:null                                                                                       | string}`; server reprices and returns lines, totals, `cartVersion`, `quoteHash` |
| `POST /api/v1/checkout`             | Quote request plus `cartVersion`, `quoteHash`, `paymentMethod:cod                                               | mock`, optional local `mockScenario:success                                     | failure | delay`; required `Idempotency-Key` |
| `GET /api/v1/orders/:id`            | Owner-authorized immutable receipt/current payment state; inaccessible orders return 404                        |
| `POST /api/v1/orders/:id/reconcile` | Empty JSON body, owner and `Idempotency-Key`; verify provider state before changing payment                     |
| `POST /api/v1/orders/:id/cancel`    | Empty JSON body, owner and `Idempotency-Key`; cancels unpaid/COD, confirms provider cancellation before release |
| `POST /api/v1/webhooks/mock`        | Raw JSON ≤8 KiB; provider signature, no browser session; durable inbox and provider reconciliation              |

Addresses contain `name,email,phone,line1,line2,city,state,pincode,country:IN`.
Phone is ten digits beginning 6–9; pincode is six digits. Only configured pincodes
are eligible; approved local default is 622001 for 3000 paise. Client totals are
never accepted. A stale price/address/cart quote gives 409 and must be reviewed
again. Integer-paise line discounts use largest-remainder allocation; tax fixtures
use exact rational half-up rounding. Snapshot tax amounts and totals are retained.

Checkout keys are 8–100 alphanumeric/underscore/hyphen characters, scoped to the
owner. Same key/body returns the existing order, even after cart clear; different
body gives 409. A rolled-back transaction consumes no key. Action keys are scoped
to the order and retain the first successful result; a fresh intentional payment
check uses a new key. Failed provider requests can retry the same key. Unknown
provider state keeps the reservation pending. Paid orders cannot use unpaid
cancellation; refunds are not exposed in this phase.

Mock events require `X-Mock-Signature`: lowercase HMAC-SHA256 of exact raw bytes.
The server signing secret is purpose-derived from `AUTH_SECRET` with message
`saithoon:mock-webhook:v1`; it never reaches the browser. Event fields are
`eventId,attemptId,providerId,amountPaise,currency:INR,status,timestamp` (Unix
seconds, ±300 seconds). Event ID + exact payload digest deduplicates retries;
reuse with different content is 409. The server reads current provider truth so a
signed stale `pending` event cannot regress a captured payment. Never mark an
order paid from a browser callback. Production gateway adapters remain Phase 3.

Payment states: `cod_pending`, `pending`, `paid`, `failed`, `expired`, `cancelled`.
Fulfillment is separately `pending`/`cancelled` in 1C; packing/shipping/delivery,
history, automatic polling and notifications are Phase 1D. Events/outbox are
durable now; no external event broker or outbox delivery is required in 1C.
