import { useState } from 'react';

export function Artwork({ src, alt, className = '' }: { src: string; alt: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <div className={`artwork artwork--empty ${className}`} role="img" aria-label={alt}>
        <span>SB</span>
      </div>
    );
  }
  return <img className={`artwork ${className}`} src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} />;
}
