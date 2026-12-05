import { useCallback, useEffect, useMemo, useState } from 'react';
import { account, type Playlist } from '../lib/account';
import type { Song } from '../lib/catalog';
import { player } from '../lib/player';
import { useAccount, usePlayer } from '../hooks';
import { SongRow } from '../components/SongRow';
import { DeleteAccountSheet } from '../components/DeleteAccountSheet';
import { ChevronLeftIcon, CloseIcon, DownIcon, UpIcon } from '../components/Icons2';
import { SaveListButton } from '../components/SaveButton';
import { DownloadIcon } from '../components/Icons3';
import { useOffline } from '../hooks';
import { formatBytes, offline } from '../lib/offline';
import { confirmAndSave, estimate, removeSongs, savedSongs, unsaved } from '../lib/downloads';
import { hideRecent, loadHiddenRecent, visibleRecent, type HiddenRecent } from '../lib/recent';
import { SwipeRow } from '../components/SwipeRow';
import { LegalLinks } from '../components/LegalLinks';

type View = { kind: 'home' } | { kind: 'likes' } | { kind: 'playlist'; id: string } | { kind: 'account' } | { kind: 'downloads' };

export function Library({ songs, onSignIn }: { songs: Song[]; onSignIn: () => void }) {
  const state = useAccount();
  const [view, setView] = useState<View>({ kind: 'home' });
  const byKey = useMemo(() => new Map(songs.map((s) => [s.key, s])), [songs]);
  const resolve = useCallback((keys: string[]) => keys.map((k) => byKey.get(k)).filter((s): s is Song => Boolean(s)), [byKey]);
  const [hidden, setHidden] = useState<HiddenRecent>({});
  useEffect(() => { void loadHiddenRecent().then(setHidden); }, []);

  if (view.kind === 'downloads') {
    return <DownloadsView songs={songs} onBack={() => setView({ kind: 'home' })} />;
  }

  const downloadsRow = <DownloadsRow onOpen={() => setView({ kind: 'downloads' })} />;

  if (state.status === 'unknown' || state.status === 'loading') {
    return <div className="screen"><h1 className="screen__title">Library</h1><p className="muted">Loading your library…</p></div>;
  }

  if (state.status === 'signed-out') {
    return (
      <div className="screen">
        <h1 className="screen__title">Library</h1>
        <div className="list">{downloadsRow}</div>
        <div className="empty-state">
          <h2>Your likes and playlists</h2>
          <p>Sign in with your Stashbox Radio account to see the songs you liked and the playlists you made on the website.</p>
          <button className="cta" onClick={onSignIn}>Sign in or create account</button>
        </div>
        <LegalLinks />
      </div>
    );
  }

  if (view.kind === 'likes') {
    const liked = resolve([...state.likes]);
    return (
      <div className="screen">
        <BackBar onBack={() => setView({ kind: 'home' })} />
        <h1 className="screen__title">Liked songs</h1>
        {liked.length > 0 && (
          <div className="button-row">
            <button className="cta" onClick={() => player.playQueue(liked)}>Play all</button>
            <SaveListButton songs={liked} label="your liked songs" />
          </div>
        )}
        <SongList songs={liked} empty="Tap the heart on Now Playing to like a song." />
      </div>
    );
  }

  if (view.kind === 'playlist') {
    return <PlaylistView id={view.id} resolve={resolve} onBack={() => setView({ kind: 'home' })} />;
  }

  if (view.kind === 'account') {
    return <AccountView onBack={() => setView({ kind: 'home' })} />;
  }

  const recent = resolve(visibleRecent(state.history, hidden)).slice(0, 20);

  return (
    <div className="screen">
      <div className="screen__title-row">
        <h1 className="screen__title">Library</h1>
        <button className="link-button" onClick={() => setView({ kind: 'account' })}>{state.user?.display_name || 'Account'}</button>
      </div>
      {state.error && <p className="form__error">{state.error}</p>}
      <div className="list">
        {downloadsRow}
        <button className="list-row" onClick={() => setView({ kind: 'likes' })}>
          <span>Liked songs</span>
          <span className="muted">{state.likes.size}</span>
        </button>
      </div>

      <section className="shelf">
        <div className="shelf__header"><h2>Playlists</h2><NewPlaylist /></div>
        <div className="list">
          {state.playlists.map((p) => (
            <button key={p.id} className="list-row" onClick={() => setView({ kind: 'playlist', id: p.id })}>
              <span>{p.name}</span>
              <span className="muted">{p.item_count ?? 0} songs</span>
            </button>
          ))}
          {!state.playlists.length && <p className="muted">No playlists yet. Make one here or from Now Playing.</p>}
        </div>
      </section>

      <section className="shelf">
        <div className="shelf__header"><h2>Recently played</h2></div>
        <SongList
          songs={recent}
          empty="Songs you listen to show up here."
          onRemove={(song) => void hideRecent(hidden, song.key).then(setHidden)}
        />
      </section>
      <LegalLinks />
    </div>
  );
}

function SongList({ songs, empty, onRemove }: { songs: Song[]; empty: string; onRemove?: (song: Song) => void }) {
  const playerState = usePlayer();
  const currentKey = playerState.queue[playerState.index]?.key;
  if (!songs.length) return <p className="muted">{empty}</p>;
  return (
    <div className="song-list">
      {songs.map((song, i) => {
        const row = <SongRow key={song.key} song={song} active={song.key === currentKey} onPlay={() => player.playQueue(songs, i)} />;
        // Swipe left to take a song off the list (on this phone; the listening history itself is kept).
        return onRemove ? (
          <SwipeRow key={song.key} label={`Remove ${song.title} from Recently played`} onDelete={() => onRemove(song)}>
            {row}
          </SwipeRow>
        ) : row;
      })}
    </div>
  );
}

function BackBar({ onBack }: { onBack: () => void }) {
  return (
    <button className="back-button" onClick={onBack}>
      <ChevronLeftIcon /> Library
    </button>
  );
}

function NewPlaylist() {
  const [name, setName] = useState('');
  const [open, setOpen] = useState(false);
  if (!open) return <button className="link-button" onClick={() => setOpen(true)}>New</button>;
  return (
    <form
      className="inline-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) return;
        await account.createPlaylist(name.trim()).catch(() => undefined);
        setName('');
        setOpen(false);
      }}
    >
      <input autoFocus placeholder="Playlist name" value={name} onChange={(e) => setName(e.target.value)} maxLength={160} />
      <button className="pill" type="submit">Create</button>
    </form>
  );
}

/** Pure helper: move one item up or down, returning the new order. */
export function moveItem<T>(items: readonly T[], index: number, delta: -1 | 1): T[] {
  const target = index + delta;
  if (target < 0 || target >= items.length) return items.slice();
  const next = items.slice();
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

function PlaylistView({ id, resolve, onBack }: { id: string; resolve: (keys: string[]) => Song[]; onBack: () => void }) {
  const [playlist, setPlaylist] = useState<Playlist | null>(null);
  const [error, setError] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState('');

  useEffect(() => {
    account.getPlaylist(id).then(setPlaylist, (e) => setError((e as Error).message));
  }, [id]);

  if (error) return <div className="screen"><BackBar onBack={onBack} /><p className="form__error">{error}</p></div>;
  if (!playlist) return <div className="screen"><BackBar onBack={onBack} /><p className="muted">Loading…</p></div>;

  const songs = resolve(playlist.items.map((i) => i.song_key));
  const songFor = (key: string) => songs.find((s) => s.key === key);

  const reorder = async (index: number, delta: -1 | 1) => {
    const items = moveItem(playlist.items, index, delta);
    setPlaylist({ ...playlist, items });
    try {
      await account.reorderPlaylist(playlist.id, items.map((i) => i.id));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const remove = async (itemId: string) => {
    setPlaylist({ ...playlist, items: playlist.items.filter((i) => i.id !== itemId) });
    await account.removeFromPlaylist(playlist.id, itemId).catch((e) => setError((e as Error).message));
  };

  return (
    <div className="screen">
      <BackBar onBack={onBack} />
      {renaming ? (
        <form
          className="inline-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!name.trim()) return;
            await account.renamePlaylist(playlist.id, name.trim());
            setPlaylist({ ...playlist, name: name.trim() });
            setRenaming(false);
          }}
        >
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={160} />
          <button className="pill" type="submit">Save</button>
        </form>
      ) : (
        <h1 className="screen__title">{playlist.name}</h1>
      )}
      <div className="button-row">
        {songs.length > 0 && <button className="cta" onClick={() => player.playQueue(songs)}>Play</button>}
        <SaveListButton songs={songs} label={`"${playlist.name}"`} />
        <button className="pill" onClick={() => { setName(playlist.name); setRenaming(true); }}>Rename</button>
        <button
          className="pill"
          onClick={async () => {
            if (!window.confirm(`Delete the playlist "${playlist.name}"?`)) return;
            await account.deletePlaylist(playlist.id);
            onBack();
          }}
        >
          Delete
        </button>
      </div>
      <div className="song-list">
        {playlist.items.map((item, i) => {
          const song = songFor(item.song_key);
          return (
            <div key={item.id} className="edit-row">
              {song ? (
                <SongRow song={song} active={false} onPlay={() => player.playQueue(songs, songs.indexOf(song))} />
              ) : (
                <span className="song-row muted">{item.display_title || item.song_key} (not available)</span>
              )}
              <div className="edit-row__actions">
                <button className="icon-button" onClick={() => reorder(i, -1)} disabled={i === 0} aria-label="Move up"><UpIcon /></button>
                <button className="icon-button" onClick={() => reorder(i, 1)} disabled={i === playlist.items.length - 1} aria-label="Move down"><DownIcon /></button>
                <button className="icon-button" onClick={() => remove(item.id)} aria-label="Remove from playlist"><CloseIcon /></button>
              </div>
            </div>
          );
        })}
        {!playlist.items.length && <p className="muted">Add songs from Now Playing.</p>}
      </div>
    </div>
  );
}

function AccountView({ onBack }: { onBack: () => void }) {
  const { user } = useAccount();
  const [deleting, setDeleting] = useState(false);
  return (
    <div className="screen">
      <BackBar onBack={onBack} />
      <h1 className="screen__title">Account</h1>
      <div className="list">
        <div className="list-row"><span>Name</span><span className="muted">{user?.display_name}</span></div>
        <div className="list-row"><span>Email</span><span className="muted">{user?.email}</span></div>
      </div>
      <div className="button-column">
        <button className="pill" onClick={() => account.signOut()}>Sign out</button>
        <button className="link-button link-button--danger" onClick={() => setDeleting(true)}>Delete account</button>
      </div>
      <LegalLinks />
      <DeleteAccountSheet open={deleting} onClose={() => setDeleting(false)} />
    </div>
  );
}

function DownloadsRow({ onOpen }: { onOpen: () => void }) {
  const state = useOffline();
  const count = Object.keys(state.saved).filter((id) => id.startsWith('song:')).length;
  const working = state.active || state.pending.length;
  return (
    <button className="list-row" onClick={onOpen}>
      <span className="list-row__icon"><DownloadIcon /> Downloads</span>
      <span className="muted">{working ? 'Saving…' : count ? `${count} songs` : ''}</span>
    </button>
  );
}

function DownloadsView({ songs, onBack }: { songs: Song[]; onBack: () => void }) {
  const state = useOffline();
  const playerState = usePlayer();
  const currentKey = playerState.queue[playerState.index]?.key;
  const saved = savedSongs(songs);
  const left = unsaved(songs);
  const pendingSongs = state.pending.filter((p) => p.id.startsWith('song:')).length + (state.active?.id.startsWith('song:') ? 1 : 0);
  const active = state.active;
  const activeTitle = active ? state.pending.find((p) => p.id === active.id)?.title ?? '' : '';
  const percent = active && active.total > 0 ? Math.floor((active.bytes / active.total) * 100) : 0;
  const used = offline.bytesUsed();

  return (
    <div className="screen downloads">
      <BackBar onBack={onBack} />
      <h1 className="screen__title">Downloads</h1>
      <p className="muted downloads__intro">
        Saved songs play with no signal. They stay inside the app: only Stashbox Radio can play them.
      </p>

      {!state.supported && <p className="notice">Saving songs works in the iPhone and Android apps, not in this browser preview.</p>}

      <div className="downloads__summary">
        <div>
          <strong>{saved.length} of {songs.length} songs saved</strong>
          <span className="muted">{formatBytes(used)} used on this phone</span>
        </div>
        {left.length > 0 && (
          <button className="cta" onClick={() => (state.supported ? confirmAndSave(songs, 'all songs') : window.alert('Saving songs works in the iPhone and Android apps.'))}>
            <DownloadIcon /> Save all
          </button>
        )}
      </div>
      {left.length > 0 && <p className="muted downloads__hint">Save all downloads the {left.length} songs not saved yet, about {estimate(left)}.</p>}

      {(active || pendingSongs > 0) && (
        <div className="downloads__progress">
          <div className="downloads__progress-text">
            <span>{state.waitingForWifi ? 'Waiting for Wi-Fi' : !state.online ? 'Waiting for a connection' : `Saving ${activeTitle || '…'}`}</span>
            <span className="muted">{pendingSongs} left</span>
          </div>
          <div className="downloads__bar"><span style={{ transform: `scaleX(${active ? percent / 100 : 0})` }} /></div>
          <button className="link-button" onClick={() => offline.cancelPending()}>Stop</button>
        </div>
      )}
      {state.lastError && <p className="form__error">{state.lastError}</p>}

      <label className="toggle-row">
        <span>
          Use cellular data
          <span className="muted">Off: songs download on Wi-Fi only.</span>
        </span>
        <input type="checkbox" checked={state.allowCellular} onChange={(e) => offline.setAllowCellular(e.target.checked)} />
      </label>

      <section className="shelf">
        <div className="shelf__header">
          <h2>Saved songs</h2>
          {saved.length > 0 && (
            <button className="link-button link-button--danger" onClick={async () => {
              if (window.confirm(`Remove all ${saved.length} saved songs from this phone? You can save them again any time.`)) await offline.removeAll();
            }}>Remove all</button>
          )}
        </div>
        {saved.length > 0 && <button className="cta cta--secondary" onClick={() => player.playQueue(saved)}>Play saved songs</button>}
        <div className="song-list">
          {saved.map((song, i) => (
            <div key={song.key} className="edit-row">
              <SongRow song={song} active={song.key === currentKey} onPlay={() => player.playQueue(saved, i)} />
              <div className="edit-row__actions">
                <button className="icon-button" onClick={() => removeSongs([song])} aria-label={`Remove ${song.title} from this phone`}><CloseIcon /></button>
              </div>
            </div>
          ))}
          {!saved.length && <p className="muted">Tap Save on Now Playing, a playlist or Save all.</p>}
        </div>
      </section>
    </div>
  );
}
