import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  API_BASE_URL,
  ApiError,
  getAccounts,
  getStoredUser,
  login,
} from './api';
import type { LoginResponse } from './api';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('api client', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('logs in and stores token, tenant and user in localStorage', async () => {
    const payload: LoginResponse = {
      accessToken: 'token-123',
      user: { id: 'u1', email: 'admin@acme.test', name: 'Admin' },
      tenantId: 'tenant-1',
    };
    const fetchMock = vi.fn(async () => jsonResponse(payload));
    vi.stubGlobal('fetch', fetchMock);

    const data = await login('admin@acme.test', 'Admin123!');

    expect(data.accessToken).toBe('token-123');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/auth/login`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      email: 'admin@acme.test',
      password: 'Admin123!',
    });
    expect(localStorage.getItem('erp.accessToken')).toBe('token-123');
    expect(localStorage.getItem('erp.tenantId')).toBe('tenant-1');
    expect(getStoredUser()).toEqual(payload.user);
  });

  it('sends Authorization and X-Tenant-Id headers on authenticated requests', async () => {
    localStorage.setItem('erp.accessToken', 'token-123');
    localStorage.setItem('erp.tenantId', 'tenant-1');
    const fetchMock = vi.fn(async () => jsonResponse([]));
    vi.stubGlobal('fetch', fetchMock);

    await getAccounts();

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/accounting/accounts`);
    const headers = new Headers(init.headers);
    expect(headers.get('Authorization')).toBe('Bearer token-123');
    expect(headers.get('X-Tenant-Id')).toBe('tenant-1');
  });

  it('throws ApiError with the API error message on failure', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ statusCode: 401, message: 'Invalid credentials', error: 'Unauthorized' }, 401),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(login('admin@acme.test', 'wrong')).rejects.toEqual(
      expect.objectContaining({ status: 401, message: 'Invalid credentials' }),
    );
    await expect(login('admin@acme.test', 'wrong')).rejects.toBeInstanceOf(ApiError);
  });
});
