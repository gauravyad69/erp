# AGENTS.md — working rules for AI agents

AI-first TypeScript ERP: modular monolith (NestJS + PostgreSQL/Drizzle + React).
These rules are binding. When in doubt, stop and ask instead of improvising.

## Repo layout

```
apps/api/        NestJS API (modular monolith)
apps/web/        React frontend
packages/core/   Shared kernel: Money value object, errors, result types, constants
packages/db/     Drizzle schema, migrations, seed (@erp/db)
docs/adr/        Architecture Decision Records (see index in README)
docs/specs/      Ledger, tenancy/auth, API conventions (normative)
```

Modules live in `apps/api/src/modules/` and are the only unit of change (below).

## Module boundaries

| Module       | Owns                                                                 |
| ------------ | -------------------------------------------------------------------- |
| kernel       | Tenancy, users/memberships, auth, permissions registry, audit      |
| accounting   | Chart of accounts, journals, periods, trial balance / GL reports   |
| inventory    | Items, warehouses, stock movements, valuation inputs                 |
| sales        | Customers, sales invoices/orders; emits `sales.invoice.issued`       |
| purchasing   | Suppliers, purchase orders/bills; emits purchasing events            |
| payments     | Receipts/payments + allocations to invoices/bills; posts via accounting, settles docs via owner services |
| hr           | Employees, payroll inputs (no ledger posting except via accounting)  |
| banking      | Bank accounts, statement import + manual reconciliation matching     |
| assets       | Fixed assets register, straight-line depreciation via accounting     |
| mfg          | BOMs, work orders; consume/produce stock via inventory, value via accounting |
| platform     | Outbox infra, jobs, cross-cutting config, health/readiness            |

Rules:

- A module owns its tables and its domain logic. Other modules talk to it only
  through its exported public service interface or its domain events.
- **No cross-module table joins.** Referencing another module's entity means
  storing its ID and resolving it through the owning module (service call or
  event-fed read model), never a SQL/Drizzle join into its tables.
- No module imports another module's internals, repositories, or schema files.
- Cross-module side effects that must not be lost go through the outbox (below);
  synchronous reads via the owner's service are fine.

## Forbidden patterns

- Updating or deleting a **posted** journal (or any posted ledger line). ever.
- Floats (`number` arithmetic) for money, tax, quantities priced in money.
- Cross-module table joins; reaching into another module's tables.
- Dynamic magic: `eval`, string-built SQL, reflection-driven behavior,
  `any` (lint forbids `no-explicit-any`), hidden globals, implicit tenant state.
- Inventing dependencies or hand-rolling crypto/auth. Use only packages
  already declared in `package.json`; new deps need human review (below).
  Never implement password hashing, token signing, or encryption yourself —
  use the vetted libraries/conventions already in the codebase.
- Trusting a client-supplied `tenantId`. Secrets/PII in logs. Swallowing errors.
- Bypassing RLS, connecting the app as table owner/superuser, or `SET`ting
  tenant context from unvalidated input.
- Editing generated migrations by hand; regenerate with Drizzle instead.

## Money rules

- Money is **integer minor units** (e.g. cents) + ISO 4217 currency code.
  `amount_minor` columns are integers; never `float`/`double`, never decimal
  strings parsed through floats.
- Use the `Money` value object in `packages/core` for all arithmetic.
  Reject non-integer minor amounts; adding money of different currencies throws.
- Rounding is explicit at the point of conversion (multiplication, tax,
  FX) — state the mode (default half-up) in code and tests. No silent rounding.
- FX: store transaction currency, rate, and reporting-currency amount on the
  line; reporting amounts are what must balance (see `docs/specs/ledger.md`).

## Tenancy rules

- Every tenant-owned table has `tenant_id`; RLS is enabled on all of them
  (`FORCE ROW LEVEL SECURITY` where the table owner permits) and policies
  scope by `current_setting('app.tenant_id')`.
- Tenant context comes from the authenticated principal's **verified
  membership**, resolved server-side per request. A `tenantId` from body,
  query, or header is a *selection hint only* — validate membership first,
  then set `app.tenant_id` transaction-locally (`SET LOCAL`) for that unit
  of work.
- Background jobs and outbox consumers carry `tenant_id` explicitly in the
  event/job payload and set the same local context. No ambient/global tenant.
- See `docs/specs/tenancy-auth.md`.

## Posting rules (ledger)

- Double-entry, always balanced: sum(debits) == sum(credits) per journal,
  in reporting currency, enforced in the service and by DB constraints.
- Posted journals are **immutable**: no UPDATE/DELETE of headers or lines.
  Corrections are new reversal journals linked to the original
  (`reverses_journal_id`), posted in a currently open period.
- Post only into an **open** period, only to postable leaf accounts.
- Posting is idempotent per source event: unique `(tenant_id, source_module,
  source_type, source_id)` so outbox replays cannot double-post.
- See `docs/specs/ledger.md`.

## Outbox pattern

- State change + outbox row commit in **one transaction**. A relay publishes
  rows from the outbox table; delivery is at-least-once.
- Event envelope: `id`, `tenant_id`, `type` (e.g. `sales.invoice.issued.v1`),
  `aggregate_id`, `payload`, `occurred_at`. Consumers are idempotent
  (dedupe on event `id`).
- Never fire-and-forget a cross-module side effect after commit; if it must
  happen reliably, it is an event.
- See `docs/adr/0004-outbox-events.md`.

## Commands

```bash
pnpm typecheck   # tsc strict, all workspaces
pnpm lint        # eslint (no-explicit-any enforced)
pnpm test        # unit/integration tests, all workspaces
pnpm build       # build every workspace
pnpm verify      # typecheck + lint + test + build  <- the gate
pnpm dev         # API dev server
pnpm --filter @erp/db db:migrate   # apply migrations
pnpm --filter @erp/db db:seed      # seed demo data
```

## How to work

- PR-sized tasks: one module, one slice of behavior, one concern. No drive-by
  refactors mixed into a feature change.
- **Verify gate:** `pnpm verify` must pass before declaring work done.
  Run it; report actual output. Never claim green without running it.
- Mirror existing naming, structure, and error shapes. Read neighboring
  module code before writing new code.
- Tests accompany behavior changes, especially money, posting, tenancy, authz.
- Update the relevant spec/ADR in the same change if you alter a rule here.

## Human review required

Stop and get a human decision before changing:

- Ledger posting/balancing rules, period close/lock semantics, reversals,
  trial-balance definition.
- Money representation, rounding, tax calculation, FX handling.
- RLS policies, tenant resolution, auth (JWT/session), RBAC/ABAC permissions.
- DB migrations that rewrite/drop data, backfills, new unique constraints.
- Adding/removing dependencies; anything touching secrets or crypto.
- Public API breaking changes (field removals, error-shape changes).
