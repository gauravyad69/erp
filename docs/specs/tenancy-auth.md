# Spec: Tenancy and authorization

Normative. Governs `kernel` module: tenants, users, memberships, roles,
permissions. See ADR 0002 for RLS rationale. Companion: `docs/specs/ledger.md`,
`docs/specs/api-conventions.md`.

## Tenancy

- **Tenant** = the isolation boundary. Every tenant-owned table has
  `tenant_id` (non-null) and an RLS policy scoping by
  `current_setting('app.tenant_id')`. The app role is not the table owner
  and is not a superuser; only migrations/seed bypass RLS.
- **Tenant resolution:** the tenant of a request is derived server-side from
  the authenticated principal's membership — never trusted from the client.
  A client-sent tenant identifier (header/body/query) is a selection hint:
  the server validates the user is a member of that tenant, then sets
  `app.tenant_id` with `SET LOCAL` inside the transaction. No validated
  membership → no tenant context → no tenant data.
- **Background work:** jobs and outbox events carry `tenant_id` explicitly;
  consumers set `SET LOCAL` before any tenant query. No ambient tenant.
- **Platform operations** spanning tenants run under a separate, reviewed
  path/role — never by silently disabling RLS in request code.

## Identity model

- **User**: global identity (`email` unique, password hash via vetted
  library — never hand-rolled crypto). One user may belong to many tenants.
- **Membership**: `(user_id, tenant_id)` unique; carries the user's role(s)
  within that tenant and optional ABAC attributes (e.g. department).
- **Tenant**: `name`, `slug` (unique), default/reporting currency,
  status (active/suspended). Suspended tenants reject writes.
- **Principal** (per request): authenticated user + resolved tenant (if any)
  + membership + effective permissions. Unauthenticated or tenant-less
  requests can only reach auth endpoints; tenant data requires a tenant.

## Authentication & sessions

- **Access token:** JWT with a 15-minute TTL.
- **Refresh tokens:** login returns a `refreshToken` — an opaque token whose
  SHA-256 hash only is stored server-side in `kernel.refresh_tokens` (global,
  like `users`: no `tenant_id`/RLS), with expiry, revocation, and rotation
  state. The plaintext token is never stored.
- **Rotation:** `POST /auth/refresh` rotates the presented token — the old
  token is revoked and its `replaced_by` link points at the successor — and
  issues a new access + refresh token pair. Memberships are re-read from the
  DB at refresh time, so the new access token's permissions reflect current
  roles, not those at login.
- **Theft detection:** reuse of an already-revoked refresh token revokes
  **all** of the user's refresh tokens and returns `401`.
- **Logout:** `POST /auth/logout` revokes the presented refresh token.
- **Login rate limit:** 5 attempts/minute per IP + email, in-process (v1);
  excess attempts return `429 RATE_LIMITED`.

## RBAC + ABAC

Authorization = **RBAC** (role → permission grants) checked against a
required permission, refined by **ABAC** (attributes of principal, resource,
and environment). Deny by default: no matching grant ⇒ deny.

- **RBAC:** roles are tenant-scoped (e.g. `owner`, `admin`, `accountant`,
  `sales`, `hr`, `viewer`). A permission check passes only if the
  membership's role grants the permission string. Tenant `admin` is the only
  role that manages members/roles; it still cannot exceed hard rules below.
- **ABAC examples:** posting denied into a `closed`/`locked` period
  (resource attribute); journal posting allowed only when the period is open
  *and* the principal holds `accounting.journal.post` in this tenant.
- **Employees (ABAC):** `hr`, `admin`, and `owner` roles read all employee
  records. A user linked to an employee record reads only their own record;
  other employees' records return `404`.
- **Hard rules ABAC/RBAC cannot override:** tenant isolation (RLS), posted-
  journal immutability, balanced posting, suspended-tenant write denial.
- Enforcement points: API guard (authentication + permission) at the
  controller boundary, and domain-service checks for ABAC/period rules.
  Hiding UI elements is not authorization.

## Permissions registry

Permission strings are `<module>.<resource>.<action>`, defined once in the
registry (kernel) — controllers/services must reference registry constants,
never ad-hoc string literals. Registering a permission is required before
use; unregistered strings fail checks/tests.

| Permission                    | Meaning                                          |
| ----------------------------- | ------------------------------------------------ |
| `tenant.member.manage`        | Invite/change/remove members and roles           |
| `accounting.account.manage`   | Maintain chart of accounts                       |
| `accounting.journal.create`   | Create/edit draft journals                       |
| `accounting.journal.post`     | Post (and reverse) journals                      |
| `accounting.period.close`     | Close accounting periods                         |
| `accounting.report.read`      | Trial balance / GL reports                       |
| `sales.invoice.create`        | Create/edit draft sales invoices                 |
| `sales.invoice.issue`         | Issue invoices (fires outbox event)              |
| `sales.invoice.read`          | Read sales invoices                              |
| `purchasing.bill.create`      | Create purchase bills/orders                     |
| `purchasing.bill.post`        | Post purchase bills to ledger (via outbox)       |
| `inventory.stock.move`        | Record stock movements                           |
| `payments.payment.create`     | Record customer receipts / supplier payments     |
| `payments.payment.void`       | Void a payment (reversing journal + de-allocate) |
| `payments.payment.read`       | Read payments and open documents                 |
| `hr.employee.read`            | Read employee records (ABAC-scoped)              |
| `hr.employee.manage`          | Create/edit employee records                     |
| `hr.payroll.prepare`          | Prepare payroll inputs                           |
| `platform.audit.read`         | Read audit trail                                 |
| `platform.notification.read`  | Read platform notifications                      |

Extend by adding rows here **and** to the registry in code, in the same PR.
Role→permission seed data must be generated from the registry, not hand-listed.
Payroll runs (`hr.payroll.prepare`) are prepared inputs only in v1 — they
post nothing to the GL.

## Audit

- Security- and money-relevant actions record: tenant, actor, action,
  target, timestamp (join/post/reverse period close, permission changes).
- Audit rows are append-only; no API mutates them. Never log secrets,
  tokens, password hashes, or full PII payloads.
