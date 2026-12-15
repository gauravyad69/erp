import { useQuery } from '@tanstack/react-query';
import { getAuditLogs } from '../api';

export default function AuditPage() {
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['audit-logs'],
    queryFn: () => getAuditLogs(100),
  });

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">Audit</h1>
          <p className="muted">Recent audit log entries for this tenant.</p>
        </div>
      </div>

      {isLoading ? <p className="muted">Loading audit logs…</p> : null}
      {isError ? (
        <div className="alert alert-error" role="alert">
          {error instanceof Error ? error.message : 'Failed to load audit logs.'}
        </div>
      ) : null}

      {data ? (
        <div className="card table-card">
          <table className="table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Action</th>
                <th>Entity</th>
                <th>Actor</th>
              </tr>
            </thead>
            <tbody>
              {data.map((log) => (
                <tr key={log.id}>
                  <td>{log.createdAt}</td>
                  <td className="mono">{log.action}</td>
                  <td>
                    <span>{log.entityType || '—'}</span>{' '}
                    {log.entityId ? <span className="mono">{log.entityId}</span> : null}
                  </td>
                  <td className="mono">{log.actorUserId ?? '—'}</td>
                </tr>
              ))}
              {data.length === 0 ? (
                <tr>
                  <td className="muted" colSpan={4}>
                    No audit logs yet.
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
