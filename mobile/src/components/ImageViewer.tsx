import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { outsideContained } from '../lib/gestures';
import { ZoomArea } from './ZoomArea';
import { CloseIcon } from './Icons2';
import { useBackHandler } from '../lib/back';

/**
 * Full-screen picture viewer: pinch to zoom, drag to look around, double-tap to zoom in or out.
 * With several pictures, swipe left or right (when not zoomed in) to move between them.
 * Tap outside the picture (or the X) to close. Rendered on document.body, so no screen or sheet can sit on top of it.
 */
export function ImageViewer({ images, start = 0, title, onClose }: { images: string[]; start?: number; title: string; onClose: () => void }) {
  const [index, setIndex] = useState(Math.min(Math.max(start, 0), Math.max(images.length - 1, 0)));
  const many = images.length > 1;
  const step = (d: number) => setIndex((i) => (i + d + images.length) % images.length);
  const img = useRef<HTMLImageElement>(null);
  useBackHandler(true, onClose);
  return createPortal(
    <div className="flyer-viewer" role="dialog" aria-label={title} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="flyer-viewer__bar">
        <span className="flyer-viewer__hint">{many ? `${index + 1} / ${images.length} · pinch to zoom, swipe for more` : 'Pinch to zoom'}</span>
        <button className="icon-button" onClick={onClose} aria-label="Close">
          <CloseIcon />
        </button>
      </div>
      <ZoomArea
        key={index}
        className="flyer-viewer__zoom"
        doubleTap
        onSwipe={many ? (s) => (s === 'left' ? step(1) : s === 'right' ? step(-1) : undefined) : undefined}
        onTap={(p, size) => {
          const el = img.current;
          if (el && outsideContained(p, size, { width: el.naturalWidth, height: el.naturalHeight })) onClose();
        }}
      >
        <img ref={img} src={images[index]} alt={title} draggable={false} />
      </ZoomArea>
    </div>,
    document.body
  );
}
