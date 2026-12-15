import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import JournalsPage from './JournalsPage';
import { closePeriod, getJournal, getJournals, getPeriods, postJournal, reverseJournal } from '../api';

vi.mock('../api', () => ({
  closePeriod: vi.fn(),
  getJournal: vi.fn(),
  getJournals: vi.fn(),
  getPeriods: vi.fn(),
  postJournal: vi.fn(),
  reverseJournal: vi.fn(),
}));

const getJournalsMock = vi.mocked(getJournals);
const getJournalMock = vi.mocked(getJournal);
const getPeriodsMock = vi.mocked(getPeriods);
const postJournalMock = vi.mocked(postJournal);
const reverseJournalMock = vi.mocked(reverseJournal);
const closePeriodMock = vi.mocked(closePeriod);

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <JournalsPage />
    </QueryClientProvider>,
  );
}

describe('JournalsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getJournalsMock.mockResolvedValue([
      {
        id: 'journal-draft',
        number: null,
        postingDate: '2026-12-15',
        memo: 'Draft memo',
        status: 'draft',
        sourceModule: null,
        sourceType: null,
        createdAt: '2026-12-15T00:00:00.000Z',
      },
      {
        id: 'journal-posted',
        number: 'JV-1',
        postingDate: '2026-12-14',
        memo: 'Posted memo',
        status: 'posted',
        sourceModule: 'sales',
        sourceType: 'invoice',
        createdAt: '2026-12-14T00:00:00.000Z',
      },
    ]);
    getJournalMock.mockResolvedValue({
      id: 'journal-posted',
      number: 'JV-1',
      postingDate: '2026-12-14',
      memo: 'Posted memo',
      status: 'posted',
      sourceModule: 'sales',
      sourceType: 'invoice',
      createdAt: '2026-12-14T00:00:00.000Z',
      lines: [
        {
          accountId: 'account-1',
          debitMinor: '129900',
          creditMinor: '0',
          currency: 'USD',
          description: 'Receivable',
        },
        {
          accountId: 'account-2',
          debitMinor: '0',
          creditMinor: '129900',
          currency: 'USD',
          description: 'Revenue',
        },
      ],
    });
    getPeriodsMock.mockResolvedValue([
      { id: 'period-open', code: '2026-12', startDate: '2026-12-01', endDate: '2026-12-31', isClosed: false },
      { id: 'period-closed', code: '2026-11', startDate: '2026-11-01', endDate: '2026-11-30', isClosed: true },
    ]);
    postJournalMock.mockResolvedValue({
      id: 'journal-draft',
      number: 'JV-2',
      postingDate: '2026-12-15',
      memo: 'Draft memo',
      status: 'posted',
      sourceModule: null,
      sourceType: null,
      createdAt: '2026-12-15T00:00:00.000Z',
    });
    reverseJournalMock.mockResolvedValue({
      id: 'journal-reversal',
      number: 'JV-3',
      postingDate: '2026-12-15',
      memo: 'Reversal of JV-1',
      status: 'posted',
      sourceModule: null,
      sourceType: null,
      createdAt: '2026-12-15T00:00:00.000Z',
    });
    closePeriodMock.mockResolvedValue({
      id: 'period-open',
      code: '2026-12',
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      isClosed: true,
    });
  });

  it('lists journals, gates Post/Reverse by status, and expands lines formatted from minor units', async () => {
    renderPage();

    expect(await screen.findByText('Draft memo')).toBeInTheDocument();
    expect(screen.getByText('JV-1')).toBeInTheDocument();
    expect(screen.getByText('sales.invoice')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Post' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reverse' })).toBeInTheDocument();

    fireEvent.click(screen.getByText('Posted memo'));

    const debit = await screen.findAllByText('1299.00');
    expect(debit).toHaveLength(2);
    expect(screen.getByText('account-1')).toBeInTheDocument();
    expect(screen.getAllByText('0.00')).toHaveLength(2);
    expect(getJournalMock).toHaveBeenCalledWith('journal-posted');
  });

  it('posts drafts and reverses posted journals with today as the posting date', async () => {
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Post' }));
    expect(await screen.findByText('Journal posted.')).toBeInTheDocument();
    expect(postJournalMock).toHaveBeenCalledWith('journal-draft');

    fireEvent.click(screen.getByRole('button', { name: 'Reverse' }));
    expect(await screen.findByText('Journal reversed.')).toBeInTheDocument();
    expect(reverseJournalMock).toHaveBeenCalledWith(
      'journal-posted',
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    );
  });

  it('closes an open period after confirmation and hides Close for closed periods', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderPage();

    expect(await screen.findByText('2026-12')).toBeInTheDocument();
    expect(screen.getByText('Open')).toBeInTheDocument();
    expect(screen.getByText('Closed')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Close' })).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('2026-12'));
    expect(await screen.findByText('Period closed.')).toBeInTheDocument();
    expect(closePeriodMock).toHaveBeenCalledWith('period-open');
    confirmSpy.mockRestore();
  });
});
