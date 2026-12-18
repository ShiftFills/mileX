import { CurrencyPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { APP_ROUTES } from '@core/constants/app-routes';
import { CART_CHECKOUT_PARAM, CHECKOUT_STEPS, FREE_SHIPPING_THRESHOLD, PINCODE_PATTERN } from '@core/constants/checkout';
import { AuthService } from '@core/services/auth.service';
import { CartService, guestRowKey } from '@core/services/cart.service';
import { ProductCatalogService } from '@core/services/product-catalog.service';
import { ProductImageDisplayService } from '@core/services/product-image-display.service';
import { ToastService } from '@core/services/toast.service';
import { WishlistService } from '@core/services/wishlist.service';
import { GuestCartMergeResult, GuestCartMergeService } from '@features/cart/services/guest-cart-merge.service';
import { ShoppingCartService } from '@features/cart/services/shopping-cart.service';
import { OfferService } from '@features/offers/services/offer.service';
import { Alert } from '@shared/components/alert/alert';
import { Badge } from '@shared/components/badge/badge';
import { Button } from '@shared/components/button/button';
import { Card } from '@shared/components/card/card';
import { Input } from '@shared/components/input/input';
import { LoadingSpinner } from '@shared/components/loading-spinner/loading-spinner';
import { PageHeading } from '@shared/components/page-heading/page-heading';
import { Stepper } from '@shared/components/stepper/stepper';
// CHANGED: CartQuantityAction (the quantity buttons).
import { CartItem, CartQuantityAction } from '@shared/models';
import { eventValue } from '@shared/utils/form-events';
import { Observable, finalize, map, of, switchMap, tap } from 'rxjs';

/** Stock counts at or below this are surfaced as "Only N left". */
const LOW_STOCK_LIMIT = 10;
const DEFAULT_MAX_QUANTITY = 10;

type PincodeState = 'idle' | 'available' | 'invalid';
type PendingCartAction = 'save' | 'remove';

@Component({
  selector: 'app-cart',
  imports: [Alert, Badge, Button, Card, CurrencyPipe, Input, LoadingSpinner, PageHeading, Stepper],
  templateUrl: './cart.html',
  styleUrl: './cart.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // CHANGED (new): each cart and saved-for-later row shows its product's own image (signed S3 URL).
  providers: [ProductImageDisplayService],
})
export class Cart {
  protected readonly cart = inject(CartService);
  protected readonly catalog = inject(ProductCatalogService);
  // CHANGED (new)
  protected readonly productImages = inject(ProductImageDisplayService);
  private readonly auth = inject(AuthService);
  private readonly shoppingCart = inject(ShoppingCartService);
  private readonly wishlist = inject(WishlistService);
  private readonly offers = inject(OfferService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  // CHANGED (new)
  private readonly route = inject(ActivatedRoute);
  // CHANGED (new): moves a guest's rows into the customer's cart once they are signed in.
  private readonly guestCartMerge = inject(GuestCartMergeService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly routes = APP_ROUTES;
  protected readonly steps = CHECKOUT_STEPS;
  protected readonly freeShippingThreshold = FREE_SHIPPING_THRESHOLD;
  private readonly apiCartStatus = signal<'idle' | 'loading' | 'success' | 'error'>('idle');
  private readonly apiCartError = signal('');
  /** CART_IDs with a save-for-later or delete request in flight; blocks repeat clicks on the same row. */
  private readonly pendingCartActions = signal<ReadonlyMap<string, PendingCartAction>>(new Map());
  /** True while Proceed to Checkout moves a guest's rows into the customer's cart. */
  // CHANGED (new)
  protected readonly movingGuestRows = signal(false);
  protected readonly isCustomer = computed(() =>
    this.auth.user()?.userType?.trim().toUpperCase() === 'CUSTOMER',
  );
  // CHANGED (new): true when a customer session has no CUSTOMER_ID (for example a session created
  // before CUSTOMER_ID was stored). Retrying can never fix that; the user has to sign in again.
  protected readonly needsSignIn = computed(
    () => this.isCustomer() && this.auth.customerId() === undefined,
  );
  protected readonly pageStatus = computed(() =>
    this.isCustomer() ? this.apiCartStatus() : this.catalog.status(),
  );
  protected readonly pageError = computed(() =>
    this.isCustomer() ? this.apiCartError() : this.catalog.error(),
  );

  // ---- Order summary ----
  // CHANGED: every total below counts the purchasable rows only (delisted products are left out).
  /** List price (before product discounts) of everything in the cart. */
  protected readonly listTotal = computed(() =>
    this.cart.purchasableItems().reduce((sum, { product, quantity }) => sum + (product.originalPrice ?? product.price) * quantity, 0),
  );
  // CHANGED: every row's product discount is MRP − price (see lineProductDiscount), as on checkout.
  protected readonly productDiscount = computed(() =>
    this.cart.purchasableItems().reduce((sum, item) => sum + this.lineProductDiscount(item), 0),
  );
  protected readonly cartDiscount = computed(() =>
    this.cart.purchasableItems().reduce(
      (sum, item) => sum + (item.apiDetails ? this.scaledAmount(item.apiDetails.cartDiscount, item) : 0),
      0,
    ),
  );
  protected readonly taxTotal = computed(() =>
    this.cart.purchasableItems().reduce(
      (sum, item) => sum + (item.apiDetails ? this.scaledAmount(item.apiDetails.tax, item) : 0),
      0,
    ),
  );
  protected readonly couponInput = signal('');
  protected readonly couponError = signal('');
  private readonly appliedCode = signal('');
  /** The applied coupon, dropped automatically if the cart no longer qualifies for it. */
  protected readonly coupon = computed(() => {
    const code = this.appliedCode();
    if (!code) return null;
    const result = this.offers.applyCoupon(code, this.cart.subtotal());
    return 'discount' in result ? result : null;
  });
  protected readonly orderTotal = computed(() => {
    const apiTotal = this.cart.purchasableItems().reduce(
      (sum, item) =>
        sum +
        (item.apiDetails
          ? this.scaledAmount(item.apiDetails.totalAmount, item)
          : item.product.price * item.quantity),
      0,
    );
    const baseTotal = this.isCustomer() ? apiTotal : this.cart.subtotal();
    return Math.max(0, baseTotal - (this.coupon()?.discount ?? 0));
  });
  protected readonly totalSavings = computed(
    () => this.productDiscount() + this.cartDiscount() + (this.coupon()?.discount ?? 0),
  );
  protected readonly qualifiesForFreeShipping = computed(() => this.orderTotal() > FREE_SHIPPING_THRESHOLD);

  // ---- Delivery check ----
  protected readonly pincode = signal('');
  protected readonly pincodeState = signal<PincodeState>('idle');

  constructor() {
    // CHANGED: the cart loads the catalog itself (CartService no longer loads it on every page) so the
    // saved cart rows are restored with the latest product values. load() is a no-op once loaded.
    this.catalog.load();
    // CHANGED: back from Login after Proceed to Checkout (`?checkout=1`), checkout continues once the cart is loaded
    // (and the guest's rows are moved into it). The parameter leaves the URL, so a reload does not continue again.
    const continueToCheckout = this.route.snapshot.queryParamMap.has(CART_CHECKOUT_PARAM);
    if (continueToCheckout) {
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { [CART_CHECKOUT_PARAM]: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    }
    if (this.isCustomer()) this.loadCustomerCart(continueToCheckout);
    // CHANGED (new): Save for later skips the wishlist add for a variant that is already saved (one wishlist/get read
    // per session, shared with the hearts).
    this.wishlist.sync();
    // CHANGED (new): loads the S3 image URLs of the rows on screen whenever the cart or saved list changes
    // (one request per distinct key; cached URLs make none).
    effect(() => {
      const products = [...this.cart.items(), ...this.cart.savedItems()].map((item) => item.product);
      untracked(() => this.productImages.show(products));
    });
  }

  protected variantOf(item: CartItem): {
    name?: string;
    color?: string;
    size?: string;
    material?: string;
  } {
    // CHANGED: a guest's row names the variant and size chosen on the Product View.
    const variant = item.apiDetails?.variant ?? item.guest?.variant;
    // CHANGED: the variantDetails fallback only for a row without variant details: a main product row (no
    // VARIANT_NAME) would otherwise show its size twice ("Size M" and "Size: M").
    const name = variant ? variant.name : item.product.variantDetails?.split('·')[0]?.trim();
    return {
      ...(name ? { name } : {}),
      ...(variant?.color ? { color: variant.color } : {}),
      ...(variant?.size ? { size: variant.size } : {}),
      ...(variant?.material ? { material: variant.material } : {}),
    };
  }

  /**
   * The row's key on the page: its CART_ID, a guest's product, variant and size (a guest can have the same product in
   * two sizes), or the product ID of a row saved on this device.
   */
  // CHANGED (new)
  protected rowKey(item: CartItem): string {
    return item.apiDetails?.cartId ?? (item.guest ? `guest-${guestRowKey(item).replaceAll(':', '-')}` : item.product.id);
  }

  /** The product was delisted (inactive): shown as no longer available and left out of the totals. */
  // CHANGED (new)
  protected isDelisted(item: CartItem): boolean {
    return item.product.isActive === false;
  }

  protected stockNote(item: CartItem): string {
    const left = item.product.stockLeft;
    return left !== undefined && left <= LOW_STOCK_LIMIT ? `In stock (Only ${left} left)` : 'In stock';
  }

  protected maxQuantity(item: CartItem): number {
    return Math.max(
      1,
      Math.min(
        item.product.stockLeft ?? DEFAULT_MAX_QUANTITY,
        item.product.maxOrderQuantity ?? DEFAULT_MAX_QUANTITY,
      ),
    );
  }

  /**
   * The quantity buttons: one unit more or less, never below 1 or above maxQuantity. A customer's row (it has a CART_ID)
   * changes through the cart API (CartService.changeQuantity, PUT quantity): it shows the quantity the backend answers,
   * its buttons wait for that answer, and when the request fails it keeps its quantity and a message says why. A guest's
   * row, or one saved only on this device (no CART_ID), changes on this device as before.
   */
  // CHANGED: was setQuantity(item, quantity), which changed a customer's row on this device only (the backend kept the
  // old quantity, so a reload showed it again).
  protected changeQuantity(item: CartItem, action: CartQuantityAction): void {
    // CHANGED: a delisted row's quantity cannot change (it can only be removed).
    if (this.isBusy(item) || this.isDelisted(item)) return;
    const quantity = item.quantity + (action === 'INCREASE' ? 1 : -1);
    if (quantity < 1 || quantity > this.maxQuantity(item)) return;
    if (!item.apiDetails) {
      // CHANGED: setItemQuantity (a guest's row is found by its product, variant and size).
      this.cart.setItemQuantity(item, quantity);
      return;
    }
    // Not cancelled when the page closes: the backend may have the change already, so the cart (and its badge) take it.
    this.cart.changeQuantity(item, action).subscribe({
      error: (error: unknown) =>
        this.toast.showError(`The quantity of ${item.product.name} was not changed. ${this.catalog.getErrorMessage(error)}`),
    });
  }

  protected isSaving(item: CartItem): boolean {
    return this.pendingAction(item) === 'save';
  }

  protected isRemoving(item: CartItem): boolean {
    return this.pendingAction(item) === 'remove';
  }

  /** True while any API request for this row is in flight. */
  // CHANGED: also its quantity change (CartService.quantityChanging).
  protected isBusy(item: CartItem): boolean {
    return this.pendingAction(item) !== undefined || this.cart.quantityChanging(item);
  }

  /**
   * Save for later moves an API row to the wishlist: POST wishlist/manage `{ PRODUCT_ID, PRODUCT_VARIANT_ID,
   * ACTION: "ADD" }` with the row's product and variant, or PRODUCT_VARIANT_ID null for a main-product row (skipped
   * when that item is already in the wishlist), then DELETE shopping_cart/delete for the row. The row leaves the cart
   * only after both succeeded.
   */
  // CHANGED: the wishlist API (wishlist/manage) replaces PUT wishlist/save_for_later, which marked the cart row as
  // saved for later; the row is then deleted from the cart, as Save for later used to take it out of the cart.
  protected saveForLater(item: CartItem): void {
    const cartId = item.apiDetails?.cartId;
    if (cartId === undefined) {
      // Local-only row (guest, or added on this device): it has no CART_ID, so the API cannot be called.
      // CHANGED: hasOnDevice (has() now takes the product and its variant).
      if (!this.wishlist.hasOnDevice(item.product.id)) this.wishlist.toggle(item.product.id);
      // CHANGED: removeItem (only this row: a guest can have the same product in another size).
      this.cart.removeItem(item);
      return;
    }
    if (this.pendingCartActions().has(cartId)) return;
    // CHANGED: a main-product row (no variant) is saved as the main product, PRODUCT_VARIANT_ID null. It said "Variant
    // details are missing", because the wishlist took a variant only.
    const variantId = item.apiDetails?.variant?.id ?? null;

    this.setPending(cartId, 'save');
    let saved = false;
    const addToWishlist = this.wishlist.has(item.product, variantId)
      ? of(undefined)
      : this.wishlist.manage(item.product.id, variantId, 'ADD');
    addToWishlist.pipe(
      tap(() => (saved = true)),
      switchMap(() => this.shoppingCart.removeItem(item)),
      finalize(() => this.setPending(cartId, null)),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: () => {
        this.cart.remove(item.product.id, cartId);
        this.toast.showSuccess(`${item.product.name} was moved to your wishlist.`);
      },
      error: (error: unknown) => {
        const message = this.catalog.getErrorMessage(error);
        // Saved, but the cart row is still there: say so, so it is not saved again by mistake.
        this.toast.showError(
          saved ? `${item.product.name} was saved to your wishlist, but could not be removed from your cart. ${message}` : message,
        );
      },
    });
  }

  protected removeItem(item: CartItem): void {
    const cartId = item.apiDetails?.cartId;
    if (cartId === undefined) {
      // Local-only row (guest, or added on this device): nothing exists in the backend cart to delete.
      // CHANGED: removeItem (only this row: a guest can have the same product in another size).
      this.cart.removeItem(item);
      return;
    }
    if (this.pendingCartActions().has(cartId)) return;

    this.setPending(cartId, 'remove');
    this.shoppingCart.removeItem(item).pipe(
      finalize(() => this.setPending(cartId, null)),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: () => {
        // Removes only this CART_ID, so other rows (even for the same product) stay. Count, discounts,
        // tax, subtotal and total are computed from the remaining items and update automatically.
        this.cart.remove(item.product.id, cartId);
        this.toast.showSuccess(`${item.product.name} was removed from your cart.`);
      },
      error: (error: unknown) => this.toast.showError(this.catalog.getErrorMessage(error)),
    });
  }

  /**
   * The row's saving against MRP: (MRP − price) × quantity, the struck-through price minus the price shown on the
   * row. The cart API's PRODUCT_DISCOUNT is not used: it is the product's DISCOUNT column, which is 0.00 on most
   * discounted products and is a per-unit amount, not a line total.
   */
  // CHANGED: API rows use the same rule as local rows and the checkout pages (was PRODUCT_DISCOUNT for API rows).
  protected lineProductDiscount(item: CartItem): number {
    return Math.max(0, (item.product.originalPrice ?? item.product.price) - item.product.price) * item.quantity;
  }

  protected lineCartDiscount(item: CartItem): number {
    return item.apiDetails ? this.scaledAmount(item.apiDetails.cartDiscount, item) : 0;
  }

  protected lineTax(item: CartItem): number {
    return item.apiDetails ? this.scaledAmount(item.apiDetails.tax, item) : 0;
  }

  protected lineTotal(item: CartItem): number {
    return item.apiDetails
      ? this.scaledAmount(item.apiDetails.totalAmount, item)
      : item.product.price * item.quantity;
  }

  protected updateCoupon(event: Event): void {
    this.couponInput.set(eventValue(event) ?? '');
    this.couponError.set('');
  }

  protected applyCoupon(event: Event): void {
    event.preventDefault();
    const result = this.offers.applyCoupon(this.couponInput(), this.cart.subtotal());
    if ('error' in result) {
      this.couponError.set(result.error);
      return;
    }
    this.appliedCode.set(result.code);
    this.couponInput.set('');
    this.couponError.set('');
  }

  protected removeCoupon(): void {
    this.appliedCode.set('');
  }

  protected updatePincode(event: Event): void {
    const digits = (eventValue(event) ?? '').replace(/\D/g, '').slice(0, 6);
    if (event.target instanceof HTMLInputElement) event.target.value = digits;
    this.pincode.set(digits);
    this.pincodeState.set('idle');
  }

  protected checkPincode(event: Event): void {
    event.preventDefault();
    this.pincodeState.set(PINCODE_PATTERN.test(this.pincode()) ? 'available' : 'invalid');
  }

  // CHANGED: a guest is asked to sign in here (and only here): Login returns to `/cart?checkout=1`, which moves their
  // rows into their cart and continues to checkout. A customer's rows still waiting to be moved are moved first.
  protected proceedToCheckout(): void {
    if (this.cart.hasUnavailableItems() || this.movingGuestRows()) return;
    if (!this.auth.isAuthenticated()) {
      void this.router.navigate([this.routes.login], {
        queryParams: { returnUrl: `${this.routes.cart}?${CART_CHECKOUT_PARAM}=1` },
      });
      return;
    }
    if (this.isCustomer() && this.cart.guestItems().length) {
      this.movingGuestRows.set(true);
      this.guestCartMerge.merge().pipe(
        finalize(() => this.movingGuestRows.set(false)),
        takeUntilDestroyed(this.destroyRef),
      ).subscribe({
        next: (result) => {
          this.reportMovedRows(result);
          if (!result.failed.length) this.continueToCheckout();
        },
        error: (error: unknown) => this.toast.showError(this.catalog.getErrorMessage(error)),
      });
      return;
    }
    void this.router.navigate([this.routes.deliveryAddress]);
  }

  protected browseProducts(): void {
    void this.router.navigate([this.routes.products]);
  }

  protected retryLoad(): void {
    // CHANGED: with a missing CUSTOMER_ID, "Try again" used to re-read the same missing value and fail
    // forever. Now it clears the stale session and sends the user to Login, returning to the cart after.
    if (this.needsSignIn()) {
      this.auth.clearSession();
      void this.router.navigate([this.routes.login], { queryParams: { returnUrl: this.routes.cart } });
      return;
    }
    if (this.isCustomer()) {
      this.loadCustomerCart();
      return;
    }
    this.catalog.load();
  }

  /**
   * Loads the customer's cart. Rows they added as a guest are moved into it first (GuestCartMergeService), so the page
   * shows one cart. With `continueToCheckout` (back from Login after Proceed to Checkout), checkout continues once
   * every row is in the cart.
   */
  // CHANGED: moves a guest's rows, and can continue to checkout.
  private loadCustomerCart(continueToCheckout = false): void {
    const customerId = this.auth.customerId();
    if (customerId === undefined) {
      this.apiCartStatus.set('error');
      this.apiCartError.set('A valid customer ID is unavailable. Sign in again to load your cart.');
      return;
    }

    this.apiCartStatus.set('loading');
    this.apiCartError.set('');
    // CHANGED: through CartService.loadCustomerCart, which shares the read the header badge started (one request).
    const load: Observable<GuestCartMergeResult | null> = this.cart.guestItems().length
      ? this.guestCartMerge.merge()
      : this.cart.loadCustomerCart().pipe(map(() => null));
    load.pipe(
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: (moved) => {
        this.apiCartStatus.set('success');
        if (moved) this.reportMovedRows(moved);
        if (continueToCheckout && !moved?.failed.length) this.continueToCheckout();
      },
      error: (error: unknown) => {
        const message =
          error instanceof Error ? error.message : 'The shopping cart could not be loaded.';
        this.apiCartError.set(message);
        this.apiCartStatus.set('error');
        this.toast.showError(message);
      },
    });
  }

  /** Goes on to the delivery address step, unless the cart is empty or has rows that cannot be ordered. */
  // CHANGED (new)
  private continueToCheckout(): void {
    if (!this.cart.items().length || this.cart.hasUnavailableItems()) return;
    void this.router.navigate([this.routes.deliveryAddress]);
  }

  /** Says which of a guest's rows reached the customer's cart, were in it already, or could not be added. */
  // CHANGED (new)
  private reportMovedRows({ moved, alreadyInCart, failed }: GuestCartMergeResult): void {
    if (moved || alreadyInCart.length) {
      const already = alreadyInCart.length
        ? ` ${alreadyInCart.join(', ')} ${alreadyInCart.length === 1 ? 'was' : 'were'} already in your cart.`
        : '';
      this.toast.showSuccess(`The items you added before signing in are in your cart.${already}`);
    }
    if (failed.length) {
      const names = failed.map(({ name }) => name).join(', ');
      this.toast.showError(`${names} could not be added to your cart. ${this.catalog.getErrorMessage(failed[0].error)}`);
    }
  }

  private pendingAction(item: CartItem): PendingCartAction | undefined {
    const cartId = item.apiDetails?.cartId;
    return cartId === undefined ? undefined : this.pendingCartActions().get(cartId);
  }

  private setPending(cartId: string, action: PendingCartAction | null): void {
    this.pendingCartActions.update((actions) => {
      const next = new Map(actions);
      if (action) next.set(cartId, action);
      else next.delete(cartId);
      return next;
    });
  }

  private scaledAmount(amount: number, item: CartItem): number {
    const originalQuantity = item.apiDetails?.originalQuantity ?? item.quantity;
    if (originalQuantity <= 0) return 0;
    // Scale API line amounts (read for originalQuantity) to the row's quantity: the backend's answer to a quantity
    // button, or a quantity changed on this device.
    return Math.round((amount * item.quantity / originalQuantity + Number.EPSILON) * 100) / 100;
  }
}