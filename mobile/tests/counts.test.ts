import { describe, expect, it, vi } from 'vitest';
import { CountStore, formatCount } from '../src/lib/counts';
import type { Song } from '../src/lib/catalog';

const song = { key: 'a', title: 'A', artist: 'X', likes: 2, shares: 1 } as Song;

describe('CountStore', () => {
  it('seeds from the catalog and never lowers a raised count', async () => {
    const post = vi.fn().mockResolvedValue({ success: true, likes: 3 });
    const store = new CountStore(post);
    store.seed([song]);
    await store.like(song, 'mobile_app');
    expect(store.get(song).likes).toBe(3);
    store.seed([song]); // stale catalog says 2
    expect(store.get(song).likes).toBe(3);
    expect(post.mock.calls[0][0]).toMatchObject({ event_type: 'like', song_key: 'a', source: 'mobile_app' });
  });

  it('takes a higher server share count and keeps optimistic on failure', async () => {
    const store = new CountStore(vi.fn().mockResolvedValueOnce({ success: true, shares: 9 }).mockRejectedValueOnce(new Error('x')));
    await store.share(song, 'mobile_app');
    expect(store.get(song).shares).toBe(9);
    await store.share(song, 'mobile_app');
    expect(store.get(song).shares).toBe(10);
  });

  it('formats counts compactly', () => {
    expect([formatCount(999), formatCount(1234), formatCount(56789), formatCount(1_550_000)]).toEqual(['999', '1.2K', '56K', '1.5M']);
  });
});
