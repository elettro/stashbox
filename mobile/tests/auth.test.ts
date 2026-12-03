import { describe, expect, it, vi } from 'vitest';

vi.mock('@aparajita/capacitor-secure-storage', () => ({
  SecureStorage: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => undefined), removeItem: vi.fn(async () => undefined) }
}));

const { friendlyAuthError, needsRefresh, tokensFromResult } = await import('../src/lib/auth');

describe('auth helpers', () => {
  it('keeps the refresh token when Cognito refresh omits it', () => {
    const first = tokensFromResult({ AccessToken: 'a1', IdToken: 'i1', RefreshToken: 'r1', ExpiresIn: 900 }, null, 0);
    const refreshed = tokensFromResult({ AccessToken: 'a2', ExpiresIn: 900 }, first, 1000);
    expect(refreshed).toEqual({ accessToken: 'a2', idToken: 'i1', refreshToken: 'r1', expiresAt: 901_000 });
  });

  it('refreshes two minutes before expiry', () => {
    const tokens = { accessToken: 'a', idToken: 'i', refreshToken: 'r', expiresAt: 10 * 60_000 };
    expect(needsRefresh(tokens, 7 * 60_000)).toBe(false);
    expect(needsRefresh(tokens, 8 * 60_000 + 1)).toBe(true);
  });

  it('shows the same messages as the website', () => {
    expect(friendlyAuthError({ code: 'NotAuthorizedException' })).toBe('Incorrect email or password.');
    expect(friendlyAuthError({ code: 'UserNotConfirmedException' })).toBe('Verify your email before logging in.');
    expect(friendlyAuthError({ code: 'LimitExceededException' })).toBe('Too many attempts. Wait and try again.');
    expect(friendlyAuthError({ status: 429 })).toBe('Too many attempts. Wait and try again.');
  });
});
