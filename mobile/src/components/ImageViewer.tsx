import { useState } from 'react';
import { ZoomArea } from './ZoomArea';
import { CloseIcon } from './Icons2';

/**
 * Full-screen picture viewer: pinch to zoom, drag to look around, double-tap to zoom in or out.
 * With several pictures, swipe left or right (when not zoomed in) to move between them.
 */
export function ImageViewer({ images, start = 0, title, onClose }: { images: string[]; start?: number; title: string; onClose: () => void }) {
  const [index, setIndex] = useState(Math.min(Math.max(start, 0), Math.max(images.length - 1, 0)));
  const many = images.length > 1;
  const step = (d: number) => setIndex((i) => (i + d + images.length) % images.length);
  return (
    <div className="flyer-viewer" role="dialog" aria-label={title}>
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
      >
        <img src={images[index]} alt={title} draggable={false} />
      </ZoomArea>
    </div>
  );
}
