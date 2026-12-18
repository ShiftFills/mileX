// CHANGED: the Wishlist page with the wishlist APIs (GET wishlist/get, POST wishlist/manage) for a signed-in customer
// (it used move_to_cart/get, move_to_cart/update and shopping_cart/delete), and the device wishlist (guest).
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { AuthService } from '@core/services/auth.service';
import { CartService } from '@core/services/cart.service';
import { ToastService } from '@core/services/toast.service';
import { WishlistService } from '@core/services/wishlist.service';
import { Wishlist } from './wishlist';

const USER_ID = 3;
const CUSTOMER_ID = 1;
// CHANGED: LIMIT 5, the page size since 26aaf17 (it was 10).
const WISHLIST_URL = (offset = 0): string => `/api/wishlist/get?LIMIT=5&OFFSET=${offset}`;
const MANAGE_URL = '/api/wishlist/manage';
const INSERT_URL = '/api/shopping_cart/insert';
const CART_URL = `/api/shopping_cart/get?CUSTOMER_ID=${CUSTOMER_ID}`;
const variantUrl = (id: number): string => `/api/product_variant/get?PRODUCT_ID=${id}&VARIANT_ID=-1&LIMIT=10&OFFSET=0`;
const BRANDS_URL = '/api/brand_management/get?BRAND_ID=-1';

function tokenWithClaims(claims: Record<string, unknown>): string {
  return `header.${btoa(JSON.stringify(claims)).replace(/=/g, '')}.signature`;
}

/**
 * A wishlist/get row, shaped like the sample response: by default the Leather Wallet (product 3) saved as variant 9,
 * with the product's SELLING_PRICE / PRICE (MRP), stock, seller and S3 image.
 */
function wishlistRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    WISHLIST_ID: 3, CUSTOMER_ID, PRODUCT_ID: 3, PRODUCT_VARIANT_ID: 9, CREATED_AT: '2026-11-19T10:31:27.000Z',
    PRODUCT_NAME: 'Leather Wallet', PRODUCT_CODE_SKU: 'SKU0003', CATEGORY_ID: 1, SUB_CATEGORY_ID: 2, BRAND_ID: 2,
    PRODUCT_IMAGE: 'products/wallet.png', PRODUCT_DESCRIPTION: 'Leather wallet', TAX_RATE: '18.00',
    SELLING_PRICE: '899.00', PRICE: '1299.00', DISCOUNT: '0.00', STOCK_QUANTITY: 20, MINIMUM_ORDER_QUANTITY: 1,
    MAXIMUM_ORDER_QUANTITY: 4, SELLER_ID: 6, IS_ACTIVE: 'ACTIVE', MATCHED_VARIANT_ID: 9,
    ...overrides,
  };
}

/** The saved Travel Mug (product 4, variant 12): out of stock, and without variant details in product_variant/get. */
const MUG_ROW = {
  WISHLIST_ID: 4, PRODUCT_ID: 4, PRODUCT_VARIANT_ID: 12, MATCHED_VARIANT_ID: 12, PRODUCT_NAME: 'Travel Mug',
  PRODUCT_CODE_SKU: 'SKU0004', BRAND_ID: 3, CATEGORY_ID: 2, PRODUCT_IMAGE: null, SELLING_PRICE: '450.00',
  PRICE: '500.00', STOCK_QUANTITY: 0, SELLER_ID: 7,
};

/** The Leather Wallet saved as the main product (no variant): MATCHED_VARIANT_ID 9 must not make it variant 9. */
// CHANGED (new)
const MAIN_ROW = { PRODUCT_VARIANT_ID: null, MATCHED_VARIANT_ID: 9 };

const wishlistResponse = (data: unknown[]) => ({ status: true, message: 'WISHLIST DETAILS FETCHED SUCCESSFULLY', data });
const managed = (productId: number, variantId: number | null, action: 'ADD' | 'REMOVE') => ({
  status: true,
  message: action === 'ADD' ? 'ADDED TO WISHLIST' : 'REMOVED FROM WISHLIST',
  data: { CUSTOMER_ID, PRODUCT_ID: productId, PRODUCT_VARIANT_ID: variantId },
});

/** The price row of a card, its parts (selling price, struck MRP, "% OFF") joined by spaces. */
const priceRow = (card: HTMLElement): string =>
  Array.from(card.querySelectorAll('.product-card__price > *'), (part) => (part.textContent ?? '').trim()).join(' ');

/** product_variant/get rows of product 3: the saved variant 9 (with its own image) and variant 10 (out of stock). */
// CHANGED: variant 9 also has its size ID (SIZE 2, the sizes/get SIZE_ID of "M"), which Move to Cart sends as SIZE.
const PRODUCT_3_VARIANTS = [
  {
    VARIANT_ID: 9, VARIANT_NAME: 'Classic', PRODUCT_ID: 3, SELLER_ID: 6, PRICE: '949.00', STOCK_QUANTITY: 5,
    COLOUR_NAME: 'Brown', SIZE: 2, SIZE_NAME: 'M', MATERIAL_NAME: null, VARIANT_IMAGE: 'variants/brown.png', STATUS: 'ACTIVE',
  },
  {
    VARIANT_ID: 10, VARIANT_NAME: 'Slim', PRODUCT_ID: 3, SELLER_ID: 6, PRICE: '899.00', STOCK_QUANTITY: 0,
    COLOUR_NAME: 'Black', SIZE_NAME: null, MATERIAL_NAME: null, VARIANT_IMAGE: null, STATUS: 'ACTIVE',
  },
];

describe('Wishlist', () => {
  let fixture: ComponentFixture<Wishlist>;
  let http: HttpTestingController;
  let toast: ToastService;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const text = (element: Element | null | undefined = root()): string =>
    (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const cards = (): HTMLElement[] => Array.from(root().querySelectorAll('app-product-card'));
  const moveButton = (card: HTMLElement): HTMLButtonElement => card.querySelector('.product-card__add button')!;
  const removeButton = (card: HTMLElement): HTMLButtonElement => card.querySelector('.product-card__wishlist button')!;
  const settle = async (): Promise<void> => {
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const ignoreImages = (): void => {
    http.match((request) => request.url.includes('/s3/images/'));
  };

  function signInCustomer(): void {
    TestBed.inject(AuthService).setSession(
      { id: String(USER_ID), email: '', firstName: 'pooja123', lastName: '', userType: 'CUSTOMER' },
      tokenWithClaims({ USER_ID, CUSTOMER_ID }),
    );
  }

  /** Answers what a page asks besides wishlist/get: the brand names and product_variant/get per new product. */
  function flushDetails(ids: number[], { brands = true } = {}): void {
    if (brands) {
      http.expectOne(BRANDS_URL).flush({
        status: 'SUCCESS',
        data: [{ BRAND_ID: 2, BRAND_NAME: 'Hidesign' }, { BRAND_ID: 3, BRAND_NAME: 'Milton' }, { BRAND_ID: 4, BRAND_NAME: 'boAt' }],
      });
    }
    for (const id of ids) {
      http.expectOne(variantUrl(id)).flush({ status: 'SUCCESS', data: id === 3 ? PRODUCT_3_VARIANTS : [] });
    }
  }

  /** Opens the page as a customer and answers the catalog (device wishlist) and the first wishlist/get page. */
  // CHANGED: and the customer's cart (empty), which CartService reads when the session starts.
  async function openAsCustomer(rows: unknown[]): Promise<void> {
    signInCustomer();
    fixture = TestBed.createComponent(Wishlist);
    fixture.detectChanges();
    http.expectOne('/api/products/get?STATUS=ACTIVE').flush({ status: 'SUCCESS', data: [] });
    http.expectOne(WISHLIST_URL()).flush(wishlistResponse(rows));
    await settle();
    http.expectOne(CART_URL).flush({ success: true, data: [] });
  }

  beforeEach(async () => {
    localStorage.clear();
    // CHANGED: the session is tab-scoped (sessionStorage), so a test's sign-in must not reach the next test (a signed-in
    // session now also reads the cart).
    sessionStorage.clear();
    await TestBed.configureTestingModule({
      imports: [Wishlist],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    toast = TestBed.inject(ToastService);
  });

  afterEach(() => {
    toast.dismiss();
    http.verify();
    localStorage.clear();
  });

  // CHANGED: a saved variant shows its own price (as the Product View does when it is selected), not the product's.
  it('shows each item with the row\'s name and SKU, its brand, and its saved variant with that variant\'s price', async () => {
    await openAsCustomer([wishlistRow(), wishlistRow(MUG_ROW)]);
    expect(root().querySelector('[role="status"]')?.textContent).toContain('Loading your wishlist');
    flushDetails([3, 4]);
    await settle();

    const [wallet, mug] = cards();
    expect(cards()).toHaveLength(2);
    expect(text(wallet.querySelector('h2'))).toBe('Leather Wallet');
    expect(text(wallet)).toContain('Brand: Hidesign');
    expect(text(wallet)).toContain('Classic · Brown / M');
    // The variant has no SKU of its own: the product's.
    expect(text(wallet)).toContain('SKU: SKU0003');
    // Variant 9's PRICE, with no struck MRP or "% OFF" (the product's ₹899 / ₹1,299 / 31% OFF are not its prices).
    expect(priceRow(wallet)).toBe('₹949');
    expect(wallet.querySelector('.product-card--unavailable')).toBeNull();
    expect(moveButton(wallet).textContent).toContain('Move to Cart');
    expect(moveButton(wallet).disabled).toBe(false);
    expect(wallet.querySelector('a')?.getAttribute('href')).toBe('/products/3');

    // STOCK_QUANTITY 0 and no variant details: out of stock, from the row alone.
    expect(text(mug.querySelector('h2'))).toBe('Travel Mug');
    expect(text(mug)).toContain('Brand: Milton');
    expect(text(mug)).toContain('SKU: SKU0004');
    expect(text(mug)).toContain('Out of stock');
    expect(priceRow(mug)).toBe('₹450 ₹500 10% OFF');
    expect(moveButton(mug).disabled).toBe(true);

    // The saved variant's own S3 image is shown instead of the product's.
    http.expectNone((request) => request.url.endsWith('/s3/images/products/wallet.png'));
    http.expectOne((request) => request.url.endsWith('/s3/images/variants/brown.png')).flush({
      success: true, imageKey: 'variants/brown.png', imageUrl: 'https://bucket.s3.amazonaws.com/variants/brown.png?sig=1', expiresIn: 3600,
    });
    await settle();
    expect(wallet.querySelector('img')?.getAttribute('src')).toBe('https://bucket.s3.amazonaws.com/variants/brown.png?sig=1');
  });

  it('shows the sample wishlist/get row with its name, SKU, legacy image and listing offer', async () => {
    await openAsCustomer([
      wishlistRow({
        PRODUCT_ID: 19, PRODUCT_VARIANT_ID: 31, MATCHED_VARIANT_ID: 31, PRODUCT_NAME: 'Ear Buds', PRODUCT_CODE_SKU: 'SKU0019',
        BRAND_ID: 4, PRODUCT_IMAGE: 'uploads/products/earbuds.png', SELLING_PRICE: '3000.00', PRICE: '4000.00',
        STOCK_QUANTITY: 67, SELLER_ID: 55,
      }),
    ]);
    flushDetails([19]);
    await settle();
    const [earBuds] = cards();

    expect(text(earBuds.querySelector('h2'))).toBe('Ear Buds');
    expect(text(earBuds)).toContain('Brand: boAt');
    expect(text(earBuds)).toContain('SKU: SKU0019');
    // round((4000 − 3000) ÷ 4000 × 100) = 25% OFF.
    expect(priceRow(earBuds)).toBe('₹3,000 ₹4,000 25% OFF');
    expect(earBuds.querySelector('img')?.getAttribute('src')).toBe('/uploads/products/earbuds.png');
    expect(moveButton(earBuds).disabled).toBe(false);
  });

  it('shows two saved variants of one product as two items, with one product_variant/get request', async () => {
    await openAsCustomer([wishlistRow(), wishlistRow({ WISHLIST_ID: 5, PRODUCT_VARIANT_ID: 10, MATCHED_VARIANT_ID: 10 })]);
    flushDetails([3]);
    await settle();
    ignoreImages();

    const [classic, slim] = cards();
    expect(cards()).toHaveLength(2);
    expect(text(classic)).toContain('Classic · Brown / M');
    expect(text(slim)).toContain('Slim · Black');
    // Variant 10 has no stock: out of stock, although the product has.
    expect(text(slim)).toContain('Out of stock');
    expect(moveButton(slim).disabled).toBe(true);
    expect(moveButton(classic).disabled).toBe(false);
  });

  it('shows an inactive product, or an inactive variant, as no longer available', async () => {
    await openAsCustomer([wishlistRow({ IS_ACTIVE: 'INACTIVE' }), wishlistRow({ PRODUCT_ID: 4, PRODUCT_VARIANT_ID: 12 })]);
    http.expectOne(BRANDS_URL).flush({ status: 'SUCCESS', data: [] });
    http.expectOne(variantUrl(3)).flush({ status: 'SUCCESS', data: [] });
    http.expectOne(variantUrl(4)).flush({
      status: 'SUCCESS',
      data: [{ ...PRODUCT_3_VARIANTS[0], VARIANT_ID: 12, PRODUCT_ID: 4, VARIANT_IMAGE: null, STATUS: 'INACTIVE' }],
    });
    await settle();
    ignoreImages();
    const [product, variant] = cards();

    expect(text(product)).toContain('This product is no longer available.');
    expect(text(variant)).toContain('This variant is no longer available.');
    for (const card of cards()) {
      expect(card.querySelector('.product-card--unavailable')).not.toBeNull();
      expect(card.querySelector('a')).toBeNull();
      expect(moveButton(card).disabled).toBe(true);
      // They can still be removed.
      expect(removeButton(card).disabled).toBe(false);
    }
  });

  it('shows an item from its row when its variant details cannot be loaded', async () => {
    await openAsCustomer([wishlistRow()]);
    http.expectOne(BRANDS_URL).flush({ status: 'SUCCESS', data: [] });
    http.expectOne(variantUrl(3)).flush('Server error', { status: 500, statusText: 'Server Error' });
    await settle();
    ignoreImages();
    const [wallet] = cards();

    expect(text(wallet.querySelector('h2'))).toBe('Leather Wallet');
    expect(priceRow(wallet)).toBe('₹899 ₹1,299 31% OFF');
    expect(text(wallet)).not.toContain('Classic');
    expect(moveButton(wallet).disabled).toBe(false);
  });

  // CHANGED (new): the main product saved without a variant (PRODUCT_VARIANT_ID null).
  describe('the main product (saved without a variant)', () => {
    /** The product image's S3 request, answered with a signed URL. */
    function flushImage(key: string): void {
      http.expectOne((request) => request.url.endsWith(`/s3/images/${key}`)).flush({
        success: true, imageKey: key, imageUrl: `https://bucket.s3.amazonaws.com/${key}?sig=1`, expiresIn: 3600,
      });
    }

    it('shows the row\'s own image, prices, SKU and stock with no variant details, and reads no variants', async () => {
      await openAsCustomer([wishlistRow(MAIN_ROW)]);
      // The brand names only: no product_variant/get for the main product.
      flushDetails([]);
      await settle();
      const [wallet] = cards();

      expect(text(wallet.querySelector('h2'))).toBe('Leather Wallet');
      expect(text(wallet)).toContain('Brand: Hidesign');
      expect(text(wallet)).toContain('SKU: SKU0003');
      expect(text(wallet)).not.toContain('Classic');
      expect(text(wallet)).not.toContain('Brown');
      expect(priceRow(wallet)).toBe('₹899 ₹1,299 31% OFF');
      expect(moveButton(wallet).disabled).toBe(false);
      // PRODUCT_IMAGE, not the image of variant 9 (MATCHED_VARIANT_ID).
      http.expectNone((request) => request.url.endsWith('/s3/images/variants/brown.png'));
      flushImage('products/wallet.png');
      await settle();
      expect(wallet.querySelector('img')?.getAttribute('src')).toBe('https://bucket.s3.amazonaws.com/products/wallet.png?sig=1');
    });

    it('lists the main product apart from the product\'s saved variants, each with its own image and details', async () => {
      await openAsCustomer([
        wishlistRow(MAIN_ROW),
        wishlistRow({ WISHLIST_ID: 5 }),
        wishlistRow({ WISHLIST_ID: 6, PRODUCT_VARIANT_ID: 10, MATCHED_VARIANT_ID: 10 }),
      ]);
      // Slim has a SKU of its own; Classic has none.
      http.expectOne(BRANDS_URL).flush({ status: 'SUCCESS', data: [{ BRAND_ID: 2, BRAND_NAME: 'Hidesign' }] });
      http.expectOne(variantUrl(3)).flush({
        status: 'SUCCESS', data: [PRODUCT_3_VARIANTS[0], { ...PRODUCT_3_VARIANTS[1], SKU: 'SKU0003-SLIM' }],
      });
      await settle();
      const [main, classic, slim] = cards();

      expect(cards()).toHaveLength(3);
      expect(text(main)).not.toContain('Classic');
      expect(text(main)).not.toContain('Slim');
      expect(text(main)).toContain('SKU: SKU0003');
      expect(priceRow(main)).toBe('₹899 ₹1,299 31% OFF');
      expect(text(classic)).toContain('Classic · Brown / M');
      expect(text(classic)).toContain('SKU: SKU0003');
      expect(priceRow(classic)).toBe('₹949');
      expect(text(slim)).toContain('Slim · Black');
      expect(text(slim)).toContain('SKU: SKU0003-SLIM');
      expect(priceRow(slim)).toBe('₹899');
      // The main product uses its image; variants use only their own image or the empty-image placeholder.
      flushImage('products/wallet.png');
      flushImage('variants/brown.png');
      await settle();
      expect([main, classic, slim].map((card) => card.querySelector('img')?.getAttribute('src'))).toEqual([
        'https://bucket.s3.amazonaws.com/products/wallet.png?sig=1',
        'https://bucket.s3.amazonaws.com/variants/brown.png?sig=1',
        './images/latest-gadgets.svg',
      ]);
    });

    // CHANGED (new): the backend's multipart products/insert stores PRODUCT_IMAGE as "products/<id>/images/<file>" (as
    // dev's product 25, Full HD Webcam). s3/images answers 404 for that key, and as a path it became the broken URL
    // "/products/25/images/…", so the card showed its placeholder. products/get has the file's public IMAGE_URL.
    describe('a PRODUCT_IMAGE stored under the product\'s own S3 folder', () => {
      const PATH = 'products/25/images/a8a0813f.png';
      const IMAGE_URL = 'https://shiftfills.s3.ap-south-1.amazonaws.com/products/25/images/a8a0813f.png';
      const OTHER_URL = 'https://shiftfills.s3.ap-south-1.amazonaws.com/products/25/images/14f1cee6.png';
      const PRODUCT_URL = '/api/products/get?PRODUCT_ID=25';
      const webcamRow = (overrides: Record<string, unknown> = {}) => wishlistRow({
        PRODUCT_ID: 25, PRODUCT_VARIANT_ID: null, MATCHED_VARIANT_ID: null, PRODUCT_NAME: 'Full HD Webcam',
        PRODUCT_CODE_SKU: 'SKU0025', PRODUCT_IMAGE: PATH, ...overrides,
      });
      /** products/get?PRODUCT_ID=25 as dev sends it: PRODUCT_IMAGE is the path of one of its IMAGES. */
      const productRecord = (images: unknown[]) => ({
        status: 'SUCCESS',
        data: [{
          PRODUCT_ID: 25, PRODUCT_NAME: 'Full HD Webcam', SELLING_PRICE: '1500.00', PRICE: '2000.00', STOCK_QUANTITY: 5,
          IS_ACTIVE: 'ACTIVE', PRODUCT_IMAGE: PATH, IMAGES: images, VARIANTS: [],
        }],
      });
      const imageOf = (card: HTMLElement): string | null | undefined => card.querySelector('img')?.getAttribute('src');
      const noImageRequests = (): void => http.expectNone((request) => request.url.includes('/s3/images/'));

      it('shows the IMAGE_URL that products/get gives for that path, and asks s3/images for nothing', async () => {
        await openAsCustomer([webcamRow()]);
        flushDetails([]);
        http.expectOne(PRODUCT_URL).flush(productRecord([
          { PRODUCT_IMAGE_ID: 37, IMAGE_PATH: 'products/25/images/14f1cee6.png', IMAGE_URL: OTHER_URL },
          { PRODUCT_IMAGE_ID: 38, IMAGE_PATH: PATH, IMAGE_URL: IMAGE_URL },
        ]));
        await settle();
        const [webcam] = cards();

        expect(text(webcam.querySelector('h2'))).toBe('Full HD Webcam');
        expect(imageOf(webcam)).toBe(IMAGE_URL);
        noImageRequests();
      });

      it('shows the product listing\'s image when no IMAGES entry has that path', async () => {
        await openAsCustomer([webcamRow()]);
        flushDetails([]);
        http.expectOne(PRODUCT_URL).flush(productRecord([
          { PRODUCT_IMAGE_ID: 39, IMAGE_PATH: 'products/25/images/14f1cee6.png', IMAGE_URL: OTHER_URL },
        ]));
        await settle();

        expect(imageOf(cards()[0])).toBe(OTHER_URL);
      });

      it.each([
        ['products/get has no image for it', (request: { flush(body: unknown, options?: object): void }) =>
          request.flush(productRecord([]))],
        ['products/get fails', (request: { flush(body: unknown, options?: object): void }) =>
          request.flush('Server error', { status: 500, statusText: 'Server Error' })],
      ])('shows the empty-image placeholder, never a broken image URL, when %s', async (_case, answer) => {
        await openAsCustomer([webcamRow()]);
        flushDetails([]);
        answer(http.expectOne(PRODUCT_URL));
        await settle();
        const [webcam] = cards();

        expect(webcam.querySelector('img')).toBeNull();
        expect(webcam.querySelector('.product-card__placeholder:not(.is-loading)')).not.toBeNull();
        expect(text(webcam.querySelector('h2'))).toBe('Full HD Webcam');
        noImageRequests();
      });

      it('reads products/get once per product while the page is open, and never for a saved variant', async () => {
        // The webcam's main product, and a saved variant of a product whose variant details are not found.
        await openAsCustomer([webcamRow(), webcamRow({ WISHLIST_ID: 7, PRODUCT_ID: 26, PRODUCT_VARIANT_ID: 40 })]);
        flushDetails([26]);
        http.expectOne(PRODUCT_URL).flush(productRecord([{ PRODUCT_IMAGE_ID: 38, IMAGE_PATH: PATH, IMAGE_URL }]));
        await settle();
        const [webcam, variant] = cards();

        expect(imageOf(webcam)).toBe(IMAGE_URL);
        // A variant card never gets the product's image: without its variant's details, the placeholder.
        expect(variant.querySelector('img')).toBeNull();
        http.expectNone('/api/products/get?PRODUCT_ID=26');

        removeButton(variant).click();
        await settle();
        http.expectOne(MANAGE_URL).flush(managed(26, 40, 'REMOVE'));
        await settle();
        http.expectOne(WISHLIST_URL()).flush(wishlistResponse([webcamRow()]));
        await settle();

        // The page read again: the webcam's image is known, so no second products/get.
        http.expectNone(PRODUCT_URL);
        expect(imageOf(cards()[0])).toBe(IMAGE_URL);
      });
    });

    // CHANGED (new): a product without variants broke the whole page ("without a valid product or variant ID").
    it('shows products without variants and with variants together, each linking to its page and removable', async () => {
      // The Travel Mug has no variants at all; its row names none with 0.
      const mug = { ...MUG_ROW, PRODUCT_VARIANT_ID: 0, MATCHED_VARIANT_ID: null, STOCK_QUANTITY: 8 };
      await openAsCustomer([wishlistRow(mug), wishlistRow(MAIN_ROW), wishlistRow({ WISHLIST_ID: 5 })]);
      // product_variant/get only for the wallet, whose variant 9 is saved.
      flushDetails([3]);
      await settle();
      ignoreImages();
      const [mugCard, walletMain, walletClassic] = cards();

      expect(cards()).toHaveLength(3);
      expect(text(root())).not.toContain('without a valid');
      expect(text(mugCard.querySelector('h2'))).toBe('Travel Mug');
      expect(Array.from(mugCard.querySelectorAll('.product-card__detail'), (line) => text(line))).toEqual([
        'Brand: Milton', 'SKU: SKU0004',
      ]);
      expect(priceRow(mugCard)).toBe('₹450 ₹500 10% OFF');
      expect(moveButton(mugCard).disabled).toBe(false);
      expect(Array.from(walletMain.querySelectorAll('.product-card__detail'), (line) => text(line))).toEqual([
        'Brand: Hidesign', 'SKU: SKU0003',
      ]);
      expect(text(walletClassic)).toContain('Classic · Brown / M');
      expect([mugCard, walletMain, walletClassic].map((card) => card.querySelector('a')?.getAttribute('href'))).toEqual([
        '/products/4', '/products/3', '/products/3',
      ]);

      removeButton(mugCard).click();
      await settle();
      const remove = http.expectOne(MANAGE_URL);
      expect(remove.request.body).toEqual({ PRODUCT_ID: 4, PRODUCT_VARIANT_ID: null, ACTION: 'REMOVE' });
      remove.flush(managed(4, null, 'REMOVE'));
      await settle();
      expect(cards()).toHaveLength(2);
      http.expectOne(WISHLIST_URL()).flush(wishlistResponse([wishlistRow(MAIN_ROW), wishlistRow({ WISHLIST_ID: 5 })]));
      await settle();
      expect(cards()).toHaveLength(2);
    });

    it('removes the main product with PRODUCT_VARIANT_ID null, leaving its saved variant', async () => {
      await openAsCustomer([wishlistRow(MAIN_ROW), wishlistRow({ WISHLIST_ID: 5 })]);
      flushDetails([3]);
      await settle();
      ignoreImages();

      removeButton(cards()[0]).click();
      await settle();
      const remove = http.expectOne(MANAGE_URL);
      expect(remove.request.body).toEqual({ PRODUCT_ID: 3, PRODUCT_VARIANT_ID: null, ACTION: 'REMOVE' });
      remove.flush(managed(3, null, 'REMOVE'));
      await settle();

      expect(cards()).toHaveLength(1);
      expect(text(cards()[0])).toContain('Classic');
      http.expectOne(WISHLIST_URL()).flush(wishlistResponse([wishlistRow({ WISHLIST_ID: 5 })]));
      await settle();
      const wishlist = TestBed.inject(WishlistService);
      expect(wishlist.has({ id: '3' })).toBe(false);
      expect(wishlist.has({ id: '3' }, 9)).toBe(true);
    });
  });

  describe('Remove', () => {
    it('sends POST wishlist/manage REMOVE with the item\'s PRODUCT_ID and PRODUCT_VARIANT_ID, then drops the card', async () => {
      await openAsCustomer([wishlistRow(), wishlistRow({ WISHLIST_ID: 5, PRODUCT_VARIANT_ID: 10 })]);
      flushDetails([3]);
      await settle();
      ignoreImages();

      removeButton(cards()[1]).click();
      await settle();
      const remove = http.expectOne(MANAGE_URL);
      expect(remove.request.method).toBe('POST');
      // The variant of this card (10), not the other saved variant of the product.
      expect(remove.request.body).toEqual({ PRODUCT_ID: 3, PRODUCT_VARIANT_ID: 10, ACTION: 'REMOVE' });
      // While the request is in flight: a spinner on this heart, and every card's buttons disabled.
      expect(removeButton(cards()[1]).getAttribute('aria-busy')).toBe('true');
      expect(cards().every((card) => moveButton(card).disabled && removeButton(card).disabled)).toBe(true);
      remove.flush(managed(3, 10, 'REMOVE'));
      await settle();

      // Gone at once; the page is then read again to fill its place (no cart request).
      expect(cards()).toHaveLength(1);
      expect(text(cards()[0])).toContain('Classic');
      expect(toast.current()).toEqual({ type: 'success', message: 'Leather Wallet was removed from your wishlist.' });
      http.expectOne(WISHLIST_URL()).flush(wishlistResponse([wishlistRow()]));
      http.expectNone(CART_URL);
      await settle();
      expect(cards()).toHaveLength(1);
      // The hearts on other screens follow: variant 10 is no longer saved, variant 9 still is.
      const wishlist = TestBed.inject(WishlistService);
      expect(wishlist.has({ id: '3' }, 10)).toBe(false);
      expect(wishlist.has({ id: '3' }, 9)).toBe(true);
    });

    it('shows the empty wishlist after the last item is removed', async () => {
      await openAsCustomer([wishlistRow()]);
      flushDetails([3]);
      await settle();
      ignoreImages();

      removeButton(cards()[0]).click();
      await settle();
      http.expectOne(MANAGE_URL).flush(managed(3, 9, 'REMOVE'));
      http.expectOne(WISHLIST_URL()).flush(wishlistResponse([]));
      await settle();

      expect(cards()).toHaveLength(0);
      expect(text()).toContain('Your wishlist is empty');
    });

    it('keeps the card and shows the API error when the request fails', async () => {
      await openAsCustomer([wishlistRow()]);
      flushDetails([3]);
      await settle();
      ignoreImages();

      removeButton(cards()[0]).click();
      await settle();
      http.expectOne(MANAGE_URL).flush({ status: false, message: 'ITEM NOT FOUND IN WISHLIST' });
      await settle();

      http.expectNone((request) => request.url.endsWith('/wishlist/get'));
      expect(cards()).toHaveLength(1);
      expect(toast.current()).toEqual({ type: 'error', message: 'ITEM NOT FOUND IN WISHLIST' });
      expect(removeButton(cards()[0]).disabled).toBe(false);
      expect(TestBed.inject(WishlistService).has({ id: '3' }, 9)).toBe(true);
    });
  });

  // CHANGED: Move to Cart is shopping_cart/insert, then wishlist/manage REMOVE (it was PUT move_to_cart/update).
  describe('Move to Cart', () => {
    async function openWithWallet(): Promise<void> {
      await openAsCustomer([wishlistRow(), wishlistRow(MUG_ROW)]);
      flushDetails([3, 4]);
      await settle();
      ignoreImages();
    }

    /**
     * Answers the category list Move to Cart reads (once per page): the wallet's category 1 is "Fashion" (clothing, so
     * its size is sent) unless named otherwise; the mug's category 2 is "Kitchen".
     */
    // CHANGED (new): only clothing is moved with its size.
    async function flushCategories(walletCategory = 'Fashion'): Promise<void> {
      http.expectOne((request) => request.url.endsWith('/all_category/get')).flush({
        status: 'SUCCESS',
        data: [{ CATEGORY_ID: 1, CATEGORY_NAME: walletCategory }, { CATEGORY_ID: 2, CATEGORY_NAME: 'Kitchen' }],
      });
      await settle();
    }

    it('adds the item to the cart, removes it from the wishlist, then refreshes the wishlist and the cart', async () => {
      await openWithWallet();
      const cart = TestBed.inject(CartService);

      moveButton(cards()[0]).click();
      await settle();
      await flushCategories(); // CHANGED
      const insert = http.expectOne(INSERT_URL);
      // CHANGED: with SIZE, the saved variant's size ID.
      // CHANGED: at the variant's price shown on the card (949; it was the product's 899).
      expect(insert.request.body).toEqual({
        PRODUCT_ID: 3, SELLER_ID: 6, PRODUCT_VARIANT_ID: 9, SIZE: 2, QUANTITY: 1, UNIT_PRICE: 949, DISCOUNT: 0, TAX: 0,
        TOTAL_AMOUNT: 949, CUSTOMER_ID, CREATED_BY: USER_ID,
      });
      expect(moveButton(cards()[0]).getAttribute('aria-busy')).toBe('true');
      expect(cards().every((card) => moveButton(card).disabled && removeButton(card).disabled)).toBe(true);
      insert.flush('Shopping cart item added successfully');

      const remove = http.expectOne(MANAGE_URL);
      expect(remove.request.body).toEqual({ PRODUCT_ID: 3, PRODUCT_VARIANT_ID: 9, ACTION: 'REMOVE' });
      remove.flush(managed(3, 9, 'REMOVE'));
      await settle();
      expect(cards()).toHaveLength(1);
      expect(toast.current()).toEqual({ type: 'success', message: 'Leather Wallet was moved to your cart.' });

      // The cart (header count) and the wishlist page are read again; products already seen make no new requests.
      http.expectOne(CART_URL).flush({
        success: true,
        data: [{ CART_ID: 80, PRODUCT_ID: 3, SELLER_ID: 6, CART_QUANTITY: 1, UNIT_PRICE: '899.00', CUSTOMER_ID, SAVE_FOR_LATER: 0, PRODUCT_NAME: 'Leather Wallet', VARIANT_ID: 9 }],
      });
      // The cart looks up whether the product now in it is still listed.
      http.expectOne('/api/products/get?PRODUCT_ID=3').flush({ status: 'SUCCESS', data: [] });
      http.expectOne(WISHLIST_URL()).flush(wishlistResponse([wishlistRow(MUG_ROW)]));
      await settle();

      expect(cards()).toHaveLength(1);
      expect(text(cards()[0].querySelector('h2'))).toBe('Travel Mug');
      expect(cart.count()).toBe(1);
    });

    it('keeps the item and shows the API error when the cart insert fails (nothing is removed)', async () => {
      await openWithWallet();

      moveButton(cards()[0]).click();
      await settle();
      await flushCategories(); // CHANGED
      http.expectOne(INSERT_URL).flush({ message: 'Product is out of stock' }, { status: 400, statusText: 'Bad Request' });
      await settle();

      http.expectNone(MANAGE_URL);
      expect(cards()).toHaveLength(2);
      expect(toast.current()).toEqual({ type: 'error', message: 'Product is out of stock' });
      expect(moveButton(cards()[0]).disabled).toBe(false);
    });

    it('says so when the item reached the cart but could not be removed from the wishlist', async () => {
      await openWithWallet();

      moveButton(cards()[0]).click();
      await settle();
      await flushCategories(); // CHANGED
      http.expectOne(INSERT_URL).flush('Shopping cart item added successfully');
      http.expectOne(MANAGE_URL).flush({ message: 'Server busy' }, { status: 503, statusText: 'Service Unavailable' });
      await settle();

      expect(cards()).toHaveLength(2);
      expect(toast.current()).toEqual({
        type: 'error', message: 'Leather Wallet was added to your cart, but is still in your wishlist. Server busy',
      });
      // The cart is read again, so the header count shows the new row.
      http.expectOne(CART_URL).flush({ success: true, data: [] });
    });

    // CHANGED (new)
    it('moves the main product with PRODUCT_VARIANT_ID null and SIZE null, then removes it with null', async () => {
      await openAsCustomer([wishlistRow(MAIN_ROW)]);
      flushDetails([]);
      await settle();
      ignoreImages();

      moveButton(cards()[0]).click();
      await settle();
      await flushCategories('Accessories');
      const insert = http.expectOne(INSERT_URL);
      expect(insert.request.body).toEqual({
        PRODUCT_ID: 3, SELLER_ID: 6, PRODUCT_VARIANT_ID: null, SIZE: null, QUANTITY: 1, UNIT_PRICE: 899, DISCOUNT: 0,
        TAX: 0, TOTAL_AMOUNT: 899, CUSTOMER_ID, CREATED_BY: USER_ID,
      });
      insert.flush('Shopping cart item added successfully');
      const remove = http.expectOne(MANAGE_URL);
      expect(remove.request.body).toEqual({ PRODUCT_ID: 3, PRODUCT_VARIANT_ID: null, ACTION: 'REMOVE' });
      remove.flush(managed(3, null, 'REMOVE'));
      await settle();

      http.expectOne(CART_URL).flush({ success: true, data: [] });
      http.expectOne(WISHLIST_URL()).flush(wishlistResponse([]));
      await settle();
      expect(text()).toContain('Your wishlist is empty');
    });

    // CHANGED (new)
    it('opens a clothing main product\'s page to choose its size, moving nothing and reading no variants', async () => {
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      await openAsCustomer([wishlistRow(MAIN_ROW)]);
      flushDetails([]);
      await settle();
      ignoreImages();

      moveButton(cards()[0]).click();
      await settle();
      await flushCategories();

      http.expectNone(INSERT_URL);
      http.expectNone((request) => request.url.includes('/product_variant/get'));
      expect(toast.current()).toEqual({ type: 'error', message: 'Please select a size for Leather Wallet.' });
      expect(navigate).toHaveBeenCalledWith(['/products', '3']);
    });

    it('does not offer Move to Cart for an out-of-stock item', async () => {
      await openWithWallet();

      expect(moveButton(cards()[1]).disabled).toBe(true);
      moveButton(cards()[1]).click();
      await settle();
      http.expectNone(INSERT_URL);
    });

    // CHANGED (new): SIZE for each kind of saved variant.
    describe('SIZE', () => {
      /** Opens the wallet with these product 3 variants (or a failed product_variant/get), then presses Move to Cart. */
      // CHANGED: with the wallet's category name ("Fashion": clothing).
      async function moveWallet(variants: Record<string, unknown>[] | 'error', walletCategory = 'Fashion'): Promise<void> {
        await openAsCustomer([wishlistRow()]);
        http.expectOne(BRANDS_URL).flush({ status: 'SUCCESS', data: [] });
        if (variants === 'error') {
          http.expectOne(variantUrl(3)).flush('Server error', { status: 500, statusText: 'Server Error' });
        } else {
          http.expectOne(variantUrl(3)).flush({ status: 'SUCCESS', data: variants });
        }
        await settle();
        ignoreImages();
        moveButton(cards()[0]).click();
        await settle();
        await flushCategories(walletCategory);
      }
      /** The insert body; the insert then fails, so nothing else is requested. */
      const insertBody = (): unknown => {
        const insert = http.expectOne(INSERT_URL);
        insert.flush({ message: 'Product is out of stock' }, { status: 400, statusText: 'Bad Request' });
        return insert.request.body;
      };

      // CHANGED: by the product's category (it sent the variant's size for any product).
      it('sends SIZE null for a product that is not clothing, even when its variant was saved with a size', async () => {
        await moveWallet(PRODUCT_3_VARIANTS, 'Accessories');

        expect(insertBody()).toMatchObject({ PRODUCT_VARIANT_ID: 9, SIZE: null });
      });

      // CHANGED (new)
      // CHANGED: its size is chosen on the product page (from Size Management's sizes), which opens.
      it('moves nothing when a clothing item\'s variant has no size, and opens its page to choose one', async () => {
        const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
        await moveWallet([{ ...PRODUCT_3_VARIANTS[0], SIZE: null, SIZE_NAME: null }]);

        http.expectNone(INSERT_URL);
        http.expectNone(MANAGE_URL);
        expect(toast.current()).toEqual({ type: 'error', message: 'Please select a size for Leather Wallet.' });
        expect(navigate).toHaveBeenCalledWith(['/products', '3']);
        expect(cards()).toHaveLength(1);
        expect(moveButton(cards()[0]).disabled).toBe(false);
      });

      it('reads the variants again when the page could not, and sends the saved variant\'s size', async () => {
        await moveWallet('error');

        http.expectNone(INSERT_URL);
        http.expectOne(variantUrl(3)).flush({ status: 'SUCCESS', data: PRODUCT_3_VARIANTS });
        expect(insertBody()).toMatchObject({ PRODUCT_VARIANT_ID: 9, SIZE: 2 });
      });

      it('moves nothing when the saved variant\'s size has no ID', async () => {
        await moveWallet([{ ...PRODUCT_3_VARIANTS[0], SIZE: null }]);
        // The page could not tell its SIZE, so the variants are read again before saying so.
        http.expectOne(variantUrl(3)).flush({ status: 'SUCCESS', data: [{ ...PRODUCT_3_VARIANTS[0], SIZE: null }] });
        await settle();

        http.expectNone(INSERT_URL);
        expect(toast.current()).toEqual({
          type: 'error', message: 'Leather Wallet cannot be moved to your cart right now. Size details are missing.',
        });
        expect(cards()).toHaveLength(1);
        expect(moveButton(cards()[0]).disabled).toBe(false);
      });
    });
  });

  // CHANGED: LIMIT 5 (it was 10).
  it('pages through the wishlist with LIMIT 5 and OFFSET', async () => {
    const firstPage = Array.from({ length: 5 }, (_, index) => wishlistRow({ WISHLIST_ID: 100 + index, PRODUCT_VARIANT_ID: 100 + index }));
    await openAsCustomer(firstPage);
    flushDetails([3]);
    await settle();
    ignoreImages();
    expect(cards()).toHaveLength(5);
    expect(text(root().querySelector('app-pagination'))).toContain('Showing 1–5 items on this page');

    (root().querySelector('app-pagination button[aria-label="Next page"]') as HTMLButtonElement).click();
    await settle();
    http.expectOne(WISHLIST_URL(5)).flush(wishlistResponse([
      wishlistRow({ WISHLIST_ID: 105, PRODUCT_VARIANT_ID: 105 }), wishlistRow({ WISHLIST_ID: 106, PRODUCT_VARIANT_ID: 106 }),
    ]));
    await settle();

    expect(cards()).toHaveLength(2);
    expect(text(root().querySelector('app-pagination'))).toContain('Showing 6–7 of 7 items');
  });

  it('shows the empty state, and the API error with Try again', async () => {
    await openAsCustomer([]);
    expect(text()).toContain('Your wishlist is empty');

    fixture.destroy();
    fixture = TestBed.createComponent(Wishlist);
    fixture.detectChanges();
    http.expectOne(WISHLIST_URL()).flush({ status: false, message: 'Unable to fetch wishlist' });
    await settle();
    expect(text(root().querySelector('[role="alert"]'))).toContain('Unable to fetch wishlist');

    (root().querySelector('.wishlist__retry') as HTMLButtonElement).click();
    await settle();
    http.expectOne(WISHLIST_URL()).flush(wishlistResponse([]));
    await settle();
    expect(text()).toContain('Your wishlist is empty');
  });

  // CHANGED: the device items' cards read the brand names (as the account's items do).
  it('keeps the device wishlist for a guest and never calls wishlist/get', async () => {
    localStorage.setItem('milex.wishlist', JSON.stringify(['3']));
    fixture = TestBed.createComponent(Wishlist);
    fixture.detectChanges();
    http.expectOne('/api/products/get?STATUS=ACTIVE').flush({
      status: 'SUCCESS',
      data: [{ PRODUCT_ID: 3, PRODUCT_NAME: 'Leather Wallet', SELLING_PRICE: '999.00', PRICE: '1299.00', STOCK_QUANTITY: 20, IS_ACTIVE: 'ACTIVE' }],
    });
    await settle();
    flushDetails([]);
    await settle();

    http.expectNone((request) => request.url.endsWith('/wishlist/get'));
    expect(cards()).toHaveLength(1);
    expect(text(cards()[0].querySelector('h2'))).toBe('Leather Wallet');
    expect(moveButton(cards()[0]).textContent).toContain('Add to Cart');
  });

  // CHANGED (new): a guest saves without signing in; the screen lists each saved item as an account's item is shown.
  describe('a guest\'s saved items (this device)', () => {
    /** The catalog's Leather Wallet (product 3) and Travel Mug (product 4). */
    const CATALOG = [
      { PRODUCT_ID: 3, VARIANT_ID: 9, SELLER_ID: 6, CATEGORY_ID: 1, BRAND_ID: 2, PRODUCT_NAME: 'Leather Wallet', PRODUCT_CODE_SKU: 'SKU0003', SELLING_PRICE: '999.00', PRICE: '1299.00', STOCK_QUANTITY: 20, IS_ACTIVE: 'ACTIVE' },
      { PRODUCT_ID: 4, VARIANT_ID: 12, SELLER_ID: 7, CATEGORY_ID: 2, BRAND_ID: 3, PRODUCT_NAME: 'Travel Mug', SELLING_PRICE: '450.00', PRICE: '500.00', STOCK_QUANTITY: 8, IS_ACTIVE: 'ACTIVE' },
    ];

    async function openWith(saved: string[]): Promise<void> {
      localStorage.setItem('milex.wishlist', JSON.stringify(saved));
      fixture = TestBed.createComponent(Wishlist);
      fixture.detectChanges();
      http.expectOne('/api/products/get?STATUS=ACTIVE').flush({ status: 'SUCCESS', data: CATALOG });
      await settle();
    }

    it('shows a saved variant with its own price, options and image, apart from the main product', async () => {
      await openWith(['3', '3:9']);
      flushDetails([3]);
      await settle();

      const [main, variant] = cards();
      expect(cards()).toHaveLength(2);
      expect(text(main.querySelector('h2'))).toBe('Leather Wallet');
      expect(priceRow(main)).toBe('₹999 ₹1,299 23% OFF');
      expect(text(main)).toContain('Brand: Hidesign');
      expect(text(main)).not.toContain('Classic');
      expect(text(variant.querySelector('h2'))).toBe('Leather Wallet');
      expect(text(variant)).toContain('Classic · Brown / M');
      expect(text(variant)).toContain('Brand: Hidesign');
      expect(priceRow(variant)).toBe('₹949');
      http.expectOne((request) => request.url.endsWith('/s3/images/variants/brown.png')).flush({
        success: true, imageKey: 'variants/brown.png', imageUrl: 'https://bucket.s3.amazonaws.com/variants/brown.png?sig=1', expiresIn: 3600,
      });
      await settle();
      expect(variant.querySelector('img')?.getAttribute('src')).toBe('https://bucket.s3.amazonaws.com/variants/brown.png?sig=1');
      http.expectNone((request) => request.url.endsWith('/wishlist/get'));
    });

    it('removes an item from this device with its heart, without Login or any request', async () => {
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      await openWith(['3', '3:9', '4']);
      flushDetails([3]);
      await settle();
      ignoreImages();

      removeButton(cards()[1]).click();
      await settle();

      expect(JSON.parse(localStorage.getItem('milex.wishlist') ?? 'null')).toEqual(['3', '4']);
      expect(cards().map((card) => text(card.querySelector('h2')))).toEqual(['Leather Wallet', 'Travel Mug']);
      expect(text(cards()[0])).not.toContain('Classic');
      expect(toast.current()).toEqual({ type: 'success', message: 'Leather Wallet was removed from your wishlist.' });
      expect(navigate).not.toHaveBeenCalled();
      http.expectNone((request) => request.url.includes('/wishlist/'));
    });

    it('adds a saved variant to the guest\'s cart as that variant, with its seller and price', async () => {
      await openWith(['4:13']);
      flushDetails([]);
      http.expectOne(variantUrl(4)).flush({
        status: 'SUCCESS',
        data: [{ VARIANT_ID: 13, VARIANT_NAME: 'Steel', PRODUCT_ID: 4, SELLER_ID: 8, PRICE: '420.00', STOCK_QUANTITY: 3, COLOUR_NAME: 'Silver', SIZE_NAME: null, STATUS: 'ACTIVE' }],
      });
      await settle();
      ignoreImages();

      moveButton(cards()[0]).click();
      await settle();
      http.expectOne((request) => request.url.endsWith('/all_category/get')).flush({
        status: 'SUCCESS', data: [{ CATEGORY_ID: 2, CATEGORY_NAME: 'Kitchen' }],
      });
      await settle();

      expect(TestBed.inject(CartService).guestItems()).toEqual([
        expect.objectContaining({
          product: expect.objectContaining({ id: '4', price: 420 }),
          quantity: 1,
          guest: expect.objectContaining({ variantId: 13, sellerId: 8, sizeId: null, unitPrice: 420 }),
        }),
      ]);
    });
  });

  // CHANGED (new): what was saved on this device as a guest goes into the customer's wishlist.
  describe('items saved on this device before signing in', () => {
    const LIST_URL = '/api/wishlist/get?LIMIT=100&OFFSET=0';

    it('adds them to the wishlist when the page opens, then lists them', async () => {
      localStorage.setItem('milex.wishlist', JSON.stringify(['3:9']));
      signInCustomer();
      fixture = TestBed.createComponent(Wishlist);
      fixture.detectChanges();
      http.expectOne('/api/products/get?STATUS=ACTIVE').flush({ status: 'SUCCESS', data: [] });
      http.expectOne(LIST_URL).flush(wishlistResponse([]));
      const add = http.expectOne(MANAGE_URL);
      expect(add.request.body).toEqual({ PRODUCT_ID: 3, PRODUCT_VARIANT_ID: 9, ACTION: 'ADD' });
      add.flush(managed(3, 9, 'ADD'));
      http.expectOne(WISHLIST_URL()).flush(wishlistResponse([wishlistRow()]));
      await settle();
      http.expectOne(CART_URL).flush({ success: true, data: [] });
      flushDetails([3]);
      await settle();
      ignoreImages();

      expect(localStorage.getItem('milex.wishlist')).toBeNull();
      expect(cards()).toHaveLength(1);
      expect(text(cards()[0])).toContain('Classic · Brown / M');
      expect(text()).not.toContain('Saved on this device');
    });

    it('keeps an item it could not add under "Saved on this device", and says so', async () => {
      localStorage.setItem('milex.wishlist', JSON.stringify(['3']));
      signInCustomer();
      fixture = TestBed.createComponent(Wishlist);
      fixture.detectChanges();
      http.expectOne('/api/products/get?STATUS=ACTIVE').flush({
        status: 'SUCCESS',
        data: [{ PRODUCT_ID: 3, PRODUCT_NAME: 'Leather Wallet', SELLING_PRICE: '999.00', PRICE: '1299.00', STOCK_QUANTITY: 20, IS_ACTIVE: 'ACTIVE' }],
      });
      http.expectOne(LIST_URL).flush(wishlistResponse([]));
      http.expectOne(MANAGE_URL).flush({ status: false, message: 'PRODUCT NOT FOUND' });
      http.expectOne(WISHLIST_URL()).flush(wishlistResponse([]));
      await settle();
      http.expectOne(CART_URL).flush({ success: true, data: [] });
      flushDetails([]);
      await settle();

      expect(toast.current()).toEqual({
        type: 'error',
        message: 'An item saved on this device could not be added to your wishlist. It is still listed under “Saved on this device”.',
      });
      expect(JSON.parse(localStorage.getItem('milex.wishlist') ?? 'null')).toEqual(['3']);
      expect(text()).toContain('Your wishlist is empty');
      expect(text(root().querySelector('#wishlist-device-title'))).toBe('Saved on this device');
      expect(cards().map((card) => text(card.querySelector('h2')))).toEqual(['Leather Wallet']);
    });
  });

  // CHANGED (new): a guest's Add to Cart adds a guest row (no Login); clothing opens its page to choose a size.
  describe('a guest\'s Add to Cart', () => {
    // CHANGED: and the brand names the cards show.
    async function openAsGuest(): Promise<void> {
      localStorage.setItem('milex.wishlist', JSON.stringify(['3', '4']));
      fixture = TestBed.createComponent(Wishlist);
      fixture.detectChanges();
      http.expectOne('/api/products/get?STATUS=ACTIVE').flush({
        status: 'SUCCESS',
        data: [
          { PRODUCT_ID: 3, VARIANT_ID: 9, SELLER_ID: 6, CATEGORY_ID: 1, PRODUCT_NAME: 'Leather Wallet', SELLING_PRICE: '999.00', PRICE: '1299.00', STOCK_QUANTITY: 20, IS_ACTIVE: 'ACTIVE' },
          { PRODUCT_ID: 4, VARIANT_ID: 12, SELLER_ID: 7, CATEGORY_ID: 2, PRODUCT_NAME: 'Travel Mug', SELLING_PRICE: '450.00', PRICE: '500.00', STOCK_QUANTITY: 8, IS_ACTIVE: 'ACTIVE' },
        ],
      });
      await settle();
      flushDetails([]);
      await settle();
      ignoreImages();
    }
    const cardNamed = (name: string): HTMLElement => cards().find((card) => text(card.querySelector('h2')) === name)!;
    const flushCategories = async (): Promise<void> => {
      http.expectOne((request) => request.url.endsWith('/all_category/get')).flush({
        status: 'SUCCESS',
        data: [{ CATEGORY_ID: 1, CATEGORY_NAME: 'Fashion' }, { CATEGORY_ID: 2, CATEGORY_NAME: 'Kitchen' }],
      });
      await settle();
    };

    it('adds a product that is not clothing to the guest\'s cart with its own variant, seller and price', async () => {
      await openAsGuest();
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

      moveButton(cardNamed('Travel Mug')).click();
      await settle();
      await flushCategories();

      expect(navigate).not.toHaveBeenCalled();
      expect(TestBed.inject(CartService).guestItems()).toEqual([
        expect.objectContaining({
          product: expect.objectContaining({ id: '4', price: 450 }),
          quantity: 1,
          guest: expect.objectContaining({ variantId: 12, sellerId: 7, sizeId: null, unitPrice: 450 }),
        }),
      ]);
      expect(text()).toContain('Travel Mug added to your cart');
      http.expectNone((request) => request.url.includes('/shopping_cart/'));
    });

    it('opens a clothing product\'s page to choose its size, adding nothing', async () => {
      await openAsGuest();
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

      moveButton(cardNamed('Leather Wallet')).click();
      await settle();
      await flushCategories();

      expect(navigate).toHaveBeenCalledWith(['/products', '3']);
      expect(toast.current()).toEqual({ type: 'error', message: 'Please select a size for Leather Wallet.' });
      expect(TestBed.inject(CartService).items()).toEqual([]);
    });
  });
});
