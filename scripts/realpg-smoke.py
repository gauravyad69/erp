#!/usr/bin/env python3
"""Smoke test against a real-Postgres-backed API (stdlib only, urllib).

Flow: login -> create invoice (posted) -> receipt payment -> invoice paid ->
trial balance balanced, cash (1010) increased by exactly the receipt amount.

Env:
  API_BASE_URL    default http://localhost:3000/api/v1
  ADMIN_EMAIL     default admin@acme.test
  ADMIN_PASSWORD  default Admin123!

Note on the trial-balance cash check: on a freshly seeded database (as in CI)
account 1010 starts at 0.00, so after this smoke its debit is exactly
"100.00". Against a non-fresh local database that already has cash postings,
a literal "100.00" assertion would fail on every re-run, so we capture the
1010 debit before creating the invoice and assert it increased by exactly
100.00 (identical expectation on a fresh DB).
"""

import json
import os
import sys
import urllib.error
import urllib.request
import uuid
from decimal import Decimal, InvalidOperation

BASE = os.environ.get("API_BASE_URL", "http://localhost:3000/api/v1").rstrip("/")
EMAIL = os.environ.get("ADMIN_EMAIL", "admin@acme.test")
PASSWORD = os.environ.get("ADMIN_PASSWORD", "Admin123!")
AMOUNT = Decimal("100.00")


def fail(step, detail, status=None, body=None):
    msg = f"FAIL {step}: {detail}"
    if status is not None:
        msg += f" (HTTP {status})"
    print(msg, file=sys.stderr)
    if body is not None:
        print(body if isinstance(body, str) else json.dumps(body), file=sys.stderr)
    sys.exit(1)


def check(step, condition, detail, status=None, body=None):
    if not condition:
        fail(step, detail, status, body)
    print(f"PASS {step}: {detail}")


def request(method, path, body=None, headers=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(
        BASE + path,
        data=data,
        method=method,
        headers={"Content-Type": "application/json", **(headers or {})},
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            raw = resp.read().decode()
            return resp.status, (json.loads(raw) if raw else {}), raw
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        try:
            parsed = json.loads(raw) if raw else {}
        except json.JSONDecodeError:
            parsed = raw
        return e.code, parsed, raw
    except urllib.error.URLError as e:
        fail(f"{method} {path}", f"connection error: {e.reason} (API_BASE_URL={BASE})")
        raise  # unreachable; fail() exits


def money(value):
    try:
        return Decimal(str(value))
    except (InvalidOperation, ValueError):
        return None


def fmt(value):
    return format(value.quantize(Decimal("0.01")), "f")


def cash_debit(trial_balance):
    for row in trial_balance.get("rows", []):
        if row.get("accountCode") == "1010":
            return money(row.get("debit"))
    return Decimal("0.00")


def main():
    # 1. Login
    status, body, raw = request(
        "POST", "/auth/login", {"email": EMAIL, "password": PASSWORD}
    )
    check(
        "login",
        status in (200, 201),
        f"POST /auth/login -> HTTP {status}",
        status,
        raw,
    )
    token = body.get("accessToken") or body.get("token") if isinstance(body, dict) else None
    tenant_id = body.get("tenantId") if isinstance(body, dict) else None
    check(
        "login",
        bool(token) and bool(tenant_id),
        f"access token and tenantId present (tenantId={tenant_id})",
        status,
        raw,
    )
    headers = {
        "Authorization": f"Bearer {token}",
        "X-Tenant-Id": tenant_id,
    }

    # Baseline trial balance (for the cash-delta check; see module docstring).
    status, baseline_tb, raw = request(
        "GET", "/accounting/trial-balance", headers=headers
    )
    check(
        "trial-balance (baseline)",
        status == 200,
        f"GET /accounting/trial-balance -> HTTP {status}",
        status,
        raw,
    )
    baseline_cash = cash_debit(baseline_tb) if isinstance(baseline_tb, dict) else None
    check(
        "trial-balance (baseline)",
        baseline_cash is not None,
        f"account 1010 debit baseline = {fmt(baseline_cash)}",
        status,
        raw,
    )

    # 2. Create invoice
    status, invoice, raw = request(
        "POST",
        "/sales/invoices",
        {
            "customerName": "Walk-in Customer",
            "currency": "USD",
            "lines": [
                {
                    "description": "Widgets",
                    "quantity": "1",
                    "unitPrice": "100.00",
                    "accountCode": "4000",
                }
            ],
        },
        {**headers, "Idempotency-Key": str(uuid.uuid4())},
    )
    check(
        "create invoice",
        status == 201,
        f"POST /sales/invoices -> HTTP {status}",
        status,
        raw,
    )
    check(
        "create invoice",
        isinstance(invoice, dict) and invoice.get("status") == "posted",
        f"invoice status = {invoice.get('status') if isinstance(invoice, dict) else None!r}, id = {invoice.get('id') if isinstance(invoice, dict) else None}",
        status,
        raw,
    )
    invoice_id = invoice["id"]

    # 3. Receipt payment allocating the invoice in full
    status, payment, raw = request(
        "POST",
        "/payments",
        {
            "direction": "receipt",
            "amount": "100.00",
            "currency": "USD",
            "accountCode": "1010",
            "allocations": [{"invoiceId": invoice_id}],
        },
        {**headers, "Idempotency-Key": str(uuid.uuid4())},
    )
    check(
        "create payment",
        status == 201,
        f"POST /payments -> HTTP {status}, id = {payment.get('id') if isinstance(payment, dict) else None}, status = {payment.get('status') if isinstance(payment, dict) else None!r}",
        status,
        raw,
    )

    # 4. Invoice should now be paid
    status, fetched, raw = request(
        "GET", f"/sales/invoices/{invoice_id}", headers=headers
    )
    check(
        "invoice paid",
        status == 200 and isinstance(fetched, dict) and fetched.get("status") == "paid",
        f"GET /sales/invoices/{invoice_id} -> HTTP {status}, status = {fetched.get('status') if isinstance(fetched, dict) else None!r}",
        status,
        raw,
    )

    # 5. Trial balance balances and cash (1010) reflects the receipt.
    status, tb, raw = request("GET", "/accounting/trial-balance", headers=headers)
    check(
        "trial-balance",
        status == 200,
        f"GET /accounting/trial-balance -> HTTP {status}",
        status,
        raw,
    )
    check(
        "trial-balance",
        isinstance(tb, dict)
        and money(tb.get("totalDebit")) is not None
        and money(tb.get("totalDebit")) == money(tb.get("totalCredit")),
        f"totalDebit == totalCredit == {tb.get('totalDebit') if isinstance(tb, dict) else None!r}",
        status,
        raw,
    )
    final_cash = cash_debit(tb) if isinstance(tb, dict) else None
    expected_cash = baseline_cash + AMOUNT
    check(
        "trial-balance",
        final_cash is not None and final_cash == expected_cash,
        f"account 1010 debit = {fmt(final_cash) if final_cash is not None else None!r} "
        f"(baseline {fmt(baseline_cash)} + 100.00; exactly \"100.00\" on a fresh DB)",
        status,
        raw,
    )

    print("SMOKE OK: all steps passed")


if __name__ == "__main__":
    main()
