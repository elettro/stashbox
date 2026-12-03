import { buildShelves, shuffle, type Song } from '../lib/catalog';
import { player } from '../lib/player';
import { usePlayer } from '../hooks';
import { Artwork } from '../components/Artwork';
import { ShuffleIcon } from '../components/Icons';

export function Home({ songs }: { songs: Song[] }) {
  const state = usePlayer();
  const currentKey = state.queue[state.index]?.key;
  const shelves = buildShelves(songs);

  return (
    <div className="screen">
      <header className="hero">
        <p className="eyebrow">Stashbox Radio</p>
        <h1>Original music, all day.</h1>
        <button className="cta" onClick={() => player.playQueue(shuffle(songs))} disabled={!songs.length}>
          <ShuffleIcon /> Start the radio
        </button>
      </header>

      {shelves.map((shelf) => (
        <section className="shelf" key={shelf.id}>
          <div className="shelf__header">
            <h2>{shelf.title}</h2>
            <button className="link-button" onClick={() => player.playQueue(shuffle(shelf.songs))}>
              Shuffle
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
