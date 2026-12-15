import { useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createBankAccount,
  getBankAccounts,
  getStatementLines,
  importStatement,
  matchStatementLine,
  unmatchStatementLine,
} from '../api';
import type { StatementLine } from '../api';
import { formatMinorUnits } from '../lib/money';

export default function BankingPage() {
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [glAccountCode, setGlAccountCode] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [openingBalance, setOpeningBalance] = useState('');
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [csv, setCsv] = useState('');
  const [unmatchedOnly, setUnmatchedOnly] = useState(false);
  /** statement line id -> payment id typed for matching that line */
  const [matchPaymentIds, setMatchPaymentIds] = useState<Record<string, string>>({});

  const accountsQuery = useQuery({
    queryKey: ['banking-accounts'],
    queryFn: getBankAccounts,
  });

  const selectedAccount =
    accountsQuery.data?.find((account) => account.id === selectedAccountId) ?? null;

  const linesQuery = useQuery({
    queryKey: ['banking-statement-lines', selectedAccountId, unmatchedOnly],
    queryFn: () => getStatementLines(selectedAccountId ?? '', unmatchedOnly),
    enabled: selectedAccountId !== null,
  });

  function invalidateLines(): Promise<void> {
    return queryClient.invalidateQueries({ queryKey: ['banking-statement-lines'] });
  }

  const createMutation = useMutation({
    mutationFn: createBankAccount,
    onSuccess: async () => {
      setCode('');
      setName('');
      setGlAccountCode('');
      setOpeningBalance('');
      await queryClient.invalidateQueries({ queryKey: ['banking-accounts'] });
    },
  });

  const importMutation = useMutation({
    mutationFn: (input: { accountId: string; csv: string }) =>
      importStatement(input.accountId, input.csv),
    onSuccess: async () => {
      setCsv('');
      await invalidateLines();
    },
  });

  const matchMutation = useMutation({
    mutationFn: (input: { lineId: string; paymentId: string }) =>
      matchStatementLine(input.lineId, { paymentId: input.paymentId }),
    onSuccess: async (_data, variables) => {
      setMatchPaymentIds((current) => {
        const next = { ...current };
        delete next[variables.lineId];
        return next;
      });
      await invalidateLines();
    },
  });

  const unmatchMutation = useMutation({
    mutationFn: (lineId: string) => unmatchStatementLine(lineId),
    onSuccess: invalidateLines,
  });

  function handleCreate(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    createMutation.mutate({
      code: code.trim(),
      name: name.trim(),
      ...(glAccountCode.trim() ? { glAccountCode: glAccountCode.trim() } : {}),
      ...(currency.trim() ? { currency: currency.trim().toUpperCase() } : {}),
      ...(openingBalance.trim() ? { openingBalance: openingBalance.trim() } : {}),
    });
  }

  function handleImport(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!selectedAccountId) return;
    importMutation.mutate({ accountId: selectedAccountId, csv });
  }

  function handleMatch(line: StatementLine): void {
    const paymentId = (matchPaymentIds[line.id] ?? '').trim();
    if (!paymentId) return;
    matchMutation.mutate({ lineId: line.id, paymentId });
  }

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">Banking</h1>
          <p className="muted">Bank accounts, statement imports, and reconciliation matching.</p>
        </div>
      </div>

      <div className="card">
        <h2 className="section-title">Create bank account</h2>
        {createMutation.isError ? (
          <div className="alert alert-error" role="alert">
            {createMutation.error instanceof Error
              ? createMutation.error.message
              : 'Failed to create bank account.'}
          </div>
        ) : null}
        {createMutation.isSuccess ? (
          <div className="alert alert-success" role="status">
            Bank account created.
          </div>
        ) : null}
        <form className="form-row" onSubmit={handleCreate}>
          <label className="field field-inline" htmlFor="bank-code">
            <span className="field-label">Code</span>
            <input
              id="bank-code"
              className="input"
              required
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="BANK-1"
            />
          </label>
          <label className="field field-inline field-grow" htmlFor="bank-name">
            <span className="field-label">Name</span>
            <input
              id="bank-name"
              className="input"
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Operating account"
            />
          </label>
          <label className="field field-inline" htmlFor="bank-gl">
            <span className="field-label">GL account code</span>
            <input
              id="bank-gl"
              className="input"
              value={glAccountCode}
              onChange={(event) => setGlAccountCode(event.target.value)}
              placeholder="1010"
            />
          </label>
          <label className="field field-inline field-narrow" htmlFor="bank-currency">
            <span className="field-label">Currency</span>
            <input
              id="bank-currency"
              className="input currency-input"
              maxLength={3}
              value={currency}
              onChange={(event) => setCurrency(event.target.value)}
            />
          </label>
          <label className="field field-inline" htmlFor="bank-opening">
            <span className="field-label">Opening balance</span>
            <input
              id="bank-opening"
              className="input"
              inputMode="decimal"
              value={openingBalance}
              onChange={(event) => setOpeningBalance(event.target.value)}
              placeholder="0.00"
            />
          </label>
          <button className="btn btn-primary" type="submit" disabled={createMutation.isPending}>
            {createMutation.isPending ? 'Creating…' : 'Create'}
          </button>
        </form>
      </div>

      {accountsQuery.isLoading ? <p className="muted">Loading bank accounts…</p> : null}
      {accountsQuery.isError ? (
        <div className="alert alert-error" role="alert">
          {accountsQuery.error instanceof Error
            ? accountsQuery.error.message
            : 'Failed to load bank accounts.'}
        </div>
      ) : null}

      {accountsQuery.data ? (
        <div className="card table-card">
          <table className="table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Name</th>
                <th>GL account</th>
                <th>Currency</th>
                <th>Opening balance</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {accountsQuery.data.map((account) => (
                <tr key={account.id}>
                  <td className="mono">{account.code}</td>
                  <td>{account.name}</td>
                  <td className="mono">{account.glAccountId}</td>
                  <td>{account.currency}</td>
                  <td className="mono">
                    {formatMinorUnits(account.openingBalanceMinor, account.currency)}
                  </td>
                  <td>
                    <button
                      className="btn btn-ghost"
                      type="button"
                      aria-expanded={selectedAccountId === account.id}
                      onClick={() =>
                        setSelectedAccountId((current) =>
                          current === account.id ? null : account.id,
                        )
                      }
                    >
                      {selectedAccountId === account.id ? 'Hide' : 'View'}
                    </button>
                  </td>
                </tr>
              ))}
              {accountsQuery.data.length === 0 ? (
                <tr>
                  <td className="muted" colSpan={6}>
                    No bank accounts yet.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      ) : null}

      {selectedAccount ? (
        <div className="card stacked-card">
          <h2 className="section-title">
            Statement — <span className="mono">{selectedAccount.code}</span> {selectedAccount.name}
          </h2>

          {importMutation.isError ? (
            <div className="alert alert-error" role="alert">
              {importMutation.error instanceof Error
                ? importMutation.error.message
                : 'Failed to import statement.'}
            </div>
          ) : null}
          {importMutation.isSuccess ? (
            <div className="alert alert-success" role="status">
              Imported {importMutation.data.imported} lines.
            </div>
          ) : null}
          {matchMutation.isError ? (
            <div className="alert alert-error" role="alert">
              {matchMutation.error instanceof Error
                ? matchMutation.error.message
                : 'Failed to match statement line.'}
            </div>
          ) : null}
          {matchMutation.isSuccess ? (
            <div className="alert alert-success" role="status">
              Statement line matched.
            </div>
          ) : null}
          {unmatchMutation.isError ? (
            <div className="alert alert-error" role="alert">
              {unmatchMutation.error instanceof Error
                ? unmatchMutation.error.message
                : 'Failed to unmatch statement line.'}
            </div>
          ) : null}
          {unmatchMutation.isSuccess ? (
            <div className="alert alert-success" role="status">
              Statement line unmatched.
            </div>
          ) : null}

          <form onSubmit={handleImport}>
            <label className="field" htmlFor="bank-csv">
              <span className="field-label">Statement CSV</span>
              <textarea
                id="bank-csv"
                className="input textarea-input"
                rows={6}
                value={csv}
                onChange={(event) => setCsv(event.target.value)}
                placeholder={'date,description,amount,reference\n2026-12-01,Receipt,100.00,REF-1'}
              />
            </label>
            <button
              className="btn btn-primary"
              type="submit"
              disabled={importMutation.isPending || csv.trim() === ''}
            >
              {importMutation.isPending ? 'Importing…' : 'Import'}
            </button>
          </form>

          <div className="form-row">
            <label className="field field-inline field-grow" htmlFor="bank-unmatched-only">
              <input
                id="bank-unmatched-only"
                type="checkbox"
                checked={unmatchedOnly}
                onChange={(event) => setUnmatchedOnly(event.target.checked)}
              />{' '}
              Show unmatched only
            </label>
          </div>

          {linesQuery.isLoading ? <p className="muted">Loading statement lines…</p> : null}
          {linesQuery.isError ? (
            <div className="alert alert-error" role="alert">
              {linesQuery.error instanceof Error
                ? linesQuery.error.message
                : 'Failed to load statement lines.'}
            </div>
          ) : null}

          {linesQuery.data ? (
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Description</th>
                  <th>Amount</th>
                  <th>Reference</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {linesQuery.data.map((line) => {
                  const matchedPaymentId = line.matchedPaymentId ?? null;
                  const matchedJournalId = line.matchedJournalId ?? null;
                  const isMatched = matchedPaymentId !== null || matchedJournalId !== null;
                  return (
                    <tr key={line.id}>
                      <td>{line.txnDate}</td>
                      <td>{line.description || '—'}</td>
                      <td className="mono">
                        {formatMinorUnits(line.amountMinor, selectedAccount.currency)}
                      </td>
                      <td>{line.reference ?? '—'}</td>
                      <td>
                        {isMatched ? (
                          <>
                            <span className="badge badge-success">Matched</span>{' '}
                            <span className="mono">{matchedPaymentId ?? matchedJournalId}</span>
                          </>
                        ) : (
                          <span className="badge badge-muted">Unmatched</span>
                        )}
                      </td>
                      <td>
                        {isMatched ? (
                          <button
                            className="btn btn-ghost"
                            type="button"
                            disabled={unmatchMutation.isPending}
                            onClick={() => unmatchMutation.mutate(line.id)}
                          >
                            Unmatch
                          </button>
                        ) : (
                          <>
                            <label className="field field-inline" htmlFor={`match-payment-${line.id}`}>
                              <span className="field-label">Payment ID</span>
                              <input
                                id={`match-payment-${line.id}`}
                                className="input"
                                value={matchPaymentIds[line.id] ?? ''}
                                onChange={(event) =>
                                  setMatchPaymentIds((current) => ({
                                    ...current,
                                    [line.id]: event.target.value,
                                  }))
                                }
                                placeholder="Payment UUID"
                              />
                            </label>{' '}
                            <button
                              className="btn btn-ghost"
                              type="button"
                              disabled={
                                matchMutation.isPending ||
                                (matchPaymentIds[line.id] ?? '').trim() === ''
                              }
                              onClick={() => handleMatch(line)}
                            >
                              Match
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {linesQuery.data.length === 0 ? (
                  <tr>
                    <td className="muted" colSpan={6}>
                      No statement lines yet.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
