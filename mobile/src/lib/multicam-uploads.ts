import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Uploader, type UploadEvent } from '@capgo/capacitor-uploader';
import { multicam, MultiCamError, type ShowRef, type McUploadTarget } from './multicam';

/**
 * Multi-Cam uploads that keep going with the phone locked or the app closed.
 *
 * Each clip is copied into the app's Library folder (camera-roll picks and
 * recordings both start in temporary folders iOS may clear), then sent as one
 * signed PUT through the native background uploader (an iOS background
 * URLSession). A failed send asks Elettro OS for a fresh URL and tries again;
 * after a few failures the clip waits for the person to tap Retry. The queue is
 * saved, so it picks up again when the app next opens.
 */

const QUEUE_KEY = 'multicam.uploads.v1';
export const MAX_AUTO_ATTEMPTS = 4;
/** An upload that has said nothing for this long after the app reopens is checked and, if missing, sent again. */
export const STALE_UPLOAD_MS = 10 * 60 * 1000;

export type UploadStatus = 'queued' | 'uploading' | 'finishing' | 'done' | 'failed';

export interface QueuedClip {
  key: string;
  show: ShowRef;
  showTitle: string;
  songId: string;
  songTitle: string;
  contributor: string;
  angle: string;
  recordedLive: boolean;
  /** file:// URI of our own copy in Library/multicam. */
  fileUri: string;
  /** Path of that copy relative to Directory.Library, for deleting it. */
  localPath: string;
  filename: string;
  size: number;
  contentType: string;
  clipId: string | null;
  uploadId: string | null;
  status: UploadStatus;
  percent: number;
  attempts: number;
  error: string;
  createdAt: number;
  updatedAt: number;
}

export type NewClip = Pick<QueuedClip, 'show' | 'showTitle' | 'songId' | 'songTitle' | 'contributor' | 'angle' | 'recordedLive'> & {
  /** Where the picker or the camera left the file. */
  sourcePath: string;
  /** The file's own name, for the extension (IMG_4821.MOV). */
  name: string;
  size?: number;
  contentType?: string;
};

export function contentTypeFor(name: string, given = ''): string {
  if (/^video\//.test(given)) return given;
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  return ext === 'mov' ? 'video/quicktime' : ext === 'webm' ? 'video/webm' : ext === 'm4v' ? 'video/x-m4v' : 'video/mp4';
}

export function extensionFor(name: string): string {
  const ext = /\.([a-z0-9]{2,4})$/i.exec(name)?.[1]?.toLowerCase();
  return ext && ['mp4', 'mov', 'm4v', 'webm'].includes(ext) ? ext : 'mp4';
}

/** What to do with a saved clip when the app opens. */
export function resumeAction(clip: QueuedClip, now = Date.now()): 'send' | 'check' | 'wait' | 'none' {
  if (clip.status === 'queued') return 'send';
  if (clip.status === 'finishing') return 'check';
  if (clip.status === 'uploading') return now - clip.updatedAt > STALE_UPLOAD_MS ? 'check' : 'wait';
  return 'none';
}

/** The clips the screen shows: newest first, finished ones from the last two days. */
export function visibleClips(clips: QueuedClip[], now = Date.now()): QueuedClip[] {
  return clips
    .filter((c) => c.status !== 'done' || now - c.updatedAt < 2 * 86400 * 1000)
    .sort((a, b) => b.createdAt - a.createdAt);
}

class UploadQueue {
  private clips: QueuedClip[] = [];
  private listeners = new Set<() => void>();
  private started = false;
  private snapshotCache: QueuedClip[] = [];

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  snapshot = () => this.snapshotCache;

  private emit() {
    this.snapshotCache = visibleClips(this.clips);
    for (const l of this.listeners) l();
  }

  private async save() {
    this.emit();
    try {
      await Preferences.set({ key: QUEUE_KEY, value: JSON.stringify(this.clips) });
    } catch {
      // The queue still runs this session; it just won't survive a restart.
    }
  }

  private patch(key: string, change: Partial<QueuedClip>, persist = true) {
    this.clips = this.clips.map((c) => (c.key === key ? { ...c, ...change, updatedAt: Date.now() } : c));
    if (persist) void this.save();
    else this.emit();
  }

  private find(key: string) {
    return this.clips.find((c) => c.key === key);
  }

  /** Load the saved queue and listen for the native uploader. Safe to call more than once. */
  async start(): Promise<void> {
    if (this.started || !Capacitor.isNativePlatform()) return;
    this.started = true;
    try {
      const { value } = await Preferences.get({ key: QUEUE_KEY });
      this.clips = value ? (JSON.parse(value) as QueuedClip[]) : [];
    } catch {
      this.clips = [];
    }
    this.emit();
    await Uploader.addListener('events', (event) => void this.onEvent(event));
    for (const clip of this.clips) {
      const action = resumeAction(clip);
      if (action === 'send') void this.send(clip.key);
      if (action === 'check') void this.finish(clip.key, true);
    }
  }

  /** Copy the file into our folder, save it to the queue and start sending. */
  async add(clip: NewClip): Promise<void> {
    await this.start();
    const key = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const ext = extensionFor(clip.name);
    const localPath = `multicam/${key}.${ext}`;
    await Filesystem.mkdir({ path: 'multicam', directory: Directory.Library, recursive: true }).catch(() => undefined);
    await Filesystem.copy({ from: clip.sourcePath, to: localPath, toDirectory: Directory.Library });
    const { uri } = await Filesystem.getUri({ path: localPath, directory: Directory.Library });
    const size = clip.size || (await Filesystem.stat({ path: localPath, directory: Directory.Library })).size;
    const now = Date.now();
    this.clips.push({
      key, show: clip.show, showTitle: clip.showTitle, songId: clip.songId, songTitle: clip.songTitle,
      contributor: clip.contributor, angle: clip.angle, recordedLive: clip.recordedLive,
      fileUri: uri, localPath, filename: `${key}.${ext}`, size, contentType: contentTypeFor(clip.name, clip.contentType),
      clipId: null, uploadId: null, status: 'queued', percent: 0, attempts: 0, error: '', createdAt: now, updatedAt: now
    });
    await this.save();
    void this.send(key);
  }

  /** Ask Elettro OS where to put it (a new clip, or a fresh URL for a retry) and hand it to the native uploader. */
  async send(key: string): Promise<void> {
    const clip = this.find(key);
    if (!clip || clip.status === 'done') return;
    this.patch(key, { status: 'uploading', error: '', percent: 0, attempts: clip.attempts + 1 });
    try {
      let target: McUploadTarget;
      if (clip.clipId) {
        target = await multicam.retryUpload(clip.show, clip.clipId);
      } else {
        target = await multicam.startUpload(clip.show, {
          songId: clip.songId, contributor: clip.contributor, angle: clip.angle,
          filename: clip.filename, size: clip.size, contentType: clip.contentType, recordedLive: clip.recordedLive
        });
      }
      const { id } = await Uploader.startUpload({
        filePath: clip.fileUri,
        serverUrl: target.url,
        method: 'PUT',
        uploadType: 'binary',
        headers: target.headers,
        mimeType: clip.contentType,
        maxRetries: 2,
        notificationTitle: `Sending your ${clip.songTitle} clip`
      });
      this.patch(key, { clipId: target.clipId, uploadId: id });
    } catch (error) {
      // 409 on a retry: the clip already arrived (or was cancelled); let finish() sort it out.
      if (error instanceof MultiCamError && error.status === 409 && clip.clipId) return this.finish(key, false);
      this.fail(key, error);
    }
  }

  private fail(key: string, error: unknown) {
    const clip = this.find(key);
    if (!clip) return;
    const message = error instanceof Error ? error.message : String(error || 'Upload failed');
    // Refusals (blocked, closed show, bad file) won't fix themselves; network trouble usually does.
    const permanent = error instanceof MultiCamError && [400, 403, 404, 410].includes(error.status);
    if (!permanent && clip.attempts < MAX_AUTO_ATTEMPTS) {
      this.patch(key, { status: 'queued', error: message });
      setTimeout(() => void this.send(key), 5000 * clip.attempts);
      return;
    }
    this.patch(key, { status: 'failed', error: message });
  }

  private async onEvent(event: UploadEvent) {
    const clip = this.clips.find((c) => c.uploadId === event.id);
    if (clip) {
      if (event.name === 'uploading') this.patch(clip.key, { percent: Math.round(event.payload.percent ?? 0) }, false);
      if (event.name === 'completed') {
        const code = event.payload.statusCode ?? 200;
        if (code >= 200 && code < 300) await this.finish(clip.key, false);
        else this.fail(clip.key, new Error(`Upload refused (HTTP ${code})`));
      }
      if (event.name === 'failed') this.fail(clip.key, new Error(event.payload.error || 'Upload failed'));
    }
    if (event.eventId) await Uploader.acknowledgeEvent({ eventId: event.eventId }).catch(() => undefined);
  }

  /** Tell Elettro OS the file is in. With `resend`, a clip that never arrived is sent again. */
  private async finish(key: string, resend: boolean): Promise<void> {
    const clip = this.find(key);
    if (!clip) return;
    if (!clip.clipId) return void this.send(key);
    this.patch(key, { status: 'finishing', percent: 100 });
    try {
      await multicam.completeUpload(clip.show, clip.clipId);
      this.patch(key, { status: 'done', error: '' });
      await Filesystem.deleteFile({ path: clip.localPath, directory: Directory.Library }).catch(() => undefined);
    } catch (error) {
      if (error instanceof MultiCamError && error.status === 409 && /arrived|size/i.test(error.message)) {
        if (resend) return this.send(key);
        return this.fail(key, error);
      }
      this.fail(key, error);
    }
  }

  /** Try a failed clip again (fresh attempts). */
  retry(key: string) {
    this.patch(key, { attempts: 0 });
    void this.send(key);
  }

  /** Stop sending a clip and forget it. */
  async remove(key: string) {
    const clip = this.find(key);
    if (!clip) return;
    if (clip.uploadId) await Uploader.removeUpload({ id: clip.uploadId }).catch(() => undefined);
    if (clip.clipId && clip.status !== 'done') await multicam.abortUpload(clip.show, clip.clipId).catch(() => undefined);
    await Filesystem.deleteFile({ path: clip.localPath, directory: Directory.Library }).catch(() => undefined);
    this.clips = this.clips.filter((c) => c.key !== key);
    await this.save();
  }
}

export const uploads = new UploadQueue();
