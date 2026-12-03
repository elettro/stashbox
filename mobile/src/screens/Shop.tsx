import { useEffect, useMemo, useState } from 'react';
import { Browser } from '@capacitor/browser';
import {
  categories,
  formatPrice,
  loadCollectionProducts,
  loadCollections,
  loadProducts,
  searchProducts,
  storeSearchHandles,
  sized,
  type ShopCollection,
  type ShopProduct
} from '../lib/shop';
import { useCart } from '../hooks';
import { CartIcon } from '../components/Icons';
import { ProductSheet } from '../components/ProductSheet';
import { CartSheet } from '../components/CartSheet';

const PAGE = 40;

/** `songQuery` comes from Now Playing's Merch button: show that song's merch. */
export function Shop({ songQuery = '', songRequest = 0 }: { songQuery?: string; songRequest?: number }) {
  const [products, setProducts] = useState<ShopProduct[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [query, setQuery] = useState('');
  const [type, setType] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [selected, setSelected] = useState<ShopProduct | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [collections, setCollections] = useState<ShopCollection[]>([]);
  const [collection, setCollection] = useState<ShopCollection | null>(null);
  const [collectionProducts, setCollectionProducts] = useState<ShopProduct[] | null>(null);
  // Merch from Now Playing: the store's own search for that song, shown here.
  const [songHandles, setSongHandles] = useState<string[] | null>(null);
  const [songLabel, setSongLabel] = useState('');
  useEffect(() => {
    if (!songQuery || !songRequest) return;
    let live = true;
    setCollection(null);
    setType('');
    setQuery('');
    setSongLabel(songQuery);
    setSongHandles(null);
    window.scrollTo({ top: 0 });
    storeSearchHandles(songQuery)
      .then((h) => live && setSongHandles(h))
      .catch(() => live && setSongHandles([]));
    return () => {
      live = false;
    };
  }, [songQuery, songRequest]);
  const lines = useCart();
  const cartCount = lines.reduce((n, l) => n + l.qty, 0);

  const load = (isLive: () => boolean = () => true) => {
    setStatus('loading');
    loadProducts()
      .then((p) => {
        if (!isLive()) return;
        setProducts(p);
        setStatus('ready');
      })
      .catch(() => isLive() && setStatus('error'));
  };

  useEffect(() => {
    let live = true;
    load(() => live);
    loadCollections()
      .then((c) => live && setCollections(c))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  // Open a collection: fetch its products (cached), reset the type filter.
  useEffect(() => {
    setCollectionProducts(null);
    setType('');
    if (!collection) return;
    let live = true;
    loadCollectionProducts(collection.handle)
      .then((p) => {
        if (live) setCollectionProducts(p);
      })
      .catch(() => {
        if (live) setCollectionProducts([]);
      });
    return () => {
      live = false;
    };
  }, [collection]);

  useEffect(() => {
    setShown(PAGE);
  }, [query, type, collection]);
  const source = collection ? collectionProducts ?? [] : products;
  const types = useMemo(() => categories(source), [source]);
  const songMode = Boolean(songLabel) && !query.trim() && !collection;
  const songResults = useMemo(() => {
    if (!songMode) return null;
    const byHandle = new Map(products.map((p) => [p.handle, p]));
    // Store search first; if it found nothing we have, fall back to matching titles here.
    const found = (songHandles ?? []).map((h) => byHandle.get(h)).filter((p): p is ShopProduct => Boolean(p));
    return found.length ? found : searchProducts(products, songLabel, '');
  }, [songMode, songHandles, products, songLabel]);
  const songLoading = songMode && songHandles === null;
  const noSongMerch = songMode && !songLoading && songResults !== null && !songResults.length && products.length > 0;
  const results = useMemo(() => {
    if (songMode && songResults && songResults.length) return type ? songResults.filter((p) => p.type === type) : songResults;
    return searchProducts(source, query, type);
  }, [songMode, songResults, source, query, type]);
  const endSong = () => {
    setSongLabel('');
    setSongHandles(null);
  };
  const sourceLoading = collection ? collectionProducts === null : status === 'loading';

  return (
    <div className="screen shop">
      <div className="screen__title-row">
        <h1 className="screen__title">Shop</h1>
        <button className="cart-button" onClick={() => setCartOpen(true)} aria-label={`Cart, ${cartCount} items`}>
          <CartIcon />
          {cartCount > 0 && <span className="cart-button__badge">{cartCount}</span>}
        </button>
      </div>
      {collections.length > 0 && (
        <div className="collection-row" role="list" aria-label="Collections">
          {collections.map((c) => (
            <button
              key={c.handle}
              role="listitem"
              className={`collection-card${collection?.handle === c.handle ? ' is-active' : ''}`}
              onClick={() => { endSong(); setCollection(collection?.handle === c.handle ? null : c); }}
              aria-pressed={collection?.handle === c.handle}
            >
              {c.image ? (
                <img className="collection-card__img" src={sized(c.image, 400)} alt="" loading="lazy" />
              ) : (
                <span className="collection-card__img collection-card__img--blank">{c.title.slice(0, 1)}</span>
              )}
              <span className="collection-card__title">{c.title}</span>
            </button>
          ))}
        </div>
      )}

      <div className="collection-heading">
        <h2>{collection ? collection.title : songMode ? 'Merch' : 'Newest'}</h2>
        {collection && <button className="link-button" onClick={() => setCollection(null)}>Newest products</button>}
      </div>

      <input
        className="search-input"
        type="search"
        placeholder={collection ? `Search ${collection.title}` : 'Tees, shoes, mugs…'}
        value={query}
        onChange={(e) => { endSong(); setQuery(e.target.value); }}
        autoCorrect="off"
        autoCapitalize="none"
      />
      {types.length > 1 && (
        <div className="chips chips--scroll">
          <button className={`chip${type === '' ? ' is-active' : ''}`} onClick={() => setType('')}>All</button>
          {types.map((t) => (
            <button key={t} className={`chip${type === t ? ' is-active' : ''}`} onClick={() => setType(type === t ? '' : t)}>
              {t}
            </button>
          ))}
        </div>
      )}

      {sourceLoading && !source.length && <p className="notice">Loading…</p>}
      {status === 'error' && !products.length && (
        <div className="empty-state">
          <p>Couldn't load the shop. Check your connection.</p>
          <button className="cta" onClick={() => load()}>Try again</button>
        </div>
      )}
      {songMode && (
        <div className="shop__song">
          <span>
            {songLoading ? `Finding “${songLabel}” merch…` : noSongMerch ? `No “${songLabel}” merch yet. Here's everything in the shop.` : `Merch for “${songLabel}”`}
          </span>
          <button className="link-button" onClick={endSong}>Show all</button>
        </div>
      )}
      {!sourceLoading && status !== 'error' && !results.length && (
        <p className="notice">{query.trim() ? `Nothing matches “${query}”.` : 'Nothing here right now.'}</p>
      )}

      <div className="product-grid">
        {results.slice(0, shown).map((p) => (
          <button key={p.id} className="product-card" onClick={() => setSelected(p)}>
            <img className="product-card__img" src={sized(p.image, 400)} alt="" loading="lazy" />
            <span className="product-card__title">{p.title}</span>
            <span className="product-card__price">{formatPrice(p.price)}</span>
          </button>
        ))}
      </div>
      {results.length > shown && (
        <button className="cta cta--secondary shop__more" onClick={() => setShown((n) => n + PAGE)}>
          Show more ({results.length - shown})
        </button>
      )}
      {status === 'ready' && (
        <button className="link-button shop__site" onClick={() => Browser.open({ url: 'https://stashbox.ai' })}>
          Visit stashbox.ai
        </button>
      )}

      <ProductSheet
        product={selected}
        onClose={() => setSelected(null)}
        onAdded={() => {
          setSelected(null);
          setCartOpen(true);
        }}
      />
      <CartSheet open={cartOpen} onClose={() => setCartOpen(false)} />
    </div>
  );
}
