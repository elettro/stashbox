export const PROD_API_ROOT = 'https://je3zud66nb.execute-api.us-east-1.amazonaws.com/prod-v2';

export const API_ROOT: string = (import.meta.env.VITE_API_ROOT || PROD_API_ROOT).replace(/\/+$/, '');

/** Public song pages that share links point to (built by .github/scripts/build-song-share-pages.mjs). */
export const SITE_ROOT = 'https://stashbox.com';

/** Seconds of listening before a play counts, matching the web player (radio/v2-play-tracker.js). */
export const QUALIFY_SECONDS = 10;
