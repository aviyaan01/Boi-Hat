import { ApiResponse } from '@boi-hat/shared-types';

export function getApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim().replace(/\/+$/, '');
  if (configured) {
    return configured;
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'Configuration error: NEXT_PUBLIC_API_URL is missing in production. Set NEXT_PUBLIC_API_URL to your HTTPS API URL (e.g. https://boi-hat-api.onrender.com) in Vercel Environment Variables.',
    );
  }

  if (typeof window !== 'undefined' && window.location.hostname && window.location.hostname !== 'localhost') {
    return `http://${window.location.hostname}:4000`;
  }
  return 'http://localhost:4000';
}

export async function fetchApi<T = any>(
  endpoint: string,
  options: RequestInit = {},
): Promise<ApiResponse<T>> {
  let baseUrl: string;
  try {
    baseUrl = getApiBaseUrl();
  } catch (err: any) {
    return {
      success: false,
      error: {
        code: 'CONFIG_ERROR',
        message: err?.message || 'NEXT_PUBLIC_API_URL is not configured',
      },
    };
  }

  const url = `${baseUrl}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };

  if (typeof window !== 'undefined') {
    const token = localStorage.getItem('boi_hat_access_token');
    if (token && !headers['Authorization']) {
      headers['Authorization'] = `Bearer ${token}`;
    }
  }

  try {
    const res = await fetch(url, {
      ...options,
      headers,
    });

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
