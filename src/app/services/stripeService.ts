/**
 * Stripe Service
 * Handles interaction with the backend for Stripe operations
 */

import { projectId, publicAnonKey } from '../utils/supabase/info';

const API_BASE = `https://${projectId}.supabase.co/functions/v1/make-server-fd83a735`;

export interface StripeProduct {
  id: string;
  name: string;
  description: string | null;
  images: string[];
  price: number | null;
  priceId: string | null;
  currency: string;
  metadata: Record<string, string>;
}

let seededProducts: StripeProduct[] | null = null;

/**
 * The old Square import created photo-less copies of products (tagged with source_id).
 * Keep those out of the shop until a photo is added in Stripe. Products made by hand
 * in Stripe always show. scripts/prerender.mjs uses this too, via entry-server.
 */
export function isShopProduct(product: StripeProduct): boolean {
  return product.images?.length > 0 || !product.metadata?.source_id;
}

interface CheckoutItem {
  productId: string;
  priceId: string;
  name: string;
  price: number;
  quantity: number;
}

export const stripeService = {
  /** Products known before any fetch (build-time prerender data). */
  seedProducts(products: StripeProduct[]) {
    seededProducts = products;
  },

  getCachedProducts(): StripeProduct[] | null {
    return seededProducts;
  },

  /**
   * Check if backend is healthy and configured
   */
  async checkHealth() {
    try {
        const response = await fetch(`${API_BASE}/health`, {
            headers: {
                'Authorization': `Bearer ${publicAnonKey}`
            }
        });
        if (!response.ok) return { status: 'error', configured: false };
        return await response.json();
    } catch (e) {
        return { status: 'unreachable', configured: false };
    }
  },

  /**
   * Create a Payment Intent for Embedded Checkout (Legacy/Complex)
   */
  async createPaymentIntent(items: { price: number; quantity?: number }[], secretKey?: string) {
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${publicAnonKey}`
    };

    if (secretKey) {
        headers['X-Stripe-Secret-Key'] = secretKey;
    }

    const response = await fetch(`${API_BASE}/stripe-create-payment-intent`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        items,
        secretKey // Optional, passed in body as fallback
      }),
    });

    if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Payment creation failed');
    }

    return await response.json();
  },

  /**
   * Create a Hosted Checkout Session (Simple/Robust).
   * A saved cart can hold a price Emely has since replaced in Stripe, which Stripe
   * rejects. If so, pull current prices and try once more.
   */
  async createCheckoutSession(items: CheckoutItem[]): Promise<{ url?: string }> {
    try {
      return await this.requestCheckoutSession(items);
    } catch (error: any) {
      if (!/price|product/i.test(error?.message ?? '')) throw error;
      console.warn('Checkout rejected, retrying with current prices:', error.message);
      await this.refreshProductCache();
      const products = await this.getProducts();
      const current = items.map(item => {
        const product = products.find(p => p.id === item.productId);
        if (!product?.priceId || !product.price) {
          throw new Error(`${item.name} is no longer available. Please remove it from your cart to check out.`);
        }
        return { ...item, priceId: product.priceId, price: product.price };
      });
      return await this.requestCheckoutSession(current);
    }
  },

  async requestCheckoutSession(items: CheckoutItem[]): Promise<{ url?: string }> {
     const response = await fetch(`${API_BASE}/stripe-create-checkout-session`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${publicAnonKey}`
        },
        body: JSON.stringify({
            items,
            successUrl: window.location.origin + '/order-success',
            cancelUrl: window.location.origin + '/cart',
        }),
     });

     if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Failed to create checkout session');
     }

     return await response.json();
  },

  /**
   * Fetch all active Stripe products
   */
  async getProducts(): Promise<StripeProduct[]> {
    try {
      const response = await fetch(`${API_BASE}/stripe-products`, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${publicAnonKey}`
        },
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Failed to fetch products');
      }

      const data = await response.json();
      return (data.products || []).filter(isShopProduct);
    } catch (error) {
      console.error('Error fetching Stripe products:', error);
      throw error;
    }
  },

  /**
   * Refresh the product cache from Stripe
   * Should be called from Owner Dashboard after adding/updating products
   */
  async refreshProductCache(): Promise<{ success: boolean; count: number; hidden: string[]; message: string }> {
    try {
      const response = await fetch(`${API_BASE}/stripe-products-refresh`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${publicAnonKey}`
        },
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Failed to refresh product cache');
      }

      const data = await response.json();
      return {
        success: data.success,
        count: (data.products || []).filter(isShopProduct).length,
        hidden: (data.products || []).filter((p: StripeProduct) => !isShopProduct(p)).map((p: StripeProduct) => p.name),
        message: data.message
      };
    } catch (error) {
      console.error('Error refreshing product cache:', error);
      throw error;
    }
  }
};
