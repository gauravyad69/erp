import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  getApAging,
  getArAging,
  getBalanceSheet,
  getGeneralLedger,
  getInventoryValuation,
  getProfitLoss,
  getTaxReport,
} from '../api';
import type { AgingReport, BalanceSheetRow, TaxReportRow } from '../api';
import { formatDecimalString, formatMinorUnits } from '../lib/money';

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function yearStart(): string {
  return `${new Date().getUTCFullYear()}-01-01`;
}

/** Report amounts arrive as decimal strings (with a minor-unit twin); prefer the decimal. */
function formatAmount(
  amount: string | undefined,
  amountMinor: string | undefined,
  currency: string,
): string {
  if (amount !== undefined) return formatDecimalString(amount);
  if (amountMinor !== undefined) return formatMinorUnits(amountMinor, currency);
  return formatDecimalString('0');
}

/** Tax rows sum minor units as strings; format those (falling back to the decimal total). */
function formatTaxAmount(row: TaxReportRow, fallbackCurrency: string): string {
  const currency = row.currency ?? fallbackCurrency;
  if (row.taxMinor) return formatMinorUnits(row.taxMinor, currency);
  return formatDecimalString(row.taxTotal ?? '0');
}

/** Trim insignificant trailing zeros from a percent string ("10.0000" -> "10"). */
function formatRatePercent(ratePercent: string): string {
  if (!ratePercent.includes('.')) return ratePercent;
  return ratePercent.replace(/\.?0+$/, '');
}

function BalanceSheetSection({
  title,
  rows,
  currency,
}: {
  title: string;
  rows: BalanceSheetRow[];
  currency: string;
}) {
  return (
    <>
      <h3 className="subsection-title">{title}</h3>
      <table className="table">
        <thead>
          <tr>
            <th>Code</th>
            <th>Account</th>
            <th>Amount</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.accountCode}>
              <td className="mono">{row.accountCode}</td>
              <td>{row.accountName}</td>
              <td className="mono">{formatAmount(row.amount, row.amountMinor, currency)}</td>
            </tr>
          ))}
          {rows.length === 0 ? (
            <tr>
              <td className="muted" colSpan={3}>
                No balances.
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </>
  );
}

const AGING_BUCKETS: { key: 'current' | 'd1_30' | 'd31_60' | 'd61_90' | 'over90'; label: string }[] = [
  { key: 'current', label: 'Current' },
  { key: 'd1_30', label: '1–30 days' },
  { key: 'd31_60', label: '31–60 days' },
  { key: 'd61_90', label: '61–90 days' },
  { key: 'over90', label: 'Over 90 days' },
];

function AgingSection({ title, report }: { title: string; report: AgingReport }) {
  const currencies = Object.entries(report.currencies);
  return (
    <>
      <h3 className="subsection-title">{title}</h3>
      {currencies.length === 0 ? <p className="muted">No open balances.</p> : null}
      {currencies.map(([currency, buckets]) => (
        <div key={currency}>
          <h4 className="subsection-title">{currency}</h4>
          <table className="table">
            <thead>
              <tr>
                <th>Bucket</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>
              {AGING_BUCKETS.map((bucket) => (
                <tr key={bucket.key}>
                  <td>{bucket.label}</td>
                  <td className="mono">{formatDecimalString(buckets[bucket.key] ?? '0')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </>
  );
}

export default function ReportsPage() {
  const [plFrom, setPlFrom] = useState(yearStart);
  const [plTo, setPlTo] = useState(today);
  const [asOf, setAsOf] = useState(today);
  const [glAccountCode, setGlAccountCode] = useState('');
  const [glFrom, setGlFrom] = useState(yearStart);
  const [glTo, setGlTo] = useState(today);
  const [agingAsOf, setAgingAsOf] = useState(today);
  const [taxFrom, setTaxFrom] = useState(yearStart);
  const [taxTo, setTaxTo] = useState(today);

  const profitLossQuery = useQuery({
    queryKey: ['reports', 'profit-loss', plFrom, plTo],
    queryFn: () => getProfitLoss(plFrom, plTo),
    enabled: plFrom !== '' && plTo !== '',
  });

  const balanceSheetQuery = useQuery({
    queryKey: ['reports', 'balance-sheet', asOf],
    queryFn: () => getBalanceSheet(asOf),
    enabled: asOf !== '',
  });

  const generalLedgerQuery = useQuery({
    queryKey: ['reports', 'general-ledger', glAccountCode, glFrom, glTo],
    queryFn: () =>
      getGeneralLedger({
        accountCode: glAccountCode.trim() || undefined,
        from: glFrom || undefined,
        to: glTo || undefined,
        limit: 500,
      }),
  });

  const arAgingQuery = useQuery({
    queryKey: ['reports', 'ar-aging', agingAsOf],
    queryFn: () => getArAging(agingAsOf || undefined),
    enabled: agingAsOf !== '',
  });

  const apAgingQuery = useQuery({
    queryKey: ['reports', 'ap-aging', agingAsOf],
    queryFn: () => getApAging(agingAsOf || undefined),
    enabled: agingAsOf !== '',
  });

  const valuationQuery = useQuery({
    queryKey: ['reports', 'inventory-valuation'],
    queryFn: getInventoryValuation,
  });

  const taxReportQuery = useQuery({
    queryKey: ['reports', 'tax-report', taxFrom, taxTo],
    queryFn: () => getTaxReport(taxFrom, taxTo),
    enabled: taxFrom !== '' && taxTo !== '',
  });

  const taxTotalMinor =
    taxReportQuery.data?.rows.reduce((sum, row) => sum + BigInt(row.taxMinor || '0'), 0n) ?? 0n;
  const taxLineCount =
    taxReportQuery.data?.rows.reduce((sum, row) => sum + row.lineCount, 0) ?? 0;
  // Minor units are only summable across rows within a single currency.
  const taxCurrencies = [
    ...new Set(
      (taxReportQuery.data?.rows ?? []).map(
        (row) => row.currency ?? taxReportQuery.data?.currency ?? 'USD',
      ),
    ),
  ];
  const taxCurrency = taxCurrencies[0] ?? 'USD';

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">Reports</h1>
          <p className="muted">Financial and operational reports for this tenant.</p>
        </div>
      </div>

      <div className="card">
        <h2 className="section-title">Profit &amp; loss</h2>
        <div className="form-row">
          <label className="field field-inline" htmlFor="pl-from">
            <span className="field-label">From</span>
            <input
              id="pl-from"
              className="input"
              type="date"
              value={plFrom}
              onChange={(event) => setPlFrom(event.target.value)}
            />
          </label>
          <label className="field field-inline" htmlFor="pl-to">
            <span className="field-label">To</span>
            <input
              id="pl-to"
              className="input"
              type="date"
              value={plTo}
              onChange={(event) => setPlTo(event.target.value)}
            />
          </label>
        </div>
        {profitLossQuery.isLoading ? <p className="muted">Loading profit &amp; loss…</p> : null}
        {profitLossQuery.isError ? (
          <div className="alert alert-error" role="alert">
            {profitLossQuery.error instanceof Error
              ? profitLossQuery.error.message
              : 'Failed to load profit & loss.'}
          </div>
        ) : null}
        {profitLossQuery.data ? (
          <>
            <table className="table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Account</th>
                  <th>Type</th>
                  <th>Amount</th>
                </tr>
              </thead>
              <tbody>
                {profitLossQuery.data.rows.map((row) => (
                  <tr key={row.accountCode}>
                    <td className="mono">{row.accountCode}</td>
                    <td>{row.accountName}</td>
                    <td>{row.type}</td>
                    <td className="mono">
                      {formatAmount(row.amount, row.amountMinor, profitLossQuery.data.currency)}
                    </td>
                  </tr>
                ))}
                {profitLossQuery.data.rows.length === 0 ? (
                  <tr>
                    <td className="muted" colSpan={4}>
                      No income or expenses in this period.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
            <p className="muted">
              Total income:{' '}
              <span className="mono">
                {formatAmount(
                  profitLossQuery.data.totalIncome,
                  profitLossQuery.data.totalIncomeMinor,
                  profitLossQuery.data.currency,
                )}
              </span>{' '}
              {profitLossQuery.data.currency}
            </p>
            <p className="muted">
              Total expenses:{' '}
              <span className="mono">
                {formatAmount(
                  profitLossQuery.data.totalExpenses,
                  profitLossQuery.data.totalExpensesMinor,
                  profitLossQuery.data.currency,
                )}
              </span>{' '}
              {profitLossQuery.data.currency}
            </p>
            <p>
              Net profit:{' '}
              <span className="mono">
                {formatAmount(
                  profitLossQuery.data.netProfit,
                  profitLossQuery.data.netProfitMinor,
                  profitLossQuery.data.currency,
                )}
              </span>{' '}
              {profitLossQuery.data.currency}
            </p>
          </>
        ) : null}
      </div>

      <div className="card stacked-card">
        <h2 className="section-title">Balance sheet</h2>
        <div className="form-row">
          <label className="field field-inline" htmlFor="bs-asof">
            <span className="field-label">As of</span>
            <input
              id="bs-asof"
              className="input"
              type="date"
              value={asOf}
              onChange={(event) => setAsOf(event.target.value)}
            />
          </label>
        </div>
        {balanceSheetQuery.isLoading ? <p className="muted">Loading balance sheet…</p> : null}
        {balanceSheetQuery.isError ? (
          <div className="alert alert-error" role="alert">
            {balanceSheetQuery.error instanceof Error
              ? balanceSheetQuery.error.message
              : 'Failed to load balance sheet.'}
          </div>
        ) : null}
        {balanceSheetQuery.data ? (
          <>
            <BalanceSheetSection
              title="Assets"
              rows={balanceSheetQuery.data.sections.assets}
              currency={balanceSheetQuery.data.currency}
            />
            <BalanceSheetSection
              title="Liabilities"
              rows={balanceSheetQuery.data.sections.liabilities}
              currency={balanceSheetQuery.data.currency}
            />
            <BalanceSheetSection
              title="Equity"
              rows={balanceSheetQuery.data.sections.equity}
              currency={balanceSheetQuery.data.currency}
            />
            <p className="muted">
              Total assets:{' '}
              <span className="mono">
                {formatAmount(
                  balanceSheetQuery.data.totalAssets,
                  balanceSheetQuery.data.totalAssetsMinor,
                  balanceSheetQuery.data.currency,
                )}
              </span>{' '}
              {balanceSheetQuery.data.currency}
            </p>
            <p className="muted">
              Total liabilities:{' '}
              <span className="mono">
                {formatAmount(
                  balanceSheetQuery.data.totalLiabilities,
                  balanceSheetQuery.data.totalLiabilitiesMinor,
                  balanceSheetQuery.data.currency,
                )}
              </span>{' '}
              {balanceSheetQuery.data.currency}
            </p>
            <p className="muted">
              Total equity:{' '}
              <span className="mono">
                {formatAmount(
                  balanceSheetQuery.data.totalEquity,
                  balanceSheetQuery.data.totalEquityMinor,
                  balanceSheetQuery.data.currency,
                )}
              </span>{' '}
              {balanceSheetQuery.data.currency}
            </p>
            <p>
              {balanceSheetQuery.data.balanced ? (
                <span className="badge badge-success">Balanced</span>
              ) : (
                <span className="badge badge-error">Out of balance</span>
              )}
            </p>
          </>
        ) : null}
      </div>

      <div className="card stacked-card">
        <h2 className="section-title">General ledger</h2>
        <div className="form-row">
          <label className="field field-inline" htmlFor="gl-account">
            <span className="field-label">Account code</span>
            <input
              id="gl-account"
              className="input"
              value={glAccountCode}
              onChange={(event) => setGlAccountCode(event.target.value)}
              placeholder="All accounts"
            />
          </label>
          <label className="field field-inline" htmlFor="gl-from">
            <span className="field-label">GL from</span>
            <input
              id="gl-from"
              className="input"
              type="date"
              value={glFrom}
              onChange={(event) => setGlFrom(event.target.value)}
            />
          </label>
          <label className="field field-inline" htmlFor="gl-to">
            <span className="field-label">GL to</span>
            <input
              id="gl-to"
              className="input"
              type="date"
              value={glTo}
              onChange={(event) => setGlTo(event.target.value)}
            />
          </label>
        </div>
        {generalLedgerQuery.isLoading ? <p className="muted">Loading general ledger…</p> : null}
        {generalLedgerQuery.isError ? (
          <div className="alert alert-error" role="alert">
            {generalLedgerQuery.error instanceof Error
              ? generalLedgerQuery.error.message
              : 'Failed to load general ledger.'}
          </div>
        ) : null}
        {generalLedgerQuery.data ? (
          <table className="table">
            <thead>
              <tr>
                <th>Journal</th>
                <th>Date</th>
                <th>Memo</th>
                <th>Account</th>
                <th>Description</th>
                <th>Debit</th>
                <th>Credit</th>
                <th>Running balance</th>
              </tr>
            </thead>
            <tbody>
              {generalLedgerQuery.data.rows.map((row, index) => (
                <tr
                  key={`${row.journalNumber ?? 'draft'}-${row.postingDate}-${row.accountCode}-${index}`}
                >
                  <td className="mono">{row.journalNumber ?? '—'}</td>
                  <td>{row.postingDate}</td>
                  <td>{row.memo || '—'}</td>
                  <td>
                    <span className="mono">{row.accountCode}</span> {row.accountName}
                  </td>
                  <td>{row.description || '—'}</td>
                  <td className="mono">{formatDecimalString(row.debit)}</td>
                  <td className="mono">{formatDecimalString(row.credit)}</td>
                  <td className="mono">{formatDecimalString(row.runningBalance)}</td>
                </tr>
              ))}
              {generalLedgerQuery.data.rows.length === 0 ? (
                <tr>
                  <td className="muted" colSpan={8}>
                    No general ledger lines.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        ) : null}
      </div>

      <div className="card stacked-card">
        <h2 className="section-title">AR/AP aging</h2>
        <div className="form-row">
          <label className="field field-inline" htmlFor="aging-asof">
            <span className="field-label">Aging as of</span>
            <input
              id="aging-asof"
              className="input"
              type="date"
              value={agingAsOf}
              onChange={(event) => setAgingAsOf(event.target.value)}
            />
          </label>
        </div>
        {arAgingQuery.isLoading || apAgingQuery.isLoading ? (
          <p className="muted">Loading aging…</p>
        ) : null}
        {arAgingQuery.isError ? (
          <div className="alert alert-error" role="alert">
            {arAgingQuery.error instanceof Error
              ? arAgingQuery.error.message
              : 'Failed to load AR aging.'}
          </div>
        ) : null}
        {apAgingQuery.isError ? (
          <div className="alert alert-error" role="alert">
            {apAgingQuery.error instanceof Error
              ? apAgingQuery.error.message
              : 'Failed to load AP aging.'}
          </div>
        ) : null}
        {arAgingQuery.data ? <AgingSection title="Accounts receivable" report={arAgingQuery.data} /> : null}
        {apAgingQuery.data ? <AgingSection title="Accounts payable" report={apAgingQuery.data} /> : null}
      </div>

      <div className="card stacked-card">
        <h2 className="section-title">Inventory valuation</h2>
        {valuationQuery.isLoading ? <p className="muted">Loading valuation…</p> : null}
        {valuationQuery.isError ? (
          <div className="alert alert-error" role="alert">
            {valuationQuery.error instanceof Error
              ? valuationQuery.error.message
              : 'Failed to load inventory valuation.'}
          </div>
        ) : null}
        {valuationQuery.data ? (
          <>
            <table className="table">
              <thead>
                <tr>
                  <th>SKU</th>
                  <th>Name</th>
                  <th>Quantity</th>
                  <th>Avg cost</th>
                  <th>Value</th>
                </tr>
              </thead>
              <tbody>
                {valuationQuery.data.rows.map((row) => (
                  <tr key={row.sku}>
                    <td className="mono">{row.sku}</td>
                    <td>{row.name}</td>
                    <td className="mono">{row.quantity}</td>
                    <td className="mono">
                      {formatMinorUnits(row.avgCostMinor, valuationQuery.data.currency)}
                    </td>
                    <td className="mono">
                      {formatMinorUnits(row.valueMinor, valuationQuery.data.currency)}
                    </td>
                  </tr>
                ))}
                {valuationQuery.data.rows.length === 0 ? (
                  <tr>
                    <td className="muted" colSpan={5}>
                      No inventory items.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
            <p>
              Total:{' '}
              <span className="mono">
                {formatAmount(
                  valuationQuery.data.total,
                  valuationQuery.data.totalMinor,
                  valuationQuery.data.currency,
                )}
              </span>{' '}
              {valuationQuery.data.currency}
            </p>
          </>
        ) : null}
      </div>

      <div className="card stacked-card">
        <h2 className="section-title">Tax report</h2>
        <div className="form-row">
          <label className="field field-inline" htmlFor="tax-from">
            <span className="field-label">Tax from</span>
            <input
              id="tax-from"
              className="input"
              type="date"
              value={taxFrom}
              onChange={(event) => setTaxFrom(event.target.value)}
            />
          </label>
          <label className="field field-inline" htmlFor="tax-to">
            <span className="field-label">Tax to</span>
            <input
              id="tax-to"
              className="input"
              type="date"
              value={taxTo}
              onChange={(event) => setTaxTo(event.target.value)}
            />
          </label>
        </div>
        {taxReportQuery.isLoading ? <p className="muted">Loading tax report…</p> : null}
        {taxReportQuery.isError ? (
          <div className="alert alert-error" role="alert">
            {taxReportQuery.error instanceof Error
              ? taxReportQuery.error.message
              : 'Failed to load tax report.'}
          </div>
        ) : null}
        {taxReportQuery.data ? (
          <table className="table">
            <thead>
              <tr>
                <th>Tax rate</th>
                <th>Tax</th>
                <th>Lines</th>
              </tr>
            </thead>
            <tbody>
              {taxReportQuery.data.rows.map((row, index) => (
                <tr key={`${row.taxRatePercent}-${index}`}>
                  <td className="mono">{formatRatePercent(row.taxRatePercent)}%</td>
                  <td className="mono">
                    {formatTaxAmount(row, taxReportQuery.data.currency ?? 'USD')}
                  </td>
                  <td className="mono">{row.lineCount}</td>
                </tr>
              ))}
              {taxReportQuery.data.rows.length === 0 ? (
                <tr>
                  <td className="muted" colSpan={3}>
                    No taxed invoice lines in this period.
                  </td>
                </tr>
              ) : taxCurrencies.length <= 1 ? (
                <tr>
                  <td>
                    <strong>Total</strong>
                  </td>
                  <td className="mono">
                    {formatMinorUnits(taxTotalMinor.toString(), taxCurrency)}
                  </td>
                  <td className="mono">{taxLineCount}</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        ) : null}
      </div>
    </section>
  );
}
