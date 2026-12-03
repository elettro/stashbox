/** A pending "carry on from this moment" for a song handed over from AR. */
export interface ResumeSeek {
  key: string;
  at: number;
  tries: number;
  last: number;
}

export const RESUME_MAX_TRIES = 5;
export const RESUME_GAP_MS = 700;

/**
 * What to do with a pending resume when the player reports in: 'seek' (send the seek now), 'done' (it took, or give
 * up), or 'wait' (not this track yet, or the stream is not ready).
 */
export function resumeStep(
  pending: ResumeSeek | null,
  s: { trackId: string; position: number; duration: number; now: number }
): 'seek' | 'done' | 'wait' {
  if (!pending) return 'wait';
  if (s.trackId && s.trackId !== pending.key) return 'wait';
  if (s.position >= pending.at - 2) return 'done';
  if (pending.tries >= RESUME_MAX_TRIES) return 'done';
  if (s.duration > 0 && pending.at >= s.duration - 1) return 'done'; // past the end: just play from where it is
  if (pending.tries > 0 && s.now - pending.last < RESUME_GAP_MS) return 'wait';
  return 'seek';
}
