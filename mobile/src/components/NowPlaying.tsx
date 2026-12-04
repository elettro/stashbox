import { analytics, songParams } from '../lib/analytics';
import { Share } from '@capacitor/share';
import { useEffect, useState } from 'react';
import { SITE_ROOT } from '../lib/config';
import { player } from '../lib/player';
import { useAccount, useCounts, usePlayer } from '../hooks';
import { counts, formatCount } from '../lib/counts';
import { Capacitor } from '@capacitor/core';
import { account } from '../lib/account';
import type { Song } from '../lib/catalog';
import { HeartIcon, PlusIcon } from './Icons2';
import { Artwork } from './Artwork';
import { ZoomArea } from './ZoomArea';
import type { Swipe } from '../lib/gestures';
import { SaveSongButton } from './SaveButton';
import { CartIcon, ChevronDownIcon, NextIcon, PauseIcon, PlayIcon, PrevIcon, ShareIcon } from './Icons';

/** The song's merch search ("…/search?q=Dirty+Bird" -> "Dirty Bird"), else its title. */
export function merchQuery(song: Pick<Song, 'shopUrl' | 'title'>): string {
  try {
    const q = new URL(song.shopUrl).searchParams.get('q');
    if (q && q.trim()) return q.trim();
  } catch {
    /* not a URL */
  }
  return song.title;
}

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
  onAddToPlaylist,
  onOpenShop
}: {
  onOpenShop: (query: string) => void;
  open: boolean;
  onClose: () => void;
  onRequireSignIn: () => void;
  onAddToPlaylist: (song: Song) => void;
}) {
  const state = usePlayer();
  const accountState = useAccount();
  const song = state.queue[state.index];
  const songCounts = useCounts(song);
  const [scrub, setScrub] = useState<number | null>(null);
  useEffect(() => setScrub(null), [song?.key]);
  const [nudge, setNudge] = useState<Swipe | null>(null);
  useEffect(() => {
    if (!nudge) return;
    const t = setTimeout(() => setNudge(null), 200);
    return () => clearTimeout(t);
  }, [nudge]);
  if (!song) return null;

  const playing = state.status === 'playing' || state.status === 'loading';
  const signedIn = accountState.status === 'signed-in';
  const liked = signedIn && accountState.likes.has(song.key);
  const position = scrub ?? state.position;
  const source = Capacitor.isNativePlatform() ? 'mobile_app' : 'mobile_app_preview';
  const like = async () => {
    if (!signedIn) return onRequireSignIn();
    try {
      await account.toggleLike(song);
      // Public count only goes up, like the website.
      if (!liked) {
        void counts.like(song, source);
        analytics.event('song_like', songParams(song));
      }
    } catch {
      /* toggleLike already rolled back */
    }
  };
  const share = async () => {
    try {
      await Share.share({
        title: `${song.title} by ${song.artist}`,
        text: `Listen to ${song.title} by ${song.artist} on Stashbox Radio`,
        url: `${SITE_ROOT}/radio/song/${encodeURIComponent(song.key)}/`
      });
    } catch {
      return; // cancelled or unavailable: don't count it
    }
    void counts.share(song, source);
    analytics.event('share', { ...songParams(song), content_type: 'song', item_id: song.key.slice(0, 100) });
  };

  return (
    <section className={`now-playing${open ? ' is-open' : ''}`} aria-hidden={!open} aria-label="Now playing">
      <header className="now-playing__header">
        <button className="icon-button" onClick={onClose} aria-label="Close now playing">
          <ChevronDownIcon />
        </button>
        <span className="eyebrow">Stashbox Radio</span>
        <span className="icon-button" />
      </header>

      <ZoomArea
        className={`now-playing__art${nudge ? ` is-nudge-${nudge}` : ''}`}
        snapBack
        onSwipe={(swipe) => {
          // Up: a random song. Left: next. Right: back to the last song played.
          if (swipe === 'down') return;
          setNudge(swipe);
          if (swipe === 'up') void player.shuffle();
          else if (swipe === 'left') void player.next();
          else void player.lastPlayed();
        }}
      >
        <Artwork src={song.artwork} alt={`${song.title} artwork`} />
      </ZoomArea>

      <div className="now-playing__title-row">
        <div className="now-playing__titles">
          <h2>{song.title}</h2>
          <p>{song.artist}</p>
        </div>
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

      <div className="social">
        <button
          className={`social__button like-button${liked ? ' is-liked' : ''}`}
          onClick={like}
          aria-label={`${liked ? 'Unlike' : 'Like'}, ${songCounts.likes} likes`}
          aria-pressed={liked}
        >
          <HeartIcon filled={liked} />
          <span className="social__count">{formatCount(songCounts.likes)}</span>
        </button>
        <button className="social__button" onClick={share} aria-label={`Share, ${songCounts.shares} shares`}>
          <ShareIcon />
          <span className="social__count">{formatCount(songCounts.shares)}</span>
        </button>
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

      {state.status === 'error' && <p className="notice">{state.error && /offline|saved/i.test(state.error) ? state.error : "This song couldn't play. Try the next one."}</p>}

      <div className="now-playing__actions">
        <button className="pill" onClick={() => (signedIn ? onAddToPlaylist(song) : onRequireSignIn())}>
          <PlusIcon /> Playlist
        </button>
        <SaveSongButton song={song} />
        {song.shopUrl && (
          <button className="pill" onClick={() => onOpenShop(merchQuery(song))}>
            <CartIcon /> Merch
          </button>
        )}
      </div>
    </section>
  );
}
