import type { Song } from '../lib/catalog';
import { Artwork } from './Artwork';
import { useOffline } from '../hooks';
import { songId } from '../lib/offline';
import { SavedIcon } from './Icons3';

export function SongRow({ song, active, onPlay, stat }: { song: Song; active: boolean; onPlay: () => void; stat?: string }) {
  const saved = Boolean(useOffline().saved[songId(song.key)]);
  return (
    <button className={`song-row${active ? ' is-active' : ''}`} onClick={onPlay}>
      <Artwork src={song.artwork} alt="" className="song-row__art" />
      <span className="song-row__text">
        <span className="song-row__title">
          {song.title}
          {song.explicit && <span className="badge" aria-label="Explicit">E</span>}
        </span>
        <span className="song-row__meta">
          {saved && <span className="song-row__saved" aria-label="Saved on this phone"><SavedIcon /></span>}
          {[song.artist, song.genre].filter(Boolean).join(' · ')}
        </span>
      </span>
      {stat && <span className="song-row__stat">{stat}</span>}
    </button>
  );
}
