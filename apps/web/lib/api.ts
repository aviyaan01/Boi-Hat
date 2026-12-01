import { ApiResponse } from '@boi-hat/shared-types';

let inMemoryAccessToken: string | null = null;
let refreshInFlight: Promise<string | null> | null = null;
const tokenListeners = new Set<(token: string | null) => void>();

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
  tokenListeners.forEach((listener) => listener(token));
}

export function onAccessTokenChange(listener: (token: string | null) => void): () => void {
  tokenListeners.add(listener);
  return () => {
    tokenListeners.delete(listener);
  };
}

export function getApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (!configured) {
    throw new Error(
      'NEXT_PUBLIC_API_URL environment variable is required and must be set.',
    );
  }
  return configured.replace(/\/+$/, '');
}

/**
 * Refresh the in-memory access token using the httpOnly refreshToken cookie.
 * Concurrent 401s share a single in-flight refresh request to avoid token-rotation races.
 */
export async function refreshAccessToken(): Promise<string | null> {
  if (refreshInFlight) {
    return refreshInFlight;
  }

  refreshInFlight = (async () => {
    try {
      const baseUrl = getApiBaseUrl();
      const res = await fetch(`${baseUrl}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });

      if (!res.ok) {
        setAccessToken(null);
        return null;
      }

      const json = (await res.json()) as ApiResponse<{ accessToken?: string }>;
      const newToken = json?.data?.accessToken || null;
      setAccessToken(newToken);
      return newToken;
    } catch {
      setAccessToken(null);
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

const SKIP_AUTO_REFRESH_PATHS = new Set([
  '/auth/refresh',
  '/auth/logout',
  '/auth/login/request-code',
  '/auth/login/verify-code',
  '/auth/signup/request-code',
  '/auth/signup/verify-code',
]);

export async function fetchApi<T = any>(
  endpoint: string,
  options: RequestInit = {},
): Promise<ApiResponse<T>> {
  const baseUrl = getApiBaseUrl();
  const normalizedPath = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const url = `${baseUrl}${normalizedPath}`;

  const buildHeaders = (tokenOverride?: string | null): Record<string, string> => {
    const headers: Record<string, string> = {
      ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(options.headers as Record<string, string>),
    };
    const activeToken = tokenOverride !== undefined ? tokenOverride : inMemoryAccessToken;
    if (activeToken && !headers['Authorization']) {
      headers['Authorization'] = `Bearer ${activeToken}`;
    }
    return headers;
  };

  try {
    let res = await fetch(url, {
      ...options,
      credentials: 'include',
      headers: buildHeaders(),
    });

    // Auto-refresh once on 401 using the httpOnly refresh cookie
    const pathWithoutQuery = normalizedPath.split('?')[0];
    if (res.status === 401 && !SKIP_AUTO_REFRESH_PATHS.has(pathWithoutQuery)) {
      const refreshedToken = await refreshAccessToken();
      if (refreshedToken) {
        const retryHeaders: Record<string, string> = {
          ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
          ...(options.headers as Record<string, string>),
          Authorization: `Bearer ${refreshedToken}`,
        };
        res = await fetch(url, {
          ...options,
          credentials: 'include',
          headers: retryHeaders,
        });
      }
    }

    const json = await res.json();
    return json;
  } catch (error: any) {
    return {
      success: false,
      error: {
        code: 'NETWORK_ERROR',
        message: error.message || 'Failed to connect to Boi-Hat API',
      },
    };
  }
}
