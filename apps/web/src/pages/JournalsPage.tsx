import { Fragment, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { closePeriod, getJournal, getJournals, getPeriods, postJournal, reverseJournal } from '../api';
import type { Journal, Period } from '../api';
import { formatMinorUnits } from '../lib/money';

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function journalSource(journal: Journal): string {
  if (journal.sourceModule && journal.sourceType) {
    return `${journal.sourceModule}.${journal.sourceType}`;
  }
  return journal.sourceModule ?? journal.sourceType ?? '—';
}

function journalStatusBadge(status: string): string {
  if (status === 'posted') return 'badge badge-success';
  if (status === 'reversed') return 'badge badge-error';
  return 'badge badge-muted';
}

export default function JournalsPage() {
  const queryClient = useQueryClient();
  const [selectedJournalId, setSelectedJournalId] = useState<string | null>(null);

  const journalsQuery = useQuery({
    queryKey: ['journals'],
    queryFn: getJournals,
  });

  const detailQuery = useQuery({
    queryKey: ['journals', selectedJournalId],
    queryFn: () => getJournal(selectedJournalId ?? ''),
    enabled: selectedJournalId !== null,
  });

  const periodsQuery = useQuery({
    queryKey: ['periods'],
    queryFn: getPeriods,
  });

  async function invalidateJournalQueries(): Promise<void> {
    await queryClient.invalidateQueries({ queryKey: ['journals'] });
    await queryClient.invalidateQueries({ queryKey: ['trial-balance'] });
    await queryClient.invalidateQueries({ queryKey: ['invoices'] });
    await queryClient.invalidateQueries({ queryKey: ['payments'] });
  }

  const postMutation = useMutation({
    mutationFn: (id: string) => postJournal(id),
    onSuccess: invalidateJournalQueries,
  });

  const reverseMutation = useMutation({
    mutationFn: (id: string) => reverseJournal(id, today()),
    onSuccess: invalidateJournalQueries,
  });

  const closePeriodMutation = useMutation({
    mutationFn: (id: string) => closePeriod(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['periods'] });
    },
  });

  function toggleJournal(id: string): void {
    setSelectedJournalId((current) => (current === id ? null : id));
  }

  function handleClosePeriod(period: Period): void {
    if (!window.confirm(`Close period ${period.code}?`)) return;
    closePeriodMutation.mutate(period.id);
  }

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">Journals</h1>
          <p className="muted">Journal entries and fiscal periods for this tenant.</p>
        </div>
      </div>

      {postMutation.isError ? (
        <div className="alert alert-error" role="alert">
          {postMutation.error instanceof Error
            ? postMutation.error.message
            : 'Failed to post journal.'}
        </div>
      ) : null}
      {postMutation.isSuccess ? (
        <div className="alert alert-success" role="status">
          Journal posted.
        </div>
      ) : null}
      {reverseMutation.isError ? (
        <div className="alert alert-error" role="alert">
          {reverseMutation.error instanceof Error
            ? reverseMutation.error.message
            : 'Failed to reverse journal.'}
        </div>
      ) : null}
      {reverseMutation.isSuccess ? (
        <div className="alert alert-success" role="status">
          Journal reversed.
        </div>
      ) : null}

      {journalsQuery.isLoading ? <p className="muted">Loading journals…</p> : null}
      {journalsQuery.isError ? (
        <div className="alert alert-error" role="alert">
          {journalsQuery.error instanceof Error
            ? journalsQuery.error.message
            : 'Failed to load journals.'}
        </div>
      ) : null}

      {journalsQuery.data ? (
        <div className="card table-card">
          <table className="table">
            <thead>
              <tr>
                <th>Number</th>
                <th>Date</th>
                <th>Memo</th>
                <th>Status</th>
                <th>Source</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {journalsQuery.data.map((journal) => (
                <Fragment key={journal.id}>
                  <tr onClick={() => toggleJournal(journal.id)}>
                    <td className="mono">{journal.number ?? '—'}</td>
                    <td>{journal.postingDate}</td>
                    <td>{journal.memo || '—'}</td>
                    <td>
                      <span className={journalStatusBadge(journal.status)}>{journal.status}</span>
                    </td>
                    <td>{journalSource(journal)}</td>
                    <td>
                      <button
                        className="btn btn-ghost"
                        type="button"
                        aria-expanded={selectedJournalId === journal.id}
                        onClick={(event) => {
                          event.stopPropagation();
                          toggleJournal(journal.id);
                        }}
                      >
                        {selectedJournalId === journal.id ? 'Hide' : 'View'}
                      </button>
                      {journal.status === 'draft' ? (
                        <button
                          className="btn btn-ghost"
                          type="button"
                          disabled={postMutation.isPending}
                          onClick={(event) => {
                            event.stopPropagation();
                            postMutation.mutate(journal.id);
                          }}
                        >
                          Post
                        </button>
                      ) : null}
                      {journal.status === 'posted' ? (
                        <button
                          className="btn btn-ghost"
                          type="button"
                          disabled={reverseMutation.isPending}
                          onClick={(event) => {
                            event.stopPropagation();
                            reverseMutation.mutate(journal.id);
                          }}
                        >
                          Reverse
                        </button>
                      ) : null}
                    </td>
                  </tr>
                  {selectedJournalId === journal.id ? (
                    <tr>
                      <td colSpan={6}>
                        {detailQuery.isLoading ? <p className="muted">Loading journal…</p> : null}
                        {detailQuery.isError ? (
                          <div className="alert alert-error" role="alert">
                            {detailQuery.error instanceof Error
                              ? detailQuery.error.message
                              : 'Failed to load journal.'}
                          </div>
                        ) : null}
                        {detailQuery.data ? (
                          <table className="table">
                            <thead>
                              <tr>
                                <th>Account</th>
                                <th>Debit</th>
                                <th>Credit</th>
                                <th>Currency</th>
                                <th>Description</th>
                              </tr>
                            </thead>
                            <tbody>
                              {detailQuery.data.lines.map((line, index) => (
                                <tr key={line.id ?? `${line.accountId}-${index}`}>
                                  <td className="mono">{line.accountId}</td>
                                  <td className="mono">
                                    {formatMinorUnits(
                                      String(line.debitMinor ?? '0'),
                                      line.currency ?? 'USD',
                                    )}
                                  </td>
                                  <td className="mono">
                                    {formatMinorUnits(
                                      String(line.creditMinor ?? '0'),
                                      line.currency ?? 'USD',
                                    )}
                                  </td>
                                  <td>{line.currency}</td>
                                  <td>{line.description || '—'}</td>
                                </tr>
                              ))}
                              {detailQuery.data.lines.length === 0 ? (
                                <tr>
                                  <td className="muted" colSpan={5}>
                                    No lines.
                                  </td>
                                </tr>
                              ) : null}
                            </tbody>
                          </table>
                        ) : null}
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              ))}
              {journalsQuery.data.length === 0 ? (
                <tr>
                  <td className="muted" colSpan={6}>
                    No journals yet.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      ) : null}

      <div className="card stacked-card">
        <h2 className="section-title">Periods</h2>
        {closePeriodMutation.isError ? (
          <div className="alert alert-error" role="alert">
            {closePeriodMutation.error instanceof Error
              ? closePeriodMutation.error.message
              : 'Failed to close period.'}
          </div>
        ) : null}
        {closePeriodMutation.isSuccess ? (
          <div className="alert alert-success" role="status">
            Period closed.
          </div>
        ) : null}
        {periodsQuery.isLoading ? <p className="muted">Loading periods…</p> : null}
        {periodsQuery.isError ? (
          <div className="alert alert-error" role="alert">
            {periodsQuery.error instanceof Error
              ? periodsQuery.error.message
              : 'Failed to load periods.'}
          </div>
        ) : null}
        {periodsQuery.data ? (
          <table className="table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Start</th>
                <th>End</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {periodsQuery.data.map((period) => (
                <tr key={period.id}>
                  <td className="mono">{period.code}</td>
                  <td>{period.startDate}</td>
                  <td>{period.endDate}</td>
                  <td>
                    <span className={period.isClosed ? 'badge badge-muted' : 'badge badge-success'}>
                      {period.isClosed ? 'Closed' : 'Open'}
                    </span>
                  </td>
                  <td>
                    {!period.isClosed ? (
                      <button
                        className="btn btn-ghost"
                        type="button"
                        disabled={closePeriodMutation.isPending}
                        onClick={() => handleClosePeriod(period)}
                      >
                        Close
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
              {periodsQuery.data.length === 0 ? (
                <tr>
                  <td className="muted" colSpan={5}>
                    No periods yet.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        ) : null}
      </div>
    </section>
  );
}
