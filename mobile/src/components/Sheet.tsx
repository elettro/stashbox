import { useEffect, type ReactNode } from 'react';

/** A bottom sheet over the app, closed by the backdrop or the Close button. */
export function Sheet({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="sheet-layer">
      <button className="sheet-backdrop" onClick={onClose} aria-label="Close" />
      <section className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <header className="sheet__header">
          <h2>{title}</h2>
          <button className="link-button" onClick={onClose}>Close</button>
        </header>
        <div className="sheet__body">{children}</div>
      </section>
    </div>
  );
}
