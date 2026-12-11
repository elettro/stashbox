import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type TouchEvent as ReactTouchEvent } from 'react';
import { createPortal } from 'react-dom';
import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { CameraPreview } from '@capgo/camera-preview';
import { FilePicker } from '@capawesome/capacitor-file-picker';
import { KeepAwake } from '@capacitor-community/keep-awake';
import { useAccount } from '../hooks';
import {
  CONSENT_TEXT, codeFromScan, cueAction, formatBytes, loadProfile, msUntilStart, multicam, multicamOn, pinchZoom, refreshMultiCamOn, saveProfile, showStatus, showTitle, zoomLabel,
  type McCue, type McProfile, type McSession, type McShow, type ShowRef
} from '../lib/multicam';
import { uploads, type QueuedClip } from '../lib/multicam-uploads';
import { MULTICAM_ENABLED } from '../lib/config';

/**
 * Multi-Cam: film a Stashbox show from your phone (Dean, 2026-12-03).
 * The Shows tab lists shows the band opened for filming and can scan the
 * band's QR code. A show's screen has two ways in: the camera, which counts
 * down and records when the band taps Start song, and Upload, which sends
 * clips from the camera roll to a song after the show.
 */

type OpenShow = ShowRef & { title: string };

/** On while the build carries Multi-Cam and Dean has a show public in the app (checked again every minute here). */
function useMultiCamOn(): boolean {
  const on = useSyncExternalStore(multicamOn.subscribe, multicamOn.snapshot);
  const allowed = MULTICAM_ENABLED && Capacitor.isNativePlatform();
  useEffect(() => {
    if (!allowed) return;
    void refreshMultiCamOn();
    const t = setInterval(() => void refreshMultiCamOn(true), 60_000);
    return () => clearInterval(t);
  }, [allowed]);
  return allowed && on;
}

function useUploads(): QueuedClip[] {
  return useSyncExternalStore(uploads.subscribe, uploads.snapshot);
}

/** The camera sits behind the web view; everything in the app but the camera overlay goes see-through. */
function useCameraLayer(active: boolean) {
  useEffect(() => {
    if (!active) return;
    document.documentElement.classList.add('mc-camera-on');
    return () => document.documentElement.classList.remove('mc-camera-on');
  }, [active]);
}

// ---------- Shows tab section ----------

export function FilmSection({ onSignIn }: { onSignIn: () => void }) {
  const { user } = useAccount();
  const [shows, setShows] = useState<McShow[]>([]);
  const [open, setOpen] = useState<OpenShow | null>(null);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState('');
  const queue = useUploads();
  const sending = queue.filter((c) => c.status !== 'done' && c.status !== 'failed').length;
  const on = useMultiCamOn();

  useEffect(() => {
    if (!user || !on) return;
    void uploads.start();
    let live = true;
    const load = () => multicam.shows().then((r) => live && setShows(r.shows)).catch(() => undefined);
    void load();
    const t = setInterval(load, 30000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [user, on]);

  if (!on) return null;

  return (
    <section className="film">
      <div className="film__head">
        <span className="eyebrow">Multi-Cam</span>
        <h2>Film the show</h2>
        <p className="muted">Your phone becomes one of the band&rsquo;s cameras. Your angle could end up in the video.</p>
      </div>
      {!user ? (
        <button className="cta" onClick={onSignIn}>Sign in to film</button>
      ) : (
        <>
          {shows.map((show) => (
            <button key={show.id} className="film-show" onClick={() => setOpen({ sessionId: show.id, title: showTitle(show) })}>
              <span>
                <strong>{showTitle(show)}</strong>
                <span className="muted"> · {show.location}</span>
              </span>
              <span className={`film-show__status${show.live ? ' is-live' : ''}`}>{showStatus(show)}</span>
            </button>
          ))}
          <div className="film__actions">
            <button className="cta cta--secondary" onClick={() => { setError(''); setScanning(true); }}>Scan the band&rsquo;s QR code</button>
            {sending > 0 && <span className="muted">Sending {sending} clip{sending > 1 ? 's' : ''}…</span>}
          </div>
          {error && <p className="form__error">{error}</p>}
        </>
      )}
      {scanning && (
        <QrScanner
          onClose={() => setScanning(false)}
          onCode={(code) => {
            setScanning(false);
            setOpen({ code, title: 'Stashbox show' });
          }}
          onError={(message) => {
            setScanning(false);
            setError(message);
          }}
        />
      )}
      {open && <MultiCamScreen show={open} onClose={() => setOpen(null)} />}
    </section>
  );
}

// ---------- QR scanner ----------

function QrScanner({ onCode, onClose, onError }: { onCode: (code: string) => void; onClose: () => void; onError: (m: string) => void }) {
  const [typed, setTyped] = useState('');
  const handlers = useRef({ onCode, onError });
  handlers.current = { onCode, onError };
  useCameraLayer(true);
  useEffect(() => {
    const { onCode, onError } = {
      onCode: (code: string) => handlers.current.onCode(code),
      onError: (message: string) => handlers.current.onError(message)
    };
    let handle: PluginListenerHandle | undefined;
    let done = false;
    (async () => {
      try {
        const perm = await CameraPreview.requestPermissions({ disableAudio: true });
        if (perm.camera !== 'granted') throw new Error('Allow the camera in Settings to scan the QR code.');
        handle = await CameraPreview.addListener('barcodeScanned', ({ barcodes }) => {
          for (const b of barcodes) {
            const code = codeFromScan(b.value);
            if (code && !done) {
              done = true;
              onCode(code);
            }
          }
        });
        await CameraPreview.start({ position: 'rear', toBack: true, disableAudio: true, barcodeScanner: { formats: ['qr_code'] } });
      } catch (error) {
        onError(error instanceof Error ? error.message : 'The camera could not start.');
      }
    })();
    return () => {
      void handle?.remove();
      void CameraPreview.stop().catch(() => undefined);
    };
  }, []);

  const typedCode = codeFromScan(typed);
  return createPortal(
    <div className="mc-camera">
      <div className="mc-camera__top">
        <button className="link-button" onClick={onClose}>Cancel</button>
      </div>
      <div className="mc-scan-frame" />
      <div className="mc-camera__bottom">
        <p>Point at the QR code on the band&rsquo;s screen</p>
        <form className="inline-form" onSubmit={(e) => { e.preventDefault(); if (typedCode) onCode(typedCode); }}>
          <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="or type the 6-digit code" inputMode="numeric" autoComplete="off" maxLength={7} />
          <button className="cta" disabled={!typedCode}>Go</button>
        </form>
      </div>
    </div>,
    document.querySelector('.app') ?? document.body
  );
}

// ---------- a show ----------

function MultiCamScreen({ show, onClose }: { show: OpenShow; onClose: () => void }) {
  const { user } = useAccount();
  const [session, setSession] = useState<McSession | null>(null);
  const [error, setError] = useState('');
  const [profile, setProfile] = useState<McProfile | null>(null);
  const [songId, setSongId] = useState('');
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const queue = useUploads().filter((c) => (show.code ? c.show.code === show.code : c.show.sessionId === show.sessionId));
  const ref: ShowRef = show.code ? { code: show.code } : { sessionId: show.sessionId };

  useEffect(() => {
    void loadProfile().then((p) => setProfile({ ...p, name: p.name || user?.display_name || '' }));
  }, [user]);

  useEffect(() => {
    multicam.session(ref)
      .then((s) => {
        setSession(s);
        setSongId((current) => current || s.cue?.songId || s.songs.find((x) => !x.longTake)?.id || s.songs[0]?.id || '');
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not open this show.'));
  }, [show.code, show.sessionId]); // eslint-disable-line react-hooks/exhaustive-deps

  const ready = !!profile && profile.name.trim().length > 0 && !!profile.consentedAt;
  const song = session?.songs.find((s) => s.id === songId);
  const update = (change: Partial<McProfile>) => {
    if (!profile) return;
    const next = { ...profile, ...change };
    setProfile(next);
    void saveProfile(next);
  };

  async function pickClips() {
    if (!session || !song || !profile) return;
    setBusy(true);
    setError('');
    try {
      const { files } = await FilePicker.pickVideos({ limit: 0, skipTranscoding: true });
      for (const f of files) {
        if (!f.path) continue;
        await uploads.add({
          show: ref, showTitle: showTitle(session.session), songId: song.id, songTitle: song.title,
          contributor: profile.name.trim(), angle: profile.angle, recordedLive: false,
          sourcePath: f.path, name: f.name, size: f.size, contentType: f.mimeType
        });
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : '';
      if (!/cancel/i.test(message)) setError(message || 'Could not add those clips.');
    } finally {
      setBusy(false);
    }
  }

  return createPortal(
    <div className="mc-screen">
      <header className="mc-screen__head">
        <button className="link-button" onClick={onClose}>Done</button>
        <h2>{session ? showTitle(session.session) : show.title}</h2>
      </header>
      <div className="mc-screen__body">
        {error && <p className="form__error">{error}</p>}
        {!session && !error && <p className="muted">Opening the show…</p>}
        {session && profile && (
          <>
            <p className="muted">
              {session.session.brandName} · {session.session.location} · {session.session.sessionDate}
              {session.session.live ? ' · on now' : session.session.late ? ' · adding clips after the show' : ''}
            </p>

            <div className="form">
              <label>
                Your name on your clips
                <input value={profile.name} maxLength={40} onChange={(e) => update({ name: e.target.value })} placeholder="Your name" />
              </label>
            </div>
            <p className="mc-label">Where you are</p>
            <div className="chips">
              {session.angles.map((a) => (
                <button key={a} className={`chip${profile.angle === a ? ' is-active' : ''}`} onClick={() => update({ angle: a })}>{a}</button>
              ))}
            </div>
            {!profile.consentedAt && (
              <label className="mc-consent">
                <input type="checkbox" onChange={(e) => update({ consentedAt: e.target.checked ? new Date().toISOString() : null })} />
                <span>{CONSENT_TEXT}</span>
              </label>
            )}

            {session.session.live && (
              <button className="cta cta--block mc-film" disabled={!ready} onClick={() => setCamera(true)}>
                ● Open the camera
              </button>
            )}
            {session.session.live && <p className="hint">Keep it open. When the band taps Start song, it counts down and records by itself.</p>}

            <p className="mc-label">Add clips from your camera roll</p>
            <div className="chips chips--scroll">
              {session.songs.map((s) => (
                <button key={s.id} className={`chip${songId === s.id ? ' is-active' : ''}`} onClick={() => setSongId(s.id)}>{s.title}</button>
              ))}
            </div>
            {session.songs.length === 0 && <p className="hint">The band hasn&rsquo;t added songs yet.</p>}
            <button className="cta cta--secondary cta--block" disabled={!ready || !song || busy} onClick={pickClips}>
              {busy ? 'Adding…' : song ? `Upload clips for ${song.title}` : 'Pick a song'}
            </button>
            {!ready && <p className="hint">Add your name{profile.consentedAt ? '' : ' and tick the box'} first.</p>}

            {queue.length > 0 && (
              <>
                <p className="mc-label">Your clips</p>
                <ul className="mc-clips">
                  {queue.map((c) => <ClipRow key={c.key} clip={c} />)}
                </ul>
              </>
            )}
          </>
        )}
      </div>
      {camera && session && profile && (
        <CameraView
          show={ref}
          session={session}
          profile={profile}
          songId={songId}
          onClose={() => setCamera(false)}
        />
      )}
    </div>,
    document.querySelector('.app') ?? document.body
  );
}

function ClipRow({ clip }: { clip: QueuedClip }) {
  const label =
    clip.status === 'done' ? 'Sent ✓'
      : clip.status === 'failed' ? 'Not sent'
        : clip.status === 'finishing' ? 'Finishing…'
          : clip.status === 'queued' ? 'Waiting…'
            : `${clip.percent}%`;
  return (
    <li className="mc-clip">
      <span className="mc-clip__info">
        <strong>{clip.songTitle}</strong>
        <span className="muted">{clip.angle} · {formatBytes(clip.size)}{clip.recordedLive ? ' · on cue' : ''}</span>
        {clip.status === 'failed' && clip.error && <span className="form__error">{clip.error}</span>}
      </span>
      <span className="mc-clip__status">
        {label}
        {clip.status === 'failed' && <button className="link-button" onClick={() => uploads.retry(clip.key)}>Retry</button>}
        {clip.status !== 'done' && <button className="link-button link-button--danger" onClick={() => void uploads.remove(clip.key)}>Remove</button>}
      </span>
      {(clip.status === 'uploading' || clip.status === 'finishing') && (
        <span className="mc-clip__bar"><span style={{ width: `${clip.percent}%` }} /></span>
      )}
    </li>
  );
}

// ---------- the camera ----------

const POLL_MS = 1000;

/**
 * Zoom like the iPhone Camera app (Dean, 2026-12-10): pinch anywhere on the camera, or tap 0.5× / 1× / 2×.
 * The plugin talks in the numbers the Camera app shows, so 0.5 is the ultra-wide lens where the phone has one.
 * The zoom is kept when the camera restarts (HD/4K switch).
 */
function useCameraZoom(ready: boolean) {
  const [range, setRange] = useState<{ min: number; max: number } | null>(null);
  const [presets, setPresets] = useState<number[]>([]);
  const [zoom, setZoomState] = useState(1);
  const zoomRef = useRef(1);
  const pinch = useRef<{ distance: number; zoom: number } | null>(null);
  const pending = useRef<number | null>(null);
  const frame = useRef(0);

  const apply = useCallback((level: number) => {
    zoomRef.current = level;
    setZoomState(level);
    pending.current = level;
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const next = pending.current;
      if (next !== null) void CameraPreview.setZoom({ level: next, autoFocus: false }).catch(() => undefined);
    });
  }, []);

  useEffect(() => {
    if (!ready) return;
    let live = true;
    (async () => {
      try {
        const z = await CameraPreview.getZoom();
        const values = await CameraPreview.getZoomButtonValues().then((r) => r.values).catch(() => [] as number[]);
        if (!live) return;
        setRange({ min: z.min, max: z.max });
        setPresets([...new Set(values.filter((v) => v >= z.min - 0.01 && v <= z.max + 0.01 && v <= 3))].sort((a, b) => a - b));
        const keep = Math.min(z.max, Math.max(z.min, zoomRef.current));
        if (Math.abs(keep - z.current) > 0.01) apply(keep);
        else { zoomRef.current = z.current; setZoomState(z.current); }
      } catch {
        // no zoom info: pinch still works within 1x-5x
        if (live) setRange({ min: 1, max: 5 });
      }
    })();
    return () => { live = false; };
  }, [ready, apply]);

  const distance = (t: ReactTouchEvent["touches"]) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const handlers = {
    onTouchStart: (e: ReactTouchEvent) => {
      if (e.touches.length === 2) pinch.current = { distance: distance(e.touches), zoom: zoomRef.current };
    },
    onTouchMove: (e: ReactTouchEvent) => {
      if (e.touches.length !== 2 || !pinch.current || !range) return;
      apply(pinchZoom(pinch.current.zoom, pinch.current.distance, distance(e.touches), range.min, range.max));
    },
    onTouchEnd: (e: ReactTouchEvent) => {
      if (e.touches.length < 2) pinch.current = null;
    }
  };
  return { zoom, presets, setZoom: apply, handlers, ready: !!range };
}

function CameraView({ show, session, profile, songId, onClose }: { show: ShowRef; session: McSession; profile: McProfile; songId: string; onClose: () => void }) {
  const [cue, setCue] = useState<McCue | null>(session.cue);
  const [offset, setOffset] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [recording, setRecording] = useState<null | { songId: string; songTitle: string; onCue: boolean; since: number }>(null);
  const [error, setError] = useState('');
  const [quality, setQuality] = useState<'1080p' | '2160p'>('1080p');
  const [ready, setReady] = useState(false);
  const recRef = useRef(recording);
  recRef.current = recording;
  useCameraLayer(true);
  const zoom = useCameraZoom(ready);

  // Start the camera; keep the screen on while it's open.
  useEffect(() => {
    let cancelled = false;
    setReady(false);
    (async () => {
      try {
        const perm = await CameraPreview.requestPermissions({ disableAudio: false });
        if (perm.camera !== 'granted') throw new Error('Allow the camera in Settings to film.');
        if (perm.microphone && perm.microphone !== 'granted') throw new Error('Allow the microphone in Settings: the band lines up the angles by sound.');
        await CameraPreview.start({
          position: 'rear', toBack: true, disableAudio: false, storeToFile: true, enableVideoMode: true, force: true,
          videoQuality: quality, videoCodec: 'hvc1', videoStabilizationMode: 'auto', aspectMode: 'cover'
        });
        await KeepAwake.keepAwake().catch(() => undefined);
        if (!cancelled) setReady(true);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'The camera could not start.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [quality]);

  useEffect(() => () => {
    void (async () => {
      if (recRef.current) await CameraPreview.stopRecordVideo().catch(() => undefined);
      await CameraPreview.stop().catch(() => undefined);
      await KeepAwake.allowSleep().catch(() => undefined);
    })();
  }, []);

  // Watch for the band's cue.
  useEffect(() => {
    let live = true;
    const poll = () =>
      multicam.live(show)
        .then((r) => {
          if (!live) return;
          setCue(r.cue);
          setOffset(r.offset);
        })
        .catch(() => undefined);
    void poll();
    const t = setInterval(poll, POLL_MS);
    const tick = setInterval(() => setNow(Date.now()), 200);
    return () => {
      live = false;
      clearInterval(t);
      clearInterval(tick);
    };
  }, [show.code, show.sessionId]); // eslint-disable-line react-hooks/exhaustive-deps

  const stop = useCallback(async () => {
    const rec = recRef.current;
    if (!rec) return;
    setRecording(null);
    try {
      const { videoFilePath } = await CameraPreview.stopRecordVideo();
      await uploads.add({
        show, showTitle: showTitle(session.session), songId: rec.songId, songTitle: rec.songTitle,
        contributor: profile.name.trim(), angle: profile.angle, recordedLive: rec.onCue,
        sourcePath: videoFilePath, name: videoFilePath.split('/').pop() || 'clip.mov'
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The recording could not be saved.');
    }
  }, [show, session, profile]);

  const start = useCallback(async (target: { songId: string; songTitle: string; onCue: boolean }) => {
    if (recRef.current || !ready) return;
    const rec = { ...target, since: Date.now() };
    setRecording(rec);
    recRef.current = rec;
    try {
      await CameraPreview.startRecordVideo({ disableAudio: false, videoCodec: 'hvc1', videoStabilizationMode: 'auto' });
    } catch (e) {
      setRecording(null);
      setError(e instanceof Error ? e.message : 'Recording could not start.');
    }
  }, [ready]);

  // Follow the cue: count down, record on the beat, stop when the band stops.
  // Each cue starts a recording once: if you stop early, it doesn't start again until the next Start song.
  const action = cueAction(cue, !!recording, offset, now);
  const handled = useRef('');
  useEffect(() => {
    if (action === 'record' && cue && !recording && handled.current !== cue.startAt && ready) {
      handled.current = cue.startAt;
      void start({ songId: cue.songId, songTitle: cue.songTitle, onCue: true });
    }
    if (action === 'stop' && recording?.onCue) void stop();
  }, [action, cue, recording, ready, start, stop]);

  const left = cue ? Math.ceil(msUntilStart(cue, offset, now) / 1000) : 0;
  const manualSong = session.songs.find((s) => s.id === songId) || session.songs[0];
  const elapsed = recording ? Math.floor((now - recording.since) / 1000) : 0;

  return createPortal(
    <div className="mc-camera" {...zoom.handlers}>
      <div className="mc-camera__top">
        <button className="link-button" onClick={onClose} disabled={!!recording}>Close</button>
        {!recording && (
          <button className="chip" onClick={() => setQuality(quality === '1080p' ? '2160p' : '1080p')}>{quality === '2160p' ? '4K' : 'HD'}</button>
        )}
      </div>
      <div className="mc-camera__middle">
        {action === 'countdown' && cue && (
          <div className="mc-countdown">
            <span>{cue.songTitle}</span>
            <strong>{left}</strong>
          </div>
        )}
        {recording && (
          <div className="mc-rec">● REC {recording.songTitle} · {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</div>
        )}
      </div>
      <div className="mc-camera__bottom">
        {zoom.ready && (
          <div className="mc-zoom" role="group" aria-label="Zoom">
            {zoom.presets.map((v) => {
              const near = zoom.presets.reduce((a, b) => (Math.abs(b - zoom.zoom) < Math.abs(a - zoom.zoom) ? b : a), zoom.presets[0]);
              const on = v === near;
              return (
                <button key={v} className={`mc-zoom__btn${on ? ' is-active' : ''}`} onClick={() => zoom.setZoom(v)}>
                  {on ? zoomLabel(zoom.zoom) : zoomLabel(v)}
                </button>
              );
            })}
          </div>
        )}
        {error && <p className="form__error">{error}</p>}
        {!recording && action !== 'countdown' && (
          <p>{ready ? 'Waiting for the band to start a song. Turn your phone sideways.' : 'Starting the camera…'}</p>
        )}
        {recording ? (
          <button className="mc-shutter is-recording" onClick={() => void stop()} aria-label="Stop recording" />
        ) : (
          <button
            className="mc-shutter"
            disabled={!ready || !manualSong || action === 'countdown'}
            onClick={() => manualSong && void start({ songId: manualSong.id, songTitle: manualSong.title, onCue: false })}
            aria-label={`Record ${manualSong?.title ?? ''}`}
          />
        )}
        {!recording && manualSong && <p className="hint">Or tap to record {manualSong.title} yourself</p>}
      </div>
    </div>,
    document.querySelector('.app') ?? document.body
  );
}
