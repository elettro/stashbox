import { describe, expect, it } from 'vitest';
import { classifySwipe, clampView, pinchView } from '../src/lib/gestures';

describe('classifySwipe', () => {
  it('reads quick straight flicks', () => {
    expect(classifySwipe(-120, 10, 200)).toBe('left');
    expect(classifySwipe(120, -15, 200)).toBe('right');
    expect(classifySwipe(5, -140, 250)).toBe('up');
    expect(classifySwipe(0, 90, 250)).toBe('down');
  });
  it('ignores short, slow or diagonal moves', () => {
    expect(classifySwipe(-30, 0, 100)).toBeNull();
    expect(classifySwipe(-200, 0, 1200)).toBeNull();
    expect(classifySwipe(-100, -90, 200)).toBeNull();
  });
});

describe('pinchView', () => {
  it('scales by finger distance and keeps the midpoint fixed', () => {
    const v = pinchView({ scale: 1, x: 0, y: 0 }, { x: 50, y: 0 }, 100, { x: 50, y: 0 }, 200);
    expect(v.scale).toBe(2);
    // The point under the fingers (50,0) stays at 50,0: 2*50 + x = 50.
    expect(v.x).toBe(-50);
  });
  it('stays between 1x and 5x', () => {
    expect(pinchView({ scale: 1, x: 0, y: 0 }, { x: 0, y: 0 }, 100, { x: 0, y: 0 }, 40).scale).toBe(1);
    expect(pinchView({ scale: 4, x: 0, y: 0 }, { x: 0, y: 0 }, 100, { x: 0, y: 0 }, 400).scale).toBe(5);
  });
});

describe('clampView', () => {
  it('stops panning at the edges', () => {
    expect(clampView({ scale: 2, x: 500, y: -500 }, 200, 300)).toEqual({ scale: 2, x: 100, y: -150 });
    expect(clampView({ scale: 1, x: 40, y: 40 }, 200, 300)).toEqual({ scale: 1, x: 0, y: 0 });
  });
});
