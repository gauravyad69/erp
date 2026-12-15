import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "../../test/test-app.js";
import { AccountingService } from "./accounting.service.js";

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

describe("ledger invariants (service level)", () => {
  let ctx: TestApp;
  let accounting: AccountingService;
  let tenantId: string;
  let actorId: string;
  let cashId: string;
  let equityId: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    tenantId = ctx.seed.tenantId;
    actorId = ctx.seed.userId;
    accounting = ctx.app.get(AccountingService);
    const accts = await accounting.listAccounts(tenantId);
    cashId = accts.find((a) => a.code === "1010")?.id ?? "";
    equityId = accts.find((a) => a.code === "3000")?.id ?? "";
    expect(cashId).toBeTruthy();
    expect(equityId).toBeTruthy();
  }, 60_000);

  afterAll(async () => {
    await ctx.close();
  });

  it("rejects posting an unbalanced journal (422 UNBALANCED_JOURNAL)", async () => {
    const draft = await accounting.createDraftJournal(tenantId, actorId, {
      postingDate: today(),
      currency: "USD",
      memo: "unbalanced",
      lines: [
        { accountId: cashId, debitMinor: "1000" },
        { accountId: equityId, creditMinor: "999" },
      ],
    });
    await expect(accounting.postJournal(tenantId, actorId, draft.id)).rejects.toMatchObject({
      code: "UNBALANCED_JOURNAL",
    });
  });

  it("posts a balanced journal and reverses it exactly once", async () => {
    const draft = await accounting.createDraftJournal(tenantId, actorId, {
      postingDate: today(),
      currency: "USD",
      memo: "opening cash",
      lines: [
        { accountId: cashId, debitMinor: "500000" },
        { accountId: equityId, creditMinor: "500000" },
      ],
    });
    const posted = await accounting.postJournal(tenantId, actorId, draft.id);
    expect(posted?.status).toBe("posted");
    expect(posted?.number).toMatch(/^JV-/);

    const tb1 = await accounting.trialBalance(tenantId, today());
    expect(tb1.totalDebit).toBe("5000.00");

    await accounting.reverseJournal(tenantId, actorId, draft.id, today());
    const tb2 = await accounting.trialBalance(tenantId, today());
    expect(tb2.totalDebit).toBe("0.00");

    await expect(accounting.reverseJournal(tenantId, actorId, draft.id, today())).rejects.toMatchObject({
      code: "CONFLICT",
    });
    // and a posted journal cannot be posted twice
    await expect(accounting.postJournal(tenantId, actorId, draft.id)).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });

  it("rejects posting into a closed period (PERIOD_CLOSED)", async () => {
    const periods = await accounting.listPeriods(tenantId);
    const period = periods[0];
    expect(period).toBeTruthy();
    await accounting.closePeriod(tenantId, actorId, period!.id);

    const draft = await accounting.createDraftJournal(tenantId, actorId, {
      postingDate: today(),
      currency: "USD",
      lines: [
        { accountId: cashId, debitMinor: "100" },
        { accountId: equityId, creditMinor: "100" },
      ],
    });
    await expect(accounting.postJournal(tenantId, actorId, draft.id)).rejects.toMatchObject({
      code: "PERIOD_CLOSED",
    });
  });
});
