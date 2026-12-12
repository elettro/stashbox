import { describe, expect, it } from 'vitest';
import { AR_SCANNER_URL, shopKeyFromLink, songKeyFromLink, songTimeFromLink } from '../src/lib/ar';

describe('AR song links', () => {
  it('reads the song key from the app link the scanner opens', () => {
    expect(songKeyFromLink('stashboxradio://song/palm-trees')).toBe('palm-trees');
    expect(songKeyFromLink('stashboxradio://song/palm%20trees%20live/')).toBe('palm trees live');
    expect(songKeyFromLink('STASHBOXRADIO://song/a?utm_source=ar')).toBe('a');
  });

  it('reads the Radio web page link too', () => {
    expect(songKeyFromLink('https://stashbox.com/radio/?song=palm-trees&utm_source=ar')).toBe('palm-trees');
    expect(songKeyFromLink('https://www.stashbox.com/radio/?song=b')).toBe('b');
  });

  it('ignores anything else', () => {
    expect(songKeyFromLink('https://example.com/radio/?song=a')).toBe('');
    expect(songKeyFromLink('https://stashbox.com/shop/?song=a')).toBe('');
    expect(songKeyFromLink('stashboxradio://song/')).toBe('');
    expect(songKeyFromLink('')).toBe('');
  });

  it('opens the scanner in app mode', () => {
    expect(new URL(AR_SCANNER_URL).searchParams.get('app')).toBe('stashbox');
  });
});

describe('AR song time', () => {
  it('reads where the scanner was in the song', () => {
    expect(songTimeFromLink('stashboxradio://song/a?t=42.5')).toBe(42.5);
    expect(songKeyFromLink('stashboxradio://song/a?t=42.5')).toBe('a');
    expect(songTimeFromLink('stashboxradio://song/a')).toBe(0);
    expect(songTimeFromLink('stashboxradio://song/a?t=-3')).toBe(0);
    expect(songTimeFromLink('stashboxradio://song/a?t=abc')).toBe(0);
  });
});

describe('AR shop links', () => {
  it('reads the song whose merch Buy asks for', () => {
    expect(shopKeyFromLink('stashboxradio://shop/palm-trees')).toBe('palm-trees');
    expect(shopKeyFromLink('stashboxradio://shop/a%20b?utm_source=ar')).toBe('a b');
    expect(shopKeyFromLink('stashboxradio://song/palm-trees')).toBe('');
    expect(songKeyFromLink('stashboxradio://shop/palm-trees')).toBe('');
  });
});

describe('AR lenses', () => {
  it('opens the Jump Meter on ar.elettro.com and tells it it is in the app', async () => {
    const { AR_LENSES, lensUrl } = await import('../src/lib/ar');
    const jump = AR_LENSES.find((l) => l.id === 'jump-meter');
    expect(jump?.url).toBe('https://ar.elettro.com/offthewall/jump?app=stashbox');
    expect(lensUrl('https://ar.elettro.com/offthewall/jump?app=stashbox&units=m')).toBe('https://ar.elettro.com/offthewall/jump?app=stashbox&units=m');
  });
});
