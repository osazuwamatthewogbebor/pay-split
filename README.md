# PaySplit Backend API

PaySplit is a fintech backend that receives confirmed salary deposits into a user's dedicated virtual collection account, evaluates priority-ordered fixed and percentage split rules, moves savings into purpose-based wallets, disburses payouts to external beneficiaries, and maintains an immutable double-entry ledger.

## Architecture

```mermaid
flowchart LR
  Client[Web/Mobile Clients] --> HTTP[Express HTTP Layer]
  HTTP --> App[Application Services]
  App --> Domain[Domain Logic]
  App --> Ports[Ports]
  Ports --> Adapters[Adapters]
  Adapters --> DB[(Neon PostgreSQL)]
  Adapters --> Paystack[Paystack]
  Adapters --> Dojah[Dojah KYC]
  Adapters --> Email[Gmail/Mailtrap]
  App --> Ledger[Ledger Engine]
```

Five-layer hexagonal architecture: domain (pure logic), ports (interfaces), application (use cases), adapters (DB/providers), http (routes/schemas).

## Tech Stack

- Node.js 22+, TypeScript (strict), Express
- Neon PostgreSQL + Drizzle ORM
- Paystack (payments), Dojah (KYC)
- Zod validation, OpenAPI 3.1 + Scalar docs
- Vitest + Supertest, ESLint

## Quick Start

```bash
npm install
cp .env.example .env
# fill .env
npm run db:migrate
npm run seed:admin
npm run dev
```

- Docs: http://localhost:4000/docs
- OpenAPI: http://localhost:4000/openapi.json

## Scripts

- npm test - run tests
- npm run typecheck - TypeScript check
- npm run lint - ESLint
- npm run build - build
- npm run db:migrate - apply migrations
- npm run seed:admin - seed admin

## Deployment

Render Blueprint via render.yaml. Set all `sync: false` env vars in the dashboard. Build: `npm ci --include=dev && npm run build`. Start: `npm start`. Health: `/health/ready`.

## Deliverables

- Public code repository with README
- Working deployment (live API URL)
- OpenAPI spec + Postman collection
- 3-5 minute demo
- Tool-choice writeup (docs/tool-choice-writeup.md)

## Security Notes

- npm audit reports known moderate/high vulnerabilities in transitive dependencies. Run `npm audit fix` for non-breaking fixes. Critical issues should be reviewed before production.

## License

Proprietary.
