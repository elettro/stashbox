import { apiFetch } from './api';
import { deleteCognitoUser, getAccessToken, isSignedIn, onSessionChange, signIn, signOut } from './auth';
import type { Song } from './catalog';

export interface User {
  id: string;
  email: string;
  display_name: string;
}

export interface PlaylistSummary {
  id: string;
  name: string;
  description?: string | null;
  item_count?: number;
  updated_at?: string;
}

export interface PlaylistItem {
  id: string;
  song_key: string;
  display_title?: string | null;
  artist?: string | null;
  position: number;
}

export interface Playlist extends PlaylistSummary {
  items: PlaylistItem[];
}

export interface HistoryEntry {
  id: string;
  song_key: string;
  display_title?: string | null;
  artist?: string | null;
  listened_at: string;
}

export interface AccountState {
  status: 'unknown' | 'signed-out' | 'loading' | 'signed-in';
  user: User | null;
  likes: Set<string>;
  playlists: PlaylistSummary[];
  history: HistoryEntry[];
  error: string;
}

type Listener = (state: AccountState) => void;

const songBody = (song: Song) => ({ song_key: song.key, song_id: song.id, display_title: song.title, artist: song.artist });

/** The signed-in listener's account, likes, playlists and history, shared with stashbox.com. */
class Account {
  private state: AccountState = { status: 'unknown', user: null, likes: new Set(), playlists: [], history: [], error: '' };
  private listeners = new Set<Listener>();

  constructor() {
    onSessionChange((signedIn) => {
      if (signedIn) void this.load();
      else this.set({ status: 'signed-out', user: null, likes: new Set(), playlists: [], history: [], error: '' });
    });
  }

  get snapshot() {
    return this.state;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  async start(): Promise<void> {
    if (await isSignedIn()) await this.load();
    else this.set({ status: 'signed-out' });
  }

  async load(): Promise<void> {
    this.set({ status: this.state.user ? 'signed-in' : 'loading', error: '' });
    try {
      const [me, favorites, playlists, history] = await Promise.all([
        apiFetch<{ user: User }>('/radio/me'),
        apiFetch<{ favorites: { song_key: string }[] }>('/radio/me/favorites'),
        apiFetch<{ playlists: PlaylistSummary[] }>('/radio/me/playlists'),
        apiFetch<{ history: HistoryEntry[] }>('/radio/me/history?limit=50')
      ]);
      this.set({
        status: 'signed-in',
        user: me.user,
        likes: new Set(favorites.favorites.map((f) => f.song_key)),
        playlists: playlists.playlists,
        history: history.history
      });
    } catch (error) {
      if (!(await isSignedIn())) this.set({ status: 'signed-out' });
      else this.set({ status: this.state.user ? 'signed-in' : 'signed-out', error: (error as Error).message });
    }
  }

  async signIn(email: string, password: string): Promise<void> {
    await signIn(email, password);
  }

  async signOut(): Promise<void> {
    await signOut();
  }

  isLiked(song: Song | null | undefined): boolean {
    return Boolean(song && this.state.likes.has(song.key));
  }

  /** Optimistic like / unlike; rolls back if the API refuses. */
  async toggleLike(song: Song): Promise<void> {
    const liked = this.state.likes.has(song.key);
    const next = new Set(this.state.likes);
    if (liked) next.delete(song.key);
    else next.add(song.key);
    this.set({ likes: next });
    try {
      if (liked) await apiFetch(`/radio/me/favorites/${encodeURIComponent(song.key)}`, { method: 'DELETE' });
      else await apiFetch('/radio/me/favorites', { method: 'POST', body: songBody(song) });
    } catch (error) {
      const rollback = new Set(this.state.likes);
      if (liked) rollback.add(song.key);
      else rollback.delete(song.key);
      this.set({ likes: rollback });
      throw error;
    }
  }

  async refreshPlaylists(): Promise<void> {
    const { playlists } = await apiFetch<{ playlists: PlaylistSummary[] }>('/radio/me/playlists');
    this.set({ playlists });
  }

  async getPlaylist(id: string): Promise<Playlist> {
    const { playlist } = await apiFetch<{ playlist: Playlist }>(`/radio/me/playlists/${encodeURIComponent(id)}`);
    return { ...playlist, items: playlist.items.slice().sort((a, b) => a.position - b.position) };
  }

  async createPlaylist(name: string): Promise<PlaylistSummary> {
    const { playlist } = await apiFetch<{ playlist: PlaylistSummary }>('/radio/me/playlists', { method: 'POST', body: { name } });
    await this.refreshPlaylists();
    return playlist;
  }

  async renamePlaylist(id: string, name: string): Promise<void> {
    await apiFetch(`/radio/me/playlists/${encodeURIComponent(id)}`, { method: 'PATCH', body: { name } });
    await this.refreshPlaylists();
  }

  async deletePlaylist(id: string): Promise<void> {
    await apiFetch(`/radio/me/playlists/${encodeURIComponent(id)}`, { method: 'DELETE' });
    await this.refreshPlaylists();
  }

  async addToPlaylist(id: string, song: Song): Promise<void> {
    await apiFetch(`/radio/me/playlists/${encodeURIComponent(id)}/items`, { method: 'POST', body: songBody(song) });
    await this.refreshPlaylists();
  }

  async removeFromPlaylist(id: string, itemId: string): Promise<void> {
    await apiFetch(`/radio/me/playlists/${encodeURIComponent(id)}/items/${encodeURIComponent(itemId)}`, { method: 'DELETE' });
    await this.refreshPlaylists();
  }

  async reorderPlaylist(id: string, orderedItemIds: string[]): Promise<void> {
    await apiFetch(`/radio/me/playlists/${encodeURIComponent(id)}/items/reorder`, {
      method: 'PUT',
      body: { ordered_item_ids: orderedItemIds }
    });
  }

  /** Called when a play qualifies (10 s), so the website's "Recently played" matches. */
  async recordPlay(song: { key: string; title: string; artist: string }, secondsPlayed: number): Promise<void> {
    if (this.state.status !== 'signed-in') return;
    await apiFetch('/radio/me/history', {
      method: 'POST',
      body: {
        song_key: song.key,
        display_title: song.title,
        artist: song.artist,
        event_type: 'play_start',
        seconds_played: Math.round(secondsPlayed),
        source: 'mobile_app',
        client_event_id: `app-${song.key}-${Date.now()}`
      }
    }).catch(() => undefined);
    const entry: HistoryEntry = { id: `local-${Date.now()}`, song_key: song.key, display_title: song.title, artist: song.artist, listened_at: new Date().toISOString() };
    this.set({ history: [entry, ...this.state.history.filter((h) => h.song_key !== song.key)].slice(0, 50) });
  }

  /**
   * Permanently deletes the account and its data (App Store guideline 5.1.1(v)).
   * The API needs a sign-in from the last 5 minutes, so the password is checked again first.
   */
  async deleteAccount(password: string): Promise<void> {
    const email = this.state.user?.email;
    if (!email) throw new Error('Not signed in.');
    await signIn(email, password);
    const token = await getAccessToken();
    if (!token) throw new Error('Not signed in.');
    await apiFetch('/radio/me/account', { method: 'DELETE', token, body: { delete_account: true, delete_all_data: true } });
    await deleteCognitoUser(token);
  }

  private set(patch: Partial<AccountState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener(this.state);
  }
}

export const account = new Account();
