import { Injectable } from "@nestjs/common";
import { auditLogs, type Tx } from "@erp/db";

@Injectable()
export class AuditService {
  /** Append an audit row inside the caller's transaction (same tx as the change). */
  async record(
    tx: Tx,
    input: {
      tenantId: string;
      actorUserId: string | null;
      action: string;
      entityType: string;
      entityId: string;
      before?: unknown;
      after?: unknown;
    },
  ): Promise<void> {
    await tx.insert(auditLogs).values({
      tenantId: input.tenantId,
      actorUserId: input.actorUserId,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      before: input.before ?? null,
      after: input.after ?? null,
    });
  }
}
