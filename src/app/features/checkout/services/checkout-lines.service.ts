import { Injectable, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { CART_ID_PATTERN, CHECKOUT_CART_ID_PARAM } from '@core/constants/checkout';
import { AuthService } from '@core/services/auth.service';
import { CartService } from '@core/services/cart.service';
import { ShoppingCartService } from '@features/cart/services/shopping-cart.service';
import { CartItem } from '@shared/models';

/**
 * The colour and size of a cart row: those of the variant the customer chose (COLOUR_NAME / SIZE_NAME of
 * shopping_cart/get), else the product's own first colour / size (rows that are not from the API).
 */
// CHANGED (new): shared by the Delivery Address and Payment order summaries.
export function cartRowOptions(item: CartItem): { color?: string; size?: string } {
  // CHANGED: or the variant and size a guest chose.
  const variant = item.apiDetails?.variant ?? item.guest?.variant;
  return {
    color: variant?.color ?? item.product.colors?.[0]?.name,
    size: variant?.size ?? item.product.sizes?.[0],
  };
}

/**
 * The cart rows one checkout is for, shared by Delivery Address and Payment. Provide it in the page
 * (`providers: [CheckoutLinesService]`), so it reads that page's URL:
 * - No `?cartId=`: the whole cart (Cart → Proceed to Checkout); place_order sends CART_ID 0.
 * - `?cartId=<CART_ID>`: only that cart row (Buy Now on the product page); place_order sends that CART_ID.
 * - A malformed cartId: no rows, so nothing can be ordered.
 * A single-product checkout's row carries its CART_ID only once shopping_cart/get has been read, so after a reload
 * (or when the row is not in memory) `loadMissingRow()` reads the cart once.
 */
// CHANGED (new): moved out of the Payment page (cartId, its rows and the cart re-read) so Delivery Address uses it too.
@Injectable()
export class CheckoutLinesService {
  private readonly cart = inject(CartService);
  private readonly shoppingCart = inject(ShoppingCartService);
  private readonly auth = inject(AuthService);

  /** `?cartId=` of this page: the CART_ID of a single-product order, or null for the whole cart. */
  readonly cartId = inject(ActivatedRoute).snapshot.queryParamMap.get(CHECKOUT_CART_ID_PARAM);
  private readonly cartIdValid = this.cartId === null || CART_ID_PATTERN.test(this.cartId);

  /** The whole cart, or just the one row of a single-product order. */
  readonly lines = computed(() => (this.cartIdValid ? this.cart.checkoutItems(this.cartId) : []));
  /** True while a row is out of stock or delisted: the order is blocked until it is removed. */
  readonly hasUnavailableItems = computed(() => this.lines().some((line) => !line.product.inStock));
  /** The rows the totals count: delisted products are left out (and block the order, as out-of-stock rows). */
  readonly purchasableLines = computed(() => this.lines().filter((line) => line.product.isActive !== false));

  /** Loading state of the cart re-read a single-product order needs after a page reload. */
  readonly syncStatus = signal<'idle' | 'loading' | 'error'>('idle');
  readonly syncError = signal('');

  /** Reads the cart once when this is a single-product order whose row is not in memory. */
  loadMissingRow(): void {
    if (this.cartId === null || !this.cartIdValid || this.lines().length) return;
    const customerId = this.auth.customerId();
    if (customerId === undefined) {
      this.syncStatus.set('error');
      this.syncError.set('A valid customer ID is unavailable. Sign in again to continue.');
      return;
    }
    this.syncStatus.set('loading');
    this.shoppingCart.getCart(customerId).subscribe({
      next: (items) => {
        this.cart.mergeFetchedItems(items);
        this.syncStatus.set('idle');
      },
      error: (error: unknown) => {
        this.syncError.set(error instanceof Error ? error.message : 'The shopping cart could not be loaded.');
        this.syncStatus.set('error');
      },
    });
  }
}
