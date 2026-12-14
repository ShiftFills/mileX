import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API_BASE_URL } from '@core/config/api.config';
import { STORAGE_KEYS } from '@core/constants/storage-keys';
import { AuthService } from '@core/services/auth.service';
import { CartService } from '@core/services/cart.service';
import { CartItem, CartVariantDetails } from '@shared/models';
import { GuestCartMergeResult, GuestCartMergeService, sameCartLine } from './guest-cart-merge.service';

// CHANGED (new): a guest's cart rows are moved into their own cart once they sign in.

const CART_URL = '/api/shopping_cart/get?CUSTOMER_ID=4';
const INSERT_URL = '/api/shopping_cart/insert';

function tokenWithClaims(claims: Record<string, number>): string {
  return `header.${btoa(JSON.stringify(claims)).replace(/=/g, '')}.signature`;
}

/** A guest's row: product `productId`, variant `variantId`, size `sizeId` (null: none), ₹500 each. */
function guestRow(productId: number, variantId: number, sizeId: number | null, quantity = 1): CartItem {
  return {
    product: {
      id: String(productId), name: `Product ${productId}`, description: '', price: 500, currency: 'INR',
      imageUrl: '', category: '', inStock: true, stockLeft: 9,
    },
    quantity,
    guest: {
      variantId, sellerId: 44, sizeId, unitPrice: 500,
      variant: { id: String(variantId), ...(sizeId !== null ? { size: `Size ${sizeId}`, sizeId } : {}) },
      addedAt: 1,
    },
  };
}

/** A shopping_cart/get row of customer 4. */
function cartRow(cartId: number, productId: number, variantId: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    CART_ID: cartId, PRODUCT_ID: productId, SELLER_ID: 44, CUSTOMER_ID: 4, PRODUCT_VARIANT_ID: variantId,
    CART_QUANTITY: 1, PRODUCT_NAME: `Product ${productId}`, UNIT_PRICE: '500.00', SAVE_FOR_LATER: 0, ...extra,
  };
}

describe('GuestCartMergeService', () => {
  let http: HttpTestingController;
  let cart: CartService;
  let merge: GuestCartMergeService;

  function signIn(): void {
    TestBed.inject(AuthService).setSession(
      { id: '3', email: '', firstName: 'customer', lastName: '', userType: 'CUSTOMER' },
      tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 4 }),
    );
  }

  /** Answers the product-status lookups CartService sends for API rows (not what these tests are about). */
  function answerStatusLookups(): void {
    http.match((request) => request.url === '/api/products/get' || request.url.startsWith('/api/products/get?'))
      .forEach((request) => request.flush({ status: true, data: [] }));
  }

  function run(): { result?: GuestCartMergeResult; error?: unknown } {
    const outcome: { result?: GuestCartMergeResult; error?: unknown } = {};
    merge.merge().subscribe({ next: (result) => (outcome.result = result), error: (error: unknown) => (outcome.error = error) });
    return outcome;
  }

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: API_BASE_URL, useValue: '/api' }],
    });
    http = TestBed.inject(HttpTestingController);
    cart = TestBed.inject(CartService);
    merge = TestBed.inject(GuestCartMergeService);
  });

  afterEach(() => {
    answerStatusLookups();
    http.verify();
    localStorage.clear();
  });

  it('inserts each guest row with the customer\'s own IDs, then reads the cart again', () => {
    cart.addGuestItem(guestRow(5, 6, 2, 2));
    cart.addGuestItem(guestRow(4, 15, null));
    signIn();
    expect(merge.hasRowsToMove()).toBe(true);

    const outcome = run();
    http.expectOne(CART_URL).flush({ success: true, data: [] });
    const first = http.expectOne(INSERT_URL);
    expect(first.request.body).toEqual({
      PRODUCT_ID: 5, SELLER_ID: 44, PRODUCT_VARIANT_ID: 6, SIZE: 2, QUANTITY: 2, UNIT_PRICE: 500,
      DISCOUNT: 0, TAX: 0, TOTAL_AMOUNT: 1000, CUSTOMER_ID: 4, CREATED_BY: 3,
    });
    first.flush('Shopping cart item added successfully');
    // One at a time: the second insert is sent after the first answered.
    const second = http.expectOne(INSERT_URL);
    expect(second.request.body).toMatchObject({ PRODUCT_ID: 4, PRODUCT_VARIANT_ID: 15, SIZE: null, QUANTITY: 1, TOTAL_AMOUNT: 500 });
    second.flush('Shopping cart item added successfully');
    http.expectOne(CART_URL).flush({
      success: true,
      data: [cartRow(90, 5, 6, { CART_QUANTITY: 2, SIZE_ID: 2, SIZE_NAME: 'M' }), cartRow(91, 4, 15)],
    });

    expect(outcome.result).toEqual({ moved: 2, alreadyInCart: [], failed: [] });
    expect(cart.guestItems()).toEqual([]);
    expect(cart.items().map((row) => row.apiDetails?.cartId)).toEqual(['90', '91']);
    expect(localStorage.getItem(STORAGE_KEYS.guestCart)).toBeNull();
    expect(merge.hasRowsToMove()).toBe(false);
  });

  // CHANGED (new): the image a guest's row was added with (the Product View's big image).
  it('keeps showing the image each guest row was added with once it is in the customer\'s cart', () => {
    cart.addGuestItem({ ...guestRow(5, 6, 2), product: { ...guestRow(5, 6, 2).product, imageKey: 'products/main.png' } });
    cart.addGuestItem({ ...guestRow(4, 15, null), product: { ...guestRow(4, 15, null).product, imageUrl: '/uploads/white.png' } });
    signIn();

    run();
    http.expectOne(CART_URL).flush({ success: true, data: [] });
    http.expectOne(INSERT_URL).flush('Shopping cart item added successfully');
    http.expectOne(INSERT_URL).flush('Shopping cart item added successfully');
    http.expectOne(CART_URL).flush({
      success: true,
      data: [
        cartRow(90, 5, 6, { SIZE_ID: 2, PRODUCT_IMAGE: 'products/main.png', VARIANT_IMAGE: 'variants/blue.png' }),
        cartRow(91, 4, 15, { PRODUCT_IMAGE: 'products/mug.png', VARIANT_IMAGE: 'variants/steel.png' }),
      ],
    });

    expect(cart.items().map(({ product }) => product.imageKey ?? product.imageUrl)).toEqual(['products/main.png', '/uploads/white.png']);
  });

  // CHANGED (new): rows kept from a customer's cart at sign-out (guest.fromCustomerId).
  describe('rows kept at sign-out', () => {
    const keptFrom = (row: CartItem, customerId: number): CartItem => ({ ...row, guest: { ...row.guest!, fromCustomerId: customerId } });

    it('gives the same customer back only what the cart lacks, without reporting their own rows as already there', () => {
      cart.addGuestItem(keptFrom(guestRow(5, 6, 2), 4));
      cart.addGuestItem(keptFrom(guestRow(4, 15, null, 2), 4));
      cart.addGuestItem(guestRow(7, 70, null));
      signIn();

      const outcome = run();
      http.expectOne(CART_URL).flush({
        success: true,
        data: [cartRow(90, 5, 6, { SIZE_ID: 2, SIZE_NAME: 'M' }), cartRow(92, 7, 70)],
      });
      // Row 5 is in the cart (not added twice); row 4 was removed from it elsewhere, so it goes back in.
      const insert = http.expectOne(INSERT_URL);
      expect(insert.request.body).toEqual({
        PRODUCT_ID: 4, SELLER_ID: 44, PRODUCT_VARIANT_ID: 15, SIZE: null, QUANTITY: 2, UNIT_PRICE: 500,
        DISCOUNT: 0, TAX: 0, TOTAL_AMOUNT: 1000, CUSTOMER_ID: 4, CREATED_BY: 3,
      });
      insert.flush('Shopping cart item added successfully');
      http.expectOne(CART_URL).flush({
        success: true,
        data: [cartRow(90, 5, 6, { SIZE_ID: 2, SIZE_NAME: 'M' }), cartRow(92, 7, 70), cartRow(93, 4, 15, { CART_QUANTITY: 2 })],
      });

      // Only the guest's own row 7 is reported as already in the cart.
      expect(outcome.result).toEqual({ moved: 1, alreadyInCart: ['Product 7'], failed: [] });
      expect(cart.guestItems()).toEqual([]);
      expect(cart.items().map((row) => row.apiDetails?.cartId)).toEqual(['90', '92', '93']);
    });

    it('never inserts another customer\'s kept rows into this account', () => {
      cart.addGuestItem(keptFrom(guestRow(5, 6, 2), 9));
      cart.addGuestItem(guestRow(4, 15, null));
      signIn();

      const outcome = run();
      http.expectOne(CART_URL).flush({ success: true, data: [] });
      // Only the guest's own row is sent.
      const insert = http.expectOne(INSERT_URL);
      expect(insert.request.body).toMatchObject({ PRODUCT_ID: 4, PRODUCT_VARIANT_ID: 15, CUSTOMER_ID: 4 });
      insert.flush('Shopping cart item added successfully');
      http.expectNone(INSERT_URL);
      http.expectOne(CART_URL).flush({ success: true, data: [cartRow(91, 4, 15)] });

      expect(outcome.result).toEqual({ moved: 1, alreadyInCart: [], failed: [] });
      expect(cart.guestItems()).toEqual([]);
      expect(localStorage.getItem(STORAGE_KEYS.guestCart)).toBeNull();
    });
  });

  // CHANGED (new): a guest's main product row (no variant), of a product without a seller.
  // CHANGED: PRODUCT_VARIANT_ID null (it was left out).
  it('inserts a guest\'s main product row with PRODUCT_VARIANT_ID null, and without SELLER_ID when it has none', () => {
    const main = guestRow(5, 6, 2);
    cart.addGuestItem({ ...main, guest: { ...main.guest!, variantId: null, sellerId: null, variant: { size: 'Size 2', sizeId: 2 } } });
    signIn();

    run();
    http.expectOne(CART_URL).flush({ success: true, data: [] });
    const insert = http.expectOne(INSERT_URL);
    expect(insert.request.body).toEqual({
      PRODUCT_ID: 5, PRODUCT_VARIANT_ID: null, SIZE: 2, QUANTITY: 1, UNIT_PRICE: 500, DISCOUNT: 0, TAX: 0, TOTAL_AMOUNT: 500, CUSTOMER_ID: 4, CREATED_BY: 3,
    });
    insert.flush('Shopping cart item added successfully');
    http.expectOne(CART_URL).flush({ success: true, data: [cartRow(90, 5, 6, { PRODUCT_VARIANT_ID: null, SELLER_ID: null, SIZE_ID: 2 })] });
    expect(cart.guestItems()).toEqual([]);
  });

  it('does not insert a row the cart already has (same product, variant and size), and keeps the customer\'s row', () => {
    cart.addGuestItem(guestRow(5, 6, 2, 3));
    cart.addGuestItem(guestRow(5, 6, 3));
    cart.addGuestItem(guestRow(4, 15, null));
    signIn();

    const outcome = run();
    http.expectOne(CART_URL).flush({
      success: true,
      data: [cartRow(90, 5, 6, { SIZE_ID: 2, SIZE_NAME: 'M' }), cartRow(91, 4, 15)],
    });
    // Only size 3 of variant 6 is new.
    const insert = http.expectOne(INSERT_URL);
    expect(insert.request.body).toMatchObject({ PRODUCT_ID: 5, PRODUCT_VARIANT_ID: 6, SIZE: 3, QUANTITY: 1 });
    insert.flush('Shopping cart item added successfully');
    http.expectOne(CART_URL).flush({
      success: true,
      data: [cartRow(90, 5, 6, { SIZE_ID: 2, SIZE_NAME: 'M' }), cartRow(91, 4, 15), cartRow(92, 5, 6, { SIZE_ID: 3, SIZE_NAME: 'L' })],
    });

    expect(outcome.result).toEqual({ moved: 1, alreadyInCart: ['Product 5', 'Product 4'], failed: [] });
    expect(cart.guestItems()).toEqual([]);
    expect(cart.items().map((row) => [row.apiDetails?.cartId, row.quantity])).toEqual([['90', 1], ['91', 1], ['92', 1]]);
  });

  it('keeps a row whose insert failed in the guest\'s cart, with its error, and moves the others', () => {
    cart.addGuestItem(guestRow(5, 6, 2));
    cart.addGuestItem(guestRow(4, 15, null));
    signIn();

    const outcome = run();
    http.expectOne(CART_URL).flush({ success: true, data: [] });
    http.expectOne(INSERT_URL).flush('Server error', { status: 500, statusText: 'Server Error' });
    http.expectOne(INSERT_URL).flush('Shopping cart item added successfully');
    http.expectOne(CART_URL).flush({ success: true, data: [cartRow(91, 4, 15)] });

    expect(outcome.result?.moved).toBe(1);
    expect(outcome.result?.failed.map(({ name }) => name)).toEqual(['Product 5']);
    expect(cart.guestItems().map((row) => row.product.id)).toEqual(['5']);
    expect(cart.items().map((row) => row.apiDetails?.cartId ?? 'guest')).toEqual(['91', 'guest']);
    // Still on this device for the next try.
    expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.guestCart) ?? '[]')).toHaveLength(1);
  });

  it('shares one run between callers, and fails without a signed-in customer (no CUSTOMER_ID is made up)', () => {
    cart.addGuestItem(guestRow(4, 15, null));
    expect(merge.hasRowsToMove()).toBe(false);
    expect(run().error).toBeInstanceOf(Error);
    http.expectNone((request) => request.url.includes('/shopping_cart/'));

    signIn();
    const first = run();
    const second = run();
    http.expectOne(CART_URL).flush({ success: true, data: [] });
    http.expectOne(INSERT_URL).flush('Shopping cart item added successfully');
    http.expectOne(CART_URL).flush({ success: true, data: [cartRow(91, 4, 15)] });
    expect(first.result).toEqual({ moved: 1, alreadyInCart: [], failed: [] });
    expect(second.result).toEqual(first.result);
  });

  it('just loads the cart when there is nothing to move', () => {
    signIn();
    const outcome = run();
    http.expectOne(CART_URL).flush({ success: true, data: [cartRow(91, 4, 15)] });
    expect(outcome.result).toEqual({ moved: 0, alreadyInCart: [], failed: [] });
    expect(cart.items().map((row) => row.apiDetails?.cartId)).toEqual(['91']);
  });

  describe('sameCartLine', () => {
    const apiRow = (variant: CartVariantDetails, saveForLater = false): CartItem => ({
      product: guestRow(5, 6, null).product,
      quantity: 1,
      apiDetails: {
        cartId: '90', sellerId: 44, customerId: 4, originalQuantity: 1, unitPrice: 500, cartDiscount: 0,
        productDiscount: 0, tax: 0, totalAmount: 500, saveForLater, variant,
      },
    });

    it('matches by product, variant and size ID, else size name; a row without a size matches a row without one', () => {
      expect(sameCartLine(apiRow({ id: '6', sizeId: 2 }), guestRow(5, 6, 2))).toBe(true);
      expect(sameCartLine(apiRow({ id: '6', sizeId: 3 }), guestRow(5, 6, 2))).toBe(false);
      expect(sameCartLine(apiRow({ id: '7', sizeId: 2 }), guestRow(5, 6, 2))).toBe(false);
      expect(sameCartLine(apiRow({ id: '6', size: 'Size 2' }), guestRow(5, 6, 2))).toBe(true);
      expect(sameCartLine(apiRow({ id: '6', size: 'XL' }), guestRow(5, 6, 2))).toBe(false);
      expect(sameCartLine(apiRow({ id: '6' }), guestRow(5, 6, null))).toBe(true);
      expect(sameCartLine(apiRow({ id: '6' }), guestRow(5, 6, 2))).toBe(false);
      expect(sameCartLine(apiRow({ id: '6' }, true), guestRow(5, 6, null))).toBe(false);
      expect(sameCartLine(apiRow({ id: '6' }), guestRow(4, 6, null))).toBe(false);
    });

    // CHANGED (new): the main product (no variant) is never the same line as one of its variants.
    it('matches a guest\'s main product row with a row without a variant only', () => {
      const main = (sizeId: number | null): CartItem => {
        const row = guestRow(5, 6, sizeId);
        return { ...row, guest: { ...row.guest!, variantId: null } };
      };
      expect(sameCartLine(apiRow({ id: '6' }), main(null))).toBe(false);
      expect(sameCartLine(apiRow({}), main(null))).toBe(true);
      expect(sameCartLine(apiRow({ sizeId: 2 }), main(2))).toBe(true);
      expect(sameCartLine(apiRow({ sizeId: 2 }), main(3))).toBe(false);
      expect(sameCartLine(apiRow({ id: '6', sizeId: 2 }), main(2))).toBe(false);
    });
  });
});
