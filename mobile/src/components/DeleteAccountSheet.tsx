import { useState, type FormEvent } from 'react';
import { account } from '../lib/account';
import { friendlyAuthError } from '../lib/auth';
import { Sheet } from './Sheet';

export function DeleteAccountSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || confirm.trim().toUpperCase() !== 'DELETE') return;
    setBusy(true);
    setError('');
    try {
      await account.deleteAccount(password);
      setPassword('');
      setConfirm('');
      onClose();
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} title="Delete account" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <p>
          This permanently deletes your Stashbox Radio account, likes, playlists and listening history, on the app and on stashbox.com. It can't be
          undone.
        </p>
        <label>
          Password
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        <label>
          Type DELETE to confirm
          <input type="text" autoCapitalize="characters" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
        </label>
        {error && <p className="form__error" role="status">{error}</p>}
        <button className="cta cta--block cta--danger" type="submit" disabled={busy || confirm.trim().toUpperCase() !== 'DELETE' || !password}>
          {busy ? 'Deleting…' : 'Delete my account'}
        </button>
      </form>
    </Sheet>
  );
}
