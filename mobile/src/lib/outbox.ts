import { Preferences } from '@capacitor/preferences';
import { API_ROOT } from './config';

/**
 * Play and ad events that couldn't be sent (no signal) wait here and go out
 * when the phone is back online, so offline listening still counts.
 */
const KEY = 'outbox.track.v1';
const MAX = 500;

type Body = Record<string, unknown>;

export class Outbox {
  private items: Body[] | null = null;
  private flushing = false;

  constructor(
    private send: (body: Body) => Promise<void> = sendTrack,
    private store = { get: async () => (await Preferences.get({ key: KEY })).value, set: (v: string) => Preferences.set({ key: KEY, value: v }) }
  ) {}

  private async load(): Promise<Body[]> {
    if (!this.items) {
      try {
        const parsed = JSON.parse((await this.store.get()) || '[]');
        this.items = Array.isArray(parsed) ? parsed : [];
      } catch {
        this.items = [];
      }
    }
    return this.items;
  }

  private async save(): Promise<void> {
    await this.store.set(JSON.stringify(this.items ?? [])).catch(() => undefined);
  }

  /** Send now; if that fails, keep it for later. */
  async post(body: Body): Promise<void> {
    try {
      await this.send(body);
    } catch {
      const items = await this.load();
      items.push({ ...body, queued_at: new Date().toISOString() });
      if (items.length > MAX) items.splice(0, items.length - MAX);
      await this.save();
    }
  }

  /** Try the waiting events again, oldest first; stop at the first failure. */
  async flush(): Promise<number> {
    if (this.flushing) return 0;
    this.flushing = true;
    let sent = 0;
    try {
      const items = await this.load();
      while (items.length) {
        try {
          await this.send(items[0]);
        } catch {
          break;
        }
        items.shift();
        sent += 1;
      }
      if (sent) await this.save();
    } finally {
      this.flushing = false;
    }
    return sent;
  }

  async size(): Promise<number> {
    return (await this.load()).length;
  }
}

async function sendTrack(body: Body): Promise<void> {
  const response = await fetch(`${API_ROOT}/radio/track`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body)
  });
  // 4xx means the server won't ever take it (e.g. an ad deleted since); don't retry those.
  if (!response.ok && response.status >= 500) throw new Error(`track ${response.status}`);
}

export const outbox = new Outbox();
