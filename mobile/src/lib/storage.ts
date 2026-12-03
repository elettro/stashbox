import { Preferences } from '@capacitor/preferences';
import type { Song } from './catalog';

const CATALOG_KEY = 'catalog.v1';

/** Last good catalog, so the app opens instantly and works on a bad connection. */
export async function loadCachedCatalog(): Promise<Song[] | null> {
  try {
    const { value } = await Preferences.get({ key: CATALOG_KEY });
    const parsed = value ? JSON.parse(value) : null;
    return Array.isArray(parsed) && parsed.length ? parsed : null;
  } catch {
    return null;
  }
}

export async function saveCachedCatalog(songs: Song[]): Promise<void> {
  try {
    await Preferences.set({ key: CATALOG_KEY, value: JSON.stringify(songs) });
  } catch {
    // Cache is a convenience; ignore failures.
  }
}
