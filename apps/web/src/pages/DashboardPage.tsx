import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AgGridReact } from 'ag-grid-react';
import type { ColDef } from 'ag-grid-community';
import { getTrialBalance } from '../api';
import type { TrialBalanceRow } from '../api';
import { decimalStringsEqual, formatDecimalString, sumDecimalStrings } from '../lib/money';

const columnDefs: ColDef<TrialBalanceRow>[] = [
  { field: 'accountCode', headerName: 'Code', width: 140 },
  { field: 'accountName', headerName: 'Account', flex: 1, minWidth: 220 },
  {
    field: 'debit',
    headerName: 'Debit',
    width: 180,
    valueFormatter: (params) => (params.value ? formatDecimalString(params.value) : ''),
  },
  {
    field: 'credit',
    headerName: 'Credit',
    width: 180,
    valueFormatter: (params) => (params.value ? formatDecimalString(params.value) : ''),
  },
];

export default function DashboardPage() {
  const [defaultColDef] = useState<ColDef<TrialBalanceRow>>({
    sortable: true,
    filter: true,
    resizable: true,
  });

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['trial-balance'],
    queryFn: getTrialBalance,
  });

  const totals = useMemo(() => {
    if (!data) return null;
    const debitTotal = sumDecimalStrings(data.rows.map((row) => row.debit));
    const creditTotal = sumDecimalStrings(data.rows.map((row) => row.credit));
    return {
      debitTotal,
      creditTotal,
      balanced: decimalStringsEqual(debitTotal, creditTotal),
    };
  }, [data]);

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">Trial balance</h1>
          <p className="muted">
            {data ? `As of ${data.asOf}` : 'Ledger balances by account.'}
          </p>
        </div>
        {totals ? (
          <span className={totals.balanced ? 'badge badge-success' : 'badge badge-error'}>
            {totals.balanced ? 'Balanced' : 'Out of balance'}
          </span>
        ) : null}
      </div>

      {isLoading ? <p className="muted">Loading trial balance…</p> : null}
      {isError ? (
        <div className="alert alert-error" role="alert">
          {error instanceof Error ? error.message : 'Failed to load trial balance.'}
        </div>
      ) : null}

      {data ? (
        <>
          <div className="stats-row">
            <div className="card stat-card">
              <span className="stat-label">Total debit</span>
              <span className="stat-value">{totals ? formatDecimalString(totals.debitTotal) : '—'}</span>
            </div>
            <div className="card stat-card">
              <span className="stat-label">Total credit</span>
              <span className="stat-value">{totals ? formatDecimalString(totals.creditTotal) : '—'}</span>
            </div>
            <div className="card stat-card">
              <span className="stat-label">Accounts</span>
              <span className="stat-value">{data.rows.length}</span>
            </div>
          </div>

          <div className="card grid-card">
            <div className="ag-theme-quartz grid-wrapper">
              <AgGridReact<TrialBalanceRow>
                rowData={data.rows}
                columnDefs={columnDefs}
                defaultColDef={defaultColDef}
                animateRows
              />
            </div>
          </div>
        </>
      ) : null}
    </section>
  );
}
