import { describe, expect, it, vi } from 'vitest';

vi.mock('@capacitor/preferences', () => ({ Preferences: { get: vi.fn(async () => ({ value: null })), set: vi.fn(async () => undefined) } }));

import { Cart, categories, defaultChoice, findVariant, normalizeProduct, searchProducts, sized } from '../src/lib/shop';

const tee = {
  id: 1,
  title: 'Stashbox Tee',
  handle: 'stashbox-tee',
  product_type: 'T-Shirt',
  options: [
    { name: 'Color', values: ['Red', 'Black'] },
    { name: 'Size', values: ['S', 'M'] }
  ],
  images: [{ src: 'https://cdn.shopify.com/s/files/tee.jpg?v=1' }],
  variants: [
    { id: 11, title: 'Red / S', option1: 'Red', option2: 'S', option3: null, price: '19.00', compare_at_price: null, available: false, featured_image: null },
    { id: 12, title: 'Red / M', option1: 'Red', option2: 'M', option3: null, price: '19.00', compare_at_price: null, available: true, featured_image: { src: 'https://cdn.shopify.com/red.jpg' } },
    { id: 13, title: 'Black / S', option1: 'Black', option2: 'S', option3: null, price: '21.00', compare_at_price: '25.00', available: true, featured_image: null }
  ]
};
const mug = {
  id: 2, title: 'Mug', handle: 'mug', product_type: 'Mug',
  options: [{ name: 'Title', values: ['Default Title'] }],
  images: [], variants: [{ id: 21, title: 'Default Title', option1: 'Default Title', price: '9.99', available: true }]
};

describe('shop', () => {
  const p = normalizeProduct(tee)!;
  const m = normalizeProduct(mug)!;

  it('normalizes products and picks the lowest available price', () => {
    expect(p).toMatchObject({ handle: 'stashbox-tee', type: 'T-Shirt', price: 19, available: true });
    expect(p.variants[2]).toMatchObject({ price: 21, compareAt: 25 });
    expect(m.options).toEqual([]); // placeholder option hidden
    expect(normalizeProduct({ id: 3, handle: 'x', variants: [] })).toBeNull();
  });

  it('defaults to the first available variant and finds by options', () => {
    expect(defaultChoice(p)).toEqual(['Red', 'M']);
    expect(findVariant(p, ['Black', 'S'])?.id).toBe(13);
    expect(findVariant(p, ['Black', 'M'])).toBeUndefined();
    expect(findVariant(m, [])?.id).toBe(21);
  });

  it('filters, ranks categories and resizes CDN images', () => {
    expect(categories([p, m, p])).toEqual(['T-Shirt', 'Mug']);
    expect(searchProducts([p, m], 'tee', '').map((x) => x.id)).toEqual([1]);
    expect(searchProducts([p, m], '', 'Mug').map((x) => x.id)).toEqual([2]);
    expect(sized('https://cdn.shopify.com/a.jpg?v=1', 400)).toBe('https://cdn.shopify.com/a.jpg?v=1&width=400');
    expect(sized('https://other/a.jpg', 400)).toBe('https://other/a.jpg');
  });

  it('builds a cart and a Shopify checkout link', () => {
    const cart = new Cart(false);
    cart.add(p, p.variants[1]);
    cart.add(p, p.variants[1]);
    cart.add(m, m.variants[0]);
    expect(cart.count()).toBe(3);
    expect(cart.total()).toBe(47.99);
    expect(cart.snapshot()[1].variantTitle).toBe('');
    expect(cart.checkoutUrl()).toBe('https://stashbox.ai/cart/12:2,21:1?utm_source=stashbox_radio_app&utm_medium=app');
    cart.setQty(12, 0);
    expect(cart.count()).toBe(1);
    cart.setQty(21, 99);
    expect(cart.count()).toBe(10);
  });
});

import { newestFirst, normalizeCollections, shortTitle } from '../src/lib/shop';

describe('shop collections and order', () => {
  it('orders collections with Stashbox first and hides empty and catch-all ones', () => {
    const list = normalizeCollections([
      { handle: 'bugs', title: 'Bugs', products_count: 14 },
      { handle: 'psychedelic', title: 'Psychedelic Vibrant Bespoke Original Artwork', products_count: 38 },
      { handle: 'guitars', title: 'Guitars', products_count: 22 },
      { handle: 'trains', title: 'Trains', products_count: 23, image: { src: 't.jpg' } },
      { handle: 'waves', title: 'Waves - Surfing, Ocean, Vibrant Creative Ocean Waves Designs', products_count: 115, image: { src: 'w.jpg' } },
      { handle: 'stashbox', title: 'Stashbox Music Merch', products_count: 48, image: { src: 's.jpg' } },
      { handle: 'prints', title: 'Prints', products_count: 0 },
      { handle: 'latest-added-products', title: 'Latest Added Products', products_count: 561 }
    ]);
    expect(list.map((c) => c.handle)).toEqual(['stashbox', 'guitars', 'waves', 'psychedelic', 'bugs', 'trains']);
    expect(list[2].title).toBe('Waves');
    expect(shortTitle('Characters - Models')).toBe('Characters - Models');
  });

  it('sorts newest first', () => {
    // A re-published old item must not jump ahead of a newly added one.
    const shoes = normalizeProduct({ ...tee, id: 5, created_at: '2023-08-10T00:00:00Z', published_at: '2026-07-05T00:00:00Z' })!;
    const tshirt = normalizeProduct({ ...tee, id: 6, created_at: '2026-04-13T00:00:00Z', published_at: '2026-04-13T00:00:00Z' })!;
    expect(newestFirst([shoes, tshirt]).map((p) => p.id)).toEqual([6, 5]);
  });
});
