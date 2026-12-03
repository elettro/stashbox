import { Preferences } from '@capacitor/preferences';
import { API_ROOT } from './config';
import { outbox } from './outbox';

/**
 * Ad breaks, run by the Stashbox Radio ads admin exactly like the website
 * (radio/v2-ads-cms-runtime.js): the same settings and ad list, the same
 * weighting, dates, per-session caps and skip rules, and the same tracking
 * events, so app views, skips and clicks show up in the admin stats.
 * Any failure to read the admin turns ads off ("fail closed").
 */
export interface AdSettings {
  enabled: boolean;
  breakMethod: 'count' | 'seconds';
  adsPerBreak: number;
  targetSeconds: number;
  /** A break after every N songs that finish on their own. */
  interval: number;
}

export interface Ad {
  id: string;
  title: string;
  description: string;
  mediaUrl: string;
  isVideo: boolean;
  clickUrl: string;
  ctaLabel: string;
  posterUrl: string;
  weight: number;
  durationSeconds: number;
  skipEnabled: boolean;
  skipAfterSeconds: number;
  maxPlaysPerSession: number;
  startDate: string;
  endDate: string;
}

export type AdEvent = 'ad_start' | 'ad_complete' | 'ad_skip' | 'ad_click' | 'ad_error';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const ADS_OFF: AdSettings = Object.freeze({ enabled: false, breakMethod: 'count', adsPerBreak: 1, targetSeconds: 30, interval: 1 });
const WEIGHTS: Record<string, number> = { low: 1, medium: 3, high: 6 };
const FALLBACK_DURATION = 15;
const REFRESH_MIN_MS = 60_000;
const CACHE_KEY = 'ads.cache.v1';
/** Offline, the last admin settings are used for up to a week. */
const CACHE_MAX_AGE_MS = 7 * 24 * 3600_000;

export interface AdCache {
  get(): Promise<string | null>;
  set(value: string): Promise<void>;
}

const preferencesCache: AdCache = {
  get: async () => (await Preferences.get({ key: CACHE_KEY })).value,
  set: async (value) => {
    await Preferences.set({ key: CACHE_KEY, value });
  }
};

const clean = (v: unknown) => String(v ?? '').trim().replace(/^"|"$/g, '');
const bool = (v: unknown) => v === true || v === 1 || ['true', '1', 'yes', 'on'].includes(clean(v).toLowerCase());
const fixUrl = (v: unknown) => clean(v).replace('www.dropbox.com', 'dl.dropboxusercontent.com').replace(/\?dl=[01]/, '');
const pick = <T,>(value: number, allowed: T[], fallback: T) => (allowed.includes(value as T) ? (value as T) : fallback);

function unwrap(data: unknown): Json {
  const d = data as Json;
  if (typeof d?.body === 'string') {
    try {
      return unwrap(JSON.parse(d.body));
    } catch {
      return d;
    }
  }
  return d;
}

export function normalizeSettings(data: unknown): AdSettings {
  const parsed = unwrap(data);
  const s = parsed?.settings && typeof parsed.settings === 'object' ? parsed.settings : parsed;
  if (!s || typeof s !== 'object' || !('ads_enabled' in s)) return { ...ADS_OFF };
  return {
    enabled: bool(s.ads_enabled),
    breakMethod: s.break_method === 'seconds' ? 'seconds' : 'count',
    adsPerBreak: pick(Number(s.ads_per_break), [1, 2, 3, 4, 5], 1),
    targetSeconds: pick(Number(s.target_ad_seconds), [15, 30, 45, 60, 90], 30),
    interval: pick(Number(s.break_interval), [1, 2, 3], 1)
  };
}

/** The date part of "2026-06-14" or "2026-06-14T00:00:00.000Z". */
const day = (v: string) => (/^\d{4}-\d{2}-\d{2}/.exec(v)?.[0] ?? '');

export function normalizeAd(row: Json): Ad | null {
  if (!row || typeof row !== 'object') return null;
  const title = clean(row.internal_title || row.title || row.ad_title || row.name || 'Stashbox Radio Ad');
  const mediaUrl = fixUrl(row.mediaUrl || row.media_url || row.video_url || row.videoUrl || row.ad_url || row.adUrl || row.file_url || row.fileUrl || row.s3_url || row.s3Url);
  const clickUrl = clean(row.clickUrl || row.click_url || row.cta_url || row.ctaUrl || row.url);
  const id = clean(row.id || row.ad_id || row.adId);
  const active = (bool(row.active) || clean(row.status).toLowerCase() === 'active' || bool(row.is_active)) && !bool(row.hidden);
  if (!id || !mediaUrl || !active) return null;
  const audioOnly = /\.(mp3|m4a|aac|wav|ogg)(\?|#|$)/i.test(mediaUrl) || clean(row.media_type).toLowerCase() === 'audio';
  return {
    id,
    title,
    description: clean(row.internal_description || row.description || row.ad_description),
    mediaUrl,
    isVideo: !audioOnly,
    clickUrl: /^https?:\/\//i.test(clickUrl) ? clickUrl : '',
    ctaLabel: clean(row.cta_label || row.ctaLabel) || 'Learn more',
    posterUrl: fixUrl(row.thumbnail_url || row.thumbnailUrl || row.poster_image_url || row.posterImageUrl),
    weight: WEIGHTS[clean(row.frequency).toLowerCase()] ?? WEIGHTS.medium,
    durationSeconds: Math.max(0, Number(row.durationSeconds ?? row.duration_seconds ?? row.duration ?? 0) || 0),
    skipEnabled: row.no_skipping !== undefined && row.no_skipping !== null ? !bool(row.no_skipping) : row.skip_enabled === undefined ? true : bool(row.skip_enabled),
    skipAfterSeconds: Math.max(0, Number(row.skip_after_seconds ?? row.skipAfterSeconds ?? 0) || 0),
    maxPlaysPerSession: Math.max(1, Number(row.max_plays_per_session ?? row.maxPlaysPerSession ?? 99) || 99),
    startDate: day(clean(row.start_date || row.startDate)),
    endDate: day(clean(row.end_date || row.endDate))
  };
}

export function normalizeAds(data: unknown): Ad[] {
  const parsed = unwrap(data);
  const rows: Json[] = Array.isArray(parsed) ? parsed : (['ads', 'items', 'data'].map((k) => parsed?.[k]).find(Array.isArray) ?? []);
  return rows.map(normalizeAd).filter((a): a is Ad => a !== null);
}

/** Inside its start and end dates, in the listener's local time (as on the web). */
export function dateEligible(ad: Pick<Ad, 'startDate' | 'endDate'>, now = new Date()): boolean {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ad.startDate) {
    const start = new Date(`${ad.startDate}T00:00:00`).getTime();
    if (Number.isFinite(start) && today < start) return false;
  }
  if (ad.endDate) {
    const end = new Date(`${ad.endDate}T23:59:59`).getTime();
    if (Number.isFinite(end) && now.getTime() > end) return false;
  }
  return true;
}

/** Weighted pick (High 6, Medium 3, Low 1), avoiding ads already in this break. */
export function weightedPick(ads: Ad[], used: Set<string>, random = Math.random): Ad | null {
  const unique = ads.filter((a) => !used.has(a.id));
  const candidates = unique.length ? unique : ads;
  const total = candidates.reduce((n, a) => n + a.weight, 0);
  if (!total) return null;
  let r = random() * total;
  for (const ad of candidates) {
    r -= ad.weight;
    if (r < 0) return ad;
  }
  return candidates[candidates.length - 1];
}

export function buildBreak(ads: Ad[], settings: AdSettings, durations: Record<string, number> = {}, random = Math.random): Ad[] {
  if (!ads.length) return [];
  const queue: Ad[] = [];
  const used = new Set<string>();
  const add = () => {
    const ad = weightedPick(ads, used, random);
    if (!ad) return false;
    queue.push(ad);
    used.add(ad.id);
    if (used.size >= ads.length) used.clear();
    return true;
  };
  if (settings.breakMethod === 'seconds') {
    let seconds = 0;
    while (seconds < settings.targetSeconds && queue.length < 20 && add()) {
      const last = queue[queue.length - 1];
      seconds += durations[last.id] || last.durationSeconds || FALLBACK_DURATION;
    }
  } else {
    while (queue.length < settings.adsPerBreak && add());
  }
  return queue;
}

function sessionId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `app-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export class AdBreaks {
  settings: AdSettings = { ...ADS_OFF };
  ads: Ad[] = [];
  private completedSongs = 0;
  private plays: Record<string, number> = {};
  private durations: Record<string, number> = {};
  private lastRefresh = 0;
  private loading: Promise<void> | null = null;
  private session = sessionId();
  /** True while running from the saved copy of the admin (no signal). */
  offlineOnly = false;
  /** Whether an ad's media is saved on the phone (offline breaks use only those). */
  isSaved: (adId: string) => boolean = () => false;

  constructor(
    private fetchJson: (url: string) => Promise<unknown> = defaultFetchJson,
    private post: (body: Json) => Promise<void> = (body) => outbox.post(body),
    private source = 'mobile_app',
    private cache: AdCache = preferencesCache
  ) {}

  /** Re-read the admin (at most once a minute unless forced). */
  refresh(force = false): Promise<void> {
    if (this.loading) return this.loading;
    if (!force && this.lastRefresh && Date.now() - this.lastRefresh < REFRESH_MIN_MS) return Promise.resolve();
    this.loading = Promise.all([this.fetchJson(`${API_ROOT}/radio/ad-settings`), this.fetchJson(`${API_ROOT}/radio/ads`)])
      .then(([settings, ads]) => {
        this.apply(settings, ads, false);
        void this.cache.set(JSON.stringify({ at: Date.now(), settings, ads })).catch(() => undefined);
      })
      .catch(async () => {
        // No signal: use the last admin settings, with only the ads saved on the phone.
        try {
          const saved = JSON.parse((await this.cache.get()) || 'null');
          if (saved && Date.now() - Number(saved.at) < CACHE_MAX_AGE_MS) return this.apply(saved.settings, saved.ads, true);
        } catch {
          /* fall through */
        }
        this.settings = { ...ADS_OFF };
        this.ads = [];
        this.completedSongs = 0;
      })
      .finally(() => {
        this.lastRefresh = Date.now();
        this.loading = null;
      });
    return this.loading;
  }

  private apply(settings: unknown, ads: unknown, offlineOnly: boolean): void {
    const wasOn = this.settings.enabled;
    this.settings = normalizeSettings(settings);
    this.ads = normalizeAds(ads);
    this.offlineOnly = offlineOnly;
    if (!this.settings.enabled || !wasOn) this.completedSongs = 0;
  }

  eligible(now = new Date()): Ad[] {
    if (!this.settings.enabled) return [];
    return this.ads.filter((a) => dateEligible(a, now) && (this.plays[a.id] ?? 0) < a.maxPlaysPerSession && (!this.offlineOnly || this.isSaved(a.id)));
  }

  /** The ads worth saving with offline songs: the most frequent ones first. */
  forOffline(limit = 5): Ad[] {
    return this.eligible().slice().sort((a, b) => b.weight - a.weight).slice(0, limit);
  }

  /** The break owed when the song now starting finishes on its own, or []. */
  breakAfterCurrentSong(random = Math.random): Ad[] {
    if (!this.settings.enabled || this.completedSongs + 1 < this.settings.interval) return [];
    return buildBreak(this.eligible(), this.settings, this.durations, random);
  }

  /** A song finished on its own (not skipped). */
  songCompleted(hadBreak: boolean): void {
    this.completedSongs = hadBreak || this.completedSongs + 1 >= this.settings.interval ? 0 : this.completedSongs + 1;
  }

  rememberDuration(ad: Ad, seconds: number): void {
    if (Number.isFinite(seconds) && seconds > 0) this.durations[ad.id] = seconds;
  }

  track(ad: Ad, event: AdEvent): void {
    if (event === 'ad_start') this.plays[ad.id] = (this.plays[ad.id] ?? 0) + 1;
    void this.post({ ad_id: ad.id, ad_title: ad.title, event_type: event, session_id: this.session, page: 'app', source: this.source }).catch(() => undefined);
  }
}

async function defaultFetchJson(url: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const response = await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store', signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}
