import { useState } from 'react';
import type { Song } from '../lib/catalog';
import { account } from '../lib/account';
import { useAccount } from '../hooks';
import { Sheet } from './Sheet';

export function AddToPlaylistSheet({ song, onClose }: { song: Song | null; onClose: () => void }) {
  const { playlists } = useAccount();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const add = async (id: string, label: string) => {
    if (!song || busy) return;
    setBusy(true);
    try {
      await account.addToPlaylist(id, song);
      setMessage(`Added to ${label}.`);
      setTimeout(onClose, 700);
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    const trimmed = name.trim();
    if (!trimmed || !song || busy) return;
    setBusy(true);
    try {
      const playlist = await account.createPlaylist(trimmed);
      setName('');
      setBusy(false);
      await add(playlist.id, trimmed);
    } catch (error) {
      setMessage((error as Error).message);
      setBusy(false);
    }
  };

  return (
    <Sheet open={Boolean(song)} title="Add to playlist" onClose={onClose}>
      <div className="form">
        <div className="inline-form">
          <input placeholder="New playlist name" value={name} onChange={(e) => setName(e.target.value)} maxLength={160} />
          <button className="pill" onClick={create} disabled={!name.trim() || busy}>Create</button>
        </div>
        {message && <p className="form__note" role="status">{message}</p>}
        <div className="list">
          {playlists.map((p) => (
            <button key={p.id} className="list-row" onClick={() => add(p.id, p.name)} disabled={busy}>
              <span>{p.name}</span>
              <span className="muted">{p.item_count ?? 0} songs</span>
            </button>
          ))}
          {!playlists.length && <p className="muted">No playlists yet. Name one above.</p>}
        </div>
      </div>
    </Sheet>
  );
}
