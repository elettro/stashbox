import { useEffect, useRef, type ReactNode } from 'react';
import { classifySwipe, clampView, IDENTITY, pinchView, type Swipe, type View } from '../lib/gestures';

interface Props {
  children: ReactNode;
  className?: string;
  /** Let go and the image springs back to normal (Now Playing art). */
  snapBack?: boolean;
  /** One-finger flicks while not zoomed. */
  onSwipe?: (swipe: Swipe) => void;
  /** Double-tap zooms in and out (the flyer viewer). */
  doubleTap?: boolean;
  /** A single tap while not zoomed (after the double-tap wait), with its point from the centre and the area's size. */
  onTap?: (p: { x: number; y: number }, size: { width: number; height: number }) => void;
}

const point = (t: Touch, box: DOMRect) => ({ x: t.clientX - box.left - box.width / 2, y: t.clientY - box.top - box.height / 2 });
const distance = (a: Touch, b: Touch) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

/** Two-finger pinch zoom and pan for whatever it wraps (usually one image). */
export function ZoomArea({ children, className = '', snapBack = false, onSwipe, doubleTap = false, onTap }: Props) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const onSwipeRef = useRef(onSwipe);
  onSwipeRef.current = onSwipe;
  const onTapRef = useRef(onTap);
  onTapRef.current = onTap;

  useEffect(() => {
    const el = outer.current;
    const content = inner.current;
    if (!el || !content) return;
    let view: View = IDENTITY;
    let gesture: 'none' | 'pinch' | 'pan' | 'swipe' = 'none';
    let pinched = false;
    let start = { view: IDENTITY, mid: { x: 0, y: 0 }, distance: 1, x: 0, y: 0, time: 0 };
    let lastTap = 0;
    let tapTimer = 0;

    const apply = (v: View, animate: boolean) => {
      view = v;
      content.style.transition = animate ? 'transform 0.25s ease-out' : 'none';
      content.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.scale})`;
      el.classList.toggle('is-zoomed', v.scale > 1.01);
    };

    const begin = (e: TouchEvent) => {
      const box = el.getBoundingClientRect();
      if (e.touches.length >= 2) {
        const [a, b] = [e.touches[0], e.touches[1]];
        const pa = point(a, box);
        const pb = point(b, box);
        gesture = 'pinch';
        pinched = true;
        start = { ...start, view, mid: { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 }, distance: distance(a, b) };
      } else if (e.touches.length === 1) {
        const t = e.touches[0];
        gesture = view.scale > 1.01 && !snapBack ? 'pan' : 'swipe';
        start = { ...start, view, x: t.clientX, y: t.clientY, time: Date.now() };
      }
    };

    const onStart = (e: TouchEvent) => {
      if (e.touches.length === 1) pinched = false;
      begin(e);
    };

    const onMove = (e: TouchEvent) => {
      const box = el.getBoundingClientRect();
      if (gesture === 'pinch' && e.touches.length >= 2) {
        e.preventDefault();
        const [a, b] = [e.touches[0], e.touches[1]];
        const pa = point(a, box);
        const pb = point(b, box);
        const next = pinchView(start.view, start.mid, start.distance, { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 }, distance(a, b));
        apply(snapBack ? next : clampView(next, box.width, box.height), false);
      } else if (gesture === 'pan' && e.touches.length === 1) {
        e.preventDefault();
        const t = e.touches[0];
        apply(clampView({ ...start.view, x: start.view.x + t.clientX - start.x, y: start.view.y + t.clientY - start.y }, box.width, box.height), false);
      } else if (gesture === 'swipe' && onSwipeRef.current) {
        e.preventDefault(); // the art area is ours: don't scroll the page under a flick
      }
    };

    const onEnd = (e: TouchEvent) => {
      const box = el.getBoundingClientRect();
      if (e.touches.length) {
        // One finger lifted from a pinch: carry on panning with the other.
        begin(e);
        return;
      }
      const t = e.changedTouches[0];
      if (snapBack) {
        if (view.scale !== 1 || view.x || view.y) apply(IDENTITY, true);
      } else if (view.scale < 1.05) {
        apply(IDENTITY, true);
      }
      if (gesture === 'swipe' && !pinched && t) {
        const dx = t.clientX - start.x;
        const dy = t.clientY - start.y;
        const swipe = classifySwipe(dx, dy, Date.now() - start.time);
        if (swipe && onSwipeRef.current) onSwipeRef.current(swipe);
        else if (Math.hypot(dx, dy) < 10) {
          const p = point(t, box);
          const single = () => { if (onTapRef.current && view.scale <= 1.01) onTapRef.current(p, { width: box.width, height: box.height }); };
          if (!doubleTap) single();
          else {
            const now = Date.now();
            window.clearTimeout(tapTimer);
            if (now - lastTap < 300) {
              apply(view.scale > 1.01 ? IDENTITY : clampView({ scale: 2.5, x: -p.x * 1.5, y: -p.y * 1.5 }, box.width, box.height), true);
              lastTap = 0;
            } else {
              lastTap = now;
              tapTimer = window.setTimeout(single, 300);
            }
          }
        }
      } else if (gesture === 'pan' && doubleTap && t) {
        const now = Date.now();
        if (Math.hypot(t.clientX - start.x, t.clientY - start.y) < 10) {
          if (now - lastTap < 300) {
            apply(IDENTITY, true);
            lastTap = 0;
          } else lastTap = now;
        }
      }
      gesture = 'none';
    };

    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    // iOS Safari's own page pinch (the web preview): keep it off this area.
    const stopGesture = (e: Event) => e.preventDefault();
    el.addEventListener('gesturestart', stopGesture);
    return () => {
      window.clearTimeout(tapTimer);
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
      el.removeEventListener('gesturestart', stopGesture);
    };
  }, [snapBack, doubleTap]);

  return (
    <div ref={outer} className={`zoom-area ${className}`}>
      <div ref={inner} className="zoom-area__content">{children}</div>
    </div>
  );
}
