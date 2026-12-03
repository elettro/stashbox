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

export const APP_SONG_LINK = 'stashboxradio://song/';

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
