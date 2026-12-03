import { describe, expect, it } from 'vitest';
import { PlayTracker, type TrackEvent } from '../src/lib/tracker';

function setup() {
  let t = 0;
  const sent: TrackEvent[] = [];
  const tracker = new PlayTracker(async (e) => { sent.push(e); }, 'ios', () => t);
  return { tracker, sent, advance: (s: number) => { t += s * 1000; } };
}

const song = { key: 'vacation-life', title: 'Vacation Life', artist: 'Stashbox' };

describe('PlayTracker', () => {
  it('sends one play_start after 10 seconds of listening', () => {
    const { tracker, sent, advance } = setup();
    tracker.trackChanged(song);
    tracker.playing();
    advance(9); tracker.tick();
    expect(sent).toHaveLength(0);
    advance(2); tracker.tick();
    advance(30); tracker.tick();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ song_key: 'vacation-life', event_type: 'play_start', device_type: 'ios', source: 'mobile_app' });
  });

  it('does not count paused time', () => {
    const { tracker, sent, advance } = setup();
    tracker.trackChanged(song);
    tracker.playing(); advance(6); tracker.paused();
    advance(60); tracker.tick();
    expect(sent).toHaveLength(0);
    tracker.playing(); advance(5); tracker.tick();
    expect(sent).toHaveLength(1);
  });

  it('counts time played in the background, when only the track change arrives', () => {
    const { tracker, sent, advance } = setup();
    tracker.trackChanged(song);
    tracker.playing();
    advance(180);
    tracker.trackChanged({ key: 'next', title: 'Next', artist: 'Stashbox' });
    expect(sent.map((e) => e.song_key)).toEqual(['vacation-life']);
  });

  it('a skipped song under 10 seconds is not counted', () => {
    const { tracker, sent, advance } = setup();
    tracker.trackChanged(song); tracker.playing(); advance(4);
    tracker.trackChanged({ key: 'next', title: 'Next', artist: 'Stashbox' });
    expect(sent).toHaveLength(0);
  });
});
