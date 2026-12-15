import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BankingPage from './BankingPage';
import {
  createBankAccount,
  getBankAccounts,
  getStatementLines,
  importStatement,
  matchStatementLine,
  unmatchStatementLine,
} from '../api';

vi.mock('../api', () => ({
  createBankAccount: vi.fn(),
  getBankAccounts: vi.fn(),
  getStatementLines: vi.fn(),
  importStatement: vi.fn(),
  matchStatementLine: vi.fn(),
  unmatchStatementLine: vi.fn(),
}));

const createBankAccountMock = vi.mocked(createBankAccount);
const getBankAccountsMock = vi.mocked(getBankAccounts);
const getStatementLinesMock = vi.mocked(getStatementLines);
const importStatementMock = vi.mocked(importStatement);
const matchStatementLineMock = vi.mocked(matchStatementLine);
const unmatchStatementLineMock = vi.mocked(unmatchStatementLine);

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <BankingPage />
    </QueryClientProvider>,
  );
}

describe('BankingPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getBankAccountsMock.mockResolvedValue([
      {
        id: 'bank-1',
        code: 'BANK-1',
        name: 'Operating',
        glAccountId: 'gl-1010',
        currency: 'USD',
        openingBalanceMinor: '100000',
      },
    ]);
    getStatementLinesMock.mockResolvedValue([
      {
        id: 'line-1',
        txnDate: '2026-12-01',
        description: 'Customer receipt',
        amountMinor: '25000',
        reference: 'REF-1',
        matchedPaymentId: null,
        matchedJournalId: null,
      },
      {
        id: 'line-2',
        txnDate: '2026-12-02',
        description: 'Bank fee',
        amountMinor: '-5000',
        reference: null,
        matchedPaymentId: 'payment-9',
        matchedJournalId: null,
      },
    ]);
    createBankAccountMock.mockResolvedValue({
      id: 'bank-2',
      code: 'BANK-2',
      name: 'Savings',
      glAccountId: 'gl-1010',
      currency: 'USD',
      openingBalanceMinor: '0',
    });
    importStatementMock.mockResolvedValue({ imported: 2 });
    matchStatementLineMock.mockResolvedValue({
      id: 'line-1',
      txnDate: '2026-12-01',
      description: 'Customer receipt',
      amountMinor: '25000',
      reference: 'REF-1',
      matchedPaymentId: 'payment-uuid-1',
      matchedJournalId: null,
    });
    unmatchStatementLineMock.mockResolvedValue({
      id: 'line-2',
      txnDate: '2026-12-02',
      description: 'Bank fee',
      amountMinor: '-5000',
      reference: null,
      matchedPaymentId: null,
      matchedJournalId: null,
    });
  });

  it('lists bank accounts and shows statement lines with matched badges after selecting an account', async () => {
    renderPage();

    expect(await screen.findByText('Operating')).toBeInTheDocument();
    expect(screen.getByText('1000.00')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'View' }));

    expect(await screen.findByText('Customer receipt')).toBeInTheDocument();
    expect(getStatementLinesMock).toHaveBeenCalledWith('bank-1', false);
    expect(screen.getByText('250.00')).toBeInTheDocument();
    expect(screen.getByText('-50.00')).toBeInTheDocument();
    expect(screen.getByText('Matched')).toBeInTheDocument();
    expect(screen.getByText('payment-9')).toBeInTheDocument();
    expect(screen.getByText('Unmatched')).toBeInTheDocument();
  });

  it('matches an unmatched line to a payment by payment id', async () => {
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'View' }));
    expect(await screen.findByText('Customer receipt')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Payment ID'), {
      target: { value: 'payment-uuid-1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Match' }));

    expect(await screen.findByText('Statement line matched.')).toBeInTheDocument();
    expect(matchStatementLineMock).toHaveBeenCalledWith('line-1', {
      paymentId: 'payment-uuid-1',
    });
  });

  it('unmatches a matched line', async () => {
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'View' }));
    expect(await screen.findByText('Bank fee')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Unmatch' }));

    expect(await screen.findByText('Statement line unmatched.')).toBeInTheDocument();
    expect(unmatchStatementLineMock).toHaveBeenCalledWith('line-2');
  });

  it('imports statement CSV for the selected account', async () => {
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'View' }));
    expect(await screen.findByText('Customer receipt')).toBeInTheDocument();

    const csv = 'date,description,amount,reference\n2026-12-03,Receipt,10.00,REF-9';
    fireEvent.change(screen.getByLabelText('Statement CSV'), { target: { value: csv } });
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));

    expect(await screen.findByText('Imported 2 lines.')).toBeInTheDocument();
    expect(importStatementMock).toHaveBeenCalledWith('bank-1', csv);
  });

  it('creates a bank account with the typed currency', async () => {
    renderPage();

    expect(await screen.findByText('Operating')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'BANK-2' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Savings' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));

    expect(await screen.findByText('Bank account created.')).toBeInTheDocument();
    expect(createBankAccountMock.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ code: 'BANK-2', name: 'Savings', currency: 'USD' }),
    );
  });
});
