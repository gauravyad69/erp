# ADR 0002: PostgreSQL RLS tenancy

Status: Accepted

## Context

One PostgreSQL database serves many tenants. Tenant isolation is a security
requirement, not a convenience: a bug that forgets a `WHERE tenant_id = ?`
filter must not leak another tenant's journals, invoices, or PII. At the same
time, the app server must be able to run migrations and platform operations
that legitimately span tenants.

## Decision

Database-enforced tenancy with PostgreSQL Row-Level Security:

- Every tenant-owned table has a non-null `tenant_id` and RLS enabled
  (`FORCE ROW LEVEL SECURITY` where ownership permits), with policies of the
  form `USING (tenant_id = current_setting('app.tenant_id')::uuid)` (and
  matching `WITH CHECK`).
- The application connects as a non-owner, non-superuser role subject to RLS.
  Only the migration/seed role bypasses policies, and only for migrations.
- Per request/job, the server resolves the tenant from the authenticated
  principal's **verified membership**, then sets `app.tenant_id`
  transaction-locally (`SET LOCAL`) inside the unit of work. Client-supplied
  tenant identifiers are hints, validated against membership before use.
- Background jobs and outbox events carry `tenant_id` explicitly; consumers
  set the same local context before touching tenant data.
- Spec: `docs/specs/tenancy-auth.md`.

## Consequences

- Isolation holds even if application code forgets a filter — the DB is the
  last line of defense; defense in depth alongside service-level checks.
- Every query path (API, jobs, consumers, scripts) must establish tenant
  context first; ambient/global tenant state is forbidden.
- RLS policies are security-critical code: changes need human review.
- Cross-tenant reporting/platform queries need a deliberate, reviewed path
  (separate role or explicit policy), never an accidental bypass.

## Alternatives

- **App-level filtering only** (`WHERE tenant_id = ?` everywhere) — rejected:
  one missed filter leaks data; no safety net.
- **Schema-per-tenant** — rejected: migration and connection-pooling cost
  grows per tenant; querying across schema versions complicates reporting.
- **Database-per-tenant** — rejected: operational overhead and cross-tenant
  platform operations become a fleet-management problem.
