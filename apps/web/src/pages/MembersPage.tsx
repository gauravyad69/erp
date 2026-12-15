import { useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  addMember,
  createTenant,
  getMembers,
  getTenantId,
  removeMember,
  updateMemberRole,
} from '../api';
import type { CreateTenantInput, MemberRole } from '../api';

const MEMBER_ROLES: readonly MemberRole[] = [
  'owner',
  'admin',
  'accountant',
  'sales',
  'hr',
  'viewer',
];

export default function MembersPage() {
  const queryClient = useQueryClient();
  const tenantId = getTenantId();
  const [memberEmail, setMemberEmail] = useState('');
  const [memberName, setMemberName] = useState('');
  const [memberPassword, setMemberPassword] = useState('');
  const [memberRole, setMemberRole] = useState<MemberRole>('viewer');
  const [tenantName, setTenantName] = useState('');
  const [tenantSlug, setTenantSlug] = useState('');
  const [tenantBaseCurrency, setTenantBaseCurrency] = useState('USD');

  const membersQuery = useQuery({
    queryKey: ['members', tenantId],
    queryFn: () => getMembers(tenantId ?? ''),
    enabled: tenantId !== null,
  });

  async function invalidateMembers(): Promise<void> {
    await queryClient.invalidateQueries({ queryKey: ['members'] });
  }

  const addMutation = useMutation({
    mutationFn: (input: Parameters<typeof addMember>[1]) => addMember(tenantId ?? '', input),
    onSuccess: async () => {
      setMemberEmail('');
      setMemberName('');
      setMemberPassword('');
      setMemberRole('viewer');
      await invalidateMembers();
    },
  });

  const updateRoleMutation = useMutation({
    mutationFn: (variables: { userId: string; role: MemberRole }) =>
      updateMemberRole(tenantId ?? '', variables.userId, variables.role),
    onSuccess: invalidateMembers,
  });

  const removeMutation = useMutation({
    mutationFn: (userId: string) => removeMember(tenantId ?? '', userId),
    onSuccess: invalidateMembers,
  });

  const createTenantMutation = useMutation({
    mutationFn: (input: CreateTenantInput) => createTenant(input),
    onSuccess: async () => {
      setTenantName('');
      setTenantSlug('');
      setTenantBaseCurrency('USD');
    },
  });

  function handleAddMember(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    addMutation.mutate({
      email: memberEmail.trim(),
      role: memberRole,
      ...(memberName.trim() ? { name: memberName.trim() } : {}),
      ...(memberPassword ? { password: memberPassword } : {}),
    });
  }

  function handleCreateTenant(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    createTenantMutation.mutate({
      name: tenantName.trim(),
      slug: tenantSlug.trim(),
      ...(tenantBaseCurrency.trim()
        ? { baseCurrency: tenantBaseCurrency.trim().toUpperCase() }
        : {}),
    });
  }

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">Members</h1>
          <p className="muted">Members of this tenant and their roles.</p>
        </div>
      </div>

      {tenantId === null ? (
        <div className="alert alert-error" role="alert">
          No tenant selected. Sign in again to continue.
        </div>
      ) : null}

      <div className="card">
        <h2 className="section-title">Add member</h2>
        <p className="muted">
          New memberships and role changes take effect after the user signs out and back in.
        </p>
        {addMutation.isError ? (
          <div className="alert alert-error" role="alert">
            {addMutation.error instanceof Error
              ? addMutation.error.message
              : 'Failed to add member.'}
          </div>
        ) : null}
        {addMutation.isSuccess ? (
          <div className="alert alert-success" role="status">
            Member added.
          </div>
        ) : null}
        <form onSubmit={handleAddMember}>
          <div className="form-row">
            <label className="field field-inline field-grow" htmlFor="member-email">
              <span className="field-label">Email</span>
              <input
                id="member-email"
                className="input"
                type="email"
                required
                value={memberEmail}
                onChange={(event) => setMemberEmail(event.target.value)}
                placeholder="person@example.com"
              />
            </label>
            <label className="field field-inline" htmlFor="member-name">
              <span className="field-label">Name</span>
              <input
                id="member-name"
                className="input"
                value={memberName}
                onChange={(event) => setMemberName(event.target.value)}
              />
            </label>
            <label className="field field-inline" htmlFor="member-password">
              <span className="field-label">Password</span>
              <input
                id="member-password"
                className="input"
                type="password"
                autoComplete="new-password"
                value={memberPassword}
                onChange={(event) => setMemberPassword(event.target.value)}
              />
            </label>
            <label className="field field-inline" htmlFor="member-role">
              <span className="field-label">Role</span>
              <select
                id="member-role"
                className="input"
                value={memberRole}
                onChange={(event) => setMemberRole(event.target.value as MemberRole)}
              >
                {MEMBER_ROLES.map((role) => (
                  <option key={role} value={role}>
                    {role}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <button className="btn btn-primary" type="submit" disabled={addMutation.isPending}>
            {addMutation.isPending ? 'Adding…' : 'Add member'}
          </button>
        </form>
      </div>

      {updateRoleMutation.isError ? (
        <div className="alert alert-error" role="alert">
          {updateRoleMutation.error instanceof Error
            ? updateRoleMutation.error.message
            : 'Failed to update role.'}
        </div>
      ) : null}
      {updateRoleMutation.isSuccess ? (
        <div className="alert alert-success" role="status">
          Role updated.
        </div>
      ) : null}
      {removeMutation.isError ? (
        <div className="alert alert-error" role="alert">
          {removeMutation.error instanceof Error
            ? removeMutation.error.message
            : 'Failed to remove member.'}
        </div>
      ) : null}
      {removeMutation.isSuccess ? (
        <div className="alert alert-success" role="status">
          Member removed.
        </div>
      ) : null}

      {membersQuery.isLoading ? <p className="muted">Loading members…</p> : null}
      {membersQuery.isError ? (
        <div className="alert alert-error" role="alert">
          {membersQuery.error instanceof Error
            ? membersQuery.error.message
            : 'Failed to load members.'}
        </div>
      ) : null}

      {membersQuery.data ? (
        <div className="card table-card">
          <table className="table">
            <thead>
              <tr>
                <th>Email</th>
                <th>Name</th>
                <th>Role</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {membersQuery.data.map((member) => (
                <tr key={member.userId}>
                  <td className="mono">{member.email}</td>
                  <td>{member.name || '—'}</td>
                  <td>
                    <select
                      className="input"
                      aria-label={`Role for ${member.email}`}
                      value={member.role}
                      disabled={updateRoleMutation.isPending}
                      onChange={(event) =>
                        updateRoleMutation.mutate({
                          userId: member.userId,
                          role: event.target.value as MemberRole,
                        })
                      }
                    >
                      {MEMBER_ROLES.map((role) => (
                        <option key={role} value={role}>
                          {role}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <button
                      className="btn btn-ghost"
                      type="button"
                      disabled={removeMutation.isPending}
                      onClick={() => removeMutation.mutate(member.userId)}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
              {membersQuery.data.length === 0 ? (
                <tr>
                  <td className="muted" colSpan={4}>
                    No members yet.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      ) : null}

      <div className="card stacked-card">
        <h2 className="section-title">Create tenant</h2>
        <p className="muted">Sign out and back in to switch into the new tenant</p>
        {createTenantMutation.isError ? (
          <div className="alert alert-error" role="alert">
            {createTenantMutation.error instanceof Error
              ? createTenantMutation.error.message
              : 'Failed to create tenant.'}
          </div>
        ) : null}
        {createTenantMutation.isSuccess ? (
          <div className="alert alert-success" role="status">
            Tenant created.
          </div>
        ) : null}
        <form onSubmit={handleCreateTenant}>
          <div className="form-row">
            <label className="field field-inline field-grow" htmlFor="tenant-name">
              <span className="field-label">Tenant name</span>
              <input
                id="tenant-name"
                className="input"
                required
                value={tenantName}
                onChange={(event) => setTenantName(event.target.value)}
                placeholder="Acme Inc."
              />
            </label>
            <label className="field field-inline" htmlFor="tenant-slug">
              <span className="field-label">Slug</span>
              <input
                id="tenant-slug"
                className="input mono"
                required
                value={tenantSlug}
                onChange={(event) => setTenantSlug(event.target.value)}
                placeholder="acme"
              />
            </label>
            <label className="field field-inline" htmlFor="tenant-currency">
              <span className="field-label">Base currency</span>
              <input
                id="tenant-currency"
                className="input currency-input"
                maxLength={3}
                value={tenantBaseCurrency}
                onChange={(event) => setTenantBaseCurrency(event.target.value)}
              />
            </label>
          </div>
          <button
            className="btn btn-primary"
            type="submit"
            disabled={createTenantMutation.isPending}
          >
            {createTenantMutation.isPending ? 'Creating…' : 'Create tenant'}
          </button>
        </form>
      </div>
    </section>
  );
}
