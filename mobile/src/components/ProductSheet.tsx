import { analytics } from '../lib/analytics';
import { useEffect, useState } from 'react';
import { Browser } from '@capacitor/browser';
import { cart, defaultChoice, findVariant, formatPrice, SHOP_ROOT, sized, type ShopProduct } from '../lib/shop';
import { Sheet } from './Sheet';
import { ImageViewer } from './ImageViewer';

export function ProductSheet({ product, onClose, onAdded }: { product: ShopProduct | null; onClose: () => void; onAdded: () => void }) {
  const [choice, setChoice] = useState<string[]>([]);
  const [zoomAt, setZoomAt] = useState<number | null>(null);
  useEffect(() => {
    setChoice(product ? defaultChoice(product) : []);
    setZoomAt(null);
  }, [product]);
  if (!product) return null;

  const variant = findVariant(product, choice);
  const canAdd = Boolean(variant?.available);
  const image = variant?.image || product.image;
  const images = [image, ...product.images.filter((src) => src !== image)].slice(0, 8);

  // Which values of option i still lead to an available variant, given the others.
  const possible = (i: number, value: string) =>
    product.variants.some((v) => v.available && v.options[i] === value && product.options.every((_, j) => j === i || v.options[j] === choice[j]));

  return (
    <>
    {zoomAt !== null && (
      <ImageViewer images={images.map((src) => sized(src, 2000))} start={zoomAt} title={product.title} onClose={() => setZoomAt(null)} />
    )}
    <Sheet
      open
      title="Product"
      onClose={onClose}
      footer={
        <button
          className="cta product-add"
          disabled={!canAdd}
          onClick={() => {
            if (!variant) return;
            cart.add(product, variant);
            analytics.event('add_to_cart', { item_id: product.handle.slice(0, 100), item_name: product.title.slice(0, 100), value: variant.price, currency: 'USD' });
            onAdded();
          }}
        >
          {canAdd ? 'Add to cart' : 'Not available in this combination'}
        </button>
      }
    >
      <div className="product-gallery">
        {images.map((src, i) => (
          <button key={src} className="product-gallery__open" onClick={() => setZoomAt(i)} aria-label="Zoom into this picture">
            <img src={sized(src, 800)} alt="" className="product-gallery__img" />
          </button>
        ))}
      </div>
      <h2 className="product-title">{product.title}</h2>
      <p className="product-price">
        {variant ? formatPrice(variant.price) : formatPrice(product.price)}
        {variant && variant.compareAt > variant.price && <s className="muted"> {formatPrice(variant.compareAt)}</s>}
      </p>

      {product.options.map((option, i) => (
        <fieldset key={option.name} className="option-group">
          <legend>
            {option.name}: <strong>{choice[i]}</strong>
          </legend>
          <div className="chips">
            {option.values.map((value) => (
              <button
                key={value}
                className={`chip${choice[i] === value ? ' is-active' : ''}${possible(i, value) ? '' : ' is-unavailable'}`}
                onClick={() => setChoice((c) => c.map((x, j) => (j === i ? value : x)))}
                aria-pressed={choice[i] === value}
              >
                {value}
              </button>
            ))}
          </div>
        </fieldset>
      ))}

      <button className="link-button product-link" onClick={() => Browser.open({ url: `${SHOP_ROOT}/products/${product.handle}` })}>
        Full details on stashbox.ai
      </button>
    </Sheet>
    </>
  );
}
