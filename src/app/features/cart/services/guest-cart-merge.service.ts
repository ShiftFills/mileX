import { Injectable, inject } from '@angular/core';
import { AuthService } from '@core/services/auth.service';
import { CartService } from '@core/services/cart.service';
import { CartItem } from '@shared/models';
import { Observable, catchError, concatMap, defer, finalize, from, map, of, shareReplay, switchMap, tap, throwError, toArray } from 'rxjs';
import { cartImageChoice } from './cart-image-choice.service';
import { ShoppingCartService } from './shopping-cart.service';

// CHANGED (new): a guest's cart (CartService.guestItems) is moved into their own cart once they sign in.

/** What moving a guest's rows did. */
export interface GuestCartMergeResult {
  /** Rows inserted into the customer's cart. */
  moved: number;
  /** Rows the customer's cart already had (same product, variant and size): not inserted again. */
  alreadyInCart: string[];
  /** Rows that could not be inserted: they stay in the guest's cart, with the request's error. */
  failed: { name: string; error: unknown }[];
}

const NOTHING_TO_MOVE: GuestCartMergeResult = { moved: 0, alreadyInCart: [], failed: [] };

/**
 * True when the customer's cart row is the same product, variant and size as the guest's row. A row whose size the
 * cart API does not name (no SIZE_ID or SIZE_NAME) matches a guest's row without a size only.
 */
// CHANGED: a guest's main product row (no variant) matches a row without a variant only.
export function sameCartLine(row: CartItem, guestRow: CartItem): boolean {
  const guest = guestRow.guest;
  if (!guest || !row.apiDetails || row.apiDetails.saveForLater || row.product.id !== guestRow.product.id) return false;
  const variant = row.apiDetails.variant;
  if (guest.variantId === null && variant?.id !== undefined) return false;
  if (variant?.id !== undefined && variant.id !== String(guest.variantId)) return false;
  if (variant?.sizeId !== undefined) return variant.sizeId === guest.sizeId;
  if (variant?.size) return guest.sizeId !== null && variant.size === guest.variant?.size;
  return guest.sizeId === null;
}

/**
 * Moves a guest's cart rows into the signed-in customer's cart: reads the cart (shopping_cart/get), inserts each guest
 * row it does not already have (POST shopping_cart/insert, with the customer's own CUSTOMER_ID from the session),
 * then reads the cart again. A row leaves the guest's cart once it is inserted, or when the cart already had it (so it
 * is never inserted twice); a row whose insert fails stays. One move at a time: a second call shares the running one.
 */
@Injectable({ providedIn: 'root' })
export class GuestCartMergeService {
  private readonly cart = inject(CartService);
  private readonly shoppingCart = inject(ShoppingCartService);
  private readonly auth = inject(AuthService);
  private running: Observable<GuestCartMergeResult> | null = null;

  /** True when there are guest rows to move (and a signed-in customer to move them to). */
  hasRowsToMove(): boolean {
    return this.cart.guestItems().length > 0 && this.auth.customerId() !== undefined;
  }

  merge(): Observable<GuestCartMergeResult> {
    if (this.running) return this.running;
    const customerId = this.auth.customerId();
    if (customerId === undefined) {
      return throwError(() => new Error('A valid customer ID is unavailable. Sign in again to load your cart.'));
    }
    // CHANGED: the first read is CartService.loadCustomerCart (shared with the read sign-in starts; it also puts the
    // rows in the cart), so signing in and opening the cart send one shopping_cart/get.
    this.running = this.cart.loadCustomerCart().pipe(
      switchMap((existing) => {
        if (this.auth.customerId() !== customerId) {
          return throwError(() => new Error('The signed-in customer changed while the cart was loading.'));
        }
        const guestRows = this.cart.guestItems();
        if (!guestRows.length) return of(NOTHING_TO_MOVE);
        const result: GuestCartMergeResult = { moved: 0, alreadyInCart: [], failed: [] };
        return from(guestRows).pipe(
          concatMap((row) => this.moveRow(row, existing, result, customerId)),
          toArray(),
          switchMap(() => this.shoppingCart.getCart(customerId)),
          tap((items) => this.cart.mergeFetchedItems(items, customerId)),
          map(() => result),
        );
      }),
      finalize(() => (this.running = null)),
      shareReplay({ bufferSize: 1, refCount: false }),
    );
    return this.running;
  }

  /** Inserts one guest row (or drops it when the cart has it already); a failure is recorded, not thrown. */
  // CHANGED: a row kept from a customer's cart at sign-out (guest.fromCustomerId) goes back to that customer only: it
  // is dropped for another account (it is still in its own customer's cart), and, back in its own cart, it is not
  // reported as "already in your cart".
  private moveRow(
    row: CartItem,
    existing: readonly CartItem[],
    result: GuestCartMergeResult,
    customerId: number,
  ): Observable<void> {
    const guest = row.guest!;
    const keptFrom = guest.fromCustomerId;
    if (keptFrom !== undefined && keptFrom !== customerId) {
      this.cart.removeItem(row);
      return of(undefined);
    }
    if (existing.some((cartRow) => sameCartLine(cartRow, row))) {
      if (keptFrom === undefined) result.alreadyInCart.push(row.product.name);
      this.cart.removeItem(row);
      return of(undefined);
    }
    // The amounts follow the Product View's placeholder (no discount or tax; unit price × quantity).
    // CHANGED: with the row's image (the one the guest added it with), so the customer's cart keeps showing it.
    // CHANGED: as the Product View sends them: SELLER_ID only when the row has one (a product the Admin created has
    // none), PRODUCT_VARIANT_ID null for a main product (no variant).
    return defer(() => {
      if (this.auth.customerId() !== customerId) {
        return throwError(() => new Error('The signed-in customer changed while the cart was loading.'));
      }
      return this.shoppingCart.addItem({
        PRODUCT_ID: Number(row.product.id),
        ...(guest.sellerId !== null ? { SELLER_ID: guest.sellerId } : {}),
        PRODUCT_VARIANT_ID: guest.variantId,
        SIZE: guest.sizeId,
        QUANTITY: row.quantity,
        UNIT_PRICE: guest.unitPrice,
        DISCOUNT: 0,
        TAX: 0,
        TOTAL_AMOUNT: guest.unitPrice * row.quantity,
      }, cartImageChoice(row.product));
    }).pipe(
      tap(() => {
        result.moved += 1;
        this.cart.removeItem(row);
      }),
      catchError((error: unknown) => {
        result.failed.push({ name: row.product.name, error });
        return of(undefined);
      }),
      map(() => undefined),
    );
  }
}
