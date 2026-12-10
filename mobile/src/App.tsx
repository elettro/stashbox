import { useEffect, useRef, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Capacitor } from '@capacitor/core';
import { fetchCatalog, type Song } from './lib/catalog';
import { loadCachedCatalog, saveCachedCatalog } from './lib/storage';
import { Home } from './screens/Home';
import { Search } from './screens/Search';
import { Library } from './screens/Library';
import { Shop } from './screens/Shop';
import { Shows } from './screens/Shows';
import { AR } from './screens/AR';
import { shopKeyFromLink, songKeyFromLink, songTimeFromLink } from './lib/ar';
import { ScanIcon, TicketIcon } from './components/Icons3';
import { cart } from './lib/shop';
import { MiniPlayer } from './components/MiniPlayer';
import { merchQuery, NowPlaying } from './components/NowPlaying';
import { AdBreak } from './components/AdBreak';
import { CartIcon, LibraryIcon, RadioIcon } from './components/Icons';
import { AuthSheet } from './components/AuthSheet';
import { AddToPlaylistSheet } from './components/AddToPlaylistSheet';
import { account } from './lib/account';
import { counts } from './lib/counts';
import { MULTICAM_ENABLED } from './lib/config';
import { uploads } from './lib/multicam-uploads';
import { multicamOn } from './lib/multicam';
import { offline } from './lib/offline';
import { artCache } from './lib/art-cache';
import { loadPortraitIndex, savedPortraitIndex, type PortraitIndex } from './lib/portrait-art';
import { outbox } from './lib/outbox';
import { player } from './lib/player';
import { useOffline, usePlayer } from './hooks';
import { analytics, radioScreen } from './lib/analytics';
import { runBackHandler, screenBackButton, useBackHandler } from './lib/back';

const SCREEN_NAMES: Record<Tab, string> = { radio: 'Radio', search: 'Search', shop: 'Shop', shows: 'Shows', ar: 'AR', library: 'Library' };

type Tab = 'radio' | 'search' | 'shop' | 'shows' | 'ar' | 'library';

export function App() {
  const [songs, setSongs] = useState<Song[]>([]);
  useEffect(() => counts.seed(songs), [songs]);
  // Each song's 9:16 artwork (for the AR camera's vertical card), next to the square covers.
  const [portraits, setPortraits] = useState<PortraitIndex>(savedPortraitIndex);
  useEffect(() => {
    void loadPortraitIndex(setPortraits);
  }, []);
  // Song covers, square and 9:16: keep them on the phone (all of them on Wi-Fi), drop ones the catalog no longer uses.
  useEffect(() => {
    if (!songs.length) return;
    const urls = [...songs.map((s) => s.artwork), ...songs.map((s) => portraits[s.key])].filter((u): u is string => Boolean(u));
    artCache.prefetch(urls);
    void artCache.prune(urls);
  }, [songs, portraits]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>('radio');
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [addSong, setAddSong] = useState<Song | null>(null);
  const [shopRequest, setShopRequest] = useState({ query: '', n: 0 });
  // Google Analytics screen views. Radio reports Room / All Songs itself (screens/Home.tsx).
  useEffect(() => {
    analytics.screen(nowPlayingOpen ? 'Now Playing' : tab === 'radio' ? radioScreen() : SCREEN_NAMES[tab]);
  }, [tab, nowPlayingOpen]);
  const playerState = usePlayer();
  const offlineState = useOffline();
  const toast = playerState.status !== 'error' ? playerState.error : '';
  // The next song's cover, ready before it starts.
  const nextArt = playerState.queue[playerState.index + 1]?.artwork ?? '';
  useEffect(() => {
    if (nextArt) artCache.want(nextArt);
  }, [nextArt]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => player.clearError(), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  // A song link from the AR scanner (its Listen button or "My scanned playlist"): close the camera
  // and play that song here, in the app's own player, from where the scanner was, with the rest of the catalog after it.
  const songsRef = useRef<Song[]>(songs);
  songsRef.current = songs;
  // A song from AR (the web scanner's Listen link, or the native scanner's Listen / Playlist): play it here, in the
  // app's own player, with the rest of the catalog after it. Already playing (the native scanner started it): just open it.
  const playSongKey = (key: string, startAt = 0) => {
    const list = songsRef.current;
    const index = list.findIndex((s) => s.key === key);
    setTab('radio');
    if (index < 0) return; // not in this phone's catalog yet: land on Radio
    setNowPlayingOpen(true);
    const current = player.snapshot.queue[player.snapshot.index];
    if (current?.key === key && !startAt) return;
    void player.playQueue(list, index, startAt);
  };
  const openShopFor = (key: string) => {
    const song = songsRef.current.find((s) => s.key === key);
    setNowPlayingOpen(false);
    setShopRequest((r) => ({ query: song ? merchQuery(song) : '', n: r.n + 1 }));
    setTab('shop');
  };

  // Android Back: close what is open on top, then step back inside the screen, then go to Radio, then leave the
  // app in the background (music keeps playing). Now Playing registers after the sheets that open from it close.
  useBackHandler(nowPlayingOpen, () => setNowPlayingOpen(false));
  const tabRef = useRef(tab);
  tabRef.current = tab;
  useEffect(() => {
    if (Capacitor.getPlatform() !== 'android') return;
    const handle = CapApp.addListener('backButton', () => {
      if (runBackHandler()) return;
      const back = screenBackButton();
      if (back) return back.click();
      if (tabRef.current !== 'radio') return setTab('radio');
      void CapApp.minimizeApp();
    });
    return () => {
      void handle.then((h) => h.remove());
    };
  }, []);

  useEffect(() => {
    const handle = CapApp.addListener('appUrlOpen', ({ url }) => {
      // Buy on a scanned song: the app's own Shop, searching for that song's merch (as Merch on Now Playing does).
      const shopKey = shopKeyFromLink(url);
      if (shopKey) {
        void Browser.close().catch(() => {});
        openShopFor(shopKey);
        return;
      }
      const key = songKeyFromLink(url);
      if (!key) return;
      void Browser.close().catch(() => {});
      playSongKey(key, songTimeFromLink(url)); // carries on where the scanner was
    });
    return () => {
      void handle.then((h) => h.remove());
    };
  }, []);

  const load = async (signal?: AbortSignal) => {
    setLoading(true);
    setError('');
    try {
      const fresh = await fetchCatalog(signal);
      setSongs(fresh);
      void saveCachedCatalog(fresh);
    } catch (err) {
      if ((err as Error).name !== 'AbortError') setError('Could not reach Stashbox Radio. Check your connection.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    loadCachedCatalog().then((cached) => {
      if (cached) setSongs((current) => (current.length ? current : cached));
    });
    void load(controller.signal);
    void account.start();
    void cart.load();
    // Multi-Cam clips still sending from last time pick up again.
    if (MULTICAM_ENABLED) void uploads.start();
    // "Film the show" appears while a show is public in Elettro OS (no app update to turn it on).
    if (MULTICAM_ENABLED && Capacitor.isNativePlatform()) void multicamOn.start();
    void offline.start();
    void outbox.flush();
    return () => controller.abort();
  }, []);

  return (
    <div className="app">
      <main className="app__content">
        {!Capacitor.isNativePlatform() && (
          <p className="preview-note">
            Browser preview. In the iPhone and Android apps, music keeps playing with the screen locked.
          </p>
        )}
        {tab === 'shop' ? (
          <Shop songQuery={shopRequest.query} songRequest={shopRequest.n} />
        ) : tab === 'shows' ? (
          <Shows onSignIn={() => setAuthOpen(true)} />
        ) : tab === 'ar' ? (
          <AR songs={songs} portraits={portraits} onListen={(key) => playSongKey(key)} onShop={openShopFor} />
        ) : error && !songs.length ? (
          <div className="empty-state">
            <h2>Offline</h2>
            <p>{error}</p>
            <button className="cta" onClick={() => load()}>Try again</button>
          </div>
        ) : loading && !songs.length ? (
          <div className="empty-state"><p className="muted">Loading the catalog…</p></div>
        ) : tab === 'radio' ? (
          <Home songs={songs} onSearch={() => setTab('search')} />
        ) : tab === 'search' ? (
          <Search songs={songs} onBack={() => setTab('radio')} />
        ) : (
          <Library songs={songs} onSignIn={() => setAuthOpen(true)} />
        )}
      </main>

      {!offlineState.online && <p className="offline-banner">You're offline. Songs saved on this phone still play.</p>}
      {toast && <p className="toast" role="status" onClick={() => player.clearError()}>{toast}</p>}

      <MiniPlayer onOpen={() => setNowPlayingOpen(true)} />

      <nav className="tab-bar" aria-label="Main">
        {([
          ['radio', 'Radio', <RadioIcon key="r" />],
          ['shop', 'Shop', <CartIcon key="b" />],
          ['shows', 'Shows', <TicketIcon key="t" />],
          ['ar', 'AR', <ScanIcon key="a" />],
          ['library', 'Library', <LibraryIcon key="l" />]
        ] as const).map(([id, label, icon]) => (
          <button
            key={id}
            className={`tab${tab === id || (id === 'radio' && tab === 'search') ? ' is-active' : ''}`}
            onClick={() => setTab(id)}
            aria-current={tab === id ? 'page' : undefined}
          >
            {icon}
            <span>{label}</span>
          </button>
        ))}
      </nav>

      <NowPlaying
        open={nowPlayingOpen}
        onClose={() => setNowPlayingOpen(false)}
        onRequireSignIn={() => setAuthOpen(true)}
        onOpenShop={(query) => {
          setNowPlayingOpen(false);
          setShopRequest((r) => ({ query, n: r.n + 1 }));
          setTab('shop');
        }}
        onAddToPlaylist={setAddSong}
      />
      <AuthSheet open={authOpen} onClose={() => setAuthOpen(false)} />
      <AddToPlaylistSheet song={addSong} onClose={() => setAddSong(null)} />
      <AdBreak />
    </div>
  );
}
