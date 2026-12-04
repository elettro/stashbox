import { describe, expect, it } from 'vitest';
import { buildWings, familyOf, layoutRing, matches } from '../src/room/families';
import type { Song } from '../src/lib/catalog';

const song = (key: string, genre: string, live = false) => ({ key, title: key, genre, live }) as Song;

describe('room families', () => {
  it('puts genres in their wing, unknown ones in More', () => {
    expect(familyOf('Reggae').id).toBe('reggae');
    expect(familyOf(' bossa nova ').id).toBe('latin');
    expect(familyOf('Polka').id).toBe('more');
  });

  it('groups songs in family order and drops empty wings', () => {
    const wings = buildWings([song('b', 'Rap'), song('z', 'Reggae'), song('a', 'Reggae')]);
    expect(wings.map((w) => w.family.id)).toEqual(['reggae', 'rap']);
    expect(wings[0].songs.map((s) => s.key)).toEqual(['a', 'z']);
  });

  it('filters by wing and live', () => {
    expect(matches({ kind: 'family', id: 'rap' }, song('x', 'Comedy Rap'))).toBe(true);
    expect(matches({ kind: 'live' }, song('x', 'Rock'))).toBe(false);
    expect(matches({ kind: 'live' }, song('x', 'Rock', true))).toBe(true);
  });

  it('closes the ring with every sector inside it', () => {
    const wings = buildWings(Array.from({ length: 90 }, (_, i) => song(`s${i}`, ['Reggae', 'Rock', 'Pop', 'Rap'][i % 4])));
    const { radius, sectors } = layoutRing(wings, 4, 1, 1.5, 5);
    expect(radius).toBeGreaterThanOrEqual(5);
    expect(sectors[sectors.length - 1].end).toBeLessThan(2 * Math.PI);
    expect(sectors.reduce((n, s) => n + s.cols, 0) * 4).toBeGreaterThanOrEqual(90);
  });
});
