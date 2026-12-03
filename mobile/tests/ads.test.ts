import { describe, expect, it, vi } from 'vitest';
import { AdBreaks, buildBreak, dateEligible, normalizeAds, normalizeSettings, weightedPick, type Ad } from '../src/lib/ads';

const row = (over: Record<string, unknown> = {}) => ({
  id: 'a1', internal_title: 'Tahiti Cora', description: '', video_url: 'https://cdn.example/a.mp4', click_url: '',
  frequency: 'High', skip_after_seconds: 5, no_skipping: false, active: true, hidden: false,
  start_date: '2026-06-14T00:00:00.000Z', end_date: null, duration_seconds: null, ...over
});

describe('ad admin data', () => {
  it('reads settings like the website and fails closed', () => {
    expect(normalizeSettings({ success: true, settings: { ads_enabled: true, break_method: 'count', ads_per_break: 2, target_ad_seconds: 30, break_interval: 3 } }))
      .toEqual({ enabled: true, breakMethod: 'count', adsPerBreak: 2, targetSeconds: 30, interval: 3 });
    expect(normalizeSettings({ settings: { ads_enabled: 'true', break_interval: 9, ads_per_break: 7 } })).toMatchObject({ enabled: true, interval: 1, adsPerBreak: 1 });
    expect(normalizeSettings({}).enabled).toBe(false);
    expect(normalizeSettings(null).enabled).toBe(false);
  });

  it('keeps active, unhidden ads with media and reads their rules', () => {
    const ads = normalizeAds({ ads: [row(), row({ id: 'b', hidden: true }), row({ id: 'c', active: false }), row({ id: 'd', video_url: '' }), row({ id: 'e', frequency: 'Low', no_skipping: true, click_url: 'https://x.y' })] });
    expect(ads.map((a) => a.id)).toEqual(['a1', 'e']);
    expect(ads[0]).toMatchObject({ isVideo: true, weight: 6, skipEnabled: true, skipAfterSeconds: 5, startDate: '2026-06-14', endDate: '' });
    expect(ads[1]).toMatchObject({ weight: 1, skipEnabled: false, clickUrl: 'https://x.y' });
  });

  it('respects start and end dates', () => {
    const now = new Date(2026, 11, 3, 12);
    expect(dateEligible({ startDate: '2026-12-04', endDate: '' }, now)).toBe(false);
    expect(dateEligible({ startDate: '2026-12-03', endDate: '2026-12-03' }, now)).toBe(true);
    expect(dateEligible({ startDate: '', endDate: '2026-12-02' }, now)).toBe(false);
  });
});

describe('picking a break', () => {
  const ads = normalizeAds({ ads: [row({ id: 'hi', frequency: 'High' }), row({ id: 'lo', frequency: 'Low' })] }) as Ad[];

  it('weights High over Low and avoids repeats in one break', () => {
    expect(weightedPick(ads, new Set(), () => 0.5)!.id).toBe('hi');
    expect(weightedPick(ads, new Set(), () => 0.99)!.id).toBe('lo');
    expect(weightedPick(ads, new Set(['hi']), () => 0)!.id).toBe('lo');
    const two = buildBreak(ads, { enabled: true, breakMethod: 'count', adsPerBreak: 2, targetSeconds: 30, interval: 1 }, {}, () => 0);
    expect(two.map((a) => a.id)).toEqual(['hi', 'lo']);
  });

  it('fills a seconds break to the target length', () => {
    const q = buildBreak(ads, { enabled: true, breakMethod: 'seconds', adsPerBreak: 1, targetSeconds: 30, interval: 1 }, { hi: 10, lo: 10 }, () => 0);
    expect(q).toHaveLength(3);
  });
});

function memCache() {
  let v: string | null = null;
  return { get: async () => v, set: async (x: string) => void (v = x) };
}

describe('AdBreaks cadence', () => {
  const setup = (settings: Record<string, unknown>, rows = [row()]) => {
    const post = vi.fn().mockResolvedValue(undefined);
    const fetchJson = vi.fn(async (url: string) => (url.endsWith('/ad-settings') ? { settings } : { ads: rows }));
    return { breaks: new AdBreaks(fetchJson, post, 'test', memCache()), post, fetchJson };
  };

  it('owes a break after every song at interval 1', async () => {
    const { breaks } = setup({ ads_enabled: true, break_interval: 1 });
    await breaks.refresh(true);
    expect(breaks.breakAfterCurrentSong()).toHaveLength(1);
    breaks.songCompleted(true);
    expect(breaks.breakAfterCurrentSong()).toHaveLength(1);
  });

  it('owes a break after every 3rd finished song, and skips do not count', async () => {
    const { breaks } = setup({ ads_enabled: true, break_interval: 3 });
    await breaks.refresh(true);
    expect(breaks.breakAfterCurrentSong()).toHaveLength(0);
    breaks.songCompleted(false);
    expect(breaks.breakAfterCurrentSong()).toHaveLength(0);
    breaks.songCompleted(false);
    expect(breaks.breakAfterCurrentSong()).toHaveLength(1);
    breaks.songCompleted(true);
    expect(breaks.breakAfterCurrentSong()).toHaveLength(0);
  });

  it('plays nothing when ads are off or the admin is unreachable', async () => {
    const off = setup({ ads_enabled: false });
    await off.breaks.refresh(true);
    expect(off.breaks.breakAfterCurrentSong()).toHaveLength(0);
    const down = new AdBreaks(vi.fn().mockRejectedValue(new Error('offline')), vi.fn(), 'test', memCache());
    await down.refresh(true);
    expect(down.breakAfterCurrentSong()).toHaveLength(0);
  });

  it('caps plays per session and posts tracking events', async () => {
    const { breaks, post } = setup({ ads_enabled: true, break_interval: 1 }, [row({ max_plays_per_session: 1 })]);
    await breaks.refresh(true);
    const [ad] = breaks.breakAfterCurrentSong();
    breaks.track(ad, 'ad_start');
    expect(breaks.breakAfterCurrentSong()).toHaveLength(0);
    expect(post.mock.calls[0][0]).toMatchObject({ ad_id: 'a1', event_type: 'ad_start', source: 'test', page: 'app' });
  });

  it('offline, uses the last admin settings with only saved ads', async () => {
    const cache = memCache();
    let online = true;
    const fetchJson = vi.fn(async (url: string) => {
      if (!online) throw new Error('offline');
      return url.endsWith('/ad-settings') ? { settings: { ads_enabled: true, break_interval: 1 } } : { ads: [row({ id: 'saved' }), row({ id: 'not' })] };
    });
    const breaks = new AdBreaks(fetchJson, vi.fn().mockResolvedValue(undefined), 'test', cache);
    await breaks.refresh(true);
    online = false;
    await breaks.refresh(true);
    expect(breaks.offlineOnly).toBe(true);
    expect(breaks.breakAfterCurrentSong()).toHaveLength(0);
    breaks.isSaved = (id) => id === 'saved';
    expect(breaks.breakAfterCurrentSong().map((a) => a.id)).toEqual(['saved']);
  });
});
