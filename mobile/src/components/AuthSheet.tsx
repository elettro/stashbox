import { useState, type FormEvent } from 'react';
import { confirmSignUp, forgotPassword, friendlyAuthError, resendCode, resetPassword, signUp } from '../lib/auth';
import { account } from '../lib/account';
import { Sheet } from './Sheet';
import { SignupConsent } from './LegalLinks';

type Mode = 'login' | 'signup' | 'verify' | 'forgot' | 'reset';

const TITLES: Record<Mode, string> = {
  login: 'Sign in',
  signup: 'Create account',
  verify: 'Verify your email',
  forgot: 'Reset password',
  reset: 'Choose a new password'
};

export function AuthSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  const go = (next: Mode, text?: string) => {
    setMode(next);
    setPassword('');
    setCode('');
    setMessage(text ? { text } : null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      if (mode === 'login') {
        await account.signIn(email, password);
        setPassword('');
        onClose();
      } else if (mode === 'signup') {
        await signUp(email, password, name);
        go('verify', 'We sent a code to your email.');
      } else if (mode === 'verify') {
        await confirmSignUp(email, code);
        go('login', 'Email verified. Sign in to continue.');
      } else if (mode === 'forgot') {
        await forgotPassword(email);
        go('reset', 'We sent a reset code to your email.');
      } else {
        await resetPassword(email, code, password);
        go('login', 'Password changed. Sign in with the new one.');
      }
    } catch (error) {
      const text = friendlyAuthError(error);
      if (text.startsWith('Verify your email')) go('verify', text);
      else setMessage({ text, error: true });
    } finally {
      setBusy(false);
    }
  };

  const needsPassword = mode === 'login' || mode === 'signup' || mode === 'reset';
  const needsCode = mode === 'verify' || mode === 'reset';

  return (
    <Sheet open={open} title={TITLES[mode]} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        {mode === 'login' && <p className="muted">Use the same account as stashbox.com. Your likes and playlists come with you.</p>}
        <label>
          Email
          <input type="email" autoComplete="email" inputMode="email" autoCapitalize="none" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        {mode === 'signup' && (
          <label>
            Display name
            <input type="text" autoComplete="nickname" value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} />
          </label>
        )}
        {needsCode && (
          <label>
            Code from your email
            <input type="text" autoComplete="one-time-code" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} required />
          </label>
        )}
        {needsPassword && (
          <label>
            {mode === 'reset' ? 'New password' : 'Password'}
            <input
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={mode === 'login' ? 1 : 12}
            />
          </label>
        )}
        {(mode === 'signup' || mode === 'reset') && <p className="hint">At least 12 characters, with uppercase, lowercase, a number and a symbol.</p>}
        {mode === 'signup' && <SignupConsent />}
        {message && <p className={message.error ? 'form__error' : 'form__note'} role="status">{message.text}</p>}
        <button className="cta cta--block" type="submit" disabled={busy}>
          {busy ? 'Working…' : TITLES[mode]}
        </button>
      </form>

      <div className="form__links">
        {mode === 'login' && (
          <>
            <button className="link-button" onClick={() => go('signup')}>Create an account</button>
            <button className="link-button" onClick={() => go('forgot')}>Forgot password?</button>
          </>
        )}
        {mode === 'verify' && (
          <button
            className="link-button"
            onClick={() => resendCode(email).then(() => setMessage({ text: 'New code sent.' }), (err) => setMessage({ text: friendlyAuthError(err), error: true }))}
          >
            Send a new code
          </button>
        )}
        {mode !== 'login' && <button className="link-button" onClick={() => go('login')}>Back to sign in</button>}
      </div>
    </Sheet>
  );
}
