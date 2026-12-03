import { Preferences } from '@capacitor/preferences';
import { SITE_ROOT } from './config';
import bundled from '../../../app-data/shows.json';

/**
 * Shows tab data. Lives in app-data/shows.json on stashbox.com so shows can
 * change without an app update. The app ships a copy for first launch and
 * offline, and caches the latest one it fetched.
 */
export interface ShowDate {
  date: string; // ISO date or date-time
  venue: string;
  city: string;
  ticketUrl: string;
  time: number;
}

export interface Show {
  id: string;
  title: string;
  subtitle: string;
  flyer: string;
  description: string;
  moreUrl: string;
  bookUrl: string;
  dates: ShowDate[];
  bookingEmail: string;
  bookingPhone: string;
}

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const SHOWS_URL = `${SITE_ROOT}/app-data/shows.json`;
const CACHE_KEY = 'shows.v1';
const clean = (v: unknown) => String(v ?? '').trim();

function absolute(url: string): string {
  if (!url) return '';
  if (/^https?:\/\//.test(url) || url.startsWith('mailto:')) return url;
  return `${SITE_ROOT}${url.startsWith('/') ? '' : '/'}${url}`;
}

/** Normalize, drop past dates (kept through the end of the show day), sort. */
export function normalizeShows(body: unknown, now = Date.now()): Show[] {
  const rows: Json[] = Array.isArray((body as Json)?.shows) ? (body as Json).shows : [];
  const dayMs = 24 * 60 * 60 * 1000;
  const email = clean((body as Json)?.booking_email);
  const phone = clean((body as Json)?.booking_phone);
  return rows
    .map((row) => ({
      bookingEmail: clean(row.booking_email) || email,
      bookingPhone: clean(row.booking_phone) || phone,
      id: clean(row.id) || clean(row.title),
      title: clean(row.title),
      subtitle: clean(row.subtitle),
      flyer: absolute(clean(row.flyer)),
      description: clean(row.description),
      moreUrl: absolute(clean(row.more_url)),
      bookUrl: absolute(clean(row.book_url)) || `${SITE_ROOT}/booking/`,
      dates: (Array.isArray(row.dates) ? row.dates : [])
        .map((d: Json) => ({
          date: clean(d.date),
          venue: clean(d.venue),
          city: clean(d.city),
          ticketUrl: absolute(clean(d.ticket_url)),
          time: Date.parse(clean(d.date))
        }))
        .filter((d: ShowDate) => Number.isFinite(d.time) && d.time + dayMs > now)
        .sort((a: ShowDate, b: ShowDate) => a.time - b.time)
    }))
    .filter((s) => s.title);
}

export function bundledShows(): Show[] {
  return normalizeShows(bundled);
}

export async function cachedShows(): Promise<Show[] | null> {
  try {
    const { value } = await Preferences.get({ key: CACHE_KEY });
    return value ? normalizeShows(JSON.parse(value)) : null;
  } catch {
    return null;
  }
}

export async function fetchShows(): Promise<Show[]> {
  const response = await fetch(`${SHOWS_URL}?t=${Math.floor(Date.now() / 60000)}`, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Shows request failed (${response.status})`);
  const body = await response.json();
  void Preferences.set({ key: CACHE_KEY, value: JSON.stringify(body) }).catch(() => undefined);
  return normalizeShows(body);
}

/** "Sat, Jan 10 · 8:00 PM" (time only when the date has one). */
export function formatShowDate(d: ShowDate): string {
  const date = new Date(d.time);
  const hasTime = d.date.includes('T');
  const day = date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(hasTime ? {} : { timeZone: 'UTC' }) });
  return hasTime ? `${day} · ${date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : day;
}
