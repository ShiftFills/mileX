import { CurrencyPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { APP_ROUTES } from '@core/constants/app-routes';
import { CHECKOUT_STEPS, FREE_SHIPPING_THRESHOLD } from '@core/constants/checkout';
import { AddressService } from '@core/services/address.service';
import { CartService } from '@core/services/cart.service';
import { PaymentMethodService } from '@core/services/payment-method.service';
import { ProductCatalogService } from '@core/services/product-catalog.service';
import { ProductImageDisplayService } from '@core/services/product-image-display.service';
import { ToastService } from '@core/services/toast.service';
import { OrderService } from '@features/orders/services/order.service';
import { Alert } from '@shared/components/alert/alert';
import { Button } from '@shared/components/button/button';
import { Card } from '@shared/components/card/card';
import { LoadingSpinner } from '@shared/components/loading-spinner/loading-spinner';
import { PageHeading } from '@shared/components/page-heading/page-heading';
import { Stepper } from '@shared/components/stepper/stepper';
import { CartItem, PlaceOrderPayload, PlaceOrderResult } from '@shared/models';
import { concatMap, finalize, from, tap } from 'rxjs';
import { CheckoutLinesService, cartRowOptions } from '../../services/checkout-lines.service';

/** Which logos the template shows for a method; the API only returns the id and the name. */
export type PaymentMethodKind = 'upi' | 'card' | 'netbanking' | 'wallet' | 'cod';

interface PaymentMethodStyle {
  kind: PaymentMethodKind;
  description: string;
}

/** A payment method from the API, plus the display-only extras the API does not provide. */
interface PaymentMethodOption {
  /** PAYMENT_METHOD_ID */
  id: number;
  /** PAYMENT_METHOD_NAME */
  name: string;
  /** Empty for a method this page has no description for. */
  description: string;
  /** Null for a method this page has no logos for: the row is shown with its name only. */
  kind: PaymentMethodKind | null;
}

/**
 * Description and logos by PAYMENT_METHOD_ID. This is only decoration: which methods are offered,
 * and their names, always come from the API. A method that is not listed here still appears.
 */
const METHOD_STYLES: Readonly<Record<number, PaymentMethodStyle>> = {
  1: { kind: 'cod', description: 'Pay at the time of delivery' },
  2: { kind: 'upi', description: 'Pay using Google Pay, PhonePe, Paytm & more' },
  3: { kind: 'card', description: 'Visa, Mastercard, RuPay & more' },
  4: { kind: 'card', description: 'Visa, Mastercard, RuPay & more' },
  5: { kind: 'netbanking', description: 'Pay using your bank account' },
  6: { kind: 'wallet', description: 'Pay using Paytm, PhonePe, Amazon Pay & more' },
};

/** Display order (UPI first, as before). Methods not listed here follow, in the order the API sent them. */
const DISPLAY_ORDER: readonly number[] = [2, 3, 4, 5, 6, 1];

/**
 * Cash on Delivery is recognised by the NAME the payment_method API returns, never by an id:
 * nothing is paid online, so the order can be placed straight away.
 */
const COD_NAME = /^\s*(?:cash\s*on\s*delivery|cod)\s*$/i;

// CHANGED: CART_ID_PATTERN moved to @core/constants/checkout (used through CheckoutLinesService).

const PLACE_ORDER_FAILED = 'The order could not be placed. Please try again.';

function displayRank(id: number): number {
  const index = DISPLAY_ORDER.indexOf(id);
  return index === -1 ? DISPLAY_ORDER.length : index;
}

/** What the success panel shows once every row was ordered: the API's message and each order's number. */
// CHANGED (new): a whole-cart checkout places one order per cart row, so there can be several order numbers.
interface PlacedOrders {
  message: string;
  orderNumbers: string[];
}

/** One cart row's place_order request. */
// CHANGED (new)
interface RowOrder {
  line: CartItem;
  payload: PlaceOrderPayload;
}

/** "A", "A and B", "A, B and C". */
function listNames(names: readonly string[]): string {
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] ?? '';
}

/** Checkout step 3: choose how to pay and review the order summary. */
@Component({
  selector: 'app-payment',
  imports: [Alert, Button, Card, CurrencyPipe, LoadingSpinner, PageHeading, RouterLink, Stepper],
  templateUrl: './payment.html',
  styleUrl: './payment.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // CHANGED (new): each Order Summary row shows its product's own image (signed S3 URL).
  // CHANGED: CheckoutLinesService, the rows this checkout orders (shared with Delivery Address).
  providers: [ProductImageDisplayService, CheckoutLinesService],
})
export class PaymentPage {
  protected readonly cart = inject(CartService);
  protected readonly catalog = inject(ProductCatalogService);
  // CHANGED (new)
  protected readonly productImages = inject(ProductImageDisplayService);
  private readonly paymentMethods = inject(PaymentMethodService);
  private readonly addressBook = inject(AddressService);
  private readonly orders = inject(OrderService);
  /**
   * `?cartId=` is set for a single-product order (Buy Now): only that cart row is ordered and
   * summarised. Without it the whole cart is ordered, one place_order per row. A malformed value orders nothing.
   */
  // CHANGED: the whole cart is one place_order per row (it was one with CART_ID 0).
  // CHANGED: the cartId, its rows and the cart re-read moved to CheckoutLinesService (same rules).
  private readonly checkout = inject(CheckoutLinesService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);

  protected readonly routes = APP_ROUTES;
  protected readonly steps = CHECKOUT_STEPS;
  protected readonly freeShippingThreshold = FREE_SHIPPING_THRESHOLD;

  /** Loading state of the payment_method API: 'idle' | 'loading' | 'success' | 'error'. */
  protected readonly methodsStatus = this.paymentMethods.status;
  protected readonly methodsError = this.paymentMethods.error;

  /** Loading state of the cart re-read a single-product order needs after a page reload. */
  protected readonly cartSync = this.checkout.syncStatus;
  protected readonly cartSyncError = this.checkout.syncError;

  /** The methods from the API in display order. Empty while loading, on error, or when none are offered. */
  protected readonly methods = computed<readonly PaymentMethodOption[]>(() =>
    this.paymentMethods
      .methods()
      .map((method) => {
        const style = METHOD_STYLES[method.PAYMENT_METHOD_ID];
        return {
          id: method.PAYMENT_METHOD_ID,
          name: method.PAYMENT_METHOD_NAME,
          description: style?.description ?? '',
          kind: style?.kind ?? null,
        };
      })
      .sort((a, b) => displayRank(a.id) - displayRank(b.id)),
  );

  /** The id the customer picked; null until they pick one. */
  private readonly chosenMethodId = signal<number | null>(null);
  /** True while the place_order request is running: blocks a second submission. */
  protected readonly placing = signal(false);
  /** Set once every row is ordered; the success panel shows it. */
  // CHANGED: every order number (one order per cart row).
  protected readonly orderResult = signal<PlacedOrders | null>(null);

  /**
   * PAYMENT_METHOD_ID of the selected method. Until the customer picks one it is the first method
   * in the list (UPI), and a pick that is no longer offered after a reload falls back to it.
   * Null while there is nothing to select.
   */
  protected readonly selectedMethodId = computed<number | null>(() => {
    const methods = this.methods();
    const chosen = this.chosenMethodId();
    if (chosen !== null && methods.some((method) => method.id === chosen)) return chosen;
    return methods[0]?.id ?? null;
  });

  /** Cash on Delivery has nothing to pay online, so the button says what it actually does. */
  protected readonly isCod = computed(() => {
    const id = this.selectedMethodId();
    const method = this.methods().find((entry) => entry.id === id);
    return method !== undefined && COD_NAME.test(method.name);
  });

  // ---- Order summary: the cart rows this checkout is for ----
  /** The whole cart, or just the one row of a single-product order. */
  protected readonly lines = this.checkout.lines;
  protected readonly hasUnavailableItems = this.checkout.hasUnavailableItems;
  /** The rows the totals count: delisted products are left out (and block the order, as out-of-stock rows). */
  // CHANGED (new)
  private readonly purchasableLines = this.checkout.purchasableLines;
  // CHANGED: listTotal, subtotal and shippingCharges count purchasableLines.
  protected readonly listTotal = computed(() =>
    this.purchasableLines().reduce((sum, { product, quantity }) => sum + (product.originalPrice ?? product.price) * quantity, 0),
  );
  protected readonly subtotal = computed(() =>
    this.purchasableLines().reduce((sum, { product, quantity }) => sum + product.price * quantity, 0),
  );
  protected readonly productDiscount = computed(() => this.listTotal() - this.subtotal());
  /** SHIPPING_CHARGES: the cart's own shipping rule applied to these rows. */
  protected readonly shippingCharges = computed(() =>
    this.cart.shippingFor(this.subtotal(), this.purchasableLines().reduce((sum, line) => sum + line.quantity, 0)),
  );
  protected readonly orderTotal = computed(() => this.subtotal() + this.shippingCharges());
  protected readonly qualifiesForFreeShipping = computed(() => this.subtotal() > FREE_SHIPPING_THRESHOLD);

  /** Everything the order needs is present and nothing is already being sent. */
  protected readonly canPlaceOrder = computed(
    () =>
      !this.placing() &&
      this.isCod() &&
      this.methodsStatus() === 'success' &&
      this.lines().length > 0 &&
      !this.hasUnavailableItems(),
  );

  constructor() {
    // CHANGED (new): loads the S3 image URLs of the order's rows (cached URLs make no request).
    effect(() => {
      const products = this.lines().map((line) => line.product);
      untracked(() => this.productImages.show(products));
    });
    // The selected address lives in memory only, so after a reload (or when arriving directly)
    // there is none: send the customer back to choose one instead of guessing.
    if (!this.addressBook.selected()) {
      this.toast.showError('Choose a delivery address to continue.');
      void this.router.navigate([this.routes.deliveryAddress], { queryParamsHandling: 'preserve' });
      return;
    }
    // CHANGED: loads the catalog for the cart rows (CartService no longer loads it on every page).
    this.catalog.load();
    this.paymentMethods.load();
    this.checkout.loadMissingRow();
  }

  protected selectMethod(id: number): void {
    this.chosenMethodId.set(id);
  }

  // CHANGED: the colour and size of the variant in the cart row (as on Delivery Address); the product's own colour /
  // size only for a row without them.
  protected variantOf(item: CartItem): { color?: string; size?: string } {
    const { color, size } = cartRowOptions(item);
    return { color, size: size && `Size ${size}` };
  }

  /**
   * BILLING_ADDRESS_ID. The order contract has a billing address field but this app has no
   * separate billing address, so the delivery address is used. Change it here only, if the
   * backend ever needs something else.
   */
  private billingAddressId(deliveryAddressId: number): number {
    return deliveryAddressId;
  }

  /**
   * Places the order (POST place_order), one request per cart row in the summary: its CART_ID and the QUANTITY the
   * summary shows (changed in the cart or not). Buy Now is that one row. The requests go one after another; the
   * checkout's shipping charge (SHIPPING_CHARGES, as summarised) goes with the first, so the orders add up to the
   * summary's total. Each ordered row leaves the cart. After a failure the rows not ordered stay in the cart, and
   * the customer is told which were ordered. Only Cash on Delivery is supported for now.
   */
  // CHANGED: one place_order per row with its QUANTITY (the user's choice, 2026-12-16); the whole cart was one
  // request with CART_ID 0 and no quantity, so a quantity changed in the cart never reached the order.
  protected placeOrder(): void {
    if (this.placing() || !this.canPlaceOrder()) return;
    const address = this.addressBook.selected();
    const methodId = this.selectedMethodId();
    if (!address || methodId === null) {
      this.toast.showError('Choose a delivery address to continue.');
      void this.router.navigate([this.routes.deliveryAddress], { queryParamsHandling: 'preserve' });
      return;
    }

    const lines = this.purchasableLines();
    if (!lines.length) return;
    // A row added on this device only (no CART_ID) is not in the customer's cart, so place_order cannot order it.
    const unsaved = lines.filter((line) => !line.apiDetails?.cartId);
    if (unsaved.length) {
      const names = listNames(unsaved.map((line) => line.product.name));
      const them = unsaved.length === 1 ? 'it' : 'them';
      this.toast.showError(
        `${names} ${unsaved.length === 1 ? 'is' : 'are'} not saved in your cart yet. Remove ${them} from your cart and ` +
        `add ${them} again from the product page to order ${them}.`,
      );
      return;
    }

    const deliveryAddressId = Number(address.id);
    const shippingCharges = this.shippingCharges();
    const rowOrders: RowOrder[] = lines.map((line, index) => ({
      line,
      payload: {
        CART_ID: Number(line.apiDetails!.cartId),
        QUANTITY: line.quantity,
        DELIVERY_ADDRESS_ID: deliveryAddressId,
        BILLING_ADDRESS_ID: this.billingAddressId(deliveryAddressId),
        PAYMENT_METHOD: methodId,
        SHIPPING_CHARGES: index === 0 ? shippingCharges : 0,
      },
    }));
    const placed: { line: CartItem; result: PlaceOrderResult }[] = [];

    this.placing.set(true);
    from(rowOrders)
      .pipe(
        concatMap(({ line, payload }) =>
          this.orders.placeOrder(payload).pipe(tap((result) => placed.push({ line, result }))),
        ),
        finalize(() => this.placing.set(false)),
      )
      .subscribe({
        complete: () => {
          this.removeOrderedLines(placed.map(({ line }) => line));
          const result: PlacedOrders = {
            message: placed[0].result.message,
            orderNumbers: this.orderNumbers(placed.map(({ result }) => result)),
          };
          this.orderResult.set(result);
          this.toast.showSuccess(result.message);
        },
        error: (error: unknown) => {
          const message = this.orders.placeOrderErrorMessage(error) || PLACE_ORDER_FAILED;
          if (!placed.length) {
            this.toast.showError(message);
            return;
          }
          this.removeOrderedLines(placed.map(({ line }) => line));
          const numbers = this.orderNumbers(placed.map(({ result }) => result));
          const failed = rowOrders[placed.length].line.product.name;
          const left = rowOrders.length - placed.length;
          this.toast.showError(
            `Ordered ${placed.length} of ${rowOrders.length} products${numbers.length ? ` (${numbers.join(', ')})` : ''}. ` +
            `${failed} could not be ordered, so ${left > 1 ? 'it and the products after it are' : 'it is'} still in your ` +
            `cart. ${message}`,
          );
        },
      });
  }

  private orderNumbers(results: readonly PlaceOrderResult[]): string[] {
    return results.flatMap(({ orderNumber }) => (orderNumber ? [orderNumber] : []));
  }

  /** Each ordered row leaves the cart; the rows not ordered stay. */
  // CHANGED: row by row (the whole cart was emptied after a CART_ID 0 order).
  private removeOrderedLines(lines: readonly CartItem[]): void {
    for (const line of lines) this.cart.remove(line.product.id, line.apiDetails?.cartId);
  }

  // CHANGED: loadCartRow moved to CheckoutLinesService.loadMissingRow (same request and messages).

  protected retryLoad(): void {
    this.catalog.load();
  }

  protected retryMethods(): void {
    this.paymentMethods.load();
  }
}