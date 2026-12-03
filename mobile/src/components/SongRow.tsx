import type { Song } from '../lib/catalog';
import { Artwork } from './Artwork';

export function SongRow({ song, active, onPlay, stat }: { song: Song; active: boolean; onPlay: () => void; stat?: string }) {
  return (
    <button className={`song-row${active ? ' is-active' : ''}`} onClick={onPlay}>
      <Artwork src={song.artwork} alt="" className="song-row__art" />
      <span className="song-row__text">
        <span className="song-row__title">
          {song.title}
          {song.explicit && <span className="badge" aria-label="Explicit">E</span>}
        </span>
        <span className="song-row__meta">{[song.artist, song.genre].filter(Boolean).join(' · ')}</span>
      </span>
      {stat && <span className="song-row__stat">{stat}</span>}
    </button>
  );
}
