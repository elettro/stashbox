import { useEffect, useState, useSyncExternalStore } from 'react';
import { artCache } from '../lib/art-cache';

export function Artwork({ src, alt, className = '' }: { src: string; alt: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  useSyncExternalStore(artCache.subscribe, artCache.getVersion);
  useEffect(() => {
    setFailed(false);
    if (src) artCache.want(src);
  }, [src]);
  if (!src || failed) {
    return (
      <div className={`artwork artwork--empty ${className}`} role="img" aria-label={alt}>
        <span>SB</span>
      </div>
    );
  }
  return <img className={`artwork ${className}`} src={artCache.src(src)} alt={alt} loading="lazy" decoding="async" onError={() => setFailed(true)} />;
}
