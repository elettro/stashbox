import { useState } from 'react';
import { Browser } from '@capacitor/browser';
import { AR_LENSES, AR_SCANNER_URL } from '../lib/ar';
import { AR_LENSES_ENABLED } from '../lib/config';
import { NATIVE_AR } from '../lib/ar-native';
import type { Song } from '../lib/catalog';
import { JumpIcon, ScanIcon } from '../components/Icons3';
import { ARCamera } from './ARCamera';

const STEPS = [
  'Tap Open AR camera and allow the camera.',
  'Point your phone at a Stashbox Radio song cover or any Elettro AR artwork. With a grid of covers, the one in the middle plays.',
  'Tap Sound on to hear it. Listen plays the song here in the app, and Playlist keeps every song you scanned.'
];

interface Props {
  songs: Song[];
  /** song key -> 9:16 artwork */
  portraits: Record<string, string>;
  onListen: (key: string) => void;
  onShop: (key: string) => void;
}

export function AR({ songs, portraits, onListen, onShop }: Props) {
  // iPhone builds with the native scanner (ARKit) open it here; everywhere else the web scanner opens in the in-app browser.
  const [camera, setCamera] = useState(false);
  const open = () => (NATIVE_AR ? setCamera(true) : void Browser.open({ url: AR_SCANNER_URL, presentationStyle: 'fullscreen' }));
  return (
    <div className="screen ar">
      <h1 className="screen__title">AR</h1>
      <section className="ar__hero">
        <div className="ar__badge"><ScanIcon /></div>
        <h2>Bring the covers to life</h2>
        <p className="muted">Scan album covers and artwork to play videos, galleries and more on top of them.</p>
        <button className="cta ar__open" onClick={open}>Open AR camera</button>
      </section>
      <ol className="ar__steps">
        {STEPS.map((s, i) => (
          <li key={i}><span>{i + 1}</span>{s}</li>
        ))}
      </ol>
      <p className="ar__note muted">
        Works with every AR cover from Stashbox, Elettro, SolarMeister and Neckermann Strom. Your camera stays on your phone. Nothing is recorded.
      </p>
      {AR_LENSES_ENABLED && AR_LENSES.length > 0 && (
        <section className="ar__lenses">
          <h2 className="ar__lenses-title">Lenses</h2>
          {AR_LENSES.map((lens) => (
            <article key={lens.id} className="ar__lens">
              <div className="ar__lens-icon"><JumpIcon /></div>
              <div className="ar__lens-text">
                <span className="ar__lens-by">{lens.by}</span>
                <h3>{lens.title}</h3>
                <p className="muted">{lens.blurb}</p>
                <button className="cta ar__lens-open" onClick={() => void Browser.open({ url: lens.url, presentationStyle: 'fullscreen' })}>
                  Open {lens.title}
                </button>
              </div>
            </article>
          ))}
          <p className="ar__note muted">Height and hang time are estimates. The video stays on your phone until you share it.</p>
        </section>
      )}
      {camera && (
        <ARCamera
          songs={songs}
          portraits={portraits}
          onClose={() => setCamera(false)}
          onListen={(key) => { setCamera(false); onListen(key); }}
          onShop={(key) => { setCamera(false); onShop(key); }}
        />
      )}
    </div>
  );
}
