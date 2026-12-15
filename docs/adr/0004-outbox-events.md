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
  `aggregate_id`, `payload` (JSONB), `occurred_at`, `processed_at`,
  `attempts`, `last_error`, `next_attempt_at`, `dead_lettered_at`.
- A relay (platform module) polls unprocessed rows and dispatches each to
  the in-process handler registered for its `type` (and any future bus),
  marking `processed_at` after handling. Delivery is **at-least-once**.
- Event types with no registered handler are **skipped** — not marked
  processed — so they are not silently dropped.
- Consumers are **idempotent**: dedupe on the event `id`, and domain-level
  unique constraints (e.g. journal source-event key) as the backstop.
- Failed deliveries retry with **exponential backoff** (`attempts`,
  `last_error`, `next_attempt_at` track retry state). After 5 failed
  attempts the event is **dead-lettered**: `processed_at` and
  `dead_lettered_at` are set and it stops retrying.
- Example consumer: platform notifications creates `kernel.notifications`
  rows for `sales.invoice.issued.v1` and `payments.receipt.recorded.v1`,
  listed via `GET /notifications` (`platform.notification.read`).
- Synchronous reads still go through the owning module's service; the outbox
  is for side effects that must not be lost, not for queries.
- No fire-and-forget side effects after commit.

## Consequences

- No lost cross-module updates and no phantom events from rolled-back
  transactions; atomicity comes free from the single DB transaction.
- Consumers must tolerate duplicates and out-of-order delivery within the
  relay's guarantees; ordering is per-aggregate best effort, not global.
- Polling adds latency vs. direct calls; acceptable for posting/reporting.
- Failed events are retried with exponential backoff and dead-lettered
  after 5 attempts (`last_error` retained for visibility) rather than
  silently dropped; a poison event must not wedge the relay indefinitely.

## Alternatives

- **Direct service calls after commit** — rejected: a crash loses the call.
- **Dual write (DB + message broker)** — rejected: non-atomic, same loss
  window the outbox exists to close.
- **Emit event and update state in separate transactions** — rejected:
  reintroduces both loss and phantom-event windows.
