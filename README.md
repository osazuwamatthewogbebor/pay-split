# PaySplit Backend API

[![CI](https://github.com/osazuwamatthewogbebor/pay-split/actions/workflows/ci.yml/badge.svg)](https://github.com/osazuwamatthewogbebor/pay-split/actions/workflows/ci.yml)
![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.0.0-339933)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8%20Strict-3178C6)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Neon%20%2B%20Drizzle-4169E1)

**PaySplit** automates monthly salary distribution at the moment funds arrive. Each verified user receives a dedicated virtual collection account (Paystack DVA); when a salary deposit confirms, PaySplit posts an immutable double-entry ledger journal and deterministically routes fixed or percentage splits into purpose-based Wallets and external Beneficiary bank accounts while retaining unallocated funds safely in the user's Salary Account.

**Quick Links:** [Live API](https://pay-split.onrender.com/) · [Interactive API Docs (`/docs`)](https://pay-split.onrender.com/docs) · [OpenAPI 3.1 Spec](https://pay-split.onrender.com/openapi.json) · [Postman Collection](https://github.com/osazuwamatthewogbebor/pay-split/blob/main/postman/PaySplit.postman_collection.json) · [Tool-Choice Writeup](https://github.com/osazuwamatthewogbebor/pay-split/blob/main/docs/tool-choice-writeup.md) · [Demo Video](https://www.loom.com/share/1e3ac14075054c0fbe245b3ee0a82179)

---

## Highlights

- **Exact Integer Money Math:** All balances, split allocations, fees, and stamp duties use `bigint` minor units (kobo) and basis points (`1`-`10000`) with floor division against the original confirmed salary, with no floating-point arithmetic.
- **Immutable Double-Entry Ledger:** Every salary receipt, wallet allocation, payout hold, settlement, and reversal writes balanced `DEBIT`/`CREDIT` entries; user balances are always derived from ledger history.
- **Crash-Safe Two-Phase Outbound Clearing:** Payout funds are debited to `SYSTEM_OUTBOUND_CLEARING` and committed before calling Paystack `POST /transfer`. Network/5xx uncertainty enters an `UNCERTAIN` state and is never auto-retried blindly.
- **Provider-Agnostic Hexagonal Core:** Pure TypeScript domain logic (`src/domain/`) has zero Express, database, or vendor imports; payment, KYC, email, and document adapters sit behind explicit ports and regional routers.
- **Transactional Outbox & Live HTTPS Email:** Notifications enqueue inside nested DB savepoints so preference or email issues never roll back financial commits, draining over Gmail REST API (HTTPS 443) or Mailtrap with backoff and DLQ handling.
- **Production Security Controls:** Live database email/KYC gating, AES-256-GCM PII encryption, masked account numbers, Pino log redaction, Sentry PII scrubbing, `Idempotency-Key` enforcement, and portal/permission-based RBAC.

---

## Table of Contents

1. [Overview](#overview)
2. [Architecture](#architecture)
3. [Repository Structure](#repository-structure)
4. [Core Features & Money Flow](#core-features--money-flow)
5. [Security & Observability](#security--observability)
6. [Tech Stack](#tech-stack)
7. [Getting Started](#getting-started)
8. [Environment Variables](#environment-variables)
9. [Usage & API Endpoints](#usage--api-endpoints)
10. [Database & Migrations](#database--migrations)
11. [Testing & Quality Checks](#testing--quality-checks)
12. [Continuous Integration & Deployment](#continuous-integration--deployment)
13. [Deliverables](#deliverables)
14. [Scope Boundaries (v1)](#scope-boundaries-v1)
15. [Security & Dependency Notes](#security--dependency-notes)
16. [Author](#author)
17. [License](#license)

---

## Overview

Manual salary budgeting breaks down because money arrives in one place and transfers happen days later by hand. PaySplit solves this for web and mobile clients with an API-first backend built around deterministic rule execution and auditable accounting:

1. Users verify their email, complete regional KYC (`BVN`/`NIN` + liveness via Dojah), and receive a dedicated virtual salary account (Paystack DVA).
2. Users create internal purpose-based **Wallets**, verify external **Beneficiaries** via bank lookup, and configure priority-ordered **Split Rules** (`FIXED` or `PERCENTAGE`, one active/paused/draft rule per destination).
3. When salary lands (or is manually triggered via **Run Now**), PaySplit runs active rules in priority order (`1`–`10`), transfers principal + fees atomically per rule, skips unaffordable rules (`SKIPPED_INSUFFICIENT_FUNDS`) without partial fills, and leaves any remainder in the user's Salary Account.

---

## Approach

This project follows a five-layer hexagonal architecture with strict dependency boundaries: domain logic is pure TypeScript, ports define provider interfaces, application services orchestrate use cases, adapters implement providers, and the HTTP layer handles transport. Development followed TDD (Red-Green-Refactor). Money is stored and computed as integer minor units (bigint) with basis-point percentages. The ledger is append-only and double-entry. Financial mutations use idempotency keys and two-phase clearing. KYC and email verification gate financial actions. Observability uses Pino and Sentry with PII redaction.

PaySplit uses a **5-Layer Hexagonal Architecture** so financial invariants stay isolated from HTTP transport, SQL schemas, and external sandboxes:

```mermaid
flowchart LR
  Client[Web & Mobile Clients] --> HTTP[src/http: Express, Zod, OpenAPI]
  HTTP --> App[src/application: Use-Case Services]
  App --> Domain[src/domain: Pure Business Rules]
  App --> Ports[src/ports: Port Interfaces]
  Ports --> Adapters[src/adapters: DB, Paystack, Dojah, Email, PDF/CSV]
  Adapters --> DB[(Neon PostgreSQL)]
  Adapters --> Paystack[Paystack API]
  Adapters --> Dojah[Dojah Sandbox]
  Adapters --> Email[Gmail API / Mailtrap]
```

| Layer | Directory | Responsibility |
| :--- | :--- | :--- |
| **Domain** | `src/domain/` | Pure business rules (`money`, `fees`, `split-engine`, `ledger-rules`, `kyc-policy`, `schedule`, `rbac`, `notification-policy`). Zero external SDK, DB, or Express imports. |
| **Ports** | `src/ports/` | Provider contracts (`PaymentPort`, `VerificationPort`, `EmailPort`, `DocumentPort`). |
| **Application** | `src/application/` | Transactional orchestration (`AuthService`, `KycService`, `SalaryAccountService`, `WalletService`, `BeneficiaryService`, `SplitRuleService`, `SplitExecutionService`, `LedgerService`, `ReconciliationService`, `TransactionService`, `DashboardService`, `NotificationService`, `AdminService`). |
| **Adapters** | `src/adapters/` | Neon + Drizzle ORM (`db/`), Paystack (`payments/`), Dojah (`kyc/`), Outbox worker + Gmail/Mailtrap/Console (`email/`), PDFKit & CSV (`documents/`). |
| **HTTP** | `src/http/` | Express routes, Zod validation middleware, auth/KYC/RBAC/idempotency/rate-limit middleware, and OpenAPI 3.1 registry. |
| **Composition** | `src/container.ts` | Single DI composition root wiring adapters into services, routes, scheduler, and `OutboxWorker`. |

---

## Repository Structure

```text
pay-split/
├── .github/workflows/
│   └── ci.yml                              # Gitleaks secret scan, typecheck, lint, build, unit & security tests
├── docs/
│   └── tool-choice-writeup.md              # Architecture & external tool selection rationale
├── drizzle/                                # Generated PostgreSQL DDL migrations & snapshots
├── postman/
│   └── PaySplit.postman_collection.json    # Curated 35-request end-to-end Postman collection
├── src/
│   ├── adapters/                           # DB schema/pool, Paystack, Dojah, email/outbox, PDF/CSV
│   ├── application/                        # Use-case services & double-entry ledger engine
│   ├── config/                             # Zod env validation, crypto, countries, Pino logger, Sentry, metrics
│   ├── domain/                             # Pure TypeScript domain rules
│   ├── http/                               # Routes, middleware, Zod schemas, OpenAPI registry
│   ├── jobs/                               # Daily maintenance & monthly summary cron scheduler
│   ├── ports/                              # Provider interfaces
│   ├── scripts/                            # seed-admin, gmail-auth, export-openapi
│   ├── app.ts                              # Express app factory (/health, /docs, /openapi.json, /api/v1)
│   ├── container.ts                        # Dependency injection container
│   └── server.ts                           # HTTP server entrypoint & graceful shutdown
├── tests/
│   ├── integration/                        # Live PostgreSQL E2E financial & concurrency tests
│   ├── perf/                               # Local autocannon latency benchmark
│   ├── security/                           # PII crypto, masking, RBAC, webhook signature & HTTP guards
│   └── unit/                               # Domain math/engine rules & adapter unit tests
├── .env.example
├── drizzle.config.ts
├── eslint.config.mjs
├── openapi.json                            # Exported OpenAPI 3.1 specification (79 paths)
├── package.json
├── render.yaml                             # Render service configuration
├── tsconfig.json
└── vitest.config.ts
```

---

## Core Features & Money Flow

### Capabilities
- **Auth & Onboarding:** Registration, 6-digit email verification OTP, JWT access tokens, rotating refresh tokens with token-family revocation, active session management, password reset/change, and country/phone setup.
- **KYC & Virtual Account:** Nigeria BVN/NIN identity verification (+ optional challenge verification) and liveness verification via Dojah, gating Paystack Dedicated Virtual Account (DVA) provisioning (`USER_SALARY_ACCOUNT`).
- **Wallets & Beneficiaries:** Purpose-based Wallets with targets, accent colors, and `Wallet -> Salary Account` reversal quotes; Beneficiaries with pre-save Paystack bank account lookup, recipient codes, and masked account numbers.
- **Split Engine:** Draft, active, and paused priority-ordered (`1`–`10`) rules supporting fixed minor amounts and basis-point percentages (`1`–`10000`), enforced at one non-archived rule per destination, plus preview/dry-run and manual `Run Now`.
- **Statements, Receipts & Notifications:** On-demand in-memory PDF receipts and PDF/CSV statements, in-app notifications, granular notification preferences, and 12 transactional email templates delivered via the Outbox worker.
- **Admin & Operations:** Separate admin portal authentication (`SUPPORT_ADMIN` / `SUPER_ADMIN`), permission-based RBAC, system overview & metrics, user search, admin sandbox salary pay-ins (`sandbox_bank_charge` / `checkout`), audit logs, and Paystack provider reconciliation.

### Automated Split Flow
1. Salary arrives at the user's Paystack DVA (or an admin initiates a sandbox test pay-in).
2. Paystack delivers a signed `charge.success` webhook to `POST /api/v1/webhooks/paystack`.
3. PaySplit verifies the HMAC-SHA512 signature, deduplicates the event in `webhook_events`, confirms the transaction with Paystack, and records a balanced `SALARY_RECEIPT` ledger journal.
4. If the user's live DB KYC status is `APPROVED`, active split rules execute in ascending priority order:
   - **Wallet rules** post an immediate `WALLET_ALLOCATION` journal (`USER_SALARY_ACCOUNT -> USER_WALLET`).
   - **Beneficiary rules** commit a Phase-1 `PAYOUT_HOLD` (`USER_SALARY_ACCOUNT -> SYSTEM_OUTBOUND_CLEARING` + fees) *before* calling Paystack `POST /transfer`, then finalize or reverse (`PAYOUT_SETTLE` / `PAYOUT_REVERSAL`) on transfer webhooks or active reconciliation.
5. Unallocated remainder stays in `USER_SALARY_ACCOUNT`.

---

## Security & Observability

- **Encryption & Hashing:** Sensitive KYC identifiers and bank payloads encrypted at rest with AES-256-GCM (`ENCRYPTION_KEY_HEX`), deterministically hashed with HMAC-SHA256 (`HASH_HMAC_SECRET`), and masked in responses (`******7890`).
- **RBAC & Live Gating:** `resolveUserAuthz` maps roles to portal (`CUSTOMER` / `ADMIN`) and granular permissions (`admin:payin:create`, `admin:reconciliation:run`, etc.); protected routes check live `emailVerifiedAt` and `kyc_verifications.status`.
- **Abuse & Replay Protection:** `Idempotency-Key` enforcement on money-moving routes (`wallet_move`, `split_run_now`, `admin_payin`), Express rate limiters, raw-body webhook signature verification, and Pino/Sentry PII redaction.
- **Observability:** Structured JSON request logging (`pino-http`) with correlation IDs, in-process latency/counter metrics (`GET /api/v1/admin/metrics`), and Sentry error tracking/tracing (`tracesSampleRate: 0.1`, `nodeProfilingIntegration`, sensitive headers stripped in `beforeSend`).

---

## Tech Stack

- **Runtime & Framework:** Node.js `>=22.0.0`, Express `4.21`, TypeScript `5.8` (`strict`, `noUncheckedIndexedAccess`, zero `any` enforced by ESLint)
- **Database & ORM:** Neon PostgreSQL (`?sslmode=verify-full`), `pg`, Drizzle ORM `0.40` & `drizzle-kit`
- **External Providers:** Paystack (DVA, bank resolution, transfer recipients, test charges, transfers, webhooks), Dojah (BVN/NIN + liveness), Gmail REST API (`google-auth-library`) / Mailtrap
- **Validation & Docs:** Zod `3.24`, `@asteasolutions/zod-to-openapi`, Scalar UI (`/docs`)
- **Documents & Jobs:** `pdfkit`, `csv-stringify`, `node-cron`
- **Testing & Monitoring:** Vitest, Supertest, Autocannon, Pino, Sentry (`@sentry/node`, `@sentry/profiling-node`)

---

## Getting Started

### Prerequisites
- **Node.js `>= 22.0.0`** and `npm`
- **PostgreSQL database** (Neon free tier recommended with `?sslmode=verify-full`)
- **Sandbox keys** for [Paystack](https://paystack.com) (`sk_test_...`) and [Dojah](https://dojah.io) (`AppId` + `SecretKey`)
- Optional for live email delivery: Google Cloud OAuth credentials for Gmail API (recommended on free hosts that block SMTP ports) or Mailtrap sandbox credentials

### Local Installation

```bash
# 1. Clone the repository
git clone https://github.com/osazuwamatthewogbebor/pay-split.git
cd pay-split

# 2. Install dependencies
npm ci

# 3. Create your local environment file
cp .env.example .env
# Edit .env with your Neon DATABASE_URL, 64-hex ENCRYPTION_KEY_HEX, secrets, and Paystack/Dojah keys

# 4. Run database migrations and seed initial SUPER_ADMIN account
npm run db:migrate
npm run seed:admin

# 5. Start the development server
npm run dev
```

Generate a valid 32-byte (64-hex) `ENCRYPTION_KEY_HEX` locally if needed:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Once running, open:
- **Interactive API Reference (Scalar):** http://localhost:4000/docs
- **OpenAPI 3.1 JSON:** http://localhost:4000/openapi.json
- **Readiness Check:** http://localhost:4000/health/ready

---

## Environment Variables

All environment variables are validated at startup in `src/config/env.ts`. See [`.env.example`](https://github.com/osazuwamatthewogbebor/pay-split/blob/main/.env.example) for a copyable template.

| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `NODE_ENV` | No | `development` | `development`, `test`, or `production` |
| `PORT` | No | `4000` | HTTP listen port |
| `APP_BASE_URL` | No | `http://localhost:4000` | Public API base URL reflected in OpenAPI servers |
| `FRONTEND_BASE_URL` | No | `http://localhost:3000` | Client app base URL used in email templates |
| `DATABASE_URL` | **Yes** | None | PostgreSQL connection string (`?sslmode=verify-full` for Neon) |
| `DATABASE_TEST_URL` | Test only | None | Dedicated test database URL to run `tests/integration/postgres-e2e.test.ts` |
| `JWT_ACCESS_SECRET` | **Yes** | None | Access token signing secret (minimum 32 characters) |
| `JWT_ACCESS_TTL_MINUTES` | No | `15` | Access token lifetime in minutes |
| `REFRESH_TOKEN_TTL_DAYS` | No | `14` | Refresh session lifetime in days |
| `ENCRYPTION_KEY_HEX` | **Yes** | None | Exact 64-character hex string (32 bytes) for AES-256-GCM PII encryption |
| `HASH_HMAC_SECRET` | **Yes** | None | HMAC key (minimum 16 characters) for deterministic identifier/token hashing |
| `PAYSTACK_SECRET_KEY` | **Yes** | None | Paystack secret key (`sk_test_...` for sandbox bank charge) |
| `PAYSTACK_BASE_URL` | No | `https://api.paystack.co` | Paystack API base URL |
| `DOJAH_APP_ID` | Sandbox | `""` | Dojah application ID |
| `DOJAH_SECRET_KEY` | Sandbox | `""` | Dojah secret API key |
| `DOJAH_PUBLIC_KEY` | No | `""` | Dojah public key (optional) |
| `DOJAH_BASE_URL` | No | `https://sandbox.dojah.io` | Dojah API base URL |
| `DOJAH_WEBHOOK_SECRET` | Webhook | `""` | Secret used to verify `POST /api/v1/webhooks/dojah` |
| `EMAIL_PROVIDER` | No | `console` | `gmail`, `mailtrap`, or `console` |
| `EMAIL_FROM` | No | `PaySplit <no-reply@paysplit.local>` | Sender header used in outgoing mail |
| `GMAIL_CLIENT_ID` / `GMAIL_CLIENT_SECRET` | If `gmail` | None | Google OAuth 2.0 client credentials (`npm run gmail:auth` mints refresh token) |
| `GMAIL_REFRESH_TOKEN` / `GMAIL_SENDER_EMAIL` | If `gmail` | None | OAuth refresh token (keep consent screen **In Production**) and sender address |
| `MAILTRAP_API_TOKEN` / `MAILTRAP_INBOX_ID` | If `mailtrap` | None | Mailtrap sandbox API token and inbox ID |
| `PASS_DVA_FEE_TO_USER` | No | `false` | Whether Paystack collection fees are passed to the user |
| `PLATFORM_PAYIN_FEE_BPS` | No | `0` | Platform pay-in fee in basis points (`0`–`5000`) |
| `PLATFORM_PAYOUT_FEE_MINOR` | No | `0` | Platform outbound payout fee in minor units |
| `PLATFORM_WALLET_MOVE_FEE_MINOR` | No | `0` | Platform fee for `Wallet -> Salary` moves in minor units |
| `STAMP_DUTY_MINOR` | No | `0` | Additional stamp duty in minor units |
| `SENTRY_DSN` | No | None | Sentry DSN for error and trace reporting |
| `LOG_LEVEL` | No | `info` | Pino log level (`fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent`) |

---

## Usage & API Endpoints

### Sample End-to-End `curl` Flow

```bash
BASE_URL="https://pay-split.onrender.com" # or http://localhost:4000 locally

# 1. Verify API & database readiness
curl "$BASE_URL/health/ready"

# 2. Register and verify email (OTP arrives via EMAIL_PROVIDER)
curl -X POST "$BASE_URL/api/v1/auth/register" \
  -H "Content-Type: application/json" \
  -d '{"firstName":"Ada","lastName":"Okafor","email":"ada@example.com","password":"StrongPass123","confirmPassword":"StrongPass123"}'

curl -X POST "$BASE_URL/api/v1/auth/verify-email" \
  -H "Content-Type: application/json" \
  -d '{"email":"ada@example.com","code":"123456"}'

# 3. Login and store access token
curl -X POST "$BASE_URL/api/v1/auth/login" \
  -H "Content-Type: application/json" \
  -d '{"email":"ada@example.com","password":"StrongPass123"}'

# 4. Preview & execute a manual split (requires KYC APPROVED + unique Idempotency-Key)
curl -X POST "$BASE_URL/api/v1/splits/preview" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{}'

curl -X POST "$BASE_URL/api/v1/splits/run-now" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Idempotency-Key: run-001" \
  -H "Content-Type: application/json" \
  -d '{}'
```

### Core Route Groups (`/api/v1` + Root Probes)

| Group | Key Endpoints |
| :--- | :--- |
| **Root & Health** | `GET /`, `GET /health`, `GET /health/ready`, `GET /openapi.json`, `GET /docs` |
| **Metadata & Quotes** | `GET /meta/countries`, `GET /meta/banks`, `GET /meta/categories`, `GET /meta/fees`, `POST /fees/quote` |
| **Authentication** | `POST /auth/register`, `POST /auth/verify-email`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/sessions` |
| **Profile & Preferences** | `GET /me`, `PATCH /me/profile`, `PATCH /me/salary-schedule`, `GET /me/notification-preferences`, `PATCH /me/notification-preferences`, `GET /me/export`, `POST /me/close` |
| **KYC & Salary Account** | `GET /kyc/status`, `POST /kyc/identity`, `POST /kyc/identity/verify-code`, `POST /kyc/liveness`, `GET /salary-account`, `POST /salary-account/provision`, `POST /salary-account/requery` |
| **Wallets & Beneficiaries** | `GET/POST /wallets`, `GET/PATCH/DELETE /wallets/:id`, `GET/POST /wallets/:id/move-to-salary`, `POST /beneficiaries/lookup`, `GET/POST /beneficiaries` |
| **Split Rules & Runs** | `GET/POST /split-rules`, `POST /split-rules/:id/{activate,pause,resume}`, `POST /splits/preview`, `POST /splits/run-now`, `GET /splits`, `GET /splits/:id`, `POST /splits/:id/reconcile` |
| **Dashboard & Docs** | `GET /dashboard`, `GET /analytics`, `GET /transactions`, `GET /transactions/:id/receipt`, `GET /statements`, `GET /notifications` |
| **Webhooks** | `POST /webhooks/paystack`, `POST /webhooks/dojah` |
| **Admin Portal** | `POST /admin/auth/login`, `GET /admin/overview`, `GET /admin/users`, `POST /admin/pay-ins`, `POST /admin/reconciliation/run`, `GET /admin/audit-logs`, `GET /admin/metrics` |

---

## Database & Migrations

Drizzle ORM manages schema definitions in `src/adapters/db/schema/` and SQL migrations in `drizzle/`:

```bash
npm run db:generate   # Build TypeScript schema and generate SQL migration
npm run db:migrate    # Apply pending migrations to DATABASE_URL
npm run db:push       # Push schema directly (local prototyping)
npm run seed:admin    # Idempotently seed SUPER_ADMIN (ADMIN_SEED_EMAIL / ADMIN_SEED_PASSWORD)
npm run openapi:export # Regenerate openapi.json from Zod schemas
```

---

## Testing & Quality Checks

```bash
npm test                  # Run Vitest unit + security suites (integration skips unless DATABASE_TEST_URL is set)
npm run test:unit         # Pure domain math/engine/policy & adapter tests
npm run test:security     # PII crypto, masking, auth, RBAC, webhook signature & HTTP guards
npm run typecheck         # Strict TypeScript compiler check (tsc --noEmit)
npm run lint              # ESLint strictTypeChecked (explicit any disallowed)
npm run build             # Compile TypeScript build into dist/
npm run bench:perf        # Local autocannon p50/p95/p99 latency benchmark
```

To run the full PostgreSQL end-to-end concurrency and ledger suite against a dedicated Neon test branch:

```bash
DATABASE_TEST_URL="postgresql://user:pass@ep-test-host.neon.tech/paysplit_test?sslmode=verify-full" npm run test:integration
```

### Latency Benchmark (`autocannon`, 20 connections, 10s)

Measured with `npm run bench:perf` ([`tests/perf/benchmark.ts`](https://github.com/osazuwamatthewogbebor/pay-split/blob/main/tests/perf/benchmark.ts), reporting `autocannon` `p50`, `p97_5` as `p95`, `p99`, and `max`) against both a local production build (`node dist/server.js`) and the live Render deployment (`https://pay-split.onrender.com`):

| Target | Endpoint | Avg Req/s | p50 (ms) | p95 / p97.5 (ms) | p99 (ms) | Max (ms) | Errors / Non-2xx |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| Localhost (`node dist/server.js`) | `GET /health` | 518.8 | 26 | 139 | 226 | 1034 | 0 / 0 |
| Localhost (`node dist/server.js`) | `GET /health/ready` (`SELECT 1` to Neon) | 34.4 | 467 | 2071 | 2110 | 2299 | 0 / 0 |
| Deployed (`pay-split.onrender.com`) | `GET /health` | 53.1 | 298 | 804 | 824 | 1017 | 0 / 0 |
| Deployed (`pay-split.onrender.com`) | `GET /health/ready` (`SELECT 1` to Neon) | 49.2 | 341 | 1411 | 1507 | 1561 | 0 / 0 |

Note: `/health` and `/health/ready` are excluded from `generalLimiter` so health probes and benchmarks do not trigger `429` responses. Against Render, the `p50` difference between `/health` (`298 ms`) and `/health/ready` (`341 ms`) is `43 ms` (`dbLatencyMs` measured internally by `/health/ready` was `53 ms`).

---

## Continuous Integration & Deployment

### GitHub Actions CI
Every push and pull request targeting `main` or `dev` runs [`.github/workflows/ci.yml`](https://github.com/osazuwamatthewogbebor/pay-split/blob/main/.github/workflows/ci.yml):
1. **`secret-scan`**: Full-history secret detection via `gitleaks`.
2. **`build-test`**: Installs dependencies on Node.js 22 and runs `typecheck`, `lint`, `build`, `test:unit`, and `test:security`.

### Render Deployment
[`render.yaml`](https://github.com/osazuwamatthewogbebor/pay-split/blob/main/render.yaml) defines the `paysplit-api` Node web service (`NODE_VERSION: 22.13.1`, build `npm ci --include=dev && npm run build`, start `npm start`, health check `/health/ready`).

1. Connect this repository in Render (Blueprint or Web Service) and populate all `sync: false` secrets in the Render dashboard (`DATABASE_URL`, `ENCRYPTION_KEY_HEX`, `PAYSTACK_SECRET_KEY`, `DOJAH_*`, `GMAIL_*`, `SENTRY_DSN`).
2. Run `npm run db:migrate` and `npm run seed:admin` against your Neon database.
3. Point your Paystack and Dojah sandbox webhook URLs to:
   - `https://pay-split.onrender.com/api/v1/webhooks/paystack`
   - `https://pay-split.onrender.com/api/v1/webhooks/dojah`

---

## Deliverables

- **Public Code Repository:** [https://github.com/osazuwamatthewogbebor/pay-split](https://github.com/osazuwamatthewogbebor/pay-split)
- **Working Deployment (Live API):** [https://pay-split.onrender.com/](https://pay-split.onrender.com/)
- **Interactive API Reference (Scalar):** [https://pay-split.onrender.com/docs](https://pay-split.onrender.com/docs)
- **OpenAPI Specification:** [https://pay-split.onrender.com/openapi.json](https://pay-split.onrender.com/openapi.json) ([`openapi.json`](https://github.com/osazuwamatthewogbebor/pay-split/blob/main/openapi.json))
- **Postman Collection:** [`postman/PaySplit.postman_collection.json`](https://github.com/osazuwamatthewogbebor/pay-split/blob/main/postman/PaySplit.postman_collection.json)
- **Tool-Choice Writeup:** [`docs/tool-choice-writeup.md`](https://github.com/osazuwamatthewogbebor/pay-split/blob/main/docs/tool-choice-writeup.md)
- **Demo Video:** [Loom](https://www.loom.com/share/1e3ac14075054c0fbe245b3ee0a82179)

---

## Scope Boundaries (v1)

- **Included:** Email registration & verification, regional profile setup, BVN/NIN + liveness KYC, Paystack DVA salary account, purpose-based Wallets (`Wallet -> Salary` transfers with quotes), verified Beneficiaries, priority-ordered fixed/percentage split rules, automatic monthly + manual `Run Now` split execution, double-entry ledger, transaction receipts/statements (PDF & CSV), notification preferences + Outbox email, and admin pay-ins/audit/reconciliation.
- **Explicitly Excluded from v1 (PRD Section 6.2):** Personal bank account linking or direct debit, manual external wallet funding, direct external wallet withdrawals, weekly/fortnightly/arbitrary schedules, auto-sweeping remaining salary, sender-specific or minimum-inflow conditions, unapproved cross-border FX transfers, social OAuth, and Transaction PIN.

---

## Security & Dependency Notes

- **Never commit `.env` or sandbox secrets.** Keep `EMAIL_PROVIDER=gmail` OAuth consent screens **In Production** if using Gmail REST API in production so refresh tokens remain valid.
- Run `npm audit` periodically and apply non-breaking `npm audit fix` updates before production deployment.

---

## Author

**[Osazuwa Matthew Ogbebor](https://github.com/osazuwamatthewogbebor)**

---

## License

Proprietary, developed by Osazuwa Matthew Ogbebor.
