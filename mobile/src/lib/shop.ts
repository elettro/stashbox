import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';

/** Stashbox.ai Shopify store. The public product feed needs no token. */
export const SHOP_ROOT = 'https://stashbox.ai';
const PAGE_SIZE = 250;
const MAX_PAGES = 8;

export interface ShopVariant {
  id: number;
  title: string;
  options: string[];
  price: number;
  compareAt: number;
  available: boolean;
  image: string;
}

export interface ShopProduct {
  id: number;
  handle: string;
  title: string;
  type: string;
  image: string;
  images: string[];
  options: { name: string; values: string[] }[];
  variants: ShopVariant[];
  /** When the product was added to the store (ms), for newest-first. */
  createdAt: number;
  /** Lowest available price. */
  price: number;
  available: boolean;
}

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const clean = (v: unknown) => String(v ?? '').trim();
const money = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** Shopify CDN resizing, so the grid doesn't download 2048px images. */
export function sized(url: string, width: number): string {
  if (!url || !/cdn\.shopify\.com/.test(url)) return url;
  return `${url}${url.includes('?') ? '&' : '?'}width=${width}`;
}

export function normalizeProduct(raw: Json): ShopProduct | null {
  const variants: ShopVariant[] = (Array.isArray(raw.variants) ? raw.variants : []).map((v: Json) => ({
    id: Number(v.id),
    title: clean(v.title),
    options: [v.option1, v.option2, v.option3].filter((o) => o != null).map(clean),
    price: money(v.price),
    compareAt: money(v.compare_at_price),
    available: v.available !== false,
    image: clean(v.featured_image?.src)
  }));
  const images = (Array.isArray(raw.images) ? raw.images : []).map((i: Json) => clean(i.src)).filter(Boolean);
  if (!raw.id || !clean(raw.handle) || !variants.length) return null;
  const available = variants.filter((v) => v.available);
  const options = (Array.isArray(raw.options) ? raw.options : [])
    .map((o: Json) => ({ name: clean(o.name), values: (Array.isArray(o.values) ? o.values : []).map(clean) }))
    // Hide Shopify's placeholder option on single-variant products.
    .filter((o: { name: string; values: string[] }) => !(o.name === 'Title' && o.values.length === 1 && o.values[0] === 'Default Title'));
  return {
    id: Number(raw.id),
    handle: clean(raw.handle),
    title: clean(raw.title),
    type: clean(raw.product_type) || 'Other',
    image: images[0] || variants[0].image,
    images,
    options,
    variants,
    // created_at, not published_at: re-publishing old items (e.g. the shoes,
    // re-published Jul 2026) must not make them "newest". Matches the
    // store's "Latest Added Products" collection.
    createdAt: Date.parse(clean(raw.created_at || raw.published_at)) || 0,
    price: Math.min(...(available.length ? available : variants).map((v) => v.price)),
    available: available.length > 0
  };
}

export async function fetchProducts(signal?: AbortSignal, path = '/products.json'): Promise<ShopProduct[]> {
  const out: ShopProduct[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const response = await fetch(`${SHOP_ROOT}${path}?limit=${PAGE_SIZE}&page=${page}`, {
      headers: { Accept: 'application/json' },
      signal
    });
    if (!response.ok) throw new Error(`Shop request failed (${response.status})`);
    const body = (await response.json()) as Json;
    const rows: Json[] = Array.isArray(body.products) ? body.products : [];
    for (const row of rows) {
      const product = normalizeProduct(row);
      if (product?.available) out.push(product);
    }
    if (rows.length < PAGE_SIZE) break;
  }
  return out;
}

export function newestFirst(products: ShopProduct[]): ShopProduct[] {
  return products.slice().sort((a, b) => b.createdAt - a.createdAt);
}

let productsJob: Promise<ShopProduct[]> | null = null;

/** Products for this app session, fetched once (retry after a failure). */
export function loadProducts(): Promise<ShopProduct[]> {
  if (!productsJob) {
    // Landing page shows the newest products first.
    productsJob = fetchProducts().then(newestFirst);
    productsJob.catch(() => {
      productsJob = null;
    });
  }
  return productsJob;
}

// ── Collections ─────────────────────────────────────────────────────

export interface ShopCollection {
  handle: string;
  title: string;
  image: string;
  count: number;
}

/** Collections hidden from the row: catch-alls that just repeat the whole store. */
const HIDDEN_COLLECTIONS = new Set(['latest-added-products', 'all', 'frontpage']);
/** Shown first, in this order, when present. */
const PINNED_COLLECTIONS = ['stashbox', 'guitars', 'waves', 'psychedelic'];

/** Short display name: "Waves - Surfing, Ocean…" -> "Waves". */
export function shortTitle(title: string): string {
  if (title.length <= 24) return title;
  const short = title.split(/,\s| - | – /)[0].trim();
  return short || title;
}

export function normalizeCollections(rows: Json[]): ShopCollection[] {
  const list = rows
    .map((c) => ({
      handle: clean(c.handle),
      title: shortTitle(clean(c.title)),
      image: clean(c.image?.src),
      count: Number(c.products_count) || 0
    }))
    .filter((c) => c.handle && c.count > 0 && !HIDDEN_COLLECTIONS.has(c.handle));
  const rank = (c: ShopCollection) => {
    const i = PINNED_COLLECTIONS.indexOf(c.handle);
    return i === -1 ? PINNED_COLLECTIONS.length : i;
  };
  // Dean's order first (Stashbox, Guitars, Waves, Psychedelic), then A–Z.
  return list.sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }));
}

let collectionsJob: Promise<ShopCollection[]> | null = null;

export function loadCollections(): Promise<ShopCollection[]> {
  if (!collectionsJob) {
    collectionsJob = fetch(`${SHOP_ROOT}/collections.json?limit=250`, { headers: { Accept: 'application/json' } })
      .then((r) => {
        if (!r.ok) throw new Error(`Collections request failed (${r.status})`);
        return r.json() as Promise<Json>;
      })
      .then((body) => normalizeCollections(Array.isArray(body.collections) ? body.collections : []));
    collectionsJob.catch(() => {
      collectionsJob = null;
    });
  }
  return collectionsJob;
}

const collectionJobs = new Map<string, Promise<ShopProduct[]>>();

/** One collection's products, fetched once per app session. */
export function loadCollectionProducts(handle: string): Promise<ShopProduct[]> {
  let job = collectionJobs.get(handle);
  if (!job) {
    job = fetchProducts(undefined, `/collections/${encodeURIComponent(handle)}/products.json`);
    collectionJobs.set(handle, job);
    job.catch(() => collectionJobs.delete(handle));
  }
  return job;
}

/** Product handles linked from the main part of a store search results page, in order. */
export function handlesFromSearchPage(html: string): string[] {
  const main = /<main[\s\S]*?<\/main>/i.exec(html)?.[0] ?? html;
  const seen = new Set<string>();
  for (const m of main.matchAll(/\/products\/([a-z0-9][a-z0-9-]*)/gi)) seen.add(m[1].toLowerCase());
  return [...seen];
}

/**
 * The store's own search, the same results stashbox.ai/search?q= shows (what the
 * Merch button used to open in the browser). The store doesn't allow this from a
 * web page, so the app asks through the native HTTP layer; in the browser preview
 * it fails and the Shop falls back to matching product titles.
 */
export async function storeSearchHandles(query: string): Promise<string[]> {
  const q = query.trim();
  if (!q) return [];
  const url = `${SHOP_ROOT}/search?q=${encodeURIComponent(q)}&type=product&options%5Bprefix%5D=last`;
  if (Capacitor.isNativePlatform()) {
    const response = await CapacitorHttp.get({ url, responseType: 'text', headers: { Accept: 'text/html' } });
    if (response.status >= 400) throw new Error(`Store search failed (${response.status})`);
    return handlesFromSearchPage(String(response.data ?? ''));
  }
  const response = await fetch(url, { headers: { Accept: 'text/html' } });
  if (!response.ok) throw new Error(`Store search failed (${response.status})`);
  return handlesFromSearchPage(await response.text());
}

/** Category chips: types with the most products first, rest grouped under the list. */
export function categories(products: ShopProduct[]): string[] {
  const counts = new Map<string, number>();
  for (const p of products) counts.set(p.type, (counts.get(p.type) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t);
}

export function searchProducts(products: ShopProduct[], query: string, type: string): ShopProduct[] {
  const q = query.trim().toLowerCase();
  return products.filter((p) => (!type || p.type === type) && (!q || p.title.toLowerCase().includes(q) || p.type.toLowerCase().includes(q)));
}

/** The variant matching the chosen option values, if any. */
export function findVariant(product: ShopProduct, chosen: string[]): ShopVariant | undefined {
  return product.variants.find((v) => product.options.every((_, i) => v.options[i] === chosen[i]));
}

/** Default choice: the first available variant's options. */
export function defaultChoice(product: ShopProduct): string[] {
  const v = product.variants.find((x) => x.available) ?? product.variants[0];
  return product.options.map((_, i) => v.options[i] ?? '');
}

export function formatPrice(n: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n);
}

// ── Cart ────────────────────────────────────────────────────────────

export interface CartLine {
  variantId: number;
  productHandle: string;
  title: string;
  variantTitle: string;
  price: number;
  image: string;
  qty: number;
}

const CART_KEY = 'shop.cart.v1';
const MAX_QTY = 10;

type Listener = (lines: CartLine[]) => void;

export class Cart {
  private lines: CartLine[] = [];
  private listeners = new Set<Listener>();

  constructor(private persist = true) {}

  async load(): Promise<void> {
    if (!this.persist) return;
    try {
      const { value } = await Preferences.get({ key: CART_KEY });
      const parsed = value ? (JSON.parse(value) as CartLine[]) : [];
      if (Array.isArray(parsed)) this.set(parsed.filter((l) => l && l.variantId && l.qty > 0), false);
    } catch {
      /* start empty */
    }
  }

  snapshot = () => this.lines;

  subscribe = (listener: Listener) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  count(): number {
    return this.lines.reduce((n, l) => n + l.qty, 0);
  }

  total(): number {
    return Math.round(this.lines.reduce((n, l) => n + l.qty * l.price, 0) * 100) / 100;
  }

  add(product: ShopProduct, variant: ShopVariant, qty = 1): void {
    const existing = this.lines.find((l) => l.variantId === variant.id);
    if (existing) return this.setQty(variant.id, existing.qty + qty);
    this.set([
      ...this.lines,
      {
        variantId: variant.id,
        productHandle: product.handle,
        title: product.title,
        variantTitle: product.options.length ? variant.title : '',
        price: variant.price,
        image: variant.image || product.image,
        qty: Math.min(MAX_QTY, qty)
      }
    ]);
  }

  setQty(variantId: number, qty: number): void {
    const next = qty <= 0
      ? this.lines.filter((l) => l.variantId !== variantId)
      : this.lines.map((l) => (l.variantId === variantId ? { ...l, qty: Math.min(MAX_QTY, qty) } : l));
    this.set(next);
  }

  clear(): void {
    this.set([]);
  }

  /** Shopify cart permalink: opens checkout with these items. */
  checkoutUrl(): string {
    const items = this.lines.map((l) => `${l.variantId}:${l.qty}`).join(',');
    return `${SHOP_ROOT}/cart/${items}?utm_source=stashbox_radio_app&utm_medium=app`;
  }

  private set(lines: CartLine[], save = true): void {
    this.lines = lines;
    for (const listener of this.listeners) listener(lines);
    if (save && this.persist) void Preferences.set({ key: CART_KEY, value: JSON.stringify(lines) }).catch(() => undefined);
  }
}

export const cart = new Cart();
