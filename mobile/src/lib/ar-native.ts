/**
 * Native AR (iPhone, ARKit) for the AR tab. Reads the SAME cover lists as the web scanner on ar.stashbox.com
 * (elettro-brand-os apps/ar-viewer), so a cover published once works in both:
 *
 *   /domains.json                         which brands every AR address scans ("_scan": ["elettro/ar", ...])
 *   /<brand>/manifest.json                a brand's QR codes; "scanner" ones point at a cover set
 *   <set manifest>                        { triggers: [{ id, name, target: { name, json: { imagePath } }, placement, actions }] }
 *
 * The pure helpers below mirror apps/ar-viewer/src/logic.js (resolveEntry, mergeSets, sortActions, scanHint, ...).
 * Keep the two in step when the manifest format changes.
 */
import { Capacitor, CapacitorHttp, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { analytics } from './analytics';
import { ARKIT_ENABLED } from './config';

export const AR_ORIGIN = 'https://ar.stashbox.com';
/** The Stashbox Radio cover set (every Radio song) is looked for first. */
export const OWN_SCAN = 'stashbox/radio';
/** The shared AR address: /<brand>/<qr> opens any brand's scanner in the browser. */
export const SHARED_AR_ORIGIN = 'https://ar.elettro.com';

export interface ArAction {
  type: string;
  id?: string;
  name?: string;
  label?: string;
  url?: string;
  fit?: string;
  loop?: boolean;
  scale?: number;
  images?: string[];
  seconds?: number;
  title?: string;
  subtitle?: string;
  artist?: string;
  artwork?: string;
  audio?: string;
  clips?: string[];
  listen?: string;
  buy?: string;
  items?: { kind: string; label: string; url: string; price?: string; cta?: string; image?: string }[];
  /** model: "vinyl" | "solarpanel" */
  builtin?: string;
  /** scratch card */
  prize?: string;
  code?: string;
  hint?: string;
  coverText?: string;
  doneText?: string;
  note?: string;
  accent?: string;
  /** scratch card: {label, url}; savings calculator: the button text */
  cta?: { label: string; url: string } | string;
  /** savings calculator (SolarMeister): yearly use slider, assumptions, 1-3 systems, label overrides */
  kwh?: { min: number; max: number; step: number; value: number };
  pricePerKwh?: number;
  yieldPerKwp?: number;
  systems?: { label: string; sub?: string; kwp: number; selfUse: number; price: number; url?: string }[];
  labels?: Record<string, string | undefined>;
}

export interface ArTrigger {
  id: string;
  name: string;
  /** Brand that published it (merged scanners prefix ids and target names with it). */
  brand: string;
  /** "<brand>/<qr>" of the scanner it came from, for the web fallback. */
  ref: string;
  target: { name: string; json: { imagePath?: string } & Record<string, unknown> };
  placement?: { x: number; y: number; s: number } | null;
  actions: ArAction[];
}

export interface ArCovers {
  triggers: ArTrigger[];
  statsApi: string;
}

// ---------- pure helpers (mirror logic.js) ----------

export function resolveEntry(manifest: any, slug: string): { kind: string; manifestUrl?: string } {
  if (!manifest || manifest.enabled === false) return { kind: 'inactive' };
  const key = slug || manifest.main;
  const entry = key && manifest.qrs ? manifest.qrs[key] : null;
  if (!entry) return { kind: 'unknown' };
  if (entry.mode === 'scanner') return { kind: 'scanner', manifestUrl: entry.manifest };
  return { kind: entry.mode || 'unknown' };
}

/** Which scanners the app watches, own Radio set first, then every brand the AR addresses scan. */
export function scanRefs(domains: any): string[] {
  const host = domains && domains['ar.stashbox.com'];
  const list: unknown = host && Array.isArray(host.scan) ? host.scan : domains && Array.isArray(domains._scan) ? domains._scan : [];
  const out = [OWN_SCAN];
  for (const r of Array.isArray(list) ? list : []) {
    const ref = String(r || '').toLowerCase();
    if (!ref || out.includes(ref)) continue;
    // "stashbox/covers" and "stashbox/radio" overlap; mergeSets drops the repeats by target name.
    out.push(ref);
  }
  return out;
}

/** One list out of several brands' sets, in priority order. Same cover twice (same target name): the earlier one wins. */
export function mergeSets(parts: { ref: string; set: any }[]): ArTrigger[] {
  const seen = new Set<string>();
  const out: ArTrigger[] = [];
  for (const { ref, set } of parts) {
    const brand = ref.split('/')[0];
    for (const t of (set && set.triggers) || []) {
      if (!t || !t.target || !t.target.name || seen.has(t.target.name)) continue;
      seen.add(t.target.name);
      out.push({
        ...t,
        id: brand + '--' + t.id,
        brand,
        ref,
        actions: Array.isArray(t.actions) ? t.actions : [],
        target: { ...t.target, name: brand + '--' + t.target.name }
      });
    }
  }
  return out;
}

/** A song title as a comparable key: no "(live)" / "(French)" notes, no case, no punctuation. */
export function titleKey(title: string | undefined): string {
  return String(title || '').toLowerCase().replace(/\([^)]*\)/g, '').replace(/[^a-z0-9]+/g, '');
}

/**
 * The Elettro demo covers (elettro.com/ar) are Stashbox songs whose artwork is also a Radio cover. Two markers of one
 * picture fight in ARKit and the demo one (a card or gallery) can win. In the app a cover of a Radio song always plays
 * that song with its own video clips, so a non-Radio cover named like a Radio song is left out.
 */
export function dropRadioDuplicates(triggers: ArTrigger[]): ArTrigger[] {
  const songs = new Set(
    triggers.filter((t) => t.ref === OWN_SCAN).map((t) => titleKey(sortActions(t.actions).song?.title)).filter(Boolean)
  );
  return triggers.filter((t) => t.ref === OWN_SCAN || !songs.has(titleKey(t.name)));
}

/** Manifests carry addresses on whichever AR host compiled them; every AR host serves the same files. */
export function localize<T>(value: T, hosts: Set<string>, origin = AR_ORIGIN): T {
  if (typeof value === 'string') {
    if (!/^https?:\/\//i.test(value)) return value;
    try {
      const u = new URL(value);
      return (hosts.has(u.hostname.toLowerCase()) ? origin + u.pathname + u.search + u.hash : value) as T;
    } catch {
      return value;
    }
  }
  if (Array.isArray(value)) return value.map((v) => localize(v, hosts, origin)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, localize(v, hosts, origin)])) as T;
  }
  return value;
}

export interface SortedActions {
  video: ArAction | null;
  gallery: ArAction | null;
  model: ArAction | null;
  card: ArAction | null;
  song: ArAction | null;
  scratch: ArAction | null;
  calculator: ArAction | null;
  /** Forms: the app opens these covers in the web scanner. */
  webOnly: ArAction | null;
  links: { label: string; url: string }[];
}

export function sortActions(actions: ArAction[] | undefined): SortedActions {
  const list = actions || [];
  const first = (type: string) => list.find((a) => a.type === type) || null;
  return {
    video: first('video'),
    gallery: first('gallery'),
    model: first('model'),
    card: first('card'),
    song: first('song'),
    scratch: first('scratch'),
    calculator: first('calculator'),
    webOnly: first('form'),
    links: list.filter((a) => a.type === 'link' && a.url).map((a) => ({ label: a.label || 'Open', url: withUtm(a.url!) }))
  };
}

export function withUtm(url: string): string {
  if (!/^https?:/i.test(String(url))) return url;
  try {
    const u = new URL(url);
    if (!u.searchParams.has('utm_source')) u.searchParams.set('utm_source', 'ar');
    return u.toString();
  } catch {
    return url;
  }
}

/** The Radio song key in a song action's Listen link (https://stashbox.com/radio/?song=<key>). */
export function songKeyOf(song: ArAction | null | undefined): string {
  if (!song || !song.listen) return '';
  try {
    return new URL(song.listen).searchParams.get('song') || '';
  } catch {
    return '';
  }
}

/** What goes on the cover itself (drawn natively), or null when nothing does. */
export interface CoverSpec {
  kind: 'video' | 'images' | 'model';
  /** model: the built-in 3D shape */
  builtin?: string;
  urls: string[];
  poster?: string;
  seconds?: number;
  fit?: string;
  scale?: number;
  loop?: boolean;
}

/** Shuffles a song's clips, so call it once per cover found, not on every render. */
export function coverSpec(t: ArTrigger): CoverSpec | null {
  const s = sortActions(t.actions);
  if (s.model && !s.video && !s.gallery) return { kind: 'model', urls: [], builtin: s.model.builtin || 'vinyl', scale: s.model.scale || 1 };
  if (s.video && s.video.url) return { kind: 'video', urls: [s.video.url], fit: s.video.fit || 'crop', scale: s.video.scale || 1, loop: s.video.loop !== false };
  if (s.gallery && s.gallery.images?.length) return { kind: 'images', urls: s.gallery.images, seconds: s.gallery.seconds || 3, fit: 'fill', scale: s.gallery.scale || 1 };
  if (s.song) {
    const clips = shuffled(Array.isArray(s.song.clips) ? s.song.clips : []);
    if (clips.length) return { kind: 'video', urls: clips, poster: s.song.artwork, fit: 'crop' };
    if (s.song.artwork) return { kind: 'images', urls: [s.song.artwork], fit: 'fill' };
  }
  return null;
}

function shuffled<T>(list: T[]): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** The web scanner for covers the app doesn't do natively yet (forms). */
export function webScannerUrl(t: ArTrigger): string {
  return `${SHARED_AR_ORIGIN}/${t.ref}`;
}

/** What the scan counter is told: the brand and the id the brand published. */
export function eventRef(t: ArTrigger): { brand: string; trigger: string } {
  const prefix = t.brand + '--';
  return { brand: t.brand, trigger: t.id.startsWith(prefix) ? t.id.slice(prefix.length) : t.id };
}

// ---------- "May take a few seconds to scan": at most 5 times per phone, never again after its X ----------

export const SCAN_HINT_MAX = 5;
const HINT_KEY = 'stashbox-ar-scan-hint';

export function scanHint(saved: unknown): { show: boolean; save: { shown: number; closed: boolean } } {
  let s: any = {};
  try {
    s = typeof saved === 'string' ? JSON.parse(saved || '{}') || {} : saved || {};
  } catch {
    s = {};
  }
  const shown = Math.max(0, Math.floor(Number(s.shown) || 0));
  const closed = s.closed === true;
  if (closed || shown >= SCAN_HINT_MAX) return { show: false, save: { shown, closed } };
  return { show: true, save: { shown: shown + 1, closed } };
}

export const scanHintStore = {
  /** Call once per camera opening: whether to show the tip now. */
  take(): boolean {
    const { show, save } = scanHint(safeGet(HINT_KEY));
    safeSet(HINT_KEY, JSON.stringify(save));
    return show;
  },
  close(): void {
    const { save } = scanHint(safeGet(HINT_KEY));
    safeSet(HINT_KEY, JSON.stringify({ ...save, closed: true }));
  }
};

// ---------- the scanned playlist (kept on this phone) ----------

export interface ScannedSong {
  key: string;
  title: string;
  artist: string;
  artwork: string;
  at: number;
}
const PLAYLIST_KEY = 'stashbox-ar-playlist';

export function rememberSong(list: ScannedSong[], entry: ScannedSong, max = 100): ScannedSong[] {
  const prev = Array.isArray(list) ? list.filter((e) => e && typeof e.key === 'string') : [];
  if (!entry || !entry.key) return prev.slice(0, max);
  return [entry, ...prev.filter((e) => e.key !== entry.key)].slice(0, max);
}

export const scannedPlaylist = {
  list(): ScannedSong[] {
    try {
      const v = JSON.parse(safeGet(PLAYLIST_KEY) || '[]');
      return Array.isArray(v) ? v.filter((e) => e && typeof e.key === 'string') : [];
    } catch {
      return [];
    }
  },
  add(entry: ScannedSong): ScannedSong[] {
    const next = rememberSong(this.list(), entry);
    safeSet(PLAYLIST_KEY, JSON.stringify(next));
    return next;
  },
  remove(key: string): ScannedSong[] {
    const next = this.list().filter((e) => e.key !== key);
    safeSet(PLAYLIST_KEY, JSON.stringify(next));
    return next;
  }
};

function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function safeSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* full or blocked: the list just isn't kept */
  }
}

// ---------- loading the covers ----------

const COVERS_CACHE = 'stashbox-ar-covers';

async function getJson(url: string): Promise<any> {
  if (Capacitor.isNativePlatform()) {
    // Native request: no CORS on the AR host needed.
    const res = await CapacitorHttp.get({ url, headers: { 'Cache-Control': 'no-cache' }, responseType: 'json' });
    if (res.status < 200 || res.status >= 300) throw new Error(`${res.status} ${url}`);
    return typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
  }
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

/** Every cover the app watches, fresh from the AR host; the last good list when the phone is offline. */
export async function loadCovers(): Promise<ArCovers> {
  try {
    const domains = (await getJson(`${AR_ORIGIN}/domains.json`).catch(() => ({}))) || {};
    const hosts = new Set(Object.keys(domains).filter((k) => !k.startsWith('_')).map((k) => k.toLowerCase()));
    hosts.add('ar.stashbox.com');
    hosts.add('ar.elettro.com');
    const refs = scanRefs(domains);
    const got = await Promise.allSettled(
      refs.map(async (ref) => {
        const [brand, qr = ''] = ref.split('/');
        const entry = resolveEntry(localize(await getJson(`${AR_ORIGIN}/${brand}/manifest.json`), hosts), qr);
        if (entry.kind !== 'scanner' || !entry.manifestUrl) throw new Error(ref + ' is not a scanner');
        return { ref, set: localize(await getJson(entry.manifestUrl), hosts) };
      })
    );
    const parts = got.flatMap((g) => (g.status === 'fulfilled' ? [g.value] : []));
    const covers: ArCovers = {
      triggers: dropRadioDuplicates(mergeSets(parts)).filter((t) => t.target.json && typeof t.target.json.imagePath === 'string'),
      statsApi: typeof domains._api === 'string' ? domains._api.replace(/\/$/, '') : ''
    };
    if (!covers.triggers.length) throw new Error('no covers');
    safeSet(COVERS_CACHE, JSON.stringify(covers));
    return covers;
  } catch (err) {
    const cached = safeGet(COVERS_CACHE);
    if (cached) return JSON.parse(cached) as ArCovers;
    throw err;
  }
}

// ---------- scan counter (counts only, nothing about the person) ----------

const lastSent = new Map<string, number>();
export function trackScan(covers: ArCovers, t: ArTrigger, kind: 'scan' | 'tap'): void {
  const ref = eventRef(t);
  const key = `${ref.brand}/${ref.trigger}/${kind}`;
  const now = Date.now();
  if (now - (lastSent.get(key) || 0) < (kind === 'scan' ? 20000 : 3000)) return; // holding on a cover is one scan
  lastSent.set(key, now);
  analytics.event(kind === 'scan' ? 'ar_scan' : 'ar_tap', { brand: String(ref.brand).slice(0, 100), trigger: String(ref.trigger).slice(0, 100) });
  if (!covers.statsApi) return;
  void fetch(covers.statsApi + '/event', { method: 'POST', body: JSON.stringify({ ...ref, kind }), mode: 'no-cors', keepalive: true }).catch(() => {});
}

/**
 * Covers ARKit watches all the time. Past 100 covers the rest take turns, so the other brands' few covers (the demo
 * covers on elettro.com/ar: Elettro, SolarMeister, Neckermann Strom) stay in every turn and the long Radio list rotates.
 */
export function alwaysWatched(triggers: ArTrigger[]): string[] {
  return triggers.filter((t) => t.ref !== OWN_SCAN).map((t) => t.target.name);
}

// ---------- the native plugin (ios/App/App/StashboxARPlugin.swift) ----------

export interface StashboxARPlugin {
  isSupported(): Promise<{ supported: boolean }>;
  start(options: { targets: { name: string; image: string; rotated?: boolean }[]; groupSize?: number; maxTracked?: number; always?: string[] }): Promise<{ count: number; skipped: number; groups: number }>;
  stop(): Promise<void>;
  showOnCover(options: {
    name: string;
    kind: 'video' | 'images' | 'model';
    builtin?: string;
    urls: string[];
    poster?: string;
    seconds?: number;
    fit?: string;
    placement?: { x: number; y: number; s: number } | null;
    scale?: number;
    muted?: boolean;
    loop?: boolean;
  }): Promise<void>;
  clearCover(options: { name?: string }): Promise<void>;
  setMuted(options: { name: string; muted: boolean }): Promise<void>;
  addListener(event: 'progress', fn: (e: { loaded: number; total: number }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'found' | 'lost' | 'focus', fn: (e: { name: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'error', fn: (e: { message: string }) => void): Promise<PluginListenerHandle>;
}

export const StashboxAR = registerPlugin<StashboxARPlugin>('StashboxAR');

/** The native scanner runs only in iPhone builds that turned it on; everywhere else the AR tab opens the web scanner. */
export const NATIVE_AR = ARKIT_ENABLED && Capacitor.getPlatform() === 'ios';

/**
 * The savings estimate behind the calculator (same as the web scanner's logic.js savings): a system of `kwp` kWp makes
 * kwp * yieldPerKwp kWh a year; `selfUse` of that is used in the house, capped by what the house uses at all.
 */
export function savings({ use, kwp, selfUse, yieldPerKwp, pricePerKwh, price }: { use: number; kwp: number; selfUse: number; yieldPerKwp: number; pricePerKwh: number; price: number }): { perYear: number; years: number | null } {
  const made = kwp * yieldPerKwp * selfUse;
  const perYear = Math.min(made, use) * pricePerKwh;
  return { perYear, years: perYear > 0 ? price / perYear : null };
}

/**
 * 8th Wall stores a landscape cover's tracking image turned a quarter (target.json.properties.isRotated). ARKit learns
 * that stored picture, so the plugin turns this cover's content back to sit upright on the printed cover.
 */
export function isRotated(t: ArTrigger): boolean {
  const p = t.target.json.properties;
  return !!(p && typeof p === 'object' && (p as { isRotated?: unknown }).isRotated === true);
}
