# ADR-010: Phase 1A implementation details

Status: implementation choice within the approved Phase 0 architecture.
Date: 2026-11-15.

Use a small pnpm workspace with native Node.js web/API processes, shared config,
probe contracts and database packages. Compile shared packages with TypeScript;
API production execution uses compiled JavaScript without a runtime TS loader.
Next.js supplies the App Router placeholder and web liveness route. No domain
modules or worker entrypoint are useful yet; defer them to their roadmap scopes.

Use Node.js 26.13.1 LTS and pnpm 10.34.9, pinned direct package versions and the
pnpm lockfile. TypeScript 5.9.3 stays within the declared typescript-eslint peer
range. Keep build/test execution bounded for the 8 GB target. These choices do
not change the TypeScript/Next.js/Fastify/Drizzle architecture.

ESLint 9.39.5 is pinned because Next.js's React/import/accessibility plugins still
declare ESLint 9 support; ESLint 10 yields incompatible peer requirements. npm
marks ESLint 9 deprecated. This is a development-tool follow-up: upgrade together
when the plugins declare support, rather than ignore conflicting peer contracts.

The local PostgreSQL 18.1 Alpine image is digest-pinned, loopback-only, capped at
512 MB/one CPU, and uses a persistent named volume. Create a separate test
database; tests use disposable randomly named schemas. Native PostgreSQL remains
supported. No business schema exists in 1A, so do not invent a migration table or
sample domain tables: seed is an explicitly documented no-op connection check.

Load a root `.env` centrally without overwriting shell variables. Zod validates
app-specific settings and redacts invalid values from errors. Shared config is
server-only; no `NEXT_PUBLIC_*` database settings or credentials are generated.
Do not demand auth/payment/storage credentials until those features are built.

API liveness never touches PostgreSQL. Readiness probes SQL on each request, so
the process stays observable during database failure and reconnects after recovery.
Connection/query deadlines prevent indefinitely stuck probes. Close the pool only
after draining requests. No migrations or external network calls run at startup.

Shipping, lot receipt/expiry policy and GST display decisions remain open and are
unaffected. No Phase 0 architectural divergence was required.
