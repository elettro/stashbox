import { Capacitor } from '@capacitor/core';
import { FirebaseAnalytics } from '@capacitor-firebase/analytics';

/**
 * Google Analytics (GA4, through Firebase) for the iPhone/Android app. Reports into the
 * Stashbox.com/radio property next to the website; filter by Platform = iOS to see the app.
 * No advertising ID is collected (see capacitor.config.ts), so no tracking prompt is needed.
 * Does nothing in the browser preview, and never lets an analytics error reach the app.
 */
const enabled = Capacitor.isNativePlatform();

type Params = Record<string, string | number>;

function safe(run: () => Promise<unknown>): void {
  if (!enabled) return;
  try {
    void run().catch(() => undefined);
  } catch {
    /* plugin missing (old build): ignore */
  }
}

let lastScreen = '';

export const analytics = {
  /** A screen the listener is looking at, e.g. "Radio", "Room", "Shop", "Now Playing". */
  screen(name: string): void {
    if (name === lastScreen) return;
    lastScreen = name;
    safe(() => FirebaseAnalytics.setCurrentScreen({ screenName: name, screenClassOverride: name }));
  },

  event(name: string, params: Params = {}): void {
    safe(() => FirebaseAnalytics.logEvent({ name, params }));
  }
};

export function songParams(song: { key: string; title?: string; artist?: string }): Params {
  // GA4 caps parameter values at 100 characters.
  const cut = (v: string | undefined) => (v || '').slice(0, 100);
  return { song_key: cut(song.key), song_title: cut(song.title), artist: cut(song.artist) };
}

// The Radio tab's current view (Radio, Room or All Songs), so returning to the tab reports the right screen.
let radio = 'Radio';
export function setRadioScreen(name: string): void {
  radio = name;
}
export function radioScreen(): string {
  return radio;
}
