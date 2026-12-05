import { Browser } from '@capacitor/browser';
import { SITE_ROOT } from '../lib/config';

/** Pages App Review and listeners need to reach from inside the app (App Store guideline 5.1.1). */
export const SUPPORT_URL = `${SITE_ROOT}/support/`;
export const PRIVACY_URL = `${SITE_ROOT}/legal/privacy-policy/`;
export const TERMS_URL = `${SITE_ROOT}/legal/terms-of-use/`;

const open = (url: string) => void Browser.open({ url });

export function LegalLinks() {
  return (
    <nav className="legal-links" aria-label="Help and legal">
      <button className="legal-links__link" onClick={() => open(SUPPORT_URL)}>Help &amp; support</button>
      <button className="legal-links__link" onClick={() => open(PRIVACY_URL)}>Privacy Policy</button>
      <button className="legal-links__link" onClick={() => open(TERMS_URL)}>Terms of Use</button>
    </nav>
  );
}

/** One line under the Create account button. */
export function SignupConsent() {
  return (
    <p className="hint">
      By creating an account you agree to the{' '}
      <button type="button" className="inline-link" onClick={() => open(TERMS_URL)}>Terms of Use</button> and{' '}
      <button type="button" className="inline-link" onClick={() => open(PRIVACY_URL)}>Privacy Policy</button>.
    </p>
  );
}
