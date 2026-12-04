import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { FileTransfer } from '@capacitor/file-transfer';
import { Preferences } from '@capacitor/preferences';
import { offline } from './offline';

/**
 * Song artwork kept on the phone. The server's covers are 2048 px PNGs (several MB each); the first time a cover is
 * needed the app downloads it once, shrinks it to a 1024 px JPEG and keeps that in its private storage for good.
 * A changed cover gets a new address on the server, so a saved copy never goes stale. On Wi-Fi the whole catalog's
 * covers are fetched in the background, so they show at once everywhere. The browser preview just uses the web copies.
 */
const INDEX_KEY = 'art.index.v1';
const FOLDER = 'art';
export const ART_MAX_PX = 1024;
const PARALLEL = 2;

/** A short stable file name for a cover address. */
export function artFileName(url: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0;
  for (let i = 0; i < url.length; i += 1) {
    const c = url.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = (Math.imul(h2, 31) + c) >>> 0;
  }
  return `${h1.toString(36)}${h2.toString(36)}.jpg`;
}

/** Size to shrink a w×h image to so its longest side is at most `max` (never enlarged). */
export function fitWithin(w: number, h: number, max = ART_MAX_PX): { w: number; h: number } {
  if (!w || !h) return { w: max, h: max };
  const s = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}

type Listener = () => void;

class ArtCache {
  private index: Record<string, string> = {};
  /** url -> URL the web view can show, for covers saved on this phone. */
  private local = new Map<string, string>();
  private queue: string[] = [];
  private busy = new Set<string>();
  private failed = new Set<string>();
  private listeners = new Set<Listener>();
  private version = 0;
  private ready: Promise<void> | null = null;
  private background: string[] = [];
  readonly supported = Capacitor.isNativePlatform();

  subscribe = (l: Listener) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };

  getVersion = () => this.version;

  /** The address to show for a cover: the saved copy when there is one, otherwise the web address. */
  src(url: string): string {
    return (url && this.local.get(url)) || url;
  }

  start(): Promise<void> {
    if (!this.supported) return Promise.resolve();
    if (!this.ready) this.ready = this.init();
    return this.ready;
  }

  private async init(): Promise<void> {
    try {
      const { value } = await Preferences.get({ key: INDEX_KEY });
      const index = JSON.parse(value || '{}') as Record<string, string>;
      await Filesystem.mkdir({ directory: Directory.LibraryNoCloud, path: FOLDER, recursive: true }).catch(() => undefined);
      const { files } = await Filesystem.readdir({ directory: Directory.LibraryNoCloud, path: FOLDER }).catch(() => ({ files: [] as { name: string }[] }));
      const present = new Set(files.map((f) => f.name));
      for (const [url, name] of Object.entries(index)) {
        if (!present.has(name)) continue;
        this.index[url] = name;
        const { uri } = await Filesystem.getUri({ directory: Directory.LibraryNoCloud, path: `${FOLDER}/${name}` });
        this.local.set(url, Capacitor.convertFileSrc(uri));
      }
      this.changed();
    } catch {
      /* start empty */
    }
    offline.subscribe(() => this.pump());
  }

  /** A cover is on screen (or about to be): save it, ahead of the background ones. */
  want(url: string): void {
    if (!this.supported || !url || this.local.has(url) || this.busy.has(url) || this.failed.has(url)) return;
    this.queue = [url, ...this.queue.filter((u) => u !== url)];
    void this.start().then(() => this.pump());
  }

  /** Every cover in the catalog, saved quietly while on Wi-Fi. */
  prefetch(urls: string[]): void {
    if (!this.supported) return;
    this.background = [...new Set(urls.filter(Boolean))];
    void this.start().then(() => this.pump());
  }

  private next(): string | undefined {
    const skip = (u: string) => this.local.has(u) || this.busy.has(u) || this.failed.has(u);
    this.queue = this.queue.filter((u) => !skip(u));
    if (this.queue.length) return this.queue.shift();
    const snap = offline.snapshot;
    if (!snap.online || snap.connection !== 'wifi') return undefined;
    this.background = this.background.filter((u) => !skip(u));
    return this.background.shift();
  }

  private pump(): void {
    if (!offline.snapshot.online) return;
    while (this.busy.size < PARALLEL) {
      const url = this.next();
      if (!url) return;
      this.busy.add(url);
      void this.save(url).finally(() => {
        this.busy.delete(url);
        this.pump();
      });
    }
  }

  private async save(url: string): Promise<void> {
    const name = artFileName(url);
    const path = `${FOLDER}/${name}`;
    const fullPath = `${FOLDER}/full-${name.replace(/\.jpg$/, '')}`;
    try {
      const { uri: fullUri } = await Filesystem.getUri({ directory: Directory.LibraryNoCloud, path: fullPath });
      await FileTransfer.downloadFile({ url, path: fullUri });
      let kept = path;
      try {
        await this.shrink(Capacitor.convertFileSrc(fullUri), path);
        await Filesystem.deleteFile({ directory: Directory.LibraryNoCloud, path: fullPath }).catch(() => undefined);
      } catch {
        kept = fullPath; // couldn't shrink it: keep the full one, still better than downloading it again
      }
      const { uri } = await Filesystem.getUri({ directory: Directory.LibraryNoCloud, path: kept });
      this.index[url] = kept.slice(FOLDER.length + 1);
      this.local.set(url, Capacitor.convertFileSrc(uri));
      await Preferences.set({ key: INDEX_KEY, value: JSON.stringify(this.index) }).catch(() => undefined);
      this.changed();
    } catch {
      this.failed.add(url); // try again next time the app opens
      await Filesystem.deleteFile({ directory: Directory.LibraryNoCloud, path: fullPath }).catch(() => undefined);
    }
  }

  private async shrink(src: string, path: string): Promise<void> {
    const img = new Image();
    img.src = src;
    await img.decode();
    const { w, h } = fitWithin(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no canvas');
    ctx.fillStyle = '#0b0b0d';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const data = canvas.toDataURL('image/jpeg', 0.86).split(',')[1];
    if (!data) throw new Error('no image');
    await Filesystem.writeFile({ directory: Directory.LibraryNoCloud, path, data });
  }

  /** Remove saved covers the catalog no longer uses. */
  async prune(keep: string[]): Promise<void> {
    if (!this.supported) return;
    await this.start();
    const wanted = new Set(keep);
    const gone = Object.keys(this.index).filter((u) => !wanted.has(u));
    if (!gone.length) return;
    for (const url of gone) {
      const name = this.index[url];
      delete this.index[url];
      this.local.delete(url);
      await Filesystem.deleteFile({ directory: Directory.LibraryNoCloud, path: `${FOLDER}/${name}` }).catch(() => undefined);
    }
    await Preferences.set({ key: INDEX_KEY, value: JSON.stringify(this.index) }).catch(() => undefined);
    this.changed();
  }

  private changed(): void {
    this.version += 1;
    for (const l of this.listeners) l();
  }
}

export const artCache = new ArtCache();
