import { useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createAccount, getAccounts } from '../api';

const ACCOUNT_TYPES = ['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'] as const;

export default function AccountsPage() {
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [type, setType] = useState<string>('ASSET');

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['accounts'],
    queryFn: getAccounts,
  });

  const mutation = useMutation({
    mutationFn: createAccount,
    onSuccess: async () => {
      setCode('');
      setName('');
      setType('ASSET');
      await queryClient.invalidateQueries({ queryKey: ['accounts'] });
    },
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    mutation.mutate({ code: code.trim(), name: name.trim(), type });
  }

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">Accounts</h1>
          <p className="muted">Chart of accounts for this tenant.</p>
        </div>
      </div>

      <div className="card">
        <h2 className="section-title">Create account</h2>
        {mutation.isError ? (
          <div className="alert alert-error" role="alert">
            {mutation.error instanceof Error ? mutation.error.message : 'Failed to create account.'}
          </div>
        ) : null}
        {mutation.isSuccess ? (
          <div className="alert alert-success" role="status">
            Account created.
          </div>
        ) : null}
        <form className="form-row" onSubmit={handleSubmit}>
          <label className="field field-inline" htmlFor="account-code">
            <span className="field-label">Code</span>
            <input
              id="account-code"
              className="input"
              required
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="1000"
            />
          </label>
          <label className="field field-inline field-grow" htmlFor="account-name">
            <span className="field-label">Name</span>
            <input
              id="account-name"
              className="input"
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Cash"
            />
          </label>
          <label className="field field-inline" htmlFor="account-type">
            <span className="field-label">Type</span>
            <select
              id="account-type"
              className="input"
              value={type}
              onChange={(event) => setType(event.target.value)}
            >
              {ACCOUNT_TYPES.map((accountType) => (
                <option key={accountType} value={accountType}>
                  {accountType}
                </option>
              ))}
            </select>
          </label>
          <button className="btn btn-primary" type="submit" disabled={mutation.isPending}>
            {mutation.isPending ? 'Creating…' : 'Create'}
          </button>
        </form>
      </div>

      {isLoading ? <p className="muted">Loading accounts…</p> : null}
      {isError ? (
        <div className="alert alert-error" role="alert">
          {error instanceof Error ? error.message : 'Failed to load accounts.'}
        </div>
      ) : null}

      {data ? (
        <div className="card table-card">
          <table className="table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Name</th>
                <th>Type</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {data.map((account) => (
                <tr key={account.id}>
                  <td className="mono">{account.code}</td>
                  <td>{account.name}</td>
                  <td>{account.type}</td>
                  <td>
                    {account.isActive ? (
                      <span className="badge badge-success">Active</span>
                    ) : (
                      <span className="badge badge-muted">Inactive</span>
                    )}
                  </td>
                </tr>
              ))}
              {data.length === 0 ? (
                <tr>
                  <td className="muted" colSpan={4}>
                    No accounts yet.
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
