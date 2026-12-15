# ERP

AI-first TypeScript ERP: a modular monolith (NestJS + PostgreSQL/Drizzle +
React) built so human and AI contributors can change one business module at a
time without breaking the ledger, tenancy, or each other.

## Quickstart

```bash
docker compose up -d db
pnpm install
cp .env.example .env
pnpm --filter @erp/db db:migrate
pnpm seed
pnpm dev
```

Web dev server: `pnpm dev:web`. Full check: `pnpm verify`
(typecheck + lint + test + build). See `AGENTS.md` for the binding rules.

## Architecture summary

- **Modular monolith** — one deployable NestJS API partitioned into business
  modules (`kernel`, `accounting`, `inventory`, `sales`, `purchasing`,
  `payments`, `hr`, `platform`), communicating through public services and
  transactional outbox events. See `docs/adr/0001-modular-monolith.md`.
- **Multi-tenant PostgreSQL** — every tenant table carries `tenant_id` and is
  protected by row-level security; tenant context is derived from verified
  membership, never trusted from the client. See
  `docs/adr/0002-postgres-rls-tenancy.md`.
- **Immutable double-entry ledger** — posted journals never change;
  corrections are reversal journals. See `docs/adr/0003-ledger-immutability.md`.
- **Transactional outbox** — state changes and events commit atomically;
  consumers are idempotent. See `docs/adr/0004-outbox-events.md`.
- **Money as integer minor units** via the `Money` value object in
  `packages/core` — no floats anywhere near money.

## Module map

| Module       | Responsibility                                                       |
| ------------ | -------------------------------------------------------------------- |
| `kernel`     | Tenancy, users/memberships, auth (refresh tokens), permissions, audit |
| `accounting` | Chart of accounts, journal posting/reversal, periods, trial balance  |
| `inventory`  | Items, warehouses, stock movements, weighted-average costing         |
| `sales`      | Customers, sales invoices (+ COGS on item lines, tax); emits `sales.invoice.issued.v1` |
| `purchasing` | Suppliers, purchase orders/bills                                     |
| `payments`   | Receipts/supplier payments allocated to invoices/bills; settlement   |
| `hr`         | Employees (ABAC-scoped reads), payroll inputs + GL posting, payslips  |
| `banking`    | Bank accounts, CSV statement import, manual reconciliation matching  |
| `assets`     | Fixed assets register, straight-line depreciation                    |
| `mfg`        | BOMs and work orders (consume components, produce finished stock)    |
| `platform`   | Outbox relay/consumers, notifications, jobs, configuration, health   |

Mobile app: `apps/mobile` (Flutter, Riverpod/go_router/dio/secure storage) — login with silent refresh, dashboard, invoices, payments, journals, notifications against the same API. See `apps/mobile/README.md`.

`packages/core` holds shared primitives (`Money`, errors). `packages/db`
holds the Drizzle schema, migrations, and seed (@erp/db).

## Reference slice: sales invoice → GL → trial balance

1. Sales issues an invoice (draft → issued) in a transaction that also writes
   an outbox event `sales.invoice.issued.v1`.
2. Accounting consumes it and posts a balanced journal in the current open
   period: Dr accounts receivable (gross — `totalMinor` is tax-inclusive),
   Cr revenue per line (net), Cr tax payable (`2100`) when line tax
   (`tax_rate_percent`, round-half-up) totals > 0. Non-base-currency
   documents carry `fxRate` (8dp): journal lines store transaction amounts
   plus reporting amounts converted at the rate, rounding delta resolved
   at posting on the largest line. Replays are deduped by a unique
   source-event constraint.
3. The trial balance aggregates posted journal lines' **reporting amounts** per
   account; total debits equal total credits by construction, queryable
   per tenant/period.
4. A customer receipt allocated to the invoice posts Dr cash / Cr accounts
   receivable and settles it (`posted → partially_paid → paid`); item-linked
   lines stock out at weighted-average cost with a Dr COGS / Cr inventory
   journal in the same transaction (COGS always in tenant base currency).

A wrong posting is fixed by posting a reversal journal — never by editing.

## More endpoints & features

- **Auth:** 15-minute access JWTs; login returns an opaque refresh token
  (SHA-256 hash stored server-side). `POST /auth/refresh` rotates it —
  reusing a revoked token revokes all the user's refresh tokens (`401`) —
  and `POST /auth/logout` revokes it. Login is limited to 5 attempts/min
  per IP + email (`429 RATE_LIMITED`).
- **Outbox consumers:** handlers per event type, exponential-backoff retry,
  dead-lettered after 5 failed attempts. Platform notifications are
  created for `sales.invoice.issued.v1` and `payments.receipt.recorded.v1`;
  `GET /notifications` requires `platform.notification.read`.
- **HR:** employees and payroll inputs (prepared only — no GL posting in
  v1). `hr`/`admin`/`owner` read all employees; a linked user reads only
  their own record (others `404`).

## Tech stack

| Layer     | Choice                                             |
| --------- | -------------------------------------------------- |
| Language  | TypeScript (strict), Node ≥ 20                     |
| API       | NestJS (REST + generated OpenAPI)                  |
| Web       | React                                              |
| Database  | PostgreSQL 17, Drizzle ORM, RLS tenancy            |
| Cache/aux | Redis 7 (compose service, `redis`)                 |
| Workspace | pnpm 10 workspaces, ESLint + Prettier              |

## Docs

- `AGENTS.md` — rules for AI agents (module boundaries, money, tenancy,
  posting, verify gate, human-review areas).
- `docs/specs/ledger.md` — double-entry invariants, posting, reversal, periods.
- `docs/specs/tenancy-auth.md` — RBAC + ABAC model, permissions registry.
- `docs/specs/api-conventions.md` — REST, OpenAPI, idempotency, errors, pagination.
- `docs/adr/0001`–`0005` — modular monolith, RLS tenancy, ledger immutability,
  outbox events, AI-first toolchain.
