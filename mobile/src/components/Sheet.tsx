import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useBackHandler } from '../lib/back';

/** A bottom sheet over the app, closed by the backdrop or the Close button. */
/**
 * Rendered into the app root (not inside the scrolling screen), so it always
 * sits above the mini player and tab bar. An optional footer stays pinned at
 * the bottom of the sheet, outside the scroll area.
 */
export function Sheet({
  open,
  title,
  onClose,
  children,
  footer
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  useBackHandler(open, onClose);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="sheet-layer">
      <button className="sheet-backdrop" onClick={onClose} aria-label="Close" />
      <section className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <header className="sheet__header">
          <h2>{title}</h2>
          <button className="link-button" onClick={onClose}>Close</button>
        </header>
        <div className="sheet__body">{children}</div>
        {footer && <div className="sheet__footer">{footer}</div>}
      </section>
    </div>,
    document.querySelector('.app') ?? document.body
  );
}
