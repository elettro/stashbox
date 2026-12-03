/** Gesture math for pinch zoom, pan and swipes (kept pure so it can be tested). */

export interface View {
  scale: number;
  x: number;
  y: number;
}

export const IDENTITY: View = { scale: 1, x: 0, y: 0 };
export const MAX_SCALE = 5;

export type Swipe = 'left' | 'right' | 'up' | 'down';

/**
 * A quick, mostly straight one-finger flick. Needs 50px of travel, under 700ms,
 * and one direction clearly stronger than the other.
 */
export function classifySwipe(dx: number, dy: number, ms: number): Swipe | null {
  if (ms > 700) return null;
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (Math.max(ax, ay) < 50) return null;
  if (ax > ay * 1.5) return dx < 0 ? 'left' : 'right';
  if (ay > ax * 1.5) return dy < 0 ? 'up' : 'down';
  return null;
}

/** Keep a zoomed image covering its box: no panning past an edge. */
export function clampView(v: View, width: number, height: number): View {
  const scale = Math.min(Math.max(v.scale, 1), MAX_SCALE);
  const mx = ((scale - 1) * width) / 2;
  const my = ((scale - 1) * height) / 2;
  return { scale, x: Math.min(Math.max(v.x, -mx), mx), y: Math.min(Math.max(v.y, -my), my) };
}

/**
 * Pinch: scale by the change in finger distance, keeping the spot that was
 * under the fingers' midpoint under it. Points are relative to the box's centre.
 */
export function pinchView(
  start: View,
  startMid: { x: number; y: number },
  startDistance: number,
  mid: { x: number; y: number },
  distance: number
): View {
  const scale = Math.min(Math.max((start.scale * distance) / Math.max(startDistance, 1), 1), MAX_SCALE);
  const cx = (startMid.x - start.x) / start.scale;
  const cy = (startMid.y - start.y) / start.scale;
  return { scale, x: mid.x - scale * cx, y: mid.y - scale * cy };
}

/**
 * Whether a tap (point from the centre of the area) landed outside a picture shown with object-fit: contain.
 * Unknown picture size counts as inside, so a tap never closes a viewer by accident while the picture loads.
 */
export function outsideContained(p: { x: number; y: number }, area: { width: number; height: number }, pic: { width: number; height: number }): boolean {
  if (!pic.width || !pic.height || !area.width || !area.height) return false;
  const k = Math.min(area.width / pic.width, area.height / pic.height);
  return Math.abs(p.x) > (pic.width * k) / 2 || Math.abs(p.y) > (pic.height * k) / 2;
}
