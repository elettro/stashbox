import { API_ROOT } from './config';
import { getAccessToken } from './auth';

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code = '') {
    super(message);
  }
}

/** Calls the Stashbox Radio API as the signed-in listener; retries once after a token refresh. */
export async function apiFetch<T>(path: string, init: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
  const send = async (token: string | null) =>
    fetch(`${API_ROOT}${path}`, {
      method: init.method || 'GET',
      headers: {
        Accept: 'application/json',
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined
    });

  let response = await send(init.token ?? (await getAccessToken()));
  if (response.status === 401 && !init.token) response = await send(await getAccessToken(true));
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body?.success === false) {
    throw new ApiError(String(body?.error || `Request failed (${response.status})`), response.status, String(body?.code || ''));
  }
  return body as T;
}
