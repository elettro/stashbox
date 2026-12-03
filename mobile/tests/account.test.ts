import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@aparajita/capacitor-secure-storage', () => ({
  SecureStorage: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => undefined), removeItem: vi.fn(async () => undefined) }
}));

const { account } = await import('../src/lib/account');
const song = { key: 'riding-waves', id: '1', title: 'Riding Waves', artist: 'Stashbox' } as never;

afterEach(() => vi.unstubAllGlobals());

describe('likes', () => {
  it('likes optimistically and sends the song to /radio/me/favorites', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    await account.toggleLike(song);
    expect(account.snapshot.likes.has('riding-waves')).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/radio\/me\/favorites$/);
    expect(JSON.parse(String(init.body))).toMatchObject({ song_key: 'riding-waves', display_title: 'Riding Waves' });
  });

  it('rolls back when the API refuses the unlike', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: false, error: 'nope' }), { status: 500 })));
    await expect(account.toggleLike(song)).rejects.toThrow('nope');
    expect(account.snapshot.likes.has('riding-waves')).toBe(true);
  });
});
