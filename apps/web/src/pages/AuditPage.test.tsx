import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AuditPage from './AuditPage';
import { getAuditLogs } from '../api';

vi.mock('../api', () => ({
  getAuditLogs: vi.fn(),
}));

const getAuditLogsMock = vi.mocked(getAuditLogs);

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuditPage />
    </QueryClientProvider>,
  );
}

describe('AuditPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getAuditLogsMock.mockResolvedValue([
      {
        id: 'log-1',
        action: 'journal.posted',
        entityType: 'journal',
        entityId: 'journal-1',
        actorUserId: 'user-9',
        before: null,
        after: { status: 'posted' },
        createdAt: '2026-12-15T10:00:00.000Z',
      },
    ]);
  });

  it('lists audit logs with a limit of 100', async () => {
    renderPage();

    expect(await screen.findByText('2026-12-15T10:00:00.000Z')).toBeInTheDocument();
    expect(screen.getByText('journal.posted')).toBeInTheDocument();
    expect(screen.getByText('journal')).toBeInTheDocument();
    expect(screen.getByText('journal-1')).toBeInTheDocument();
    expect(screen.getByText('user-9')).toBeInTheDocument();
    expect(getAuditLogsMock).toHaveBeenCalledWith(100);
  });
});
