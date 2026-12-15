import { Injectable } from "@nestjs/common";
import { numberSequences, type Tx } from "@erp/db";
import { and, eq, sql } from "drizzle-orm";

@Injectable()
export class NumberingService {
  /** Next value for a series (e.g. "INV" -> "INV-000001"). Must run inside a tenant tx. */
  async next(tx: Tx, tenantId: string, series: string, pad = 6): Promise<string> {
    const [row] = await tx
      .insert(numberSequences)
      .values({ tenantId, series, nextValue: 2 })
      .onConflictDoUpdate({
        target: [numberSequences.tenantId, numberSequences.series],
        set: { nextValue: sqlIncrement() },
      })
      .returning({ nextValue: numberSequences.nextValue });
    if (!row) throw new Error(`numbering failed for series ${series}`);
    const value = row.nextValue - 1;
    return `${series}-${String(value).padStart(pad, "0")}`;
  }

  async peek(tx: Tx, tenantId: string, series: string): Promise<number> {
    const [row] = await tx
      .select()
      .from(numberSequences)
      .where(and(eq(numberSequences.tenantId, tenantId), eq(numberSequences.series, series)));
    return row?.nextValue ?? 1;
  }
}

function sqlIncrement() {
  return sql`${numberSequences.nextValue} + 1`;
}
