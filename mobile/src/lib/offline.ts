import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { FileTransfer } from '@capacitor/file-transfer';
import { Network, type ConnectionStatus } from '@capacitor/network';
import { Preferences } from '@capacitor/preferences';

/**
 * Songs (and a few ads) saved for offline listening. Files live in the app's
 * private Library/NoCloud folder: only this app can read them, they aren't in
 * the Files app, and iOS doesn't back them up to iCloud. Removing the app
 * removes them.
 */
export interface SavedItem {
  /** "song:<song_key>" or "ad:<ad_id>". */
  id: string;
  title: string;
  url: string;
  path: string;
  bytes: number;
  savedAt: string;
}

export interface PendingItem {
  id: string;
  title: string;
  url: string;
}

export interface OfflineState {
  supported: boolean;
  online: boolean;
  connection: ConnectionStatus['connectionType'];
  allowCellular: boolean;
  saved: Record<string, SavedItem>;
  pending: PendingItem[];
  active: { id: string; bytes: number; total: number } | null;
  /** Downloads are waiting for Wi-Fi (on cellular with cellular off). */
  waitingForWifi: boolean;
  lastError: string;
}

const INDEX_KEY = 'offline.index.v1';
const PENDING_KEY = 'offline.pending.v1';
const CELLULAR_KEY = 'offline.cellular.v1';
const FOLDER = 'offline';
/** Average size of a saved song, from the 90-song catalog (882 MB). */
export const AVERAGE_SONG_BYTES = 9_800_000;

export const songId = (key: string) => `song:${key}`;
export const adId = (id: string) => `ad:${id}`;

const fileName = (id: string, url: string) => {
  const ext = /\.(mp3|m4a|aac|mp4|mov|webm|wav)(?:[?#]|$)/i.exec(url)?.[1]?.toLowerCase() ?? 'mp3';
  return `${id.replace(/[^a-z0-9_-]+/gi, '_').slice(0, 120)}.${ext}`;
};

export function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  if (bytes > 0) return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
  return '0 MB';
}

type Listener = () => void;

class OfflineStore {
  private state: OfflineState = {
    supported: Capacitor.isNativePlatform(),
    online: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
    connection: 'unknown',
    allowCellular: false,
    saved: {},
    pending: [],
    active: null,
    waitingForWifi: false,
    lastError: ''
  };
  private uris: Record<string, string> = {};
  private listeners = new Set<Listener>();
  private started: Promise<void> | null = null;
  private running = false;
  private onlineListeners = new Set<() => void>();

  get snapshot(): OfflineState {
    return this.state;
  }

  subscribe = (listener: Listener) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.state;

  /** Called when the phone comes back online (send queued plays, refresh ads). */
  onOnline(listener: () => void): () => void {
    this.onlineListeners.add(listener);
    return () => this.onlineListeners.delete(listener);
  }

  start(): Promise<void> {
    if (!this.started) this.started = this.init();
    return this.started;
  }

  private async init(): Promise<void> {
    try {
      const status = await Network.getStatus();
      this.applyNetwork(status);
      await Network.addListener('networkStatusChange', (s) => this.applyNetwork(s));
    } catch {
      /* assume online */
    }
    if (!this.state.supported) return;
    try {
      const [index, pending, cellular] = await Promise.all([
        Preferences.get({ key: INDEX_KEY }),
        Preferences.get({ key: PENDING_KEY }),
        Preferences.get({ key: CELLULAR_KEY })
      ]);
      const saved = JSON.parse(index.value || '{}') as Record<string, SavedItem>;
      // Keep only files that are still there.
      const kept: Record<string, SavedItem> = {};
      await Promise.all(
        Object.values(saved).map(async (item) => {
          try {
            await Filesystem.stat({ directory: Directory.LibraryNoCloud, path: item.path });
            kept[item.id] = item;
            this.uris[item.id] = (await Filesystem.getUri({ directory: Directory.LibraryNoCloud, path: item.path })).uri;
          } catch {
            /* gone */
          }
        })
      );
      const queued = JSON.parse(pending.value || '[]') as PendingItem[];
      this.set({
        saved: kept,
        pending: Array.isArray(queued) ? queued.filter((p) => !kept[p.id]) : [],
        allowCellular: cellular.value === 'true'
      });
      await this.persist();
      void this.run();
    } catch {
      /* start empty */
    }
  }

  private applyNetwork(status: ConnectionStatus): void {
    const wasOnline = this.state.online;
    this.set({ online: status.connected, connection: status.connectionType });
    if (status.connected && !wasOnline) for (const l of this.onlineListeners) l();
    void this.run();
  }

  isSaved(id: string): boolean {
    return Boolean(this.state.saved[id]);
  }

  isPending(id: string): boolean {
    return this.state.active?.id === id || this.state.pending.some((p) => p.id === id);
  }

  /** file:// URL for the native player, or null. */
  localUrl(id: string): string | null {
    return this.state.saved[id] ? this.uris[id] ?? null : null;
  }

  /** URL the web view can load (for ad videos), or null. */
  webUrl(id: string): string | null {
    const uri = this.localUrl(id);
    return uri ? Capacitor.convertFileSrc(uri) : null;
  }

  bytesUsed(prefix = ''): number {
    return Object.values(this.state.saved)
      .filter((s) => s.id.startsWith(prefix))
      .reduce((n, s) => n + s.bytes, 0);
  }

  /** Queue items for download (already saved or queued ones are skipped). */
  enqueue(items: PendingItem[]): void {
    if (!this.state.supported) return;
    const fresh = items.filter((i) => i.url && !this.isSaved(i.id) && !this.isPending(i.id));
    if (!fresh.length) return;
    this.set({ pending: [...this.state.pending, ...fresh], lastError: '' });
    void this.persist();
    void this.run();
  }

  /** Stop downloads that haven't finished. */
  cancelPending(prefix = ''): void {
    this.set({ pending: this.state.pending.filter((p) => !p.id.startsWith(prefix)) });
    void this.persist();
  }

  async remove(ids: string[]): Promise<void> {
    const saved = { ...this.state.saved };
    for (const id of ids) {
      const item = saved[id];
      delete saved[id];
      delete this.uris[id];
      if (item) await Filesystem.deleteFile({ directory: Directory.LibraryNoCloud, path: item.path }).catch(() => undefined);
    }
    this.set({ saved, pending: this.state.pending.filter((p) => !ids.includes(p.id)) });
    await this.persist();
  }

  async removeAll(): Promise<void> {
    this.set({ pending: [] });
    await this.remove(Object.keys(this.state.saved));
  }

  setAllowCellular(allow: boolean): void {
    this.set({ allowCellular: allow });
    void Preferences.set({ key: CELLULAR_KEY, value: String(allow) }).catch(() => undefined);
    void this.run();
  }

  private canDownload(): boolean {
    if (!this.state.online) return false;
    const onCellular = this.state.connection === 'cellular';
    this.set({ waitingForWifi: onCellular && !this.state.allowCellular && this.state.pending.length > 0 });
    return !(onCellular && !this.state.allowCellular);
  }

  private async run(): Promise<void> {
    if (this.running || !this.state.supported) return;
    this.running = true;
    let progressHandle: { remove: () => Promise<void> } | null = null;
    try {
      progressHandle = await FileTransfer.addListener('progress', (p) => {
        const active = this.state.active;
        if (active && p.type === 'download') this.set({ active: { ...active, bytes: p.bytes, total: p.lengthComputable ? p.contentLength : active.total } });
      });
      await Filesystem.mkdir({ directory: Directory.LibraryNoCloud, path: FOLDER, recursive: true }).catch(() => undefined);
      while (this.state.pending.length && this.canDownload()) {
        const item = this.state.pending[0];
        const path = `${FOLDER}/${fileName(item.id, item.url)}`;
        this.set({ active: { id: item.id, bytes: 0, total: 0 } });
        try {
          const { uri } = await Filesystem.getUri({ directory: Directory.LibraryNoCloud, path });
          await FileTransfer.downloadFile({ url: item.url, path: uri, progress: true });
          const info = await Filesystem.stat({ directory: Directory.LibraryNoCloud, path });
          this.uris[item.id] = uri;
          this.set({
            saved: { ...this.state.saved, [item.id]: { ...item, path, bytes: Number(info.size) || 0, savedAt: new Date().toISOString() } },
            pending: this.state.pending.filter((p) => p.id !== item.id),
            active: null
          });
          await this.persist();
        } catch (error) {
          await Filesystem.deleteFile({ directory: Directory.LibraryNoCloud, path }).catch(() => undefined);
          this.set({ active: null });
          if (!this.state.online) break; // lost signal: resume when back
          const message = String((error as { message?: string })?.message || error);
          const full = /space|ENOSPC|full|quota/i.test(message);
          this.set({
            // Out of space stops everything; any other failure drops just this one.
            pending: full ? [] : this.state.pending.filter((p) => p.id !== item.id),
            lastError: full ? 'Your phone is out of space. Remove some downloads or free up storage.' : `Couldn't save "${item.title}".`
          });
          await this.persist();
        }
      }
    } finally {
      this.set({ active: null });
      await progressHandle?.remove().catch(() => undefined);
      this.running = false;
      if (this.state.pending.length && this.canDownload()) void this.run();
    }
  }

  private async persist(): Promise<void> {
    await Promise.all([
      Preferences.set({ key: INDEX_KEY, value: JSON.stringify(this.state.saved) }),
      Preferences.set({ key: PENDING_KEY, value: JSON.stringify(this.state.pending) })
    ]).catch(() => undefined);
  }

  private set(patch: Partial<OfflineState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }
}

export const offline = new OfflineStore();
