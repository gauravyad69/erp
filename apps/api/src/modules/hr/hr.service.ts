import { Injectable } from "@nestjs/common";
import { Inject } from "@nestjs/common";
import { DomainError } from "@erp/core";
import {
  employees,
  payrollLines,
  payrollRuns,
  withTenant,
  type DbLike,
  type Tx,
} from "@erp/db";
import { and, desc, eq } from "drizzle-orm";
import { AuditService } from "../kernel/audit.service.js";
import { DRIZZLE_DB, type Principal } from "../kernel/types.js";
import type { CreateEmployeeDto, CreatePayrollRunDto, UpdateEmployeeDto } from "./dto.js";

const READ_ALL_ROLES = new Set(["owner", "admin", "hr"]);

function canReadAll(principal: Principal): boolean {
  return principal.role !== null && READ_ALL_ROLES.has(principal.role);
}

/**
 * HR public interface. Employees are ABAC-scoped: hr/admin/owner read all;
 * a principal linked to an employee record (employees.user_id) reads only
 * their own record (others are indistinguishable from missing: 404).
 * Payroll runs are prepared inputs only — no GL posting in v1.
 */
@Injectable()
export class HrService {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DbLike,
    private readonly audit: AuditService,
  ) {}

  private tenantOf(principal: Principal): string {
    if (!principal.tenantId) throw new Error("tenant context required");
    return principal.tenantId;
  }

  private async loadInTx(tx: Tx, tenantId: string, id: string) {
    const [row] = await tx
      .select()
      .from(employees)
      .where(and(eq(employees.tenantId, tenantId), eq(employees.id, id)));
    if (!row) throw new DomainError("NOT_FOUND", `Employee ${id} not found`);
    return row;
  }

  async createEmployee(principal: Principal, dto: CreateEmployeeDto) {
    const tenantId = this.tenantOf(principal);
    return withTenant(this.db, tenantId, async (tx) => {
      const [row] = await tx
        .insert(employees)
        .values({
          tenantId,
          code: dto.code,
          name: dto.name,
          email: dto.email ?? null,
          department: dto.department ?? "",
          jobTitle: dto.jobTitle ?? "",
          hireDate: dto.hireDate ?? null,
          userId: dto.userId ?? null,
        })
        .returning()
        .catch(() => {
          throw new DomainError("CONFLICT", `Employee code ${dto.code} already exists`);
        });
      await this.audit.record(tx, {
        tenantId,
        actorUserId: principal.userId,
        action: "hr.employee.created",
        entityType: "employee",
        entityId: row?.id ?? dto.code,
        after: { code: dto.code, name: dto.name },
      });
      return row;
    });
  }

  async listEmployees(principal: Principal) {
    const tenantId = this.tenantOf(principal);
    return withTenant(this.db, tenantId, async (tx) => {
      if (canReadAll(principal)) {
        return tx.select().from(employees).where(eq(employees.tenantId, tenantId)).orderBy(employees.code);
      }
      return tx
        .select()
        .from(employees)
        .where(and(eq(employees.tenantId, tenantId), eq(employees.userId, principal.userId)))
        .orderBy(employees.code);
    });
  }

  async getEmployee(principal: Principal, id: string) {
    const tenantId = this.tenantOf(principal);
    return withTenant(this.db, tenantId, async (tx) => {
      const row = await this.loadInTx(tx, tenantId, id);
      if (!canReadAll(principal) && row.userId !== principal.userId) {
        throw new DomainError("NOT_FOUND", `Employee ${id} not found`);
      }
      return row;
    });
  }

  async updateEmployee(principal: Principal, id: string, dto: UpdateEmployeeDto) {
    const tenantId = this.tenantOf(principal);
    return withTenant(this.db, tenantId, async (tx) => {
      const before = await this.loadInTx(tx, tenantId, id);
      const [row] = await tx
        .update(employees)
        .set({
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.email !== undefined ? { email: dto.email } : {}),
          ...(dto.department !== undefined ? { department: dto.department } : {}),
          ...(dto.jobTitle !== undefined ? { jobTitle: dto.jobTitle } : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
          ...(dto.userId !== undefined ? { userId: dto.userId } : {}),
        })
        .where(eq(employees.id, id))
        .returning();
      await this.audit.record(tx, {
        tenantId,
        actorUserId: principal.userId,
        action: "hr.employee.updated",
        entityType: "employee",
        entityId: id,
        before: { status: before.status, name: before.name },
        after: { status: row?.status, name: row?.name },
      });
      return row;
    });
  }

  async terminateEmployee(principal: Principal, id: string) {
    return this.updateEmployee(principal, id, { status: "terminated" });
  }

  async createPayrollRun(principal: Principal, dto: CreatePayrollRunDto) {
    const tenantId = this.tenantOf(principal);
    return withTenant(this.db, tenantId, async (tx) => {
      const resolved = [];
      for (const line of dto.lines) {
        const emp = await this.loadInTx(tx, tenantId, line.employeeId);
        const grossMinor = BigInt(line.grossMinor);
        const deductionsMinor = BigInt(line.deductionsMinor ?? "0");
        if (deductionsMinor > grossMinor) {
          throw new DomainError("VALIDATION", `Deductions exceed gross for employee ${emp.code}`);
        }
        resolved.push({
          employeeId: emp.id,
          grossMinor,
          deductionsMinor,
          netMinor: grossMinor - deductionsMinor,
        });
      }
      const [run] = await tx
        .insert(payrollRuns)
        .values({
          tenantId,
          periodCode: dto.periodCode,
          memo: dto.memo ?? "",
          status: "draft",
          createdBy: principal.userId,
        })
        .returning()
        .catch(() => {
          throw new DomainError("CONFLICT", `Payroll run ${dto.periodCode} already exists`);
        });
      if (!run) throw new Error("payroll run insert failed");
      for (const line of resolved) {
        await tx.insert(payrollLines).values({ tenantId, runId: run.id, ...line });
      }
      await this.audit.record(tx, {
        tenantId,
        actorUserId: principal.userId,
        action: "hr.payroll.prepared",
        entityType: "payroll_run",
        entityId: run.id,
        after: {
          periodCode: dto.periodCode,
          lines: resolved.length,
          netTotalMinor: resolved.reduce((s, l) => s + l.netMinor, 0n).toString(),
        },
      });
      return this.loadRunInTx(tx, tenantId, run.id);
    });
  }

  private async loadRunInTx(tx: Tx, tenantId: string, runId: string) {
    const [run] = await tx
      .select()
      .from(payrollRuns)
      .where(and(eq(payrollRuns.tenantId, tenantId), eq(payrollRuns.id, runId)));
    if (!run) throw new DomainError("NOT_FOUND", `Payroll run ${runId} not found`);
    const lines = await tx.select().from(payrollLines).where(eq(payrollLines.runId, runId));
    return {
      ...run,
      lines: lines.map((l) => ({
        ...l,
        grossMinor: l.grossMinor.toString(),
        deductionsMinor: l.deductionsMinor.toString(),
        netMinor: l.netMinor.toString(),
      })),
    };
  }

  async listPayrollRuns(principal: Principal) {
    const tenantId = this.tenantOf(principal);
    return withTenant(this.db, tenantId, async (tx) =>
      tx
        .select()
        .from(payrollRuns)
        .where(eq(payrollRuns.tenantId, tenantId))
        .orderBy(desc(payrollRuns.createdAt)),
    );
  }

  async getPayrollRun(principal: Principal, runId: string) {
    const tenantId = this.tenantOf(principal);
    return withTenant(this.db, tenantId, async (tx) => this.loadRunInTx(tx, tenantId, runId));
  }
}
