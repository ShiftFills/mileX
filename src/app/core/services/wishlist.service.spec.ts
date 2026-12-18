// CHANGED: the wishlist hearts use POST wishlist/manage { PRODUCT_ID, PRODUCT_VARIANT_ID, ACTION } and GET wishlist/get
// (they used to save cart rows with PUT wishlist/save_for_later and remove them with DELETE shopping_cart/delete).
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { STORAGE_KEYS } from '@core/constants/storage-keys';
import { Product, WishlistPage } from '@shared/models';
import { AuthService } from './auth.service';
import { ProductCatalogService } from './product-catalog.service';
import { ToastService } from './toast.service';
import { WishlistMergeResult, WishlistService } from './wishlist.service';

const USER_ID = 3;
const CUSTOMER_ID = 1;
const MANAGE_URL = '/api/wishlist/manage';
const syncUrl = (offset = 0): string => `/api/wishlist/get?LIMIT=100&OFFSET=${offset}`;

function tokenWithClaims(claims: Record<string, unknown>): string {
  return `header.${btoa(JSON.stringify(claims)).replace(/=/g, '')}.signature`;
}

/** A product card's product: "tissuee", with variants 28 (in stock) and 29, as products/get sends it. */
const TISSUE: Product = {
  id: '18', name: 'tissuee', description: '', price: 70, currency: 'INR', imageUrl: '', category: 'category-1',
  inStock: true, sellerId: 52,
  variantOptions: [{ id: '29', price: 70, inStock: false }, { id: '28', price: 70, inStock: true }],
};

/** A wishlist/get row: the sample response's Ear Buds (product 19, variant 31). */
function wishlistRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    WISHLIST_ID: 3, CUSTOMER_ID, PRODUCT_ID: 19, PRODUCT_VARIANT_ID: 31, CREATED_AT: '2026-11-19T10:31:27.000Z',
    PRODUCT_NAME: 'Ear Buds', PRODUCT_CODE_SKU: 'SKU0019', CATEGORY_ID: 3, SUB_CATEGORY_ID: 2, BRAND_ID: 4,
    PRODUCT_IMAGE: 'uploads/products/Screenshot 2026-10-21 154159.png', PRODUCT_VIDEO: null, PRODUCT_DIMENSION: 1,
    PRODUCT_DESCRIPTION: 'Wireless Ear Buds', HSN_CODE: '847234', TAX_RATE: '18.00', SELLING_PRICE: '3000.00',
    PRICE: '4000.00', DISCOUNT: '0.00', STOCK_QUANTITY: 67, MINIMUM_ORDER_QUANTITY: 1, MAXIMUM_ORDER_QUANTITY: 4,
    WEIGHT: '12.00', LENGTH: '34.00', WIDTH: '22.00', HEIGHT: '1.00', SELLER_ID: 55, IS_ACTIVE: 'ACTIVE',
    CREATED_BY: 79, UPDATED_BY: null, UPDATED_AT: '2026-11-19T10:31:27.000Z', MATCHED_VARIANT_ID: 31,
    ...overrides,
  };
}

const wishlistResponse = (data: unknown[]) => ({ status: true, message: 'WISHLIST DETAILS FETCHED SUCCESSFULLY', data });

/** The documented POST wishlist/manage success response (PRODUCT_VARIANT_ID null for the main product). */
const managed = (productId: number, variantId: number | null, action: 'ADD' | 'REMOVE') => ({
  status: true,
  message: action === 'ADD' ? 'ADDED TO WISHLIST' : 'REMOVED FROM WISHLIST',
  data: { CUSTOMER_ID, PRODUCT_ID: productId, PRODUCT_VARIANT_ID: variantId },
});

describe('WishlistService', () => {
  let wishlist: WishlistService;
  let toast: ToastService;
  let http: HttpTestingController;

  function signInCustomer(): void {
    TestBed.inject(AuthService).setSession(
      { id: String(USER_ID), email: '', firstName: 'pooja123', lastName: '', userType: 'CUSTOMER' },
      tokenWithClaims({ USER_ID, CUSTOMER_ID }),
    );
  }

  /** Signs a customer in and reads their whole wishlist once (wishlist/get) with these rows. */
  function syncWishlist(rows: Record<string, unknown>[]): void {
    signInCustomer();
    wishlist.sync();
    http.expectOne(syncUrl()).flush(wishlistResponse(rows));
  }

  /** Taps the heart and returns the POST wishlist/manage request. */
  function tap(product: Product, variantId?: string | null): ReturnType<HttpTestingController['expectOne']> {
    wishlist.toggleProduct(product, variantId);
    const request = http.expectOne(MANAGE_URL);
    expect(request.request.method).toBe('POST');
    return request;
  }

  /** The device wishlist as stored (STORAGE_KEYS.wishlist), or null when there is none. */
  // CHANGED (new)
  const stored = (): unknown => JSON.parse(localStorage.getItem(STORAGE_KEYS.wishlist) ?? 'null');

  // CHANGED: sessionStorage is cleared too (the session lives there), so a test's sign-in never reaches a guest test.
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    wishlist = TestBed.inject(WishlistService);
    toast = TestBed.inject(ToastService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    toast.dismiss();
    http.verify();
    localStorage.clear();
    sessionStorage.clear();
    document.cookie = 'milex_resume=; Path=/; Max-Age=0';
  });

  // CHANGED: a guest's heart saves on this device (it opened Login instead).
  describe('a guest (the device wishlist)', () => {
    const EAR_BUDS: Product = { ...TISSUE, id: '19', name: 'Ear Buds' };

    it('saves and removes the main product on this device, without Login or any request', () => {
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      wishlist.sync();

      wishlist.toggleProduct(TISSUE);
      expect(wishlist.has(TISSUE)).toBe(true);
      expect(wishlist.hasOnDevice('18')).toBe(true);
      expect(stored()).toEqual(['18']);
      expect(toast.current()).toEqual({ type: 'success', message: 'tissuee was added to your wishlist.' });

      wishlist.toggleProduct(TISSUE);
      expect(wishlist.has(TISSUE)).toBe(false);
      expect(stored()).toBeNull();
      expect(toast.current()).toEqual({ type: 'success', message: 'tissuee was removed from your wishlist.' });

      expect(navigate).not.toHaveBeenCalled();
      http.expectNone(() => true);
    });

    it('saves the variant selected on the Product View as an item apart from the main product', () => {
      wishlist.toggleProduct(TISSUE, '28');
      expect(wishlist.has(TISSUE, '28')).toBe(true);
      expect(wishlist.has(TISSUE)).toBe(false);
      expect(wishlist.has(TISSUE, '29')).toBe(false);

      wishlist.toggleProduct(TISSUE);
      wishlist.toggleProduct(EAR_BUDS, 31);
      expect(stored()).toEqual(['18:28', '18', '19:31']);

      // Removing the main product leaves its saved variant.
      wishlist.toggleProduct(TISSUE, null);
      expect(stored()).toEqual(['18:28', '19:31']);
      expect(wishlist.has(TISSUE, 28)).toBe(true);
      expect(wishlist.hasOnDevice('18')).toBe(false);
      http.expectNone(() => true);
    });

    it('says why an invalid variant ID cannot be saved, saving nothing', () => {
      wishlist.toggleProduct(TISSUE, 'abc');

      expect(stored()).toBeNull();
      expect(toast.current()).toEqual({
        type: 'error', message: 'tissuee cannot be saved to your wishlist right now. Variant details are missing.',
      });
    });

    it('reads the items saved before (product IDs) and follows another tab\'s changes', () => {
      localStorage.setItem(STORAGE_KEYS.wishlist, JSON.stringify(['18', 'abc', '18', '19:31', '19:x', 7]));
      window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEYS.wishlist }));

      expect(wishlist.has(TISSUE)).toBe(true);
      expect(wishlist.has(EAR_BUDS, 31)).toBe(true);
      expect(wishlist.has({ id: '7' })).toBe(true);

      // One entry per item; anything else is dropped at the next change.
      wishlist.toggleProduct(TISSUE);
      expect(stored()).toEqual(['19:31', '7']);

      // Another tab cleared it.
      localStorage.removeItem(STORAGE_KEYS.wishlist);
      window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEYS.wishlist }));
      expect(wishlist.has(EAR_BUDS, 31)).toBe(false);
    });

    it('lists each saved item with its catalog product, in the order saved', () => {
      wishlist.toggleProduct(EAR_BUDS, 31);
      wishlist.toggleProduct(TISSUE);
      wishlist.toggleProduct({ ...TISSUE, id: '99', name: 'Not listed' });
      expect(wishlist.deviceItems()).toEqual([]);

      TestBed.inject(ProductCatalogService).load();
      http.expectOne('/api/products/get?STATUS=ACTIVE').flush({
        status: 'SUCCESS',
        data: [
          { PRODUCT_ID: 18, PRODUCT_NAME: 'tissuee', SELLING_PRICE: '70.00', STOCK_QUANTITY: 5, IS_ACTIVE: 'ACTIVE' },
          { PRODUCT_ID: 19, PRODUCT_NAME: 'Ear Buds', SELLING_PRICE: '3000.00', STOCK_QUANTITY: 5, IS_ACTIVE: 'ACTIVE' },
        ],
      });

      // Product 99 is not in the catalog: not listed (it stays saved).
      expect(wishlist.deviceItems().map(({ productId, variantId, product }) => [productId, variantId, product.name]))
        .toEqual([[19, 31, 'Ear Buds'], [18, null, 'tissuee']]);
      expect(wishlist.hasDeviceItems()).toBe(true);

      wishlist.removeFromDevice(19, 31);
      expect(wishlist.deviceItems().map((item) => item.productId)).toEqual([18]);
      expect(stored()).toEqual(['18', '99']);
    });
  });

  // CHANGED (new): what a guest saved goes into the customer's wishlist after sign-in.
  describe('moving the device wishlist into the customer\'s wishlist', () => {
    const EAR_BUDS: Product = { ...TISSUE, id: '19', name: 'Ear Buds' };
    const MUG: Product = { ...TISSUE, id: '20', name: 'Mug' };
    const LOGIN = { success: true, USER_ID, USER_NAME: 'pooja123', USER_TYPE: 'CUSTOMER', USER_TYPE_ID: 2, CUSTOMER_ID };

    function logIn(body: Record<string, unknown> = { ...LOGIN, ACCESSTOKEN: tokenWithClaims({ USER_ID, CUSTOMER_ID }) }): void {
      TestBed.inject(AuthService).login('pooja123', 'secret').subscribe();
      http.expectOne((request) => request.url.endsWith('/user/login')).flush(body);
    }

    function saveAsGuest(): void {
      wishlist.toggleProduct(TISSUE);
      wishlist.toggleProduct(EAR_BUDS, 31);
      wishlist.toggleProduct(MUG);
      expect(stored()).toEqual(['18', '19:31', '20']);
    }

    it('adds each item after login, skipping those already saved, and clears only the ones that were added', () => {
      saveAsGuest();
      logIn();

      // The whole wishlist is read first: Ear Buds variant 31 is in it already.
      http.expectOne(syncUrl()).flush(wishlistResponse([wishlistRow({ PRODUCT_ID: 19, PRODUCT_VARIANT_ID: 31 })]));
      const tissue = http.expectOne(MANAGE_URL);
      expect(tissue.request.body).toEqual({ PRODUCT_ID: 18, PRODUCT_VARIANT_ID: null, ACTION: 'ADD' });
      // One at a time.
      http.expectNone(MANAGE_URL);
      tissue.flush(managed(18, null, 'ADD'));
      const mug = http.expectOne(MANAGE_URL);
      expect(mug.request.body).toEqual({ PRODUCT_ID: 20, PRODUCT_VARIANT_ID: null, ACTION: 'ADD' });
      mug.flush({ message: 'Server error' }, { status: 500, statusText: 'Server Error' });

      // The failed one stays on this device; the hearts show the account's wishlist.
      expect(stored()).toEqual(['20']);
      expect(wishlist.has(TISSUE)).toBe(true);
      expect(wishlist.has(EAR_BUDS, 31)).toBe(true);
      expect(wishlist.has(MUG)).toBe(false);

      // The hearts do not try again in this session (nor read the wishlist again)…
      wishlist.sync();
      http.expectNone(() => true);

      // …the Wishlist screen does.
      let result: WishlistMergeResult | undefined;
      wishlist.mergeDeviceItems().subscribe((value) => (result = value));
      http.expectOne(syncUrl()).flush(wishlistResponse([
        wishlistRow({ PRODUCT_ID: 19, PRODUCT_VARIANT_ID: 31 }), wishlistRow({ PRODUCT_ID: 18, PRODUCT_VARIANT_ID: null }),
      ]));
      http.expectOne(MANAGE_URL).flush(managed(20, null, 'ADD'));
      expect(result).toEqual({ added: [{ productId: 20, variantId: null }], alreadySaved: [], failed: [] });
      expect(stored()).toBeNull();
      expect(wishlist.has(MUG)).toBe(true);
    });

    it('adds a saved variant with its PRODUCT_VARIANT_ID, and reports what it did', () => {
      wishlist.toggleProduct(TISSUE, 28);
      wishlist.toggleProduct(EAR_BUDS);
      TestBed.inject(AuthService).setSession(
        { id: String(USER_ID), email: '', firstName: 'pooja123', lastName: '', userType: 'CUSTOMER' },
        tokenWithClaims({ USER_ID, CUSTOMER_ID }),
      );

      let result: WishlistMergeResult | undefined;
      wishlist.mergeDeviceItems().subscribe((value) => (result = value));
      // A second call (another screen) shares the running move.
      wishlist.mergeDeviceItems().subscribe();
      http.expectOne(syncUrl()).flush(wishlistResponse([wishlistRow({ PRODUCT_ID: 19, PRODUCT_VARIANT_ID: null })]));
      const variant = http.expectOne(MANAGE_URL);
      expect(variant.request.body).toEqual({ PRODUCT_ID: 18, PRODUCT_VARIANT_ID: 28, ACTION: 'ADD' });
      variant.flush(managed(18, 28, 'ADD'));

      expect(result).toEqual({
        added: [{ productId: 18, variantId: 28 }],
        alreadySaved: [{ productId: 19, variantId: null }],
        failed: [],
      });
      expect(stored()).toBeNull();
      expect(wishlist.has(TISSUE, 28)).toBe(true);
      expect(wishlist.has(TISSUE)).toBe(false);
    });

    it('moves the items when the hearts first read the wishlist of a session that did not log in here', () => {
      wishlist.toggleProduct(TISSUE);
      signInCustomer();

      wishlist.sync();
      http.expectOne(syncUrl()).flush(wishlistResponse([]));
      http.expectOne(MANAGE_URL).flush(managed(18, null, 'ADD'));
      expect(stored()).toBeNull();

      wishlist.sync();
      http.expectNone(() => true);
    });

    it('skips an item another tab moved or removed meanwhile', () => {
      saveAsGuest();
      logIn();
      http.expectOne(syncUrl()).flush(wishlistResponse([]));
      const tissue = http.expectOne(MANAGE_URL);
      // Another tab removed Ear Buds and Mug while the first ADD ran.
      localStorage.setItem(STORAGE_KEYS.wishlist, JSON.stringify(['18']));
      tissue.flush(managed(18, null, 'ADD'));

      http.expectNone(MANAGE_URL);
      expect(stored()).toBeNull();
    });

    it('keeps every item on this device when the wishlist cannot be read, and tries again on the next screen', () => {
      saveAsGuest();
      logIn();
      http.expectOne(syncUrl()).flush({ message: 'Server error' }, { status: 500, statusText: 'Server Error' });
      expect(stored()).toEqual(['18', '19:31', '20']);

      wishlist.sync();
      http.expectOne(syncUrl()).flush(wishlistResponse([]));
      for (const [productId, variantId] of [[18, null], [19, 31], [20, null]] as const) {
        const request = http.expectOne(MANAGE_URL);
        expect(request.request.body).toEqual({ PRODUCT_ID: productId, PRODUCT_VARIANT_ID: variantId, ACTION: 'ADD' });
        request.flush(managed(productId, variantId, 'ADD'));
      }
      expect(stored()).toBeNull();
    });

    it('moves nothing for a Seller login, and the sign-out after it clears the device wishlist', () => {
      saveAsGuest();
      logIn({
        success: true, USER_ID: 8, USER_NAME: 'seller', USER_TYPE: 'SELLER', USER_TYPE_ID: 3, SELLER_ID: 5,
        ACCESSTOKEN: tokenWithClaims({ USER_ID: 8, SELLER_ID: 5 }),
      });
      wishlist.sync();
      http.expectNone(() => true);

      TestBed.inject(AuthService).clearSession();
      TestBed.tick();
      expect(stored()).toBeNull();
      expect(wishlist.has(TISSUE)).toBe(false);
      expect(wishlist.hasDeviceItems()).toBe(false);
    });

    it('never gives one customer\'s unsent items to the next account', () => {
      wishlist.toggleProduct(TISSUE);
      signInCustomer();
      // Signed out before they were moved: they go with the session.
      TestBed.inject(AuthService).clearSession();
      TestBed.tick();
      expect(wishlist.has(TISSUE)).toBe(false);

      TestBed.inject(AuthService).setSession(
        { id: '9', email: '', firstName: 'asha', lastName: '', userType: 'CUSTOMER' },
        tokenWithClaims({ USER_ID: 9, CUSTOMER_ID: 2 }),
      );
      wishlist.sync();
      http.expectOne(syncUrl()).flush(wishlistResponse([]));
      http.expectNone(MANAGE_URL);
      let result: WishlistMergeResult | undefined;
      wishlist.mergeDeviceItems().subscribe((value) => (result = value));
      expect(result).toEqual({ added: [], alreadySaved: [], failed: [] });
      http.expectNone(() => true);
    });
  });

  it('tells a seller that only customers can save items, without any request', () => {
    TestBed.inject(AuthService).setSession(
      { id: '8', email: '', firstName: 'seller', lastName: '', userType: 'SELLER' },
      tokenWithClaims({ USER_ID: 8, SELLER_ID: 5 }),
    );
    wishlist.sync();
    wishlist.toggleProduct(TISSUE);

    expect(toast.current()).toEqual({ type: 'error', message: 'Only customer accounts can save items to the wishlist.' });
    http.expectNone(() => true);
  });

  // CHANGED: a card's heart (no variant) is the main product; it was the card's default variant.
  it('reads the wishlist once and fills the heart of each saved item only', () => {
    syncWishlist([
      wishlistRow({ PRODUCT_ID: 18, PRODUCT_VARIANT_ID: 28, PRODUCT_NAME: 'tissuee' }),
      wishlistRow({ PRODUCT_ID: 20, PRODUCT_VARIANT_ID: null, MATCHED_VARIANT_ID: 41 }),
    ]);
    wishlist.sync();
    http.expectNone((request) => request.url.endsWith('/wishlist/get'));

    // Variant 28 of tissuee is saved, not the main product: the card's heart stays empty although 28 is its first
    // variant in stock.
    expect(wishlist.has(TISSUE)).toBe(false);
    expect(wishlist.has(TISSUE, '28')).toBe(true);
    // Another variant of the same product is a different wishlist item.
    expect(wishlist.has(TISSUE, '29')).toBe(false);
    // Product 20 is saved as the main product: its card's heart is filled, its variant 41's is not.
    expect(wishlist.has({ ...TISSUE, id: '20' })).toBe(true);
    expect(wishlist.has({ ...TISSUE, id: '20' }, null)).toBe(true);
    expect(wishlist.has({ ...TISSUE, id: '20' }, 41)).toBe(false);
  });

  it('reads every page of a long wishlist (LIMIT 100 and OFFSET) for the hearts', () => {
    signInCustomer();
    wishlist.sync();
    const full = Array.from({ length: 100 }, (_, index) => wishlistRow({ PRODUCT_ID: 100 + index, PRODUCT_VARIANT_ID: 1 }));
    http.expectOne(syncUrl(0)).flush(wishlistResponse(full));
    http.expectOne(syncUrl(100)).flush(wishlistResponse([wishlistRow({ PRODUCT_ID: 18, PRODUCT_VARIANT_ID: 28 })]));

    expect(wishlist.has({ id: '100' }, 1)).toBe(true);
    expect(wishlist.has(TISSUE, 28)).toBe(true);
  });

  it('reads the wishlist again on the next screen when the first read failed', () => {
    signInCustomer();
    wishlist.sync();
    http.expectOne(syncUrl()).flush({ message: 'Server error' }, { status: 500, statusText: 'Server Error' });
    wishlist.sync();
    http.expectOne(syncUrl()).flush(wishlistResponse([]));
  });

  // CHANGED: a card's heart adds the main product, PRODUCT_VARIANT_ID null (it sent the first variant in stock, 28).
  it('adds the main product with POST { PRODUCT_ID, PRODUCT_VARIANT_ID: null, ACTION: "ADD" }, once however often it is tapped', () => {
    syncWishlist([]);

    const add = tap(TISSUE);
    expect(add.request.body).toEqual({ PRODUCT_ID: 18, PRODUCT_VARIANT_ID: null, ACTION: 'ADD' });
    expect(wishlist.isPending('18')).toBe(true);
    // A second tap while the request is in flight sends nothing.
    wishlist.toggleProduct(TISSUE);
    http.expectNone(MANAGE_URL);
    // The heart stays empty until the API succeeded.
    expect(wishlist.has(TISSUE)).toBe(false);
    add.flush(managed(18, null, 'ADD'));

    expect(wishlist.has(TISSUE)).toBe(true);
    // None of its variants is saved.
    expect(wishlist.has(TISSUE, '28')).toBe(false);
    expect(wishlist.isPending('18')).toBe(false);
    expect(toast.current()).toEqual({ type: 'success', message: 'tissuee was added to your wishlist.' });
  });

  // CHANGED: the saved main product (PRODUCT_VARIANT_ID null) is removed with null.
  it('removes with ACTION "REMOVE" when the filled heart is tapped', () => {
    syncWishlist([wishlistRow({ PRODUCT_ID: 18, PRODUCT_VARIANT_ID: null })]);

    const remove = tap(TISSUE);
    expect(remove.request.body).toEqual({ PRODUCT_ID: 18, PRODUCT_VARIANT_ID: null, ACTION: 'REMOVE' });
    remove.flush(managed(18, null, 'REMOVE'));

    expect(wishlist.has(TISSUE)).toBe(false);
    expect(toast.current()).toEqual({ type: 'success', message: 'tissuee was removed from your wishlist.' });
  });

  it('adds the variant selected on the Product View, independently of the product\'s other variants', () => {
    syncWishlist([wishlistRow({ PRODUCT_ID: 18, PRODUCT_VARIANT_ID: 28 })]);

    // Variant 29 is not saved (28 is): ADD for 29.
    const add = tap(TISSUE, '29');
    expect(add.request.body).toEqual({ PRODUCT_ID: 18, PRODUCT_VARIANT_ID: 29, ACTION: 'ADD' });
    add.flush(managed(18, 29, 'ADD'));
    expect(wishlist.has(TISSUE, '29')).toBe(true);
    expect(wishlist.has(TISSUE, '28')).toBe(true);

    // Removing 29 leaves 28 saved (and the main product, never saved, stays unsaved).
    tap(TISSUE, '29').flush(managed(18, 29, 'REMOVE'));
    expect(wishlist.has(TISSUE, '29')).toBe(false);
    expect(wishlist.has(TISSUE, '28')).toBe(true);
    expect(wishlist.has(TISSUE)).toBe(false);
  });

  // CHANGED: it sent the VARIANT_ID of the product's own row.
  it('sends PRODUCT_VARIANT_ID null for a card whatever variant fields its product has', () => {
    syncWishlist([]);
    const mouse: Product = { ...TISSUE, id: '5', name: 'Wireless Mouse', variantOptions: undefined, variantId: 16 };
    const plain: Product = { ...TISSUE, id: '7', name: 'Plain Mug', variantOptions: [], variantId: undefined };

    const addMouse = tap(mouse);
    expect(addMouse.request.body).toEqual({ PRODUCT_ID: 5, PRODUCT_VARIANT_ID: null, ACTION: 'ADD' });
    addMouse.flush(managed(5, null, 'ADD'));
    expect(wishlist.has(mouse)).toBe(true);
    expect(wishlist.has(mouse, 16)).toBe(false);

    // A product without any variant is saved too (it said "Variant details are missing").
    const addMug = tap(plain);
    expect(addMug.request.body).toEqual({ PRODUCT_ID: 7, PRODUCT_VARIANT_ID: null, ACTION: 'ADD' });
    addMug.flush(managed(7, null, 'ADD'));
    expect(wishlist.has(plain)).toBe(true);
  });

  // CHANGED (new)
  it('says why an invalid variant ID cannot be saved, without a request', () => {
    syncWishlist([]);

    wishlist.toggleProduct(TISSUE, 'abc');
    http.expectNone(MANAGE_URL);
    expect(toast.current()).toEqual({
      type: 'error', message: 'tissuee cannot be saved to your wishlist right now. Variant details are missing.',
    });
  });

  // CHANGED: a card's heart no longer stands for a saved variant (it filled for, and removed, variant 40).
  it('keeps the main product apart from its saved variants: a card\'s heart neither fills for nor removes one', () => {
    syncWishlist([wishlistRow({ PRODUCT_ID: 7, PRODUCT_VARIANT_ID: 40 })]);
    const plain: Product = { ...TISSUE, id: '7', name: 'Plain Mug', variantOptions: [], variantId: undefined };

    expect(wishlist.has(plain)).toBe(false);
    const add = tap(plain);
    expect(add.request.body).toEqual({ PRODUCT_ID: 7, PRODUCT_VARIANT_ID: null, ACTION: 'ADD' });
    add.flush(managed(7, null, 'ADD'));
    expect(wishlist.has(plain)).toBe(true);
    expect(wishlist.has(plain, 40)).toBe(true);
  });

  it('keeps the heart as it was and shows the API error when the request fails', () => {
    syncWishlist([]);

    tap(TISSUE).flush({ message: 'Could not add the item' }, { status: 500, statusText: 'Server Error' });
    expect(wishlist.has(TISSUE)).toBe(false);
    expect(wishlist.isPending('18')).toBe(false);
    expect(toast.current()).toEqual({ type: 'error', message: 'Could not add the item' });

    // A 2xx response that reports failure is an error too.
    tap(TISSUE).flush({ status: false, message: 'PRODUCT VARIANT NOT FOUND' });
    expect(wishlist.has(TISSUE)).toBe(false);
    expect(toast.current()).toEqual({ type: 'error', message: 'PRODUCT VARIANT NOT FOUND' });

    // A success for another product or variant does not fill this heart: here the API reports variant 29 saved for
    // the main product (null sent).
    tap(TISSUE).flush(managed(18, 29, 'ADD'));
    expect(wishlist.has(TISSUE)).toBe(false);
    expect(toast.current()).toEqual({ type: 'error', message: 'The wishlist API returned a different product.' });
  });

  // CHANGED (new): the backend's auth text ("Access token is required") is never shown.
  // CHANGED: a session that ended saves the ADD on this device, as a guest's heart (it opened Login).
  it('saves on this device when the session ended during an ADD, and otherwise shows a plain message, on a 401', () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const unauthorized = { status: 401, statusText: 'Unauthorized' };
    syncWishlist([]);

    // Still signed in (the token could not be renewed for now): a plain message.
    tap(TISSUE).flush({ status: 'FAILED', message: 'Access token is required' }, unauthorized);
    expect(toast.current()).toEqual({
      type: 'error',
      message: `${TISSUE.name} could not be saved to your wishlist. Please try again.`,
    });

    // The error interceptor ended the session: saved on this device, for the next sign-in.
    toast.dismiss();
    wishlist.toggleProduct(TISSUE, 28);
    const request = http.expectOne(MANAGE_URL);
    TestBed.inject(AuthService).clearSession();
    request.flush({ status: 'FAILED', message: 'Access token is required' }, unauthorized);
    expect(toast.current()).toEqual({ type: 'success', message: 'tissuee was added to your wishlist.' });
    expect(stored()).toEqual(['18:28']);
    expect(wishlist.has(TISSUE, 28)).toBe(true);
    expect(navigate).not.toHaveBeenCalled();
  });

  // CHANGED (new)
  it('says a REMOVE needs the account when the session ended during it, changing nothing on this device', () => {
    syncWishlist([wishlistRow({ PRODUCT_ID: 18, PRODUCT_VARIANT_ID: null })]);

    const request = tap(TISSUE);
    expect(request.request.body).toEqual({ PRODUCT_ID: 18, PRODUCT_VARIANT_ID: null, ACTION: 'REMOVE' });
    TestBed.inject(AuthService).clearSession();
    request.flush({ status: 'FAILED', message: 'Access token is required' }, { status: 401, statusText: 'Unauthorized' });

    expect(toast.current()).toEqual({
      type: 'error', message: 'Your session has ended. Sign in to remove tissuee from your wishlist.',
    });
    expect(stored()).toBeNull();
  });

  it('never shows another customer\'s saved items', () => {
    syncWishlist([wishlistRow({ PRODUCT_ID: 18, PRODUCT_VARIANT_ID: null })]);
    expect(wishlist.has(TISSUE)).toBe(true);

    TestBed.inject(AuthService).setSession(
      { id: '9', email: '', firstName: 'asha', lastName: '', userType: 'CUSTOMER' },
      tokenWithClaims({ USER_ID: 9, CUSTOMER_ID: 2 }),
    );
    expect(wishlist.has(TISSUE)).toBe(false);
    wishlist.sync();
    http.expectOne(syncUrl()).flush(wishlistResponse([]));
    expect(wishlist.has(TISSUE)).toBe(false);
  });

  describe('loadPage (GET wishlist/get)', () => {
    beforeEach(() => signInCustomer());

    it('requests one page with LIMIT and OFFSET only, and maps the sample row', () => {
      let page: WishlistPage | undefined;
      wishlist.loadPage(10, 0).subscribe((result) => (page = result));

      const request = http.expectOne('/api/wishlist/get?LIMIT=10&OFFSET=0');
      expect(request.request.method).toBe('GET');
      request.flush(wishlistResponse([wishlistRow()]));

      expect(page?.hasNext).toBe(false);
      expect(page?.total).toBe(1);
      expect(page?.items).toHaveLength(1);
      expect(page?.items[0]).toMatchObject({ wishlistId: '3', productId: 19, variantId: 31 });
      // The product, mapped like a products/get row: SELLING_PRICE, struck PRICE with its "% OFF", SKU, image path.
      expect(page?.items[0].product).toMatchObject({
        id: '19', name: 'Ear Buds', sku: 'SKU0019', price: 3000, originalPrice: 4000, discountLabel: '25% OFF',
        inStock: true, stockLeft: 67, maxOrderQuantity: 4, sellerId: 55, variantId: 31, brand: 'brand-4',
        imagePath: 'uploads/products/Screenshot 2026-10-21 154159.png',
      });
      // Its items fill their hearts.
      expect(wishlist.has({ id: '19' }, 31)).toBe(true);
    });

    it('reports a next page when a page is full, and uses total_records when the API sends it', () => {
      const full = [wishlistRow(), wishlistRow({ PRODUCT_VARIANT_ID: 32 })];
      let page: WishlistPage | undefined;
      wishlist.loadPage(2, 2).subscribe((result) => (page = result));
      http.expectOne('/api/wishlist/get?LIMIT=2&OFFSET=2').flush(wishlistResponse(full));
      expect(page).toMatchObject({ hasNext: true });
      expect(page?.total).toBeUndefined();

      wishlist.loadPage(2, 2).subscribe((result) => (page = result));
      http.expectOne('/api/wishlist/get?LIMIT=2&OFFSET=2').flush({ ...wishlistResponse(full), total_records: 4 });
      expect(page).toMatchObject({ hasNext: false, total: 4 });
    });

    it('returns no items for an empty wishlist (data [] or null)', () => {
      const pages: WishlistPage[] = [];
      for (const data of [[], null]) {
        wishlist.loadPage(10, 0).subscribe((result) => pages.push(result));
        http.expectOne('/api/wishlist/get?LIMIT=10&OFFSET=0').flush({ status: true, message: 'NO DATA', data });
      }
      expect(pages.map((page) => page.items)).toEqual([[], []]);
    });

    // CHANGED: MATCHED_VARIANT_ID no longer stands in for an empty PRODUCT_VARIANT_ID: that is the main product.
    // CHANGED: so are 0, "0" and "null" (a row of a product without variants broke the whole page).
    it('maps a PRODUCT_VARIANT_ID that names no variant as the main product, even when MATCHED_VARIANT_ID names one', () => {
      let page: WishlistPage | undefined;
      wishlist.loadPage(10, 0).subscribe((result) => (page = result));
      http.expectOne('/api/wishlist/get?LIMIT=10&OFFSET=0').flush(wishlistResponse([
        wishlistRow({ PRODUCT_VARIANT_ID: null, MATCHED_VARIANT_ID: 33 }),
        wishlistRow({ WISHLIST_ID: 4, PRODUCT_ID: 20, PRODUCT_VARIANT_ID: '', MATCHED_VARIANT_ID: null }),
        wishlistRow({ WISHLIST_ID: 5, PRODUCT_ID: 21, PRODUCT_VARIANT_ID: 0, MATCHED_VARIANT_ID: null }),
        wishlistRow({ WISHLIST_ID: 6, PRODUCT_ID: 22, PRODUCT_VARIANT_ID: '0', MATCHED_VARIANT_ID: null }),
        wishlistRow({ WISHLIST_ID: 7, PRODUCT_ID: 23, PRODUCT_VARIANT_ID: 'null', MATCHED_VARIANT_ID: 'null' }),
      ]));

      expect(page?.items.map((item) => [item.productId, item.variantId])).toEqual([
        [19, null], [20, null], [21, null], [22, null], [23, null],
      ]);
      // The card names no variant: the row's own product, image and prices.
      expect(page?.items[0].product.variantId).toBeUndefined();
      expect(page?.items[0].product).toMatchObject({ id: '19', price: 3000, originalPrice: 4000 });
      expect(wishlist.has({ id: '19' })).toBe(true);
      expect(wishlist.has({ id: '19' }, 33)).toBe(false);
      expect(['20', '21', '22', '23'].every((id) => wishlist.has({ id }))).toBe(true);
    });

    // CHANGED (new)
    it('uses MATCHED_VARIANT_ID only when the row has no PRODUCT_VARIANT_ID field', () => {
      const withMatch = wishlistRow({ MATCHED_VARIANT_ID: 33 });
      const withoutMatch = wishlistRow({ PRODUCT_ID: 20, MATCHED_VARIANT_ID: null });
      delete withMatch['PRODUCT_VARIANT_ID'];
      delete withoutMatch['PRODUCT_VARIANT_ID'];
      let page: WishlistPage | undefined;
      wishlist.loadPage(10, 0).subscribe((result) => (page = result));
      http.expectOne('/api/wishlist/get?LIMIT=10&OFFSET=0').flush(wishlistResponse([withMatch, withoutMatch]));

      expect(page?.items.map((item) => item.variantId)).toEqual([33, null]);
    });

    // CHANGED (new)
    it('shows an item the API lists twice once, keeping the page\'s paging', () => {
      let page: WishlistPage | undefined;
      wishlist.loadPage(3, 0).subscribe((result) => (page = result));
      http.expectOne('/api/wishlist/get?LIMIT=3&OFFSET=0').flush(wishlistResponse([
        wishlistRow({ PRODUCT_VARIANT_ID: null, MATCHED_VARIANT_ID: 31 }),
        wishlistRow({ PRODUCT_VARIANT_ID: null, MATCHED_VARIANT_ID: 32 }),
        wishlistRow({ PRODUCT_VARIANT_ID: 31 }),
      ]));

      expect(page?.items.map((item) => item.variantId)).toEqual([null, 31]);
      // A full page (3 rows for LIMIT 3): there may be more.
      expect(page?.hasNext).toBe(true);
    });

    // CHANGED: only the product ID makes a row invalid (any variant value is shown, as the main product when it names
    // no variant).
    it('rejects rows for another customer, rows without a valid product ID, and a failed response', () => {
      const errors: unknown[] = [];
      for (const data of [
        [wishlistRow({ CUSTOMER_ID: 3 })],
        [wishlistRow({ PRODUCT_ID: null, PRODUCT_VARIANT_ID: null })],
        [wishlistRow({ PRODUCT_NAME: '' })],
      ]) {
        wishlist.loadPage(10, 0).subscribe({ error: (caught: unknown) => errors.push(caught) });
        http.expectOne('/api/wishlist/get?LIMIT=10&OFFSET=0').flush(wishlistResponse(data));
      }
      wishlist.loadPage(10, 0).subscribe({ error: (caught: unknown) => errors.push(caught) });
      http.expectOne('/api/wishlist/get?LIMIT=10&OFFSET=0').flush({ status: false, message: 'Token expired' });

      expect(errors).toEqual([
        new Error('The wishlist API returned an item for a different customer.'),
        new Error('The wishlist API returned an item without a valid product ID.'),
        new Error('The wishlist API returned an item without a product name or price.'),
        new Error('Token expired'),
      ]);
    });

    it('sends nothing without a customer session or with invalid paging', () => {
      let error: unknown;
      wishlist.loadPage(0, 0).subscribe({ error: (caught: unknown) => (error = caught) });
      expect(error).toBeInstanceOf(RangeError);

      TestBed.inject(AuthService).clearSession();
      wishlist.loadPage(10, 0).subscribe({ error: (caught: unknown) => (error = caught) });
      expect(error).toEqual(new Error('Sign in as a customer to see your wishlist.'));
      http.expectNone((request) => request.url.endsWith('/wishlist/get'));
    });
  });

  describe('manage (POST wishlist/manage)', () => {
    beforeEach(() => signInCustomer());

    it('sends the documented body for ADD and REMOVE', () => {
      wishlist.manage(19, '31', 'ADD').subscribe();
      const add = http.expectOne(MANAGE_URL);
      expect(add.request.body).toEqual({ PRODUCT_ID: 19, PRODUCT_VARIANT_ID: 31, ACTION: 'ADD' });
      add.flush(managed(19, 31, 'ADD'));
      expect(wishlist.has({ id: '19' }, 31)).toBe(true);

      wishlist.manage('19', 31, 'REMOVE').subscribe();
      const remove = http.expectOne(MANAGE_URL);
      expect(remove.request.body).toEqual({ PRODUCT_ID: 19, PRODUCT_VARIANT_ID: 31, ACTION: 'REMOVE' });
      remove.flush(managed(19, 31, 'REMOVE'));
      expect(wishlist.has({ id: '19' }, 31)).toBe(false);
    });

    // CHANGED (new)
    it('sends PRODUCT_VARIANT_ID null for the main product, as an item apart from its variants', () => {
      wishlist.manage(19, 31, 'ADD').subscribe();
      http.expectOne(MANAGE_URL).flush(managed(19, 31, 'ADD'));

      wishlist.manage(19, null, 'ADD').subscribe();
      const add = http.expectOne(MANAGE_URL);
      expect(add.request.body).toEqual({ PRODUCT_ID: 19, PRODUCT_VARIANT_ID: null, ACTION: 'ADD' });
      add.flush(managed(19, null, 'ADD'));
      expect(wishlist.has({ id: '19' })).toBe(true);

      wishlist.manage(19, null, 'REMOVE').subscribe();
      const remove = http.expectOne(MANAGE_URL);
      expect(remove.request.body).toEqual({ PRODUCT_ID: 19, PRODUCT_VARIANT_ID: null, ACTION: 'REMOVE' });
      remove.flush(managed(19, null, 'REMOVE'));
      expect(wishlist.has({ id: '19' })).toBe(false);
      // Variant 31 is still saved.
      expect(wishlist.has({ id: '19' }, 31)).toBe(true);
    });

    it('rejects invalid IDs without a request', () => {
      const errors: unknown[] = [];
      wishlist.manage(0, 31, 'ADD').subscribe({ error: (caught: unknown) => errors.push(caught) });
      wishlist.manage(19, 'abc', 'ADD').subscribe({ error: (caught: unknown) => errors.push(caught) });
      expect(errors.every((error) => error instanceof RangeError)).toBe(true);
      expect(errors).toHaveLength(2);
      http.expectNone(MANAGE_URL);
    });
  });
});
