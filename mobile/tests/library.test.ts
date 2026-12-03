import { describe, expect, it, vi } from 'vitest';

vi.mock('@aparajita/capacitor-secure-storage', () => ({
  SecureStorage: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => undefined), removeItem: vi.fn(async () => undefined) }
}));
vi.mock('@dwbn/capacitor-plugin-playlist', () => ({ Playlist: {}, RmxAudioStatusMessage: {} }));
vi.mock('@capacitor/app', () => ({ App: { addListener: vi.fn() } }));

const { moveItem } = await import('../src/screens/Library');

describe('moveItem', () => {
  it('swaps with the neighbour', () => {
    expect(moveItem(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c']);
    expect(moveItem(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'c', 'b']);
  });
  it('ignores moves past either end', () => {
    expect(moveItem(['a', 'b'], 0, -1)).toEqual(['a', 'b']);
    expect(moveItem(['a', 'b'], 1, 1)).toEqual(['a', 'b']);
  });
});
