import { API_ROOT, QUALIFY_SECONDS } from './config';

export interface TrackEvent {
  song_key: string;
  event_type: 'play_start';
  session_id: string;
  seconds_played: number;
  qualified_after_seconds: number;
  source: string;
  device_type: string;
  display_title?: string;
  artist?: string;
}

type Sender = (event: TrackEvent) => Promise<void>;

/**
 * Counts listening time per track from play/pause/track-change signals and
 * sends one qualified `play_start` to /radio/track after QUALIFY_SECONDS, the
 * same rule the web player uses. Wall-clock based so it keeps counting while
 * the app is in the background and position ticks are paused.
 */
export class PlayTracker {
  private current: { key: string; title: string; artist: string; session: string } | null = null;
  private listened = 0;
  private playingSince: number | null = null;
  private qualified = false;

  constructor(
    private readonly send: Sender,
    private readonly deviceType: string,
    private readonly now: () => number = () => Date.now()
  ) {}

  trackChanged(song: { key: string; title: string; artist: string } | null): void {
    this.flush();
    if (this.current?.key === song?.key) return;
    this.current = song ? { ...song, session: makeSessionId(song.key, this.now()) } : null;
    this.listened = 0;
    this.qualified = false;
    this.playingSince = null;
  }

  playing(): void {
    if (this.playingSince === null) this.playingSince = this.now();
  }

  paused(): void {
    this.flush();
    this.playingSince = null;
  }

  /** Call on position ticks and when the app returns to the foreground. */
  tick(): void {
    this.flush();
  }

  get secondsListened(): number {
    return this.listened + (this.playingSince === null ? 0 : (this.now() - this.playingSince) / 1000);
  }

  private flush(): void {
    if (this.playingSince !== null) {
      const t = this.now();
      this.listened += Math.max(0, (t - this.playingSince) / 1000);
      this.playingSince = t;
    }
    if (this.current && !this.qualified && this.listened >= QUALIFY_SECONDS) {
      this.qualified = true;
      const { key, title, artist, session } = this.current;
      void this.send({
        song_key: key,
        event_type: 'play_start',
        session_id: session,
        seconds_played: QUALIFY_SECONDS,
        qualified_after_seconds: QUALIFY_SECONDS,
        source: 'mobile_app',
        device_type: this.deviceType,
        display_title: title,
        artist
      }).catch(() => undefined);
    }
  }
}

function makeSessionId(key: string, t: number): string {
  return `app-${key}-${t.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function postTrackEvent(event: TrackEvent): Promise<void> {
  const response = await fetch(`${API_ROOT}/radio/track`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(event)
  });
  if (!response.ok) throw new Error(`track ${response.status}`);
}
