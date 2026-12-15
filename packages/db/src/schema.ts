import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/* ------------------------------------------------------------------ */
/* kernel schema                                                       */
/* ------------------------------------------------------------------ */
export const kernel = pgSchema("kernel");
export const accounting = pgSchema("accounting");
export const inventory = pgSchema("inventory");
export const sales = pgSchema("sales");
export const purchasing = pgSchema("purchasing");

export const tenantRoleEnum = kernel.enum("tenant_role", [
  "owner",
  "admin",
  "accountant",
  "sales",
  "hr",
  "viewer",
]);

export const tenants = kernel.table("tenants", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  baseCurrency: text("base_currency").notNull().default("USD"),
  timezone: text("timezone").notNull().default("UTC"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const users = kernel.table("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const memberships = kernel.table(
  "memberships",
  {
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    userId: uuid("user_id").notNull().references(() => users.id),
    role: tenantRoleEnum("role").notNull().default("viewer"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.userId] })],
);

export const auditLogs = kernel.table(
  "audit_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    actorUserId: uuid("actor_user_id").references(() => users.id),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    before: jsonb("before"),
    after: jsonb("after"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("audit_logs_tenant_idx").on(t.tenantId, t.createdAt)],
);

export const outboxEvents = kernel.table(
  "outbox_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    type: text("type").notNull(),
    aggregateType: text("aggregate_type").notNull(),
    aggregateId: text("aggregate_id").notNull(),
    payload: jsonb("payload").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    deadLetteredAt: timestamp("dead_lettered_at", { withTimezone: true }),
  },
  (t) => [index("outbox_unprocessed_idx").on(t.processedAt, t.occurredAt)],
);

export const refreshTokens = kernel.table(
  "refresh_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    replacedById: uuid("replaced_by_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  },
  (t) => [index("refresh_tokens_user_idx").on(t.userId)],
);
// NOTE: no tenant_id/RLS (global identity like `users`); only the SHA-256
// hash of the opaque token is stored. See docs/specs/tenancy-auth.md.

export const notifications = kernel.table(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    type: text("type").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    aggregateType: text("aggregate_type"),
    aggregateId: text("aggregate_id"),
    payload: jsonb("payload"),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("notifications_tenant_created_idx").on(t.tenantId, t.createdAt)],
);

export const idempotencyKeys = kernel.table(
  "idempotency_keys",
  {
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    key: text("key").notNull(),
    requestHash: text("request_hash").notNull(),
    responseStatus: integer("response_status").notNull(),
    responseBody: jsonb("response_body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.key] })],
);

export const numberSequences = kernel.table(
  "number_sequences",
  {
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    series: text("series").notNull(),
    nextValue: integer("next_value").notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.series] })],
);

/* ------------------------------------------------------------------ */
/* accounting schema                                                   */
/* ------------------------------------------------------------------ */
export const accountTypeEnum = accounting.enum("account_type", [
  "asset",
  "liability",
  "equity",
  "income",
  "expense",
]);

export const journalStatusEnum = accounting.enum("journal_status", [
  "draft",
  "posted",
  "reversed",
  "void",
]);

export const fiscalPeriods = accounting.table(
  "fiscal_periods",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    code: text("code").notNull(),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    isClosed: boolean("is_closed").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("fiscal_periods_tenant_code_unique").on(t.tenantId, t.code),
    check("fiscal_periods_range_check", sql`${t.endDate} >= ${t.startDate}`),
  ],
);

export const accounts = accounting.table(
  "accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    code: text("code").notNull(),
    name: text("name").notNull(),
    type: accountTypeEnum("type").notNull(),
    parentId: uuid("parent_id").references((): AnyPgColumn => accounts.id),
    isActive: boolean("is_active").notNull().default(true),
    isPostable: boolean("is_postable").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("accounts_tenant_code_unique").on(t.tenantId, t.code)],
);
export const journalEntries = accounting.table(
  "journal_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    number: text("number"),
    postingDate: date("posting_date").notNull(),
    memo: text("memo").notNull().default(""),
    sourceModule: text("source_module"),
    sourceType: text("source_type"),
    sourceId: uuid("source_id"),
    status: journalStatusEnum("status").notNull().default("draft"),
    reversesJournalId: uuid("reverses_journal_id"),
    reversedByJournalId: uuid("reversed_by_journal_id"),
    createdBy: uuid("created_by").references(() => users.id),
    postedBy: uuid("posted_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    postedAt: timestamp("posted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("journal_entries_tenant_number_unique")
      .on(t.tenantId, t.number)
      .where(sql`${t.number} is not null`),
    uniqueIndex("journal_entries_source_unique")
      .on(t.tenantId, t.sourceModule, t.sourceType, t.sourceId)
      .where(sql`${t.sourceId} is not null`),
    index("journal_entries_tenant_status_idx").on(t.tenantId, t.status, t.postingDate),
    uniqueIndex("journal_entries_reverses_unique")
      .on(t.reversesJournalId)
      .where(sql`${t.reversesJournalId} is not null`),
  ],
);

export const journalLines = accounting.table(
  "journal_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    journalId: uuid("journal_id").notNull().references(() => journalEntries.id),
    accountId: uuid("account_id").notNull().references(() => accounts.id),
    debitMinor: bigint("debit_minor", { mode: "bigint" }).notNull(),
    creditMinor: bigint("credit_minor", { mode: "bigint" }).notNull(),
    currency: text("currency").notNull(),
    // FX: debit/creditMinor are transaction-currency amounts; the reporting
    // pair is the base-currency conversion (trial balance aggregates these).
    // fxRate null => same-currency journal, reporting == transaction amounts.
    fxRate: numeric("fx_rate", { precision: 19, scale: 8 }),
    debitReportingMinor: bigint("debit_reporting_minor", { mode: "bigint" }).notNull().default(sql`0`),
    creditReportingMinor: bigint("credit_reporting_minor", { mode: "bigint" }).notNull().default(sql`0`),
    description: text("description").notNull().default(""),
    // discount/tax extension points: fx_rate + reporting amount added when FX lands (ADR-0003)
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("journal_lines_journal_idx").on(t.journalId),
    index("journal_lines_tenant_account_idx").on(t.tenantId, t.accountId),
    check(
      "journal_lines_nonnegative_check",
      sql`${t.debitMinor} >= 0 and ${t.creditMinor} >= 0`,
    ),
    check(
      "journal_lines_not_both_check",
      sql`not (${t.debitMinor} > 0 and ${t.creditMinor} > 0)`,
    ),
    check(
      "journal_lines_exactly_one_check",
      sql`(${t.debitMinor} > 0) <> (${t.creditMinor} > 0)`,
    ),
  ],
);

/* ------------------------------------------------------------------ */
/* inventory schema                                                    */
/* ------------------------------------------------------------------ */
export const items = inventory.table(
  "items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    sku: text("sku").notNull(),
    name: text("name").notNull(),
    uom: text("uom").notNull().default("EA"),
    // Weighted-average cost in integer minor units, maintained on stock-in
    // moves (see InventoryService.applyStockMoveInTx). DEFAULT 0 keeps
    // drizzle-kit snapshots free of BigInt literals.
    avgCostMinor: bigint("avg_cost_minor", { mode: "bigint" }).notNull().default(sql`0`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("items_tenant_sku_unique").on(t.tenantId, t.sku)],
);

export const warehouses = inventory.table(
  "warehouses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    code: text("code").notNull(),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("warehouses_tenant_code_unique").on(t.tenantId, t.code)],
);

export const stockMoves = inventory.table(
  "stock_moves",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    itemId: uuid("item_id").notNull().references(() => items.id),
    warehouseId: uuid("warehouse_id").notNull().references(() => warehouses.id),
    quantity: numeric("quantity", { precision: 19, scale: 4 }).notNull(),
    unitCostMinor: bigint("unit_cost_minor", { mode: "bigint" }).notNull(),
    currency: text("currency").notNull().default("USD"),
    referenceType: text("reference_type"),
    referenceId: uuid("reference_id"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("stock_moves_tenant_item_wh_idx").on(t.tenantId, t.itemId, t.warehouseId),
    check("stock_moves_quantity_nonzero_check", sql`${t.quantity} <> 0`),
  ],
);

/* ------------------------------------------------------------------ */
/* sales schema                                                        */
/* ------------------------------------------------------------------ */
export const invoiceStatusEnum = sales.enum("invoice_status", [
  "draft",
  "posted",
  "partially_paid",
  "paid",
  "void",
]);
export const salesOrderStatusEnum = sales.enum("sales_order_status", [
  "draft",
  "confirmed",
  "invoiced",
  "cancelled",
]);

export const customers = sales.table(
  "customers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    code: text("code").notNull(),
    name: text("name").notNull(),
    email: text("email"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("customers_tenant_code_unique").on(t.tenantId, t.code)],
);

export const salesOrders = sales.table(
  "sales_orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    number: text("number").notNull(),
    customerId: uuid("customer_id").notNull().references(() => customers.id),
    status: salesOrderStatusEnum("status").notNull().default("draft"),
    currency: text("currency").notNull().default("USD"),
    totalMinor: bigint("total_minor", { mode: "bigint" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("sales_orders_tenant_number_unique").on(t.tenantId, t.number),
    index("sales_orders_tenant_customer_idx").on(t.tenantId, t.customerId),
  ],
);

export const salesOrderLines = sales.table(
  "sales_order_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    orderId: uuid("order_id").notNull().references(() => salesOrders.id),
    accountId: uuid("account_id").notNull().references(() => accounts.id),
    description: text("description").notNull().default(""),
    quantity: numeric("quantity", { precision: 19, scale: 4 }).notNull(),
    unitPriceMinor: bigint("unit_price_minor", { mode: "bigint" }).notNull(),
    lineTotalMinor: bigint("line_total_minor", { mode: "bigint" }).notNull(),
  },
  (t) => [index("sales_order_lines_order_idx").on(t.orderId)],
);

export const invoices = sales.table(
  "invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    number: text("number"),
    customerId: uuid("customer_id").notNull().references(() => customers.id),
    customerName: text("customer_name").notNull(),
    status: invoiceStatusEnum("status").notNull().default("draft"),
    currency: text("currency").notNull().default("USD"),
    totalMinor: bigint("total_minor", { mode: "bigint" }).notNull(),
    taxTotalMinor: bigint("tax_total_minor", { mode: "bigint" }).notNull().default(sql`0`),
    fxRate: numeric("fx_rate", { precision: 19, scale: 8 }),
    journalEntryId: uuid("journal_entry_id").references(() => journalEntries.id),
    cogsJournalEntryId: uuid("cogs_journal_entry_id").references(() => journalEntries.id),
    dueDate: date("due_date"),
    postingDate: date("posting_date"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    postedAt: timestamp("posted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("invoices_tenant_number_unique")
      .on(t.tenantId, t.number)
      .where(sql`${t.number} is not null`),
    index("invoices_tenant_customer_status_idx").on(t.tenantId, t.customerId, t.status),
  ],
);

export const invoiceLines = sales.table(
  "invoice_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    invoiceId: uuid("invoice_id").notNull().references(() => invoices.id),
    accountId: uuid("account_id").notNull().references(() => accounts.id),
    itemId: uuid("item_id").references(() => items.id),
    warehouseId: uuid("warehouse_id").references(() => warehouses.id),
    taxRatePercent: numeric("tax_rate_percent", { precision: 9, scale: 4 }).notNull().default("0"),
    description: text("description").notNull().default(""),
    quantity: numeric("quantity", { precision: 19, scale: 4 }).notNull(),
    unitPriceMinor: bigint("unit_price_minor", { mode: "bigint" }).notNull(),
    lineTotalMinor: bigint("line_total_minor", { mode: "bigint" }).notNull(),
  },
  (t) => [index("invoice_lines_invoice_idx").on(t.invoiceId)],
);

/* ------------------------------------------------------------------ */
/* purchasing schema                                                   */
/* ------------------------------------------------------------------ */
export const billStatusEnum = purchasing.enum("bill_status", [
  "draft",
  "posted",
  "partially_paid",
  "paid",
  "void",
]);

export const suppliers = purchasing.table(
  "suppliers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    code: text("code").notNull(),
    name: text("name").notNull(),
    email: text("email"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("suppliers_tenant_code_unique").on(t.tenantId, t.code)],
);

export const purchaseBills = purchasing.table(
  "purchase_bills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    number: text("number"),
    supplierId: uuid("supplier_id").notNull().references(() => suppliers.id),
    supplierName: text("supplier_name").notNull(),
    status: billStatusEnum("status").notNull().default("draft"),
    currency: text("currency").notNull().default("USD"),
    totalMinor: bigint("total_minor", { mode: "bigint" }).notNull(),
    journalEntryId: uuid("journal_entry_id").references(() => journalEntries.id),
    dueDate: date("due_date"),
    postingDate: date("posting_date"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    postedAt: timestamp("posted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("purchase_bills_tenant_number_unique")
      .on(t.tenantId, t.number)
      .where(sql`${t.number} is not null`),
  ],
);

export const purchaseBillLines = purchasing.table(
  "purchase_bill_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    billId: uuid("bill_id").notNull().references(() => purchaseBills.id),
    accountId: uuid("account_id").notNull().references(() => accounts.id),
    description: text("description").notNull().default(""),
    quantity: numeric("quantity", { precision: 19, scale: 4 }).notNull(),
    unitPriceMinor: bigint("unit_price_minor", { mode: "bigint" }).notNull(),
    lineTotalMinor: bigint("line_total_minor", { mode: "bigint" }).notNull(),
  },
  (t) => [index("purchase_bill_lines_bill_idx").on(t.billId)],
);

/* ------------------------------------------------------------------ */
/* payments schema                                                     */
/* ------------------------------------------------------------------ */
export const paymentsSchema = pgSchema("payments");

export const paymentDirectionEnum = paymentsSchema.enum("payment_direction", [
  "receipt",
  "payment",
]);
export const paymentStatusEnum = paymentsSchema.enum("payment_status", [
  "posted",
  "void",
]);

export const payments = paymentsSchema.table(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    direction: paymentDirectionEnum("direction").notNull(),
    counterpartyType: text("counterparty_type").notNull(),
    counterpartyId: uuid("counterparty_id"),
    counterpartyName: text("counterparty_name").notNull(),
    accountId: uuid("account_id").notNull().references(() => accounts.id),
    currency: text("currency").notNull().default("USD"),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    fxRate: numeric("fx_rate", { precision: 19, scale: 8 }),
    paymentDate: date("payment_date").notNull(),
    method: text("method").notNull().default("bank_transfer"),
    reference: text("reference"),
    memo: text("memo").notNull().default(""),
    status: paymentStatusEnum("status").notNull().default("posted"),
    journalEntryId: uuid("journal_entry_id").references(() => journalEntries.id),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    postedAt: timestamp("posted_at", { withTimezone: true }),
  },
  (t) => [
    index("payments_tenant_direction_idx").on(t.tenantId, t.direction, t.paymentDate),
    check("payments_amount_positive_check", sql`${t.amountMinor} > 0`),
  ],
);

export const paymentAllocations = paymentsSchema.table(
  "payment_allocations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    paymentId: uuid("payment_id").notNull().references(() => payments.id),
    invoiceId: uuid("invoice_id"),
    billId: uuid("bill_id"),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("payment_allocations_payment_idx").on(t.paymentId),
    index("payment_allocations_invoice_idx").on(t.invoiceId),
    index("payment_allocations_bill_idx").on(t.billId),
    check("payment_allocations_amount_positive_check", sql`${t.amountMinor} > 0`),
    check(
      "payment_allocations_exactly_one_doc_check",
      sql`(${t.invoiceId} is not null) <> (${t.billId} is not null)`,
    ),
  ],
);

/* ------------------------------------------------------------------ */
/* hr schema                                                           */
/* ------------------------------------------------------------------ */
export const hr = pgSchema("hr");

export const employees = hr.table(
  "employees",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    code: text("code").notNull(),
    name: text("name").notNull(),
    email: text("email"),
    department: text("department").notNull().default(""),
    jobTitle: text("job_title").notNull().default(""),
    hireDate: date("hire_date"),
    status: text("status").notNull().default("active"),
    userId: uuid("user_id").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("employees_tenant_code_unique").on(t.tenantId, t.code),
    check("employees_status_check", sql`${t.status} in ('active', 'terminated')`),
  ],
);

export const payrollRuns = hr.table(
  "payroll_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    periodCode: text("period_code").notNull(),
    status: text("status").notNull().default("draft"),
    memo: text("memo").notNull().default(""),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("payroll_runs_tenant_period_unique").on(t.tenantId, t.periodCode),
    check("payroll_runs_status_check", sql`${t.status} in ('draft', 'void')`),
  ],
);

export const payrollLines = hr.table(
  "payroll_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    runId: uuid("run_id").notNull().references(() => payrollRuns.id),
    employeeId: uuid("employee_id").notNull().references(() => employees.id),
    grossMinor: bigint("gross_minor", { mode: "bigint" }).notNull(),
    deductionsMinor: bigint("deductions_minor", { mode: "bigint" }).notNull().default(sql`0`),
    netMinor: bigint("net_minor", { mode: "bigint" }).notNull(),
  },
  (t) => [
    unique("payroll_lines_run_employee_unique").on(t.runId, t.employeeId),
    check("payroll_lines_amounts_check", sql`${t.grossMinor} >= 0 and ${t.deductionsMinor} >= 0 and ${t.netMinor} >= 0`),
  ],
);

/** Tenant-owned tables that need RLS policies (see sql/rls.sql). */
export const TENANT_TABLES: Array<{ schema: string; table: string }> = [
  { schema: "kernel", table: "memberships" },
  { schema: "kernel", table: "audit_logs" },
  { schema: "kernel", table: "outbox_events" },
  { schema: "kernel", table: "idempotency_keys" },
  { schema: "kernel", table: "number_sequences" },
  { schema: "accounting", table: "fiscal_periods" },
  { schema: "accounting", table: "accounts" },
  { schema: "accounting", table: "journal_entries" },
  { schema: "accounting", table: "journal_lines" },
  { schema: "inventory", table: "items" },
  { schema: "inventory", table: "warehouses" },
  { schema: "inventory", table: "stock_moves" },
  { schema: "sales", table: "customers" },
  { schema: "sales", table: "sales_orders" },
  { schema: "sales", table: "sales_order_lines" },
  { schema: "sales", table: "invoices" },
  { schema: "sales", table: "invoice_lines" },
  { schema: "purchasing", table: "suppliers" },
  { schema: "purchasing", table: "purchase_bills" },
  { schema: "purchasing", table: "purchase_bill_lines" },
  { schema: "payments", table: "payments" },
  { schema: "payments", table: "payment_allocations" },
  { schema: "kernel", table: "notifications" },
  { schema: "hr", table: "employees" },
  { schema: "hr", table: "payroll_runs" },
  { schema: "hr", table: "payroll_lines" },
];

export const schema = {
  tenants,
  users,
  memberships,
  auditLogs,
  outboxEvents,
  idempotencyKeys,
  numberSequences,
  fiscalPeriods,
  accounts,
  journalEntries,
  journalLines,
  items,
  warehouses,
  stockMoves,
  customers,
  salesOrders,
  salesOrderLines,
  invoices,
  invoiceLines,
  suppliers,
  purchaseBills,
  purchaseBillLines,
  payments,
  paymentAllocations,
  refreshTokens,
  notifications,
  employees,
  payrollRuns,
  payrollLines,
};
export type Schema = typeof schema;
