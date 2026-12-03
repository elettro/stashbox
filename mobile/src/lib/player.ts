import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import {
  Playlist,
  RmxAudioStatusMessage,
  type AudioTrack,
  type OnStatusCallbackUpdateData,
  type OnStatusTrackChangedData
} from '@dwbn/capacitor-plugin-playlist';
import type { Song } from './catalog';
import { PlayTracker, postTrackEvent, type TrackEvent } from './tracker';
import { account } from './account';

export type PlaybackStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

export interface PlayerState {
  queue: Song[];
  index: number;
  status: PlaybackStatus;
  position: number;
  duration: number;
  error: string;
}

type Listener = (state: PlayerState) => void;

function toTrack(song: Song): AudioTrack {
  return {
    trackId: song.key,
    assetUrl: song.streamUrl,
    title: song.title,
    artist: song.artist,
    album: song.album,
    albumArt: song.artwork || undefined,
    isStream: false
  };
}

/**
 * The app's single audio player. Playback runs natively through the playlist
 * plugin (AVQueuePlayer on iOS, Media3 on Android), so it keeps going and moves
 * to the next song with the screen locked, and shows lock-screen controls.
 */
class Player {
  private state: PlayerState = { queue: [], index: -1, status: 'idle', position: 0, duration: 0, error: '' };
  private listeners = new Set<Listener>();
  private ready: Promise<void> | null = null;
  private tracker = new PlayTracker(async (event: TrackEvent) => {
    void account.recordPlay({ key: event.song_key, title: event.display_title || '', artist: event.artist || '' }, event.seconds_played);
    await postTrackEvent(event);
  }, Capacitor.getPlatform());

  get snapshot(): PlayerState {
    return this.state;
  }

  get current(): Song | null {
    return this.state.queue[this.state.index] ?? null;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  /** Replace the queue and start playing at `startIndex`. */
  async playQueue(songs: Song[], startIndex = 0): Promise<void> {
    if (!songs.length) return;
    await this.init();
    const index = Math.min(Math.max(startIndex, 0), songs.length - 1);
    this.set({ queue: songs, index, status: 'loading', position: 0, duration: 0, error: '' });
    this.tracker.trackChanged(songs[index]);
    await Playlist.setPlaylistItems({
      items: songs.map(toTrack),
      options: { playFromId: songs[index].key, retainPosition: false, startPaused: false }
    });
    await Playlist.playTrackById({ id: songs[index].key });
  }

  async toggle(): Promise<void> {
    if (!this.current) return;
    if (this.state.status === 'playing' || this.state.status === 'loading') await Playlist.pause();
    else await Playlist.play();
  }

  async next(): Promise<void> {
    if (this.state.index < this.state.queue.length - 1) await Playlist.skipForward();
  }

  async previous(): Promise<void> {
    if (this.state.position > 3 || this.state.index === 0) await Playlist.seekTo({ position: 0 });
    else await Playlist.skipBack();
  }

  async seek(seconds: number): Promise<void> {
    await Playlist.seekTo({ position: Math.max(0, seconds) });
    this.set({ position: seconds });
  }

  private init(): Promise<void> {
    if (!this.ready) {
      this.ready = (async () => {
        await Playlist.setOptions({ verbose: false, resetStreamOnPause: false });
        await Playlist.initialize();
        await Playlist.addListener('status', ({ status }) => this.onStatus(status.msgType, status.trackId, status.value));
        App.addListener('appStateChange', ({ isActive }) => {
          if (isActive) this.tracker.tick();
        });
      })();
    }
    return this.ready;
  }

  private onStatus(type: RmxAudioStatusMessage, trackId: string, value: unknown): void {
    const update = value as Partial<OnStatusCallbackUpdateData>;
    switch (type) {
      case RmxAudioStatusMessage.RMXSTATUS_TRACK_CHANGED: {
        const data = value as OnStatusTrackChangedData;
        const index = data?.currentItem?.trackId
          ? this.state.queue.findIndex((s) => s.key === data.currentItem.trackId)
          : data?.currentIndex ?? -1;
        this.tracker.trackChanged(this.state.queue[index] ?? null);
        this.set({ index, position: 0, duration: 0 });
        break;
      }
      case RmxAudioStatusMessage.RMXSTATUS_LOADING:
      case RmxAudioStatusMessage.RMXSTATUS_STALLED:
        this.set({ status: 'loading' });
        break;
      case RmxAudioStatusMessage.RMXSTATUS_PLAYING:
        this.tracker.playing();
        this.set({ status: 'playing', error: '' });
        break;
      case RmxAudioStatusMessage.RMXSTATUS_PAUSE:
      case RmxAudioStatusMessage.RMXSTATUS_STOPPED:
        this.tracker.paused();
        this.set({ status: 'paused' });
        break;
      case RmxAudioStatusMessage.RMXSTATUS_PLAYLIST_COMPLETED:
        this.tracker.paused();
        this.set({ status: 'paused', position: 0 });
        break;
      case RmxAudioStatusMessage.RMXSTATUS_PLAYBACK_POSITION:
      case RmxAudioStatusMessage.RMXSTATUS_DURATION:
      case RmxAudioStatusMessage.RMXSTATUS_SEEK:
        this.tracker.tick();
        if (trackId === this.current?.key) {
          this.set({
            position: Number(update.currentPosition) || 0,
            duration: Number(update.duration) || this.state.duration
          });
        }
        break;
      case RmxAudioStatusMessage.RMXSTATUS_ERROR:
        this.tracker.paused();
        this.set({ status: 'error', error: String((value as { message?: string })?.message || 'Playback failed') });
        break;
      default:
        break;
    }
  }

  private set(patch: Partial<PlayerState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener(this.state);
  }
}

export const player = new Player();
