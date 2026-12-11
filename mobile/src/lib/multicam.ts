import { Preferences } from '@capacitor/preferences';
import { getAccessToken } from './auth';

/**
 * Multi-Cam (Dean, 2026-12-03): any signed-in listener can turn their phone into
 * a camera for a Stashbox show. The shows, the host's "Start song" cue and the
 * uploads live in Elettro OS MultiCam (elettro/elettro-brand-os,
 * docs/multicam/ELETTRO-MULTICAM-SPEC.md). Its app route checks our Stashbox
 * sign-in, so the app sends the same access token it sends to the Radio API.
 *
 * Clips go only to the band. Nobody sees anyone else's clips in the app.
 */
export const MULTICAM_API = (import.meta.env.VITE_MULTICAM_API || 'https://os.elettro.com/api/multicam/app').replace(/\/+$/, '');

/** The page the host's QR code opens: https://os.elettro.com/mc/<code>. */
const QR_PATH = /\/mc\/([A-Za-z0-9-]{6,14})\/?(?:[?#].*)?$/;
/**
 * Join codes are 6 digits since 2026-12-11 (Elettro OS MultiCam). Shows opened
 * before then keep a 10-character code from this alphabet until they end.
 */
const LEGACY_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export class MultiCamError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** A show the app can film: public ones come from the list, private ones from a scanned QR code. */
export interface ShowRef {
  sessionId?: string;
  code?: string;
}

export interface McShow {
  id: string;
  title: string | null;
  location: string;
  sessionDate: string;
  live: boolean;
  uploadsUntil: string | null;
  cue: boolean;
}

export interface McSong {
  id: string;
  title: string;
  longTake: boolean;
}

export interface McCue {
  songId: string;
  songTitle: string;
  startAt: string;
}

export interface McSession {
  serverTime: string;
  session: McShow & { brandName: string; late: boolean };
  angles: string[];
  longTakeTitle: string;
  songs: McSong[];
  cue: McCue | null;
}

export interface McLive {
  serverTime: string;
  live: boolean;
  late: boolean;
  cue: McCue | null;
}

export interface McMyClip {
  id: string;
  songTitle: string;
  angle: string;
  status: 'uploading' | 'uploaded';
  sizeBytes: number;
  recordedLive: boolean;
  createdAt: string;
}

export interface McUploadTarget {
  clipId: string;
  filename: string;
  url: string;
  method: 'PUT';
  headers: Record<string, string>;
}

// ---------- pure helpers (tests/multicam.test.ts) ----------

/** The session code from a scanned QR (a /mc/<code> link) or from what someone typed. */
export function codeFromScan(text: string): string | null {
  const raw = String(text || '').trim();
  const fromLink = QR_PATH.exec(raw)?.[1];
  const code = (fromLink ?? raw).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (/^\d{6}$/.test(code)) return code;
  if (code.length === 10 && [...code].every((ch) => LEGACY_CODE_ALPHABET.includes(ch))) return code;
  return null;
}

/**
 * How far the phone's clock is from the server's, in ms (server minus phone).
 * Uses the middle of the request as the moment the server answered.
 */
export function clockOffset(serverTime: string, sentAt: number, receivedAt: number): number {
  const server = Date.parse(serverTime);
  if (!Number.isFinite(server)) return 0;
  return server - (sentAt + receivedAt) / 2;
}

/** Milliseconds until the cue's start on this phone (negative once it has started). */
export function msUntilStart(cue: Pick<McCue, 'startAt'>, offset: number, now = Date.now()): number {
  return Date.parse(cue.startAt) - (now + offset);
}

/** What the camera screen should do for the current cue. */
export type CueAction = 'wait' | 'countdown' | 'record' | 'stop';
export function cueAction(cue: McCue | null, recording: boolean, offset: number, now = Date.now()): CueAction {
  if (!cue) return recording ? 'stop' : 'wait';
  const left = msUntilStart(cue, offset, now);
  if (left > 0) return 'countdown';
  return 'record';
}

/** Zoom after a pinch: the zoom when the pinch began times how far the fingers spread, kept inside the lens range. */
export function pinchZoom(startZoom: number, startDistance: number, distance: number, min: number, max: number): number {
  if (!(startDistance > 0) || !(distance > 0)) return startZoom;
  const z = startZoom * (distance / startDistance);
  return Math.round(Math.min(max, Math.max(min, z)) * 100) / 100;
}

/** "0.5×", "1×", "2.3×" */
export function zoomLabel(z: number): string {
  const r = Math.round(z * 10) / 10;
  return `${Number.isInteger(r) ? r.toFixed(0) : r.toFixed(1)}×`;
}

export function formatBytes(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  return `${Math.max(1, Math.round(n / 1024 / 1024))} MB`;
}

export function showTitle(show: Pick<McShow, 'title' | 'location'>): string {
  return show.title || show.location;
}

/** "Recording" on the camera screen, "Filming open until Dec 17" on a past show. */
export function showStatus(show: Pick<McShow, 'live' | 'uploadsUntil' | 'cue'>): string {
  if (show.cue) return 'Filming now';
  if (show.live) return 'On now';
  if (show.uploadsUntil) {
    const until = new Date(show.uploadsUntil).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    return `Add clips until ${until}`;
  }
  return '';
}

// ---------- the Elettro OS MultiCam app route ----------

async function call<T>(op: string, body: Record<string, unknown> = {}): Promise<T> {
  const send = async (token: string | null) =>
    fetch(MULTICAM_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ op, ...body })
    });
  let response = await send(await getAccessToken());
  if (response.status === 401) response = await send(await getAccessToken(true));
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.ok === false) throw new MultiCamError(String(data?.error || `Request failed (${response.status})`), response.status);
  return data as T;
}

const ref = (show: ShowRef) => (show.code ? { code: show.code } : { sessionId: show.sessionId });

export const multicam = {
  /** Signed out too: is any show public in the app right now? */
  config: () => call<{ filming: boolean }>('app-config'),
  shows: () => call<{ serverTime: string; shows: McShow[] }>('app-shows'),
  session: (show: ShowRef) => call<McSession>('app-session', ref(show)),
  /** The camera screen polls this about once a second; it also gives the clock offset. */
  async live(show: ShowRef): Promise<McLive & { offset: number }> {
    const sentAt = Date.now();
    const live = await call<McLive>('app-live', ref(show));
    return { ...live, offset: clockOffset(live.serverTime, sentAt, Date.now()) };
  },
  myClips: (show: ShowRef) => call<{ clips: McMyClip[] }>('app-my-clips', ref(show)),
  startUpload: (show: ShowRef, clip: { songId: string; contributor: string; angle: string; filename: string; size: number; contentType: string; recordedLive: boolean }) =>
    call<McUploadTarget>('app-start-upload', { ...ref(show), ...clip }),
  retryUpload: (show: ShowRef, clipId: string) => call<McUploadTarget>('app-retry-upload', { ...ref(show), clipId }),
  completeUpload: (show: ShowRef, clipId: string) => call<{ clipId: string; status: string }>('app-complete-upload', { ...ref(show), clipId }),
  abortUpload: (show: ShowRef, clipId: string) => call<{ clipId: string; status: string }>('app-abort-upload', { ...ref(show), clipId })
};

// ---------- what the phone remembers ----------

const PROFILE_KEY = 'multicam.profile.v1';

export interface McProfile {
  /** The name the band sees on your clips. */
  name: string;
  angle: string;
  /** Agreed to the footage terms (shown once, before the first upload). */
  consentedAt: string | null;
}

export async function loadProfile(): Promise<McProfile> {
  try {
    const { value } = await Preferences.get({ key: PROFILE_KEY });
    const p = value ? JSON.parse(value) : {};
    return { name: String(p.name || ''), angle: String(p.angle || 'Crowd'), consentedAt: p.consentedAt || null };
  } catch {
    return { name: '', angle: 'Crowd', consentedAt: null };
  }
}

export async function saveProfile(profile: McProfile): Promise<void> {
  try {
    await Preferences.set({ key: PROFILE_KEY, value: JSON.stringify(profile) });
  } catch {
    // Remembering is a convenience.
  }
}

/** Shown before the first upload. Keep in step with the App Store review notes. */
export const CONSENT_TEXT =
  'Clips you send go only to Stashbox. They may use them, with or without your name, in videos and posts. Only film people who are OK with it, and nothing you don’t have the right to share.';

// ---------- is "Film the show" on? (2026-12-10) ----------

const ON_KEY = 'multicam.on.v1';
const ON_REFRESH_MS = 60_000;
let filmingOn = false;
let lastCheck = 0;
const onListeners = new Set<() => void>();

function setFilmingOn(value: boolean) {
  if (value === filmingOn) return;
  filmingOn = value;
  void Preferences.set({ key: ON_KEY, value: value ? '1' : '0' }).catch(() => undefined);
  onListeners.forEach((l) => l());
}

/**
 * Asks Elettro OS whether any show is ticked "Public in the Stashbox app". The last answer is kept, so the Shows tab
 * opens right away; a failed check keeps the last answer instead of flashing the section on or off.
 */
export async function refreshMultiCamOn(force = false): Promise<boolean> {
  if (!force && Date.now() - lastCheck < ON_REFRESH_MS / 2) return filmingOn;
  lastCheck = Date.now();
  try {
    setFilmingOn(!!(await multicam.config()).filming);
  } catch {
    // keep the last answer
  }
  return filmingOn;
}

export const multicamOn = {
  async start() {
    try {
      const { value } = await Preferences.get({ key: ON_KEY });
      if (value === '1') setFilmingOn(true);
    } catch {
      // first run
    }
    await refreshMultiCamOn(true);
  },
  subscribe(listener: () => void) {
    onListeners.add(listener);
    return () => onListeners.delete(listener);
  },
  snapshot: () => filmingOn
};
