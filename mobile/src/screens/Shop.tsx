import { useEffect, useMemo, useState } from 'react';
import { Browser } from '@capacitor/browser';
import { categories, loadProducts, formatPrice, searchProducts, sized, type ShopProduct } from '../lib/shop';
import { useCart } from '../hooks';
import { BagIcon } from '../components/Icons';
import { ProductSheet } from '../components/ProductSheet';
import { CartSheet } from '../components/CartSheet';

const PAGE = 40;

export function Shop() {
  const [products, setProducts] = useState<ShopProduct[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [query, setQuery] = useState('');
  const [type, setType] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [selected, setSelected] = useState<ShopProduct | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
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
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => setShown(PAGE), [query, type]);
  const types = useMemo(() => categories(products), [products]);
  const results = useMemo(() => searchProducts(products, query, type), [products, query, type]);

  return (
    <div className="screen shop">
      <div className="screen__title-row">
        <h1 className="screen__title">Shop</h1>
        <button className="cart-button" onClick={() => setCartOpen(true)} aria-label={`Cart, ${cartCount} items`}>
          <BagIcon />
          {cartCount > 0 && <span className="cart-button__badge">{cartCount}</span>}
        </button>
      </div>
      <input
        className="search-input"
        type="search"
        placeholder="Tees, shoes, mugs…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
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

      {status === 'loading' && !products.length && <p className="notice">Loading the shop…</p>}
      {status === 'error' && !products.length && (
        <div className="empty-state">
          <p>Couldn't load the shop. Check your connection.</p>
          <button className="cta" onClick={() => load()}>Try again</button>
        </div>
      )}
      {status === 'ready' && !results.length && <p className="notice">Nothing matches “{query}”.</p>}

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
