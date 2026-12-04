import { useEffect, useRef, useState } from 'react';
import { Browser } from '@capacitor/browser';
import type { PluginListenerHandle } from '@capacitor/core';
import type { Song } from '../lib/catalog';
import { player } from '../lib/player';
import { artCache } from '../lib/art-cache';
import { usePlayer } from '../hooks';
import { AR_SCANNER_URL } from '../lib/ar';
import {
  alwaysWatched,
  isRotated,
  coverSpec,
  loadCovers,
  scanHintStore,
  scannedPlaylist,
  songKeyOf,
  sortActions,
  StashboxAR,
  trackScan,
  webScannerUrl,
  withUtm,
  type ArCovers,
  type CoverSpec,
  type ArTrigger,
  type ScannedSong
} from '../lib/ar-native';
import { CloseIcon } from '../components/Icons2';
import { SwipeRow } from '../components/SwipeRow';
import { ScratchCard } from '../components/ScratchCard';
import { SavingsCalculator } from '../components/SavingsCalculator';

/** How long a cover may be out of view before what it was playing moves to a card on the screen. */
const PIN_DELAY_MS = 600;

interface Props {
  songs: Song[];
  /** song key -> 9:16 artwork, shown behind the vertical clips on the on-screen card */
  portraits: Record<string, string>;
  onClose: () => void;
  /** Close the camera and open this song in the player (Listen, or a song in the scanned playlist). */
  onListen: (key: string) => void;
  /** Close the camera and show this song's merch in the Shop (Buy). */
  onShop: (key: string) => void;
}

/**
 * The native AR camera (ARKit). The camera and whatever plays ON a cover are native and sit behind this page; this
 * page draws the buttons on top: the close button, the "May take a few seconds to scan" tip, the Playlist pill, and
 * the panel for the cover in view (Sound on / Listen / Buy, links, product cards).
 */
export function ARCamera({ songs, portraits, onClose, onListen, onShop }: Props) {
  const [phase, setPhase] = useState<'loading' | 'scanning' | 'error'>('loading');
  const [progress, setProgress] = useState({ loaded: 0, total: 0 });
  const [message, setMessage] = useState('');
  const [hint, setHint] = useState(false);
  const [active, setActive] = useState<ArTrigger | null>(null);
  const [pinned, setPinned] = useState(false);
  // What plays on the active cover, worked out once per cover (a song's clips are shuffled), so the on-screen card
  // plays the same clips and doesn't restart on every re-render.
  const [spec, setSpec] = useState<CoverSpec | null>(null);
  const [clip, setClip] = useState(0);
  const [videoMuted, setVideoMuted] = useState(true);
  const [playlist, setPlaylist] = useState<ScannedSong[]>(() => scannedPlaylist.list());
  const [playlistOpen, setPlaylistOpen] = useState(false);
  const playerState = usePlayer();

  const songsRef = useRef(songs);
  songsRef.current = songs;
  const portraitsRef = useRef(portraits);
  portraitsRef.current = portraits;
  const covers = useRef<ArCovers | null>(null);
  const byName = useRef(new Map<string, ArTrigger>());
  const inView = useRef(new Set<string>());
  const activeRef = useRef<ArTrigger | null>(null);
  const dismissed = useRef<string | null>(null);
  const pinTimer = useRef<number | undefined>(undefined);

  // The page goes see-through so the native camera behind it shows.
  useEffect(() => {
    document.documentElement.classList.add('ar-camera-on');
    return () => document.documentElement.classList.remove('ar-camera-on');
  }, []);

  const clearActive = () => {
    const was = activeRef.current;
    activeRef.current = null;
    setActive(null);
    setSpec(null);
    setPinned(false);
    window.clearTimeout(pinTimer.current);
    if (was) void StashboxAR.clearCover({ name: was.target.name }).catch(() => {});
  };

  const activate = (t: ArTrigger) => {
    setHint(false); // found one: the tip has done its job for this visit
    setPlaylistOpen(false);
    window.clearTimeout(pinTimer.current);
    setPinned(false);
    if (covers.current) trackScan(covers.current, t, 'scan');
    const was = activeRef.current;
    if (was === t) return;
    if (was) void StashboxAR.clearCover({ name: was.target.name }).catch(() => {});
    activeRef.current = t;
    setActive(t);
    setVideoMuted(true);
    const next = coverSpec(t);
    setSpec(next);
    setClip(0);
    if (next) void StashboxAR.showOnCover({ name: t.target.name, ...next, placement: t.placement, muted: true }).catch(() => {});
    const s = sortActions(t.actions);
    const key = songKeyOf(s.song);
    if (!key || !s.song) return;
    const art = portraitsRef.current[key];
    if (art) artCache.want(art); // on the phone before the card needs it, even off Wi-Fi
    // The song plays in the app's own player, so Listen just opens it, and it keeps going after the camera closes.
    const list = songsRef.current;
    const index = list.findIndex((x) => x.key === key);
    if (index >= 0 && player.snapshot.queue[player.snapshot.index]?.key !== key) void player.playQueue(list, index);
    setPlaylist(scannedPlaylist.add({ key, title: s.song.title || s.song.name || 'Song', artist: s.song.artist || '', artwork: s.song.artwork || '', at: Date.now() }));
  };

  useEffect(() => {
    let cancelled = false;
    const handles: Promise<PluginListenerHandle>[] = [];
    (async () => {
      try {
        const { supported } = await StashboxAR.isSupported();
        if (!supported) throw Object.assign(new Error('This iPhone can’t run AR.'), { code: 'unsupported' });
        const loaded = await loadCovers();
        if (cancelled) return;
        covers.current = loaded;
        byName.current = new Map(loaded.triggers.map((t) => [t.target.name, t]));
        setProgress({ loaded: 0, total: loaded.triggers.length });
        handles.push(
          StashboxAR.addListener('progress', (e) => setProgress(e)),
          StashboxAR.addListener('found', ({ name }) => {
            inView.current.add(name);
            const t = byName.current.get(name);
            if (!t || dismissed.current === name) return;
            const cur = activeRef.current;
            // Another cover is playing and still in view: the native "focus" event decides whether this one takes over.
            if (cur && cur !== t && inView.current.has(cur.target.name)) return;
            activate(t);
          }),
          StashboxAR.addListener('focus', ({ name }) => {
            const t = byName.current.get(name);
            if (t && dismissed.current !== name && inView.current.has(name)) activate(t);
          }),
          StashboxAR.addListener('lost', ({ name }) => {
            inView.current.delete(name);
            if (dismissed.current === name) dismissed.current = null;
            if (activeRef.current?.target.name !== name) return;
            window.clearTimeout(pinTimer.current);
            pinTimer.current = window.setTimeout(() => {
              if (activeRef.current?.target.name === name) setPinned(true);
            }, PIN_DELAY_MS);
          }),
          StashboxAR.addListener('error', ({ message }) => setMessage(message))
        );
        await StashboxAR.start({
          targets: loaded.triggers.map((t) => ({ name: t.target.name, image: String(t.target.json.imagePath), rotated: isRotated(t) })),
          always: alwaysWatched(loaded.triggers)
        });
        if (cancelled) return;
        setPhase('scanning');
        setHint(scanHintStore.take());
      } catch (err) {
        if (cancelled) return;
        const code = (err as { code?: string }).code;
        setMessage(
          code === 'camera-denied'
            ? 'Camera access is off for Stashbox Radio. Turn it on in Settings > Stashbox Radio.'
            : code === 'unsupported'
              ? 'This iPhone can’t run the AR camera.'
              : 'Couldn’t load the AR covers. Check your connection and try again.'
        );
        setPhase('error');
      }
    })();
    return () => {
      cancelled = true;
      window.clearTimeout(pinTimer.current);
      for (const h of handles) void h.then((x) => x.remove());
      void StashboxAR.stop().catch(() => {});
    };
  }, []);

  // A pinned video plays on the screen card, so the hidden copy on the cover stays quiet.
  useEffect(() => {
    if (active && sortActions(active.actions).video) void StashboxAR.setMuted({ name: active.target.name, muted: pinned || videoMuted }).catch(() => {});
  }, [active, pinned, videoMuted]);

  const tap = () => {
    if (covers.current && activeRef.current) trackScan(covers.current, activeRef.current, 'tap');
  };
  const openUrl = (url: string) => {
    tap();
    void Browser.open({ url, presentationStyle: 'popover' });
  };
  const dismiss = () => {
    if (activeRef.current) dismissed.current = activeRef.current.target.name;
    clearActive();
  };

  const s = active ? sortActions(active.actions) : null;
  const songKey = s ? songKeyOf(s.song) : '';
  const inCatalog = !!songKey && songs.some((x) => x.key === songKey);
  const songOn = !!songKey && playerState.queue[playerState.index]?.key === songKey && playerState.status === 'playing';
  // The card is 9:16, so a song shows its 9:16 artwork there (kept on the phone), not the square cover.
  const portrait = songKey ? portraits[songKey] : '';
  const cardArt = portrait ? artCache.src(portrait) : '';
  const webOnly = s ? !!s.webOnly : false;

  return (
    <div className="ar-camera">
      <div className="ar-camera__top">
        <button type="button" className="ar-camera__round" aria-label="Close the camera" onClick={onClose}><CloseIcon /></button>
        {playlist.length > 0 && (
          <button type="button" className="ar-camera__pill" onClick={() => { clearActive(); setPlaylistOpen((o) => !o); }}>
            Playlist · {playlist.length}
          </button>
        )}
      </div>
      {hint && !active && (
        <div className="ar-camera__hint" role="status">
          <span>May take a few seconds to scan</span>
          <button type="button" aria-label="Hide this tip" onClick={() => { setHint(false); scanHintStore.close(); }}>×</button>
        </div>
      )}

      <div className="ar-camera__middle">
        {phase === 'loading' && (
          <p className="ar-camera__status">{progress.total ? `Getting the covers ready… ${progress.loaded}/${progress.total}` : 'Loading…'}</p>
        )}
        {phase === 'error' && (
          <div className="ar-camera__error">
            <p>{message}</p>
            <button type="button" className="cta" onClick={() => void Browser.open({ url: AR_SCANNER_URL, presentationStyle: 'fullscreen' })}>Use the web scanner</button>
          </div>
        )}
        {active && pinned && spec && spec.kind !== 'model' && !s?.calculator && !s?.scratch && (
          <div className="ar-camera__pinned" style={cardArt ? { backgroundImage: `url(${JSON.stringify(cardArt)})` } : undefined}>
            {spec.kind === 'video' ? (
              <video
                key={clip}
                src={spec.urls[clip % spec.urls.length]}
                poster={cardArt || spec.poster}
                autoPlay
                playsInline
                loop={spec.urls.length === 1}
                muted={s?.song ? true : videoMuted}
                onEnded={() => setClip((c) => c + 1)}
                onError={() => { if (spec.urls.length > 1 && clip < spec.urls.length * 2) setClip((c) => c + 1); }}
              />
            ) : (
              <img src={cardArt || spec.urls[0]} alt="" />
            )}
          </div>
        )}
      </div>

      <div className="ar-camera__bottom">
        {phase === 'scanning' && !active && !playlistOpen && <p className="ar-camera__status">Point your camera at a cover</p>}

        {playlistOpen && (
          <section className="ar-camera__sheet">
            <div className="ar-camera__sheet-head">
              <h2>My scanned playlist</h2>
              <button type="button" className="ar-camera__x" aria-label="Close" onClick={() => setPlaylistOpen(false)}>×</button>
            </div>
            <p className="muted">Tap a song to play it. Swipe a song left to delete it. Saved on this phone only.</p>
            <div className="ar-camera__list">
              {playlist.map((it) => (
                <SwipeRow key={it.key} onDelete={() => setPlaylist(scannedPlaylist.remove(it.key))}>
                  <button type="button" className="ar-camera__row" onClick={() => onListen(it.key)}>
                    <span className="ar-camera__thumb" style={it.artwork ? { backgroundImage: `url(${JSON.stringify(it.artwork)})` } : undefined} />
                    <span className="ar-camera__txt"><b>{it.title}</b>{it.artist && <small>{it.artist}</small>}</span>
                    <span className="ar-camera__go">Play</span>
                  </button>
                </SwipeRow>
              ))}
            </div>
          </section>
        )}

        {active && s && (
          <section className={`ar-camera__sheet${s.calculator || s.scratch ? ' ar-camera__sheet--tall' : ''}`}>
            <div className="ar-camera__sheet-head">
              <div className="ar-camera__title">
                <h2>{s.card?.title || s.scratch?.title || s.calculator?.title || s.song?.title || active.name}</h2>
                {(s.card?.subtitle || s.scratch?.subtitle || s.calculator?.subtitle || s.song?.artist) && <p className="muted">{s.card?.subtitle || s.scratch?.subtitle || s.calculator?.subtitle || s.song?.artist}</p>}
              </div>
              <button type="button" className="ar-camera__x" aria-label="Close" onClick={dismiss}>×</button>
            </div>
            {s.scratch && <ScratchCard s={s.scratch} onOpen={(url) => openUrl(withUtm(url))} />}
            {s.calculator && <SavingsCalculator c={s.calculator} onOpen={(url) => openUrl(withUtm(url))} />}
            {s.card?.items?.length ? (
              <div className="ar-camera__list">
                {s.card.items.map((it, i) => (
                  <button key={i} type="button" className="ar-camera__row" onClick={() => openUrl(withUtm(it.url))}>
                    {it.kind === 'product' && <span className="ar-camera__thumb" style={it.image ? { backgroundImage: `url(${JSON.stringify(it.image)})` } : undefined} />}
                    <span className="ar-camera__txt"><b>{it.label}</b>{it.price && <small>{it.price}</small>}</span>
                    <span className="ar-camera__go">{it.kind === 'product' ? it.cta || 'Buy now' : '→'}</span>
                  </button>
                ))}
              </div>
            ) : null}
            <div className="ar-camera__buttons">
              {songKey && inCatalog && (
                <button type="button" className="cta" onClick={() => { tap(); onListen(songKey); }}>Listen</button>
              )}
              {songKey && s.song?.buy && (
                <button type="button" className="cta cta--secondary" onClick={() => { tap(); onShop(songKey); }}>Buy</button>
              )}
              {songKey && inCatalog && (
                <button type="button" className="cta cta--secondary" onClick={() => void player.toggle()}>{songOn ? 'Mute' : 'Sound on'}</button>
              )}
              {s.video && (
                <button type="button" className="cta cta--secondary" onClick={() => setVideoMuted((m) => !m)}>{videoMuted ? 'Sound on' : 'Mute'}</button>
              )}
              {s.links.map((l, i) => (
                <button key={i} type="button" className="cta cta--secondary" onClick={() => openUrl(l.url)}>{l.label}</button>
              ))}
              {webOnly && (
                <button type="button" className="cta" onClick={() => openUrl(webScannerUrl(active))}>Open in web AR</button>
              )}
            </div>
          </section>
        )}
        {message && phase === 'scanning' && <p className="ar-camera__status">{message}</p>}
      </div>
    </div>
  );
}
