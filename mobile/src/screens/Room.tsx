import { useEffect, useMemo, useRef, useState } from 'react';
import type { Song } from '../lib/catalog';
import { player } from '../lib/player';
import { usePlayer } from '../hooks';
import { ChevronLeftIcon } from '../components/Icons2';
import { ShuffleIcon } from '../components/Icons';
import { buildWings, matches, type RoomFilter } from '../room/families';
import type { RoomScene } from '../room/scene';

/** Radio > Room: the catalog as a 3D record room (see room/scene.ts). Three.js loads only when the Room opens. */
export function Room({ songs, onBack }: { songs: Song[]; onBack: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<RoomScene | null>(null);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [hint, setHint] = useState(true);
  const [filter, setFilter] = useState<RoomFilter>({ kind: 'all' });
  const state = usePlayer();
  const current = state.queue[state.index];
  const playing = state.status === 'playing' || state.status === 'loading';
  const wings = useMemo(() => buildWings(songs), [songs]);
  const liveCount = useMemo(() => songs.filter((s) => s.live).length, [songs]);

  useEffect(() => {
    let disposed = false;
    let scene: RoomScene | null = null;
    let observer: ResizeObserver | null = null;
    const canvas = canvasRef.current!;
    const onVisibility = () => (document.hidden ? scene?.stop() : scene?.start());
    import('../room/scene')
      .then(({ RoomScene }) => {
        if (disposed) return;
        scene = new RoomScene(canvas, {
          onPick: (song, visible) => {
            const list = visible.length ? visible : songs;
            const i = Math.max(0, list.findIndex((s) => s.key === song.key));
            void player.playQueue(list, i);
          },
          onInteract: () => setHint(false)
        });
        sceneRef.current = scene;
        const fit = () => scene?.resize(canvas.clientWidth, canvas.clientHeight);
        fit();
        observer = new ResizeObserver(fit);
        observer.observe(canvas);
        scene.setSongs(songs);
        scene.start();
        document.addEventListener('visibilitychange', onVisibility);
        setReady(true);
      })
      .catch(() => setFailed(true));
    return () => {
      disposed = true;
      observer?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      scene?.dispose();
      sceneRef.current = null;
    };
    // The room is rebuilt only when the catalog changes.
  }, [songs]);

  useEffect(() => {
    sceneRef.current?.applyFilter(filter);
  }, [filter, ready]);

  useEffect(() => {
    sceneRef.current?.setNowPlaying(current?.key ?? '', playing);
  }, [current?.key, playing, ready]);

  useEffect(() => {
    const t = setTimeout(() => setHint(false), 9000);
    return () => clearTimeout(t);
  }, []);

  const pills: { label: string; count: number; filter: RoomFilter; color?: string }[] = [
    { label: 'All', count: songs.length, filter: { kind: 'all' } },
    ...wings.map((w) => ({ label: w.family.name, count: w.songs.length, filter: { kind: 'family', id: w.family.id } as RoomFilter, color: w.family.color })),
    ...(liveCount ? [{ label: 'Live', count: liveCount, filter: { kind: 'live' } as RoomFilter, color: '#ffffff' }] : [])
  ];
  const same = (a: RoomFilter, b: RoomFilter) => a.kind === b.kind && (a.kind !== 'family' || (b.kind === 'family' && a.id === b.id));

  return (
    <div className="room">
      <canvas ref={canvasRef} className="room__canvas" />
      <div className="room__top">
        <div className="room__bar">
          <button className="room__back" onClick={onBack} aria-label="Back to Radio">
            <ChevronLeftIcon />
          </button>
          <div className="room__title">
            <span className="room__eyebrow">Stashbox Radio</span>
            <span className="room__name">The Room</span>
          </div>
          <button
            className="room__shuffle"
            aria-label="Shuffle what's in view"
            onClick={() => {
              const list = songs.filter((s) => matches(filter, s));
              const shuffled = [...list].sort(() => Math.random() - 0.5);
              if (shuffled.length) void player.playQueue(shuffled, 0);
            }}
          >
            <ShuffleIcon />
          </button>
        </div>
        <div className="room__pills" role="list">
          {pills.map((p) => (
            <button
              key={p.label}
              role="listitem"
              className={`room__pill${same(filter, p.filter) ? ' is-active' : ''}`}
              style={p.color ? ({ '--pill': p.color } as React.CSSProperties) : undefined}
              onClick={() => {
                setHint(false);
                setFilter(same(filter, p.filter) && p.filter.kind !== 'all' ? { kind: 'all' } : p.filter);
              }}
            >
              {p.color && <span className="room__dot" />}
              {p.label} <span className="room__count">{p.count}</span>
            </button>
          ))}
        </div>
      </div>
      {failed && <p className="room__hint">The Room couldn't load on this device.</p>}
      {!failed && hint && <p className="room__hint">Drag to look around · pinch to step in · tap a cover to play</p>}
    </div>
  );
}
