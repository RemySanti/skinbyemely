/**
 * Google tag: GA4 + Google Ads. Events go to GA4 only; Ads just gets its base tag.
 */
import type { Cart, CartItem } from '../services/cartService';

const GOOGLE_ADS_ID = 'AW-17772761578';
/** GA4 property skinbyemely.com (569389671). Set to '' to turn GA4 events off. */
const GA4_ID: string = 'G-1M4EWNVYE1';

const CHECKOUT_PENDING_KEY = 'sbe_checkout_pending';

function gtag(..._args: unknown[]) {
  const w = window as any;
  w.dataLayer = w.dataLayer || [];
  // Must be the `arguments` object: Google's tag silently ignores plain arrays.
  w.dataLayer.push(arguments);
}

/** Call once, before the first render, so page effects can't send events ahead of the config. */
export function initAnalytics() {
  gtag('js', new Date());
  if (GA4_ID) gtag('config', GA4_ID);
  gtag('config', GOOGLE_ADS_ID);

  document.addEventListener('click', trackLinkClick, true);

  // Keep localhost and preview deploys out of the reports.
  if (!/(^|\.)skinbyemely\.com$/.test(window.location.hostname)) return;
  const script = document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${GA4_ID || GOOGLE_ADS_ID}`;
  document.head.appendChild(script);
}

export function trackEvent(name: string, params: Record<string, unknown> = {}) {
  if (!GA4_ID || typeof window === 'undefined') return;
  gtag('event', name, { ...params, send_to: GA4_ID });
}

function trackLinkClick(event: MouseEvent) {
  const link = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
  if (!link) return;

  let name: string;
  if (link.protocol === 'tel:') name = 'click_call';
  else if (link.hostname === 'book.squareup.com') name = 'click_book';
  else if (link.hostname === 'www.google.com' && link.pathname.startsWith('/maps')) name = 'click_directions';
  else return;

  trackEvent(name, {
    link_url: link.href,
    link_text: link.textContent?.trim().slice(0, 100),
    click_location: link.closest('header, nav, footer, section[id]')?.id
      || link.closest('header, nav, footer')?.tagName.toLowerCase()
      || 'page',
  });
}

type TrackedItem = Pick<CartItem, 'productId' | 'name' | 'price' | 'quantity'>;

function ecommerceParams(items: TrackedItem[]) {
  return {
    currency: 'USD',
    value: Number(items.reduce((sum, item) => sum + item.price * item.quantity, 0).toFixed(2)),
    items: items.map((item) => ({
      item_id: item.productId,
      item_name: item.name,
      price: item.price,
      quantity: item.quantity,
    })),
  };
}

export function trackAddToCart(item: TrackedItem) {
  trackEvent('add_to_cart', ecommerceParams([item]));
}

export function trackBeginCheckout(cart: Cart) {
  trackEvent('begin_checkout', ecommerceParams(cart.items));
  try {
    localStorage.setItem(CHECKOUT_PENDING_KEY, `web-${Date.now()}`);
  } catch {
    // Storage blocked: the purchase event is skipped rather than risk a false one.
  }
}

/**
 * Call on confirmed payment, before the cart is cleared. Only counts when a checkout was
 * started in this browser, so reloading or opening /order-success directly sends nothing.
 * Value is the cart subtotal; shipping, tax and promo codes are only known to Stripe.
 */
export function trackPurchase(cart: Cart) {
  try {
    const transactionId = localStorage.getItem(CHECKOUT_PENDING_KEY);
    if (!transactionId || cart.items.length === 0) return;
    localStorage.removeItem(CHECKOUT_PENDING_KEY);
    trackEvent('purchase', { transaction_id: transactionId, ...ecommerceParams(cart.items) });
  } catch {
    // Never let tracking break the confirmation page.
  }
}
