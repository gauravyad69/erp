/**
 * Typed fetch client for the ERP API.
 *
 * Base URL comes from VITE_API_URL (default http://localhost:3000/api/v1).
 * After login the access token and tenant id are kept in localStorage and
 * sent on every authenticated request as Authorization / X-Tenant-Id.
 * Money values are decimal strings end-to-end (never parsed as floats here).
 */

export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

export interface LoginResponse {
  accessToken: string;
  user: AuthUser;
  tenantId: string;
}

export interface Account {
  id: string;
  code: string;
  name: string;
  type: string;
  isActive: boolean;
}

export interface CreateAccountInput {
  code: string;
  name: string;
  type: string;
}

export interface TrialBalanceRow {
  accountCode: string;
  accountName: string;
  debit: string;
  credit: string;
}

export interface TrialBalance {
  asOf: string;
  rows: TrialBalanceRow[];
}

export interface InvoiceLineInput {
  description: string;
  quantity: string;
  unitPrice: string;
  accountCode: string;
  /** Optional: stock out this item on issue (posts COGS at weighted-average cost). */
  itemId?: string;
  warehouseId?: string;
}

export interface InventoryItem {
  id: string;
  sku: string;
  name: string;
}

export interface Warehouse {
  id: string;
  code: string;
  name: string;
}

/** GET /inventory/items */
export function getItems(): Promise<InventoryItem[]> {
  return request<InventoryItem[]>('/inventory/items');
}

/** GET /inventory/warehouses */
export function getWarehouses(): Promise<Warehouse[]> {
  return request<Warehouse[]>('/inventory/warehouses');
}

export interface Invoice {
  id: string;
  number: string;
  customerName: string;
  total: string;
  status: string;
  currency: string;
}

export interface CreateInvoiceInput {
  customerName: string;
  currency: string;
  lines: InvoiceLineInput[];
}

/** Error shape returned by the API: { statusCode, message, error? } */
export interface ApiErrorBody {
  statusCode: number;
  message: string;
  error?: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly body: ApiErrorBody | null;

  constructor(status: number, message: string, body: ApiErrorBody | null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

const TOKEN_KEY = 'erp.accessToken';
const TENANT_KEY = 'erp.tenantId';
const USER_KEY = 'erp.user';

export const API_BASE_URL: string = (
  import.meta.env.VITE_API_URL ?? 'http://localhost:3000/api/v1'
).replace(/\/+$/, '');

export function getAccessToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function getTenantId(): string | null {
  return localStorage.getItem(TENANT_KEY);
}

export function getStoredUser(): AuthUser | null {
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'id' in parsed &&
      'email' in parsed &&
      'name' in parsed
    ) {
      const user = parsed as AuthUser;
      if (typeof user.id === 'string' && typeof user.email === 'string' && typeof user.name === 'string') {
        return user;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function storeAuth(data: LoginResponse): void {
  localStorage.setItem(TOKEN_KEY, data.accessToken);
  localStorage.setItem(TENANT_KEY, data.tenantId);
  localStorage.setItem(USER_KEY, JSON.stringify(data.user));
}

export function clearAuth(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(TENANT_KEY);
  localStorage.removeItem(USER_KEY);
}

export function hasAuth(): boolean {
  return getAccessToken() !== null && getTenantId() !== null;
}

function errorMessage(status: number, body: ApiErrorBody | null): string {
  if (body?.message) return body.message;
  if (body?.error) return body.error;
  return `Request failed (${status})`;
}

async function request<T>(path: string, init: RequestInit = {}, authenticated = true): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (init.body !== undefined) {
    headers.set('Content-Type', 'application/json');
  }
  if (authenticated) {
    const token = getAccessToken();
    const tenantId = getTenantId();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    if (tenantId) headers.set('X-Tenant-Id', tenantId);
  }

  const response = await fetch(`${API_BASE_URL}${path}`, { ...init, headers });

  if (!response.ok) {
    let body: ApiErrorBody | null = null;
    try {
      body = (await response.json()) as ApiErrorBody;
    } catch {
      body = null;
    }
    throw new ApiError(response.status, errorMessage(response.status, body), body);
  }

  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

/** POST /auth/login { email, password } -> { accessToken, user, tenantId } */
export async function login(email: string, password: string): Promise<LoginResponse> {
  const data = await request<LoginResponse>(
    '/auth/login',
    { method: 'POST', body: JSON.stringify({ email, password }) },
    false,
  );
  storeAuth(data);
  return data;
}

/** GET /accounting/trial-balance */
export function getTrialBalance(): Promise<TrialBalance> {
  return request<TrialBalance>('/accounting/trial-balance');
}

/** GET /accounting/accounts */
export function getAccounts(): Promise<Account[]> {
  return request<Account[]>('/accounting/accounts');
}

/** POST /accounting/accounts { code, name, type } */
export function createAccount(input: CreateAccountInput): Promise<Account> {
  return request<Account>('/accounting/accounts', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

/** GET /sales/invoices */
export function getInvoices(): Promise<Invoice[]> {
  return request<Invoice[]>('/sales/invoices');
}

/** POST /sales/invoices { customerName, currency, lines } (201) */
export function createInvoice(input: CreateInvoiceInput): Promise<Invoice> {
  return request<Invoice>('/sales/invoices', {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(input),
  });
}

export type PaymentDirection = 'receipt' | 'payment';

export interface OpenDocument {
  type: 'invoice' | 'bill';
  id: string;
  number: string | null;
  counterpartyName: string;
  status: string;
  currency: string;
  total: string;
  settledMinor: string;
  remaining: string;
  dueDate: string | null;
}

export interface PaymentAllocationInput {
  invoiceId?: string;
  billId?: string;
  amount: string;
}

export interface CreatePaymentInput {
  direction: PaymentDirection;
  amount: string;
  currency: string;
  accountCode: string;
  paymentDate?: string;
  method?: string;
  reference?: string;
  allocations: PaymentAllocationInput[];
}

export interface Payment {
  id: string;
  direction: PaymentDirection;
  counterpartyName: string;
  amount: string;
  currency: string;
  paymentDate: string;
  status: string;
  allocations: Array<{ invoiceId: string | null; billId: string | null; amount: string }>;
}

/** GET /payments/open-documents?direction=receipt|payment */
export function getOpenDocuments(direction: PaymentDirection): Promise<OpenDocument[]> {
  return request<OpenDocument[]>(`/payments/open-documents?direction=${direction}`);
}

/** GET /payments?direction= */
export function getPayments(direction?: PaymentDirection): Promise<Payment[]> {
  const suffix = direction ? `?direction=${direction}` : '';
  return request<Payment[]>(`/payments${suffix}`);
}

/** POST /payments (201) */
export function createPayment(input: CreatePaymentInput): Promise<Payment> {
  return request<Payment>('/payments', {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(input),
  });
}

/** POST /payments/:id/void */
export function voidPayment(id: string): Promise<Payment> {
  return request<Payment>(`/payments/${id}/void`, {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({}),
  });
}

export interface Journal {
  id: string;
  number: string | null;
  postingDate: string;
  memo: string;
  status: string;
  sourceModule: string | null;
  sourceType: string | null;
  sourceId?: string | null;
  reversesJournalId?: string | null;
  reversedByJournalId?: string | null;
  createdAt: string;
  postedAt?: string | null;
}

export type JournalEntry = Journal;

export interface JournalLine {
  accountId: string;
  /** Integer minor units as a string, e.g. "129900" for $1299.00. */
  debitMinor: string;
  /** Integer minor units as a string, e.g. "129900" for $1299.00. */
  creditMinor: string;
  currency: string;
  description: string;
  id?: string;
  journalId?: string;
}

export interface JournalDetail extends Journal {
  lines: JournalLine[];
}

export type JournalEntryDetail = JournalDetail;

export interface Period {
  id: string;
  code: string;
  startDate: string;
  endDate: string;
  isClosed: boolean;
  createdAt?: string;
}

export type FiscalPeriod = Period;

/** GET /accounting/journal-entries?limit=50 */
export function getJournals(): Promise<Journal[]> {
  return request<Journal[]>('/accounting/journal-entries?limit=50');
}

/** GET /accounting/journal-entries/:id */
export function getJournal(id: string): Promise<JournalDetail> {
  return request<JournalDetail>(`/accounting/journal-entries/${id}`);
}

/** POST /accounting/journal-entries/:id/post */
export function postJournal(id: string): Promise<Journal> {
  return request<Journal>(`/accounting/journal-entries/${id}/post`, {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({}),
  });
}

/** POST /accounting/journal-entries/:id/reverse { postingDate? } */
export function reverseJournal(id: string, postingDate?: string): Promise<Journal> {
  return request<Journal>(`/accounting/journal-entries/${id}/reverse`, {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(postingDate ? { postingDate } : {}),
  });
}

/** GET /accounting/periods */
export function getPeriods(): Promise<Period[]> {
  return request<Period[]>('/accounting/periods');
}

/** POST /accounting/periods/:id/close */
export function closePeriod(id: string): Promise<Period> {
  return request<Period>(`/accounting/periods/${id}/close`, {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({}),
  });
}
