import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { APP_ROUTES } from '@core/constants/app-routes';
import { API_BASE_URL, S3_API_BASE_URL } from '@core/config/api.config';
import { STORAGE_KEYS } from '@core/constants/storage-keys';
import { AuthService } from '@core/services/auth.service';
import { CartService } from '@core/services/cart.service';
import { ToastService } from '@core/services/toast.service';
import { WishlistService } from '@core/services/wishlist.service';
import { CartItem } from '@shared/models';
import { Cart } from './cart';

function clearStorage(): void {
  sessionStorage.clear();
  localStorage.removeItem(STORAGE_KEYS.cart);
  localStorage.removeItem(STORAGE_KEYS.guestCart); // CHANGED (new)
  localStorage.removeItem(STORAGE_KEYS.wishlist);
  localStorage.removeItem(STORAGE_KEYS.user);
  localStorage.removeItem(STORAGE_KEYS.accessToken);
  // CHANGED (new): the images lines were added with (a test's choices must not reach the next test).
  localStorage.removeItem(STORAGE_KEYS.cartImages);
  sessionStorage.removeItem(STORAGE_KEYS.user);
  sessionStorage.removeItem(STORAGE_KEYS.accessToken);
}

const PRODUCTS_RESPONSE = {
  status: 'SUCCESS',
  data: [
    { PRODUCT_ID: 3, PRODUCT_NAME: 'Samsung Galaxy S25', PRICE: '80000.00', SELLING_PRICE: '75000.00', STOCK_QUANTITY: 100, MAXIMUM_ORDER_QUANTITY: 5, CATEGORY_ID: 1, IS_ACTIVE: 1 },
    { PRODUCT_ID: 4, PRODUCT_NAME: 'Wireless Mouse Updated', PRICE: '999.00', SELLING_PRICE: '749.00', STOCK_QUANTITY: 90, MAXIMUM_ORDER_QUANTITY: 10, CATEGORY_ID: 1, IS_ACTIVE: 1 },
    { PRODUCT_ID: 5, PRODUCT_NAME: 'Wireless Mouse', PRICE: '999.00', SELLING_PRICE: '799.00', STOCK_QUANTITY: 100, MAXIMUM_ORDER_QUANTITY: 10, CATEGORY_ID: 3, IS_ACTIVE: 1 },
  ],
};

/** The sample customer login: a different USER_ID and CUSTOMER_ID, as returned by the backend. */
const USER_ID = 3;
const CUSTOMER_ID = 1;
// CHANGED (new): the wishlist APIs (Save for later adds to the wishlist, then deletes the cart row).
const WISHLIST_SYNC_URL = '/api/wishlist/get?LIMIT=100&OFFSET=0';
const MANAGE_URL = '/api/wishlist/manage';
const DELETE_URL = '/api/shopping_cart/delete';

function tokenWithClaims(claims: Record<string, unknown>): string {
  return `header.${btoa(JSON.stringify(claims)).replace(/=/g, '')}.signature`;
}

function signInCustomer(): void {
  TestBed.inject(AuthService).setSession(
    { id: String(USER_ID), email: '', firstName: 'pooja123', lastName: '', userType: 'CUSTOMER' },
    tokenWithClaims({ USER_ID, CUSTOMER_ID }),
  );
}

function cartRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    CART_ID: 70,
    PRODUCT_ID: 12,
    SELLER_ID: 8,
    SKU: 'CRT0070',
    CART_QUANTITY: 2,
    UNIT_PRICE: '600.00',
    CART_DISCOUNT: '50.00',
    TAX: '45.00',
    TOTAL_AMOUNT: '945.00',
    CUSTOMER_ID,
    SAVE_FOR_LATER: 0,
    PRODUCT_NAME: 'Head Set',
    PRODUCT_CODE_SKU: 'SKU0012',
    PRODUCT_IMAGE: 'uploads/products/headset.png',
    MRP: '3000.00',
    PRODUCT_DISCOUNT: '0.00',
    PRODUCT_STOCK_QUANTITY: 34,
    MAXIMUM_ORDER_QUANTITY: 5,
    ...overrides,
  };
}

describe('Cart', () => {
  let fixture: ComponentFixture<Cart>;
  let root: HTMLElement;
  let cart: CartService;
  let http: HttpTestingController;

  const text = (): string => root.textContent?.replace(/\s+/g, ' ') ?? '';
  /**
   * Answers the product-status lookups CartService sends for API cart rows (products/get?PRODUCT_ID=<id>);
   * products in `inactive` come back IS_ACTIVE "INACTIVE" (delisted).
   */
  // CHANGED (new)
  const answerStatusLookups = (inactive: readonly number[] = []): void => {
    for (const request of http.match((req) => req.url.endsWith('/products/get') && req.params.has('PRODUCT_ID'))) {
      const id = Number(request.request.params.get('PRODUCT_ID'));
      request.flush({
        status: true,
        data: [{ PRODUCT_ID: id, PRODUCT_NAME: 'Product', SELLING_PRICE: '1.00', IS_ACTIVE: inactive.includes(id) ? 'INACTIVE' : 'ACTIVE' }],
      });
    }
  };
  /**
   * Answers the customer cart's one wishlist read (GET wishlist/get, which Save for later uses to skip a variant that
   * is already saved) with these saved product variants.
   */
  // CHANGED (new)
  const answerWishlistSync = (saved: readonly { productId: number; variantId: number }[] = []): void => {
    http.expectOne(WISHLIST_SYNC_URL).flush({
      status: true,
      message: 'WISHLIST DETAILS FETCHED SUCCESSFULLY',
      data: saved.map(({ productId, variantId }) => ({
        CUSTOMER_ID, PRODUCT_ID: productId, PRODUCT_VARIANT_ID: variantId, PRODUCT_NAME: 'Saved', SELLING_PRICE: '1.00',
      })),
    });
  };
  /** Whitespace-free text, for label/value pairs that sit in separate elements (<dt>/<dd>). */
  const compact = (): string => root.textContent?.replace(/\s+/g, '') ?? '';
  const click = async (el: Element | null | undefined): Promise<void> => {
    (el as HTMLElement).click();
    await fixture.whenStable();
  };
  const type = async (selector: string, value: string): Promise<void> => {
    const input = root.querySelector<HTMLInputElement>(selector)!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await fixture.whenStable();
  };

  beforeEach(async () => {
    clearStorage();
    localStorage.setItem(
      STORAGE_KEYS.cart,
      JSON.stringify([{ product: { id: '4' }, quantity: 1 }]),
    );
    await TestBed.configureTestingModule({
      imports: [Cart],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: API_BASE_URL, useValue: '/api' },
        { provide: S3_API_BASE_URL, useValue: '/api' },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    cart = TestBed.inject(CartService);
    fixture = TestBed.createComponent(Cart);
    http.expectOne((request) => request.url.endsWith('/products/get')).flush(PRODUCTS_RESPONSE);
    await fixture.whenStable();
    fixture.detectChanges();
    root = fixture.nativeElement as HTMLElement;
  });

  afterEach(() => {
    http.verify();
    clearStorage();
  });

  it('shows the saved API item with its price, discount and order summary', () => {
    expect(root.querySelector('h1')?.textContent).toContain('Shopping Cart');
    expect(root.querySelector('.cart-item h2')?.textContent).toContain('Wireless Mouse Updated');
    expect(text()).toContain('₹749');
    expect(text()).toContain('25% OFF');
    expect(compact()).toContain('Price(1item)₹999');
    expect(compact()).toContain('Productdiscount−₹250');
    expect(text()).toContain('You\'re saving ₹250 on this order');
    expect(text()).toContain('Your ₹749 subtotal does not qualify yet.');
  });

  // The cart API's PRODUCT_DISCOUNT is the product's DISCOUNT column: 0.00 on most products sold below MRP.
  it('computes the product discount of API rows from MRP and the row price, not PRODUCT_DISCOUNT', async () => {
    const { customerFixture, customerRoot } = await openCustomerCart([
      // Live pattern: MRP 125000, sold at 115000, PRODUCT_DISCOUNT still 0.00.
      cartRow({ CART_ID: 80, PRODUCT_ID: 9, PRODUCT_NAME: 'Legion Laptop', CART_QUANTITY: 1, UNIT_PRICE: '115000.00',
        MRP: '125000.00', PRODUCT_DISCOUNT: '0.00', CART_DISCOUNT: '0.00', TAX: '0.00', TOTAL_AMOUNT: '115000.00' }),
      // A stale DISCOUNT on a product sold at MRP is not shown as a saving.
      cartRow({ CART_ID: 81, PRODUCT_ID: 2, PRODUCT_NAME: 'Desk Lamp', CART_QUANTITY: 2, UNIT_PRICE: '3000.00',
        MRP: '3000.00', PRODUCT_DISCOUNT: '500.00', CART_DISCOUNT: '0.00', TAX: '0.00', TOTAL_AMOUNT: '6000.00' }),
    ]);
    const rowOf = (name: string): HTMLElement =>
      Array.from(customerRoot.querySelectorAll<HTMLElement>('.cart-items .cart-item'))
        .find((article) => article.querySelector('h2')?.textContent?.includes(name))!;

    expect(rowOf('Legion Laptop').querySelector('.cart-item__discount')?.textContent).toContain('₹10,000.00');
    expect(rowOf('Desk Lamp').querySelector('.cart-item__discount')).toBeNull();
    // Summary: ₹10,000 (Legion) + ₹250 (the local Wireless Mouse Updated, 999 − 749).
    expect((customerRoot.textContent ?? '').replace(/\s+/g, '')).toContain('Productdiscount−₹10,250');
    customerFixture.destroy();
  });

  it('loads customer cart details using CUSTOMER_ID (not USER_ID) and preserves local rows', async () => {
    signInCustomer();
    const customerFixture = TestBed.createComponent(Cart);
    customerFixture.detectChanges();

    const request = http.expectOne((req) => req.url.endsWith('/shopping_cart/get'));
    expect(request.request.method).toBe('GET');
    expect(request.request.params.get('CUSTOMER_ID')).toBe(String(CUSTOMER_ID));
    expect(request.request.params.get('CUSTOMER_ID')).not.toBe(String(USER_ID));
    expect(request.request.params.has('PRODUCT_ID')).toBe(false);
    expect(request.request.params.has('SELLER_ID')).toBe(false);
    answerWishlistSync();
    request.flush({
      success: true,
      message: 'Shopping cart details fetched successfully',
      data: [
        {
          CART_ID: 70,
          PRODUCT_ID: 12,
          SELLER_ID: 8,
          SKU: 'CRT0070',
          CART_QUANTITY: 2,
          UNIT_PRICE: '600.00',
          CART_DISCOUNT: '50.00',
          TAX: '45.00',
          TOTAL_AMOUNT: '945.00',
          CUSTOMER_ID,
          SAVE_FOR_LATER: 0,
          PRODUCT_NAME: 'Head Set',
          PRODUCT_CODE_SKU: 'SKU0012',
          PRODUCT_IMAGE: 'uploads/products/headset.png',
          PRODUCT_DESCRIPTION: 'Head set',
          SELLING_PRICE: '2000.00',
          MRP: '3000.00',
          PRODUCT_DISCOUNT: '0.00',
          PRODUCT_STOCK_QUANTITY: 34,
          MAXIMUM_ORDER_QUANTITY: 5,
          VARIANT_ID: null,
          VARIANT_NAME: null,
          VARIANT_SKU: null,
          BARCODE: null,
          COLOR_ID: null,
          COLOUR_NAME: null,
          SIZE_ID: null,
          SIZE_NAME: null,
          MATERIAL_ID: null,
          MATERIAL_NAME: null,
        },
      ],
    });
    answerStatusLookups();

    await customerFixture.whenStable();
    customerFixture.detectChanges();
    const customerRoot = customerFixture.nativeElement as HTMLElement;
    expect(customerRoot.querySelectorAll('.cart-item')).toHaveLength(2);
    expect(customerRoot.querySelector('.cart-item h2')?.textContent).toContain('Head Set');
    expect(customerRoot.querySelector('.cart-item__sku')?.textContent).toContain('SKU0012');
    expect(customerRoot.querySelector('.cart-item__image')?.getAttribute('src'))
      .toBe('/uploads/products/headset.png');
    expect(customerRoot.querySelector('.cart-item__variant')).toBeNull();
    expect(customerRoot.textContent).toContain('Tax:');
    expect(customerRoot.textContent).toContain('Item total:');
    expect(customerRoot.textContent).toContain('₹1,694');

    customerRoot.querySelector<HTMLButtonElement>('.cart-item .quantity-control button:last-child')!.click();
    // CHANGED: the change goes through PUT quantity with the row's CART_ID; the row shows the answered QUANTITY.
    const quantityRequest = http.expectOne('/api/quantity');
    expect(quantityRequest.request.body).toEqual({ CART_ID: 70, ACTION: 'INCREASE' });
    quantityRequest.flush({ success: true, message: 'Quantity increased successfully', data: { CART_ID: 70, PRODUCT_ID: 12, QUANTITY: 3 } });
    await customerFixture.whenStable();
    customerFixture.detectChanges();
    expect(customerRoot.querySelector('.cart-item output')?.textContent).toBe('3');
    expect(customerRoot.querySelector('.cart-item__total')?.textContent).toContain('₹1,417.50');

    customerFixture.destroy();
  });

  it('rejects cart rows stored under the USER_ID instead of the CUSTOMER_ID', async () => {
    signInCustomer();
    const customerFixture = TestBed.createComponent(Cart);
    customerFixture.detectChanges();
    http.expectOne((req) => req.url.endsWith('/shopping_cart/get')).flush({
      success: true,
      message: 'Shopping cart details fetched successfully',
      data: [cartRow({ CUSTOMER_ID: USER_ID })],
    });
    answerWishlistSync();
    await customerFixture.whenStable();
    customerFixture.detectChanges();

    expect(customerFixture.nativeElement.textContent).toContain(
      'The shopping cart API returned an item for a different customer.',
    );
    customerFixture.destroy();
  });

  describe('customer session without a CUSTOMER_ID', () => {
    function signInWithoutCustomerId(): void {
      // The token carries a USER_ID but no CUSTOMER_ID claim; it must never be used as the customer ID.
      TestBed.inject(AuthService).setSession(
        { id: String(USER_ID), email: '', firstName: 'pooja123', lastName: '', userType: 'CUSTOMER' },
        tokenWithClaims({ USER_ID }),
      );
    }

    it('does not request the cart and offers "Sign in again"', async () => {
      signInWithoutCustomerId();
      const customerFixture = TestBed.createComponent(Cart);
      customerFixture.detectChanges();
      await customerFixture.whenStable();
      customerFixture.detectChanges();

      http.expectNone((req) => req.url.endsWith('/shopping_cart/get'));
      const customerRoot = customerFixture.nativeElement as HTMLElement;
      expect(customerRoot.textContent).toContain('A valid customer ID is unavailable. Sign in again to load your cart.');
      expect(customerRoot.querySelector('.cart-state__retry')?.textContent?.trim()).toBe('Sign in again');
      customerFixture.destroy();
    });

    it('clears the session and goes to Login with a return URL when "Sign in again" is clicked', async () => {
      signInWithoutCustomerId();
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      const customerFixture = TestBed.createComponent(Cart);
      customerFixture.detectChanges();
      await customerFixture.whenStable();
      customerFixture.detectChanges();

      customerFixture.nativeElement.querySelector('.cart-state__retry').click();

      expect(TestBed.inject(AuthService).isAuthenticated()).toBe(false);
      expect(navigate).toHaveBeenCalledWith([APP_ROUTES.login], {
        queryParams: { returnUrl: APP_ROUTES.cart },
      });
      http.expectNone((req) => req.url.endsWith('/shopping_cart/get'));
      customerFixture.destroy();
    });
  });

  // CHANGED: answers the product-status lookups too; products in `inactive` are delisted.
  // CHANGED: and the customer's wishlist read (wishlist/get), with the `saved` product variants.
  async function openCustomerCart(
    rows: Record<string, unknown>[],
    inactive: readonly number[] = [],
    saved: readonly { productId: number; variantId: number }[] = [],
  ): Promise<{
    customerFixture: ComponentFixture<Cart>;
    customerRoot: HTMLElement;
  }> {
    signInCustomer();
    const customerFixture = TestBed.createComponent(Cart);
    customerFixture.detectChanges();
    http.expectOne((req) => req.url.endsWith('/shopping_cart/get')).flush({
      success: true,
      message: 'Shopping cart details fetched successfully',
      data: rows,
    });
    answerWishlistSync(saved);
    answerStatusLookups(inactive);
    await customerFixture.whenStable();
    customerFixture.detectChanges();
    return { customerFixture, customerRoot: customerFixture.nativeElement as HTMLElement };
  }

  // CHANGED (new): a main product row (no PRODUCT_VARIANT_ID, so no VARIANT_NAME) names its size once.
  it('shows the size of a main product row once, and a variant row with its name', async () => {
    const { customerFixture, customerRoot } = await openCustomerCart([
      cartRow({ PRODUCT_NAME: 'Cotton Shirt', PRODUCT_VARIANT_ID: null, VARIANT_ID: null, VARIANT_NAME: null, SIZE_ID: 3, SIZE_NAME: 'M' }),
      cartRow({ CART_ID: 71, PRODUCT_NAME: 'Linen Shirt', PRODUCT_VARIANT_ID: 6, VARIANT_ID: 6, VARIANT_NAME: 'Charcoal S', SIZE_ID: 2, SIZE_NAME: 'S' }),
    ]);
    const variantLabels = (name: string): string[] =>
      Array.from(Array.from(customerRoot.querySelectorAll('.cart-items .cart-item'))
        .find((article) => article.querySelector('h2')?.textContent?.includes(name))
        ?.querySelectorAll('.cart-item__variant strong') ?? [])
        .map((label) => label.textContent?.trim() ?? '');

    expect(variantLabels('Cotton Shirt')).toEqual(['Size: M']);
    expect(variantLabels('Linen Shirt')).toEqual(['Charcoal S', 'Size: S']);
    customerFixture.destroy();
  });

  // CHANGED (new)
  describe('product images', () => {
    const KEY = 'products/866dea6fc30de9342300a6e901f8df6f.png';
    const SIGNED = `https://milex.s3.amazonaws.com/${KEY}?X-Amz-Signature=first`;
    const imageRequests = (): ReturnType<HttpTestingController['match']> =>
      http.match((req) => req.url.includes('/s3/images/'));
    const imageOf = (container: HTMLElement, name: string): Element | null =>
      Array.from(container.querySelectorAll('.cart-item'))
        .find((article) => article.querySelector('h2')?.textContent?.includes(name))
        ?.querySelector('.cart-item__image') ?? null;

    it('shows the signed S3 URL of PRODUCT_IMAGE in cart and saved rows, one request per key', async () => {
      const { customerFixture, customerRoot } = await openCustomerCart([
        cartRow({ PRODUCT_IMAGE: KEY }),
        cartRow({ CART_ID: 71, PRODUCT_ID: 13, PRODUCT_NAME: 'Keyboard', SAVE_FOR_LATER: 1, PRODUCT_IMAGE: KEY }),
      ]);

      const requests = imageRequests();
      expect(requests).toHaveLength(1);
      expect(requests[0].request.method).toBe('GET');
      expect(requests[0].request.url).toBe(`/api/s3/images/${KEY}`);
      expect(requests[0].request.headers.has('Authorization')).toBe(false);
      // Loading: the image box without a broken "/products/..." URL.
      expect(imageOf(customerRoot, 'Head Set')?.getAttribute('aria-label')).toBe('Loading image of Head Set');
      expect(customerRoot.querySelector(`img[src="/${KEY}"]`)).toBeNull();

      requests[0].flush({ success: true, imageKey: KEY, imageUrl: SIGNED, expiresIn: 3600 });
      await customerFixture.whenStable();
      customerFixture.detectChanges();

      expect(imageOf(customerRoot, 'Head Set')?.getAttribute('src')).toBe(SIGNED);
      expect(customerRoot.querySelector('.cart-saved .cart-item__image')?.getAttribute('src')).toBe(SIGNED);
      customerFixture.destroy();
    });

    it('gets one fresh URL when the image fails to display, then shows the empty image box', async () => {
      const { customerFixture, customerRoot } = await openCustomerCart([cartRow({ PRODUCT_IMAGE: KEY })]);
      imageRequests()[0].flush({ success: true, imageKey: KEY, imageUrl: SIGNED, expiresIn: 3600 });
      await customerFixture.whenStable();
      customerFixture.detectChanges();

      imageOf(customerRoot, 'Head Set')!.dispatchEvent(new Event('error'));
      await customerFixture.whenStable();
      customerFixture.detectChanges();
      const refresh = imageRequests();
      expect(refresh).toHaveLength(1);
      const renewed = SIGNED.replace('first', 'second');
      refresh[0].flush({ success: true, imageKey: KEY, imageUrl: renewed, expiresIn: 3600 });
      await customerFixture.whenStable();
      customerFixture.detectChanges();
      expect(imageOf(customerRoot, 'Head Set')?.getAttribute('src')).toBe(renewed);

      imageOf(customerRoot, 'Head Set')!.dispatchEvent(new Event('error'));
      await customerFixture.whenStable();
      customerFixture.detectChanges();
      expect(imageRequests()).toHaveLength(0);
      expect(imageOf(customerRoot, 'Head Set')?.tagName).toBe('SPAN');
      expect(imageOf(customerRoot, 'Head Set')?.getAttribute('aria-label')).toBe('No image for Head Set');
      customerFixture.destroy();
    });

    it('shows the empty image box when the S3 URL cannot be loaded or the row has no image', async () => {
      const { customerFixture, customerRoot } = await openCustomerCart([
        cartRow({ PRODUCT_IMAGE: KEY }),
        cartRow({ CART_ID: 72, PRODUCT_ID: 14, PRODUCT_NAME: 'Ear Buds', PRODUCT_IMAGE: null }),
      ]);
      imageRequests()[0].flush({ message: 'Not found' }, { status: 404, statusText: 'Not Found' });
      await customerFixture.whenStable();
      customerFixture.detectChanges();

      expect(imageOf(customerRoot, 'Head Set')?.getAttribute('aria-label')).toBe('No image for Head Set');
      expect(imageOf(customerRoot, 'Ear Buds')?.getAttribute('aria-label')).toBe('No image for Ear Buds');
      expect(customerRoot.querySelector('.cart-items img[src="./images/latest-gadgets.svg"]')).toBeNull();
      customerFixture.destroy();
    });

    // CHANGED (new): each row shows the image of the variant it was added with (VARIANT_IMAGE), else the product's.
    it("shows each row its variant's image, and the product image for a variant without one", async () => {
      const WHITE = 'variants/white-shirt.png';
      const signed = (key: string) => `https://milex.s3.amazonaws.com/${key}?X-Amz-Signature=v`;
      const shirt = { PRODUCT_ID: 7, PRODUCT_NAME: 'Casual Shirt', PRODUCT_IMAGE: KEY };
      const { customerFixture, customerRoot } = await openCustomerCart([
        cartRow({ ...shirt, CART_ID: 80, PRODUCT_VARIANT_ID: 22, VARIANT_ID: 22, VARIANT_NAME: 'White S', VARIANT_IMAGE: WHITE }),
        cartRow({ ...shirt, CART_ID: 81, PRODUCT_VARIANT_ID: 23, VARIANT_ID: 23, VARIANT_NAME: 'Blue M', VARIANT_IMAGE: null }),
      ]);

      const requests = imageRequests();
      expect(requests.map((request) => request.request.url).sort()).toEqual([`/api/s3/images/${KEY}`, `/api/s3/images/${WHITE}`]);
      for (const request of requests) {
        const key = request.request.url.replace('/api/s3/images/', '');
        request.flush({ success: true, imageKey: key, imageUrl: signed(key), expiresIn: 3600 });
      }
      await customerFixture.whenStable();
      customerFixture.detectChanges();

      const images = Array.from(customerRoot.querySelectorAll('.cart-items .cart-item'))
        .filter((row) => row.querySelector('h2')?.textContent?.includes('Casual Shirt'))
        .map((row) => row.querySelector('.cart-item__image')?.getAttribute('src'));
      expect(images).toEqual([signed(WHITE), signed(KEY)]);
      customerFixture.destroy();
    });

    // CHANGED (new): the reported row: dev product 4 "Wi-Fi 6 Router", variant 5, whose VARIANT_IMAGE is null (its images
    // are only in product_variant/get IMAGES) and whose PRODUCT_IMAGE is the backend's "products/4/images/<uuid>.png".
    describe('a variant whose cart row has no image of its own', () => {
      const NESTED = 'products/4/images/ef802eac.png';
      const MAIN_URL = 'https://bucket.example/products/4/images/ef802eac.png';
      const WHITE_URL = 'https://bucket.example/products/4/variants/5/images/bd953f1b.png';
      const ROUTER = 'Wi-Fi 6 Router';
      const routerRow = cartRow({
        CART_ID: 90, PRODUCT_ID: 4, PRODUCT_NAME: ROUTER, PRODUCT_CODE_SKU: 'SKU0004', PRODUCT_IMAGE: NESTED,
        PRODUCT_VARIANT_ID: 5, VARIANT_ID: 5, VARIANT_NAME: 'Wi-Fi 6 Router White', VARIANT_IMAGE: null, CART_QUANTITY: 3,
      });

      /**
       * Opens the Cart screen (signing the customer in first, unless `again`) and answers its shopping_cart/get with the
       * router row; the product lookup is left open.
       */
      async function openRouterCart(again = false): Promise<{ customerFixture: ComponentFixture<Cart>; customerRoot: HTMLElement }> {
        if (!again) signInCustomer();
        const customerFixture = TestBed.createComponent(Cart);
        customerFixture.detectChanges();
        http.expectOne((req) => req.url.endsWith('/shopping_cart/get')).flush({ success: true, data: [routerRow] });
        for (const request of http.match(WISHLIST_SYNC_URL)) request.flush({ status: true, data: [] });
        await customerFixture.whenStable();
        customerFixture.detectChanges();
        return { customerFixture, customerRoot: customerFixture.nativeElement as HTMLElement };
      }
      /** products/get?PRODUCT_ID=4, the product lookup CartService makes for each cart product once per session. */
      async function answerRouterLookup(customerFixture: ComponentFixture<Cart>): Promise<void> {
        http.expectOne((req) => req.url.endsWith('/products/get') && req.params.get('PRODUCT_ID') === '4').flush({
          status: true,
          data: [{
            PRODUCT_ID: 4, PRODUCT_NAME: ROUTER, SELLING_PRICE: '2799.00', IS_ACTIVE: 'ACTIVE', PRODUCT_IMAGE: NESTED,
            IMAGES: [
              { PRODUCT_IMAGE_ID: 5, IMAGE_PATH: 'products/4/images/083eba6b.png', IMAGE_URL: 'https://bucket.example/products/4/images/083eba6b.png' },
              { PRODUCT_IMAGE_ID: 4, IMAGE_PATH: NESTED, IMAGE_URL: MAIN_URL },
            ],
          }],
        });
        await customerFixture.whenStable();
        customerFixture.detectChanges();
      }

      it('shows the variant image it was added with, also when the Cart screen is opened again', async () => {
        // Kept on this device by Add to Cart / Buy Now on the Product View (the selected variant's first image).
        localStorage.setItem('milex.cartImages', JSON.stringify({
          [`${CUSTOMER_ID}:4:5:`]: { imageUrl: WHITE_URL, imagePath: WHITE_URL, savedAt: 1 },
        }));
        const { customerFixture, customerRoot } = await openRouterCart();
        expect(imageOf(customerRoot, ROUTER)?.getAttribute('src')).toBe(WHITE_URL);
        await answerRouterLookup(customerFixture);
        expect(imageOf(customerRoot, ROUTER)?.getAttribute('src')).toBe(WHITE_URL);
        expect(imageRequests()).toHaveLength(0);
        customerFixture.destroy();

        const { customerFixture: again, customerRoot: againRoot } = await openRouterCart(true);
        http.expectNone((req) => req.params.has('PRODUCT_ID'));
        expect(imageOf(againRoot, ROUTER)?.getAttribute('src')).toBe(WHITE_URL);
        again.destroy();
      });

      it("shows the product's primary image without one, from the product lookup the cart already makes", async () => {
        const { customerFixture, customerRoot } = await openRouterCart();
        // Until the lookup answers: the empty image box, never a broken "/products/4/images/…" URL.
        expect(imageOf(customerRoot, ROUTER)?.tagName).toBe('SPAN');
        expect(customerRoot.querySelector(`img[src="/${NESTED}"]`)).toBeNull();

        await answerRouterLookup(customerFixture);
        // The IMAGES entry stored under PRODUCT_IMAGE (not the first one); no S3 signing request.
        expect(imageOf(customerRoot, ROUTER)?.getAttribute('src')).toBe(MAIN_URL);
        expect(imageRequests()).toHaveLength(0);
        customerFixture.destroy();

        // Back on the Cart screen: shown at once, without asking for the product again.
        const { customerFixture: again, customerRoot: againRoot } = await openRouterCart(true);
        http.expectNone((req) => req.params.has('PRODUCT_ID'));
        expect(imageOf(againRoot, ROUTER)?.getAttribute('src')).toBe(MAIN_URL);
        expect(againRoot.querySelector('.cart-items img[src="./images/latest-gadgets.svg"]')).toBeNull();
        again.destroy();
      });
    });

    // CHANGED (new): a line shows the image the customer had in the Product View's big image when they added it.
    it('shows the image each line was added with, after the page is opened again', async () => {
      const WHITE = 'variants/white-shirt.png';
      const BLUE = 'variants/blue-shirt.png';
      const signed = (key: string) => `https://milex.s3.amazonaws.com/${key}?X-Amz-Signature=v`;
      // Kept on this device by Add to Cart: White with the main image, Blue with its own image.
      localStorage.setItem('milex.cartImages', JSON.stringify({
        [`${CUSTOMER_ID}:7:22:`]: { imageKey: KEY, savedAt: 2 },
        [`${CUSTOMER_ID}:7:23:`]: { imageKey: BLUE, savedAt: 1 },
      }));
      const shirt = { PRODUCT_ID: 7, PRODUCT_NAME: 'Casual Shirt', PRODUCT_IMAGE: KEY };
      const { customerFixture, customerRoot } = await openCustomerCart([
        cartRow({ ...shirt, CART_ID: 80, PRODUCT_VARIANT_ID: 22, VARIANT_ID: 22, VARIANT_NAME: 'White S', VARIANT_IMAGE: WHITE }),
        cartRow({ ...shirt, CART_ID: 81, PRODUCT_VARIANT_ID: 23, VARIANT_ID: 23, VARIANT_NAME: 'Blue M', VARIANT_IMAGE: BLUE }),
      ]);

      const requests = imageRequests();
      // White's own image is not even requested.
      expect(requests.map((request) => request.request.url).sort()).toEqual([`/api/s3/images/${KEY}`, `/api/s3/images/${BLUE}`]);
      for (const request of requests) {
        const key = request.request.url.replace('/api/s3/images/', '');
        request.flush({ success: true, imageKey: key, imageUrl: signed(key), expiresIn: 3600 });
      }
      await customerFixture.whenStable();
      customerFixture.detectChanges();

      const images = Array.from(customerRoot.querySelectorAll('.cart-items .cart-item'))
        .filter((row) => row.querySelector('h2')?.textContent?.includes('Casual Shirt'))
        .map((row) => row.querySelector('.cart-item__image')?.getAttribute('src'));
      expect(images).toEqual([signed(KEY), signed(BLUE)]);
      customerFixture.destroy();
    });
  });

  describe('Save for later (customer cart)', () => {
    const saveButtonOf = (container: HTMLElement): HTMLButtonElement =>
      Array.from(container.querySelectorAll<HTMLButtonElement>('.cart-items .cart-item__actions button'))
        .find((button) => button.textContent?.includes('Save for later'))!;

    it('shows SAVE_FOR_LATER = 1 rows under Saved for later and SAVE_FOR_LATER = 0 rows in the cart', async () => {
      const { customerFixture, customerRoot } = await openCustomerCart([
        cartRow(),
        cartRow({ CART_ID: 71, PRODUCT_ID: 13, PRODUCT_NAME: 'Keyboard', SAVE_FOR_LATER: 1 }),
      ]);

      expect(Array.from(customerRoot.querySelectorAll('.cart-items .cart-item h2')).map((h) => h.textContent))
        .toEqual(expect.arrayContaining(['Head Set']));
      expect(customerRoot.querySelector('.cart-items')?.textContent).not.toContain('Keyboard');
      expect(customerRoot.querySelectorAll('.cart-saved .cart-item')).toHaveLength(1);
      expect(customerRoot.querySelector('.cart-saved')?.textContent).toContain('Keyboard');
      expect(cart.count()).toBe(3); // 1 local mouse + 2 Head Sets; the saved row is not counted
      customerFixture.destroy();
    });

    // CHANGED: POST wishlist/manage ADD with the row's product and variant, then DELETE shopping_cart/delete for the row
    // (it was PUT wishlist/save_for_later, which kept the row in the cart as saved for later).
    it('adds the row\'s product variant to the wishlist once, then deletes the cart row and updates totals', async () => {
      const { customerFixture, customerRoot } = await openCustomerCart([cartRow({ VARIANT_ID: 21 })]);
      const subtotalBefore = cart.subtotal();
      const button = saveButtonOf(customerRoot);

      button.click();
      button.click(); // repeated click while the request is in flight
      customerFixture.detectChanges();

      const add = http.expectOne(MANAGE_URL);
      expect(add.request.method).toBe('POST');
      expect(add.request.body).toEqual({ PRODUCT_ID: 12, PRODUCT_VARIANT_ID: 21, ACTION: 'ADD' });
      expect(button.disabled).toBe(true);
      expect(button.getAttribute('aria-busy')).toBe('true');
      add.flush({ status: true, message: 'ADDED TO WISHLIST', data: { CUSTOMER_ID, PRODUCT_ID: 12, PRODUCT_VARIANT_ID: 21 } });

      const remove = http.expectOne(DELETE_URL);
      expect(remove.request.method).toBe('DELETE');
      expect(remove.request.body).toEqual({ CART_ID: 70, PRODUCT_ID: 12, SELLER_ID: 8, CUSTOMER_ID, PRODUCT_VARIANT_ID: 21 });
      remove.flush('SUCCESS');
      await customerFixture.whenStable();
      customerFixture.detectChanges();

      expect(customerRoot.querySelectorAll('.cart-items .cart-item')).toHaveLength(1);
      expect(customerRoot.querySelector('.cart-items')?.textContent).not.toContain('Head Set');
      expect(cart.count()).toBe(1);
      expect(cart.subtotal()).toBe(subtotalBefore - 1200);
      expect(TestBed.inject(ToastService).current()).toEqual({ type: 'success', message: 'Head Set was moved to your wishlist.' });
      // In the account's wishlist (every heart for that variant is filled), not on this device.
      expect(TestBed.inject(WishlistService).has({ id: '12' }, 21)).toBe(true);
      expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.wishlist) ?? '[]')).not.toContain('12');
      customerFixture.destroy();
    });

    it('only deletes the cart row when its variant is already in the wishlist', async () => {
      const { customerFixture, customerRoot } = await openCustomerCart(
        [cartRow({ VARIANT_ID: 21 })], [], [{ productId: 12, variantId: 21 }],
      );

      saveButtonOf(customerRoot).click();
      http.expectNone(MANAGE_URL);
      http.expectOne(DELETE_URL).flush('SUCCESS');
      await customerFixture.whenStable();

      expect(TestBed.inject(ToastService).current()).toEqual({ type: 'success', message: 'Head Set was moved to your wishlist.' });
      customerFixture.destroy();
    });

    // CHANGED: a main-product row is saved as the main product (it said "Variant details are missing").
    it('saves a row without a variant as the main product (PRODUCT_VARIANT_ID null), then deletes the cart row', async () => {
      const { customerFixture, customerRoot } = await openCustomerCart([cartRow()]);

      saveButtonOf(customerRoot).click();
      const add = http.expectOne(MANAGE_URL);
      expect(add.request.body).toEqual({ PRODUCT_ID: 12, PRODUCT_VARIANT_ID: null, ACTION: 'ADD' });
      add.flush({ status: true, message: 'ADDED TO WISHLIST', data: { CUSTOMER_ID, PRODUCT_ID: 12, PRODUCT_VARIANT_ID: null } });
      const remove = http.expectOne(DELETE_URL);
      expect(remove.request.body).toEqual({ CART_ID: 70, PRODUCT_ID: 12, SELLER_ID: 8, CUSTOMER_ID });
      remove.flush('SUCCESS');
      await customerFixture.whenStable();

      expect(TestBed.inject(ToastService).current()).toEqual({ type: 'success', message: 'Head Set was moved to your wishlist.' });
      expect(TestBed.inject(WishlistService).has({ id: '12' })).toBe(true);
      expect(TestBed.inject(WishlistService).has({ id: '12' }, 21)).toBe(false);
      customerFixture.destroy();
    });

    it('does not duplicate a row that is already saved', async () => {
      const { customerFixture } = await openCustomerCart([
        cartRow({ SAVE_FOR_LATER: 1 }),
        cartRow({ SAVE_FOR_LATER: 1 }),
      ]);
      expect(cart.savedItems()).toHaveLength(1);
      customerFixture.destroy();
    });

    it('keeps the row in the cart and shows an error toast when the wishlist API fails', async () => {
      const { customerFixture, customerRoot } = await openCustomerCart([cartRow({ VARIANT_ID: 21 })]);
      const button = saveButtonOf(customerRoot);

      button.click();
      http.expectOne(MANAGE_URL).flush(
        { message: 'Item could not be added to the wishlist' },
        { status: 500, statusText: 'Server Error' },
      );
      await customerFixture.whenStable();
      customerFixture.detectChanges();

      http.expectNone(DELETE_URL);
      expect(customerRoot.querySelectorAll('.cart-items .cart-item')).toHaveLength(2);
      expect(button.disabled).toBe(false);
      expect(TestBed.inject(ToastService).current()).toEqual({
        type: 'error',
        message: 'Item could not be added to the wishlist',
      });
      customerFixture.destroy();
    });

    it('treats a 2xx response that reports failure as an error', async () => {
      const { customerFixture, customerRoot } = await openCustomerCart([cartRow({ VARIANT_ID: 21 })]);

      saveButtonOf(customerRoot).click();
      http.expectOne(MANAGE_URL).flush({ status: false, message: 'PRODUCT VARIANT NOT FOUND' });
      await customerFixture.whenStable();
      customerFixture.detectChanges();

      http.expectNone(DELETE_URL);
      expect(customerRoot.querySelectorAll('.cart-items .cart-item')).toHaveLength(2);
      expect(TestBed.inject(ToastService).current()).toEqual({ type: 'error', message: 'PRODUCT VARIANT NOT FOUND' });
      customerFixture.destroy();
    });

    it('says so when the item was saved to the wishlist but its cart row could not be deleted', async () => {
      const { customerFixture, customerRoot } = await openCustomerCart([cartRow({ VARIANT_ID: 21 })]);

      saveButtonOf(customerRoot).click();
      http.expectOne(MANAGE_URL).flush({ status: true, message: 'ADDED TO WISHLIST', data: { CUSTOMER_ID, PRODUCT_ID: 12, PRODUCT_VARIANT_ID: 21 } });
      http.expectOne(DELETE_URL).flush({ message: 'Cart row could not be deleted' }, { status: 500, statusText: 'Server Error' });
      await customerFixture.whenStable();
      customerFixture.detectChanges();

      expect(customerRoot.querySelectorAll('.cart-items .cart-item')).toHaveLength(2);
      expect(TestBed.inject(ToastService).current()).toEqual({
        type: 'error',
        message: 'Head Set was saved to your wishlist, but could not be removed from your cart. Cart row could not be deleted',
      });
      customerFixture.destroy();
    });
  });

  // CHANGED (new): a product that was delisted (IS_ACTIVE "INACTIVE") after it was added to the cart.
  it('shows a delisted product as no longer available, leaves it out of the totals and blocks checkout until removed', async () => {
    const { customerFixture, customerRoot } = await openCustomerCart([
      cartRow(),
      cartRow({ CART_ID: 72, PRODUCT_ID: 14, PRODUCT_NAME: 'Ear Buds', UNIT_PRICE: '450.00', TOTAL_AMOUNT: '450.00', CART_QUANTITY: 1, PRODUCT_IMAGE: null, PRODUCT_VARIANT_ID: 21, VARIANT_ID: 21 }),
    ], [14]);
    const rowOf = (name: string): HTMLElement =>
      Array.from(customerRoot.querySelectorAll<HTMLElement>('.cart-items .cart-item'))
        .find((article) => article.querySelector('h2')?.textContent?.includes(name))!;
    const compactText = (): string => customerRoot.textContent?.replace(/\s+/g, '') ?? '';
    const checkout = (): HTMLButtonElement => customerRoot.querySelector('.cart-checkout-action button')!;

    const earBuds = rowOf('Ear Buds');
    expect(earBuds.classList).toContain('cart-item--delisted');
    expect(earBuds.textContent).toContain('No longer available');
    expect(earBuds.textContent).toContain('Not included in your order total');
    expect(Array.from(earBuds.querySelectorAll<HTMLButtonElement>('.quantity-control button')).every((button) => button.disabled)).toBe(true);
    expect(customerRoot.querySelector('.cart-items app-alert')?.textContent).toContain('One or more items are no longer available.');
    // Totals: the local item (₹749) and the Head Set row (2 × ₹600); the ₹450 Ear Buds are left out.
    expect(cart.subtotal()).toBe(749 + 1200);
    expect(compactText()).toContain('Price(3items)');
    expect(checkout().disabled).toBe(true);

    Array.from(earBuds.querySelectorAll<HTMLButtonElement>('.cart-item__actions button'))
      .find((button) => button.textContent?.includes('Remove'))!.click();
    customerFixture.detectChanges();
    http.expectOne((req) => req.url.endsWith('/shopping_cart/delete')).flush('SUCCESS');
    await customerFixture.whenStable();
    customerFixture.detectChanges();

    expect(rowOf('Ear Buds')).toBeUndefined();
    expect(cart.hasDelistedItems()).toBe(false);
    expect(checkout().disabled).toBe(false);
    customerFixture.destroy();
  });

  it('shows the shopping cart API error and retry state', async () => {
    signInCustomer();
    const customerFixture = TestBed.createComponent(Cart);
    customerFixture.detectChanges();
    http.expectOne((req) => req.url.endsWith('/shopping_cart/get')).flush({
      success: false,
      message: 'Cart unavailable',
      data: [],
    });
    answerWishlistSync();
    await customerFixture.whenStable();
    customerFixture.detectChanges();

    expect(customerFixture.nativeElement.textContent).toContain('Cart unavailable');
    expect(customerFixture.nativeElement.querySelector('.cart-state__retry')).not.toBeNull();
    customerFixture.destroy();
  });

  it('updates totals when the quantity changes and never goes below 1', async () => {
    const [decrease, increase] = Array.from(root.querySelectorAll('.quantity-control button'));
    expect((decrease as HTMLButtonElement).disabled).toBe(true);

    await click(increase);
    expect(cart.count()).toBe(2);
    expect(compact()).toContain('Price(2items)₹1,998');
    expect(text()).toContain('Your order qualifies for free shipping.');
  });

  it('stops the quantity at the API order limit', async () => {
    cart.setQuantity('4', 10);
    await fixture.whenStable();
    const increase = root.querySelectorAll<HTMLButtonElement>('.quantity-control button')[1];
    expect(increase.disabled).toBe(true);
  });

  it('removes the item and shows the empty state', async () => {
    const remove = Array.from(root.querySelectorAll('.cart-item__actions button')).find((b) => b.textContent?.includes('Remove'));
    await click(remove);
    expect(cart.items()).toHaveLength(0);
    expect(root.querySelector('.cart-empty')).not.toBeNull();
  });

  it('moves the item to the wishlist with "Save for later"', async () => {
    const save = Array.from(root.querySelectorAll('.cart-item__actions button')).find((b) => b.textContent?.includes('Save for later'));
    await click(save);
    expect(cart.items()).toHaveLength(0);
    expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.wishlist) ?? '[]')).toContain('4');
  });

  it('validates the delivery pincode', async () => {
    await type('#cart-pincode', '12ab');
    await click(root.querySelector('.cart-delivery button[type="submit"]'));
    expect(text()).toContain('Enter a valid 6-digit pincode.');

    await type('#cart-pincode', '632001');
    await click(root.querySelector('.cart-delivery button[type="submit"]'));
    expect(text()).toContain('Delivery is available at 632001');
  });

  it('rejects unknown coupons and coupons the cart does not qualify for', async () => {
    await type('input[name="coupon"]', 'NOPE');
    await click(root.querySelector('.cart-coupon button[type="submit"]'));
    expect(text()).toContain('This coupon code is not valid.');

    await type('input[name="coupon"]', 'festive20');
    await click(root.querySelector('.cart-coupon button[type="submit"]'));
    expect(text()).toContain('Add items worth ₹750 more to use this coupon.');
  });

  it('applies a qualifying coupon and reflects it in the totals', async () => {
    cart.setQuantity('4', 3);
    await fixture.whenStable();
    await type('input[name="coupon"]', 'festive20');
    await click(root.querySelector('.cart-coupon button[type="submit"]'));

    expect(text()).toContain('FESTIVE20 applied');
    expect(compact()).toContain('Ordertotal₹1,247');
    expect(text()).toContain('You\'re saving ₹1,750 on this order');
  });
  // CHANGED (new): a customer's row changes through PUT quantity (it changed on this device only).
  describe('Quantity buttons (customer cart)', () => {
    const QUANTITY_URL = '/api/quantity';
    const answer = (quantity: number, message = 'Quantity increased successfully') =>
      ({ success: true, message, data: { CART_ID: 70, PRODUCT_ID: 12, QUANTITY: quantity } });
    const headSetRow = (container: HTMLElement): HTMLElement =>
      Array.from(container.querySelectorAll<HTMLElement>('.cart-items .cart-item'))
        .find((article) => article.querySelector('h2')?.textContent?.includes('Head Set'))!;
    const buttonsOf = (row: HTMLElement) => {
      const [decrease, increase] = Array.from(row.querySelectorAll<HTMLButtonElement>('.quantity-control button'));
      const action = (label: string): HTMLButtonElement =>
        Array.from(row.querySelectorAll<HTMLButtonElement>('.cart-item__actions button')).find((button) => button.textContent?.includes(label))!;
      return { decrease: decrease!, increase: increase!, save: action('Save for later'), remove: action('Remove') };
    };
    const settle = async (customerFixture: ComponentFixture<Cart>): Promise<void> => {
      await customerFixture.whenStable();
      customerFixture.detectChanges();
    };

    it('sends INCREASE and DECREASE with the row\'s CART_ID and shows the answered quantity with its totals', async () => {
      // Head Set: CART_ID 70, PRODUCT_ID 12, 2 × ₹600 (MRP ₹3,000), tax ₹45, total ₹945; and the local mouse (₹749).
      const { customerFixture, customerRoot } = await openCustomerCart([cartRow()]);
      const compactText = (): string => customerRoot.textContent?.replace(/\s+/g, '') ?? '';
      expect(compactText()).toContain('Price(3items)₹6,999');

      buttonsOf(headSetRow(customerRoot)).increase.click();
      const increase = http.expectOne(QUANTITY_URL);
      expect(increase.request.method).toBe('PUT');
      expect(increase.request.body).toEqual({ CART_ID: 70, ACTION: 'INCREASE' });
      increase.flush(answer(3));
      await settle(customerFixture);

      const row = headSetRow(customerRoot);
      expect(row.querySelector('output')?.textContent).toBe('3');
      expect(row.querySelector('.cart-item__tax')?.textContent).toContain('₹67.50');
      expect(row.querySelector('.cart-item__total')?.textContent).toContain('₹1,417.50');
      expect(compactText()).toContain('Price(4items)₹9,999');
      expect(compactText()).toContain('Subtotal₹2,549');
      expect(cart.badgeCount()).toBe(4);

      buttonsOf(row).decrease.click();
      const decrease = http.expectOne(QUANTITY_URL);
      expect(decrease.request.body).toEqual({ CART_ID: 70, ACTION: 'DECREASE' });
      decrease.flush(answer(2, 'Quantity decreased successfully'));
      await settle(customerFixture);

      expect(headSetRow(customerRoot).querySelector('output')?.textContent).toBe('2');
      expect(headSetRow(customerRoot).querySelector('.cart-item__total')?.textContent).toContain('₹945.00');
      expect(compactText()).toContain('Price(3items)₹6,999');
      expect(cart.badgeCount()).toBe(3);
      customerFixture.destroy();
    });

    it('sends one request at a time: the row\'s buttons wait for the answer, a double click sends one', async () => {
      const { customerFixture, customerRoot } = await openCustomerCart([cartRow()]);
      const { increase } = buttonsOf(headSetRow(customerRoot));

      increase.click();
      increase.click();
      const request = http.expectOne(QUANTITY_URL);
      await settle(customerFixture);
      const waiting = buttonsOf(headSetRow(customerRoot));
      expect([waiting.decrease, waiting.increase, waiting.save, waiting.remove].every((button) => button.disabled)).toBe(true);
      expect(headSetRow(customerRoot).querySelector('.quantity-control')?.getAttribute('aria-busy')).toBe('true');

      request.flush(answer(3));
      await settle(customerFixture);
      const answered = buttonsOf(headSetRow(customerRoot));
      expect([answered.decrease, answered.increase, answered.save, answered.remove].some((button) => button.disabled)).toBe(false);
      expect(headSetRow(customerRoot).querySelector('.quantity-control')?.hasAttribute('aria-busy')).toBe(false);
      expect(headSetRow(customerRoot).querySelector('output')?.textContent).toBe('3');
      customerFixture.destroy();
    });

    it('keeps the previous quantity and says why when the request fails', async () => {
      const { customerFixture, customerRoot } = await openCustomerCart([cartRow()]);

      buttonsOf(headSetRow(customerRoot)).increase.click();
      http.expectOne(QUANTITY_URL).flush(
        { success: false, message: 'Only 2 left in stock' },
        { status: 400, statusText: 'Bad Request' },
      );
      await settle(customerFixture);
      expect(headSetRow(customerRoot).querySelector('output')?.textContent).toBe('2');
      expect(headSetRow(customerRoot).querySelector('.cart-item__total')?.textContent).toContain('₹945.00');
      expect(TestBed.inject(ToastService).current()).toEqual({
        type: 'error', message: 'The quantity of Head Set was not changed. Only 2 left in stock',
      });

      // A 200 answer that reports a failure is one too.
      buttonsOf(headSetRow(customerRoot)).increase.click();
      http.expectOne(QUANTITY_URL).flush({ success: false, message: 'Quantity could not be updated', data: null });
      await settle(customerFixture);
      expect(headSetRow(customerRoot).querySelector('output')?.textContent).toBe('2');
      expect(TestBed.inject(ToastService).current()?.message).toBe('The quantity of Head Set was not changed. Quantity could not be updated');
      expect(buttonsOf(headSetRow(customerRoot)).increase.disabled).toBe(false);
      customerFixture.destroy();
    });

    it('never asks for less than 1', async () => {
      const { customerFixture, customerRoot } = await openCustomerCart([cartRow({ CART_QUANTITY: 1, TAX: '22.50', TOTAL_AMOUNT: '472.50' })]);
      const { decrease } = buttonsOf(headSetRow(customerRoot));
      expect(decrease.disabled).toBe(true);
      decrease.click();
      http.expectNone(QUANTITY_URL);
      customerFixture.destroy();
    });
  });

  describe('Remove item (customer cart)', () => {
    const removeButtonOf = (container: HTMLElement, name: string): HTMLButtonElement => {
      const row = Array.from(container.querySelectorAll('.cart-items .cart-item'))
        .find((article) => article.querySelector('h2')?.textContent?.includes(name));
      return Array.from(row!.querySelectorAll<HTMLButtonElement>('.cart-item__actions button'))
        .find((button) => button.textContent?.includes('Remove'))!;
    };
    const deleteRequests = (): ReturnType<HttpTestingController['match']> =>
      http.match((req) => req.url.endsWith('/shopping_cart/delete'));

    it('calls DELETE shopping_cart/delete once with the row IDs, then removes only that row', async () => {
      const { customerFixture, customerRoot } = await openCustomerCart([
        cartRow(),
        cartRow({ CART_ID: 71, PRODUCT_ID: 12, SELLER_ID: 9, VARIANT_NAME: 'Blue', PRODUCT_NAME: 'Head Set' }),
      ]);
      expect(customerRoot.querySelectorAll('.cart-items .cart-item')).toHaveLength(3);
      const countBefore = cart.count();
      const button = removeButtonOf(customerRoot, 'Head Set');

      button.click();
      button.click(); // repeated click while the request is in flight
      customerFixture.detectChanges();

      const requests = deleteRequests();
      expect(requests).toHaveLength(1);
      expect(requests[0].request.method).toBe('DELETE');
      expect(requests[0].request.body).toEqual({ CART_ID: 70, PRODUCT_ID: 12, SELLER_ID: 8, CUSTOMER_ID });
      expect(button.disabled).toBe(true);
      expect(button.getAttribute('aria-busy')).toBe('true');

      requests[0].flush('SUCCESS');
      await customerFixture.whenStable();
      customerFixture.detectChanges();

      expect(cart.items().map((item) => item.apiDetails?.cartId)).not.toContain('70');
      expect(cart.items().map((item) => item.apiDetails?.cartId)).toContain('71');
      expect(customerRoot.querySelectorAll('.cart-items .cart-item')).toHaveLength(2);
      expect(cart.count()).toBe(countBefore - 2);
      expect(TestBed.inject(ToastService).current()?.type).toBe('success');
      customerFixture.destroy();
    });

    it('keeps the row and shows an error toast when the API fails', async () => {
      const { customerFixture, customerRoot } = await openCustomerCart([cartRow()]);
      const button = removeButtonOf(customerRoot, 'Head Set');

      button.click();
      deleteRequests()[0].flush({ message: 'Cart row could not be deleted' }, { status: 500, statusText: 'Server Error' });
      await customerFixture.whenStable();
      customerFixture.detectChanges();

      expect(customerRoot.querySelectorAll('.cart-items .cart-item')).toHaveLength(2);
      expect(button.disabled).toBe(false);
      expect(TestBed.inject(ToastService).current()).toEqual({
        type: 'error',
        message: 'Cart row could not be deleted',
      });
      customerFixture.destroy();
    });

    it('treats a 2xx response that reports failure as an error and keeps the row', async () => {
      const { customerFixture, customerRoot } = await openCustomerCart([cartRow()]);

      removeButtonOf(customerRoot, 'Head Set').click();
      deleteRequests()[0].flush(JSON.stringify({ status: 'FAILURE', message: 'Row not found' }));
      await customerFixture.whenStable();
      customerFixture.detectChanges();

      expect(customerRoot.querySelectorAll('.cart-items .cart-item')).toHaveLength(2);
      expect(TestBed.inject(ToastService).current()).toEqual({ type: 'error', message: 'Row not found' });
      customerFixture.destroy();
    });

    it('blocks Save for later and quantity changes on a row while its delete is in flight', async () => {
      const { customerFixture, customerRoot } = await openCustomerCart([cartRow()]);
      const row = Array.from(customerRoot.querySelectorAll('.cart-items .cart-item'))
        .find((article) => article.querySelector('h2')?.textContent?.includes('Head Set'))!;

      removeButtonOf(customerRoot, 'Head Set').click();
      customerFixture.detectChanges();

      const buttons = Array.from(row.querySelectorAll<HTMLButtonElement>('button'));
      expect(buttons.every((button) => button.disabled)).toBe(true);
      deleteRequests()[0].flush('SUCCESS');
      await customerFixture.whenStable();
      customerFixture.destroy();
    });
  });

  // CHANGED (new): a guest's cart (rows added without signing in), and moving it into their cart after Login.
  describe('guest cart', () => {
    /** A guest's row of Wireless Mouse (product 5), variant 32 "Brown", in `size` (none: null): ₹899, 3 in stock. */
    function guestRow(size: { id: number; name: string } | null, quantity = 1): CartItem {
      return {
        product: {
          id: '5', name: 'Wireless Mouse', description: '', price: 899, currency: 'INR', imageUrl: '', category: '',
          inStock: true, stockLeft: 3,
        },
        quantity,
        guest: {
          variantId: 32, sellerId: 44, sizeId: size?.id ?? null, unitPrice: 899, addedAt: 1,
          variant: { id: '32', name: 'Brown', color: 'Brown', ...(size ? { size: size.name, sizeId: size.id } : {}) },
        },
      };
    }
    const rowWith = (container: HTMLElement, label: string): HTMLElement =>
      Array.from(container.querySelectorAll<HTMLElement>('.cart-items .cart-item'))
        .find((article) => article.textContent?.includes(label))!;
    const actionOf = (row: HTMLElement, label: string): HTMLButtonElement =>
      Array.from(row.querySelectorAll<HTMLButtonElement>('.cart-item__actions button'))
        .find((button) => button.textContent?.includes(label))!;
    const movedRow = (overrides: Record<string, unknown> = {}): Record<string, unknown> =>
      cartRow({
        CART_ID: 80, PRODUCT_ID: 5, SELLER_ID: 44, PRODUCT_NAME: 'Wireless Mouse', CART_QUANTITY: 2, UNIT_PRICE: '899.00',
        TOTAL_AMOUNT: '1798.00', PRODUCT_VARIANT_ID: 32, VARIANT_ID: 32, SIZE_ID: 2, SIZE_NAME: 'M', ...overrides,
      });

    it('shows a guest\'s rows with their size, and changes or removes only that row, without a request', async () => {
      cart.addGuestItem(guestRow({ id: 2, name: 'M' }));
      cart.addGuestItem(guestRow({ id: 3, name: 'L' }));
      await fixture.whenStable();
      fixture.detectChanges();
      expect(root.querySelectorAll('.cart-items .cart-item')).toHaveLength(3);
      expect(rowWith(root, 'Size: M').querySelector('.cart-item__variant')?.textContent?.replace(/\s+/g, ' ').trim())
        .toBe('Brown Brown Size: M');

      await click(rowWith(root, 'Size: M').querySelector('.quantity-control button:last-child'));
      fixture.detectChanges();
      await click(actionOf(rowWith(root, 'Size: L'), 'Remove'));
      fixture.detectChanges();

      expect(cart.guestItems().map((row) => [row.guest?.sizeId, row.quantity])).toEqual([[2, 2]]);
      expect(root.querySelectorAll('.cart-items .cart-item')).toHaveLength(2);
      expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.guestCart) ?? '[]')).toHaveLength(1);
      // The local row of product 4 is untouched.
      expect(cart.items().find((row) => row.product.id === '4')?.quantity).toBe(1);
    });

    it('sends a guest to Login from Proceed to Checkout, back to the cart to continue', async () => {
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      cart.addGuestItem(guestRow({ id: 2, name: 'M' }));
      await fixture.whenStable();
      fixture.detectChanges();

      await click(root.querySelector('.cart-checkout-action button'));

      expect(navigate).toHaveBeenCalledTimes(1);
      expect(navigate).toHaveBeenCalledWith([APP_ROUTES.login], { queryParams: { returnUrl: '/cart?checkout=1' } });
      expect(cart.guestItems()).toHaveLength(1);
    });

    it('moves a guest\'s rows into the customer\'s cart after Login, then continues to checkout', async () => {
      cart.addGuestItem(guestRow({ id: 2, name: 'M' }, 2));
      await TestBed.inject(Router).navigateByUrl('/?checkout=1');
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      signInCustomer();
      const customerFixture = TestBed.createComponent(Cart);
      customerFixture.detectChanges();

      // The ?checkout=1 leaves the URL at once.
      expect(navigate).toHaveBeenCalledWith([], expect.objectContaining({ queryParams: { checkout: null }, replaceUrl: true }));
      answerWishlistSync();
      http.expectOne((req) => req.url.endsWith('/shopping_cart/get')).flush({ success: true, data: [cartRow()] });
      const insert = http.expectOne((req) => req.url.endsWith('/shopping_cart/insert'));
      expect(insert.request.body).toEqual({
        PRODUCT_ID: 5, SELLER_ID: 44, PRODUCT_VARIANT_ID: 32, SIZE: 2, QUANTITY: 2, UNIT_PRICE: 899,
        DISCOUNT: 0, TAX: 0, TOTAL_AMOUNT: 1798, CUSTOMER_ID, CREATED_BY: USER_ID,
      });
      insert.flush('Shopping cart item added successfully');
      http.expectOne((req) => req.url.endsWith('/shopping_cart/get')).flush({ success: true, data: [cartRow(), movedRow()] });
      answerStatusLookups();
      await customerFixture.whenStable();
      customerFixture.detectChanges();

      expect(cart.guestItems()).toEqual([]);
      expect(cart.items().map((row) => row.apiDetails?.cartId).filter(Boolean)).toEqual(['70', '80']);
      expect(TestBed.inject(ToastService).current()).toEqual({
        type: 'success', message: 'The items you added before signing in are in your cart.',
      });
      expect(navigate).toHaveBeenLastCalledWith([APP_ROUTES.deliveryAddress]);
      customerFixture.destroy();
    });

    it('does not add a row the customer\'s cart already has, and says so', async () => {
      cart.addGuestItem(guestRow({ id: 2, name: 'M' }));
      signInCustomer();
      const customerFixture = TestBed.createComponent(Cart);
      customerFixture.detectChanges();
      answerWishlistSync();
      http.expectOne((req) => req.url.endsWith('/shopping_cart/get')).flush({ success: true, data: [movedRow({ CART_QUANTITY: 1 })] });
      http.expectNone((req) => req.url.endsWith('/shopping_cart/insert'));
      http.expectOne((req) => req.url.endsWith('/shopping_cart/get')).flush({ success: true, data: [movedRow({ CART_QUANTITY: 1 })] });
      answerStatusLookups();
      await customerFixture.whenStable();

      expect(cart.guestItems()).toEqual([]);
      expect(cart.items().filter((row) => row.product.id === '5')).toHaveLength(1);
      expect(TestBed.inject(ToastService).current()?.message).toBe(
        'The items you added before signing in are in your cart. Wireless Mouse was already in your cart.',
      );
      customerFixture.destroy();
    });

    it('keeps a row that could not be moved, stays on the cart, and moves it on Proceed to Checkout', async () => {
      cart.addGuestItem(guestRow({ id: 2, name: 'M' }));
      await TestBed.inject(Router).navigateByUrl('/?checkout=1');
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      signInCustomer();
      const customerFixture = TestBed.createComponent(Cart);
      customerFixture.detectChanges();
      answerWishlistSync();
      http.expectOne((req) => req.url.endsWith('/shopping_cart/get')).flush({ success: true, data: [] });
      http.expectOne((req) => req.url.endsWith('/shopping_cart/insert'))
        .flush({ message: 'Seller not found' }, { status: 500, statusText: 'Server Error' });
      http.expectOne((req) => req.url.endsWith('/shopping_cart/get')).flush({ success: true, data: [] });
      await customerFixture.whenStable();
      customerFixture.detectChanges();

      const customerRoot = customerFixture.nativeElement as HTMLElement;
      expect(TestBed.inject(ToastService).current()).toEqual({
        type: 'error', message: 'Wireless Mouse could not be added to your cart. Seller not found',
      });
      expect(navigate).not.toHaveBeenCalledWith([APP_ROUTES.deliveryAddress]);
      expect(cart.guestItems()).toHaveLength(1);
      expect(rowWith(customerRoot, 'Size: M')).toBeDefined();

      await click(customerRoot.querySelector('.cart-checkout-action button'));
      http.expectOne((req) => req.url.endsWith('/shopping_cart/get')).flush({ success: true, data: [] });
      http.expectOne((req) => req.url.endsWith('/shopping_cart/insert')).flush('Shopping cart item added successfully');
      http.expectOne((req) => req.url.endsWith('/shopping_cart/get')).flush({ success: true, data: [movedRow({ CART_QUANTITY: 1 })] });
      answerStatusLookups();
      await customerFixture.whenStable();

      expect(cart.guestItems()).toEqual([]);
      expect(navigate).toHaveBeenLastCalledWith([APP_ROUTES.deliveryAddress]);
      customerFixture.destroy();
    });
  });
});
