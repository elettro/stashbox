import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { filterSongs, shuffle, sortSongs, SONG_SORTS, type Song, type SongFilter, type SongSort } from '../lib/catalog';
import { counts, formatCount } from '../lib/counts';
import { player } from '../lib/player';
import { usePlayer } from '../hooks';
import { SongRow } from '../components/SongRow';
import { ChevronLeftIcon } from '../components/Icons2';
import { PlayIcon, ShuffleIcon } from '../components/Icons';

export interface BrowseStart {
  filter: SongFilter;
  sort: SongSort;
}

/** Every song in the catalog, sortable and filterable ("See all"). */
export function AllSongs({ songs, start, onBack }: { songs: Song[]; start: BrowseStart; onBack: () => void }) {
  const [filter, setFilter] = useState<SongFilter>(start.filter);
  const [sort, setSort] = useState<SongSort>(start.sort);
  const [query, setQuery] = useState('');
  useSyncExternalStore(counts.subscribe, counts.getVersion);
  const state = usePlayer();
  const currentKey = state.queue[state.index]?.key;

  useEffect(() => {
    document.querySelector(".app__content")?.scrollTo?.({ top: 0 });
    window.scrollTo({ top: 0 });
  }, []);

  const genres = useMemo(() => {
    const n = new Map<string, number>();
    for (const s of songs) if (s.genre) n.set(s.genre, (n.get(s.genre) ?? 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([g]) => g);
  }, [songs]);
  const hasFeatured = songs.some((s) => s.featured);

  const list = useMemo(
    () => sortSongs(filterSongs(songs, filter, query), sort, (s) => counts.get(s).likes),
    // counts version is read via useSyncExternalStore above
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [songs, filter, query, sort, counts.getVersion()]
  );

  const title = filter.kind === 'genre' ? filter.genre : filter.kind === 'featured' ? 'Featured' : 'All songs';
  const isActive = (f: SongFilter) =>
    f.kind === filter.kind && (f.kind !== 'genre' || (filter.kind === 'genre' && f.genre === filter.genre));
  const stat = (s: Song) =>
    sort === 'plays' ? `${formatCount(s.plays)} plays` : sort === 'likes' ? `${formatCount(counts.get(s).likes)} likes` : '';

  return (
    <div className="screen all-songs">
      <button className="back-button" onClick={onBack}>
        <ChevronLeftIcon /> Radio
      </button>
      <div className="screen__title-row">
        <h1 className="screen__title">{title}</h1>
        <span className="muted">{list.length} songs</span>
      </div>

      <div className="all-songs__actions">
        <button className="cta" onClick={() => player.playQueue(list, 0)} disabled={!list.length}>
          <PlayIcon /> Play
        </button>
        <button className="cta cta--secondary" onClick={() => player.playQueue(shuffle(list))} disabled={!list.length}>
          <ShuffleIcon /> Shuffle
        </button>
      </div>

      <input
        className="search-input"
        type="search"
        placeholder={`Filter ${title.toLowerCase()}`}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        autoCorrect="off"
        autoCapitalize="none"
      />

      <label className="sort-select">
        <span className="muted">Sort</span>
        <select value={sort} onChange={(e) => setSort(e.target.value as SongSort)}>
          {SONG_SORTS.map((s) => (
            <option key={s.id} value={s.id}>{s.label}</option>
          ))}
        </select>
      </label>

      <div className="chips chips--scroll">
        <button className={`chip${isActive({ kind: 'all' }) ? ' is-active' : ''}`} onClick={() => setFilter({ kind: 'all' })}>All</button>
        {hasFeatured && (
          <button className={`chip${isActive({ kind: 'featured' }) ? ' is-active' : ''}`} onClick={() => setFilter({ kind: 'featured' })}>Featured</button>
        )}
        {genres.map((g) => (
          <button key={g} className={`chip${isActive({ kind: 'genre', genre: g }) ? ' is-active' : ''}`} onClick={() => setFilter({ kind: 'genre', genre: g })}>
            {g}
          </button>
        ))}
      </div>

      {!list.length && <p className="notice">No songs match.</p>}
      <div className="song-list">
        {list.map((song, i) => (
          <SongRow key={song.key} song={song} active={song.key === currentKey} stat={stat(song)} onPlay={() => player.playQueue(list, i)} />
        ))}
      </div>
    </div>
  );
}
