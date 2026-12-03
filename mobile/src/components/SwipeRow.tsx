import { useEffect, useRef, useState, type ReactNode } from 'react';

const OPEN_PX = 84;

/** Where a row settles after a sideways drag: open (trash shows), closed, or deleted by a long swipe (iPhone Messages). */
export function swipeSettle(dx: number, width: number, wasOpen: boolean): 'open' | 'closed' | 'delete' {
  const x = (wasOpen ? -OPEN_PX : 0) + dx;
  if (width > 0 && x <= -width * 0.6) return 'delete';
  if (x <= -OPEN_PX / 2) return 'open';
  return 'closed';
}

let closeOpenRow: (() => void) | null = null;

/**
 * A list row that swipes left to show a red trash button, like iPhone Messages. Tap the button (or swipe all the way)
 * to delete; swipe back or tap the row to close it. Only one row is open at a time. A drag never also taps the row.
 */
export function SwipeRow({ children, onDelete, label = 'Delete' }: { children: ReactNode; onDelete: () => void; label?: string }) {
  const front = useRef<HTMLDivElement>(null);
  const [gone, setGone] = useState(false);
  const s = useRef({ x0: 0, y0: 0, dx: 0, dy: 0, dragging: false, moved: false, open: false });

  const place = (x: number, animate: boolean) => {
    const el = front.current;
    if (!el) return;
    el.style.transition = animate ? '' : 'none';
    el.style.transform = x ? `translateX(${x}px)` : '';
    el.parentElement?.classList.toggle('is-open', x < 0);
  };
  const close = () => {
    s.current.open = false;
    place(0, true);
    if (closeOpenRow === close) closeOpenRow = null;
  };
  const remove = () => {
    if (closeOpenRow === close) closeOpenRow = null;
    place(-(front.current?.offsetWidth || 400), true);
    setGone(true);
    window.setTimeout(onDelete, 240);
  };

  useEffect(() => () => { if (closeOpenRow === close) closeOpenRow = null; });

  return (
    <div className={`swipe-row${gone ? ' is-gone' : ''}`}>
      <button type="button" className="swipe-row__delete" aria-label={label} onClick={remove}>
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M9 3h6l1 2h4v2H4V5h4l1-2zm-3 6h12l-1 12H7L6 9zm4 2v8h2v-8h-2zm4 0v8h2v-8h-2z" /></svg>
      </button>
      <div
        ref={front}
        className="swipe-row__front"
        onTouchStart={(e) => {
          if (closeOpenRow && closeOpenRow !== close) closeOpenRow();
          const t = e.touches[0];
          s.current = { ...s.current, x0: t.clientX, y0: t.clientY, dx: 0, dy: 0, dragging: true, moved: false };
        }}
        onTouchMove={(e) => {
          const c = s.current;
          if (!c.dragging) return;
          const t = e.touches[0];
          c.dx = t.clientX - c.x0;
          c.dy = t.clientY - c.y0;
          if (!c.moved && Math.abs(c.dx) > 10 && Math.abs(c.dx) > Math.abs(c.dy)) c.moved = true;
          if (c.moved) place(Math.min(0, (c.open ? -OPEN_PX : 0) + c.dx), false);
        }}
        onTouchEnd={() => {
          const c = s.current;
          if (!c.dragging) return;
          c.dragging = false;
          if (!c.moved) return;
          const where = swipeSettle(c.dx, front.current?.offsetWidth || 0, c.open);
          if (where === 'delete') return remove();
          c.open = where === 'open';
          place(c.open ? -OPEN_PX : 0, true);
          if (c.open) closeOpenRow = close;
          else if (closeOpenRow === close) closeOpenRow = null;
        }}
        onClickCapture={(e) => {
          const c = s.current;
          if (c.moved || c.open) {
            e.preventDefault();
            e.stopPropagation();
            c.moved = false;
            if (c.open) close();
          }
        }}
      >
        {children}
      </div>
    </div>
  );
}
