import type { Song } from '../lib/catalog';
import { useOffline } from '../hooks';
import { songId } from '../lib/offline';
import { confirmAndSave, removeSongs, saveSongs, unsaved } from '../lib/downloads';
import { DownloadIcon, SavedIcon } from './Icons3';

const WEB_NOTE = 'Saving songs for offline works in the iPhone and Android apps.';

/** Save / Saving 40% / Saved for one song (Now Playing). */
export function SaveSongButton({ song }: { song: Song }) {
  const state = useOffline();
  const id = songId(song.key);
  const saved = Boolean(state.saved[id]);
  const active = state.active?.id === id ? state.active : null;
  const queued = !active && state.pending.some((p) => p.id === id);
  const percent = active && active.total > 0 ? Math.floor((active.bytes / active.total) * 100) : 0;
  const onClick = async () => {
    if (!state.supported) return window.alert(WEB_NOTE);
    if (saved) {
      if (window.confirm(`Remove "${song.title}" from this phone?`)) await removeSongs([song]);
    } else if (!active && !queued) saveSongs([song]);
  };
  return (
    <button className={`pill${saved ? ' pill--on' : ''}`} onClick={onClick} aria-label={saved ? 'Saved on this phone. Tap to remove.' : 'Save for offline'}>
      {saved ? <SavedIcon /> : <DownloadIcon />}
      {saved ? 'Saved' : active ? `Saving ${percent}%` : queued ? 'Waiting…' : 'Save'}
    </button>
  );
}

/** Save a whole list (playlist, liked songs, all songs). */
export function SaveListButton({ songs, label }: { songs: Song[]; label: string }) {
  const state = useOffline();
  if (!songs.length) return null;
  const savedCount = songs.filter((s) => state.saved[songId(s.key)]).length;
  const todo = unsaved(songs).length;
  const busy = !todo && savedCount < songs.length;
  const onClick = () => {
    if (!state.supported) return window.alert(WEB_NOTE);
    if (todo) confirmAndSave(songs, label);
  };
  return (
    <button className={`pill${savedCount === songs.length ? ' pill--on' : ''}`} onClick={onClick} disabled={!todo && state.supported}>
      {savedCount === songs.length ? <SavedIcon /> : <DownloadIcon />}
      {savedCount === songs.length ? 'Saved' : busy ? `Saving ${savedCount}/${songs.length}` : savedCount ? `Save ${todo} more` : 'Save'}
    </button>
  );
}
