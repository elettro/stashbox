import { Capacitor } from '@capacitor/core';
import { analytics, songParams } from './analytics';
import { resumeStep, type ResumeSeek } from './resume';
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
import { AdBreaks, type Ad, type AdEvent } from './ads';
import { adId, offline, songId } from './offline';
import { outbox } from './outbox';

export type PlaybackStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

export interface AdPlaying {
  ad: Ad;
  /** 1-based position in this break. */
  number: number;
  total: number;
  position: number;
  duration: number;
}

export interface PlayerState {
  queue: Song[];
  /** The ad playing now (an ad break between songs), or null. */
  ad: AdPlaying | null;
  index: number;
  status: PlaybackStatus;
  position: number;
  duration: number;
  error: string;
}

type Listener = (state: PlayerState) => void;

const AD_PREFIX = 'ad~';
const isAdId = (id: string | undefined) => Boolean(id && id.startsWith(AD_PREFIX));

function adTrack(ad: Ad, id: string): AudioTrack {
  return { trackId: id, assetUrl: offline.localUrl(adId(ad.id)) ?? ad.mediaUrl, title: ad.title, artist: 'Sponsored · Stashbox Radio', album: 'Stashbox Radio', albumArt: ad.posterUrl || undefined, isStream: false };
}

interface PlannedBreak {
  /** The song the break follows. */
  after: string;
  ids: string[];
  ads: Ad[];
}

function toTrack(song: Song): AudioTrack {
  return {
    trackId: song.key,
    // A saved copy plays with no signal (and saves data).
    assetUrl: offline.localUrl(songId(song.key)) ?? song.streamUrl,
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
  private state: PlayerState = { queue: [], ad: null, index: -1, status: 'idle', position: 0, duration: 0, error: '' };
  readonly ads = new AdBreaks(undefined, undefined, Capacitor.isNativePlatform() ? `mobile_app_${Capacitor.getPlatform()}` : 'mobile_app_preview');
  /** Track ids in the native playlist, in order (songs plus any ad break). */
  private items: string[] = [];
  private planned: PlannedBreak | null = null;
  private currentId = '';
  /** Set by our own Next/Back/new queue, so that change doesn't count as a song finishing. */
  private userMove = false;
  private adSeq = 0;
  /** Songs played before this one, newest last (for "go back to the last song played"). */
  private history: string[] = [];
  private lastSong = '';
  private goingBack = false;

  constructor() {
    this.ads.isSaved = (id) => offline.isSaved(adId(id));
    offline.onOnline(() => {
      void outbox.flush();
      void this.ads.refresh(true);
    });
  }
  private listeners = new Set<Listener>();
  private ready: Promise<void> | null = null;
  private tracker = new PlayTracker(async (event: TrackEvent) => {
    analytics.event('song_play', songParams({ key: event.song_key, title: event.display_title, artist: event.artist }));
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
  /** Where to jump once the first song starts (a song handed over from the AR scanner keeps its place). */
  private pendingSeek: ResumeSeek | null = null;

  async playQueue(allSongs: Song[], startIndex = 0, startAt = 0): Promise<void> {
    if (!allSongs.length) return;
    let songs = allSongs;
    let start = allSongs[Math.min(Math.max(startIndex, 0), allSongs.length - 1)];
    if (!offline.snapshot.online) {
      // No signal: play only what's saved on the phone.
      songs = allSongs.filter((s) => offline.isSaved(songId(s.key)));
      if (!songs.length || !songs.includes(start)) {
        this.set({ error: songs.length ? `"${start.title}" isn't saved on this phone. Connect to play it.` : "You're offline. Save songs in Library > Downloads to play them without a signal." });
        if (!songs.length) return;
        start = songs[0];
      }
    }
    startIndex = songs.indexOf(start);
    await this.init();
    const index = Math.min(Math.max(startIndex, 0), songs.length - 1);
    this.set({ queue: songs, ad: null, index, status: 'loading', position: 0, duration: 0, error: '' });
    this.tracker.trackChanged(songs[index]);
    this.noteSong(songs[index].key);
    this.planned = null;
    this.userMove = true;
    this.items = songs.map((s) => s.key);
    this.pendingSeek = startAt > 1 && songs[index] === start ? { key: start.key, at: startAt, tries: 0, last: 0 } : null;
    await Playlist.setPlaylistItems({
      items: songs.map(toTrack),
      options: { playFromId: songs[index].key, retainPosition: false, startPaused: false }
    });
    await Playlist.playTrackById({ id: songs[index].key });
    if (this.currentId !== songs[index].key) {
      this.currentId = songs[index].key;
      this.userMove = false;
    }
    void this.planBreak(songs[index]).catch(() => undefined);
  }

  clearError(): void {
    if (this.state.error && this.state.status !== 'error') this.set({ error: '' });
  }

  async toggle(): Promise<void> {
    if (!this.current) return;
    if (this.state.status === 'playing' || this.state.status === 'loading') await Playlist.pause();
    else await Playlist.play();
  }

  async next(): Promise<void> {
    if (this.state.ad) return this.skipAd();
    if (this.state.index >= this.state.queue.length - 1) return;
    // Tapping Next skips the song and its break; only songs that end on their own get one (as on the web).
    await this.dropPlannedBreak();
    this.userMove = true;
    await Playlist.skipForward();
  }

  async previous(): Promise<void> {
    if (this.state.ad) return;
    if (this.state.position > 3 || this.state.index === 0) return void (await Playlist.seekTo({ position: 0 }));
    await this.dropPlannedBreak();
    this.userMove = true;
    await Playlist.skipBack();
  }

  /** Jump to a random other song in the queue (swipe up on the art). */
  async shuffle(): Promise<void> {
    if (this.state.ad) return;
    const current = this.current;
    const others = this.state.queue.filter((s) => s.key !== current?.key);
    if (!others.length) return;
    await this.jumpTo(others[Math.floor(Math.random() * others.length)].key);
  }

  /** Go back to the song played before this one, even after a shuffle (swipe right on the art). */
  async lastPlayed(): Promise<void> {
    if (this.state.ad) return;
    const current = this.current?.key;
    while (this.history.length) {
      const key = this.history.pop()!;
      if (key !== current && this.state.queue.some((s) => s.key === key)) {
        this.goingBack = true;
        return this.jumpTo(key);
      }
    }
    return this.previous();
  }

  private async jumpTo(key: string): Promise<void> {
    await this.dropPlannedBreak();
    this.userMove = true;
    await Playlist.playTrackById({ id: key });
  }

  private noteSong(key: string): void {
    if (this.lastSong && this.lastSong !== key && !this.goingBack) {
      this.history.push(this.lastSong);
      if (this.history.length > 100) this.history.shift();
    }
    this.goingBack = false;
    this.lastSong = key;
  }

  /** Skip the ad playing now, if the admin allows it yet. */
  async skipAd(): Promise<void> {
    const playing = this.state.ad;
    if (!playing || !playing.ad.skipEnabled || playing.position < playing.ad.skipAfterSeconds) return;
    this.adEvent(playing.ad, 'ad_skip');
    this.userMove = true;
    await Playlist.skipForward();
  }

  /** The listener tapped the ad's link. */
  adClicked(ad: Ad): void {
    this.ads.track(ad, 'ad_click');
  }

  private adEvent(ad: Ad, event: AdEvent): void {
    this.ads.track(ad, event);
  }

  /** Before a song starts: queue the ad break owed when it ends, right after it. */
  private async planBreak(song: Song): Promise<void> {
    if (this.planned?.after === song.key) return;
    await this.ads.refresh();
    if (this.currentId !== song.key || this.planned) return;
    const at = this.items.indexOf(song.key);
    if (at === -1 || at === this.items.length - 1) return; // nothing plays after the last song
    const breakAds = this.ads.breakAfterCurrentSong();
    if (!breakAds.length) return;
    const ids = breakAds.map((ad) => `${AD_PREFIX}${ad.id}~${(this.adSeq += 1)}`);
    this.planned = { after: song.key, ids, ads: breakAds };
    for (let i = 0; i < ids.length; i += 1) {
      this.items.splice(at + 1 + i, 0, ids[i]);
      await Playlist.addItem({ item: adTrack(breakAds[i], ids[i]), index: at + 1 + i });
    }
  }

  private async dropPlannedBreak(): Promise<void> {
    const planned = this.planned;
    this.planned = null;
    if (!planned) return;
    await this.removeItems(planned.ids);
  }

  private async removeItems(ids: string[]): Promise<void> {
    const present = ids.filter((id) => this.items.includes(id));
    if (!present.length) return;
    this.items = this.items.filter((id) => !present.includes(id));
    await Playlist.removeItems({ items: present.map((id) => ({ id })) }).catch(() => undefined);
  }

  private onTrackChanged(nextId: string, fallbackIndex: number): void {
    const prevId = this.currentId;
    if (nextId === prevId && !isAdId(nextId)) {
      this.userMove = false;
      return;
    }
    const natural = !this.userMove;
    this.userMove = false;
    this.currentId = nextId;
    const prevAd = isAdId(prevId) ? this.state.ad : null;
    if (prevAd && natural) this.adEvent(prevAd.ad, 'ad_complete');
    if (prevId && !isAdId(prevId) && natural) this.ads.songCompleted(this.planned?.after === prevId && isAdId(nextId));

    if (isAdId(nextId)) {
      const planned = this.planned;
      const i = planned ? planned.ids.indexOf(nextId) : -1;
      if (!planned || i === -1) {
        // A stale ad item (e.g. from the lock screen's Back button): move on.
        void this.removeItems([nextId]);
        return;
      }
      const ad = planned.ads[i];
      this.tracker.trackChanged(null);
      this.adEvent(ad, 'ad_start');
      this.set({ ad: { ad, number: i + 1, total: planned.ids.length, position: 0, duration: ad.durationSeconds }, position: 0, duration: 0 });
      return;
    }

    // A song: clear a finished break out of the native list.
    if (this.planned && (isAdId(prevId) || this.planned.after !== nextId)) {
      const done = this.planned;
      this.planned = null;
      void this.removeItems(done.ids);
    }
    const index = this.state.queue.findIndex((s) => s.key === nextId);
    const song = this.state.queue[index >= 0 ? index : fallbackIndex] ?? null;
    this.tracker.trackChanged(song);
    if (song) this.noteSong(song.key);
    this.set({ ad: null, index: index >= 0 ? index : fallbackIndex, position: 0, duration: 0 });
    if (song) void this.planBreak(song).catch(() => undefined);
  }

  /**
   * A song handed over from AR carries on from the same moment. The native player can ignore a seek sent before the
   * stream is ready, so the seek is sent again (a few times, spaced out) until the position shows it took.
   */
  private tryResume(trackId: string, position: number, duration: number): void {
    const step = resumeStep(this.pendingSeek, { trackId: trackId || this.currentId, position, duration, now: Date.now() });
    if (step === 'done') this.pendingSeek = null;
    else if (step === 'seek' && this.pendingSeek) {
      this.pendingSeek = { ...this.pendingSeek, tries: this.pendingSeek.tries + 1, last: Date.now() };
      void this.seek(this.pendingSeek.at).catch(() => undefined);
    }
  }

  async seek(seconds: number): Promise<void> {
    if (this.state.ad) return;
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
          if (isActive) {
            this.tracker.tick();
            void this.ads.refresh();
          }
        });
        void this.ads.refresh(true);
      })();
    }
    return this.ready;
  }

  private onStatus(type: RmxAudioStatusMessage, trackId: string, value: unknown): void {
    const update = value as Partial<OnStatusCallbackUpdateData>;
    switch (type) {
      case RmxAudioStatusMessage.RMXSTATUS_TRACK_CHANGED: {
        const data = value as OnStatusTrackChangedData;
        const id = data?.currentItem?.trackId || this.items[data?.currentIndex ?? -1] || '';
        if (id) this.onTrackChanged(id, this.state.index);
        break;
      }
      case RmxAudioStatusMessage.RMXSTATUS_LOADING:
      case RmxAudioStatusMessage.RMXSTATUS_STALLED:
        this.set({ status: 'loading' });
        break;
      case RmxAudioStatusMessage.RMXSTATUS_PLAYING:
        this.tryResume(trackId, 0, this.state.duration); // position unknown here (seek() sets it optimistically)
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
        if (this.state.ad && trackId === this.currentId) {
          const duration = Number(update.duration) || this.state.ad.duration;
          if (Number(update.duration) > 0) this.ads.rememberDuration(this.state.ad.ad, Number(update.duration));
          this.set({ ad: { ...this.state.ad, position: Number(update.currentPosition) || 0, duration } });
        } else if (trackId === this.current?.key) {
          this.set({
            position: Number(update.currentPosition) || 0,
            duration: Number(update.duration) || this.state.duration
          });
          this.tryResume(trackId, Number(update.currentPosition) || 0, this.state.duration);
        }
        break;
      case RmxAudioStatusMessage.RMXSTATUS_ERROR:
        if (this.state.ad && (!trackId || trackId === this.currentId)) {
          // An ad that can't play never blocks the music.
          this.adEvent(this.state.ad.ad, 'ad_error');
          this.userMove = true;
          void Playlist.skipForward();
          break;
        }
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
