# Spec: API conventions

Normative for the NestJS API (`apps/api`). REST over JSON, OpenAPI-first
contract, tenant context from auth — never from the client.

## REST basics

- Resource nouns, plural, kebab-case: `/sales-invoices`, `/journal-entries`,
  `/accounts`. Actions that are not resources use a verb suffix segment:
  `POST /journal-entries/:id/post`, `POST /journal-entries/:id/reverse`.
- Methods: `GET` read, `POST` create/action, `PATCH` partial update of
  **drafts only** (posted journals immutable — no `PUT`/`PATCH`/`DELETE`
  on posted resources), `DELETE` only where deletion is legal (drafts).
- JSON only. Dates: ISO 8601 UTC. Money: integer minor units + currency,
  e.g. `{ "amountMinor": 1299, "currency": "USD" }` — never floats.
- Tenant is **not** a path/query/body field trusted by the server
  (`docs/specs/tenancy-auth.md`). `X-Tenant-Id` may hint selection; the
  server validates membership before honoring it.

## OpenAPI

- Every endpoint has DTOs annotated for OpenAPI generation; the published
  spec (served by the API, e.g. `/api/docs`) is the contract. If it is not
  in OpenAPI, it does not ship.
- Request/response DTOs are explicit types — no `any`, no passthrough of
  unvalidated bodies. Unknown fields are rejected on writes.
- Breaking changes (field removal/rename, error-shape change, status-code
  change) require human review (AGENTS.md).

## Idempotency

- Clients send `Idempotency-Key: <uuid>` on `POST` requests that create or
  mutate (invoices issued, journals posted, bills posted). Required for
  posting endpoints.
- The server stores, per `(tenant_id, idempotency_key)`: request hash,
  response status, and response body. A replay with the same key + same
  payload returns the stored response without re-executing; same key with
  a *different* payload → `409`.
- Retention: at least 24h (longer for posting endpoints). Idempotency is
  in addition to domain-level dedupe (outbox source-event unique keys).

## Errors

One error shape for all failures:

```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "Human-readable summary",
    "details": [{ "field": "amountMinor", "issue": "must be an integer" }],
    "requestId": "req_01J…"
  }
}
```

- `code`: stable, machine-readable (`VALIDATION_FAILED`, `UNAUTHORIZED`,
  `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `PERIOD_CLOSED`, `UNBALANCED_JOURNAL`,
  `RATE_LIMITED`).
- Status mapping: `400` malformed/invalid input, `401` unauthenticated,
  `403` authenticated but not authorized (incl. non-member tenant),
  `404` not found **or not visible in this tenant** (never reveal other
  tenants' existence), `409` conflict/idempotency-mismatch/stale state,
  `422` semantically invalid (unbalanced journal, closed period),
  `429` rate limited (login: 5 attempts/minute per IP + email),
  `500` unexpected (message generic; details server-side only).
- No stack traces, SQL, or secrets in responses. `requestId` correlates
  logs.

## Pagination, filtering, sorting

- List endpoints: cursor pagination — `?limit=50&cursor=<opaque>` —
  default limit 50, max 200. Response:

```json
{ "data": [/* … */], "pagination": { "nextCursor": "…", "hasMore": true } }
```

- Invalid/oversized limits are clamped or rejected consistently (reject
  `> 200`; document in OpenAPI), never silently unbounded.
- Filters/sorts are an explicit allow-list per endpoint, declared in
  OpenAPI. Sort params map to whitelisted columns server-side — never
  string-interpolated into SQL.
- Lists are always tenant-scoped by RLS + the resolved tenant context.

## Auth header expectations

- `Authorization: Bearer <token>` on all but auth/health endpoints.
  Access tokens last 15 minutes; `POST /auth/refresh` rotates the refresh
  token (reuse of a revoked token → `401` and all the user's refresh tokens
  revoked), and `POST /auth/logout` revokes it — see
  `docs/specs/tenancy-auth.md`.
- `403` vs `401`: expired/missing token → `401`; valid token lacking the
  permission or membership → `403`.
- See `docs/specs/tenancy-auth.md` for the permission model behind the
  `403`s.

## Platform notifications

- Outbox consumers create notifications (`kernel.notifications`) for
  `sales.invoice.issued.v1` and `payments.receipt.recorded.v1`.
  `GET /notifications` (permission `platform.notification.read`) lists the
  tenant's notifications with the standard cursor pagination above.
