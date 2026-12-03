import { useEffect, useRef } from 'react';
import { Browser } from '@capacitor/browser';
import { player } from '../lib/player';
import { usePlayer } from '../hooks';
import { adId, offline } from '../lib/offline';
import { PauseIcon, PlayIcon } from './Icons';

function formatTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  return `${Math.floor(safe / 60)}:${String(Math.floor(safe % 60)).padStart(2, '0')}`;
}

/**
 * Full-screen ad break, like the website's. The ad's sound comes from the
 * native player (so it keeps going with the screen locked); the video here is
 * muted and kept in step with it.
 */
export function AdBreak() {
  const state = usePlayer();
  const playing = state.ad;
  const video = useRef<HTMLVideoElement>(null);
  const active = state.status === 'playing' || state.status === 'loading';

  // Keep the muted video in step with the ad's sound.
  useEffect(() => {
    const v = video.current;
    if (!v || !playing) return;
    if (Math.abs(v.currentTime - playing.position) > 0.35 && playing.position > 0) v.currentTime = playing.position;
    if (active && v.paused) void v.play().catch(() => undefined);
    if (!active && !v.paused) v.pause();
  }, [playing, active]);

  if (!playing) return null;
  const { ad, number, total, position } = playing;
  const duration = playing.duration || ad.durationSeconds;
  const remaining = Math.max(0, Math.ceil(ad.skipAfterSeconds - position));
  const progress = duration > 0 ? Math.min(1, position / duration) : 0;

  return (
    <section className="ad-break" role="dialog" aria-modal="true" aria-label="Sponsored message">
      <header className="ad-break__top">
        <span className="ad-break__tag">Sponsored</span>
        {total > 1 && <strong>Ad {number} of {total}</strong>}
      </header>
      <div className="ad-break__media">
        {ad.isVideo ? (
          <video
            key={`${ad.id}-${number}`}
            ref={video}
            className="ad-break__video"
            src={offline.webUrl(adId(ad.id)) ?? ad.mediaUrl}
            poster={ad.posterUrl || undefined}
            muted
            playsInline
            autoPlay
            preload="auto"
          />
        ) : (
          <div className="ad-break__audio" style={ad.posterUrl ? { backgroundImage: `url("${ad.posterUrl.replace(/"/g, '%22')}")` } : undefined}>
            <span>STASHBOX RADIO</span>
            <strong>Sponsored message</strong>
          </div>
        )}
      </div>
      <div className="ad-break__copy">
        <div>
          <strong>{ad.title}</strong>
          {ad.description && <p>{ad.description}</p>}
        </div>
        {ad.clickUrl && (
          <button
            className="pill"
            onClick={() => {
              player.adClicked(ad);
              void Browser.open({ url: ad.clickUrl });
            }}
          >
            {ad.ctaLabel}
          </button>
        )}
      </div>
      <div className="ad-break__progress"><span style={{ transform: `scaleX(${progress})` }} /></div>
      <footer className="ad-break__bottom">
        <button className="icon-button" onClick={() => player.toggle()} aria-label={active ? 'Pause' : 'Play'}>
          {active ? <PauseIcon /> : <PlayIcon />}
        </button>
        <span className="ad-break__time">{formatTime(position)} / {formatTime(duration)}</span>
        {ad.skipEnabled && (
          <button className="ad-break__skip" disabled={remaining > 0} onClick={() => player.skipAd()}>
            {remaining > 0 ? `Skip in ${remaining}` : 'Skip ad ›'}
          </button>
        )}
      </footer>
    </section>
  );
}
