# PaySplit Backend — Tool-Choice & Architecture Writeup

## 1. Language & Framework: Node.js 22 + Express + TypeScript (Strict)
- **Why TypeScript + Express over NestJS:** With a 3-day build window, pairing **Drizzle ORM** and **Zod** directly with Express eliminates DTO class duplication and decorator/DI boilerplate while maintaining a single schema source of truth. `@asteasolutions/zod-to-openapi` generates the OpenAPI 3.1 contract directly from request validation schemas.
- **Architectural Discipline:** Instead of framework decorators, the codebase enforces a **Top-Level 5-Layer Hexagonal Architecture** (`domain/`, `ports/`, `application/`, `adapters/`, `http/`) wired at a single composition root (`src/container.ts`). Strict TypeScript (`noImplicitAny`, `noUncheckedIndexedAccess`) and ESLint `@typescript-eslint/no-explicit-any: "error"` prevent unsafe types across all financial paths.

## 2. Database & ORM: Neon PostgreSQL + Drizzle ORM
- **Why PostgreSQL (Neon Free Tier):** Financial correctness requires ACID transactions, `BIGINT` integer minor units (kobo), partial unique indexes (enforcing one active rule per destination and deposit-level split idempotency), and row-level locking (`SELECT ... FOR UPDATE`) to prevent concurrent `Run Now` double-spends.
- **Neon Tuning:** Connections enforce `?sslmode=verify-full` and configure `pg.Pool` with `connectionTimeoutMillis: 15_000` and `statement_timeout: 20_000` to tolerate Neon scale-to-zero cold starts.
- **Why Drizzle:** Lightweight SQL-first TypeScript schema definitions, zero binary engine overhead (unlike Prisma on small free containers), and direct support for `FOR UPDATE SKIP LOCKED` and nested `SAVEPOINT` transactions.

## 3. Payment Rail Sandbox: Paystack (Nigeria)
- **Capabilities Used:** Dedicated Virtual Accounts (`preferred_bank: "test-bank"`), bank directory (`GET /bank`, cached 6h in-memory to respect test rate limits), account resolution (`GET /bank/resolve`), transfer recipients (`POST /transferrecipient`), outbound transfers (`POST /transfer`), HMAC-SHA512 webhooks, and active verification (`GET /transaction/verify/:ref`, `GET /transfer/verify/:ref`, `GET /dedicated_account/requery`).
- **Two-Phase Clearing & Reconciliation:** Outbound payouts debit `USER_SALARY_ACCOUNT → SYSTEM_OUTBOUND_CLEARING` before calling Paystack, never hold DB locks across HTTP calls, mark timeouts as `UNCERTAIN` instead of blindly retrying, and reconcile mismatches against Paystack's transaction/transfer lists.

## 4. KYC Sandbox: Dojah (Nigeria) + Region Router
- **Why Dojah:** Free developer sandbox supporting Nigerian BVN/NIN lookups and selfie/liveness verification.
- **International Readiness:** Isolated behind `VerificationPort` and `RegionVerificationRouter`. Sensitive identifiers are encrypted at rest with AES-256-GCM, masked (`*******1234`) in responses, and stored without Nigeria-specific DB columns.

## 5. Email & Async Jobs: PostgreSQL Transactional Outbox + Gmail REST API / Mailtrap (No Redis)
- **Why Postgres Outbox over BullMQ/Redis:** Avoids introducing another hosted service and dual-write failure modes. Outbox events and in-app notifications are written inside a nested PostgreSQL `SAVEPOINT` so notification failures never abort financial commits, and an event-driven `OutboxWorker` wakes immediately on commit (zero idle polling so Neon scales to zero cleanly) with exponential backoff + jitter and a `DEAD` DLQ.
- **Why Gmail REST API (HTTPS 443):** Free hosting tiers (e.g., Render) block outbound SMTP ports (`25`, `465`, `587`), and unverified domains on Resend cannot email external reviewers. Using `google-auth-library` + Gmail's HTTPS endpoint delivers real verification OTPs, receipts, and alerts to any recipient without a custom domain, with Mailtrap's HTTP sandbox behind `EmailPort` as an instant swap.

## 6. Security, Documents & Observability
- **Auth & RBAC:** Multi-session JWT (`jose`) + SHA-256 refresh token rotation with reuse detection and immediate `sessions` revocation on logout/password reset; Option A typed role-permission mapping (`requirePortal`, `requirePermission`) cleanly separable if dynamic DB RBAC is added later.
- **Receipts & Statements:** `pdfkit` + `csv-stringify` generate portable PDF receipts and ledger-reconciled CSV/PDF statements without headless-browser overhead.
- **Observability:** `pino` with strict PII/secret `redact` rules, `x-request-id` `AsyncLocalStorage` correlation, `@sentry/node` (`beforeSend` scrubbed), `express-rate-limit`, and `/health/ready`.

## 7. Testing & Hosting
- **Testing:** Vitest + Supertest following TDD across domain unit tests, HTTP security/RBAC/validation tests, an optional Postgres E2E suite, and a local `autocannon` latency benchmark.
- **Hosting:** Designed for **Render** free web service (long-running Node process for Outbox & cron) paired with **Neon** Postgres.
