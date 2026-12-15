import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import InvoicesPage from './InvoicesPage';
import { createInvoice, getInvoices, getItems, getTaxCodes, getWarehouses } from '../api';

vi.mock('../api', () => ({
  createInvoice: vi.fn(),
  getInvoices: vi.fn(),
  getItems: vi.fn(),
  getTaxCodes: vi.fn(),
  getWarehouses: vi.fn(),
}));

const createInvoiceMock = vi.mocked(createInvoice);
const getInvoicesMock = vi.mocked(getInvoices);
const getItemsMock = vi.mocked(getItems);
const getTaxCodesMock = vi.mocked(getTaxCodes);
const getWarehousesMock = vi.mocked(getWarehouses);

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <InvoicesPage />
    </QueryClientProvider>,
  );
}

describe('InvoicesPage tax codes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getInvoicesMock.mockResolvedValue([]);
    getItemsMock.mockResolvedValue([]);
    getWarehousesMock.mockResolvedValue([]);
    getTaxCodesMock.mockResolvedValue([
      {
        id: 'tax-1',
        code: 'VAT10',
        name: 'VAT 10%',
        ratePercent: '10',
        salesAccountId: null,
        isActive: true,
      },
    ]);
    createInvoiceMock.mockResolvedValue({
      id: 'invoice-1',
      number: 'INV-1',
      customerName: 'Acme Inc.',
      total: '110.00',
      netTotal: '100.00',
      taxTotal: '10.00',
      status: 'posted',
      currency: 'USD',
    });
  });

  it('sends taxCodeId for lines whose tax code is selected', async () => {
    renderPage();

    expect(await screen.findByText('VAT10 · VAT 10% (10%)')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Customer'), { target: { value: 'Acme Inc.' } });
    fireEvent.change(screen.getByLabelText('Description'), {
      target: { value: 'Consulting services' },
    });
    fireEvent.change(screen.getByLabelText('Unit price'), { target: { value: '100.00' } });
    fireEvent.change(screen.getByLabelText('Account code'), { target: { value: '4000' } });
    fireEvent.change(screen.getByLabelText('Tax code'), { target: { value: 'tax-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create invoice' }));

    expect(await screen.findByText('Invoice created.')).toBeInTheDocument();
    expect(createInvoiceMock).toHaveBeenCalledTimes(1);
    const input = createInvoiceMock.mock.calls[0]?.[0];
    expect(input).toEqual(
      expect.objectContaining({ customerName: 'Acme Inc.', currency: 'USD' }),
    );
    expect(input?.lines[0]).toEqual(
      expect.objectContaining({
        description: 'Consulting services',
        accountCode: '4000',
        taxCodeId: 'tax-1',
      }),
    );
    expect(input?.lines[0]).not.toHaveProperty('taxRatePercent');
  });

  it('omits taxCodeId when no tax code is selected', async () => {
    renderPage();

    expect(await screen.findByText('VAT10 · VAT 10% (10%)')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Customer'), { target: { value: 'Acme Inc.' } });
    fireEvent.change(screen.getByLabelText('Description'), {
      target: { value: 'Consulting services' },
    });
    fireEvent.change(screen.getByLabelText('Account code'), { target: { value: '4000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create invoice' }));

    expect(await screen.findByText('Invoice created.')).toBeInTheDocument();
    const input = createInvoiceMock.mock.calls[0]?.[0];
    expect(input?.lines[0]).not.toHaveProperty('taxCodeId');
  });
});
