/**
 * Permission registry — normative strings live in docs/specs/tenancy-auth.md.
 * Controllers/services must reference these constants, never string literals.
 * Extend here AND in the spec in the same change.
 */
export const PERMISSIONS = {
  tenantMemberManage: "tenant.member.manage",
  accountingAccountManage: "accounting.account.manage",
  accountingJournalCreate: "accounting.journal.create",
  accountingJournalPost: "accounting.journal.post",
  accountingPeriodClose: "accounting.period.close",
  accountingReportRead: "accounting.report.read",
  salesInvoiceCreate: "sales.invoice.create",
  salesInvoiceIssue: "sales.invoice.issue",
  salesInvoiceRead: "sales.invoice.read",
  purchasingBillCreate: "purchasing.bill.create",
  purchasingBillPost: "purchasing.bill.post",
  inventoryStockMove: "inventory.stock.move",
  inventoryRead: "inventory.read",
  paymentsPaymentCreate: "payments.payment.create",
  paymentsPaymentVoid: "payments.payment.void",
  paymentsPaymentRead: "payments.payment.read",
  hrEmployeeRead: "hr.employee.read",
  hrEmployeeManage: "hr.employee.manage",
  hrPayrollPrepare: "hr.payroll.prepare",
  platformAuditRead: "platform.audit.read",
  platformNotificationRead: "platform.notification.read",
  bankingAccountManage: "banking.account.manage",
  bankingStatementImport: "banking.statement.import",
  bankingStatementMatch: "banking.statement.match",
  bankingRead: "banking.read",
  assetsAssetManage: "assets.asset.manage",
  assetsAssetRead: "assets.asset.read",
  mfgBomManage: "mfg.bom.manage",
  mfgWorkorderManage: "mfg.workorder.manage",
  mfgWorkorderRead: "mfg.workorder.read",
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export type TenantRole = "owner" | "admin" | "accountant" | "sales" | "hr" | "viewer";

const ALL: Permission[] = Object.values(PERMISSIONS);

export const ROLE_PERMISSIONS: Record<TenantRole, Permission[]> = {
  owner: ALL,
  admin: ALL,
  accountant: [
    PERMISSIONS.accountingAccountManage,
    PERMISSIONS.accountingJournalCreate,
    PERMISSIONS.accountingJournalPost,
    PERMISSIONS.accountingPeriodClose,
    PERMISSIONS.accountingReportRead,
    PERMISSIONS.salesInvoiceRead,
    PERMISSIONS.purchasingBillCreate,
    PERMISSIONS.purchasingBillPost,
    PERMISSIONS.inventoryRead,
    PERMISSIONS.paymentsPaymentCreate,
    PERMISSIONS.paymentsPaymentVoid,
    PERMISSIONS.paymentsPaymentRead,
    PERMISSIONS.platformAuditRead,
    PERMISSIONS.platformNotificationRead,
    PERMISSIONS.bankingAccountManage,
    PERMISSIONS.bankingStatementImport,
    PERMISSIONS.bankingStatementMatch,
    PERMISSIONS.bankingRead,
    PERMISSIONS.assetsAssetManage,
    PERMISSIONS.assetsAssetRead,
    PERMISSIONS.mfgBomManage,
    PERMISSIONS.mfgWorkorderManage,
    PERMISSIONS.mfgWorkorderRead,
  ],
  hr: [
    PERMISSIONS.hrEmployeeRead,
    PERMISSIONS.hrEmployeeManage,
    PERMISSIONS.hrPayrollPrepare,
    PERMISSIONS.paymentsPaymentRead,
    PERMISSIONS.platformNotificationRead,
  ],
  sales: [
    PERMISSIONS.salesInvoiceCreate,
    PERMISSIONS.salesInvoiceIssue,
    PERMISSIONS.salesInvoiceRead,
    PERMISSIONS.inventoryStockMove,
    PERMISSIONS.inventoryRead,
    PERMISSIONS.purchasingBillCreate,
    PERMISSIONS.paymentsPaymentCreate,
    PERMISSIONS.paymentsPaymentRead,
    PERMISSIONS.platformNotificationRead,
    PERMISSIONS.mfgWorkorderRead,
    PERMISSIONS.assetsAssetRead,
  ],
  viewer: [
    PERMISSIONS.accountingReportRead,
    PERMISSIONS.salesInvoiceRead,
    PERMISSIONS.inventoryRead,
    PERMISSIONS.paymentsPaymentRead,
    PERMISSIONS.hrEmployeeRead, // ABAC-scoped to own employee record in HrService
  ],
};

export function permissionsForRole(role: TenantRole): Permission[] {
  return ROLE_PERMISSIONS[role] ?? [];
}
