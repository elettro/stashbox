import { buildShelves, moodList, moodQueue, shuffle, type Song } from '../lib/catalog';
import { player } from '../lib/player';
import { usePlayer } from '../hooks';
import { Artwork } from '../components/Artwork';
import { SearchIcon, ShuffleIcon } from '../components/Icons';
import { useEffect, useMemo, useState } from 'react';
import { analytics, setRadioScreen } from '../lib/analytics';
import { AllSongs, type BrowseStart } from './AllSongs';
import type { Shelf } from '../lib/catalog';
import { RecordIcon } from '../components/Icons3';
import { Room } from './Room';

function startFor(shelf: Shelf): BrowseStart {
  if (shelf.id === 'featured') return { filter: { kind: 'featured' }, sort: 'title' };
  if (shelf.id === 'popular') return { filter: { kind: 'all' }, sort: 'plays' };
  if (shelf.id.startsWith('genre:')) return { filter: { kind: 'genre', genre: shelf.title }, sort: 'title' };
  return { filter: { kind: 'all' }, sort: 'newest' };
}

export function Home({ songs, onSearch }: { songs: Song[]; onSearch: () => void }) {
  const state = usePlayer();
  const currentKey = state.queue[state.index]?.key;
  const shelves = buildShelves(songs);
  const [browse, setBrowse] = useState<BrowseStart | null>(null);
  const moods = useMemo(() => moodList(songs), [songs]);
  const [mood, setMood] = useState('');
  // The browser preview can open straight into the Room with ?room in the address.
  const [room, setRoom] = useState(() => typeof location !== 'undefined' && new URLSearchParams(location.search).has('room'));

  const view = room ? 'Room' : browse ? 'All Songs' : 'Radio';
  useEffect(() => {
    setRadioScreen(view);
    analytics.screen(view);
  }, [view]);

  if (room) return <Room songs={songs} onBack={() => setRoom(false)} />;
  if (browse) return <AllSongs songs={songs} start={browse} onBack={() => setBrowse(null)} />;

  return (
    <div className="screen">
      <header className="hero">
        <div className="hero__top">
          <p className="eyebrow">Stashbox Radio</p>
          <button className="icon-button hero__search" onClick={onSearch} aria-label="Search">
            <SearchIcon />
          </button>
        </div>
        <h1>Original music, all day.</h1>
        {moods.length > 0 && (
          <div className="mood-row" role="list" aria-label="Play a mood">
            {moods.map((m) => (
              <button
                key={m.key}
                role="listitem"
                className={`mood-pill${mood === m.key ? ' is-active' : ''}`}
                onClick={() => {
                  // The mood's songs first, then the radio carries on with everything else.
                  setMood(m.key);
                  void player.playQueue(moodQueue(songs, m.key));
                }}
              >
                {m.label}
              </button>
            ))}
          </div>
        )}
        <div className="hero__actions">
          <button className="cta" onClick={() => { setMood(''); void player.playQueue(shuffle(songs)); }} disabled={!songs.length}>
            <ShuffleIcon /> Start the radio
          </button>
          {/* The 3D Room: covers on the walls, a turntable in the middle (Dean, 2026-12-04). */}
          <button className="cta cta--records" onClick={() => setRoom(true)} disabled={!songs.length}>
            <RecordIcon /> Play Records
          </button>
        </div>
        <button className="cta cta--secondary" onClick={() => setBrowse({ filter: { kind: 'all' }, sort: 'title' })} disabled={!songs.length}>
          Browse all {songs.length} songs
        </button>
      </header>

      {shelves.map((shelf) => (
        <section className="shelf" key={shelf.id}>
          <div className="shelf__header">
            <h2>{shelf.title}</h2>
            <button className="link-button" onClick={() => setBrowse(startFor(shelf))}>
              See all
            </button>
          </div>
          <div className="shelf__row">
            {shelf.songs.map((song, i) => (
              <button
                key={song.key}
                className={`card${song.key === currentKey ? ' is-active' : ''}`}
                onClick={() => player.playQueue(shelf.songs, i)}
              >
                <Artwork src={song.artwork} alt="" className="card__art" />
                <span className="card__title">{song.title}</span>
                <span className="card__artist">{song.artist}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
