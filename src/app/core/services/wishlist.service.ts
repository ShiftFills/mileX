import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { API_ENDPOINTS } from '@core/constants/api-endpoints';
import { APP_ROUTES } from '@core/constants/app-routes';
import { STORAGE_KEYS } from '@core/constants/storage-keys';
import { Product, WishlistAction, WishlistItem, WishlistPage } from '@shared/models';
import { EMPTY, Observable, expand, finalize, map, tap, throwError } from 'rxjs';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';
import { ProductCatalogService, mapProduct } from './product-catalog.service';
import { StorageService } from './storage.service';
import { ToastService } from './toast.service';

// CHANGED: rewritten for the wishlist APIs (POST wishlist/manage, GET wishlist/get). The hearts used to save cart rows
// for later (PUT wishlist/save_for_later, DELETE shopping_cart/delete) and read them from shopping_cart/get.

/** Rows per wishlist/get request when the hearts read the customer's whole wishlist (sync). */
const SYNC_PAGE_SIZE = 100;
/** At most this many wishlist/get pages per sync, should the API ignore OFFSET and keep sending full pages. */
const MAX_SYNC_PAGES = 20;
const NO_KEYS: ReadonlySet<string> = new Set();

/** The products a heart can be for. */
// CHANGED: only the ID (the product's variant fields no longer pick a default variant).
type HeartProduct = Pick<Product, 'id'>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
  if ((typeof value !== 'string' && typeof value !== 'number') || !String(value).trim()) return undefined;
  return String(value).trim();
}

/** A positive whole number (number or numeric text), else undefined. */
function positiveId(value: unknown): number | undefined {
  const raw = text(value);
  const parsed = raw === undefined ? NaN : Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function optionalNumber(value: unknown): number | undefined {
  const raw = text(value);
  const parsed = raw === undefined ? NaN : Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * The key of one wishlist item: its PRODUCT_ID and PRODUCT_VARIANT_ID. The main product saved without a variant
 * (PRODUCT_VARIANT_ID null) is an item of its own, apart from each of its variants.
 */
// CHANGED: a null variant (the main product).
function itemKey(productId: string | number, variantId: number | null): string {
  return `${Number(productId)}:${variantId ?? ''}`;
}

/**
 * The PRODUCT_VARIANT_ID for a heart: the variant the customer selected, or null for the main product when none is
 * (a product card, or the Product View before a variant is picked). Never a default or first variant. Undefined for
 * an ID that is not a positive whole number.
 */
// CHANGED (new): replaces defaultVariantId, which picked the first variant in stock (else the first, else the
// products/get row's VARIANT_ID) when no variant was selected.
function heartVariant(variantId: string | number | null | undefined): number | null | undefined {
  return variantId === null || variantId === undefined ? null : positiveId(variantId);
}

/** True for a `status` / `success` value that reports success (true, 1, 200, "SUCCESS", …). */
function isSuccessful(value: unknown): boolean {
  return value === true || value === 1 || value === 200 || value === 201 ||
    (typeof value === 'string' && ['SUCCESS', 'OK', '200', '201', 'TRUE', '1'].includes(value.trim().toUpperCase()));
}

/** Checks a wishlist response's `status` / `success` envelope; throws its message (or `fallback`) on failure. */
function assertSuccessfulEnvelope(response: unknown, fallback: string): Record<string, unknown> {
  if (!isRecord(response)) throw new Error('The wishlist API returned an invalid response.');
  const status = response['status'] ?? response['STATUS'];
  const success = response['success'] ?? response['SUCCESS'];
  if (status === undefined && success === undefined) throw new Error('The wishlist API returned an invalid response.');
  if ((status !== undefined && !isSuccessful(status)) || (success !== undefined && !isSuccessful(success))) {
    throw new Error(text(response['message'] ?? response['MESSAGE']) ?? fallback);
  }
  return response;
}

/**
 * The variant a wishlist/get row was saved with: its PRODUCT_VARIANT_ID when that is a positive whole number, else null
 * for the main product, saved without a variant. Null, a missing or empty value, 0 and text such as "null" all mean no
 * variant, so such a row is always shown, never rejected. MATCHED_VARIANT_ID is read only when the row has no
 * PRODUCT_VARIANT_ID field at all: for a main product it may name a variant the customer never chose.
 */
// CHANGED (new): a null PRODUCT_VARIANT_ID is the main product (MATCHED_VARIANT_ID used to stand in for it).
// CHANGED: any value that is not a variant ID is the main product; it rejected the whole page for 0 or "null".
function savedVariantId(row: Record<string, unknown>): number | null {
  const value = 'PRODUCT_VARIANT_ID' in row ? row['PRODUCT_VARIANT_ID'] : row['MATCHED_VARIANT_ID'];
  return positiveId(value) ?? null;
}

/**
 * One wishlist/get row. PRODUCT_ID must be a positive whole number, and PRODUCT_VARIANT_ID names the saved variant, or
 * none (the main product): they identify the item, and Remove sends them back. The product is mapped from the row's
 * own fields, like a products/get record. A row of another customer is rejected.
 */
// CHANGED: an item may be the main product (variantId null).
// CHANGED: only the product ID can make a row invalid now, and the message says so.
function mapWishlistItem(value: unknown, customerId: number): WishlistItem {
  if (!isRecord(value)) throw new Error('The wishlist API returned an invalid item.');
  const productId = positiveId(value['PRODUCT_ID']);
  const variantId = savedVariantId(value);
  if (productId === undefined) throw new Error('The wishlist API returned an item without a valid product ID.');
  const rowCustomerId = positiveId(value['CUSTOMER_ID']);
  if (rowCustomerId !== undefined && rowCustomerId !== customerId) {
    throw new Error('The wishlist API returned an item for a different customer.');
  }
  const product = mapProduct(value);
  if (!product) throw new Error('The wishlist API returned an item without a product name or price.');
  const wishlistId = text(value['WISHLIST_ID']);
  // The main product's card names no variant.
  const card: Product = { ...product };
  delete card.variantId;
  if (variantId !== null) card.variantId = variantId;
  return {
    ...(wishlistId ? { wishlistId } : {}),
    productId,
    variantId,
    product: card,
  };
}

/**
 * One wishlist/get page (`data: null` is an empty one). Without a reported total_records, the page is the last one
 * when it has fewer rows than LIMIT, which also gives the total. An item the API lists twice (the same product and
 * variant, or the same main product) is shown once.
 */
// CHANGED: one card per item (a main product joined to each of its variants can come back once per variant).
function mapWishlistPage(response: unknown, customerId: number, limit: number, offset: number): WishlistPage {
  const envelope = assertSuccessfulEnvelope(response, 'The wishlist could not be loaded.');
  const data = envelope['data'] ?? envelope['DATA'];
  if (data !== null && data !== undefined && !Array.isArray(data)) {
    throw new Error('The wishlist API returned an invalid item list.');
  }
  const rows: unknown[] = Array.isArray(data) ? data : [];
  const seen = new Set<string>();
  const items = rows
    .map((row) => mapWishlistItem(row, customerId))
    .filter((item) => {
      const key = itemKey(item.productId, item.variantId);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  const reported = optionalNumber(envelope['total_records'] ?? envelope['TOTAL_RECORDS']);
  const total = reported !== undefined && Number.isSafeInteger(reported) && reported >= 0
    ? reported
    : rows.length < limit
      ? offset + rows.length
      : undefined;
  return {
    items,
    hasNext: total !== undefined ? offset + rows.length < total : rows.length === limit,
    ...(total !== undefined ? { total } : {}),
  };
}

/**
 * Checks a POST wishlist/manage response (`{ status: true, message, data: { CUSTOMER_ID, PRODUCT_ID,
 * PRODUCT_VARIANT_ID } }`): it must report success, for the product and variant that were sent. For the main product
 * (null sent), a returned variant ID means the API saved a variant instead, which is an error.
 */
// CHANGED: variantId null (the main product).
function assertManaged(response: unknown, productId: number, variantId: number | null, action: WishlistAction): void {
  const envelope = assertSuccessfulEnvelope(
    response,
    action === 'ADD' ? 'The item could not be added to your wishlist.' : 'The item could not be removed from your wishlist.',
  );
  const data = envelope['data'] ?? envelope['DATA'];
  if (!isRecord(data)) return;
  const returnedProduct = positiveId(data['PRODUCT_ID']);
  const returnedVariant = positiveId(data['PRODUCT_VARIANT_ID']);
  if (
    (returnedProduct !== undefined && returnedProduct !== productId) ||
    (returnedVariant !== undefined && returnedVariant !== variantId)
  ) {
    throw new Error('The wishlist API returned a different product.');
  }
}

/**
 * The wishlist, shared by every screen with a heart (Products listing and search, Product View, related products,
 * an offer's products, the Wishlist screen and the cart's Save for later):
 * - Signed-in customers: the server wishlist. An item is a PRODUCT_ID with its PRODUCT_VARIANT_ID: the variant the
 *   customer selected, or null for the main product when none was selected (never a default or first variant). POST
 *   wishlist/manage adds or removes one (ACTION "ADD" / "REMOVE"); GET wishlist/get lists them a page at a time.
 *   Which items are saved is kept here (`has`), from wishlist/get and from every successful add or remove, so all
 *   hearts stay in step without asking the API again.
 * - Signed-out visitors: a heart sends them to Login. Product IDs saved on this device earlier (`products`, `toggle`)
 *   are still shown, and can be removed, on the Wishlist screen; a visitor's hearts show them filled.
 */
@Injectable({ providedIn: 'root' })
export class WishlistService {
  private readonly api = inject(ApiService);
  private readonly storage = inject(StorageService);
  private readonly catalog = inject(ProductCatalogService);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly productIds = signal(this.readProductIds());
  /** The saved items (PRODUCT_ID:PRODUCT_VARIANT_ID keys) and the customer they belong to. */
  private readonly saved = signal<{ customerId: number; keys: ReadonlySet<string> } | null>(null);
  /** Products whose heart request is in flight (one at a time per product). */
  private readonly pendingIds = signal<ReadonlySet<string>>(new Set());
  /** The customer whose whole wishlist was read for the hearts (once per signed-in customer). */
  private syncedCustomerId: number | null = null;

  /** True for a signed-in customer: the hearts use the server wishlist. */
  private readonly isCustomer = computed(
    () => this.auth.user()?.userType?.trim().toUpperCase() === 'CUSTOMER',
  );

  /** The signed-in customer's saved items; none for anyone else (another customer's are never shown). */
  private readonly savedKeys = computed(() => {
    const saved = this.saved();
    return saved && this.isCustomer() && saved.customerId === this.auth.customerId() ? saved.keys : NO_KEYS;
  });

  /** Products saved on this device (the Wishlist screen's "Saved on this device" list, and guests). */
  readonly products = computed(() => {
    const savedIds = new Set(this.productIds());
    return this.catalog.products().filter((product) => savedIds.has(product.id));
  });

  /**
   * A filled heart. Customers: what the heart is for is in their wishlist: the variant `variantId`, or the main
   * product without one (a product card's heart). Another saved variant of the product, or the main product for a
   * variant, does not fill it. Guests: the product is saved on this device.
   */
  // CHANGED: without `variantId`, the main product (it was the product's default variant).
  has(product: HeartProduct, variantId?: string | number | null): boolean {
    if (!this.isCustomer()) return this.productIds().includes(product.id);
    const variant = heartVariant(variantId);
    return variant !== undefined && this.savedKeys().has(itemKey(product.id, variant));
  }

  /** True when this product ID is saved on this device (the device wishlist). */
  hasOnDevice(productId: string): boolean {
    return this.productIds().includes(productId);
  }

  /** True while the heart request for this product is in flight. */
  isPending(productId: string): boolean {
    return this.pendingIds().has(productId);
  }

  /** The device wishlist (guests): adds or removes a product ID on this device. */
  toggle(productId: string): void {
    const ids = this.productIds();
    const next = ids.includes(productId)
      ? ids.filter((id) => id !== productId)
      : [...ids, productId];
    this.productIds.set(next);
    this.storage.set(STORAGE_KEYS.wishlist, next);
  }

  /**
   * Reads the signed-in customer's whole wishlist once (GET wishlist/get, SYNC_PAGE_SIZE rows a page), so the hearts
   * show what is saved after a page reload. Screens with hearts call it; later adds and removes keep it up to date.
   */
  sync(): void {
    const customerId = this.auth.customerId();
    if (!this.isCustomer() || customerId === undefined || this.syncedCustomerId === customerId) return;
    this.syncedCustomerId = customerId;
    this.loadPage(SYNC_PAGE_SIZE, 0)
      .pipe(
        expand((page, index) =>
          page.hasNext && index + 1 < MAX_SYNC_PAGES
            ? this.loadPage(SYNC_PAGE_SIZE, (index + 1) * SYNC_PAGE_SIZE)
            : EMPTY,
        ),
      )
      // Each page fills its hearts (loadPage); a failed read is tried again on the next screen with hearts.
      .subscribe({ error: () => (this.syncedCustomerId = null) });
  }

  /**
   * One page of the signed-in customer's wishlist: GET wishlist/get?LIMIT=…&OFFSET=… (the access token identifies the
   * customer). Its items fill their hearts.
   */
  loadPage(limit: number, offset: number): Observable<WishlistPage> {
    if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(offset) || offset < 0) {
      return throwError(() => new RangeError('LIMIT must be a positive and OFFSET a non-negative safe integer.'));
    }
    const customerId = this.auth.customerId();
    if (!this.isCustomer() || customerId === undefined) {
      return throwError(() => new Error('Sign in as a customer to see your wishlist.'));
    }
    return this.api
      .get<unknown>(API_ENDPOINTS.wishlist.get, { LIMIT: limit, OFFSET: offset })
      .pipe(
        map((response) => mapWishlistPage(response, customerId, limit, offset)),
        tap((page) => this.updateKeys(customerId, (keys) => {
          for (const item of page.items) keys.add(itemKey(item.productId, item.variantId));
        })),
      );
  }

  /**
   * Adds or removes one item: POST wishlist/manage `{ PRODUCT_ID, PRODUCT_VARIANT_ID, ACTION }`, with
   * PRODUCT_VARIANT_ID null for the main product. Only a response that reports success (for that product and
   * variant) changes the saved state, and with it every heart for that item. Used by the hearts, the Wishlist screen
   * and the cart's Save for later.
   */
  // CHANGED: variantId null sends PRODUCT_VARIANT_ID null (the main product).
  manage(productId: string | number, variantId: string | number | null, action: WishlistAction): Observable<void> {
    const product = positiveId(productId);
    const variant = heartVariant(variantId);
    if (product === undefined || variant === undefined) {
      return throwError(() => new RangeError('Product and variant IDs must be positive whole numbers.'));
    }
    const customerId = this.auth.customerId();
    if (!this.isCustomer() || customerId === undefined) {
      return throwError(() => new Error('Sign in as a customer to use your wishlist.'));
    }
    return this.api
      .post<unknown>(API_ENDPOINTS.wishlist.manage, { PRODUCT_ID: product, PRODUCT_VARIANT_ID: variant, ACTION: action })
      .pipe(
        map((response) => assertManaged(response, product, variant, action)),
        tap(() => this.updateKeys(customerId, (keys) => {
          if (action === 'ADD') keys.add(itemKey(product, variant));
          else keys.delete(itemKey(product, variant));
        })),
      );
  }

  /**
   * A heart was tapped. Signed out: Login, then back to this page. Signed in but not as a customer: an error.
   * Customers: POST wishlist/manage for what the heart is for (`variantId`, the screen's selected variant; without
   * one, the main product with PRODUCT_VARIANT_ID null): ACTION "REMOVE" for a filled heart, "ADD" for an empty one.
   * One request at a time per product; the heart changes only after the API succeeded, and a toast reports the result.
   */
  // CHANGED: without `variantId`, the main product (it was the product's default variant, else its saved one).
  toggleProduct(product: Product, variantId?: string | number | null): void {
    if (!this.auth.isAuthenticated()) {
      this.signInAndReturn();
      return;
    }
    if (!this.isCustomer()) {
      this.toast.showError('Only customer accounts can save items to the wishlist.');
      return;
    }
    if (this.auth.customerId() === undefined) {
      this.toast.showError('Sign in again to use your wishlist.');
      return;
    }
    if (this.isPending(product.id)) return;

    const variant = heartVariant(variantId);
    if (variant === undefined) {
      this.toast.showError(`${product.name} cannot be saved to your wishlist right now. Variant details are missing.`);
      return;
    }
    const action: WishlistAction = this.savedKeys().has(itemKey(product.id, variant)) ? 'REMOVE' : 'ADD';
    this.setPending(product.id, true);
    this.manage(product.id, variant, action)
      .pipe(finalize(() => this.setPending(product.id, false)))
      .subscribe({
        next: () =>
          this.toast.showSuccess(
            action === 'ADD'
              ? `${product.name} was added to your wishlist.`
              : `${product.name} was removed from your wishlist.`,
          ),
        error: (error: unknown) => {
          // CHANGED: a 401 / 403 never shows the backend's auth text ("Access token is required"). The session ended
          // meanwhile (the interceptor could not renew it): Login, then back. Still signed in: a plain message.
          if (error instanceof HttpErrorResponse && (error.status === 401 || error.status === 403)) {
            if (this.auth.isAuthenticated()) {
              this.toast.showError(`${product.name} could not be saved to your wishlist. Please try again.`);
            } else {
              this.signInAndReturn();
            }
            return;
          }
          this.toast.showError(this.catalog.getErrorMessage(error));
        },
      });
  }

  /** Login, then back to the page the heart was tapped on (Login reads returnUrl). */
  // CHANGED (new): shared by the signed-out check and an ended session.
  private signInAndReturn(): void {
    void this.router.navigate([APP_ROUTES.login], { queryParams: { returnUrl: this.router.url } });
  }

  /** Changes this customer's saved items (another customer's are dropped first). */
  private updateKeys(customerId: number, change: (keys: Set<string>) => void): void {
    this.saved.update((saved) => {
      const keys = new Set(saved?.customerId === customerId ? saved.keys : []);
      change(keys);
      return { customerId, keys };
    });
  }

  private setPending(productId: string, pending: boolean): void {
    this.pendingIds.update((ids) => {
      const next = new Set(ids);
      if (pending) next.add(productId);
      else next.delete(productId);
      return next;
    });
  }

  private readProductIds(): string[] {
    const stored = this.storage.get<unknown>(STORAGE_KEYS.wishlist);
    if (!Array.isArray(stored)) return [];

    return [...new Set(stored.filter((id): id is string => typeof id === 'string'))];
  }
}
