/**
 * AR scanner. The Stashbox Radio scanner on ar.stashbox.com (a shared AR
 * address, so the path is /<brand>/<qr>): every Radio song
 * cover (synced from the Radio song list by Elettro AR every 6 hours), plus
 * every other brand in its domains.json "_scan" list, so all published AR
 * covers still work. New songs and new artwork need no app update.
 *
 * ?app=stashbox tells the scanner it runs inside this app: its Listen button
 * and its "My scanned playlist" open stashboxradio://song/<key>, which this
 * app plays in its own player (see songKeyFromLink and App.tsx).
 */
export const AR_SCANNER_URL = 'https://ar.stashbox.com/stashbox/radio?app=stashbox';

/**
 * AR lenses: web pages on the AR host that open in the in-app browser, like the web scanner. They run in the phone's
 * browser engine (camera + MediaPipe pose, no ARKit), so one page serves this app and ar.elettro.com, and a change to
 * a lens needs no app update. Source: elettro/elettro-brand-os apps/ar-viewer/src/lens/. ?app=stashbox tells the lens
 * it runs inside this app.
 */
export interface ARLens {
  id: string;
  title: string;
  /** whose lens it is, shown above the title */
  by: string;
  blurb: string;
  url: string;
}

export const AR_LENSES: ARLens[] = [
  {
    id: 'jump-meter',
    title: 'Jump Meter',
    by: 'Off The Wall',
    blurb: 'Point at someone jumping. See how high they go and how long they hang in the air, live, then save the best jump as a slow-motion clip to share.',
    url: lensUrl('https://ar.elettro.com/offthewall/jump')
  }
];

/** The lens address with ?app=stashbox added (kept if it is already there). */
export function lensUrl(address: string): string {
  const url = new URL(address);
  url.searchParams.set('app', 'stashbox');
  return url.toString();
}

export const APP_SONG_LINK = 'stashboxradio://song/';
export const APP_SHOP_LINK = 'stashboxradio://shop/';

/**
 * Where in the song the scanner was when Listen was tapped (stashboxradio://song/<key>?t=<seconds>), so the
 * app carries on from the same moment. 0 when the link has no usable time.
 */
export function songTimeFromLink(link: string): number {
  const m = /[?&]t=([0-9]+(?:\.[0-9]+)?)/.exec(String(link || ''));
  const t = m ? Number(m[1]) : 0;
  return Number.isFinite(t) && t > 0 && t < 6 * 3600 ? t : 0;
}

/**
 * The song key a link asks the app to play, or '' when it is not a song link.
 * Accepts the app's own stashboxradio://song/<key> and the Radio web page's
 * https://stashbox.com/radio/?song=<key>.
 */
export function songKeyFromLink(link: string): string {
  const text = String(link || '').trim();
  if (text.toLowerCase().startsWith(APP_SONG_LINK)) {
    const rest = text.slice(APP_SONG_LINK.length).split(/[?#]/)[0].replace(/\/+$/, '');
    try {
      return decodeURIComponent(rest);
    } catch {
      return '';
    }
  }
  try {
    const url = new URL(text);
    if (!/(^|\.)stashbox\.com$/i.test(url.hostname) || !url.pathname.startsWith('/radio')) return '';
    return url.searchParams.get('song') || '';
  } catch {
    return '';
  }
}

/**
 * The song whose merch a link asks the app's Shop to show (the scanner's Buy button opens
 * stashboxradio://shop/<key>), or '' when it is not a shop link.
 */
export function shopKeyFromLink(link: string): string {
  const text = String(link || '').trim();
  if (!text.toLowerCase().startsWith(APP_SHOP_LINK)) return '';
  const rest = text.slice(APP_SHOP_LINK.length).split(/[?#]/)[0].replace(/\/+$/, '');
  try {
    return decodeURIComponent(rest);
  } catch {
    return '';
  }
}
