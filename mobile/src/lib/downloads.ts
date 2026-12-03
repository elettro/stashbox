import type { Song } from './catalog';
import { AVERAGE_SONG_BYTES, adId, formatBytes, offline, songId } from './offline';
import { player } from './player';

/** Save songs for offline listening, plus the top few ads so breaks still play offline. */
export function saveSongs(songs: Song[]): void {
  offline.enqueue(songs.map((s) => ({ id: songId(s.key), title: s.title, url: s.streamUrl })));
  offline.enqueue(player.ads.forOffline().map((ad) => ({ id: adId(ad.id), title: ad.title, url: ad.mediaUrl })));
}

export function unsaved(songs: Song[]): Song[] {
  return songs.filter((s) => !offline.isSaved(songId(s.key)) && !offline.isPending(songId(s.key)));
}

export function estimate(songs: Song[]): string {
  return formatBytes(songs.length * AVERAGE_SONG_BYTES);
}

/** Ask first for big batches (size + Wi-Fi), then save. Returns false if cancelled. */
export function confirmAndSave(songs: Song[], label: string): boolean {
  const todo = unsaved(songs);
  if (!todo.length) return true;
  if (todo.length > 3) {
    const wifi = offline.snapshot.allowCellular ? '' : ' Downloads use Wi-Fi only (you can change this in Downloads).';
    if (!window.confirm(`Save ${label}? ${todo.length} songs, about ${estimate(todo)}.${wifi}`)) return false;
  }
  saveSongs(todo);
  return true;
}

export async function removeSongs(songs: Song[]): Promise<void> {
  await offline.remove(songs.map((s) => songId(s.key)));
}

/** Saved songs from the catalog, in the order they were saved. */
export function savedSongs(catalog: Song[]): Song[] {
  const saved = offline.snapshot.saved;
  return catalog
    .filter((s) => saved[songId(s.key)])
    .sort((a, b) => saved[songId(b.key)].savedAt.localeCompare(saved[songId(a.key)].savedAt));
}
