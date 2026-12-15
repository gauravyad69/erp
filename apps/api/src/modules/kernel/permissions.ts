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
  hrEmployeeRead: "hr.employee.read",
  hrPayrollPrepare: "hr.payroll.prepare",
  platformAuditRead: "platform.audit.read",
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export type TenantRole = "owner" | "admin" | "accountant" | "sales" | "viewer";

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
    PERMISSIONS.platformAuditRead,
  ],
  sales: [
    PERMISSIONS.salesInvoiceCreate,
    PERMISSIONS.salesInvoiceIssue,
    PERMISSIONS.salesInvoiceRead,
    PERMISSIONS.inventoryStockMove,
    PERMISSIONS.inventoryRead,
    PERMISSIONS.purchasingBillCreate,
  ],
  viewer: [
    PERMISSIONS.accountingReportRead,
    PERMISSIONS.salesInvoiceRead,
    PERMISSIONS.inventoryRead,
  ],
};

export function permissionsForRole(role: TenantRole): Permission[] {
  return ROLE_PERMISSIONS[role] ?? [];
}
