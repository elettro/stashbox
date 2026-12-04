import { useEffect, useRef, useState } from 'react';

export interface Scratch {
  prize?: string;
  code?: string;
  hint?: string;
  coverText?: string;
  doneText?: string;
  note?: string;
  accent?: string;
  /** A string here is another action's button text (the calculator's), so it is ignored. */
  cta?: { label: string; url: string } | string;
}

const W = 560;
const H = 200;

/** Share of a scratch layer (RGBA bytes) that has been rubbed away, sampling every 16th pixel like the web scanner. */
export function clearedShare(data: Uint8ClampedArray): number {
  let n = 0;
  let total = 0;
  for (let i = 3; i < data.length; i += 64) {
    total += 1;
    if (data[i] === 0) n += 1;
  }
  return total ? n / total : 0;
}

/**
 * The scratch card from the web scanner (apps/ar-viewer sheet.js renderScratch): a silver layer over the prize that
 * the finger rubs off. Past half rubbed, the layer fades and the redeem button shows.
 */
export function ScratchCard({ s, onOpen }: { s: Scratch; onOpen: (url: string) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [done, setDone] = useState(false);
  const down = useRef(false);
  const cta = typeof s.cta === 'object' ? s.cta : null;

  useEffect(() => {
    const g = canvas.current?.getContext('2d');
    if (!g) return;
    const grad = g.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, '#9aa4b5');
    grad.addColorStop(1, '#d3d8e2');
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#657089';
    g.font = '700 40px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText(s.coverText || 'SCRATCH', W / 2, 114);
    setDone(false);
  }, [s]);

  const rub = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cv = canvas.current;
    const g = cv?.getContext('2d');
    if (!down.current || done || !cv || !g) return;
    const r = cv.getBoundingClientRect();
    const x = ((e.clientX - r.left) * W) / r.width;
    const y = ((e.clientY - r.top) * H) / r.height;
    g.globalCompositeOperation = 'destination-out';
    g.beginPath();
    g.arc(x, y, 28, 0, Math.PI * 2);
    g.fill();
    if (clearedShare(g.getImageData(0, 0, W, H).data) > 0.5) setDone(true);
  };

  return (
    <div className="scratch" style={s.accent ? ({ '--scratch-accent': s.accent } as React.CSSProperties) : undefined}>
      <div className="scratch__card">
        <div className="scratch__under">
          <b>{s.prize}</b>
          {s.code && <small>{s.code}</small>}
        </div>
        <canvas
          ref={canvas}
          width={W}
          height={H}
          className={done ? 'is-done' : ''}
          aria-label="Scratch with your finger"
          onPointerDown={(e) => {
            down.current = true;
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              /* fine without capture */
            }
            rub(e);
          }}
          onPointerMove={rub}
          onPointerUp={() => (down.current = false)}
          onPointerCancel={() => (down.current = false)}
        />
      </div>
      <p className="scratch__hint">{done ? s.doneText || 'Done!' : s.hint || 'Scratch with your finger.'}</p>
      {done && cta?.url && (
        <button type="button" className="cta scratch__cta" onClick={() => onOpen(cta.url)}>{cta.label || 'Redeem'}</button>
      )}
      {s.note && <p className="scratch__note">{s.note}</p>}
    </div>
  );
}
