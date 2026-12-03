import { API_ROOT } from './config';
import streamMap from './audio-stream-map.json';

/** The subset of a /radio/songs row the app uses. */
export interface ApiSong {
  id: string;
  song_key: string;
  song_name?: string | null;
  display_title?: string | null;
  artist?: string | null;
  genre?: string | null;
  secondary_genre?: string | null;
  mood_tags?: string[] | null;
  album_name?: string | null;
  audio_url?: string | null;
  audio_stream_url?: string | null;
  audio_transcode_status?: string | null;
  song_artwork_url?: string | null;
  resolved_artwork_url?: string | null;
  public_visibility?: string | null;
  featured?: boolean | null;
  explicit?: boolean | null;
  live_recording?: boolean | null;
  created_at?: string | null;
  total_plays?: number | null;
  total_likes?: number | null;
  like_count?: number | null;
  likes?: number | null;
  total_shares?: number | null;
  share_count?: number | null;
  shares?: number | null;
  shop_url?: string | null;
  spotify_url?: string | null;
  apple_music_url?: string | null;
}

export interface Song {
  id: string;
  key: string;
  title: string;
  artist: string;
  album: string;
  genre: string;
  moods: string[];
  artwork: string;
  streamUrl: string;
  /** True when we're falling back to the full WAV master (no MP3 derivative known). */
  isMaster: boolean;
  featured: boolean;
  explicit: boolean;
  live: boolean;
  createdAt: number;
  plays: number;
  likes: number;
  shares: number;
  shopUrl: string;
}

const clean = (value: unknown) => String(value ?? '').trim();
const maxCount = (...values: unknown[]) => Math.max(0, ...values.map((v) => Number(v) || 0));

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

/**
 * Pick the URL to stream. Order: the API's MP3 derivative when ready, then the
 * web player's WAV -> MP3 map, then the WAV master.
 */
export function resolveStreamUrl(song: ApiSong): { url: string; isMaster: boolean } {
  const derivative = clean(song.audio_stream_url);
  const status = clean(song.audio_transcode_status).toLowerCase();
  if (derivative && (!status || status === 'ready')) return { url: derivative, isMaster: false };

  const master = clean(song.audio_url);
  const mapped = (streamMap as Record<string, string>)[pathOf(master)];
  if (mapped) return { url: mapped, isMaster: false };
  return { url: master, isMaster: true };
}

export function normalizeSong(row: ApiSong): Song | null {
  const { url, isMaster } = resolveStreamUrl(row);
  const key = clean(row.song_key) || clean(row.id);
  if (!url || !key) return null;
  if (clean(row.public_visibility) && clean(row.public_visibility) !== 'visible') return null;
  return {
    id: clean(row.id) || key,
    key,
    title: clean(row.display_title) || clean(row.song_name) || 'Untitled',
    artist: clean(row.artist) || 'Stashbox',
    album: clean(row.album_name) || 'Stashbox Radio',
    genre: clean(row.genre),
    moods: Array.isArray(row.mood_tags) ? row.mood_tags.map(clean).filter(Boolean) : [],
    artwork: clean(row.resolved_artwork_url) || clean(row.song_artwork_url),
    streamUrl: url,
    isMaster,
    featured: Boolean(row.featured),
    explicit: Boolean(row.explicit),
    live: Boolean(row.live_recording),
    createdAt: Date.parse(clean(row.created_at)) || 0,
    plays: Number(row.total_plays) || 0,
    likes: maxCount(row.total_likes, row.like_count, row.likes),
    shares: maxCount(row.total_shares, row.share_count, row.shares),
    shopUrl: clean(row.shop_url)
  };
}

export function normalizeCatalog(rows: ApiSong[]): Song[] {
  const seen = new Set<string>();
  const songs: Song[] = [];
  for (const row of rows) {
    const song = normalizeSong(row);
    if (!song || seen.has(song.key)) continue;
    seen.add(song.key);
    songs.push(song);
  }
  return songs;
}

export async function fetchCatalog(signal?: AbortSignal): Promise<Song[]> {
  const response = await fetch(`${API_ROOT}/radio/songs`, { headers: { Accept: 'application/json' }, signal });
  if (!response.ok) throw new Error(`Catalog request failed (${response.status})`);
  const body = await response.json();
  return normalizeCatalog(Array.isArray(body?.songs) ? body.songs : []);
}

/** Fisher-Yates shuffle, returning a new array. */
export function shuffle<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export interface Shelf {
  id: string;
  title: string;
  songs: Song[];
}

/** Home screen rows: Featured, Latest, then each genre with at least 3 songs. */
export function buildShelves(songs: Song[]): Shelf[] {
  const shelves: Shelf[] = [];
  const featured = songs.filter((s) => s.featured);
  if (featured.length) shelves.push({ id: 'featured', title: 'Featured', songs: featured });
  const latest = songs.slice().sort((a, b) => b.createdAt - a.createdAt).slice(0, 12);
  if (latest.length) shelves.push({ id: 'latest', title: 'Latest', songs: latest });
  const popular = songs.slice().sort((a, b) => b.plays - a.plays).slice(0, 12);
  if (popular.length) shelves.push({ id: 'popular', title: 'Most played', songs: popular });

  const byGenre = new Map<string, Song[]>();
  for (const song of songs) {
    if (!song.genre) continue;
    const list = byGenre.get(song.genre) ?? [];
    list.push(song);
    byGenre.set(song.genre, list);
  }
  [...byGenre.entries()]
    .filter(([, list]) => list.length >= 3)
    .sort((a, b) => b[1].length - a[1].length)
    .forEach(([genre, list]) => shelves.push({ id: `genre:${genre}`, title: genre, songs: list }));
  return shelves;
}

export function searchSongs(songs: Song[], query: string): Song[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  return songs.filter((song) => {
    const haystack = [song.title, song.artist, song.album, song.genre, ...song.moods].join(' ').toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

export type SongSort = 'newest' | 'title' | 'artist' | 'plays' | 'likes';

export const SONG_SORTS: { id: SongSort; label: string }[] = [
  { id: 'newest', label: 'Newest' },
  { id: 'title', label: 'A–Z' },
  { id: 'artist', label: 'Artist' },
  { id: 'plays', label: 'Most played' },
  { id: 'likes', label: 'Most liked' }
];

/** Sort a copy of the list. Ties fall back to title. */
export function sortSongs(songs: readonly Song[], sort: SongSort, likesOf: (s: Song) => number = (s) => s.likes): Song[] {
  const byTitle = (a: Song, b: Song) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
  const cmp: Record<SongSort, (a: Song, b: Song) => number> = {
    newest: (a, b) => b.createdAt - a.createdAt || byTitle(a, b),
    title: byTitle,
    artist: (a, b) => a.artist.localeCompare(b.artist, undefined, { sensitivity: 'base' }) || byTitle(a, b),
    plays: (a, b) => b.plays - a.plays || byTitle(a, b),
    likes: (a, b) => likesOf(b) - likesOf(a) || byTitle(a, b)
  };
  return songs.slice().sort(cmp[sort]);
}

/** A filter for the full song list: everything, featured only, or one genre. */
export type SongFilter = { kind: 'all' } | { kind: 'featured' } | { kind: 'genre'; genre: string };

export function filterSongs(songs: readonly Song[], filter: SongFilter, query = ''): Song[] {
  const base =
    filter.kind === 'featured' ? songs.filter((s) => s.featured)
    : filter.kind === 'genre' ? songs.filter((s) => s.genre === filter.genre)
    : songs.slice();
  return query.trim() ? searchSongs(base, query) : base;
}

export interface Mood {
  /** Lowercase key, so "Chill" and "chill" are one mood. */
  key: string;
  label: string;
  count: number;
}

/** Every mood in the catalog, most-tagged first. */
export function moodList(songs: Song[]): Mood[] {
  const moods = new Map<string, { labels: Map<string, number>; songs: Set<string> }>();
  for (const song of songs) {
    for (const raw of song.moods) {
      const label = raw.trim();
      const key = label.toLowerCase();
      if (!key) continue;
      const entry = moods.get(key) ?? { labels: new Map(), songs: new Set() };
      entry.labels.set(label, (entry.labels.get(label) ?? 0) + 1);
      entry.songs.add(song.key);
      moods.set(key, entry);
    }
  }
  return [...moods.entries()]
    .map(([key, e]) => {
      // Show the spelling most songs use, capitalised.
      const best = [...e.labels.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0];
      return { key, label: best.charAt(0).toUpperCase() + best.slice(1), count: e.songs.size };
    })
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** A mood's songs shuffled, then everything else shuffled, so the radio keeps going. */
export function moodQueue(songs: Song[], moodKey: string, random: () => number = Math.random): Song[] {
  const matches = (s: Song) => s.moods.some((m) => m.trim().toLowerCase() === moodKey);
  return [...shuffle(songs.filter(matches), random), ...shuffle(songs.filter((s) => !matches(s)), random)];
}
