import { describe, expect, it } from 'vitest';
import { buildShelves, normalizeCatalog, resolveStreamUrl, searchSongs, shuffle } from '../src/lib/catalog';
import streamMap from '../src/lib/audio-stream-map.json';

const mappedPath = Object.keys(streamMap)[0];

describe('resolveStreamUrl', () => {
  it('prefers the API MP3 derivative when ready', () => {
    expect(resolveStreamUrl({ id: '1', song_key: 'a', audio_url: 'https://x/a.wav', audio_stream_url: 'https://x/a.mp3', audio_transcode_status: 'ready' }))
      .toEqual({ url: 'https://x/a.mp3', isMaster: false });
  });

  it('ignores a derivative that is not ready', () => {
    const r = resolveStreamUrl({ id: '1', song_key: 'a', audio_url: 'https://x/a.wav', audio_stream_url: 'https://x/a.mp3', audio_transcode_status: 'processing' });
    expect(r).toEqual({ url: 'https://x/a.wav', isMaster: true });
  });

  it('maps a WAV master to its MP3 by path, whichever CloudFront host serves it', () => {
    const r = resolveStreamUrl({ id: '1', song_key: 'a', audio_url: `https://other-host.cloudfront.net${mappedPath}` });
    expect(r.isMaster).toBe(false);
    expect(r.url).toMatch(/\.mp3$/);
  });
});

describe('normalizeCatalog', () => {
  it('drops hidden, duplicate and audio-less rows', () => {
    const songs = normalizeCatalog([
      { id: '1', song_key: 'a', display_title: 'A', audio_url: 'https://x/a.wav' },
      { id: '2', song_key: 'a', display_title: 'A again', audio_url: 'https://x/a.wav' },
      { id: '3', song_key: 'b', audio_url: 'https://x/b.wav', public_visibility: 'hidden' },
      { id: '4', song_key: 'c', audio_url: '' }
    ]);
    expect(songs.map((s) => s.key)).toEqual(['a']);
    expect(songs[0].title).toBe('A');
  });
});

describe('shelves, search and shuffle', () => {
  const songs = normalizeCatalog(
    ['Reggae', 'Reggae', 'Reggae', 'Rock'].map((genre, i) => ({
      id: String(i), song_key: `s${i}`, display_title: `Song ${i}`, genre, artist: 'Stashbox',
      audio_url: `https://x/${i}.wav`, featured: i === 0, mood_tags: i === 1 ? ['beach'] : []
    }))
  );

  it('builds featured, latest, most played and genre rows with 3+ songs', () => {
    expect(buildShelves(songs).map((s) => s.id)).toEqual(['featured', 'latest', 'popular', 'genre:Reggae']);
  });

  it('searches across title, genre and mood', () => {
    expect(searchSongs(songs, 'beach').map((s) => s.key)).toEqual(['s1']);
    expect(searchSongs(songs, 'rock song').map((s) => s.key)).toEqual(['s3']);
  });

  it('shuffle keeps every item', () => {
    expect(shuffle(songs).map((s) => s.key).sort()).toEqual(songs.map((s) => s.key).sort());
  });
});
