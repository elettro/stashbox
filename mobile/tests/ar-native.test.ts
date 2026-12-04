import { describe, expect, it } from 'vitest';
import { isRotated, savings, alwaysWatched, coverSpec, dropRadioDuplicates, titleKey, eventRef, localize, mergeSets, rememberSong, resolveEntry, scanHint, scanRefs, songKeyOf, sortActions, webScannerUrl, type ArTrigger } from '../src/lib/ar-native';

const trig = (id: string, target: string, actions: any[] = []) => ({ id, name: id, target: { name: target, json: { imagePath: `https://ar.elettro.com/${target}_luminance.jpg` } }, actions });

describe('native AR cover list', () => {
  it('watches the Radio set first, then every brand the AR addresses scan, once each', () => {
    expect(scanRefs({ _scan: ['elettro/ar', 'stashbox/radio', 'solarmeister/scan'] })).toEqual(['stashbox/radio', 'elettro/ar', 'solarmeister/scan']);
    expect(scanRefs({ 'ar.stashbox.com': { brand: 'stashbox', scan: ['neckermann-strom/scan'] }, _scan: ['elettro/ar'] })).toEqual(['stashbox/radio', 'neckermann-strom/scan']);
    expect(scanRefs({})).toEqual(['stashbox/radio']);
  });

  it('finds the scanner a QR code points at', () => {
    const m = { enabled: true, main: 'radio', qrs: { radio: { mode: 'scanner', manifest: 'https://x/set.json' }, web: { mode: 'url', url: 'https://y' } } };
    expect(resolveEntry(m, '')).toEqual({ kind: 'scanner', manifestUrl: 'https://x/set.json' });
    expect(resolveEntry(m, 'web').kind).toBe('url');
    expect(resolveEntry({ enabled: false }, 'radio').kind).toBe('inactive');
    expect(resolveEntry(m, 'nope').kind).toBe('unknown');
  });

  it('merges brands, prefixing ids and names, and keeps the first copy of a shared cover', () => {
    const out = mergeSets([
      { ref: 'stashbox/radio', set: { triggers: [trig('a', 'cover-a'), trig('b', 'cover-b')] } },
      { ref: 'elettro/ar', set: { triggers: [trig('c', 'cover-a'), trig('d', 'cover-d')] } }
    ]);
    expect(out.map((t) => t.target.name)).toEqual(['stashbox--cover-a', 'stashbox--cover-b', 'elettro--cover-d']);
    expect(out[2]).toMatchObject({ id: 'elettro--d', brand: 'elettro', ref: 'elettro/ar' });
    expect(eventRef(out[2])).toEqual({ brand: 'elettro', trigger: 'd' });
    expect(webScannerUrl(out[2])).toBe('https://ar.elettro.com/elettro/ar');
    expect(alwaysWatched(out)).toEqual(['elettro--cover-d']);
  });

  it('points files on any AR host at ar.stashbox.com and leaves other hosts alone', () => {
    const hosts = new Set(['ar.elettro.com']);
    expect(localize({ a: ['https://ar.elettro.com/x/y.jpg?v=1', 'https://cdn.example.com/z.mp4'], n: 2 }, hosts)).toEqual({ a: ['https://ar.stashbox.com/x/y.jpg?v=1', 'https://cdn.example.com/z.mp4'], n: 2 });
  });
});

describe('Radio songs win over demo covers of the same song', () => {
  it('matches titles without notes or punctuation', () => {
    expect(titleKey('Marie-Claude (French)')).toBe(titleKey('Marie-Claude'));
    expect(titleKey("I'm Waiting")).toBe('imwaiting');
  });

  it('leaves out an Elettro demo cover named like a Radio song', () => {
    const song = (title: string) => [{ type: 'song', title, listen: 'https://stashbox.com/radio/?song=x' }];
    const all = mergeSets([
      { ref: 'stashbox/radio', set: { triggers: [{ ...trig('r1', 'radio-lmd'), actions: song('Let Me Down (Live)') }] } },
      { ref: 'elettro/ar', set: { triggers: [{ ...trig('let-me-down', 'let-me-down'), name: 'Let Me Down' }, { ...trig('other', 'other'), name: 'Not a song' }] } }
    ]);
    expect(dropRadioDuplicates(all).map((t) => t.id)).toEqual(['stashbox--r1', 'elettro--other']);
  });
});

describe('native AR actions', () => {
  const song = { type: 'song', title: 'Palm Trees', artist: 'Stashbox', artwork: 'https://a/art.jpg', clips: ['https://c/1.mp4'], listen: 'https://stashbox.com/radio/?song=palm-trees', buy: 'https://shop' };

  it('reads the Radio song key from Listen', () => {
    expect(songKeyOf(song)).toBe('palm-trees');
    expect(songKeyOf({ type: 'song' })).toBe('');
  });

  it('puts a song clip on the cover with its artwork as the poster', () => {
    expect(coverSpec(trig('a', 'a', [song]) as unknown as ArTrigger)).toEqual({ kind: 'video', urls: ['https://c/1.mp4'], poster: 'https://a/art.jpg', fit: 'crop' });
    expect(coverSpec(trig('a', 'a', [{ ...song, clips: [] }]) as unknown as ArTrigger)).toEqual({ kind: 'images', urls: ['https://a/art.jpg'], fit: 'fill' });
  });

  it('a hand-added video wins over the song, and forms go to the web scanner', () => {
    const t = trig('a', 'a', [song, { type: 'video', url: 'https://v.mp4', fit: 'float' }, { type: 'link', label: 'Shop', url: 'https://shop.example.com/x' }]) as unknown as ArTrigger;
    expect(coverSpec(t)).toMatchObject({ kind: 'video', urls: ['https://v.mp4'], fit: 'float' });
    const s = sortActions(t.actions);
    expect(s.links).toEqual([{ label: 'Shop', url: 'https://shop.example.com/x?utm_source=ar' }]);
    expect(sortActions([{ type: 'form' }]).webOnly).toMatchObject({ type: 'form' });
  });
});

describe('scan tip and playlist', () => {
  it('shows the tip at most 5 times and never after its X', () => {
    let saved: unknown = null;
    const seen = [];
    for (let i = 0; i < 7; i++) {
      const r = scanHint(saved);
      seen.push(r.show);
      saved = JSON.stringify(r.save);
    }
    expect(seen).toEqual([true, true, true, true, true, false, false]);
    expect(scanHint({ shown: 1, closed: true }).show).toBe(false);
    expect(scanHint('not json').show).toBe(true);
  });

  it('keeps each song once, newest first', () => {
    const e = (key: string) => ({ key, title: key, artist: '', artwork: '', at: 0 });
    expect(rememberSong([e('a'), e('b')], e('b')).map((x) => x.key)).toEqual(['b', 'a']);
    expect(rememberSong([e('a')], e('b'), 1).map((x) => x.key)).toEqual(['b']);
  });
});

describe('3D models and scratch cards are native', () => {
  it('puts a built-in model on the cover and keeps forms for the web', () => {
    const t = trig('m', 'm', [{ type: 'model', builtin: 'solarpanel', scale: 1.2 }, { type: 'link', label: 'Listen', url: 'https://x.com' }]) as unknown as ArTrigger;
    expect(coverSpec(t)).toEqual({ kind: 'model', urls: [], builtin: 'solarpanel', scale: 1.2 });
    expect(coverSpec(trig('v', 'v', [{ type: 'model' }]) as unknown as ArTrigger)).toMatchObject({ kind: 'model', builtin: 'vinyl' });
    expect(sortActions([{ type: 'scratch', prize: '5%' }])).toMatchObject({ scratch: { prize: '5%' }, webOnly: null });
    expect(sortActions([{ type: 'form' }]).webOnly).toMatchObject({ type: 'form' });
  });

  it('counts the rubbed-off share of the scratch layer', async () => {
    const { clearedShare } = await import('../src/components/ScratchCard');
    const data = new Uint8ClampedArray(64 * 4).fill(255);
    expect(clearedShare(data)).toBe(0);
    for (let i = 3; i < data.length / 2; i += 4) data[i] = 0;
    expect(clearedShare(data)).toBe(0.5);
  });
});

describe('savings calculator is native', () => {
  it('sorts the calculator as its own action, not a web hand-off', () => {
    expect(sortActions([{ type: 'calculator', title: 'Save' }])).toMatchObject({ calculator: { title: 'Save' }, webOnly: null });
  });

  it('matches the web scanner estimate', () => {
    // 1 kWp * 900 kWh * 0.85 = 765 kWh used, * 0.35 = 267.75 a year; 800 / 267.75 = ~3 years
    const r = savings({ use: 3200, kwp: 1, selfUse: 0.85, yieldPerKwp: 900, pricePerKwh: 0.35, price: 800 });
    expect(r.perYear).toBeCloseTo(267.75);
    expect(r.years).toBeCloseTo(800 / 267.75);
    // capped by what the house uses
    expect(savings({ use: 500, kwp: 2, selfUse: 0.8, yieldPerKwp: 900, pricePerKwh: 0.35, price: 1000 }).perYear).toBeCloseTo(175);
    expect(savings({ use: 0, kwp: 1, selfUse: 0.8, yieldPerKwp: 900, pricePerKwh: 0.35, price: 1000 }).years).toBeNull();
  });

  it('formats money and labels like the web scanner', async () => {
    const { money, calcLabels } = await import('../src/components/SavingsCalculator');
    expect(money(1234.4, 'de-DE')).toBe('1.234 €');
    expect(money(1234.4, 'en-GB')).toBe('€1,234');
    expect(calcLabels({ saves: 'Savings per year', locale: 'en-GB' })).toMatchObject({ saves: 'Savings per year', use: 'Dein Stromverbrauch pro Jahr', locale: 'en-GB' });
  });
});

describe('9:16 artwork list', () => {
  it('keeps only https addresses keyed by song', async () => {
    const { cleanIndex } = await import('../src/lib/portrait-art');
    expect(cleanIndex({ a: 'https://x/a-9x16.png', b: 'http://x/b.png', c: 3, '': 'https://x' })).toEqual({ a: 'https://x/a-9x16.png' });
    expect(cleanIndex(null)).toEqual({});
    expect(cleanIndex(['https://x'])).toEqual({});
  });
});

describe('turned 8th Wall covers', () => {
  it('reads properties.isRotated from the target', () => {
    const t = (props: unknown) => ({ id: 'a', name: 'a', brand: 'b', ref: 'b/s', target: { name: 'a', json: { imagePath: 'https://x', properties: props } }, actions: [] }) as unknown as ArTrigger;
    expect(isRotated(t({ isRotated: true, width: 810 }))).toBe(true);
    expect(isRotated(t({ isRotated: false }))).toBe(false);
    expect(isRotated(t(undefined))).toBe(false);
    expect(isRotated(t('yes'))).toBe(false);
  });
});
