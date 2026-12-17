# Phase 1A verification

Verified on Windows 11, 2026-11-15. Phase 1A local acceptance checks passed. Stop
here for milestone review; Phase 1B has not started.

## Environment

- Node.js 26.13.1 LTS, pnpm 10.34.9, TypeScript 5.9.3.
- Next.js 16.4.6, React 19.3.1, Fastify 5.12.8, Drizzle 0.45.4, pg 8.23.1.
- Docker Engine 29.1.2 / Compose 2.40.3, PostgreSQL 18.1 Alpine (digest-pinned).
- Node.js and pnpm were absent from the shell. A SHA-256-verified portable Node.js
  distribution and pnpm were installed under ignored `.tools/`; no global PATH
  modification was made. The README gives both normal and portable setup steps.
- Docker Desktop was started. Only the project's PostgreSQL service/volume was
  created; no other project containers were modified.

## Commands actually run

| Command                                     | Result                                                             |
| ------------------------------------------- | ------------------------------------------------------------------ |
| `pnpm.cmd install`                          | Passed; exact versions resolved into `pnpm-lock.yaml`              |
| `pnpm.cmd format:check`                     | Passed                                                             |
| `pnpm.cmd lint`                             | Passed, zero warnings                                              |
| `pnpm.cmd typecheck`                        | Passed for packages, apps, tests and scripts                       |
| `pnpm.cmd test`                             | **20 tests passed** in 2 files                                     |
| `pnpm.cmd test:integration`                 | **5 tests passed** against real PostgreSQL                         |
| `pnpm.cmd build`                            | Passed; shared packages, compiled API and Next.js production build |
| `pnpm.cmd db:seed`                          | Passed; connection verified, no data changes                       |
| Compose test-database preparation SQL       | Passed on an already initialized volume                            |
| `pnpm.cmd dev:api` / `pnpm.cmd dev:web`     | Both started; live HTTP probes and homepage passed                 |
| `pnpm.cmd start:api` / `pnpm.cmd start:web` | Both built applications started; live HTTP checks passed           |
| `git diff --check`                          | Passed; repository still has no commit and files remain untracked  |

A second source-only copy at `.artifacts/clean-room` excluded dependencies,
compiled output, `.next`, local environment files and Git metadata. In that copy:

```powershell
pnpm.cmd install --offline --frozen-lockfile --store-dir C:\dev\saithoon-store\.pnpm-store
pnpm.cmd check
```

Both commands **passed**. Installation reused 426 cached packages and downloaded
zero packages. The full `check` sequence passed there, including all 25 tests and
the production build. This verified that checked-in source and the lockfile do
not depend on pre-existing build output. It was a source-copy rehearsal, not an
actual Git clone, because no initial Git commit exists yet.

## Runtime and database checks

- Web `/` returned 200 with the placeholder text, `lang="en"`, and `noindex`
  metadata. Web `/health` returned its expected uncached 200 JSON contract.
- API `/health` and `/ready` returned expected 200 contracts. Future
  `/api/v1/products` returned 404, confirming no Phase 1B endpoint was introduced.
- With PostgreSQL stopped, API liveness stayed 200 and readiness returned the
  sanitized 503 contract. After PostgreSQL resumed, readiness returned 200 using
  the **same API process**. Idle-pool failures were handled without crashing it.
- A row in an isolated test schema survived both stop/start and forced container
  recreation, proving the named volume persisted data. The scratch schema was
  removed afterward. No application tables were created (public table count: 0).
- Production API Ctrl+C emitted the structured `Draining API` SIGINT log.
  Unit tests also verified pending-request drain, one pool close and removal of
  signal listeners. Windows terminal interruption ends the command wrapper with
  a nonzero exit status; this was a deliberate stop, not a failed running service.
- Temporary web/API processes were stopped after verification. PostgreSQL remains
  running; `pnpm.cmd db:stop` stops it without deleting data.

Unit coverage includes invalid/missing env settings, secret-safe validation,
concurrent readiness probes, outage/retry, contract responses and shutdown.
Integration coverage includes concurrent probes through a two-connection pool,
transaction commit, full rollback after a constraint failure, statement timeout
and connection reuse, and a real failed database connection.

## Resolved issues and limits

- Corrected a Windows `cmd.exe` quoting issue in the shared-package build filter;
  added `--fail-if-no-match` so it cannot silently omit packages.
- Fixed strict TypeScript signal-listener and portable response type annotations.
- The sandbox initially denied Docker access and test-worker spawning (`EPERM`).
  Approved runs outside that sandbox completed successfully. No check remains
  blocked or failing.
- ESLint 9.39.5 is deprecated upstream but matches the Next.js plugins' declared
  peers. ESLint 10 was rejected by those peer requirements. Upgrade the lint stack
  together when compatible; see ADR-010. No incompatible peers remain installed.
- Native PostgreSQL setup and the documented backup/restore/destructive-reset
  commands were **not** executed. Linux VPS, production containers, auth, domain
  migrations and business flows are later milestones. No performance/load-test or
  production-readiness claim is made.
- Shipping, food-lot operations and tax policy remain open. No choice was encoded
  in this foundation. No real credentials or paid services are required.

Suggested Git checkpoint after review: `chore: establish Phase 1A local foundation`.
No files were staged or committed. Next milestone: Phase 1B identity/catalog/SEO,
only after explicit review/authorization.
