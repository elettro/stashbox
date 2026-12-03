import { useCallback, useEffect, useMemo, useState } from 'react';
import { account, type Playlist } from '../lib/account';
import type { Song } from '../lib/catalog';
import { player } from '../lib/player';
import { useAccount, usePlayer } from '../hooks';
import { SongRow } from '../components/SongRow';
import { DeleteAccountSheet } from '../components/DeleteAccountSheet';
import { ChevronLeftIcon, CloseIcon, DownIcon, UpIcon } from '../components/Icons2';

type View = { kind: 'home' } | { kind: 'likes' } | { kind: 'playlist'; id: string } | { kind: 'account' };

export function Library({ songs, onSignIn }: { songs: Song[]; onSignIn: () => void }) {
  const state = useAccount();
  const [view, setView] = useState<View>({ kind: 'home' });
  const byKey = useMemo(() => new Map(songs.map((s) => [s.key, s])), [songs]);
  const resolve = useCallback((keys: string[]) => keys.map((k) => byKey.get(k)).filter((s): s is Song => Boolean(s)), [byKey]);

  if (state.status === 'unknown' || state.status === 'loading') {
    return <div className="screen"><h1 className="screen__title">Library</h1><p className="muted">Loading your library…</p></div>;
  }

  if (state.status === 'signed-out') {
    return (
      <div className="screen">
        <h1 className="screen__title">Library</h1>
        <div className="empty-state">
          <h2>Your likes and playlists</h2>
          <p>Sign in with your Stashbox Radio account to see the songs you liked and the playlists you made on the website.</p>
          <button className="cta" onClick={onSignIn}>Sign in or create account</button>
        </div>
      </div>
    );
  }

  if (view.kind === 'likes') {
    const liked = resolve([...state.likes]);
    return (
      <div className="screen">
        <BackBar onBack={() => setView({ kind: 'home' })} />
        <h1 className="screen__title">Liked songs</h1>
        {liked.length > 0 && <button className="cta" onClick={() => player.playQueue(liked)}>Play all</button>}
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

  const recent = resolve(state.history.map((h) => h.song_key)).filter((s, i, all) => all.findIndex((x) => x.key === s.key) === i).slice(0, 20);

  return (
    <div className="screen">
      <div className="screen__title-row">
        <h1 className="screen__title">Library</h1>
        <button className="link-button" onClick={() => setView({ kind: 'account' })}>{state.user?.display_name || 'Account'}</button>
      </div>
      {state.error && <p className="form__error">{state.error}</p>}
      <div className="list">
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
        <SongList songs={recent} empty="Songs you listen to show up here." />
      </section>
    </div>
  );
}

function SongList({ songs, empty }: { songs: Song[]; empty: string }) {
  const playerState = usePlayer();
  const currentKey = playerState.queue[playerState.index]?.key;
  if (!songs.length) return <p className="muted">{empty}</p>;
  return (
    <div className="song-list">
      {songs.map((song, i) => (
        <SongRow key={song.key} song={song} active={song.key === currentKey} onPlay={() => player.playQueue(songs, i)} />
      ))}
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
      <DeleteAccountSheet open={deleting} onClose={() => setDeleting(false)} />
    </div>
  );
}
