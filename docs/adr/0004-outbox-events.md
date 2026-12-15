# ADR 0004: Transactional outbox events

Status: Accepted

## Context

Cross-module side effects must be reliable: issuing a sales invoice must
eventually post the GL journal; a crash between "commit invoice" and "notify
accounting" must not silently lose the posting. Direct in-process calls after
commit can be lost; calls before commit can describe rolled-back changes.
Two-phase commit across modules is not available in a monolith on one DB.

## Decision

Transactional outbox on PostgreSQL:

- In the same DB transaction as the state change, insert an outbox row:
  `id`, `tenant_id`, `type` (versioned, e.g. `sales.invoice.issued.v1`),
  `aggregate_id`, `payload` (JSONB), `occurred_at`, `published_at`.
- A relay (platform module) polls unpublished rows and publishes them to
  in-process consumers (and any future bus), marking `published_at` after
  handling. Delivery is **at-least-once**.
- Consumers are **idempotent**: dedupe on the event `id`, and domain-level
  unique constraints (e.g. journal source-event key) as the backstop.
- Synchronous reads still go through the owning module's service; the outbox
  is for side effects that must not be lost, not for queries.
- No fire-and-forget side effects after commit.

## Consequences

- No lost cross-module updates and no phantom events from rolled-back
  transactions; atomicity comes free from the single DB transaction.
- Consumers must tolerate duplicates and out-of-order delivery within the
  relay's guarantees; ordering is per-aggregate best effort, not global.
- Polling adds latency vs. direct calls; acceptable for posting/reporting.
- Failed events need visibility (retry + dead-letter/alerting) rather than
  silent drops; a poison event must not wedge the relay indefinitely.

## Alternatives

- **Direct service calls after commit** — rejected: a crash loses the call.
- **Dual write (DB + message broker)** — rejected: non-atomic, same loss
  window the outbox exists to close.
- **Emit event and update state in separate transactions** — rejected:
  reintroduces both loss and phantom-event windows.
