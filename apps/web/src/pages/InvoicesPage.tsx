import { useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createInvoice, getInvoices, getItems, getTaxCodes, getWarehouses } from '../api';
import type { InvoiceLineInput } from '../api';
import { formatDecimalString } from '../lib/money';

/** Trim insignificant trailing zeros from a percent string ("10.0000" -> "10"). */
function formatRatePercent(ratePercent: string): string {
  if (!ratePercent.includes('.')) return ratePercent;
  return ratePercent.replace(/\.?0+$/, '');
}

const EMPTY_LINE: InvoiceLineInput = {
  description: '',
  quantity: '1',
  unitPrice: '0.00',
  accountCode: '',
  itemId: '',
  warehouseId: '',
  taxRatePercent: '',
  taxCodeId: '',
};

export default function InvoicesPage() {
  const queryClient = useQueryClient();
  const [customerName, setCustomerName] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [lines, setLines] = useState<InvoiceLineInput[]>([{ ...EMPTY_LINE }]);

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['invoices'],
    queryFn: getInvoices,
  });
  const itemsQuery = useQuery({ queryKey: ['items'], queryFn: getItems });
  const warehousesQuery = useQuery({ queryKey: ['warehouses'], queryFn: getWarehouses });
  const taxCodesQuery = useQuery({ queryKey: ['tax-codes'], queryFn: getTaxCodes });

  const mutation = useMutation({
    mutationFn: createInvoice,
    onSuccess: async () => {
      setCustomerName('');
      setLines([{ ...EMPTY_LINE }]);
      await queryClient.invalidateQueries({ queryKey: ['invoices'] });
    },
  });

  function updateLine(index: number, patch: Partial<InvoiceLineInput>): void {
    setLines((current) =>
      current.map((line, lineIndex) => (lineIndex === index ? { ...line, ...patch } : line)),
    );
  }

  function addLine(): void {
    setLines((current) => [...current, { ...EMPTY_LINE }]);
  }

  function removeLine(index: number): void {
    setLines((current) =>
      current.length <= 1 ? current : current.filter((_, lineIndex) => lineIndex !== index),
    );
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    mutation.mutate({
      customerName: customerName.trim(),
      currency: currency.trim().toUpperCase(),
      lines: lines.map((line) => ({
        description: line.description.trim(),
        quantity: line.quantity.trim(),
        unitPrice: line.unitPrice.trim(),
        accountCode: line.accountCode.trim(),
        ...(line.itemId ? { itemId: line.itemId, warehouseId: line.warehouseId ?? '' } : {}),
        ...(line.taxRatePercent?.trim()
          ? { taxRatePercent: line.taxRatePercent.trim() }
          : {}),
        ...(line.taxCodeId ? { taxCodeId: line.taxCodeId } : {}),
      })),
    });
  }

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">Invoices</h1>
          <p className="muted">Sales invoices for this tenant.</p>
        </div>
      </div>

      <div className="card">
        <h2 className="section-title">Create invoice</h2>
        {mutation.isError ? (
          <div className="alert alert-error" role="alert">
            {mutation.error instanceof Error ? mutation.error.message : 'Failed to create invoice.'}
          </div>
        ) : null}
        {mutation.isSuccess ? (
          <div className="alert alert-success" role="status">
            Invoice created.
          </div>
        ) : null}

        <form onSubmit={handleSubmit}>
          <div className="form-row">
            <label className="field field-inline field-grow" htmlFor="invoice-customer">
              <span className="field-label">Customer</span>
              <input
                id="invoice-customer"
                className="input"
                required
                value={customerName}
                onChange={(event) => setCustomerName(event.target.value)}
                placeholder="Acme Inc."
              />
            </label>
            <label className="field field-inline" htmlFor="invoice-currency">
              <span className="field-label">Currency</span>
              <input
                id="invoice-currency"
                className="input currency-input"
                required
                maxLength={3}
                value={currency}
                onChange={(event) => setCurrency(event.target.value)}
              />
            </label>
          </div>

          <div className="lines-block">
            <span className="field-label">Lines</span>
            {lines.map((line, index) => (
              <div className="form-row invoice-line" key={index}>
                <label className="field field-inline field-grow" htmlFor={`line-desc-${index}`}>
                  <span className="field-label">Description</span>
                  <input
                    id={`line-desc-${index}`}
                    className="input"
                    required
                    value={line.description}
                    onChange={(event) => updateLine(index, { description: event.target.value })}
                    placeholder="Consulting services"
                  />
                </label>
                <label className="field field-inline field-narrow" htmlFor={`line-qty-${index}`}>
                  <span className="field-label">Quantity</span>
                  <input
                    id={`line-qty-${index}`}
                    className="input"
                    required
                    inputMode="decimal"
                    value={line.quantity}
                    onChange={(event) => updateLine(index, { quantity: event.target.value })}
                  />
                </label>
                <label className="field field-inline" htmlFor={`line-price-${index}`}>
                  <span className="field-label">Unit price</span>
                  <input
                    id={`line-price-${index}`}
                    className="input"
                    required
                    inputMode="decimal"
                    value={line.unitPrice}
                    onChange={(event) => updateLine(index, { unitPrice: event.target.value })}
                  />
                </label>
                <label className="field field-inline field-narrow" htmlFor={`line-tax-${index}`}>
                  <span className="field-label">Tax %</span>
                  <input
                    id={`line-tax-${index}`}
                    className="input"
                    type="number"
                    step="any"
                    min="0"
                    inputMode="decimal"
                    placeholder="0"
                    value={line.taxRatePercent ?? ''}
                    onChange={(event) => updateLine(index, { taxRatePercent: event.target.value })}
                  />
                </label>
                <label className="field field-inline" htmlFor={`line-taxcode-${index}`}>
                  <span className="field-label">Tax code</span>
                  <select
                    id={`line-taxcode-${index}`}
                    className="input"
                    value={line.taxCodeId ?? ''}
                    onChange={(event) => updateLine(index, { taxCodeId: event.target.value })}
                  >
                    <option value="">— none —</option>
                    {(taxCodesQuery.data ?? [])
                      .filter((taxCode) => taxCode.isActive !== false)
                      .map((taxCode) => (
                        <option key={taxCode.id} value={taxCode.id}>
                          {taxCode.code} · {taxCode.name} ({formatRatePercent(taxCode.ratePercent)}%)
                        </option>
                      ))}
                  </select>
                </label>
                <label className="field field-inline" htmlFor={`line-account-${index}`}>
                  <span className="field-label">Account code</span>
                  <input
                    id={`line-account-${index}`}
                    className="input"
                    required
                    value={line.accountCode}
                    onChange={(event) => updateLine(index, { accountCode: event.target.value })}
                    placeholder="4000"
                  />
                </label>
                <label className="field field-inline" htmlFor={`line-item-${index}`}>
                  <span className="field-label">Item (optional, COGS)</span>
                  <select
                    id={`line-item-${index}`}
                    className="input"
                    value={line.itemId ?? ''}
                    onChange={(event) => updateLine(index, { itemId: event.target.value })}
                  >
                    <option value="">— none —</option>
                    {(itemsQuery.data ?? []).map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.sku} · {item.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field field-inline" htmlFor={`line-wh-${index}`}>
                  <span className="field-label">Warehouse</span>
                  <select
                    id={`line-wh-${index}`}
                    className="input"
                    disabled={!line.itemId}
                    value={line.warehouseId ?? ''}
                    onChange={(event) => updateLine(index, { warehouseId: event.target.value })}
                  >
                    <option value="">— select —</option>
                    {(warehousesQuery.data ?? []).map((wh) => (
                      <option key={wh.id} value={wh.id}>
                        {wh.code} · {wh.name}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className="btn btn-ghost"
                  type="button"
                  onClick={() => removeLine(index)}
                  disabled={lines.length <= 1}
                  aria-label={`Remove line ${index + 1}`}
                >
                  Remove
                </button>
              </div>
            ))}
            <button className="btn btn-outline" type="button" onClick={addLine}>
              Add line
            </button>
          </div>

          <button className="btn btn-primary" type="submit" disabled={mutation.isPending}>
            {mutation.isPending ? 'Creating…' : 'Create invoice'}
          </button>
        </form>
      </div>

      {isLoading ? <p className="muted">Loading invoices…</p> : null}
      {isError ? (
        <div className="alert alert-error" role="alert">
          {error instanceof Error ? error.message : 'Failed to load invoices.'}
        </div>
      ) : null}

      {data ? (
        <div className="card table-card">
          <table className="table">
            <thead>
              <tr>
                <th>Number</th>
                <th>Customer</th>
                <th>Net</th>
                <th>Tax</th>
                <th>Total</th>
                <th>Currency</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {data.map((invoice) => (
                <tr key={invoice.id}>
                  <td className="mono">{invoice.number}</td>
                  <td>{invoice.customerName}</td>
                  <td className="mono">{formatDecimalString(invoice.netTotal)}</td>
                  <td className="mono">{formatDecimalString(invoice.taxTotal)}</td>
                  <td className="mono">{formatDecimalString(invoice.total)}</td>
                  <td>{invoice.currency}</td>
                  <td>
                    <span className="badge badge-muted">{invoice.status}</span>
                  </td>
                </tr>
              ))}
              {data.length === 0 ? (
                <tr>
                  <td className="muted" colSpan={7}>
                    No invoices yet.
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
