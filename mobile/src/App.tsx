import { useEffect, useState } from 'react';
import { fetchCatalog, type Song } from './lib/catalog';
import { loadCachedCatalog, saveCachedCatalog } from './lib/storage';
import { Home } from './screens/Home';
import { Search } from './screens/Search';
import { Library } from './screens/Library';
import { MiniPlayer } from './components/MiniPlayer';
import { NowPlaying } from './components/NowPlaying';
import { LibraryIcon, RadioIcon, SearchIcon } from './components/Icons';

type Tab = 'radio' | 'search' | 'library';

export function App() {
  const [songs, setSongs] = useState<Song[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>('radio');
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);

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
    return () => controller.abort();
  }, []);

  return (
    <div className="app">
      <main className="app__content">
        {error && !songs.length ? (
          <div className="empty-state">
            <h2>Offline</h2>
            <p>{error}</p>
            <button className="cta" onClick={() => load()}>Try again</button>
          </div>
        ) : loading && !songs.length ? (
          <div className="empty-state"><p className="muted">Loading the catalog…</p></div>
        ) : tab === 'radio' ? (
          <Home songs={songs} />
        ) : tab === 'search' ? (
          <Search songs={songs} />
        ) : (
          <Library />
        )}
      </main>

      <MiniPlayer onOpen={() => setNowPlayingOpen(true)} />

      <nav className="tab-bar" aria-label="Main">
        {([
          ['radio', 'Radio', <RadioIcon key="r" />],
          ['search', 'Search', <SearchIcon key="s" />],
          ['library', 'Library', <LibraryIcon key="l" />]
        ] as const).map(([id, label, icon]) => (
          <button
            key={id}
            className={`tab${tab === id ? ' is-active' : ''}`}
            onClick={() => setTab(id)}
            aria-current={tab === id ? 'page' : undefined}
          >
            {icon}
            <span>{label}</span>
          </button>
        ))}
      </nav>

      <NowPlaying open={nowPlayingOpen} onClose={() => setNowPlayingOpen(false)} />
    </div>
  );
}
