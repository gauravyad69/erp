# Spec: Ledger (double-entry accounting)

Normative. Governs `accounting` module: chart of accounts, journals,
accounting periods, trial balance. See ADR 0003 for rationale.

## Invariants

1. **Balanced.** For every journal, sum(debit reporting amounts) ==
   sum(credit reporting amounts), per tenant. Enforced in the posting
   service transaction and by DB constraints/triggers where feasible.
   A journal that does not balance cannot be posted — no partial states.
2. **Immutable once posted.** Posted journal headers and lines are never
   `UPDATE`d or `DELETE`d. Corrections are reversal journals (below).
3. **Money is integer minor units.** Line amounts are `amount_minor`
   integers plus currency (ISO 4217) via the `Money` value object in
   `packages/core`. No floats. FX lines store transaction amount, rate,
   and reporting amount; reporting amounts are what must balance.
4. **Tenant-scoped.** Every table carries `tenant_id` under RLS
   (`docs/specs/tenancy-auth.md`). Journals never span tenants.
5. **Postable accounts only.** Lines post only to active leaf accounts in
   the tenant's chart of accounts. Header/parent accounts accept no lines.
6. **Idempotent posting.** Unique `(tenant_id, source_module, source_type,
   source_id)` on journals: replaying a source event cannot double-post.

## Model

- **Accounts**: `code`, `name`, `type` ∈
  `asset | liability | equity | revenue | expense`, `parent_id` (nullable),
  `is_postable` (leaf), `is_active`. Codes unique per tenant.
- **Journal**: `status` ∈ `draft | posted`, `period_id`, `journal_date`,
  `memo`, `source_*` (module/type/id, nullable for manual journals),
  `reverses_journal_id` (nullable), `posted_by`, `posted_at`, lines[].
- **Journal line**: `account_id`, exactly one of debit/credit non-zero,
  transaction `amount_minor` (positive) + `currency` (document currency);
  for non-base-currency documents also `fxRate` and reporting
  `amount_minor` + `currency` after conversion (see FX). Optional
  dimensions (e.g. department/cost center).
- **Period**: `accounting_periods` per tenant: `starts_on`, `ends_on`,
  `status` ∈ `open | closed | locked`.

## Posting

Draft journals are editable (permission `accounting.journal.create/update`).
Posting (`accounting.journal.post`) is a single transaction that:

1. Locks the journal row; rejects if already posted.
2. Validates: ≥ 2 lines, balanced in reporting currency, all accounts
   postable + active, `journal_date` inside an **open** period, tenant
   context from verified membership.
3. Sets `status = posted`, `posted_by/at`. From here the journal is immutable.
4. If the journal came from a source event, the write happens in the same
   transaction as consuming that event (outbox idempotency, ADR 0004).

## Tax (sales invoices only, v1)

- Sales invoice lines carry `tax_rate_percent`. Line tax =
  round-half-up(net × rate/100) in minor units.
- The invoice `totalMinor` is **tax-inclusive** (gross); `taxTotalMinor` is
  the sum of the line taxes. Revenue is recognised per line at net.
- Posting: Dr accounts receivable (gross), Cr revenue per line (net), and
  Cr tax payable (account `2100`) when total tax > 0.
- Scope v1: sales invoices only — purchase bills and sales orders are
  untaxed.

## FX

- Non-base-currency documents carry `fxRate`: base currency per 1 foreign
  unit, 8 decimal places.
- Journal lines store transaction amounts in the document currency plus
  reporting amounts converted at `fxRate` (round-half-up). Reporting
  amounts are what must balance.
- Any rounding delta from conversion is resolved **at posting, on the
  largest line** — never in reports (see Trial balance).
- The trial balance aggregates reporting amounts.
- COGS journals always post in the tenant base currency.

## Reversal

- A **reversal journal** mirrors the original with debits/credits swapped,
  `reverses_journal_id` → original, its own memo referencing the original.
- Reversals are posted like any journal: balanced (trivially), into a
  currently **open** period — never into the original's period if closed.
  The reversal's date is its posting date, not backdated into the closed
  period it corrects.
- A posted journal can be reversed at most once (unique constraint on
  `reverses_journal_id` where not null). Reversing a reversal is allowed
  only as a new correction journal, not by editing.

## Periods

- `open`: posting allowed; drafts may target it.
- `closed`: no new postings, reversals, or edits into the period. Reports
  for the period are final. Closing requires `accounting.period.close`.
- `locked`: closed plus tamper-evident — even privileged paths must not
  write into it (DB trigger/constraint), except break-glass operations
  outside the application. Locking requires human-approved procedure.
- Periods are per tenant and must not overlap within a tenant.

## Trial balance

- Aggregates **posted** journal lines' **reporting amounts** per account
  over a period range (or as-of a date): total debits, total credits, net
  balance by account normal balance.
- By construction total debits == total credits; a trial balance that does
  not balance indicates a bug/corruption, never a rounding adjustment.
  Rounding differences are resolved at posting time, never by plugging
  reports.
- Drafts never appear in the trial balance.

## Reference flows

- Sales invoice issued → outbox `sales.invoice.issued.v1` → accounting posts
  Dr accounts-receivable (gross, tax-inclusive `totalMinor`) / Cr revenue
  per line (net) / Cr tax payable (`2100`) when line tax (`tax_rate_percent`,
  round-half-up) totals > 0. Non-base-currency invoices carry `fxRate`
  (8dp): lines store transaction amounts plus reporting amounts converted
  at the rate, with any rounding delta resolved at posting on the largest
  line. Item-linked lines additionally stock out at the item's
  weighted-average cost (maintained on stock-in moves) and post Dr COGS /
  Cr inventory in the same transaction — COGS always in tenant base
  currency; voiding the invoice restocks and reverses both journals.
- Purchase bill received → Dr expense/asset / Cr accounts-payable.
- Customer receipt allocated to invoice(s) → Dr cash/bank / Cr accounts-receivable; invoice settles `posted → partially_paid → paid` by allocated total.
- Supplier payment allocated to bill(s) → Dr accounts-payable / Cr cash/bank; bill settles likewise. Voiding a payment reverses its journal and de-allocates.
- Manual journal → draft → review → post (four-eyes via `posted_by` audit).
