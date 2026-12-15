import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  API_BASE_URL,
  ApiError,
  getAccounts,
  getRefreshToken,
  getStoredUser,
  login,
  logout,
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

  it('logs in and stores token, refresh token, tenant and user in localStorage', async () => {
    const payload: LoginResponse = {
      accessToken: 'token-123',
      refreshToken: 'refresh-123',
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
    expect(localStorage.getItem('erp.refreshToken')).toBe('refresh-123');
    expect(getRefreshToken()).toBe('refresh-123');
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

  it('refreshes once on 401 and retries the original request with the new token', async () => {
    localStorage.setItem('erp.accessToken', 'old-token');
    localStorage.setItem('erp.refreshToken', 'refresh-old');
    localStorage.setItem('erp.tenantId', 'tenant-1');
    localStorage.setItem(
      'erp.user',
      JSON.stringify({ id: 'u1', email: 'admin@acme.test', name: 'Admin' }),
    );

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      if (url === `${API_BASE_URL}/auth/refresh`) {
        return jsonResponse({
          accessToken: 'new-token',
          refreshToken: 'refresh-new',
          user: { id: 'u1', email: 'admin@acme.test', name: 'Admin' },
          tenantId: 'tenant-1',
          memberships: [],
        });
      }
      if (headers.get('Authorization') === 'Bearer new-token') {
        return jsonResponse([
          { id: 'a1', code: '4000', name: 'Revenue', type: 'revenue', isActive: true },
        ]);
      }
      return jsonResponse(
        { statusCode: 401, message: 'Token expired', error: 'Unauthorized' },
        401,
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const accounts = await getAccounts();

    expect(accounts).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const [refreshUrl, refreshInit] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(refreshUrl).toBe(`${API_BASE_URL}/auth/refresh`);
    expect(refreshInit.method).toBe('POST');
    expect(JSON.parse(refreshInit.body as string)).toEqual({ refreshToken: 'refresh-old' });
    expect(new Headers(refreshInit.headers).get('Authorization')).toBeNull();

    const [retryUrl, retryInit] = fetchMock.mock.calls[2] as unknown as [string, RequestInit];
    expect(retryUrl).toBe(`${API_BASE_URL}/accounting/accounts`);
    expect(new Headers(retryInit.headers).get('Authorization')).toBe('Bearer new-token');

    expect(localStorage.getItem('erp.accessToken')).toBe('new-token');
    expect(getRefreshToken()).toBe('refresh-new');
  });

  it('clears auth and surfaces the original error when refresh fails', async () => {
    localStorage.setItem('erp.accessToken', 'old-token');
    localStorage.setItem('erp.refreshToken', 'refresh-old');
    localStorage.setItem('erp.tenantId', 'tenant-1');
    localStorage.setItem(
      'erp.user',
      JSON.stringify({ id: 'u1', email: 'admin@acme.test', name: 'Admin' }),
    );

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === `${API_BASE_URL}/auth/refresh`) {
        return jsonResponse(
          { statusCode: 401, message: 'Invalid refresh token', error: 'Unauthorized' },
          401,
        );
      }
      return jsonResponse(
        { statusCode: 401, message: 'Token expired', error: 'Unauthorized' },
        401,
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(getAccounts()).rejects.toEqual(
      expect.objectContaining({ status: 401, message: 'Token expired' }),
    );
    // Original request + one refresh attempt; no retry after failed refresh.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem('erp.accessToken')).toBeNull();
    expect(localStorage.getItem('erp.refreshToken')).toBeNull();
    expect(localStorage.getItem('erp.tenantId')).toBeNull();
    expect(localStorage.getItem('erp.user')).toBeNull();
  });

  it('does not refresh a second time when the retried request still returns 401', async () => {
    localStorage.setItem('erp.accessToken', 'old-token');
    localStorage.setItem('erp.refreshToken', 'refresh-old');
    localStorage.setItem('erp.tenantId', 'tenant-1');

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === `${API_BASE_URL}/auth/refresh`) {
        return jsonResponse({
          accessToken: 'new-token',
          refreshToken: 'refresh-new',
          user: { id: 'u1', email: 'admin@acme.test', name: 'Admin' },
          tenantId: 'tenant-1',
          memberships: [],
        });
      }
      return jsonResponse(
        { statusCode: 401, message: 'Token expired', error: 'Unauthorized' },
        401,
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(getAccounts()).rejects.toEqual(
      expect.objectContaining({ status: 401, message: 'Token expired' }),
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const refreshCalls = fetchMock.mock.calls.filter(([input]) =>
      String(input).includes('/auth/refresh'),
    );
    expect(refreshCalls).toHaveLength(1);
  });

  it('logout posts the refresh token best-effort and clears auth even if the call fails', async () => {
    localStorage.setItem('erp.accessToken', 'token-123');
    localStorage.setItem('erp.refreshToken', 'refresh-123');
    localStorage.setItem('erp.tenantId', 'tenant-1');
    localStorage.setItem(
      'erp.user',
      JSON.stringify({ id: 'u1', email: 'admin@acme.test', name: 'Admin' }),
    );

    const fetchMock = vi.fn(async () =>
      jsonResponse({ statusCode: 500, message: 'boom', error: 'Internal Server Error' }, 500),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(logout()).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/auth/logout`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ refreshToken: 'refresh-123' });
    expect(localStorage.getItem('erp.accessToken')).toBeNull();
    expect(localStorage.getItem('erp.refreshToken')).toBeNull();
    expect(localStorage.getItem('erp.tenantId')).toBeNull();
    expect(localStorage.getItem('erp.user')).toBeNull();
  });
});
