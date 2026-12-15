-- Row-level security: enable + force on every tenant-owned table.
-- Policy: a row is visible only when its tenant_id matches the
-- transaction-local app.tenant_id set by the application (SET LOCAL).
-- Run as the migration owner after Drizzle migrations. The application
-- connects as a non-owner role in production (see docs/specs/tenancy-auth.md).

-- Non-superuser role for the API application (RLS is bypassed by superusers).
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'erp_app') THEN
    CREATE ROLE erp_app LOGIN PASSWORD 'erp' NOSUPERUSER;
  END IF;
END $$;
GRANT USAGE ON SCHEMA kernel, accounting, inventory, sales, purchasing, payments, hr, banking, assets, mfg TO erp_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA kernel, accounting, inventory, sales, purchasing, payments, hr, banking, assets, mfg TO erp_app;

DO $$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT * FROM (VALUES
      ('kernel','memberships'),('kernel','audit_logs'),('kernel','outbox_events'),
      ('kernel','idempotency_keys'),('kernel','number_sequences'),
      ('accounting','fiscal_periods'),('accounting','accounts'),
      ('accounting','journal_entries'),('accounting','journal_lines'),
      ('inventory','items'),('inventory','warehouses'),('inventory','stock_moves'),
      ('sales','customers'),('sales','sales_orders'),('sales','sales_order_lines'),
      ('sales','invoices'),('sales','invoice_lines'),
      ('purchasing','suppliers'),('purchasing','purchase_bills'),('purchasing','purchase_bill_lines'),
      ('payments','payments'),('payments','payment_allocations'),
      ('kernel','notifications'),('hr','employees'),('hr','payroll_runs'),('hr','payroll_lines'),
      ('inventory','delivery_orders'),('inventory','delivery_lines'),
      ('purchasing','purchase_orders'),('purchasing','purchase_order_lines'),
      ('banking','bank_accounts'),('banking','statement_lines'),
      ('accounting','tax_codes'),('assets','assets'),
      ('mfg','boms'),('mfg','bom_lines'),('mfg','work_orders'),('mfg','work_order_lines')
    ) AS v(sch, tbl)
  LOOP
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', t.sch, t.tbl);
    EXECUTE format('ALTER TABLE %I.%I FORCE ROW LEVEL SECURITY', t.sch, t.tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I.%I', t.sch, t.tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I.%I USING (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)',
      t.sch, t.tbl
    );
  END LOOP;
END $$;

-- A user may read their own memberships (needed to resolve tenant context at login).
DROP POLICY IF EXISTS membership_self_select ON kernel.memberships;
CREATE POLICY membership_self_select ON kernel.memberships
  FOR SELECT
  USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid);

-- The outbox relay runs cross-tenant; it opts in with app.relay = '1' inside its transaction.
DROP POLICY IF EXISTS outbox_relay_select ON kernel.outbox_events;
CREATE POLICY outbox_relay_select ON kernel.outbox_events
  FOR SELECT
  USING (current_setting('app.relay', true) = '1');
DROP POLICY IF EXISTS outbox_relay_update ON kernel.outbox_events;
CREATE POLICY outbox_relay_update ON kernel.outbox_events
  FOR UPDATE
  USING (current_setting('app.relay', true) = '1')
  WITH CHECK (current_setting('app.relay', true) = '1');
