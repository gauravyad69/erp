import { useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createAsset, depreciateAsset, disposeAsset, getAssets } from '../api';
import type { Asset } from '../api';
import { decimalStringToMinorUnits, formatMinorUnits } from '../lib/money';

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function assetStatusBadge(status: string): string {
  if (status === 'disposed') return 'badge badge-muted';
  return 'badge badge-success';
}

export default function AssetsPage() {
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [cost, setCost] = useState('');
  const [usefulLifeMonths, setUsefulLifeMonths] = useState('');
  const [acquisitionDate, setAcquisitionDate] = useState(today);
  const [formError, setFormError] = useState<string | null>(null);

  const assetsQuery = useQuery({
    queryKey: ['assets'],
    queryFn: getAssets,
  });

  async function invalidateAssets(): Promise<void> {
    await queryClient.invalidateQueries({ queryKey: ['assets'] });
    await queryClient.invalidateQueries({ queryKey: ['trial-balance'] });
  }

  const createMutation = useMutation({
    mutationFn: createAsset,
    onSuccess: async () => {
      setCode('');
      setName('');
      setCost('');
      setUsefulLifeMonths('');
      setAcquisitionDate(today());
      await invalidateAssets();
    },
  });

  const depreciateMutation = useMutation({
    mutationFn: (input: { id: string; postingDate: string }) =>
      depreciateAsset(input.id, input.postingDate),
    onSuccess: invalidateAssets,
  });

  const disposeMutation = useMutation({
    mutationFn: (id: string) => disposeAsset(id),
    onSuccess: invalidateAssets,
  });

  function handleCreate(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    setFormError(null);

    let costMinor: string;
    try {
      // Cost is entered as a decimal; convert to integer minor units (USD
      // base currency, matching the assets API default) without floats.
      costMinor = decimalStringToMinorUnits(cost.trim(), 'USD');
    } catch {
      setFormError('Enter the cost as a decimal amount, e.g. 1200.00.');
      return;
    }
    if (BigInt(costMinor) <= 0n) {
      setFormError('Enter a cost greater than zero.');
      return;
    }

    const lifeMonths = Number(usefulLifeMonths);
    if (!Number.isInteger(lifeMonths) || lifeMonths <= 0) {
      setFormError('Enter a useful life in whole months greater than zero.');
      return;
    }

    createMutation.mutate({
      code: code.trim(),
      name: name.trim(),
      costMinor,
      usefulLifeMonths: lifeMonths,
      acquisitionDate,
    });
  }

  function handleDepreciate(asset: Asset): void {
    if (!window.confirm(`Depreciate asset ${asset.code}? This posts depreciation through today.`)) {
      return;
    }
    depreciateMutation.mutate({ id: asset.id, postingDate: today() });
  }

  function handleDispose(asset: Asset): void {
    if (!window.confirm(`Dispose asset ${asset.code}?`)) return;
    disposeMutation.mutate(asset.id);
  }

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">Assets</h1>
          <p className="muted">Fixed assets, depreciation, and disposals for this tenant.</p>
        </div>
      </div>

      <div className="card">
        <h2 className="section-title">Create asset</h2>
        {formError ? (
          <div className="alert alert-error" role="alert">
            {formError}
          </div>
        ) : null}
        {createMutation.isError ? (
          <div className="alert alert-error" role="alert">
            {createMutation.error instanceof Error
              ? createMutation.error.message
              : 'Failed to create asset.'}
          </div>
        ) : null}
        {createMutation.isSuccess ? (
          <div className="alert alert-success" role="status">
            Asset created.
          </div>
        ) : null}
        {depreciateMutation.isError ? (
          <div className="alert alert-error" role="alert">
            {depreciateMutation.error instanceof Error
              ? depreciateMutation.error.message
              : 'Failed to depreciate asset.'}
          </div>
        ) : null}
        {depreciateMutation.isSuccess ? (
          <div className="alert alert-success" role="status">
            Depreciation posted.
          </div>
        ) : null}
        {disposeMutation.isError ? (
          <div className="alert alert-error" role="alert">
            {disposeMutation.error instanceof Error
              ? disposeMutation.error.message
              : 'Failed to dispose asset.'}
          </div>
        ) : null}
        {disposeMutation.isSuccess ? (
          <div className="alert alert-success" role="status">
            Asset disposed.
          </div>
        ) : null}

        <form className="form-row" onSubmit={handleCreate}>
          <label className="field field-inline" htmlFor="asset-code">
            <span className="field-label">Code</span>
            <input
              id="asset-code"
              className="input"
              required
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="FA-1"
            />
          </label>
          <label className="field field-inline field-grow" htmlFor="asset-name">
            <span className="field-label">Name</span>
            <input
              id="asset-name"
              className="input"
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Laptop"
            />
          </label>
          <label className="field field-inline" htmlFor="asset-cost">
            <span className="field-label">Cost</span>
            <input
              id="asset-cost"
              className="input"
              required
              inputMode="decimal"
              value={cost}
              onChange={(event) => setCost(event.target.value)}
              placeholder="1200.00"
            />
          </label>
          <label className="field field-inline field-narrow" htmlFor="asset-life">
            <span className="field-label">Life (months)</span>
            <input
              id="asset-life"
              className="input"
              required
              type="number"
              min="1"
              step="1"
              value={usefulLifeMonths}
              onChange={(event) => setUsefulLifeMonths(event.target.value)}
              placeholder="36"
            />
          </label>
          <label className="field field-inline" htmlFor="asset-acquisition">
            <span className="field-label">Acquisition date</span>
            <input
              id="asset-acquisition"
              className="input"
              required
              type="date"
              value={acquisitionDate}
              onChange={(event) => setAcquisitionDate(event.target.value)}
            />
          </label>
          <button className="btn btn-primary" type="submit" disabled={createMutation.isPending}>
            {createMutation.isPending ? 'Creating…' : 'Create'}
          </button>
        </form>
      </div>

      {assetsQuery.isLoading ? <p className="muted">Loading assets…</p> : null}
      {assetsQuery.isError ? (
        <div className="alert alert-error" role="alert">
          {assetsQuery.error instanceof Error
            ? assetsQuery.error.message
            : 'Failed to load assets.'}
        </div>
      ) : null}

      {assetsQuery.data ? (
        <div className="card table-card">
          <table className="table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Name</th>
                <th>Cost</th>
                <th>Depreciated</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {assetsQuery.data.map((asset) => (
                <tr key={asset.id}>
                  <td className="mono">{asset.code}</td>
                  <td>{asset.name}</td>
                  <td className="mono">
                    {formatMinorUnits(asset.costMinor, asset.currency)}
                  </td>
                  <td className="mono">
                    {formatMinorUnits(asset.depreciatedMinor ?? '0', asset.currency)}
                  </td>
                  <td>
                    <span className={assetStatusBadge(asset.status)}>{asset.status}</span>
                  </td>
                  <td>
                    {asset.status === 'active' ? (
                      <>
                        <button
                          className="btn btn-ghost"
                          type="button"
                          disabled={depreciateMutation.isPending}
                          onClick={() => handleDepreciate(asset)}
                        >
                          Depreciate
                        </button>
                        <button
                          className="btn btn-ghost"
                          type="button"
                          disabled={disposeMutation.isPending}
                          onClick={() => handleDispose(asset)}
                        >
                          Dispose
                        </button>
                      </>
                    ) : null}
                  </td>
                </tr>
              ))}
              {assetsQuery.data.length === 0 ? (
                <tr>
                  <td className="muted" colSpan={6}>
                    No assets yet.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
