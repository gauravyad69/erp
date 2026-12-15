import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import NotificationsPage from './NotificationsPage';
import { getNotifications } from '../api';

vi.mock('../api', () => ({
  getNotifications: vi.fn(),
}));

const getNotificationsMock = vi.mocked(getNotifications);

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <NotificationsPage />
    </QueryClientProvider>,
  );
}

describe('NotificationsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getNotificationsMock.mockResolvedValue([
      {
        id: 'notif-1',
        type: 'sales.invoice.issued',
        title: 'Invoice issued',
        body: 'Invoice INV-1 was issued.',
        aggregateType: 'invoice',
        aggregateId: 'invoice-1',
        readAt: null,
        createdAt: '2026-12-15T10:00:00.000Z',
      },
      {
        id: 'notif-2',
        type: 'payment.received',
        title: 'Payment received',
        body: 'Payment was received.',
        aggregateType: 'payment',
        aggregateId: 'payment-1',
        readAt: '2026-12-15T11:00:00.000Z',
        createdAt: '2026-12-15T09:00:00.000Z',
      },
    ]);
  });

  it('lists notifications and badges unread ones', async () => {
    renderPage();

    expect(await screen.findByText('Invoice issued')).toBeInTheDocument();
    expect(screen.getByText('Invoice INV-1 was issued.')).toBeInTheDocument();
    expect(screen.getByText('sales.invoice.issued')).toBeInTheDocument();
    expect(screen.getByText('2026-12-15T10:00:00.000Z')).toBeInTheDocument();
    expect(screen.getByText('Unread')).toBeInTheDocument();
    expect(screen.getByText('Read')).toBeInTheDocument();
    expect(getNotificationsMock).toHaveBeenCalledWith();
  });
});
