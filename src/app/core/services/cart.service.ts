import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { FREE_SHIPPING_THRESHOLD } from '@core/constants/checkout';
// CHANGED: CartQuantityAction (the quantity buttons, PUT quantity).
import { CartItem, CartQuantityAction, Product } from '@shared/models';
import { STORAGE_KEYS } from '@core/constants/storage-keys';
import { AuthService } from './auth.service';
// CHANGED: isDisplayableImagePath and productMainImage (a cart row's product image from products/get).
import { PRODUCT_FALLBACK_IMAGE, ProductCatalogService, isDisplayableImagePath, productMainImage } from './product-catalog.service';
import { StorageService } from './storage.service';
// CHANGED: the customer's cart is read here (loadCustomerCart).
import { ShoppingCartService } from '@features/cart/services/shopping-cart.service';
// CHANGED (new)
import { withCartImage } from '@features/cart/services/cart-image-choice.service';
// CHANGED: defer, EMPTY and map (changeQuantity).
import { EMPTY, Observable, ReplaySubject, Subscription, defer, finalize, map, share, take, tap, throwError } from 'rxjs';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isPositiveId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/**
 * True when a cart row's product has an image the screens can show: an S3 key, an image URL other than the catalog's
 * "no image" value, or a stored path they can show by itself (isDisplayableImagePath).
 */
// CHANGED (new)
function showsOwnImage(product: Product): boolean {
  return (
    !!product.imageKey ||
    (!!product.imageUrl && product.imageUrl !== PRODUCT_FALLBACK_IMAGE) ||
    isDisplayableImagePath(product.imagePath)
  );
}

/**
 * A guest's row is one product, variant and size: adding the same again adds to its quantity (never a second row).
 */
// CHANGED (new)
export function guestRowKey(item: Pick<CartItem, 'product' | 'guest'>): string {
  return `${item.product.id}:${item.guest?.variantId ?? ''}:${item.guest?.sizeId ?? ''}`;
}

/** A guest's row saved in storage (STORAGE_KEYS.guestCart), or null when it is not one. */
// CHANGED (new)
// CHANGED: a main product's row has no variant (variantId null), and no seller when the product has none.
// CHANGED: and the CUSTOMER_ID of a row kept from a customer's cart at sign-out (fromCustomerId).
function storedGuestItem(entry: unknown): CartItem | null {
  if (!isRecord(entry) || !isRecord(entry['product']) || !isRecord(entry['guest'])) return null;
  const product = entry['product'];
  const guest = entry['guest'];
  const quantity = entry['quantity'];
  const valid =
    typeof product['id'] === 'string' && !!product['id'] && typeof product['name'] === 'string' &&
    typeof product['price'] === 'number' && Number.isFinite(product['price']) &&
    isPositiveId(quantity) &&
    (guest['variantId'] === null || isPositiveId(guest['variantId'])) &&
    (guest['sellerId'] === null || isPositiveId(guest['sellerId'])) &&
    (guest['sizeId'] === null || isPositiveId(guest['sizeId'])) &&
    (guest['fromCustomerId'] === undefined || isPositiveId(guest['fromCustomerId'])) &&
    typeof guest['unitPrice'] === 'number' && Number.isFinite(guest['unitPrice']) && guest['unitPrice'] >= 0;
  if (!valid) return null;
  // Missing display fields get harmless defaults (the row is still the product the guest added).
  const defaults: Partial<CartItem['product']> = { description: '', currency: 'INR', imageUrl: '', category: '', inStock: true };
  return {
    product: { ...defaults, ...product } as unknown as CartItem['product'],
    quantity: quantity as number,
    guest: {
      variantId: guest['variantId'] as number | null,
      sellerId: guest['sellerId'] as number | null,
      sizeId: guest['sizeId'] as number | null,
      unitPrice: guest['unitPrice'] as number,
      ...(isRecord(guest['variant']) ? { variant: guest['variant'] as NonNullable<CartItem['guest']>['variant'] } : {}),
      addedAt: typeof guest['addedAt'] === 'number' ? guest['addedAt'] : 0,
      ...(guest['fromCustomerId'] !== undefined ? { fromCustomerId: guest['fromCustomerId'] as number } : {}),
    },
  };
}

/**
 * A customer's cart row (shopping_cart/get, in memory or as saved on this device) as a guest row, at sign-out: the
 * same product (name, image, price, MRP, stock), PRODUCT_VARIANT_ID, SELLER_ID, size, quantity and UNIT_PRICE, with the
 * CUSTOMER_ID it came from. Null for a row saved for later or one that is not a valid cart row.
 */
// CHANGED (new)
function guestRowFromCustomerRow(entry: unknown, addedAt: number): CartItem | null {
  if (!isRecord(entry) || !isRecord(entry['apiDetails'])) return null;
  const details = entry['apiDetails'];
  if (details['saveForLater'] !== false) return null;
  const variant = isRecord(details['variant']) ? details['variant'] : undefined;
  return storedGuestItem({
    product: entry['product'],
    quantity: entry['quantity'],
    guest: {
      variantId: variant?.['id'] === undefined ? null : Number(variant['id']),
      sellerId: details['sellerId'] ?? null,
      sizeId: variant?.['sizeId'] ?? null,
      unitPrice: details['unitPrice'],
      ...(variant ? { variant } : {}),
      addedAt,
      fromCustomerId: details['customerId'],
    },
  });
}

/**
 * One line of the cart as the Product View selects it: a product, its variant (null: the main product) and its size.
 */
// CHANGED (new): the Product View shows Go to Cart (and adds nothing again) when the cart already has the selection.
export interface CartLine {
  productId: string;
  /** The PRODUCT_VARIANT_ID; null for the main product (no variant). */
  variantId: string | null;
  /** The SIZE sent with it (the variant's own size, or the size chosen from the size list); null without a size. */
  sizeId: number | null;
  /** That size's name, for a cart row that names its size (SIZE_NAME) without its ID. */
  sizeName: string | null;
  /** The size is the variant's own (each such variant is one colour and size), so the variant alone tells the line. */
  sizeOfVariant: boolean;
}

/**
 * True when a cart row is this line: a guest's row by its product, variant and size (guestRowKey's parts); a customer's
 * row (not saved for later) by its product and variant, then its size as the guest cart merge compares it (SIZE_ID,
 * else SIZE_NAME; a row that names no size is a line without one, or the line of a variant that has its own size).
 * A row added by product only (no variant or size details) is never a line.
 */
// CHANGED (new)
export function cartRowIsLine(row: CartItem, line: CartLine): boolean {
  if (row.product.id !== line.productId) return false;
  if (row.guest) {
    const variantId = row.guest.variantId === null ? null : String(row.guest.variantId);
    return variantId === line.variantId && row.guest.sizeId === line.sizeId;
  }
  const details = row.apiDetails;
  if (!details || details.saveForLater) return false;
  const variant = details.variant;
  if ((variant?.id ?? null) !== line.variantId) return false;
  if (variant?.sizeId !== undefined) return variant.sizeId === line.sizeId;
  if (variant?.size) return line.sizeId !== null && variant.size === line.sizeName;
  return line.sizeId === null || (line.sizeOfVariant && line.variantId !== null);
}

/** A customer's row in guestRowKey's form (product, variant, size), to find the guest row kept from it. */
// CHANGED (new)
function customerRowKey(item: CartItem): string {
  const variant = item.apiDetails?.variant;
  return `${item.product.id}:${variant?.id ?? ''}:${variant?.sizeId ?? ''}`;
}

@Injectable({ providedIn: 'root' })
export class CartService {
  private readonly storage = inject(StorageService);
  private readonly catalog = inject(ProductCatalogService);
  // CHANGED (new): signing out keeps the cart; signing in keeps only what belongs to that account.
  private readonly auth = inject(AuthService);
  // CHANGED (new): the signed-in customer's cart is read at start and at each sign-in (loadCustomerCart).
  private readonly shoppingCart = inject(ShoppingCartService);
  /** The shopping_cart/get read in flight, shared by every caller for the same CUSTOMER_ID (one request). */
  // CHANGED (new)
  private customerCartRead: { customerId: number; request: Observable<CartItem[]> } | null = null;
  /** The read this service started for the session; dropped at sign-out or when another customer signs in. */
  // CHANGED (new)
  private sessionCartRead: Subscription | null = null;
  private readonly _items = signal<CartItem[]>([]);
  private readonly _savedItems = signal<CartItem[]>([]);
  /** CART_IDs whose quantity change (PUT quantity) has not been answered yet. */
  // CHANGED (new)
  private readonly quantityChanges = signal<ReadonlySet<string>>(new Set());
  /** The CUSTOMER_ID whose shopping_cart/get rows are in `items`; null until read, and again at each sign-in/out. */
  // CHANGED (new)
  private readonly readCustomerId = signal<number | null>(null);
  /** Saved cart rows (ID and quantity) from storage, restored once a page loads the catalog. */
  // CHANGED: a field (was a constructor local) so `count` can include rows that are not restored yet.
  // CHANGED: not readonly: sign-out takes the customer's rows out (they become guest rows instead).
  private storedItems = this.readStoredItems();
  private fetchedItems: CartItem[] | null = null;
  // CHANGED: a signal (was a boolean) so `badgeCount` updates when the saved rows are restored.
  private readonly localItemsLoaded = signal(false);

  /** Product IDs products/get reports as inactive (delisted). Their cart rows are marked (see markDelisted). */
  // CHANGED (new)
  private readonly delistedProductIds = signal<ReadonlySet<string>>(new Set());
  /** Product IDs whose status was asked for this session (or is being asked for). */
  // CHANGED (new)
  private readonly checkedProductIds = new Set<string>();
  /** The products/get product of each cart product looked up this session (checkProductStatuses), by product ID. */
  // CHANGED (new): its image is shown on a row that has none it can show by itself (withProductImages).
  private readonly lookedUpProducts = new Map<string, Product>();

  /** Active cart rows only. Rows saved for later live in `savedItems` and never reach totals. */
  readonly items = this._items.asReadonly();
  /** A guest's rows (added without signing in), not in shopping_cart until GuestCartMergeService moves them. */
  // CHANGED (new)
  readonly guestItems = computed(() => this._items().filter((item) => item.guest !== undefined));
  /** Cart rows the backend reports as SAVE_FOR_LATER = 1 (the wishlist itself is WishlistService's). */
  // CHANGED: no longer adds rows saved during this session (Save for later now adds to the wishlist).
  readonly savedItems = this._savedItems.asReadonly();
  /** Every unit in the cart, delisted ones included until they are removed (the header badge). */
  readonly count = computed(() => this._items().reduce((sum, item) => sum + item.quantity, 0));
  /**
   * The rows that can be ordered: all but delisted products (`product.isActive === false`), which are left out of
   * every total. A delisted row is also out of stock, so `hasUnavailableItems` blocks checkout until it is removed.
   */
  // CHANGED (new)
  readonly purchasableItems = computed(() => this._items().filter((item) => item.product.isActive !== false));
  // CHANGED (new)
  readonly purchasableCount = computed(() => this.purchasableItems().reduce((sum, item) => sum + item.quantity, 0));
  /** True while the cart holds a delisted product. */
  // CHANGED (new)
  readonly hasDelistedItems = computed(() => this._items().some((item) => item.product.isActive === false));
  /**
   * The header cart badge: `count`, plus (until a page loads the catalog and restores the saved rows)
   * the saved rows not already in the cart, counted from storage the same way the restore merges them.
   */
  // CHANGED (new): the catalog is no longer loaded on every page just to restore the cart for this badge.
  readonly badgeCount = computed(() => {
    if (this.localItemsLoaded()) return this.count();
    const customerId = this.auth.customerId();
    const cartProductIds = new Set(this._items().map((item) => item.product.id));
    return this.storedItems.reduce(
      (sum, { id, quantity, customerRow, localCustomerId }) =>
        (customerId !== undefined &&
          (customerRow || (localCustomerId !== undefined && localCustomerId !== customerId))) ||
        cartProductIds.has(id)
          ? sum
          : sum + quantity,
      this.count(),
    );
  });
  readonly hasUnavailableItems = computed(() =>
    this._items().some((item) => !item.product.inStock),
  );
  /**
   * True once the signed-in customer's cart has been read (shopping_cart/get), so `hasLine` knows their own rows; false
   * for a guest, and until that read (or a later one) is in.
   */
  // CHANGED (new)
  readonly customerCartLoaded = computed(() => {
    const customerId = this.auth.customerId();
    return customerId !== undefined && this.readCustomerId() === customerId;
  });
  // CHANGED: delisted products are left out (purchasableItems).
  readonly subtotal = computed(() =>
    this.purchasableItems().reduce((sum, item) => sum + item.product.price * item.quantity, 0),
  );
  // CHANGED: counts the purchasable units only.
  readonly shippingCost = computed(() => this.shippingFor(this.subtotal(), this.purchasableCount()));
  readonly total = computed(() => this.subtotal() + this.shippingCost());

  
  /**
   * Restores the saved rows with the latest product values as soon as the catalog is loaded.
   * The catalog is loaded by the pages that show cart or catalog products (cart, checkout, payment,
   * delivery address, wishlist, product detail), not here.
   */
  // CHANGED: removed `this.catalog.load()`. CartService is created by the storefront header, so it sent the
  // unfiltered products/get on every page, including the Home page, which has its own products request.
  // CHANGED: a guest's rows are restored at once (they keep their own product values, variant and size), so the cart
  // and the header count show them on every page, after a reload too.
  // CHANGED: follows sign-in and sign-out (onSessionChange), also once at start.
  constructor() {
    const guestItems = this.readStoredGuestItems();
    if (guestItems.length) this._items.set(guestItems);
    let session: string | null = null;
    effect(() => {
      const signedIn = this.auth.isAuthenticated();
      const customerId = this.auth.customerId();
      const current = signedIn ? `customer:${customerId ?? ''}` : 'signed-out';
      if (current === session) return;
      session = current;
      untracked(() => this.onSessionChange(signedIn, customerId));
    });
    this.catalog.productsLoaded$.pipe(take(1)).subscribe((catalogProducts) => {
      const products = new Map(catalogProducts.map((product) => [product.id, product]));
      // CHANGED: with the guest's rows (kept as they are).
      const localItems: CartItem[] = [
        ...this.guestItems(),
        ...this.storedItems.flatMap(({ id, quantity, customerRow, localCustomerId }) => {
          const currentCustomerId = this.auth.customerId();
          if (
            currentCustomerId !== undefined &&
            (customerRow || (localCustomerId !== undefined && localCustomerId !== currentCustomerId))
          ) return [];
          const product = products.get(id);
          if (!product) return [];
          return [{
            product,
            quantity: Math.min(quantity, this.maxQuantity(product)),
            ...(localCustomerId !== undefined ? { localCustomerId } : {}),
          }];
        }),
      ];
      this.localItemsLoaded.set(true);
      this.save(
        this.fetchedItems
          ? this.mergeFetchedAndLocalItems(this.fetchedItems, localItems, this.auth.customerId())
          : localItems,
      );
    });
  }

  /**
   * The shipping rule: free above FREE_SHIPPING_THRESHOLD or when there is nothing to ship,
   * otherwise 50. `shippingCost` uses it for the whole cart; a single-item order uses it for that item.
   */
  shippingFor(subtotal: number, itemCount: number): number {
    return subtotal > FREE_SHIPPING_THRESHOLD || !itemCount ? 0 : 50;
  }

  /**
   * The active rows a checkout is for: the whole cart when `cartId` is null, otherwise only the row
   * with that CART_ID (Buy Now / single product). Empty when that row is not in the cart.
   */
  checkoutItems(cartId: string | null): CartItem[] {
    const items = this._items();
    return cartId === null ? items : items.filter((item) => item.apiDetails?.cartId === cartId);
  }

  add(product: CartItem['product'], quantity = 1): void {
    if (!product.inStock || !Number.isInteger(quantity) || quantity < 1) return;
    const items = this._items();
    const existing = items.find((item) => item.product.id === product.id);
    const nextQuantity = (existing?.quantity ?? 0) + quantity;
    if (nextQuantity > this.maxQuantity(product)) return;
    const customerId = this.auth.customerId();
    this.save(
      existing
        ? items.map((item) =>
            item.product.id === product.id
              ? { ...item, quantity: nextQuantity, ...(customerId !== undefined ? { localCustomerId: customerId } : {}) }
              : item,
          )
        : [
            ...items,
            {
              product,
              quantity: nextQuantity,
              ...(customerId !== undefined ? { localCustomerId: customerId } : {}),
            },
          ],
    );
  }

  setQuantity(productId: string, quantity: number, cartId?: string): void {
    if (!Number.isInteger(quantity) || quantity < 1) {
      this.remove(productId, cartId);
      return;
    }
    const matches = (item: CartItem): boolean =>
      cartId !== undefined ? item.apiDetails?.cartId === cartId : item.product.id === productId;
    const product = this._items().find(matches)?.product;
    if (!product || quantity > this.maxQuantity(product)) return;
    this.save(
      this._items().map((item) => matches(item) ? { ...item, quantity } : item),
    );
  }

  remove(productId: string, cartId?: string): void {
    this.save(
      this._items().filter((item) =>
        cartId !== undefined ? item.apiDetails?.cartId !== cartId : item.product.id !== productId,
      ),
    );
  }

  /**
   * Changes one of the signed-in customer's cart rows by one unit through the cart API: PUT quantity with the row's
   * CART_ID and ACTION "INCREASE" or "DECREASE". The row then has the QUANTITY the backend answers, and every count and
   * total follows from it (the header badge, subtotal, shipping, order total). Until the answer the row keeps its
   * quantity, also when the request fails, and `quantityChanging` is true; another change of the same row meanwhile
   * sends nothing. Nothing is sent for a DECREASE at quantity 1, for a row without a CART_ID (a guest's row or one saved
   * only on this device: setItemQuantity), or for another customer's row. An answer that comes after a sign-out or
   * another customer's sign-in changes nothing.
   */
  // CHANGED (new): the quantity buttons changed the row on this device only, so the backend kept the old quantity.
  changeQuantity(item: CartItem, action: CartQuantityAction): Observable<void> {
    return defer(() => {
      if (!item.apiDetails) {
        return throwError(() => new Error('This item is not in the saved shopping cart, so its quantity cannot be changed through the API.'));
      }
      const { cartId, customerId } = item.apiDetails;
      if (this.quantityChanges().has(cartId)) return EMPTY;
      // The row as the cart has it now (the caller's copy can be older).
      const row = this._items().find((entry) => entry.apiDetails?.cartId === cartId) ?? item;
      if (action === 'DECREASE' && row.quantity <= 1) {
        return throwError(() => new RangeError('The quantity cannot be less than 1.'));
      }
      this.markQuantityChange(cartId, true);
      return this.shoppingCart.changeQuantity(row, action).pipe(
        tap((quantity) => this.applyQuantity(cartId, customerId, quantity)),
        map(() => undefined),
        finalize(() => this.markQuantityChange(cartId, false)),
      );
    });
  }

  /** True while this row's quantity change (changeQuantity) waits for its answer. */
  // CHANGED (new)
  quantityChanging(item: CartItem): boolean {
    const cartId = item.apiDetails?.cartId;
    return cartId !== undefined && this.quantityChanges().has(cartId);
  }

  /**
   * True when the cart has this line: one of the signed-in customer's rows or a guest's row (cartRowIsLine). Reads the
   * `items` signal, so a computed that calls it follows every change of the cart. Never another customer's rows: they
   * are dropped at sign-in (onSessionChange) and a read for another customer is ignored (mergeFetchedItems).
   */
  // CHANGED (new)
  hasLine(line: CartLine): boolean {
    return this._items().some((row) => cartRowIsLine(row, line));
  }

  /** The signed-in customer's own row (shopping_cart/get, with its CART_ID) of this line, if the cart has one. */
  // CHANGED (new)
  customerRowOf(line: CartLine): CartItem | undefined {
    return this._items().find((row) => row.apiDetails !== undefined && cartRowIsLine(row, line));
  }

  // ---- CHANGED (new): a guest's rows ----

  /**
   * Adds a guest's row (`item.guest` set), or adds its quantity to the row of the same product, variant and size,
   * whose product values are refreshed. False (nothing added) when it is out of stock or more than can be ordered.
   */
  addGuestItem(item: CartItem): boolean {
    if (!item.guest || item.apiDetails || !item.product.inStock || !isPositiveId(item.quantity)) return false;
    const key = guestRowKey(item);
    const items = this._items();
    const existing = items.find((row) => row.guest !== undefined && guestRowKey(row) === key);
    const quantity = (existing?.quantity ?? 0) + item.quantity;
    if (quantity > this.maxQuantity(item.product)) return false;
    this.save(
      existing
        ? items.map((row) =>
            row === existing ? { ...item, quantity, guest: { ...item.guest!, addedAt: existing.guest!.addedAt } } : row,
          )
        : [...items, item],
    );
    return true;
  }

  /** Sets one row's quantity: a customer's row by its CART_ID, a guest's by its product, variant and size. */
  setItemQuantity(item: CartItem, quantity: number): void {
    if (!item.guest) {
      this.setQuantity(item.product.id, quantity, item.apiDetails?.cartId);
      return;
    }
    if (!Number.isInteger(quantity) || quantity < 1) {
      this.removeItem(item);
      return;
    }
    if (quantity > this.maxQuantity(item.product)) return;
    const key = guestRowKey(item);
    this.save(this._items().map((row) => (row.guest !== undefined && guestRowKey(row) === key ? { ...row, quantity } : row)));
  }

  /** Removes one row: a customer's row by its CART_ID, a guest's by its product, variant and size. */
  removeItem(item: CartItem): void {
    if (!item.guest) {
      this.remove(item.product.id, item.apiDetails?.cartId);
      return;
    }
    const key = guestRowKey(item);
    this.save(this._items().filter((row) => !(row.guest !== undefined && guestRowKey(row) === key)));
  }

  /**
   * Reads the signed-in customer's cart (shopping_cart/get) into the cart, so the header badge and every page show it.
   * Called at start (a reload) and at each sign-in, and by the pages that open on the cart. A read already running for
   * the same CUSTOMER_ID is shared, never sent twice; a reply for a customer who is no longer signed in is ignored
   * (mergeFetchedItems). A read after an add, a removal or a quantity change must see that change, so those keep
   * their own shopping_cart/get. (A quantity button's change needs no read: changeQuantity takes the backend's
   * QUANTITY from its answer.)
   */
  // CHANGED (new): the cart used to be read only by the pages that show it (Cart, checkout), so after a reload the
  // header badge left out the customer's rows on every other page.
  loadCustomerCart(): Observable<CartItem[]> {
    const customerId = this.auth.customerId();
    if (customerId === undefined) {
      return throwError(() => new Error('A valid customer ID is unavailable. Sign in again to load your cart.'));
    }
    const running = this.customerCartRead;
    if (running?.customerId === customerId) return running.request;
    const request: Observable<CartItem[]> = this.shoppingCart.getCart(customerId).pipe(
      tap((items) => this.mergeFetchedItems(items, customerId)),
      finalize(() => {
        if (this.customerCartRead?.request === request) this.customerCartRead = null;
      }),
      share({ connector: () => new ReplaySubject<CartItem[]>(1), resetOnRefCountZero: true }),
    );
    this.customerCartRead = { customerId, request };
    return request;
  }

  // CHANGED: rows of products already known to be delisted are marked at once; the others are looked up.
  // CHANGED: a row kept at sign-out that is in this customer's cart again is dropped (shown once, as the cart's row).
  mergeFetchedItems(fetched: CartItem[], requestedCustomerId?: number): void {
    if (requestedCustomerId !== undefined && requestedCustomerId !== this.auth.customerId()) return;
    // CHANGED: rows without an image they can show get their product's image when it was looked up already.
    const items = this.markDelisted(this.withProductImages(fetched));
    const activeItems = items.filter((item) => !item.apiDetails?.saveForLater);
    this._savedItems.set(this.uniqueByCartId(items.filter((item) => item.apiDetails?.saveForLater)));
    this.fetchedItems = activeItems;
    const customerId = requestedCustomerId ?? this.auth.customerId();
    // CHANGED (new): this customer's cart is known now (customerCartLoaded).
    this.readCustomerId.set(customerId ?? null);
    const inCart = new Set(activeItems.map(customerRowKey));
    const before = this._items();
    const localItems = before.filter((item) =>
      !item.apiDetails &&
      (requestedCustomerId === undefined ||
        item.guest !== undefined ||
        item.localCustomerId === undefined ||
        item.localCustomerId === requestedCustomerId) &&
      !(
        item.guest?.fromCustomerId !== undefined &&
        item.guest.fromCustomerId === customerId &&
        inCart.has(guestRowKey(item))
      ));
    if (!this.localItemsLoaded()) {
      this._items.set(this.mergeFetchedAndLocalItems(activeItems, localItems, requestedCustomerId));
      const keptGuestItems = this.guestItems();
      if (keptGuestItems.length !== before.filter((item) => item.guest !== undefined).length) {
        this.storeGuestItems(keptGuestItems);
      }
    } else {
      this.save(this.mergeFetchedAndLocalItems(activeItems, localItems, requestedCustomerId));
    }
    this.checkProductStatuses(activeItems);
  }

  // CHANGED: moveToSavedForLater and dropSavedItem are removed: Save for later and the hearts use the wishlist APIs
  // (wishlist/manage), so no cart row is marked saved for later from here any more.

  clear(): void {
    this.save([]);
  }

  /**
   * shopping_cart/get does not say whether a product is still listed, so each product of the customer's cart is
   * looked up once per session (products/get?PRODUCT_ID=<id>, which also returns inactive products). A product
   * reported inactive marks its rows as delisted. A failed lookup leaves the rows as they are and is asked again on
   * the next cart load.
   * The same answer gives the product's image to its rows that have none they can show (withProductImages): no other
   * request is made for images.
   */
  // CHANGED (new)
  // CHANGED: the product is kept for its image (lookedUpProducts).
  private checkProductStatuses(items: readonly CartItem[]): void {
    const productIds = [
      ...new Set(items.filter((item) => item.apiDetails !== undefined).map((item) => item.product.id)),
    ].filter((id) => !this.checkedProductIds.has(id));
    for (const id of productIds) {
      this.checkedProductIds.add(id);
      this.catalog.loadProductOffer(id).subscribe({
        next: (offer) => {
          if (offer) this.lookedUpProducts.set(id, offer.product);
          const delisted = offer?.product.isActive === false;
          if (delisted) this.delistedProductIds.update((ids) => new Set(ids).add(id));
          const items = this.withProductImages(this._items());
          if (delisted || items !== this._items()) this.save(this.markDelisted(items));
          const saved = this.withProductImages(this._savedItems());
          if (saved !== this._savedItems()) this._savedItems.set(saved);
        },
        error: () => this.checkedProductIds.delete(id),
      });
    }
  }

  /**
   * The customer's rows (shopping_cart/get) that have no image they can show by themselves, with their product's
   * primary image from products/get (lookedUpProducts): the IMAGES entry stored under the row's PRODUCT_IMAGE, else the
   * image the product listing shows. That is a variant without its own image (no VARIANT_IMAGE, none chosen at Add to
   * Cart) and a product whose PRODUCT_IMAGE is a "products/<id>/images/<file>" path. A row with an image, a guest's row,
   * and a product not looked up yet (or without an image) are unchanged: the row keeps its empty image box.
   * Returns `items` itself when no row changed.
   */
  // CHANGED (new)
  private withProductImages(items: CartItem[]): CartItem[] {
    let changed = false;
    const shown = items.map((item) => {
      const looked = item.apiDetails ? this.lookedUpProducts.get(item.product.id) : undefined;
      if (!looked || showsOwnImage(item.product)) return item;
      const image = productMainImage(looked, item.apiDetails?.productImagePath ?? '');
      if (!image) return item;
      changed = true;
      return { ...item, product: withCartImage(item.product, image) };
    });
    return changed ? shown : items;
  }

  /**
   * The backend's QUANTITY for the row with this CART_ID, when `customerId` is still signed in and the row is still in
   * the cart (removed meanwhile: nothing to change).
   */
  // CHANGED (new)
  private applyQuantity(cartId: string, customerId: number, quantity: number): void {
    if (this.auth.customerId() !== customerId) return;
    const items = this._items();
    const isRow = (row: CartItem): boolean => row.apiDetails?.cartId === cartId && row.apiDetails.customerId === customerId;
    if (!items.some(isRow)) return;
    this.save(items.map((row) => (isRow(row) ? { ...row, quantity } : row)));
  }

  // CHANGED (new)
  private markQuantityChange(cartId: string, changing: boolean): void {
    this.quantityChanges.update((cartIds) => {
      const next = new Set(cartIds);
      if (changing) next.add(cartId);
      else next.delete(cartId);
      return next;
    });
  }

  /** Delisted products' rows: `isActive: false` and out of stock, so totals skip them and checkout is blocked. */
  // CHANGED (new)
  private markDelisted(items: CartItem[]): CartItem[] {
    const delisted = this.delistedProductIds();
    if (!delisted.size) return items;
    return items.map((item) =>
      delisted.has(item.product.id) && item.product.isActive !== false
        ? { ...item, product: { ...item.product, isActive: false, inStock: false } }
        : item,
    );
  }

  // CHANGED: a guest's rows are saved under their own key (STORAGE_KEYS.guestCart).
  private save(items: CartItem[]): void {
    this._items.set(items);
    this.storage.setSession(STORAGE_KEYS.cart, items.filter((item) => item.guest === undefined));
    this.storeGuestItems(items);
    if (this.fetchedItems !== null) {
      this.fetchedItems = items.filter((item) => item.apiDetails !== undefined);
    }
  }

  /** Saves the guest's rows of `items` (STORAGE_KEYS.guestCart), or removes the key when there are none. */
  // CHANGED (new): split from save.
  private storeGuestItems(items: readonly CartItem[]): void {
    const guestItems = items.filter((item) => item.guest !== undefined);
    if (guestItems.length) this.storage.setSession(STORAGE_KEYS.guestCart, guestItems);
    else this.storage.removeSession(STORAGE_KEYS.guestCart);
  }

  /**
   * Sign-in and sign-out (and the state at start):
   * - Signed out (logout, or a session that could not be refreshed): the customer's cart rows stay on this device as
   *   guest rows, with their product, variant, size, image, quantity and price, so the cart looks the same, also after
   *   a reload or a browser restart. They go back into the cart when that customer signs in again
   *   (GuestCartMergeService; a row the cart already has is not added twice). Rows saved for later are the account's
   *   and are no longer shown.
   * - Signed in: server rows are loaded for that customer's CUSTOMER_ID only. Cached server rows for other customer
   *   IDs are not restored; a guest's own rows stay, as before.
   * - A customer's cart is read at once (loadCustomerCart), also after a reload, so the header badge does not wait for
   *   the Cart page. A failed read leaves the badge as it is (the Cart page reads again and shows the error). The read
   *   of a previous session is dropped.
   */
  // CHANGED (new)
  // CHANGED: reads the customer's cart (it was read only when a page that shows the cart opened).
  private onSessionChange(signedIn: boolean, customerId: number | undefined): void {
    this.sessionCartRead?.unsubscribe();
    this.sessionCartRead = null;
    // CHANGED (new): the new session's cart is not read yet.
    this.readCustomerId.set(null);
    if (signedIn) {
      const items = this._items();
      const own = items.filter((item) =>
        item.guest
          ? item.guest.fromCustomerId === undefined || item.guest.fromCustomerId === customerId
          : !item.apiDetails &&
            (item.localCustomerId === undefined || item.localCustomerId === customerId),
      );
      this._items.set(own);
      this._savedItems.set([]);
      this.fetchedItems = null;
      this.storeGuestItems(own);
      this.retainStoredItemsForCustomer(customerId);
      if (customerId !== undefined) {
        this.sessionCartRead = this.loadCustomerCart().subscribe({ error: () => undefined });
      }
      return;
    }
    this._savedItems.set([]);
    const items = this._items();
    const inMemory = items.filter((item) => item.apiDetails !== undefined);
    const stored = this.storedCustomerRows();
    const pendingCustomerRows = this.storedItems.some((entry) => entry.customerRow);
    // The customer's rows: those read from shopping_cart/get on this page, else the ones saved on this device.
    const customerRows: readonly unknown[] = this.fetchedItems !== null ? inMemory : stored;
    this.fetchedItems = null;
    this.storedItems = this.storedItems.filter((entry) => !entry.customerRow);
    if (!inMemory.length && !stored.length && !pendingCustomerRows) return;

    const keys = new Set(items.filter((item) => item.guest !== undefined).map(guestRowKey));
    const addedAt = Date.now();
    const kept = customerRows.flatMap((row) => {
      const guestRow = guestRowFromCustomerRow(row, addedAt);
      if (!guestRow || keys.has(guestRowKey(guestRow))) return [];
      keys.add(guestRowKey(guestRow));
      return [guestRow];
    });
    // Rows restored earlier from the saved cart (product only) are these same rows: they go.
    const keptProductIds = new Set(kept.map((item) => item.product.id));
    this.save([
      ...kept,
      ...items.filter(
        (item) =>
          !item.apiDetails &&
          item.localCustomerId === undefined &&
          (item.guest !== undefined || !keptProductIds.has(item.product.id)),
      ),
    ]);
    // Rows saved on this device that no page has restored yet stay saved (without the customer's).
    if (!this.localItemsLoaded() && this.storedItems.length) {
      this.storage.setSession(STORAGE_KEYS.cart, this.storedItems.map(({ id, quantity }) => ({ product: { id }, quantity })));
    }
  }

  /** The customer's rows (shopping_cart/get) saved on this device (STORAGE_KEYS.cart). */
  // CHANGED (new)
  private storedCustomerRows(): unknown[] {
    const stored = this.storage.getSession<unknown>(STORAGE_KEYS.cart);
    return Array.isArray(stored) ? stored.filter((entry) => isRecord(entry) && isRecord(entry['apiDetails'])) : [];
  }

  private mergeFetchedAndLocalItems(
    fetchedItems: CartItem[],
    localItems: CartItem[],
    customerId?: number,
  ): CartItem[] {
    const fetchedProductIds = new Set(fetchedItems.map((item) => item.product.id));
    return [
      ...fetchedItems,
      ...localItems.filter(
        (item) =>
          item.guest !== undefined ||
          ((customerId === undefined ||
            item.localCustomerId === undefined ||
            item.localCustomerId === customerId) &&
            !fetchedProductIds.has(item.product.id)),
      ),
    ];
  }

  private retainStoredItemsForCustomer(customerId: number | undefined): void {
    const stored = this.storage.getSession<unknown>(STORAGE_KEYS.cart);
    if (!Array.isArray(stored)) {
      this.storedItems = [];
      return;
    }
    const owned = stored.filter((entry) => {
      if (!isRecord(entry)) return false;
      const details = entry['apiDetails'];
      if (isRecord(details)) return Number(details['customerId']) === customerId;
      return entry['localCustomerId'] === undefined || Number(entry['localCustomerId']) === customerId;
    });
    this.storage.setSession(STORAGE_KEYS.cart, owned);
    this.storedItems = this.readStoredItems();
  }

  /** A guest's rows saved in storage (STORAGE_KEYS.guestCart); invalid entries are skipped. */
  // CHANGED (new)
  private readStoredGuestItems(): CartItem[] {
    const stored = this.storage.getSession<unknown>(STORAGE_KEYS.guestCart);
    if (!Array.isArray(stored)) return [];
    return stored.flatMap((entry) => {
      const item = storedGuestItem(entry);
      return item ? [item] : [];
    });
  }

  private uniqueByCartId(items: CartItem[]): CartItem[] {
    const seen = new Set<string>();
    return items.filter((item) => {
      const cartId = item.apiDetails?.cartId;
      if (cartId === undefined) return true;
      if (seen.has(cartId)) return false;
      seen.add(cartId);
      return true;
    });
  }

  private maxQuantity(product: CartItem['product']): number {
    return Math.max(
      1,
      Math.min(
        product.stockLeft ?? Number.MAX_SAFE_INTEGER,
        product.maxOrderQuantity ?? Number.MAX_SAFE_INTEGER,
      ),
    );
  }

  // CHANGED: `customerRow`: the entry is a customer's row (shopping_cart/get), which sign-out keeps as a guest row.
  private readStoredItems(): {
    id: string;
    quantity: number;
    customerRow: boolean;
    localCustomerId?: number;
  }[] {
    const stored = this.storage.getSession<unknown>(STORAGE_KEYS.cart);
    if (!Array.isArray(stored)) return [];

    return stored.flatMap((entry): {
      id: string;
      quantity: number;
      customerRow: boolean;
      localCustomerId?: number;
    }[] => {
      if (!isRecord(entry) || !isRecord(entry['product'])) return [];

      const id = entry['product']['id'];
      const quantity = entry['quantity'];
      if (
        typeof id !== 'string' ||
        typeof quantity !== 'number' ||
        !Number.isInteger(quantity) ||
        quantity < 1
      ) {
        return [];
      }

      return [{
        id,
        quantity,
        customerRow: isRecord(entry['apiDetails']),
        ...(isPositiveId(entry['localCustomerId']) ? { localCustomerId: entry['localCustomerId'] } : {}),
      }];
    });
  }
}