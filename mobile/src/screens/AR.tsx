import { Browser } from '@capacitor/browser';
import { AR_SCANNER_URL } from '../lib/ar';
import { ScanIcon } from '../components/Icons3';

const STEPS = [
  'Tap Open AR camera and allow the camera.',
  'Point your phone at a Stashbox cover or any Elettro AR artwork.',
  'Hold steady. The video, gallery or card plays right on the cover.'
];

export function AR() {
  const open = () => Browser.open({ url: AR_SCANNER_URL, presentationStyle: 'fullscreen' });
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
    </div>
  );
}
