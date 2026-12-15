import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createPayment, getOpenDocuments, getPayments, voidPayment } from '../api';
import type { PaymentDirection } from '../api';
import { formatDecimalString, sumDecimalStrings } from '../lib/money';

export default function PaymentsPage() {
  const queryClient = useQueryClient();
  const [direction, setDirection] = useState<PaymentDirection>('receipt');
  const [accountCode, setAccountCode] = useState('1010');
  const [currency, setCurrency] = useState('USD');
  /** docId -> amount string to allocate (present = selected) */
  const [selected, setSelected] = useState<Record<string, string>>({});

  const openQuery = useQuery({
    queryKey: ['open-documents', direction],
    queryFn: () => getOpenDocuments(direction),
  });
  const paymentsQuery = useQuery({
    queryKey: ['payments'],
    queryFn: () => getPayments(),
  });

  const docs = openQuery.data ?? [];
  const totalAmount = useMemo(
    () => sumDecimalStrings(Object.values(selected).filter((v) => v.trim() !== '')),
    [selected],
  );

  const mutation = useMutation({
    mutationFn: createPayment,
    onSuccess: async () => {
      setSelected({});
      await queryClient.invalidateQueries({ queryKey: ['payments'] });
      await queryClient.invalidateQueries({ queryKey: ['open-documents'] });
      await queryClient.invalidateQueries({ queryKey: ['invoices'] });
    },
  });

  const voidMutation = useMutation({
    mutationFn: voidPayment,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['payments'] });
      await queryClient.invalidateQueries({ queryKey: ['open-documents'] });
      await queryClient.invalidateQueries({ queryKey: ['invoices'] });
    },
  });

  function toggleDoc(id: string, remaining: string, checked: boolean): void {
    setSelected((current) => {
      const next = { ...current };
      if (checked) next[id] = remaining;
      else delete next[id];
      return next;
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const allocations = docs
      .filter((doc) => selected[doc.id] !== undefined)
      .map((doc) =>
        direction === 'receipt'
          ? { invoiceId: doc.id, amount: (selected[doc.id] ?? '').trim() }
          : { billId: doc.id, amount: (selected[doc.id] ?? '').trim() },
      );
    if (allocations.length === 0) return;
    mutation.mutate({
      direction,
      amount: totalAmount,
      currency: currency.trim().toUpperCase(),
      accountCode: accountCode.trim(),
      allocations,
    });
  }

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">Payments</h1>
          <p className="muted">Record customer receipts and supplier payments against open documents.</p>
        </div>
      </div>

      <div className="card">
        <h2 className="section-title">New payment</h2>
        {mutation.isError ? (
          <div className="alert alert-error" role="alert">
            {mutation.error instanceof Error ? mutation.error.message : 'Failed to record payment.'}
          </div>
        ) : null}
        {mutation.isSuccess ? (
          <div className="alert alert-success" role="status">
            Payment recorded.
          </div>
        ) : null}

        <form onSubmit={handleSubmit}>
          <div className="form-row">
            <label className="field field-inline" htmlFor="payment-direction">
              <span className="field-label">Direction</span>
              <select
                id="payment-direction"
                className="input"
                value={direction}
                onChange={(event) => {
                  setDirection(event.target.value as PaymentDirection);
                  setSelected({});
                }}
              >
                <option value="receipt">Receipt (customer pays us)</option>
                <option value="payment">Payment (we pay supplier)</option>
              </select>
            </label>
            <label className="field field-inline" htmlFor="payment-account">
              <span className="field-label">Cash/bank account code</span>
              <input
                id="payment-account"
                className="input"
                required
                value={accountCode}
                onChange={(event) => setAccountCode(event.target.value)}
              />
            </label>
            <label className="field field-inline" htmlFor="payment-currency">
              <span className="field-label">Currency</span>
              <input
                id="payment-currency"
                className="input currency-input"
                required
                maxLength={3}
                value={currency}
                onChange={(event) => setCurrency(event.target.value)}
              />
            </label>
          </div>

          <span className="field-label">Allocate to open documents</span>
          {openQuery.isLoading ? <p className="muted">Loading open documents…</p> : null}
          {openQuery.isError ? (
            <div className="alert alert-error" role="alert">
              {openQuery.error instanceof Error
                ? openQuery.error.message
                : 'Failed to load open documents.'}
            </div>
          ) : null}
          {docs.length === 0 && !openQuery.isLoading ? (
            <p className="muted">No open documents for this direction.</p>
          ) : null}

          {docs.map((doc) => (
            <div className="form-row" key={doc.id}>
              <label className="field field-inline field-grow" htmlFor={`doc-${doc.id}`}>
                <input
                  id={`doc-${doc.id}`}
                  type="checkbox"
                  checked={selected[doc.id] !== undefined}
                  onChange={(event) => toggleDoc(doc.id, doc.remaining, event.target.checked)}
                />{' '}
                <span className="mono">{doc.number ?? doc.id.slice(0, 8)}</span> · {doc.counterpartyName} ·{' '}
                {doc.status} · remaining {formatDecimalString(doc.remaining)} {doc.currency}
              </label>
              <label className="field field-inline" htmlFor={`amount-${doc.id}`}>
                <span className="field-label">Allocate</span>
                <input
                  id={`amount-${doc.id}`}
                  className="input"
                  inputMode="decimal"
                  disabled={selected[doc.id] === undefined}
                  value={selected[doc.id] ?? ''}
                  onChange={(event) =>
                    setSelected((current) => ({ ...current, [doc.id]: event.target.value }))
                  }
                />
              </label>
            </div>
          ))}

          <p className="muted">
            Total to allocate: <span className="mono">{formatDecimalString(totalAmount)}</span>
          </p>
          <button
            className="btn btn-primary"
            type="submit"
            disabled={mutation.isPending || Object.keys(selected).length === 0}
          >
            {mutation.isPending ? 'Recording…' : 'Record payment'}
          </button>
        </form>
      </div>

      {paymentsQuery.isLoading ? <p className="muted">Loading payments…</p> : null}
      {paymentsQuery.isError ? (
        <div className="alert alert-error" role="alert">
          {paymentsQuery.error instanceof Error
            ? paymentsQuery.error.message
            : 'Failed to load payments.'}
        </div>
      ) : null}
      {paymentsQuery.data ? (
        <div className="card table-card">
          <table className="table">
            <thead>
              <tr>
                <th>Direction</th>
                <th>Counterparty</th>
                <th>Amount</th>
                <th>Date</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {paymentsQuery.data.map((payment) => (
                <tr key={payment.id}>
                  <td>{payment.direction}</td>
                  <td>{payment.counterpartyName}</td>
                  <td className="mono">
                    {formatDecimalString(payment.amount)} {payment.currency}
                  </td>
                  <td>{payment.paymentDate}</td>
                  <td>
                    <span className="badge badge-muted">{payment.status}</span>
                  </td>
                  <td>
                    {payment.status === 'posted' ? (
                      <button
                        className="btn btn-ghost"
                        type="button"
                        disabled={voidMutation.isPending}
                        onClick={() => voidMutation.mutate(payment.id)}
                      >
                        Void
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
              {paymentsQuery.data.length === 0 ? (
                <tr>
                  <td className="muted" colSpan={6}>
                    No payments yet.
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
