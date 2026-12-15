import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ReportsPage from './ReportsPage';
import {
  getApAging,
  getArAging,
  getBalanceSheet,
  getGeneralLedger,
  getInventoryValuation,
  getProfitLoss,
  getTaxReport,
} from '../api';

vi.mock('../api', () => ({
  getApAging: vi.fn(),
  getArAging: vi.fn(),
  getBalanceSheet: vi.fn(),
  getGeneralLedger: vi.fn(),
  getInventoryValuation: vi.fn(),
  getProfitLoss: vi.fn(),
  getTaxReport: vi.fn(),
}));

const getProfitLossMock = vi.mocked(getProfitLoss);
const getBalanceSheetMock = vi.mocked(getBalanceSheet);
const getGeneralLedgerMock = vi.mocked(getGeneralLedger);
const getArAgingMock = vi.mocked(getArAging);
const getApAgingMock = vi.mocked(getApAging);
const getInventoryValuationMock = vi.mocked(getInventoryValuation);
const getTaxReportMock = vi.mocked(getTaxReport);

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ReportsPage />
    </QueryClientProvider>,
  );
}

describe('ReportsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getProfitLossMock.mockResolvedValue({
      from: '2026-01-01',
      to: '2026-12-15',
      currency: 'USD',
      rows: [
        { accountCode: '4000', accountName: 'Sales', type: 'income', amount: '90.00' },
        { accountCode: '5100', accountName: 'Rent', type: 'expense', amount: '25.00' },
      ],
      totalIncome: '90.00',
      totalExpenses: '25.00',
      netProfit: '65.00',
    });
    getBalanceSheetMock.mockResolvedValue({
      asOf: '2026-12-15',
      currency: 'USD',
      sections: {
        assets: [{ accountCode: '1010', accountName: 'Cash', amount: '110.41' }],
        liabilities: [{ accountCode: '2010', accountName: 'Payables', amount: '40.42' }],
        equity: [{ accountCode: '3000', accountName: 'Retained earnings', amount: '69.99' }],
      },
      totalAssets: '110.41',
      totalLiabilities: '40.42',
      totalEquity: '69.99',
      balanced: true,
    });
    getGeneralLedgerMock.mockResolvedValue({
      currency: 'USD',
      rows: [
        {
          journalNumber: 'JV-9',
          postingDate: '2026-12-01',
          memo: 'Receipt',
          accountCode: '1010',
          accountName: 'Cash',
          description: 'Customer payment',
          debit: '12.34',
          credit: '0.00',
          runningBalance: '12.34',
        },
      ],
    });
    getArAgingMock.mockResolvedValue({
      asOf: '2026-12-15',
      currencies: {
        USD: { current: '70.11', d1_30: '1.11', d31_60: '2.11', d61_90: '3.11', over90: '4.11' },
      },
    });
    getApAgingMock.mockResolvedValue({
      asOf: '2026-12-15',
      currencies: {
        USD: { current: '30.22', d1_30: '1.22', d31_60: '2.22', d61_90: '3.22', over90: '4.22' },
      },
    });
    getInventoryValuationMock.mockResolvedValue({
      currency: 'USD',
      rows: [
        { sku: 'WIDGET-1', name: 'Widget', quantity: '4', avgCostMinor: '500', valueMinor: '2000' },
      ],
      total: '20.00',
    });
    getTaxReportMock.mockResolvedValue({
      from: '2026-01-01',
      to: '2026-12-15',
      currency: 'USD',
      rows: [
        { taxRatePercent: '10.0000', taxMinor: '1000', taxTotal: '10.00', lineCount: 3, currency: 'USD' },
        { taxRatePercent: '20.0000', taxMinor: '500', taxTotal: '5.00', lineCount: 1, currency: 'USD' },
      ],
    });
  });

  it('loads every report section with formatted amounts', async () => {
    renderPage();

    expect(await screen.findByText('Sales')).toBeInTheDocument();
    expect(screen.getByText('Rent')).toBeInTheDocument();
    expect(screen.getAllByText('90.00').length).toBeGreaterThan(0);
    expect(screen.getByText('65.00')).toBeInTheDocument();

    expect((await screen.findAllByText('Cash')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('110.41').length).toBeGreaterThan(0);
    expect(screen.getByText('Balanced')).toBeInTheDocument();

    expect(await screen.findByText('JV-9')).toBeInTheDocument();
    expect(screen.getByText('Customer payment')).toBeInTheDocument();
    expect(screen.getAllByText('12.34').length).toBeGreaterThan(0);

    expect(await screen.findByText('Accounts receivable')).toBeInTheDocument();
    expect(screen.getByText('70.11')).toBeInTheDocument();
    expect(screen.getByText('Accounts payable')).toBeInTheDocument();
    expect(screen.getByText('30.22')).toBeInTheDocument();

    expect(await screen.findByText('WIDGET-1')).toBeInTheDocument();
    expect(screen.getByText('Widget')).toBeInTheDocument();
    expect(screen.getAllByText('20.00').length).toBeGreaterThan(0);

    expect(await screen.findByText('10%')).toBeInTheDocument();
    expect(screen.getByText('15.00')).toBeInTheDocument();

    const year = new Date().getUTCFullYear();
    expect(getProfitLossMock).toHaveBeenCalledWith(
      `${year}-01-01`,
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    );
    expect(getBalanceSheetMock).toHaveBeenCalledWith(
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    );
    expect(getTaxReportMock).toHaveBeenCalledWith(
      `${year}-01-01`,
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    );
  });

  it('refetches the general ledger when the account code filter changes', async () => {
    renderPage();

    expect(await screen.findByText('JV-9')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Account code'), { target: { value: '1010' } });

    await waitFor(() => {
      expect(getGeneralLedgerMock).toHaveBeenCalledWith(
        expect.objectContaining({ accountCode: '1010', limit: 500 }),
      );
    });
  });
});
