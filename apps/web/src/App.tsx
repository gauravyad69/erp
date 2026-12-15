import { useState } from 'react';
import { getStoredUser, getTenantId, logout } from './api';
import type { AuthUser, LoginResponse } from './api';
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';
import AccountsPage from './pages/AccountsPage';
import InvoicesPage from './pages/InvoicesPage';
import PaymentsPage from './pages/PaymentsPage';
import JournalsPage from './pages/JournalsPage';
import HrPage from './pages/HrPage';
import MembersPage from './pages/MembersPage';
import NotificationsPage from './pages/NotificationsPage';
import AuditPage from './pages/AuditPage';
import ReportsPage from './pages/ReportsPage';
import BankingPage from './pages/BankingPage';
import AssetsPage from './pages/AssetsPage';

type Route =
  | 'dashboard'
  | 'accounts'
  | 'invoices'
  | 'payments'
  | 'journals'
  | 'hr'
  | 'members'
  | 'notifications'
  | 'audit'
  | 'reports'
  | 'banking'
  | 'assets';

const NAV_ITEMS: { route: Route; label: string }[] = [
  { route: 'dashboard', label: 'Dashboard' },
  { route: 'accounts', label: 'Accounts' },
  { route: 'invoices', label: 'Invoices' },
  { route: 'payments', label: 'Payments' },
  { route: 'journals', label: 'Journals' },
  { route: 'hr', label: 'HR' },
  { route: 'members', label: 'Members' },
  { route: 'notifications', label: 'Notifications' },
  { route: 'audit', label: 'Audit' },
  { route: 'reports', label: 'Reports' },
  { route: 'banking', label: 'Banking' },
  { route: 'assets', label: 'Assets' },
];

export default function App() {
  const [route, setRoute] = useState<Route>('dashboard');
  const [user, setUser] = useState<AuthUser | null>(() => getStoredUser());
  const [tenantId, setTenantId] = useState<string | null>(() => getTenantId());

  // A stored user without a tenant/token (e.g. partially cleared storage)
  // is treated as signed out.
  const signedIn = user !== null && tenantId !== null;

  function handleLoggedIn(data: LoginResponse): void {
    setUser(data.user);
    setTenantId(data.tenantId);
    setRoute('dashboard');
  }

  function handleLogout(): void {
    void logout(); // revokes refresh token server-side, clears local auth
    setUser(null);
    setTenantId(null);
    setRoute('dashboard');
  }

  if (!signedIn) {
    return <LoginPage onLoggedIn={handleLoggedIn} />;
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">ERP</div>
        <nav className="sidebar-nav" aria-label="Primary">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.route}
              type="button"
              className={route === item.route ? 'nav-item nav-item-active' : 'nav-item'}
              aria-current={route === item.route ? 'page' : undefined}
              onClick={() => setRoute(item.route)}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="sidebar-user">
            <span className="sidebar-user-name">{user.name}</span>
            <span className="sidebar-user-email">{user.email}</span>
            {tenantId ? <span className="sidebar-tenant mono">Tenant {tenantId}</span> : null}
          </div>
          <button className="btn btn-outline btn-block" type="button" onClick={handleLogout}>
            Sign out
          </button>
        </div>
      </aside>

      <main className="main">
        {route === 'dashboard' ? <DashboardPage /> : null}
        {route === 'accounts' ? <AccountsPage /> : null}
        {route === 'invoices' ? <InvoicesPage /> : null}
        {route === 'payments' ? <PaymentsPage /> : null}
        {route === 'journals' ? <JournalsPage /> : null}
        {route === 'hr' ? <HrPage /> : null}
        {route === 'members' ? <MembersPage /> : null}
        {route === 'notifications' ? <NotificationsPage /> : null}
        {route === 'audit' ? <AuditPage /> : null}
        {route === 'reports' ? <ReportsPage /> : null}
        {route === 'banking' ? <BankingPage /> : null}
        {route === 'assets' ? <AssetsPage /> : null}
      </main>
    </div>
  );
}
