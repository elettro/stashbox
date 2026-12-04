export const PROD_API_ROOT = 'https://je3zud66nb.execute-api.us-east-1.amazonaws.com/prod-v2';

export const API_ROOT: string = (import.meta.env.VITE_API_ROOT || PROD_API_ROOT).replace(/\/+$/, '');

/** Public song pages that share links point to (built by .github/scripts/build-song-share-pages.mjs). */
export const SITE_ROOT = 'https://stashbox.com';

/** Seconds of listening before a play counts, matching the web player (radio/v2-play-tracker.js). */
export const QUALIFY_SECONDS = 10;

/**
 * Multi-Cam (film a show) ships in an update after the first App Store release
 * (Dean, 2026-12-03). Off unless the build sets VITE_MULTICAM=1, so test builds
 * can carry it while the release build doesn't.
 */
export const MULTICAM_ENABLED = import.meta.env.VITE_MULTICAM === '1';

/**
 * The 3D Room (Radio > Room), a walk-around view of the catalog modeled on elettro.com/mall/radio/room.
 * In review (Dean, 2026-12-04): on in the browser preview, off in app builds unless VITE_ROOM=1.
 */
export const ROOM_ENABLED = import.meta.env.VITE_ROOM === '1';

/**
 * Native AR scanner (ARKit) in the AR tab, iPhone only. Off unless the build sets VITE_ARKIT=1 (the iOS TestFlight
 * workflow's "Native AR" switch), so the web scanner stays the AR tab until Dean approves the native one.
 */
export const ARKIT_ENABLED = import.meta.env.VITE_ARKIT === '1';
