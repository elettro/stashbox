export const PROD_API_ROOT = 'https://je3zud66nb.execute-api.us-east-1.amazonaws.com/prod-v2';

export const API_ROOT: string = (import.meta.env.VITE_API_ROOT || PROD_API_ROOT).replace(/\/+$/, '');

/** Public song pages that share links point to (built by .github/scripts/build-song-share-pages.mjs). */
export const SITE_ROOT = 'https://stashbox.com';

/** Seconds of listening before a play counts, matching the web player (radio/v2-play-tracker.js). */
export const QUALIFY_SECONDS = 10;

/**
 * Multi-Cam (film a show) is in builds that set VITE_MULTICAM=1 (the TestFlight
 * workflow's Multi-Cam switch, on by default; v1.0 shipped without it). Even then
 * the Shows tab shows "Film the show" only while Dean has a show ticked "Public in
 * the Stashbox app" at os.elettro.com/multicam (useMultiCamOn, 2026-12-10), so he
 * turns it on and off there with no app update.
 */
export const MULTICAM_ENABLED = import.meta.env.VITE_MULTICAM === '1';

/**
 * Native AR scanner (ARKit) in the AR tab, iPhone only. Off unless the build sets VITE_ARKIT=1 (the iOS TestFlight
 * workflow's "Native AR" switch), so the web scanner stays the AR tab until Dean approves the native one.
 */
export const ARKIT_ENABLED = import.meta.env.VITE_ARKIT === '1';

/**
 * AR lenses (AR_LENSES in lib/ar.ts: the Off The Wall Jump Meter) as cards in the AR tab. In builds that set
 * VITE_AR_LENSES=1 (the TestFlight workflow's "AR lenses" switch, on by default there; off by default for Android).
 */
export const AR_LENSES_ENABLED = import.meta.env.VITE_AR_LENSES === '1';
