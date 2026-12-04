import { analytics } from '../lib/analytics';
import { Browser } from '@capacitor/browser';
import { cart, formatPrice, sized } from '../lib/shop';
import { useCart } from '../hooks';
import { Sheet } from './Sheet';

export function CartSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const lines = useCart();
  const total = lines.reduce((n, l) => n + l.qty * l.price, 0);
  return (
    <Sheet
      open={open}
      title="Cart"
      onClose={onClose}
      footer={
        lines.length > 0 && (
          <button className="cta cart-checkout" onClick={() => {
              analytics.event('begin_checkout', { value: total, currency: 'USD', items_count: lines.reduce((n, l) => n + l.qty, 0) });
              void Browser.open({ url: cart.checkoutUrl() });
            }}>
            Checkout · {formatPrice(total)}
          </button>
        )
      }
    >
      {!lines.length ? (
        <p className="notice">Your cart is empty.</p>
      ) : (
        <>
          <ul className="cart-lines">
            {lines.map((l) => (
              <li key={l.variantId} className="cart-line">
                <img src={sized(l.image, 160)} alt="" className="cart-line__img" />
                <div className="cart-line__info">
                  <span className="cart-line__title">{l.title}</span>
                  {l.variantTitle && <span className="muted">{l.variantTitle}</span>}
                  <span>{formatPrice(l.price)}</span>
                </div>
                <div className="qty" aria-label={`Quantity ${l.qty}`}>
                  <button onClick={() => cart.setQty(l.variantId, l.qty - 1)} aria-label={l.qty === 1 ? 'Remove' : 'One fewer'}>−</button>
                  <span>{l.qty}</span>
                  <button onClick={() => cart.setQty(l.variantId, l.qty + 1)} aria-label="One more" disabled={l.qty >= 10}>+</button>
                </div>
              </li>
            ))}
          </ul>
          <div className="cart-total">
            <span>Subtotal</span>
            <strong>{formatPrice(total)}</strong>
          </div>
          <p className="muted cart-note">Shipping and tax are added at checkout.</p>
        </>
      )}
    </Sheet>
  );
}
