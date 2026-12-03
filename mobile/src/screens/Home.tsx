import { buildShelves, shuffle, type Song } from '../lib/catalog';
import { player } from '../lib/player';
import { usePlayer } from '../hooks';
import { Artwork } from '../components/Artwork';
import { ShuffleIcon } from '../components/Icons';
import { useState } from 'react';
import { AllSongs, type BrowseStart } from './AllSongs';
import type { Shelf } from '../lib/catalog';

function startFor(shelf: Shelf): BrowseStart {
  if (shelf.id === 'featured') return { filter: { kind: 'featured' }, sort: 'title' };
  if (shelf.id === 'popular') return { filter: { kind: 'all' }, sort: 'plays' };
  if (shelf.id.startsWith('genre:')) return { filter: { kind: 'genre', genre: shelf.title }, sort: 'title' };
  return { filter: { kind: 'all' }, sort: 'newest' };
}

export function Home({ songs }: { songs: Song[] }) {
  const state = usePlayer();
  const currentKey = state.queue[state.index]?.key;
  const shelves = buildShelves(songs);
  const [browse, setBrowse] = useState<BrowseStart | null>(null);

  if (browse) return <AllSongs songs={songs} start={browse} onBack={() => setBrowse(null)} />;

  return (
    <div className="screen">
      <header className="hero">
        <p className="eyebrow">Stashbox Radio</p>
        <h1>Original music, all day.</h1>
        <button className="cta" onClick={() => player.playQueue(shuffle(songs))} disabled={!songs.length}>
          <ShuffleIcon /> Start the radio
        </button>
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
