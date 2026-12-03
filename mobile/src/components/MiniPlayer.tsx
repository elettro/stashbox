import { player } from '../lib/player';
import { usePlayer } from '../hooks';
import { Artwork } from './Artwork';
import { NextIcon, PauseIcon, PlayIcon } from './Icons';

export function MiniPlayer({ onOpen }: { onOpen: () => void }) {
  const state = usePlayer();
  const song = state.queue[state.index];
  if (!song) return null;
  const playing = state.status === 'playing' || state.status === 'loading';
  const progress = state.duration > 0 ? Math.min(1, state.position / state.duration) : 0;

  return (
    <div className="mini-player">
      <div className="mini-player__progress" style={{ transform: `scaleX(${progress})` }} />
      <button className="mini-player__info" onClick={onOpen} aria-label="Open now playing">
        <Artwork src={song.artwork} alt="" className="mini-player__art" />
        <span className="mini-player__text">
          <span className="mini-player__title">{song.title}</span>
          <span className="mini-player__artist">{song.artist}</span>
        </span>
      </button>
      <button className="icon-button" onClick={() => player.toggle()} aria-label={playing ? 'Pause' : 'Play'}>
        {playing ? <PauseIcon /> : <PlayIcon />}
      </button>
      <button className="icon-button" onClick={() => player.next()} aria-label="Next song">
        <NextIcon />
      </button>
    </div>
  );
}
