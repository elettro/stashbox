import { API_ROOT } from './config';
import type { Song } from './catalog';

/**
 * Public like and share counts, shared by every screen. Starts from the
 * catalog's numbers and takes the server's count after each like or share,
 * the same way the website does. Un-liking does not lower the public count
 * (website behavior).
 */
export interface Counts {
  likes: number;
  shares: number;
}

type Listener = () => void;

export type EventPoster = (body: Record<string, unknown>) => Promise<Record<string, unknown>>;

export const postSongEvent: EventPoster = async (body) => {
  const response = await fetch(`${API_ROOT}/radio/track`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body)
  });
  const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok || json.success === false) throw new Error(`track ${response.status}`);
  return json;
};

const num = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

export class CountStore {
  private counts = new Map<string, Counts>();
  private listeners = new Set<Listener>();
  private version = 0;

  constructor(private post: EventPoster = postSongEvent) {}

  /** Seed from the catalog without lowering counts we've already raised. */
  seed(songs: Song[]): void {
    for (const song of songs) {
      const prev = this.counts.get(song.key);
      this.counts.set(song.key, {
        likes: Math.max(num(song.likes), prev?.likes ?? 0),
        shares: Math.max(num(song.shares), prev?.shares ?? 0)
      });
    }
    this.emit();
  }

  get(song: Pick<Song, 'key' | 'likes' | 'shares'>): Counts {
    return this.counts.get(song.key) ?? { likes: num(song.likes), shares: num(song.shares) };
  }

  getVersion = () => this.version;

  subscribe = (listener: Listener) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Count a like: +1 right away, then the server's total. */
  like(song: Song, source: string): Promise<void> {
    return this.record(song, 'likes', {
      event_type: 'like',
      action: 'like',
      song_key: song.key,
      display_title: song.title,
      artist: song.artist,
      source
    }, ['total_likes', 'like_count', 'likes']);
  }

  /** Count a completed share: +1 right away, then the server's total. */
  share(song: Song, source: string): Promise<void> {
    return this.record(song, 'shares', {
      event_type: 'share',
      song_key: song.key,
      session_id: `share-${song.key}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      source
    }, ['total_shares', 'share_count', 'shares']);
  }

  private async record(song: Song, field: keyof Counts, body: Record<string, unknown>, keys: string[]): Promise<void> {
    const current = this.get(song);
    const optimistic = current[field] + 1;
    this.set(song.key, { ...current, [field]: optimistic });
    try {
      const result = await this.post(body);
      const server = Math.max(0, ...keys.map((k) => num(result[k])));
      // Keep the optimistic number if the server's is lower (stale read).
      if (server > optimistic) this.set(song.key, { ...this.get(song), [field]: server });
    } catch {
      // Keep the optimistic count, like the website does.
    }
  }

  private set(key: string, value: Counts): void {
    this.counts.set(key, value);
    this.emit();
  }

  private emit(): void {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }
}

export const counts = new CountStore();

/** Compact display: 999, 1.2K, 12K, 1.5M. */
export function formatCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 10_000) return `${(Math.floor(n / 100) / 10).toString()}K`;
  if (n < 1_000_000) return `${Math.floor(n / 1000)}K`;
  return `${(Math.floor(n / 100_000) / 10).toString()}M`;
}
