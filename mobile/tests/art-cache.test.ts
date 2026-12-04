import { describe, expect, it } from 'vitest';
import { artFileName, fitWithin } from '../src/lib/art-cache';

describe('art cache', () => {
  it('names files stably and differently per address', () => {
    const a = 'https://d34ez960394y8w.cloudfront.net/songs/x/artwork/1-cover.png';
    expect(artFileName(a)).toBe(artFileName(a));
    expect(artFileName(a)).not.toBe(artFileName(a.replace('1-', '2-')));
    expect(artFileName(a)).toMatch(/^[a-z0-9]+\.jpg$/);
  });
  it('shrinks to 1024 px on the long side and never enlarges', () => {
    expect(fitWithin(2048, 2048)).toEqual({ w: 1024, h: 1024 });
    expect(fitWithin(3000, 1500)).toEqual({ w: 1024, h: 512 });
    expect(fitWithin(600, 600)).toEqual({ w: 600, h: 600 });
  });
});
