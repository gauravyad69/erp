# ADR 0003: Ledger immutability

Status: Accepted

## Context

Accounting data is audited. If posted journals can be edited or deleted,
the trial balance stops being evidence of anything: history can be rewritten
silently, balances change retroactively, and period close means nothing.
Mistakes happen, but they must be corrected visibly.

## Decision

Posted journals are immutable:

- A journal is `draft` (editable) until `posted`; after posting, its header
  and lines cannot be `UPDATE`d or `DELETE`d — by service rule and by DB
  constraints/revoked privileges where feasible.
- Corrections are **reversal journals**: a new posted journal with debits and
  credits swapped, `reverses_journal_id` pointing at the original, posted in
  a currently open period. The original and its reversal both remain, netting
  to zero.
- Posting requires: balanced debits == credits (reporting currency), an open
  accounting period, postable (leaf) accounts, and a unique source-event key
  so replays cannot double-post.
- Reports (trial balance, GL) read posted journals only and are reproducible
  for any historical period range.
- Spec: `docs/specs/ledger.md`.

## Consequences

- Every correction is auditable: who posted what, when, and what reversed it.
- Drafts absorb the editing workflow; posting is the commitment point and
  needs the `accounting.journal.post` permission.
- "Fix the number" requests become reversal + repost flows, which is more
  clicks but correct accounting.
- Retention/storage grows monotonically; acceptable for ledger data.

## Alternatives

- **Mutable journals with audit log** — rejected: an audit log of edits is
  weaker than no edits; retroactive changes invalidate closed periods and
  reported balances.
- **Soft-delete + edit** — rejected: same retroactive-history problem.
- **Event-sourced ledger rebuild** — rejected as over-engineering here:
  immutability + reversals gives the audit properties without deriving all
  state from an event stream.
