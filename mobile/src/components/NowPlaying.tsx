import { Browser } from '@capacitor/browser';
import { Share } from '@capacitor/share';
import { useEffect, useState } from 'react';
import { SITE_ROOT } from '../lib/config';
import { player } from '../lib/player';
import { useAccount, usePlayer } from '../hooks';
import { account } from '../lib/account';
import type { Song } from '../lib/catalog';
import { HeartIcon, PlusIcon } from './Icons2';
import { Artwork } from './Artwork';
import { BagIcon, ChevronDownIcon, NextIcon, PauseIcon, PlayIcon, PrevIcon, ShareIcon } from './Icons';

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function NowPlaying({
  open,
  onClose,
  onRequireSignIn,
  onAddToPlaylist
}: {
  open: boolean;
  onClose: () => void;
  onRequireSignIn: () => void;
  onAddToPlaylist: (song: Song) => void;
}) {
  const state = usePlayer();
  const accountState = useAccount();
  const song = state.queue[state.index];
  const [scrub, setScrub] = useState<number | null>(null);
  useEffect(() => setScrub(null), [song?.key]);
  if (!song) return null;

  const playing = state.status === 'playing' || state.status === 'loading';
  const signedIn = accountState.status === 'signed-in';
  const liked = signedIn && accountState.likes.has(song.key);
  const position = scrub ?? state.position;
  const share = () =>
    Share.share({
      title: `${song.title} by ${song.artist}`,
      text: `Listen to ${song.title} by ${song.artist} on Stashbox Radio`,
      url: `${SITE_ROOT}/radio/song/${encodeURIComponent(song.key)}/`
    }).catch(() => undefined);

  return (
    <section className={`now-playing${open ? ' is-open' : ''}`} aria-hidden={!open} aria-label="Now playing">
      <header className="now-playing__header">
        <button className="icon-button" onClick={onClose} aria-label="Close now playing">
          <ChevronDownIcon />
        </button>
        <span className="eyebrow">Stashbox Radio</span>
        <span className="icon-button" />
      </header>

      <Artwork src={song.artwork} alt={`${song.title} artwork`} className="now-playing__art" />

      <div className="now-playing__title-row">
        <div className="now-playing__titles">
          <h2>{song.title}</h2>
          <p>{song.artist}</p>
        </div>
        <button
          className={`icon-button like-button${liked ? ' is-liked' : ''}`}
          onClick={() => (signedIn ? account.toggleLike(song).catch(() => undefined) : onRequireSignIn())}
          aria-label={liked ? 'Unlike' : 'Like'}
          aria-pressed={liked}
        >
          <HeartIcon filled={liked} />
        </button>
      </div>

      <div className="scrubber">
        <input
          type="range"
          min={0}
          max={Math.max(1, state.duration)}
          step={1}
          value={Math.min(position, Math.max(1, state.duration))}
          onChange={(e) => setScrub(Number(e.target.value))}
          onPointerUp={() => {
            if (scrub !== null) void player.seek(scrub).finally(() => setScrub(null));
          }}
          aria-label="Seek"
        />
        <div className="scrubber__times">
          <span>{formatTime(position)}</span>
          <span>{formatTime(state.duration)}</span>
        </div>
      </div>

      <div className="transport">
        <button className="icon-button icon-button--lg" onClick={() => player.previous()} aria-label="Previous song">
          <PrevIcon />
        </button>
        <button className="play-button" onClick={() => player.toggle()} aria-label={playing ? 'Pause' : 'Play'}>
          {playing ? <PauseIcon /> : <PlayIcon />}
        </button>
        <button className="icon-button icon-button--lg" onClick={() => player.next()} aria-label="Next song">
          <NextIcon />
        </button>
      </div>

      {state.status === 'error' && <p className="notice">This song couldn't play. Try the next one.</p>}

      <div className="now-playing__actions">
        <button className="pill" onClick={() => (signedIn ? onAddToPlaylist(song) : onRequireSignIn())}>
          <PlusIcon /> Playlist
        </button>
        <button className="pill" onClick={share}>
          <ShareIcon /> Share
        </button>
        {song.shopUrl && (
          <button className="pill" onClick={() => Browser.open({ url: song.shopUrl })}>
            <BagIcon /> Merch
          </button>
        )}
      </div>
    </section>
  );
}
