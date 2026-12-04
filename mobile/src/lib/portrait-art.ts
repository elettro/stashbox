import { SITE_ROOT } from './config';

/**
 * Each song's 9:16 artwork (the square cover stays the Radio's main art). The AR camera shows it behind the vertical
 * clips on its on-screen card, so the card is never a square picture in a tall frame. The list is a small file on
 * stashbox.com (app-data/art-9x16/index.json, rebuilt weekly by the "Build 3D Room covers" workflow); the images are
 * kept on the phone by the art cache like the square covers.
 */
export const PORTRAIT_INDEX = `${SITE_ROOT}/app-data/art-9x16/index.json`;
const STORE_KEY = 'art-9x16.index';

export type PortraitIndex = Record<string, string>;

/** Only https addresses keyed by song. Anything else in the file is ignored. */
export function cleanIndex(raw: unknown): PortraitIndex {
  const out: PortraitIndex = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [key, url] of Object.entries(raw as Record<string, unknown>)) {
    if (key && typeof url === 'string' && /^https:\/\//.test(url)) out[key] = url;
  }
  return out;
}

/** The list this phone saved last time (empty the first time). */
export function savedPortraitIndex(): PortraitIndex {
  try {
    return cleanIndex(JSON.parse(localStorage.getItem(STORE_KEY) || '{}'));
  } catch {
    return {};
  }
}

/** The last list this phone saw at once, then the fresh one from stashbox.com. */
export async function loadPortraitIndex(onUpdate: (index: PortraitIndex) => void): Promise<void> {
  const cached = savedPortraitIndex();
  if (Object.keys(cached).length) onUpdate(cached);
  try {
    const res = await fetch(PORTRAIT_INDEX, { cache: 'no-cache' });
    if (!res.ok) return;
    const fresh = cleanIndex(await res.json());
    if (!Object.keys(fresh).length) return;
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(fresh));
    } catch {
      /* not kept: fetched again next time */
    }
    onUpdate(fresh);
  } catch {
    /* offline: the saved list (if any) stays */
  }
}
