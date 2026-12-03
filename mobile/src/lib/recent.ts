import { Preferences } from '@capacitor/preferences';

/** Songs taken off "Recently played" on this phone: song key -> when (ISO). Playing it again brings it back. */
export type HiddenRecent = Record<string, string>;

const KEY = 'recent-hidden';

/**
 * The song keys to show under "Recently played", newest first, each once. A song swiped away stays hidden until it is
 * played again after that moment. Listening history itself (and the profile stats built on it) is never deleted.
 */
export function visibleRecent(history: { song_key: string; listened_at: string }[], hidden: HiddenRecent): string[] {
  const out: string[] = [];
  for (const h of history) {
    if (!h.song_key || out.includes(h.song_key)) continue;
    const at = hidden[h.song_key];
    if (at && !(Date.parse(h.listened_at) > Date.parse(at))) continue;
    out.push(h.song_key);
  }
  return out;
}

export async function loadHiddenRecent(): Promise<HiddenRecent> {
  try {
    const { value } = await Preferences.get({ key: KEY });
    const v = value ? JSON.parse(value) : {};
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

export async function hideRecent(hidden: HiddenRecent, songKey: string, now = new Date()): Promise<HiddenRecent> {
  const next = { ...hidden, [songKey]: now.toISOString() };
  // Keep the list small: the newest 300 entries.
  const trimmed = Object.fromEntries(Object.entries(next).sort((a, b) => b[1].localeCompare(a[1])).slice(0, 300));
  await Preferences.set({ key: KEY, value: JSON.stringify(trimmed) }).catch(() => undefined);
  return trimmed;
}
