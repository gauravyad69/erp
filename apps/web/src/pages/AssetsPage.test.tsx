import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AssetsPage from './AssetsPage';
import { createAsset, depreciateAsset, disposeAsset, getAssets } from '../api';
import type { Asset } from '../api';

vi.mock('../api', () => ({
  createAsset: vi.fn(),
  depreciateAsset: vi.fn(),
  disposeAsset: vi.fn(),
  getAssets: vi.fn(),
}));

const createAssetMock = vi.mocked(createAsset);
const depreciateAssetMock = vi.mocked(depreciateAsset);
const disposeAssetMock = vi.mocked(disposeAsset);
const getAssetsMock = vi.mocked(getAssets);

const ACTIVE_ASSET: Asset = {
  id: 'asset-1',
  code: 'FA-1',
  name: 'Laptop',
  costMinor: '120000',
  salvageMinor: '0',
  depreciatedMinor: '20000',
  usefulLifeMonths: 36,
  acquisitionDate: '2026-01-15',
  status: 'active',
  currency: 'USD',
};

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AssetsPage />
    </QueryClientProvider>,
  );
}

describe('AssetsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getAssetsMock.mockResolvedValue([
      ACTIVE_ASSET,
      {
        id: 'asset-2',
        code: 'FA-2',
        name: 'Desk',
        costMinor: '50000',
        salvageMinor: '0',
        depreciatedMinor: '50000',
        usefulLifeMonths: 60,
        acquisitionDate: '2025-06-01',
        status: 'disposed',
        currency: 'USD',
      },
    ]);
    createAssetMock.mockResolvedValue(ACTIVE_ASSET);
    depreciateAssetMock.mockResolvedValue(ACTIVE_ASSET);
    disposeAssetMock.mockResolvedValue({ ...ACTIVE_ASSET, status: 'disposed' });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lists assets with cost and depreciated amounts formatted from minor units', async () => {
    renderPage();

    expect(await screen.findByText('Laptop')).toBeInTheDocument();
    expect(screen.getByText('1200.00')).toBeInTheDocument();
    expect(screen.getByText('200.00')).toBeInTheDocument();
    expect(screen.getByText('active')).toBeInTheDocument();
    expect(screen.getByText('disposed')).toBeInTheDocument();

    // Actions are only offered for the active asset.
    expect(screen.getAllByRole('button', { name: 'Depreciate' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Dispose' })).toHaveLength(1);
  });

  it('depreciates through today after confirmation', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Depreciate' }));

    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('FA-1'));
    expect(await screen.findByText('Depreciation posted.')).toBeInTheDocument();
    expect(depreciateAssetMock).toHaveBeenCalledWith(
      'asset-1',
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    );
    confirmSpy.mockRestore();
  });

  it('does not depreciate when confirmation is declined', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Depreciate' }));

    expect(await screen.findByText('Laptop')).toBeInTheDocument();
    expect(depreciateAssetMock).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it('disposes an active asset after confirmation', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Dispose' }));

    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('FA-1'));
    expect(await screen.findByText('Asset disposed.')).toBeInTheDocument();
    expect(disposeAssetMock).toHaveBeenCalledWith('asset-1');
    confirmSpy.mockRestore();
  });

  it('creates an asset converting the decimal cost to minor units', async () => {
    renderPage();

    expect(await screen.findByText('Laptop')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'FA-9' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Monitor' } });
    fireEvent.change(screen.getByLabelText('Cost'), { target: { value: '250.50' } });
    fireEvent.change(screen.getByLabelText('Life (months)'), { target: { value: '24' } });
    fireEvent.change(screen.getByLabelText('Acquisition date'), {
      target: { value: '2026-01-15' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));

    expect(await screen.findByText('Asset created.')).toBeInTheDocument();
    expect(createAssetMock.mock.calls[0]?.[0]).toEqual({
      code: 'FA-9',
      name: 'Monitor',
      costMinor: '25050',
      usefulLifeMonths: 24,
      acquisitionDate: '2026-01-15',
    });
  });
});
