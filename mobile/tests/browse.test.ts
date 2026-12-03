import { describe, expect, it } from 'vitest';
import { filterSongs, sortSongs, type Song } from '../src/lib/catalog';

const s = (key: string, o: Partial<Song>): Song => ({
  id: key, key, title: key, artist: 'Stashbox', album: '', genre: 'Reggae', moods: [], artwork: '', streamUrl: '',
  isMaster: false, featured: false, explicit: false, live: false, createdAt: 0, plays: 0, likes: 0, shares: 0, shopUrl: '', ...o
});
const songs = [
  s('banana', { createdAt: 3, plays: 5, likes: 1, artist: 'Zed' }),
  s('apple', { createdAt: 1, plays: 9, likes: 4, genre: 'Rock', featured: true }),
  s('cherry', { createdAt: 2, plays: 5, likes: 0, artist: 'Amy' })
];
const keys = (list: Song[]) => list.map((x) => x.key);

describe('browse all songs', () => {
  it('sorts five ways', () => {
    expect(keys(sortSongs(songs, 'newest'))).toEqual(['banana', 'cherry', 'apple']);
    expect(keys(sortSongs(songs, 'title'))).toEqual(['apple', 'banana', 'cherry']);
    expect(keys(sortSongs(songs, 'artist'))).toEqual(['cherry', 'apple', 'banana']);
    expect(keys(sortSongs(songs, 'plays'))).toEqual(['apple', 'banana', 'cherry']);
    expect(keys(sortSongs(songs, 'likes', (x) => (x.key === 'cherry' ? 10 : x.likes)))).toEqual(['cherry', 'apple', 'banana']);
  });

  it('filters by featured, genre and text', () => {
    expect(keys(filterSongs(songs, { kind: 'featured' }))).toEqual(['apple']);
    expect(keys(filterSongs(songs, { kind: 'genre', genre: 'Reggae' }))).toEqual(['banana', 'cherry']);
    expect(keys(filterSongs(songs, { kind: 'all' }, 'cher'))).toEqual(['cherry']);
  });
});
