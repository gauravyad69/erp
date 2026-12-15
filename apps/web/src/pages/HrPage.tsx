import { useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createEmployee,
  createPayrollRun,
  getEmployees,
  getPayrollRuns,
  terminateEmployee,
} from '../api';

export default function HrPage() {
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [department, setDepartment] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [periodCode, setPeriodCode] = useState('');
  const [payrollEmployeeId, setPayrollEmployeeId] = useState('');
  const [gross, setGross] = useState('0.00');
  const [deductions, setDeductions] = useState('0.00');

  const employeesQuery = useQuery({ queryKey: ['employees'], queryFn: getEmployees });
  const runsQuery = useQuery({ queryKey: ['payroll-runs'], queryFn: getPayrollRuns });

  const createMutation = useMutation({
    mutationFn: createEmployee,
    onSuccess: async () => {
      setCode('');
      setName('');
      setEmail('');
      setDepartment('');
      setJobTitle('');
      await queryClient.invalidateQueries({ queryKey: ['employees'] });
    },
  });

  const terminateMutation = useMutation({
    mutationFn: terminateEmployee,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['employees'] });
    },
  });

  const payrollMutation = useMutation({
    mutationFn: createPayrollRun,
    onSuccess: async () => {
      setPeriodCode('');
      await queryClient.invalidateQueries({ queryKey: ['payroll-runs'] });
    },
  });

  function toMinor(decimal: string): string {
    const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(decimal.trim());
    if (!m) return '0';
    return (BigInt(m[1] ?? '0') * 100n + BigInt((m[2] ?? '').padEnd(2, '0') || '0')).toString();
  }

  function handleCreate(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    createMutation.mutate({
      code: code.trim(),
      name: name.trim(),
      ...(email.trim() ? { email: email.trim() } : {}),
      ...(department.trim() ? { department: department.trim() } : {}),
      ...(jobTitle.trim() ? { jobTitle: jobTitle.trim() } : {}),
    });
  }

  function handlePayroll(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    payrollMutation.mutate({
      periodCode: periodCode.trim(),
      lines: [
        {
          employeeId: payrollEmployeeId,
          grossMinor: toMinor(gross),
          deductionsMinor: toMinor(deductions),
        },
      ],
    });
  }

  const employees = employeesQuery.data ?? [];

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">HR</h1>
          <p className="muted">Employees and prepared payroll inputs for this tenant.</p>
        </div>
      </div>

      <div className="card">
        <h2 className="section-title">Create employee</h2>
        {createMutation.isError ? (
          <div className="alert alert-error" role="alert">
            {createMutation.error instanceof Error
              ? createMutation.error.message
              : 'Failed to create employee.'}
          </div>
        ) : null}
        {createMutation.isSuccess ? (
          <div className="alert alert-success" role="status">
            Employee created.
          </div>
        ) : null}
        <form onSubmit={handleCreate}>
          <div className="form-row">
            <label className="field field-inline" htmlFor="emp-code">
              <span className="field-label">Code</span>
              <input id="emp-code" className="input" required value={code} onChange={(e) => setCode(e.target.value)} placeholder="EMP-001" />
            </label>
            <label className="field field-inline field-grow" htmlFor="emp-name">
              <span className="field-label">Name</span>
              <input id="emp-name" className="input" required value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="field field-inline" htmlFor="emp-email">
              <span className="field-label">Email</span>
              <input id="emp-email" className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
          </div>
          <div className="form-row">
            <label className="field field-inline" htmlFor="emp-dept">
              <span className="field-label">Department</span>
              <input id="emp-dept" className="input" value={department} onChange={(e) => setDepartment(e.target.value)} />
            </label>
            <label className="field field-inline" htmlFor="emp-title">
              <span className="field-label">Job title</span>
              <input id="emp-title" className="input" value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} />
            </label>
          </div>
          <button className="btn btn-primary" type="submit" disabled={createMutation.isPending}>
            {createMutation.isPending ? 'Creating…' : 'Create employee'}
          </button>
        </form>
      </div>

      {employeesQuery.isLoading ? <p className="muted">Loading employees…</p> : null}
      {employeesQuery.isError ? (
        <div className="alert alert-error" role="alert">
          {employeesQuery.error instanceof Error ? employeesQuery.error.message : 'Failed to load employees.'}
        </div>
      ) : null}
      {employeesQuery.data ? (
        <div className="card table-card">
          <table className="table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Name</th>
                <th>Department</th>
                <th>Job title</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {employees.map((emp) => (
                <tr key={emp.id}>
                  <td className="mono">{emp.code}</td>
                  <td>{emp.name}</td>
                  <td>{emp.department}</td>
                  <td>{emp.jobTitle}</td>
                  <td>
                    <span className="badge badge-muted">{emp.status}</span>
                  </td>
                  <td>
                    {emp.status === 'active' ? (
                      <button
                        className="btn btn-ghost"
                        type="button"
                        disabled={terminateMutation.isPending}
                        onClick={() => terminateMutation.mutate(emp.id)}
                      >
                        Terminate
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
              {employees.length === 0 ? (
                <tr>
                  <td className="muted" colSpan={6}>
                    No employees visible to you.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      ) : null}

      <div className="card stacked-card">
        <h2 className="section-title">Prepare payroll run (single line)</h2>
        {payrollMutation.isError ? (
          <div className="alert alert-error" role="alert">
            {payrollMutation.error instanceof Error ? payrollMutation.error.message : 'Failed to prepare payroll.'}
          </div>
        ) : null}
        {payrollMutation.isSuccess ? (
          <div className="alert alert-success" role="status">
            Payroll run prepared.
          </div>
        ) : null}
        <form onSubmit={handlePayroll}>
          <div className="form-row">
            <label className="field field-inline" htmlFor="pay-period">
              <span className="field-label">Period code</span>
              <input id="pay-period" className="input" required value={periodCode} onChange={(e) => setPeriodCode(e.target.value)} placeholder="2026-12" />
            </label>
            <label className="field field-inline" htmlFor="pay-employee">
              <span className="field-label">Employee</span>
              <select id="pay-employee" className="input" required value={payrollEmployeeId} onChange={(e) => setPayrollEmployeeId(e.target.value)}>
                <option value="">— select —</option>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.code} · {emp.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field field-inline" htmlFor="pay-gross">
              <span className="field-label">Gross</span>
              <input id="pay-gross" className="input" required inputMode="decimal" value={gross} onChange={(e) => setGross(e.target.value)} />
            </label>
            <label className="field field-inline" htmlFor="pay-deductions">
              <span className="field-label">Deductions</span>
              <input id="pay-deductions" className="input" inputMode="decimal" value={deductions} onChange={(e) => setDeductions(e.target.value)} />
            </label>
          </div>
          <button className="btn btn-primary" type="submit" disabled={payrollMutation.isPending || !payrollEmployeeId}>
            {payrollMutation.isPending ? 'Preparing…' : 'Prepare run'}
          </button>
        </form>
      </div>

      {runsQuery.data && runsQuery.data.length > 0 ? (
        <div className="card table-card">
          <table className="table">
            <thead>
              <tr>
                <th>Period</th>
                <th>Status</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              {runsQuery.data.map((run) => (
                <tr key={run.id}>
                  <td className="mono">{run.periodCode}</td>
                  <td>
                    <span className="badge badge-muted">{run.status}</span>
                  </td>
                  <td>{run.createdAt}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
