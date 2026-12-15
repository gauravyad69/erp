import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import MembersPage from './MembersPage';
import {
  addMember,
  createTenant,
  getMembers,
  getTenantId,
  removeMember,
  updateMemberRole,
} from '../api';

vi.mock('../api', () => ({
  addMember: vi.fn(),
  createTenant: vi.fn(),
  getMembers: vi.fn(),
  getTenantId: vi.fn(),
  removeMember: vi.fn(),
  updateMemberRole: vi.fn(),
}));

const getTenantIdMock = vi.mocked(getTenantId);
const getMembersMock = vi.mocked(getMembers);
const addMemberMock = vi.mocked(addMember);
const updateMemberRoleMock = vi.mocked(updateMemberRole);
const removeMemberMock = vi.mocked(removeMember);
const createTenantMock = vi.mocked(createTenant);

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MembersPage />
    </QueryClientProvider>,
  );
}

describe('MembersPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getTenantIdMock.mockReturnValue('tenant-1');
    getMembersMock.mockResolvedValue([
      {
        userId: 'user-2',
        email: 'alice@example.com',
        name: 'Alice',
        role: 'admin',
        createdAt: '2026-12-01T00:00:00.000Z',
      },
      {
        userId: 'user-3',
        email: 'bob@example.com',
        name: 'Bob',
        role: 'viewer',
        createdAt: '2026-12-02T00:00:00.000Z',
      },
    ]);
    addMemberMock.mockResolvedValue({
      userId: 'user-4',
      email: 'carol@example.com',
      name: 'Carol',
      role: 'sales',
    });
    updateMemberRoleMock.mockResolvedValue({
      userId: 'user-2',
      email: 'alice@example.com',
      name: 'Alice',
      role: 'accountant',
    });
    removeMemberMock.mockResolvedValue({ success: true });
    createTenantMock.mockResolvedValue({
      id: 'tenant-2',
      name: 'New Co',
      slug: 'new-co',
      baseCurrency: 'EUR',
      timezone: 'UTC',
    });
  });

  it('lists members, changes a role, and removes a member', async () => {
    renderPage();

    expect(await screen.findByText('alice@example.com')).toBeInTheDocument();
    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.getByText('bob@example.com')).toBeInTheDocument();
    expect(getMembersMock).toHaveBeenCalledWith('tenant-1');

    fireEvent.change(screen.getByLabelText('Role for alice@example.com'), {
      target: { value: 'accountant' },
    });
    expect(await screen.findByText('Role updated.')).toBeInTheDocument();
    expect(updateMemberRoleMock).toHaveBeenCalledWith('tenant-1', 'user-2', 'accountant');

    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[1]);
    expect(await screen.findByText('Member removed.')).toBeInTheDocument();
    expect(removeMemberMock).toHaveBeenCalledWith('tenant-1', 'user-3');
  });

  it('adds a member with email, name, password, and role', async () => {
    renderPage();

    expect(await screen.findByText('alice@example.com')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: 'carol@example.com' },
    });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Carol' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret123' } });
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'sales' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add member' }));

    expect(await screen.findByText('Member added.')).toBeInTheDocument();
    expect(addMemberMock).toHaveBeenCalledWith('tenant-1', {
      email: 'carol@example.com',
      name: 'Carol',
      password: 'secret123',
      role: 'sales',
    });
  });

  it('creates a tenant and shows the re-login note', async () => {
    renderPage();

    expect(
      screen.getByText('Sign out and back in to switch into the new tenant'),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Tenant name'), { target: { value: 'New Co' } });
    fireEvent.change(screen.getByLabelText('Slug'), { target: { value: 'new-co' } });
    fireEvent.change(screen.getByLabelText('Base currency'), { target: { value: 'EUR' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create tenant' }));

    expect(await screen.findByText('Tenant created.')).toBeInTheDocument();
    expect(createTenantMock).toHaveBeenCalledWith({
      name: 'New Co',
      slug: 'new-co',
      baseCurrency: 'EUR',
    });
  });
});
