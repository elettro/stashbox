import type { Song } from '../lib/catalog';

/** The Room's genre "wings", as on elettro.com/mall/radio/room (same names and colors), plus the genres prod has since added. */
export interface Family {
  id: string;
  name: string;
  color: string;
  genres: string[];
}

export const FAMILIES: Family[] = [
  { id: 'reggae', name: 'Reggae & Island', color: '#ffb02e', genres: ['Reggae', 'Ska', 'Hawaiian', 'Dub'] },
  { id: 'rock', name: 'Rock & Psych', color: '#ff4f6a', genres: ['Rock', 'Folk Rock', 'Psychedelic Rock', 'Psychedelic', 'Shoegaze', 'Rockabilly'] },
  { id: 'pop', name: 'Pop & Dance', color: '#ff5fd2', genres: ['Pop', 'Tropical Pop', 'EDM'] },
  { id: 'soul', name: 'Soul & Funk', color: '#a56bff', genres: ['Soul', 'Old Soul', 'Funk', 'Funk/Soul', 'Gospel', 'Bluesy', 'Blues'] },
  { id: 'rap', name: 'Rap', color: '#3d86ff', genres: ['Rap', 'Comedy Rap', 'Miami Hip Hop', 'Hip Hop'] },
  { id: 'latin', name: 'Latin & World', color: '#18c29c', genres: ['Rumba Flamenco', 'Salsa', 'Afro-Cuban Jazz', 'Italian', 'World', 'Bossa Nova', 'Samba', 'Latin Pop'] },
  { id: 'jazz', name: 'Jazz & Jams', color: '#22e6ff', genres: ['Jazz', 'Live Jam', 'Instrumental'] },
  { id: 'more', name: 'More', color: '#c9d1d9', genres: [] }
];

const byGenre = new Map<string, Family>();
for (const f of FAMILIES) for (const g of f.genres) byGenre.set(g.toLowerCase(), f);

export function familyOf(genre: string): Family {
  return byGenre.get(genre.trim().toLowerCase()) ?? FAMILIES[FAMILIES.length - 1];
}

export interface Wing {
  family: Family;
  songs: Song[];
}

/** Songs grouped into wings, in the families' order, each sorted by title. Empty wings are left out. */
export function buildWings(songs: Song[]): Wing[] {
  const groups = new Map<string, Song[]>();
  for (const s of songs) {
    const f = familyOf(s.genre);
    const list = groups.get(f.id) ?? [];
    list.push(s);
    groups.set(f.id, list);
  }
  return FAMILIES.filter((f) => groups.has(f.id)).map((family) => ({
    family,
    songs: (groups.get(family.id) ?? []).sort((a, b) => a.title.localeCompare(b.title))
  }));
}

export type RoomFilter = { kind: 'all' } | { kind: 'family'; id: string } | { kind: 'live' };

export function matches(filter: RoomFilter, song: Song): boolean {
  if (filter.kind === 'all') return true;
  if (filter.kind === 'live') return song.live;
  return familyOf(song.genre).id === filter.id;
}

/** Wall layout: how many columns each wing needs with `rows` covers per column, and the ring's radius. */
export function layoutRing(wings: Wing[], rows: number, pitch: number, gapCols: number, minRadius: number) {
  const cols = wings.map((w) => Math.ceil(w.songs.length / rows));
  const total = cols.reduce((a, b) => a + b, 0) + gapCols * wings.length;
  const radius = Math.max(minRadius, (total * pitch) / (2 * Math.PI));
  const step = (2 * Math.PI) / Math.max(total, 1); // angle per column, stretched to close the ring
  let at = 0;
  const sectors = wings.map((_w, i) => {
    const start = at + (gapCols / 2) * step;
    at += (cols[i] + gapCols) * step;
    return { start, end: start + cols[i] * step, cols: cols[i] };
  });
  return { radius, step, sectors };
}
