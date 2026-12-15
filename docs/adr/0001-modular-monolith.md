# ADR 0001: Modular monolith

Status: Accepted

## Context

The ERP spans tenancy/auth, accounting, inventory, sales, purchasing, and HR.
It needs a deployable architecture an AI agent (or human) can change one
business area at a time, with enforceable boundaries, without the operational
cost of a distributed system at this stage. Cross-module interactions are
mostly transactional (e.g. issuing a sales invoice must eventually post to
the GL) and must not lose updates.

## Decision

One NestJS application (modular monolith), partitioned into modules:
`kernel`, `accounting`, `inventory`, `sales`, `purchasing`, `hr`, `platform`
(under `apps/api/src/modules/`), backed by a single PostgreSQL database.

- Each module owns its tables and domain logic.
- Modules interact only via (a) the owning module's exported application
  service interface for synchronous reads/commands, or (b) domain events
  through the transactional outbox for reliable side effects.
- No cross-module table joins and no imports of another module's internals,
  repositories, or schema. Cross-module references are stored IDs.
- Shared primitives (`Money`, errors) live in `packages/core`; the Drizzle
  schema/migrations live in `packages/db` (@erp/db).

## Consequences

- One deployable, one transaction boundary: state change + outbox event
  commit atomically without distributed transactions.
- Boundaries are reviewable and grep-able; a module can be extracted into a
  service later along the same seams (its tables, service API, events).
- The single DB makes cross-module joins tempting — they are forbidden by
  rule (AGENTS.md), not by physics; enforcement is via review/lint discipline.
- Module change throughput is high; scaling is whole-app until a module is
  extracted.

## Alternatives

- **Microservices** — rejected for now: network failure modes, distributed
  transactions for invoice→GL posting, and operational overhead outweigh
  benefits at this size. Revisit by extracting modules along existing seams.
- **Single-module NestJS app** (no module boundaries) — rejected: faster to
  start, but no enforceable ownership; agents/humans would entangle areas.
- **Event-only communication (no sync service calls)** — rejected: reads and
  some commands need immediate answers; pure event choreography degrades
  debuggability. Events are for reliable side effects, services for queries.
