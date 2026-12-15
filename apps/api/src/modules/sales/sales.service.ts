import { Injectable } from "@nestjs/common";
import { Inject } from "@nestjs/common";
import { DomainError, Money, formatScaled, mulDecimalByMoney, parseDecimalScaled } from "@erp/core";
import {
  customers,
  invoiceLines,
  invoices,
  salesOrderLines,
  salesOrders,
  tenants,
  withTenant,
  type DbLike,
  type Tx,
} from "@erp/db";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { AccountingService } from "../accounting/accounting.service.js";
import { InventoryService } from "../inventory/inventory.service.js";
import { AuditService } from "../kernel/audit.service.js";
import { NumberingService } from "../kernel/numbering.service.js";
import { OutboxService } from "../kernel/outbox.service.js";
import { DRIZZLE_DB } from "../kernel/types.js";
import type { CreateInvoiceDto, CreateSalesOrderDto, InvoiceLineDto } from "./dto.js";

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Tax for a line: round-half-up(netMinor * ratePercent / 100), in minor units. */
export function taxForLine(lineTotalMinor: bigint, taxRatePercent: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,4}))?$/.exec(taxRatePercent.trim());
  if (!m) throw new DomainError("VALIDATION", `Invalid taxRatePercent: ${taxRatePercent}`);
  const scaled = BigInt(m[1] ?? "0") * 10000n + BigInt((m[2] ?? "").padEnd(4, "0") || "0");
  if (scaled === 0n) return 0n;
  const den = 100n * 10000n;
  const num = lineTotalMinor * scaled;
  const q = num / den;
  const r = num % den;
  return r * 2n >= den ? q + 1n : q;
}

interface ResolvedLine {
  accountId: string;
  accountCode: string;
  description: string;
  quantity: string;
  unitPriceMinor: bigint;
  lineTotalMinor: bigint;
  itemId: string | null;
  warehouseId: string | null;
  taxRatePercent: string;
  taxMinor: bigint;
  taxCodeId: string | null;
  taxAccountId: string | null;
  deliveredQuantity?: string;
}

/**
 * Sales public interface. Owns customers, sales orders, invoices.
 * Issuing an invoice posts Dr AR (1100) / Cr revenue-per-line via the
 * accounting module's public service, in the SAME transaction, and emits
 * sales.invoice.issued.v1 to the outbox (docs/specs/ledger.md).
 */
@Injectable()
export class SalesService {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DbLike,
    private readonly accounting: AccountingService,
    private readonly inventory: InventoryService,
    private readonly numbering: NumberingService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
  ) {}

  private unitPriceMinor(line: InvoiceLineDto, currency: string): bigint {
    if (line.unitPriceMinor) return BigInt(line.unitPriceMinor);
    if (line.unitPrice) return Money.fromDecimal(line.unitPrice, currency).minor;
    throw new DomainError("VALIDATION", "line needs unitPriceMinor or unitPrice");
  }

  private async resolveLines(
    tx: Tx,
    tenantId: string,
    currency: string,
    lines: InvoiceLineDto[],
  ): Promise<ResolvedLine[]> {
    const out: ResolvedLine[] = [];
    for (const line of lines) {
      const acct = await this.accounting.getAccountByCodeInTx(tx, tenantId, line.accountCode);
      const unitPriceMinor = this.unitPriceMinor(line, currency);
      const total = mulDecimalByMoney(
        line.quantity,
        Money.ofMinor(unitPriceMinor, currency),
      );
      let itemId: string | null = null;
      let warehouseId: string | null = null;
      if (line.itemId) {
        if (!line.warehouseId) {
          throw new DomainError("VALIDATION", "warehouseId is required when itemId is set");
        }
        await this.inventory.getItemInTx(tx, tenantId, line.itemId);
        await this.inventory.getWarehouseInTx(tx, tenantId, line.warehouseId);
        itemId = line.itemId;
        warehouseId = line.warehouseId;
      }
      let taxRatePercent = line.taxRatePercent ?? "0";
      let taxCodeId: string | null = null;
      let taxAccountId: string | null = null;
      if (line.taxCodeId) {
        const taxCode = await this.accounting.getTaxCodeInTx(tx, tenantId, line.taxCodeId);
        if (!taxCode.isActive) {
          throw new DomainError("VALIDATION", `Tax code ${taxCode.code} is inactive`);
        }
        taxRatePercent = taxCode.ratePercent;
        taxCodeId = taxCode.id;
        taxAccountId = taxCode.salesAccountId;
      }
      out.push({
        accountId: acct.id,
        accountCode: acct.code,
        description: line.description ?? "",
        quantity: line.quantity,
        unitPriceMinor,
        lineTotalMinor: total.minor,
        itemId,
        warehouseId,
        taxRatePercent,
        taxMinor: taxForLine(total.minor, taxRatePercent),
        taxCodeId,
        taxAccountId,
      });
    }
    return out;
  }

  /**
   * Stock out item-linked lines at weighted-average cost and post COGS
   * (Dr 5000 / Cr 1200) in the caller's transaction. Returns the COGS
   * journal id, or null when no item lines carry cost.
   */
  private async postCogsInTx(
    tx: Tx,
    input: {
      tenantId: string;
      actorUserId: string;
      invoiceId: string;
      invoiceNumber: string | null;
      currency: string;
      postingDate: string;
      lines: Array<{ itemId: string | null; warehouseId: string | null; quantity: string; deliveredQuantity?: string }>;
    },
  ): Promise<string | null> {
    // Inventory is valued in tenant base currency; COGS always posts in base
    // even when the invoice itself is foreign-currency.
    const [tenantRow] = await tx.select().from(tenants).where(eq(tenants.id, input.tenantId));
    const baseCurrency = (tenantRow?.baseCurrency ?? "USD").toUpperCase();
    let totalCogs = 0n;
    for (const line of input.lines) {
      if (!line.itemId || !line.warehouseId) continue;
      // Already-delivered quantities were stocked out at delivery time (no
      // GL then); COGS stocks out only the undelivered remainder now.
      const effectiveScaled =
        parseDecimalScaled(line.quantity) - parseDecimalScaled(line.deliveredQuantity ?? "0");
      if (effectiveScaled <= 0n) continue;
      const effectiveQty = formatScaled(effectiveScaled);
      const { unitCostMinor } = await this.inventory.applyStockMoveInTx(tx, {
        tenantId: input.tenantId,
        actorUserId: input.actorUserId,
        itemId: line.itemId,
        warehouseId: line.warehouseId,
        quantity: `-${effectiveQty}`,
        unitCostMinor: 0n,
        currency: baseCurrency,
        referenceType: "sales.invoice",
        referenceId: input.invoiceId,
      });
      const cogs = mulDecimalByMoney(effectiveQty, Money.ofMinor(unitCostMinor, baseCurrency));
      totalCogs += cogs.minor;
    }
    if (totalCogs <= 0n) return null;
    const cogsAccount = await this.accounting.getAccountByCodeInTx(tx, input.tenantId, "5000");
    const inventoryAccount = await this.accounting.getAccountByCodeInTx(tx, input.tenantId, "1200");
    const journal = await this.accounting.postInTx(tx, {
      tenantId: input.tenantId,
      actorUserId: input.actorUserId,
      postingDate: input.postingDate,
      currency: baseCurrency,
      memo: `COGS ${input.invoiceNumber ?? input.invoiceId}`,
      sourceModule: "sales",
      sourceType: "invoice_cogs",
      sourceId: input.invoiceId,
      lines: [
        { accountId: cogsAccount.id, debitMinor: totalCogs, creditMinor: 0n, description: "Cost of goods sold" },
        { accountId: inventoryAccount.id, debitMinor: 0n, creditMinor: totalCogs, description: "Inventory relieved" },
      ],
    });
    return journal.id;
  }

  private async resolveCustomer(
    tx: Tx,
    tenantId: string,
    input: { customerId?: string; customerName?: string },
  ) {
    if (input.customerId) {
      const [row] = await tx
        .select()
        .from(customers)
        .where(and(eq(customers.tenantId, tenantId), eq(customers.id, input.customerId)));
      if (!row) throw new DomainError("NOT_FOUND", `Customer ${input.customerId} not found`);
      return row;
    }
    const name = input.customerName?.trim();
    if (!name) throw new DomainError("VALIDATION", "customerId or customerName is required");
    const [existing] = await tx
      .select()
      .from(customers)
      .where(and(eq(customers.tenantId, tenantId), eq(customers.name, name)));
    if (existing) return existing;
    const code = await this.numbering.next(tx, tenantId, "CUST", 4);
    const [created] = await tx
      .insert(customers)
      .values({ tenantId, code, name })
      .returning();
    if (!created) throw new DomainError("CONFLICT", `Customer ${name} could not be created`);
    return created;
  }

  /* ------------------------------------------------ invoices */
  async createInvoice(tenantId: string, actorUserId: string, dto: CreateInvoiceDto) {
    const currency = dto.currency.toUpperCase();
    const postingDate = dto.postingDate ?? today();
    return withTenant(this.db, tenantId, async (tx) => {
      const customer = await this.resolveCustomer(tx, tenantId, dto);
      const lines = await this.resolveLines(tx, tenantId, currency, dto.lines);
      return this.issueInvoiceInTx(tx, {
        tenantId,
        actorUserId,
        customerId: customer.id,
        customerName: customer.name,
        currency,
        fxRate: dto.fxRate,
        postingDate,
        dueDate: dto.dueDate,
        draft: dto.draft ?? false,
        lines,
      });
    });
  }

  /** Group line taxes by GL account (tax-code account or default 2100 Tax Payable). */
  private async groupTaxLines(
    tx: Tx,
    tenantId: string,
    lines: Array<{ taxMinor: bigint; taxAccountId?: string | null; taxCodeId?: string | null }>,
  ): Promise<Array<{ accountId: string; debitMinor: bigint; creditMinor: bigint; description: string }>> {
    const byAccount = new Map<string, bigint>();
    let defaultAccountId: string | null = null;
    for (const l of lines) {
      if (l.taxMinor <= 0n) continue;
      let accountId = l.taxAccountId ?? null;
      if (!accountId && l.taxCodeId) {
        const code = await this.accounting.getTaxCodeInTx(tx, tenantId, l.taxCodeId);
        accountId = code.salesAccountId;
      }
      if (!accountId) {
        defaultAccountId ??= (await this.accounting.getAccountByCodeInTx(tx, tenantId, "2100")).id;
        accountId = defaultAccountId;
      }
      byAccount.set(accountId, (byAccount.get(accountId) ?? 0n) + l.taxMinor);
    }
    return [...byAccount.entries()].map(([accountId, creditMinor]) => ({
      accountId,
      debitMinor: 0n,
      creditMinor,
      description: "Output tax",
    }));
  }

  /** Insert invoice + lines and (unless draft) post revenue/tax journal, COGS, outbox and audit — all in caller's tx. */
  private async issueInvoiceInTx(
    tx: Tx,
    input: {
      tenantId: string;
      actorUserId: string;
      customerId: string;
      customerName: string;
      currency: string;
      fxRate?: string;
      postingDate: string;
      dueDate?: string;
      draft: boolean;
      lines: ResolvedLine[];
    },
  ) {
    const { tenantId, actorUserId, currency, postingDate, lines } = input;
    const netTotalMinor = lines.reduce((sum, l) => sum + l.lineTotalMinor, 0n);
    const taxTotalMinor = lines.reduce((sum, l) => sum + l.taxMinor, 0n);
    const totalMinor = netTotalMinor + taxTotalMinor; // tax-inclusive
    if (netTotalMinor <= 0n) throw new DomainError("VALIDATION", "Invoice total must be > 0");

    const [invoice] = await tx
      .insert(invoices)
      .values({
        tenantId,
        customerId: input.customerId,
        customerName: input.customerName,
        currency,
        totalMinor,
        taxTotalMinor,
        fxRate: input.fxRate ?? null,
        status: input.draft ? "draft" : "posted",
        postingDate: input.draft ? null : postingDate,
        dueDate: input.dueDate ?? null,
        createdBy: actorUserId,
        number: input.draft ? null : await this.numbering.next(tx, tenantId, "INV"),
        postedAt: input.draft ? null : new Date(),
      })
      .returning();
    if (!invoice) throw new Error("invoice insert failed");

    for (const line of lines) {
      await tx.insert(invoiceLines).values({
        tenantId,
        invoiceId: invoice.id,
        accountId: line.accountId,
        itemId: line.itemId,
        warehouseId: line.warehouseId,
        taxRatePercent: line.taxRatePercent,
        taxCodeId: line.taxCodeId,
        deliveredQuantity: line.deliveredQuantity ?? "0",
        description: line.description,
        quantity: line.quantity,
        unitPriceMinor: line.unitPriceMinor,
        lineTotalMinor: line.lineTotalMinor,
      });
    }

    if (!input.draft) {
      const ar = await this.accounting.getAccountByCodeInTx(tx, tenantId, "1100");
      const taxLines = await this.groupTaxLines(tx, tenantId, lines);
      const journal = await this.accounting.postInTx(tx, {
        tenantId,
        actorUserId,
        postingDate,
        currency,
        fxRate: input.fxRate,
        memo: `Invoice ${invoice.number}`,
        sourceModule: "sales",
        sourceType: "invoice",
        sourceId: invoice.id,
        lines: [
          { accountId: ar.id, debitMinor: totalMinor, creditMinor: 0n, description: `Invoice ${invoice.number}` },
          ...lines.map((l) => ({
            accountId: l.accountId,
            debitMinor: 0n,
            creditMinor: l.lineTotalMinor,
            description: l.description,
          })),
          ...taxLines,
        ],
      });
      const cogsJournalId = await this.postCogsInTx(tx, {
        tenantId,
        actorUserId,
        invoiceId: invoice.id,
        invoiceNumber: invoice.number,
        currency,
        postingDate,
        lines,
      });
      await tx
        .update(invoices)
        .set({ journalEntryId: journal.id, cogsJournalEntryId: cogsJournalId })
        .where(eq(invoices.id, invoice.id));
      await this.outbox.emit(tx, {
        tenantId,
        type: "sales.invoice.issued.v1",
        aggregateType: "invoice",
        aggregateId: invoice.id,
        payload: {
          invoiceId: invoice.id,
          number: invoice.number,
          customerId: input.customerId,
          totalMinor: totalMinor.toString(),
          currency,
          journalEntryId: journal.id,
        },
      });
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "sales.invoice.issued",
        entityType: "invoice",
        entityId: invoice.id,
        after: { number: invoice.number, totalMinor: totalMinor.toString(), currency },
      });
      invoice.journalEntryId = journal.id;
      invoice.cogsJournalEntryId = cogsJournalId;
    }
    return this.toInvoiceView(invoice, lines);
  }

  /** Convert a confirmed sales order into an invoice (issued, or draft when requested). */
  async convertOrderToInvoice(
    tenantId: string,
    actorUserId: string,
    orderId: string,
    opts: { postingDate?: string; dueDate?: string; draft?: boolean },
  ) {
    return withTenant(this.db, tenantId, async (tx) => {
      const [order] = await tx
        .select()
        .from(salesOrders)
        .where(and(eq(salesOrders.tenantId, tenantId), eq(salesOrders.id, orderId)))
        .for("update");
      if (!order) throw new DomainError("NOT_FOUND", `Sales order ${orderId} not found`);
      if (order.status !== "confirmed") {
        throw new DomainError("CONFLICT", `Sales order is ${order.status}; only confirmed orders can be invoiced`);
      }
      const orderLines = await tx.select().from(salesOrderLines).where(eq(salesOrderLines.orderId, orderId));
      const [customer] = await tx.select().from(customers).where(eq(customers.id, order.customerId));
      const lines: ResolvedLine[] = orderLines.map((l) => ({
        accountId: l.accountId,
        accountCode: "",
        description: l.description,
        quantity: l.quantity,
        unitPriceMinor: l.unitPriceMinor,
        lineTotalMinor: l.lineTotalMinor,
        itemId: l.itemId,
        warehouseId: l.warehouseId,
        taxRatePercent: "0",
        taxMinor: 0n,
        taxCodeId: null,
        taxAccountId: null,
        deliveredQuantity: l.deliveredQuantity,
      }));
      const view = await this.issueInvoiceInTx(tx, {
        tenantId,
        actorUserId,
        customerId: order.customerId,
        customerName: customer?.name ?? "",
        currency: order.currency,
        postingDate: opts.postingDate ?? today(),
        dueDate: opts.dueDate,
        draft: opts.draft ?? false,
        lines,
      });
      await tx.update(salesOrders).set({ status: "invoiced" }).where(eq(salesOrders.id, orderId));
      return view;
    });
  }

  /** Ship (deliver) part/all of a confirmed sales order: stock out via inventory, track delivered quantities. */
  async deliverSalesOrder(
    tenantId: string,
    actorUserId: string,
    orderId: string,
    dtoLines: Array<{ orderLineId: string; warehouseId: string; quantity: string }>,
  ) {
    return withTenant(this.db, tenantId, async (tx) => {
      const [order] = await tx
        .select()
        .from(salesOrders)
        .where(and(eq(salesOrders.tenantId, tenantId), eq(salesOrders.id, orderId)))
        .for("update");
      if (!order) throw new DomainError("NOT_FOUND", `Sales order ${orderId} not found`);
      if (order.status !== "confirmed") {
        throw new DomainError("CONFLICT", `Sales order is ${order.status}; only confirmed orders can be delivered`);
      }
      const orderLines = await tx.select().from(salesOrderLines).where(eq(salesOrderLines.orderId, orderId));
      const byId = new Map(orderLines.map((l) => [l.id, l]));
      const deliveryLines: Array<{ itemId: string; warehouseId: string; quantity: string }> = [];
      for (const dl of dtoLines) {
        const line = byId.get(dl.orderLineId);
        if (!line) throw new DomainError("NOT_FOUND", `Order line ${dl.orderLineId} not found on this order`);
        if (!line.itemId) throw new DomainError("VALIDATION", "Order line has no itemId; cannot deliver");
        const remaining = parseDecimalScaled(line.quantity) - parseDecimalScaled(line.deliveredQuantity);
        if (parseDecimalScaled(dl.quantity) <= 0n || parseDecimalScaled(dl.quantity) > remaining) {
          throw new DomainError("VALIDATION", `Delivery quantity ${dl.quantity} exceeds remaining ${formatScaled(remaining)} on order line`);
        }
        deliveryLines.push({ itemId: line.itemId, warehouseId: dl.warehouseId, quantity: dl.quantity });
      }
      const delivery = await this.inventory.createDeliveryInTx(tx, {
        tenantId,
        actorUserId,
        type: "outbound",
        referenceType: "sales_order",
        referenceId: orderId,
        currency: order.currency,
        lines: deliveryLines,
      });
      for (const dl of dtoLines) {
        const line = byId.get(dl.orderLineId)!;
        const delivered = parseDecimalScaled(line.deliveredQuantity) + parseDecimalScaled(dl.quantity);
        await tx
          .update(salesOrderLines)
          .set({ deliveredQuantity: formatScaled(delivered) })
          .where(eq(salesOrderLines.id, line.id));
      }
      return delivery;
    });
  }

  /** Issue a previously drafted invoice (posts its journal). */
  async postInvoice(tenantId: string, actorUserId: string, invoiceId: string, postingDate?: string) {
    const date = postingDate ?? today();
    return withTenant(this.db, tenantId, async (tx) => {
      const [invoice] = await tx
        .select()
        .from(invoices)
        .where(and(eq(invoices.tenantId, tenantId), eq(invoices.id, invoiceId)))
        .for("update");
      if (!invoice) throw new DomainError("NOT_FOUND", `Invoice ${invoiceId} not found`);
      if (invoice.status !== "draft") {
        throw new DomainError("CONFLICT", `Invoice is ${invoice.status}, only drafts can be issued`);
      }
      const lines = await tx.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, invoiceId));
      const ar = await this.accounting.getAccountByCodeInTx(tx, tenantId, "1100");
      const number = await this.numbering.next(tx, tenantId, "INV");
      const taxLines = await this.groupTaxLines(
        tx,
        tenantId,
        lines.map((l) => ({
          taxMinor: taxForLine(l.lineTotalMinor, l.taxRatePercent ?? "0"),
          taxCodeId: l.taxCodeId,
          taxAccountId: null,
        })),
      );
      const journal = await this.accounting.postInTx(tx, {
        tenantId,
        actorUserId,
        postingDate: date,
        currency: invoice.currency,
        fxRate: invoice.fxRate ?? undefined,
        memo: `Invoice ${number}`,
        sourceModule: "sales",
        sourceType: "invoice",
        sourceId: invoice.id,
        lines: [
          { accountId: ar.id, debitMinor: invoice.totalMinor, creditMinor: 0n, description: `Invoice ${number}` },
          ...lines.map((l) => ({
            accountId: l.accountId,
            debitMinor: 0n,
            creditMinor: l.lineTotalMinor,
            description: l.description,
          })),
          ...taxLines,
        ],
      });
      const cogsJournalId = await this.postCogsInTx(tx, {
        tenantId,
        actorUserId,
        invoiceId: invoice.id,
        invoiceNumber: number,
        currency: invoice.currency,
        postingDate: date,
        lines,
      });
      const [updated] = await tx
        .update(invoices)
        .set({
          status: "posted",
          number,
          journalEntryId: journal.id,
          cogsJournalEntryId: cogsJournalId,
          postingDate: date,
          postedAt: new Date(),
        })
        .where(eq(invoices.id, invoiceId))
        .returning();
      await this.outbox.emit(tx, {
        tenantId,
        type: "sales.invoice.issued.v1",
        aggregateType: "invoice",
        aggregateId: invoiceId,
        payload: { invoiceId, number, totalMinor: invoice.totalMinor.toString(), currency: invoice.currency, journalEntryId: journal.id },
      });
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "sales.invoice.issued",
        entityType: "invoice",
        entityId: invoiceId,
        after: { number },
      });
      const viewLines = lines.map((l) => ({
        accountId: l.accountId,
        itemId: l.itemId,
        warehouseId: l.warehouseId,
        description: l.description,
        quantity: l.quantity,
        unitPriceMinor: l.unitPriceMinor,
        lineTotalMinor: l.lineTotalMinor,
      }));
      return this.toInvoiceView(updated ?? invoice, viewLines);
    });
  }

  async voidInvoice(tenantId: string, actorUserId: string, invoiceId: string, postingDate?: string) {
    const date = postingDate ?? today();
    return withTenant(this.db, tenantId, async (tx) => {
      const [invoice] = await tx
        .select()
        .from(invoices)
        .where(and(eq(invoices.tenantId, tenantId), eq(invoices.id, invoiceId)))
        .for("update");
      if (!invoice) throw new DomainError("NOT_FOUND", `Invoice ${invoiceId} not found`);
      if (invoice.status !== "posted" || !invoice.journalEntryId) {
        throw new DomainError("CONFLICT", `Only posted invoices can be voided (is ${invoice.status})`);
      }
      const reversal = await this.accounting.reverseInTx(tx, {
        tenantId,
        actorUserId,
        journalId: invoice.journalEntryId,
        postingDate: date,
        memo: `Void invoice ${invoice.number}`,
      });
      // Restock item lines at current average cost (covers both delivery-time
      // and COGS-time stock-outs: full invoiced quantity goes back).
      const cogsLines = await tx
        .select()
        .from(invoiceLines)
        .where(eq(invoiceLines.invoiceId, invoiceId));
      for (const line of cogsLines) {
        if (!line.itemId || !line.warehouseId) continue;
        const item = await this.inventory.getItemInTx(tx, tenantId, line.itemId);
        await this.inventory.applyStockMoveInTx(tx, {
          tenantId,
          actorUserId,
          itemId: line.itemId,
          warehouseId: line.warehouseId,
          quantity: line.quantity,
          unitCostMinor: item.avgCostMinor,
          currency: invoice.currency,
          referenceType: "sales.invoice.void",
          referenceId: invoiceId,
        });
      }
      if (invoice.cogsJournalEntryId) {
        await this.accounting.reverseInTx(tx, {
          tenantId,
          actorUserId,
          journalId: invoice.cogsJournalEntryId,
          postingDate: date,
          memo: `Void COGS ${invoice.number}`,
        });
      }
      const [updated] = await tx
        .update(invoices)
        .set({ status: "void" })
        .where(eq(invoices.id, invoiceId))
        .returning();
      await this.outbox.emit(tx, {
        tenantId,
        type: "sales.invoice.voided.v1",
        aggregateType: "invoice",
        aggregateId: invoiceId,
        payload: { invoiceId, reversalJournalId: reversal.id },
      });
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "sales.invoice.voided",
        entityType: "invoice",
        entityId: invoiceId,
        after: { reversalJournalId: reversal.id },
      });
      return updated;
    });
  }

  async listInvoices(tenantId: string, limit = 50) {
    return withTenant(this.db, tenantId, async (tx) => {
      const rows = await tx
        .select()
        .from(invoices)
        .where(eq(invoices.tenantId, tenantId))
        .orderBy(desc(invoices.createdAt))
        .limit(Math.min(200, Math.max(1, limit)));
      return rows.map((r) => this.toInvoiceView(r));
    });
  }

  async getInvoice(tenantId: string, invoiceId: string) {
    return withTenant(this.db, tenantId, async (tx) => {
      const [row] = await tx
        .select()
        .from(invoices)
        .where(and(eq(invoices.tenantId, tenantId), eq(invoices.id, invoiceId)));
      if (!row) throw new DomainError("NOT_FOUND", `Invoice ${invoiceId} not found`);
      const lines = await tx.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, invoiceId));
      return this.toInvoiceView(row, lines);
    });
  }

  /** Public lookup for the payments module (same tx). */
  async getInvoiceInTx(tx: Tx, tenantId: string, invoiceId: string) {
    const [row] = await tx
      .select()
      .from(invoices)
      .where(and(eq(invoices.tenantId, tenantId), eq(invoices.id, invoiceId)));
    if (!row) throw new DomainError("NOT_FOUND", `Invoice ${invoiceId} not found`);
    return row;
  }

  /** Open (posted / partially paid) invoices for the payments module (same tx). */
  async listOpenInvoicesInTx(tx: Tx, tenantId: string) {
    return tx
      .select()
      .from(invoices)
      .where(
        and(
          eq(invoices.tenantId, tenantId),
          inArray(invoices.status, ["posted", "partially_paid"]),
        ),
      )
      .orderBy(invoices.dueDate, invoices.createdAt);
  }

  /**
   * Set invoice settlement status from the payments module's settled total.
   * settled == 0 -> posted, 0 < settled < total -> partially_paid, == total -> paid.
   * Void/draft invoices are left untouched.
   */
  async setInvoiceSettlementInTx(tx: Tx, tenantId: string, invoiceId: string, settledMinor: bigint) {
    const invoice = await this.getInvoiceInTx(tx, tenantId, invoiceId);
    if (invoice.status === "void" || invoice.status === "draft") return invoice;
    const status =
      settledMinor <= 0n ? "posted" : settledMinor < invoice.totalMinor ? "partially_paid" : "paid";
    const [updated] = await tx
      .update(invoices)
      .set({ status })
      .where(eq(invoices.id, invoiceId))
      .returning();
    return updated ?? invoice;
  }

  /** Output-tax summary by rate for invoices posted in range. */
  async taxReport(tenantId: string, from: string, to: string) {
    return withTenant(this.db, tenantId, async (tx) => {
      const rows = await tx
        .select({
          taxRatePercent: invoiceLines.taxRatePercent,
          lineTotalMinor: invoiceLines.lineTotalMinor,
          invoiceId: invoiceLines.invoiceId,
          currency: invoices.currency,
        })
        .from(invoiceLines)
        .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
        .where(
          and(
            eq(invoices.tenantId, tenantId),
            sql`${invoices.status} in ('posted','partially_paid','paid')`,
            sql`${invoices.postingDate} >= ${from}`,
            sql`${invoices.postingDate} <= ${to}`,
          ),
        );
      const byRate = new Map<string, { taxMinor: bigint; lines: number; currency: string }>();
      for (const r of rows) {
        const rate = r.taxRatePercent ?? "0";
        if (rate === "0" || rate === "0.0000") continue;
        const cur = byRate.get(rate) ?? { taxMinor: 0n, lines: 0, currency: r.currency };
        cur.taxMinor += taxForLine(r.lineTotalMinor, rate);
        cur.lines += 1;
        byRate.set(rate, cur);
      }
      return {
        from,
        to,
        rows: [...byRate.entries()].map(([taxRatePercent, v]) => ({
          taxRatePercent,
          taxMinor: v.taxMinor.toString(),
          taxTotal: Money.ofMinor(v.taxMinor, v.currency).toDecimalString(),
          currency: v.currency,
          lineCount: v.lines,
        })),
      };
    });
  }

  /** AR aging over posted (unsettled) invoices. Buckets by days past due date. */
  async arAging(tenantId: string, asOfIso?: string) {
    const asOf = asOfIso ?? today();
    return withTenant(this.db, tenantId, async (tx) => {
      // Gross amounts (settled portions are owned by the payments module);
      // remaining-balance aging arrives with payment allocation reporting.
      const rows = await tx
        .select()
        .from(invoices)
        .where(
          and(
            eq(invoices.tenantId, tenantId),
            inArray(invoices.status, ["posted", "partially_paid"]),
          ),
        );
      const buckets: Record<string, bigint> = {
        current: 0n, d1_30: 0n, d31_60: 0n, d61_90: 0n, over90: 0n,
      };
      const asOfMs = Date.parse(asOf);
      for (const inv of rows) {
        const dueMs = inv.dueDate ? Date.parse(inv.dueDate) : Date.parse(inv.postingDate ?? asOf);
        const daysOverdue = Math.floor((asOfMs - dueMs) / 86_400_000);
        const key =
          daysOverdue <= 0 ? "current" :
          daysOverdue <= 30 ? "d1_30" :
          daysOverdue <= 60 ? "d31_60" :
          daysOverdue <= 90 ? "d61_90" : "over90";
        buckets[key] = (buckets[key] ?? 0n) + inv.totalMinor;
      }
      const currency = rows[0]?.currency ?? "USD";
      const render = (v: bigint) => Money.ofMinor(v, currency).toDecimalString();
      return {
        asOf,
        currency,
        buckets: Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, render(v)])),
      };
    });
  }

  /* ------------------------------------------------ sales orders */
  async createSalesOrder(tenantId: string, actorUserId: string, dto: CreateSalesOrderDto) {
    const currency = dto.currency.toUpperCase();
    return withTenant(this.db, tenantId, async (tx) => {
      const customer = await this.resolveCustomer(tx, tenantId, dto);
      const lines = await this.resolveLines(tx, tenantId, currency, dto.lines);
      const totalMinor = lines.reduce((s, l) => s + l.lineTotalMinor, 0n);
      const number = await this.numbering.next(tx, tenantId, "SO");
      const [order] = await tx
        .insert(salesOrders)
        .values({ tenantId, number, customerId: customer.id, currency, totalMinor, status: "draft" })
        .returning();
      if (!order) throw new Error("sales order insert failed");
      for (const line of lines) {
        await tx.insert(salesOrderLines).values({
          tenantId,
          orderId: order.id,
          accountId: line.accountId,
          itemId: line.itemId,
          warehouseId: line.warehouseId,
          description: line.description,
          quantity: line.quantity,
          unitPriceMinor: line.unitPriceMinor,
          lineTotalMinor: line.lineTotalMinor,
        });
      }
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "sales.order.created",
        entityType: "sales_order",
        entityId: order.id,
        after: { number, totalMinor: totalMinor.toString() },
      });
      return { ...order, total: Money.ofMinor(totalMinor, currency).toDecimalString(), totalMinor: totalMinor.toString() };
    });
  }

  async confirmSalesOrder(tenantId: string, actorUserId: string, orderId: string) {
    return withTenant(this.db, tenantId, async (tx) => {
      const [row] = await tx
        .update(salesOrders)
        .set({ status: "confirmed" })
        .where(and(eq(salesOrders.tenantId, tenantId), eq(salesOrders.id, orderId), eq(salesOrders.status, "draft")))
        .returning();
      if (!row) throw new DomainError("CONFLICT", `Sales order ${orderId} is not in draft`);
      await this.outbox.emit(tx, {
        tenantId,
        type: "sales.order.confirmed.v1",
        aggregateType: "sales_order",
        aggregateId: orderId,
        payload: { orderId, number: row.number },
      });
      return row;
    });
  }

  async getSalesOrder(tenantId: string, orderId: string) {
    return withTenant(this.db, tenantId, async (tx) => {
      const [order] = await tx
        .select()
        .from(salesOrders)
        .where(and(eq(salesOrders.tenantId, tenantId), eq(salesOrders.id, orderId)));
      if (!order) throw new DomainError("NOT_FOUND", `Sales order ${orderId} not found`);
      const lines = await tx.select().from(salesOrderLines).where(eq(salesOrderLines.orderId, orderId));
      return {
        ...order,
        totalMinor: order.totalMinor.toString(),
        lines: lines.map((l) => ({
          ...l,
          unitPriceMinor: l.unitPriceMinor.toString(),
          lineTotalMinor: l.lineTotalMinor.toString(),
        })),
      };
    });
  }

  async listSalesOrders(tenantId: string, limit = 50) {
    return withTenant(this.db, tenantId, async (tx) =>
      tx
        .select()
        .from(salesOrders)
        .where(eq(salesOrders.tenantId, tenantId))
        .orderBy(desc(salesOrders.createdAt))
        .limit(Math.min(200, Math.max(1, limit))),
    );
  }

  private toInvoiceView(
    inv: typeof invoices.$inferSelect,
    lines?: Array<{ accountId: string; itemId?: string | null; warehouseId?: string | null; taxRatePercent?: string; taxCodeId?: string | null; taxMinor?: bigint; description: string; quantity: string; unitPriceMinor: bigint; lineTotalMinor: bigint }>,
  ) {
    const taxTotalMinor = inv.taxTotalMinor ?? (lines ? lines.reduce((s, l) => s + (l.taxMinor ?? taxForLine(l.lineTotalMinor, l.taxRatePercent ?? "0")), 0n) : 0n);
    const netTotalMinor = inv.totalMinor - taxTotalMinor;
    return {
      id: inv.id,
      number: inv.number,
      customerId: inv.customerId,
      customerName: inv.customerName,
      status: inv.status,
      currency: inv.currency,
      totalMinor: inv.totalMinor.toString(),
      total: Money.ofMinor(inv.totalMinor, inv.currency).toDecimalString(),
      taxTotalMinor: taxTotalMinor.toString(),
      taxTotal: Money.ofMinor(taxTotalMinor, inv.currency).toDecimalString(),
      netTotalMinor: netTotalMinor.toString(),
      netTotal: Money.ofMinor(netTotalMinor, inv.currency).toDecimalString(),
      journalEntryId: inv.journalEntryId,
      dueDate: inv.dueDate,
      postingDate: inv.postingDate,
      createdAt: inv.createdAt,
      ...(lines
        ? {
            lines: lines.map((l) => {
              const taxRatePercent = l.taxRatePercent ?? "0";
              const taxMinor = l.taxMinor ?? taxForLine(l.lineTotalMinor, taxRatePercent);
              return {
                accountId: l.accountId,
                itemId: l.itemId ?? null,
                warehouseId: l.warehouseId ?? null,
                taxRatePercent,
                taxCodeId: l.taxCodeId ?? null,
                taxMinor: taxMinor.toString(),
                taxAmount: Money.ofMinor(taxMinor, inv.currency).toDecimalString(),
                description: l.description,
                quantity: l.quantity,
                unitPriceMinor: l.unitPriceMinor.toString(),
                unitPrice: Money.ofMinor(l.unitPriceMinor, inv.currency).toDecimalString(),
                lineTotalMinor: l.lineTotalMinor.toString(),
                lineTotal: Money.ofMinor(l.lineTotalMinor, inv.currency).toDecimalString(),
              };
            }),
          }
        : {}),
    };
  }
}
