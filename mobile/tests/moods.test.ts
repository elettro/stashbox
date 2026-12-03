import { describe, expect, it } from 'vitest';
import { moodList, moodQueue, type Song } from '../src/lib/catalog';

const song = (key: string, moods: string[]) => ({ key, moods }) as unknown as Song;
const songs = [song('a', ['Chill', 'Party']), song('b', ['chill']), song('c', ['party ', 'Chill']), song('d', [])];

describe('moodList', () => {
  it('merges spellings and sorts by song count', () => {
    expect(moodList(songs)).toEqual([
      { key: 'chill', label: 'Chill', count: 3 },
      { key: 'party', label: 'Party', count: 2 }
    ]);
  });
});

describe('moodQueue', () => {
  it('plays the mood first, then the rest of the catalog', () => {
    const q = moodQueue(songs, 'party').map((s) => s.key);
    expect(q).toHaveLength(4);
    expect(q.slice(0, 2).sort()).toEqual(['a', 'c']);
    expect(q.slice(2).sort()).toEqual(['b', 'd']);
  });
});
