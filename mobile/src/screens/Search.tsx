import { useMemo, useState } from 'react';
import { searchSongs, type Song } from '../lib/catalog';
import { player } from '../lib/player';
import { usePlayer } from '../hooks';
import { SongRow } from '../components/SongRow';
import { ChevronLeftIcon } from '../components/Icons2';

export function Search({ songs, onBack }: { songs: Song[]; onBack: () => void }) {
  const [query, setQuery] = useState('');
  const state = usePlayer();
  const currentKey = state.queue[state.index]?.key;
  const results = useMemo(() => searchSongs(songs, query), [songs, query]);
  const genres = useMemo(
    () => [...new Set(songs.map((s) => s.genre).filter(Boolean))].sort(),
    [songs]
  );
  const list = query.trim() ? results : songs.slice().sort((a, b) => a.title.localeCompare(b.title));

  return (
    <div className="screen">
      <button className="back-button" onClick={onBack}>
        <ChevronLeftIcon /> Radio
      </button>
      <h1 className="screen__title">Search</h1>
      <input
        autoFocus
        className="search-input"
        type="search"
        placeholder="Songs, artists, genres, moods"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        autoCorrect="off"
        autoCapitalize="none"
      />
      {!query.trim() && (
        <div className="chips">
          {genres.map((g) => (
            <button key={g} className="chip" onClick={() => setQuery(g)}>
              {g}
            </button>
          ))}
        </div>
      )}
      {query.trim() && !results.length && <p className="notice">No songs match “{query}”.</p>}
      <div className="song-list">
        {list.map((song, i) => (
          <SongRow key={song.key} song={song} active={song.key === currentKey} onPlay={() => player.playQueue(list, i)} />
        ))}
      </div>
    </div>
  );
}
