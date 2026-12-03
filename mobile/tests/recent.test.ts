import { describe, expect, it } from 'vitest';
import { visibleRecent } from '../src/lib/recent';
import { swipeSettle } from '../src/components/SwipeRow';

const h = (song_key: string, listened_at: string) => ({ song_key, listened_at });

describe('visibleRecent', () => {
  const history = [h('a', '2026-12-03T10:00:00Z'), h('b', '2026-12-03T09:00:00Z'), h('a', '2026-12-02T10:00:00Z'), h('c', '2026-12-01T10:00:00Z')];
  it('lists each song once, newest first', () => {
    expect(visibleRecent(history, {})).toEqual(['a', 'b', 'c']);
  });
  it('hides a swiped-away song until it is played again', () => {
    expect(visibleRecent(history, { b: '2026-12-03T09:30:00Z' })).toEqual(['a', 'c']);
    // a was hidden at 9:30 but played again at 10:00, so it is back
    expect(visibleRecent(history, { a: '2026-12-03T09:30:00Z' })).toEqual(['a', 'b', 'c']);
    expect(visibleRecent(history, { a: '2026-12-03T11:00:00Z' })).toEqual(['b', 'c']);
  });
});

describe('swipeSettle', () => {
  it('opens on a short swipe, deletes on a long one, closes on a swipe back', () => {
    expect(swipeSettle(-60, 360, false)).toBe('open');
    expect(swipeSettle(-20, 360, false)).toBe('closed');
    expect(swipeSettle(-260, 360, false)).toBe('delete');
    expect(swipeSettle(60, 360, true)).toBe('closed');
  });
});
