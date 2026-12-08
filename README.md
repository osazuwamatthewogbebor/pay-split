# PaySplit Backend API

PaySplit is a fintech backend engine that receives confirmed salary deposits into a user's dedicated virtual collection account, evaluates priority-ordered fixed and percentage split rules, moves savings into purpose-based Wallets, disburses payouts to external Beneficiaries, and maintains an immutable double-entry ledger.

---

## Architecture Overview

Built with a **5-Layer Hexagonal Architecture** (`src/`):

- `src/domain/` — Pure TypeScript business rules (zero Express/DB/vendor imports): minor-unit money math, Paystack + platform `FeeCalculator` with gross-up logic, priority split engine, double-entry ledger invariants, KYC eligibility policy, salary schedule clamping, RBAC permissions, and notification preferences.
- `src/ports/` — Provider-agnostic interfaces (`PaymentPort`, `VerificationPort`, `EmailPort`, `DocumentPort`).
- `src/application/` — Use-case services (`AuthService`, `KycService`, `SalaryAccountService`, `WalletService`, `BeneficiaryService`, `SplitRuleService`, `SplitExecutionService`, `LedgerService`, `ReconciliationService`, `TransactionService`, `DashboardService`, `NotificationService`, `AdminService`).
- `src/adapters/` — Concrete integrations:
  - `db/` — Neon PostgreSQL (`sslmode=verify-full`) + Drizzle ORM
  - `payments/` — Paystack (DVA, banks/resolve, transfer recipients, test bank charge / checkout, transfers, HMAC-SHA512 webhooks) + `RegionPaymentRouter`
  - `kyc/` — Dojah Nigeria (BVN/NIN + selfie/liveness) + `RegionVerificationRouter`
  - `email/` — Transactional Outbox (`FOR UPDATE SKIP LOCKED`, event-driven wake-up, backoff + jitter, DLQ) backed by `GmailApiEmailAdapter` (HTTPS 443) or `MailtrapEmailAdapter`
  - `documents/` — PDFKit receipts & statements + RFC 4180 CSV statements
- `src/http/` — Express routes, middleware (JWT + session check, KYC guard, permission RBAC, `Idempotency-Key`, rate limiting, error normalization), Zod schemas, and OpenAPI 3.1 (`/openapi.json` & `/docs`).

---

## Quick Start

### 1. Prerequisites
- Node.js `>= 22.0.0`
- PostgreSQL database (e.g. [Neon](https://neon.tech) free tier with `?sslmode=verify-full`)
- Free sandbox accounts: [Paystack](https://paystack.com) (`sk_test_...`), [Dojah](https://dojah.io) (`AppId` + `SecretKey`), and Gmail OAuth or [Mailtrap](https://mailtrap.io)

### 2. Install & Configure
```bash
npm install
cp .env.example .env
```

Fill in `.env` (`DATABASE_URL`, `JWT_ACCESS_SECRET`, `ENCRYPTION_KEY_HEX`, `HASH_HMAC_SECRET`, `PAYSTACK_SECRET_KEY`, `DOJAH_*`, and email settings).

### 3. Push Schema / Run Migrations & Seed Admin
```bash
npm run db:generate
npm run db:migrate
npm run seed:admin
```

### 4. Gmail OAuth Setup (Optional, for live inbox delivery without a custom domain)
Because free-tier hosts like Render block outbound SMTP ports (`25`, `465`, `587`), `GmailApiEmailAdapter` sends over HTTPS (`443`):
1. Create an OAuth 2.0 Web Client in Google Cloud Console (enable Gmail API, add `http://localhost:53682/oauth2callback` redirect URI, and switch the OAuth Consent Screen to **In Production** so the refresh token does not expire after 7 days).
2. Set `GMAIL_CLIENT_ID` and `GMAIL_CLIENT_SECRET` in `.env`.
3. Run `npm run gmail:auth`, authorize your sender Gmail account, and paste the printed `GMAIL_REFRESH_TOKEN` into `.env` with `EMAIL_PROVIDER=gmail`.

### 5. Run Locally
```bash
npm run dev
```
- API Docs (Scalar UI): `http://localhost:4000/docs`
- OpenAPI 3.1 JSON: `http://localhost:4000/openapi.json`
- Postman Collection: [PaySplit.postman_collection.json](./postman/PaySplit.postman_collection.json)

---

## Scripts & Verification

```bash
npm test              # Vitest unit + security suites
npm run typecheck     # Strict TypeScript (zero implicit/explicit any)
npm run lint          # ESLint strictTypeChecked
npm run openapi:export# Exports openapi.json
npm run bench:perf    # Local autocannon p50/p95/p99 latency check
```

To run the full PostgreSQL E2E suite against a dedicated Neon test branch:
```bash
DATABASE_TEST_URL="postgresql://...?sslmode=verify-full" npm test
```

---

## Sample `curl` Flow

```bash
# 1. Health check
curl http://localhost:4000/health/ready

# 2. Register & verify email
curl -X POST http://localhost:4000/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{"firstName":"Ada","lastName":"Okafor","email":"ada@example.com","password":"StrongPass123","confirmPassword":"StrongPass123"}'

# 3. Login
curl -X POST http://localhost:4000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"ada@example.com","password":"StrongPass123"}'

# 4. Run manual split (requires KYC APPROVED + Idempotency-Key)
curl -X POST http://localhost:4000/api/v1/splits/run-now \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Idempotency-Key: run-001"
```

---

## Tool-Choice Writeup

See [docs/tool-choice-writeup.md](./docs/tool-choice-writeup.md) for the complete rationale behind language, framework, database, sandbox providers, email architecture, and trade-offs.
