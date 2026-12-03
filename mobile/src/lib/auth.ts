import { SecureStorage } from '@aparajita/capacitor-secure-storage';
import { API_ROOT } from './config';

/**
 * Stashbox Radio accounts: the same Cognito user pool and flows as the website
 * (radio/v2-auth-sheet.js, radio/v2-session-manager.js). Tokens live in the
 * iOS Keychain / Android Keystore, never in plain app storage.
 */

export interface Tokens {
  accessToken: string;
  idToken: string;
  refreshToken: string;
  /** Epoch ms when the access token expires. */
  expiresAt: number;
}

interface AuthConfig {
  enabled: boolean;
  region: string;
  app_client_id: string;
}

export class AuthError extends Error {
  constructor(message: string, readonly code = '', readonly status = 0) {
    super(message);
  }
}

const TOKENS_KEY = 'stashbox.tokens.v1';
const REFRESH_LEEWAY_MS = 2 * 60 * 1000;

let configPromise: Promise<AuthConfig> | null = null;
let refreshPromise: Promise<Tokens | null> | null = null;
let cached: Tokens | null | undefined;
const listeners = new Set<(signedIn: boolean) => void>();

export function onSessionChange(listener: (signedIn: boolean) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit(signedIn: boolean) {
  for (const listener of listeners) listener(signedIn);
}

/** Map Cognito and API error codes to the same messages the website shows. */
export function friendlyAuthError(error: unknown): string {
  const e = error as { code?: string; status?: number; message?: string };
  const code = String(e?.code || '');
  if (code.includes('NotAuthorized')) return 'Incorrect email or password.';
  if (code.includes('UserNotConfirmed')) return 'Verify your email before logging in.';
  if (code.includes('CodeMismatch')) return 'The confirmation code is incorrect.';
  if (code.includes('ExpiredCode')) return 'That code expired. Request a new one.';
  if (code.includes('UsernameExists')) return 'An account with this email already exists.';
  if (code.includes('InvalidPassword')) return 'Use at least 12 characters with uppercase, lowercase, number, and symbol.';
  if (code.includes('LimitExceeded') || e?.status === 429 || code === 'RATE_LIMITED') return 'Too many attempts. Wait and try again.';
  if (code === 'ACCOUNT_ERASED') return 'This account was permanently deleted.';
  return e?.message || 'Something went wrong. Try again.';
}

async function getConfig(): Promise<AuthConfig> {
  if (!configPromise) {
    configPromise = fetch(`${API_ROOT}/radio/auth/config`, { headers: { Accept: 'application/json' } })
      .then((r) => r.json())
      .then((body) => {
        const auth = body?.auth as AuthConfig | undefined;
        if (!auth?.enabled || !auth.region || !auth.app_client_id) throw new AuthError('Accounts are not available right now.');
        return auth;
      })
      .catch((error) => {
        configPromise = null;
        throw error;
      });
  }
  return configPromise;
}

async function cognito<T = Record<string, unknown>>(operation: string, payload: Record<string, unknown>): Promise<T> {
  const config = await getConfig();
  const response = await fetch(`https://cognito-idp.${config.region}.amazonaws.com/`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-amz-json-1.1',
      'X-Amz-Target': `AWSCognitoIdentityProviderService.${operation}`
    },
    body: JSON.stringify(payload)
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = String(body?.__type || body?.code || '').split('#').pop() || '';
    throw new AuthError(String(body?.message || body?.Message || 'Request failed'), code, response.status);
  }
  return body as T;
}

/** The API's per-IP rate limit on auth actions, the same as the website uses. */
async function guard(action: 'signup' | 'login' | 'verify' | 'forgot_password' | 'reset_password' | 'refresh') {
  const response = await fetch(`${API_ROOT}/radio/auth/guard`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action })
  });
  if (response.status === 429) throw new AuthError('Too many attempts.', 'RATE_LIMITED', 429);
}

interface AuthResult {
  AccessToken?: string;
  IdToken?: string;
  RefreshToken?: string;
  ExpiresIn?: number;
}

export function tokensFromResult(result: AuthResult, previous: Tokens | null, now = Date.now()): Tokens {
  return {
    accessToken: result.AccessToken || '',
    idToken: result.IdToken || previous?.idToken || '',
    refreshToken: result.RefreshToken || previous?.refreshToken || '',
    expiresAt: now + Math.max(60, Number(result.ExpiresIn || 900)) * 1000
  };
}

export function needsRefresh(tokens: Tokens, now = Date.now()): boolean {
  return !tokens.accessToken || tokens.expiresAt - now < REFRESH_LEEWAY_MS;
}

async function readTokens(): Promise<Tokens | null> {
  if (cached !== undefined) return cached;
  try {
    const value = await SecureStorage.getItem(TOKENS_KEY);
    cached = value ? (JSON.parse(value) as Tokens) : null;
  } catch {
    cached = null;
  }
  return cached;
}

async function writeTokens(tokens: Tokens | null): Promise<void> {
  const wasSignedIn = Boolean(cached?.refreshToken);
  cached = tokens;
  if (tokens) await SecureStorage.setItem(TOKENS_KEY, JSON.stringify(tokens));
  else await SecureStorage.removeItem(TOKENS_KEY).catch(() => undefined);
  if (wasSignedIn !== Boolean(tokens?.refreshToken)) emit(Boolean(tokens?.refreshToken));
}

export async function isSignedIn(): Promise<boolean> {
  return Boolean((await readTokens())?.refreshToken);
}

/** A valid access token, refreshed when close to expiry; null when signed out. */
export async function getAccessToken(force = false): Promise<string | null> {
  const current = await readTokens();
  if (!current?.refreshToken) return current?.accessToken || null;
  if (!force && !needsRefresh(current)) return current.accessToken;
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const config = await getConfig();
        const body = await cognito<{ AuthenticationResult?: AuthResult }>('InitiateAuth', {
          AuthFlow: 'REFRESH_TOKEN_AUTH',
          ClientId: config.app_client_id,
          AuthParameters: { REFRESH_TOKEN: current.refreshToken }
        });
        if (!body.AuthenticationResult?.AccessToken) throw new AuthError('No token returned');
        const next = tokensFromResult(body.AuthenticationResult, current);
        await writeTokens(next);
        return next;
      } catch (error) {
        // A rejected refresh token means the session is over; network errors keep it.
        if ((error as AuthError).code?.includes('NotAuthorized')) await writeTokens(null);
        throw error;
      } finally {
        refreshPromise = null;
      }
    })();
  }
  const next = await refreshPromise;
  return next?.accessToken || null;
}

export async function signIn(email: string, password: string): Promise<void> {
  const config = await getConfig();
  await guard('login');
  const body = await cognito<{ AuthenticationResult?: AuthResult; ChallengeName?: string }>('InitiateAuth', {
    AuthFlow: 'USER_PASSWORD_AUTH',
    ClientId: config.app_client_id,
    AuthParameters: { USERNAME: normalizeEmail(email), PASSWORD: password }
  });
  if (!body.AuthenticationResult?.AccessToken) {
    throw new AuthError(body.ChallengeName ? 'This account needs a step the app does not support yet. Sign in on stashbox.com.' : 'Sign-in failed.');
  }
  await writeTokens(tokensFromResult(body.AuthenticationResult, null));
}

export async function signUp(email: string, password: string, displayName: string): Promise<void> {
  const config = await getConfig();
  await guard('signup');
  const address = normalizeEmail(email);
  await cognito('SignUp', {
    ClientId: config.app_client_id,
    Username: address,
    Password: password,
    UserAttributes: [
      { Name: 'email', Value: address },
      { Name: 'preferred_username', Value: displayName.trim() }
    ]
  });
}

export async function confirmSignUp(email: string, code: string): Promise<void> {
  const config = await getConfig();
  await guard('verify');
  await cognito('ConfirmSignUp', { ClientId: config.app_client_id, Username: normalizeEmail(email), ConfirmationCode: code.trim() });
}

export async function resendCode(email: string): Promise<void> {
  const config = await getConfig();
  await guard('verify');
  await cognito('ResendConfirmationCode', { ClientId: config.app_client_id, Username: normalizeEmail(email) });
}

export async function forgotPassword(email: string): Promise<void> {
  const config = await getConfig();
  await guard('forgot_password');
  await cognito('ForgotPassword', { ClientId: config.app_client_id, Username: normalizeEmail(email) });
}

export async function resetPassword(email: string, code: string, password: string): Promise<void> {
  const config = await getConfig();
  await guard('reset_password');
  await cognito('ConfirmForgotPassword', {
    ClientId: config.app_client_id,
    Username: normalizeEmail(email),
    ConfirmationCode: code.trim(),
    Password: password
  });
}

export async function signOut(): Promise<void> {
  const current = await readTokens();
  await writeTokens(null);
  if (current?.refreshToken) {
    const config = await getConfig().catch(() => null);
    if (config) {
      await cognito('RevokeToken', { ClientId: config.app_client_id, Token: current.refreshToken }).catch(() => undefined);
    }
  }
}

/** Removes the Cognito login itself, after the API has erased the account data. */
export async function deleteCognitoUser(accessToken: string): Promise<void> {
  await cognito('DeleteUser', { AccessToken: accessToken }).catch(() => undefined);
  await writeTokens(null);
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
