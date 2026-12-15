import { useQuery } from '@tanstack/react-query';
import { getNotifications } from '../api';

export default function NotificationsPage() {
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => getNotifications(),
  });

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">Notifications</h1>
          <p className="muted">Notifications for this tenant.</p>
        </div>
      </div>

      {isLoading ? <p className="muted">Loading notifications…</p> : null}
      {isError ? (
        <div className="alert alert-error" role="alert">
          {error instanceof Error ? error.message : 'Failed to load notifications.'}
        </div>
      ) : null}

      {data ? (
        <div className="card table-card">
          <table className="table">
            <thead>
              <tr>
                <th>Title</th>
                <th>Body</th>
                <th>Type</th>
                <th>Time</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.map((notification) => (
                <tr key={notification.id}>
                  <td>{notification.title || '—'}</td>
                  <td>{notification.body || '—'}</td>
                  <td className="mono">{notification.type}</td>
                  <td>{notification.createdAt}</td>
                  <td>
                    {!notification.readAt ? (
                      <span className="badge badge-success">Unread</span>
                    ) : (
                      <span className="badge badge-muted">Read</span>
                    )}
                  </td>
                </tr>
              ))}
              {data.length === 0 ? (
                <tr>
                  <td className="muted" colSpan={5}>
                    No notifications yet.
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
