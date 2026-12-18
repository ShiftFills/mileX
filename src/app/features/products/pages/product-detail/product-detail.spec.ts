import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { API_BASE_URL, S3_API_BASE_URL } from '@core/config/api.config';
import { AuthService } from '@core/services/auth.service';
import { CartService } from '@core/services/cart.service';
import { ToastService } from '@core/services/toast.service';
import { WishlistService } from '@core/services/wishlist.service';
import { ShoppingCartService } from '@features/cart/services/shopping-cart.service';
import { CartItem } from '@shared/models';
import { ProductDetail } from './product-detail';

interface ProductDetailHarness {
  quantity(): number;
  selectionError(): string;
  addedToCart(): boolean;
  selectedSize(): string | null;
  deliveryMessage(): { ok: boolean; text: string } | null;
  discountLabel(): string;
  related(): { id: string }[];
  addToCart(): void;
  selectSize(size: string): void;
  changeQuantity(step: number): void;
  updatePincode(event: Event): void;
  checkDelivery(): void;
  toggleWishlist(id?: string): void;
}

function inputEvent(value: string): Event {
  const input = document.createElement('input');
  input.value = value;
  return { target: input } as unknown as Event;
}

function tokenWithClaims(claims: Record<string, number>): string {
  return `header.${btoa(JSON.stringify(claims)).replace(/=/g, '')}.signature`;
}

// CHANGED (new): product_variant/get helpers.
function variantUrl(productId: number): string {
  return `/api/product_variant/get?PRODUCT_ID=${productId}&VARIANT_ID=-1&LIMIT=10&OFFSET=0`;
}

/** product_variant/images/get of one variant: read when the customer selects that variant. */
// CHANGED (new)
function variantImagesUrl(productId: number, variantId: number): string {
  return `/api/product_variant/images/get?PRODUCT_ID=${productId}&VARIANT_ID=${variantId}`;
}

/** One product_variant/get row with null optional fields, like the sample response. */
function variantRow(id: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    VARIANT_ID: id, VARIANT_NAME: `Variant ${id}`, SKU: `SKU000${id}`, BARCODE: null,
    SIZE: null, SIZE_NAME: null, COLOR: null, COLOUR_NAME: null, MATERIAL: null, MATERIAL_NAME: null,
    WEIGHT: null, PRICE: '40000.00', STOCK_QUANTITY: 0, VARIANT_IMAGE: null, PRODUCT_ID: 5,
    SELLER_ID: 44, SELLER_NAME: 'Arun Kumar', STATUS: 'ACTIVE', CREATED_BY: 73,
    ...overrides,
  };
}

/** Variants for product 5: two in stock, one out of stock, plus one INACTIVE and one of another product. */
// CHANGED: 31 and 33 also have colour / size / material names, for the swatches and chips.
const PRODUCT_5_VARIANTS = [
  variantRow(31, {
    VARIANT_NAME: 'Black Leather dongle', SKU: 'SKU00021', VARIANT_IMAGE: 'Screenshot 2026-10-21 151737.png',
    COLOUR_NAME: 'Black', MATERIAL_NAME: 'Leather',
  }),
  variantRow(32, {
    VARIANT_NAME: 'Brown', PRICE: '899.00', STOCK_QUANTITY: 3, BARCODE: '8901234',
    SIZE: 2, SIZE_NAME: 'M', COLOR: 4, COLOUR_NAME: 'Brown', MATERIAL: 3, MATERIAL_NAME: 'Leather', WEIGHT: '0.25',
  }),
  // CHANGED: with its size ID (SIZE 3), which shopping_cart/insert sends as SIZE.
  variantRow(33, {
    VARIANT_NAME: 'Grey', PRICE: '850.00', STOCK_QUANTITY: 10, SELLER_ID: null, SELLER_NAME: null,
    COLOUR_NAME: 'Grey', SIZE: 3, SIZE_NAME: 'L',
  }),
  variantRow(34, { VARIANT_NAME: 'Retired colour', STOCK_QUANTITY: 9, STATUS: 'INACTIVE' }),
  variantRow(35, { VARIANT_NAME: 'Other product variant', STOCK_QUANTITY: 9, PRODUCT_ID: 6 }),
];

/**
 * Admin Size Management's size list (sizes/get), which the page reads for clothing: S 1, M 2 and L 3, the size IDs
 * the variants above send as SIZE.
 */
// CHANGED (new)
const SIZES_URL = '/api/sizes/get?SIZE_ID=-1';
const SIZE_LIST = {
  status: 'SUCCESS',
  message: 'Sizes fetched successfully',
  data: [{ SIZE_ID: 1, SIZE_NAME: 'S' }, { SIZE_ID: 2, SIZE_NAME: 'M' }, { SIZE_ID: 3, SIZE_NAME: 'L' }],
};
/** How the size list answers: a response body, 'refused' (401, as for a guest today) or 'error' (500). */
type SizesAnswer = object | 'refused' | 'error';

/** products/get rows: the full catalog ("You may also like"), and each product's own row. */
const PRODUCT_ROWS: Record<string, unknown>[] = [
  { PRODUCT_ID: 3, VARIANT_ID: 14, SELLER_ID: 24, PRODUCT_NAME: 'Samsung Galaxy S25', PRODUCT_DESCRIPTION: 'Samsung smartphone', PRICE: '80000.00', SELLING_PRICE: '75000.00', STOCK_QUANTITY: 100, MAXIMUM_ORDER_QUANTITY: 5, CATEGORY_ID: 1, IS_ACTIVE: 1 },
  { PRODUCT_ID: 4, VARIANT_ID: 15, SELLER_ID: 25, PRODUCT_NAME: 'Wireless Mouse Updated', PRICE: '999.00', SELLING_PRICE: '749.00', STOCK_QUANTITY: 90, MAXIMUM_ORDER_QUANTITY: 10, CATEGORY_ID: 1, IS_ACTIVE: 1 },
  { PRODUCT_ID: 5, VARIANT_ID: 16, SELLER_ID: 26, PRODUCT_NAME: 'Wireless Mouse', PRICE: '999.00', SELLING_PRICE: '799.00', STOCK_QUANTITY: 100, MAXIMUM_ORDER_QUANTITY: 10, CATEGORY_ID: 3, IS_ACTIVE: 1 },
  { PRODUCT_ID: 6, VARIANT_ID: 17, SELLER_ID: 27, PRODUCT_NAME: 'laptop', PRICE: '999.00', SELLING_PRICE: '799.00', STOCK_QUANTITY: 100, MAXIMUM_ORDER_QUANTITY: 10, CATEGORY_ID: 3, IS_ACTIVE: 1 },
  { PRODUCT_ID: 10, VARIANT_ID: 18, SELLER_ID: 28, PRODUCT_NAME: 'lenovo S25', PRICE: '80000.00', SELLING_PRICE: '75000.00', STOCK_QUANTITY: 100, MAXIMUM_ORDER_QUANTITY: 10, CATEGORY_ID: 1, IS_ACTIVE: 1 },
];

// CHANGED (new): the viewed product's own request.
// CHANGED: the Product View asks for active products only (STATUS=ACTIVE).
function productUrl(productId: number): string {
  return `/api/products/get?PRODUCT_ID=${productId}&STATUS=ACTIVE`;
}

describe('ProductDetail', () => {
  let fixture: ComponentFixture<ProductDetail>;
  let component: ProductDetailHarness;
  let http: HttpTestingController;

  /** Answers products/get?PRODUCT_ID=<id> with that product's row (the API sends one per variant). */
  // CHANGED: and the cart read a customer's session starts, if there is one.
  function flushProduct(productId: number): void {
    http.expectOne(productUrl(productId)).flush({
      status: 'SUCCESS',
      data: PRODUCT_ROWS.filter((row) => row['PRODUCT_ID'] === productId),
    });
    answerSessionCart();
    fixture.detectChanges();
  }

  /**
   * Answers, with an empty cart, the shopping_cart/get CartService sends when customer 4's session starts (at sign-in,
   * or when a page opens signed in). A read the sign-out dropped is left as it is.
   */
  // CHANGED (new)
  function answerSessionCart(): void {
    http.match('/api/shopping_cart/get?CUSTOMER_ID=4')
      .forEach((request) => { if (!request.cancelled) request.flush({ success: true, data: [] }); });
  }

  beforeEach(async () => {
    localStorage.clear();
    // CHANGED: the session is tab-scoped (sessionStorage), so a test's sign-in must not reach the next test (a signed-in
    // session now also reads the cart).
    sessionStorage.clear();
    await TestBed.configureTestingModule({
      imports: [ProductDetail],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: API_BASE_URL, useValue: '/api' },
        { provide: S3_API_BASE_URL, useValue: '/api' },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(ProductDetail);
    fixture.componentRef.setInput('id', '3');
    fixture.detectChanges();
    // CHANGED: the full catalog (for "You may also like") and the viewed product are separate requests.
    http.expectOne((request) => request.url.endsWith('/products/get') && !request.params.has('PRODUCT_ID'))
      .flush({ status: 'SUCCESS', data: PRODUCT_ROWS });
    flushProduct(3);
    // CHANGED: product 3 has no variants, so the existing tests below see today's page.
    http.expectOne(variantUrl(3)).flush({ status: 'SUCCESS', data: [] });
    // CHANGED: the category name comes from the public (cached) category lookup.
    http.expectOne((request) => request.url.endsWith('/all_category/get')).flush({
      status: 'SUCCESS',
      data: [{ CATEGORY_ID: 1, CATEGORY_NAME: 'Electronics' }, { CATEGORY_ID: 3, CATEGORY_NAME: 'Fashion' }],
    });
    fixture.detectChanges();
    component = fixture.componentInstance as unknown as ProductDetailHarness;
  });

  // CHANGED (new): DOM helpers for the variant tests.
  const text =(selector: string): string =>
    (fixture.nativeElement.querySelector(selector)?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const texts = (selector: string): string[] =>
    Array.from(fixture.nativeElement.querySelectorAll(selector) as NodeListOf<HTMLElement>, (element) =>
      (element.textContent ?? '').replace(/\s+/g, ' ').trim(),
    );
  // Variant cards exclude the image-only main-product choice.
  const cards = (): HTMLButtonElement[] =>
    Array.from(fixture.nativeElement.querySelectorAll('app-product-variant-selector .variant-selector__card:not(.variant-selector__card--main)'));
  const mainImageChoice = (): HTMLButtonElement | null =>
    fixture.nativeElement.querySelector('app-product-variant-selector .variant-selector__card--main');
  /** Answers every open product_variant/images/get with `data` (none by default). */
  // CHANGED (new)
  function flushVariantImages(data: unknown[] = []): void {
    const open = http.match((request) => request.url.endsWith('/product_variant/images/get'))
      .filter((request) => !request.cancelled);
    open.forEach((request) => request.flush({ status: true, data }));
    if (open.length) fixture.detectChanges();
  }
  /** [name, stock note] of each variant card. */
  const cardLabels = (): [string, string][] =>
    cards().map((card) => [
      card.querySelector('.variant-selector__card-name')?.textContent?.trim() ?? '',
      card.querySelector('.variant-selector__card-stock')?.textContent?.trim() ?? '',
    ]);
  const optionButtons = (key: string): HTMLButtonElement[] =>
    Array.from(fixture.nativeElement.querySelectorAll(`[aria-labelledby="variant-option-${key}"] button`));
  /** [value, state] of each colour swatch / size or material chip. */
  const optionChoices = (key: string): [string, string][] =>
    optionButtons(key).map((button) => [
      (button.querySelector('.variant-selector__swatch-name') ?? button).textContent?.replace('(out of stock)', '').trim() ?? '',
      ['is-active', 'is-out', 'is-unavailable'].filter((name) => button.classList.contains(name)).join(' ') || 'available',
    ]);
  const chooseOption = (key: string, value: string): void => {
    optionButtons(key).find((button) => button.textContent?.includes(value))?.click();
    fixture.detectChanges();
  };
  /** [price, struck-through price, discount badge] of the buy box. */
  const priceParts = (): string[] =>
    ['.product-detail__price strong', '.product-detail__price del', '.product-detail__price app-badge'].map(text);
  const actionButtons = (): HTMLButtonElement[] =>
    Array.from(fixture.nativeElement.querySelectorAll('.product-detail__actions button'));
  const mainImage = (): string =>
    (fixture.nativeElement.querySelector('app-product-gallery .gallery__main img') as HTMLImageElement).getAttribute('src') ?? '';
  const openTab = (id: string): void => {
    (fixture.nativeElement.querySelector(`#tab-${id}`) as HTMLButtonElement).click();
    fixture.detectChanges();
  };

  /** Opens product 5 ("Wireless Mouse", ₹799, seller 26) and answers its variants request. */
  // CHANGED: product 5 is in category 3, "Fashion" (clothing) in these tests.
  // CHANGED: and its size list (null: left unanswered).
  function openProduct5(
    response: object = { status: 'SUCCESS', data: PRODUCT_5_VARIANTS },
    sizes: SizesAnswer | null = SIZE_LIST,
  ): void {
    openProduct(5, response, sizes);
  }

  /** Opens a product and answers its variants request. Products 3, 4 and 10 are Electronics; 5 and 6 are Fashion. */
  // CHANGED (new)
  // CHANGED: then the size list, if the page asked for it (null: left unanswered).
  function openProduct(productId: number, response: object, sizes: SizesAnswer | null = SIZE_LIST): void {
    fixture.componentRef.setInput('id', String(productId));
    fixture.detectChanges();
    flushProduct(productId);
    http.expectOne(variantUrl(productId)).flush(response);
    fixture.detectChanges();
    if (sizes !== null) flushSizes(sizes);
  }

  /** Answers the size list request (sizes/get), if the page made one. */
  // CHANGED (new)
  function flushSizes(answer: SizesAnswer = SIZE_LIST): void {
    for (const request of http.match(SIZES_URL)) {
      if (answer === 'refused') {
        request.flush({ status: 'FAILED', message: 'Access token is required' }, { status: 401, statusText: 'Unauthorized' });
      } else if (answer === 'error') {
        request.flush('Server error', { status: 500, statusText: 'Server Error' });
      } else {
        request.flush(answer);
      }
    }
    fixture.detectChanges();
  }

  /** The page as it opens again after Login (returnUrl), for a signed-in customer, with these variants. */
  // CHANGED (new): shared by the guest tests (it was Buy Now's own), with the variants as a parameter.
  // CHANGED: and the size list.
  function reopenSignedIn(
    productId: number,
    variants: Record<string, unknown>[] = PRODUCT_5_VARIANTS,
    sizes: SizesAnswer = SIZE_LIST,
  ): void {
    fixture.destroy();
    TestBed.inject(AuthService).setSession(
      { id: '3', email: '', firstName: 'customer', lastName: '', userType: 'CUSTOMER' },
      tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 4 }),
    );
    fixture = TestBed.createComponent(ProductDetail);
    component = fixture.componentInstance as unknown as ProductDetailHarness;
    fixture.componentRef.setInput('id', String(productId));
    fixture.detectChanges();
    http.match('/api/wishlist/get?LIMIT=100&OFFSET=0').forEach((request) => request.flush({ status: true, data: [] }));
    flushProduct(productId);
    http.expectOne(variantUrl(productId)).flush({ status: 'SUCCESS', data: variants });
    fixture.detectChanges();
    flushSizes(sizes);
  }

  // CHANGED (new): product, variant and related-product images from S3 (s3/images/<key> on the S3 API base).
  describe('S3 images', () => {
    const SIGNED = (key: string, version = 1) =>
      `https://bucket.s3.ap-south-1.amazonaws.com/${key}?X-Amz-Signature=sig${version}`;
    const flushImage = (key: string, version = 1) => {
      http.expectOne(`/api/s3/images/${key}`).flush({
        success: true, folderName: key.split('/')[0], fileName: key.split('/')[1], imageKey: key,
        imageUrl: SIGNED(key, version), expiresIn: 3600,
      });
      fixture.detectChanges();
    };
    // CHANGED: with fields of the product row to override (e.g. its IMAGES).
    const openS3Product = (variants: Record<string, unknown>[] = [], product: Record<string, unknown> = {}) => {
      fixture.componentRef.setInput('id', '7');
      fixture.detectChanges();
      http.expectOne(productUrl(7)).flush({
        status: 'SUCCESS',
        data: [{ ...PRODUCT_ROWS[0], PRODUCT_ID: 7, PRODUCT_NAME: 'iPhone 16 Pro', PRODUCT_IMAGE: 'products/9210.png', ...product }],
      });
      fixture.detectChanges();
      http.expectOne(variantUrl(7)).flush({ status: 'SUCCESS', data: variants });
      fixture.detectChanges();
    };
    const galleryPlaceholder = () =>
      fixture.nativeElement.querySelector('app-product-gallery .gallery__placeholder') as HTMLElement | null;
    // CHANGED (new): the gallery's thumbnails (their image URLs), which one is active, and a click on one.
    const galleryThumbnails = (): (string | null)[] =>
      Array.from(fixture.nativeElement.querySelectorAll('app-product-gallery .gallery__thumb img') as NodeListOf<HTMLImageElement>,
        (img) => img.getAttribute('src'));
    const activeGalleryThumbnail = (): number =>
      Array.from(fixture.nativeElement.querySelectorAll('app-product-gallery .gallery__thumb') as NodeListOf<HTMLElement>)
        .findIndex((thumb) => thumb.classList.contains('is-active'));
    const clickThumbnail = (index: number): void => {
      (fixture.nativeElement.querySelectorAll('app-product-gallery .gallery__thumb')[index] as HTMLButtonElement).click();
      fixture.detectChanges();
    };
    /**
     * products/get IMAGES as the backend sends them for a product added with several files (dev product 11): each
     * stored under "products/<id>/images/<uuid>.<ext>" (too deep for s3/images) with its public IMAGE_URL.
     */
    // CHANGED (new)
    const STORED = (name: string) => `https://milex-bucket.s3.ap-south-1.amazonaws.com/products/7/images/${name}`;
    const imageRow = (id: number, name: string) => ({
      PRODUCT_IMAGE_ID: id, IMAGE_PATH: `products/7/images/${name}`, IMAGE_URL: STORED(name),
    });
    /** A product_variant/images/get entry: a variant's own image with its public IMAGE_URL. */
    // CHANGED (new)
    const VSTORED = (name: string) => `https://milex-bucket.s3.ap-south-1.amazonaws.com/variants/7/images/${name}`;
    const variantImage = (id: number, name: string) => ({
      VARIANT_IMAGE_ID: id, IMAGE_PATH: `variants/7/images/${name}`, IMAGE_URL: VSTORED(name),
    });

    it('shows the product\'s own S3 image in the gallery, with a loading placeholder until its URL arrives', () => {
      openS3Product();
      expect(galleryPlaceholder()?.classList.contains('is-loading')).toBe(true);
      expect(galleryPlaceholder()?.getAttribute('aria-label')).toBe('Loading image of iPhone 16 Pro');

      flushImage('products/9210.png');

      expect(mainImage()).toBe(SIGNED('products/9210.png'));
      expect(mainImage()).not.toContain('latest-gadgets');
      // One image still appears as a thumbnail; arrows remain hidden unless there are multiple images.
      expect(galleryThumbnails()).toEqual([SIGNED('products/9210.png')]);
      expect(activeGalleryThumbnail()).toBe(0);
      expect(fixture.nativeElement.querySelector('app-product-gallery .gallery__arrow')).toBeNull();
    });

    it('shows only the selected variant’s Get API images and playable videos, without a second media request', () => {
      const firstImage = 'https://media.test/variant-71/front.jpg';
      const secondImage = 'https://media.test/variant-71/back.jpg';
      const firstVideo = 'https://media.test/variant-71/first.mp4';
      const secondVideo = 'https://media.test/variant-71/second.mp4';
      openS3Product([
        variantRow(71, {
          PRODUCT_ID: 7,
          VARIANT_NAME: 'Blue',
          STOCK_QUANTITY: 4,
          IMAGES: [
            { VARIANT_IMAGE_ID: 8, IMAGE_PATH: firstImage },
            { VARIANT_IMAGE_ID: 9, IMAGE_PATH: secondImage },
          ],
          VIDEOS: [
            { VARIANT_VIDEO_ID: 1, VIDEO_PATH: firstVideo },
            { VARIANT_VIDEO_ID: 2, VIDEO_PATH: secondVideo },
          ],
        }),
        variantRow(72, {
          PRODUCT_ID: 7, VARIANT_NAME: 'Red', STOCK_QUANTITY: 4,
          IMAGES: [{ VARIANT_IMAGE_ID: 10, IMAGE_PATH: 'https://media.test/variant-72/red.jpg' }],
          VIDEOS: [{ VARIANT_VIDEO_ID: 3, VIDEO_PATH: 'https://media.test/variant-72/red.mp4' }],
        }),
      ]);
      flushImage('products/9210.png');
      cards()[0].click();
      fixture.detectChanges();

      expect(mainImage()).toBe(firstImage);
      expect(galleryThumbnails()).toEqual([firstImage, secondImage]);
      expect(Array.from(fixture.nativeElement.querySelectorAll('.product-detail__variant-videos video') as NodeListOf<HTMLVideoElement>, (video) => video.getAttribute('src')))
        .toEqual([firstVideo, secondVideo]);
      http.expectNone((request) => request.url.endsWith('/product_variant/images/get'));

      cards()[1].click();
      fixture.detectChanges();
      expect(mainImage()).toBe('https://media.test/variant-72/red.jpg');
      expect(Array.from(fixture.nativeElement.querySelectorAll('.product-detail__variant-videos video') as NodeListOf<HTMLVideoElement>, (video) => video.getAttribute('src')))
        .toEqual(['https://media.test/variant-72/red.mp4']);
      http.expectNone((request) => request.url.endsWith('/product_variant/images/get'));
    });

    it('loads each navigated product’s own image keys and multiple image thumbnails', () => {
      openS3Product([], {
        PRODUCT_IMAGE: 'products/7-main.png',
        IMAGES: [imageRow(1, 'back.png')],
      });
      flushImage('products/7-main.png');
      expect(mainImage()).toBe(SIGNED('products/7-main.png'));
      expect(galleryThumbnails()).toEqual([SIGNED('products/7-main.png'), STORED('back.png')]);

      fixture.componentRef.setInput('id', '8');
      fixture.detectChanges();
      http.expectOne(productUrl(8)).flush({
        status: 'SUCCESS',
        data: [{
          ...PRODUCT_ROWS[0],
          PRODUCT_ID: 8,
          PRODUCT_NAME: 'Another product',
          PRODUCT_IMAGE: 'products/8-main.png',
          IMAGES: [{
            PRODUCT_IMAGE_ID: 2,
            IMAGE_PATH: 'products/8/images/side.png',
            IMAGE_URL: 'https://milex-bucket.s3.ap-south-1.amazonaws.com/products/8/images/side.png',
          }],
        }],
      });
      fixture.detectChanges();
      http.expectOne(variantUrl(8)).flush({ status: 'SUCCESS', data: [] });
      fixture.detectChanges();

      expect(galleryPlaceholder()?.getAttribute('aria-label')).toBe('Loading image of Another product');
      flushImage('products/8-main.png');
      expect(mainImage()).toBe(SIGNED('products/8-main.png'));
      expect(galleryThumbnails()).toEqual([
        SIGNED('products/8-main.png'),
        'https://milex-bucket.s3.ap-south-1.amazonaws.com/products/8/images/side.png',
      ]);
      expect(galleryThumbnails()).not.toContain(SIGNED('products/7-main.png'));
    });

    // CHANGED: the gallery opens on the product's own image (PRODUCT_IMAGE), not the variant selected by default; a
    // variant's image comes first once the customer picks that variant (it used to come first at once).
    // CHANGED: no variant is selected when the page opens: the main product is (its card, image, price and details).
    // CHANGED: the gallery lists only the selection's own images: the main product's (PRODUCT_IMAGE, then IMAGES) or
    // the selected variant's (VARIANT_IMAGE, then product_variant/images/get), never both and never another variant's.
    // It listed every variant's image, and a thumbnail selected that variant; now only the cards select.
    it('shows only the main product\'s images, or only the selected variant\'s, and keeps them with the selection', () => {
      openS3Product(
        [
          variantRow(71, { PRODUCT_ID: 7, VARIANT_NAME: 'Blue', PRICE: '999.00', STOCK_QUANTITY: 4, VARIANT_IMAGE: 'variants/blue.png' }),
          variantRow(72, { PRODUCT_ID: 7, VARIANT_NAME: 'Plain', PRICE: '899.00', STOCK_QUANTITY: 4 }),
          variantRow(73, { PRODUCT_ID: 7, VARIANT_NAME: 'Red', PRICE: '1099.00', STOCK_QUANTITY: 4, VARIANT_IMAGE: 'variants/red.png' }),
        ],
        { IMAGES: [imageRow(1, 'front.png'), imageRow(2, 'back.png')] },
      );
      flushImage('products/9210.png');
      flushImage('variants/blue.png');
      flushImage('variants/red.png');
      const pick = (index: number): void => {
        cards()[index].click();
        fixture.detectChanges();
      };
      const checked = (): (string | null)[] =>
        [mainImageChoice()?.getAttribute('aria-checked') ?? null, ...cards().map((card) => card.getAttribute('aria-checked'))];
      const detailsImage = (): string | null | undefined =>
        (fixture.nativeElement.querySelector('app-product-variant-details img') as HTMLImageElement | null)?.getAttribute('src');
      const label = (): string[] => texts('app-product-variant-selector .variant-selector__label');
      const PRODUCT_IMAGES = [SIGNED('products/9210.png'), STORED('front.png'), STORED('back.png')];
      const RED_IMAGES = [SIGNED('variants/red.png'), VSTORED('red-side.png'), VSTORED('red-back.png')];
      const MAIN_PRICE = ['₹75,000', '₹80,000', '6% OFF'];

      // The main product: its own images only (no variant's), price, MRP and "% OFF".
      expect(mainImage()).toBe(SIGNED('products/9210.png'));
      expect(galleryThumbnails()).toEqual(PRODUCT_IMAGES);
      expect(activeGalleryThumbnail()).toBe(0);
      expect(checked()).toEqual(['true', 'false', 'false', 'false']);
      expect(label()).toEqual(['Variant: - (3 available)']);
      expect(priceParts()).toEqual(MAIN_PRICE);
      expect(detailsImage()).toBeUndefined();
      expect(cards().map((card) => card.querySelector('img')?.getAttribute('src')))
        .toEqual([SIGNED('variants/blue.png'), undefined, SIGNED('variants/red.png')]);
      expect(mainImageChoice()?.querySelector('img')?.getAttribute('src')).toBe(SIGNED('products/9210.png'));
      expect(mainImageChoice()?.querySelector('.variant-selector__card-name')?.textContent?.trim()).toBe('iPhone 16 Pro');
      expect(mainImageChoice()?.querySelector('.variant-selector__card-price')?.textContent?.trim()).toBe('₹75,000');
      expect(mainImageChoice()?.querySelector('.variant-selector__card-stock')?.textContent?.trim()).toBe('In stock');
      // A thumbnail moves through the product's images and changes nothing else.
      clickThumbnail(2);
      expect(mainImage()).toBe(STORED('back.png'));
      expect(checked()).toEqual(['true', 'false', 'false', 'false']);
      http.expectNone((request) => request.url.includes('/product_variant/images/'));

      // Red: its VARIANT_IMAGE at once, then its own images (product_variant/images/get); none of the product's.
      pick(2);
      expect(mainImage()).toBe(SIGNED('variants/red.png'));
      expect(galleryThumbnails()).toEqual([SIGNED('variants/red.png')]);
      expect(activeGalleryThumbnail()).toBe(0);
      expect(checked()).toEqual(['false', 'false', 'false', 'true']);
      expect(label()).toEqual(['Variant: Red (3 available)']);
      expect(priceParts()).toEqual(['₹1,099', '', '']);
      expect(detailsImage()).toBe(SIGNED('variants/red.png'));
      http.expectOne(variantImagesUrl(7, 73)).flush({
        status: true, data: [variantImage(5, 'red-side.png'), variantImage(6, 'red-back.png')],
      });
      fixture.detectChanges();
      expect(mainImage()).toBe(SIGNED('variants/red.png'));
      expect(galleryThumbnails()).toEqual(RED_IMAGES);
      expect(activeGalleryThumbnail()).toBe(0);
      // A thumbnail or an arrow moves through the variant's images; the selection stays.
      clickThumbnail(1);
      expect(mainImage()).toBe(VSTORED('red-side.png'));
      (fixture.nativeElement.querySelector('app-product-gallery .gallery__arrow--next button') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(mainImage()).toBe(VSTORED('red-back.png'));
      expect(checked()).toEqual(['false', 'false', 'false', 'true']);
      expect(priceParts()).toEqual(['₹1,099', '', '']);

      // Plain has no image at all: the placeholder, never the product's or another variant's.
      pick(1);
      expect(galleryPlaceholder()?.getAttribute('aria-label')).toBe('Loading image of iPhone 16 Pro');
      http.expectOne(variantImagesUrl(7, 72)).flush({ status: true, data: [] });
      fixture.detectChanges();
      expect(galleryPlaceholder()?.getAttribute('aria-label')).toBe('No image for iPhone 16 Pro');
      expect(galleryThumbnails()).toEqual([]);
      expect(priceParts()).toEqual(['₹899', '', '']);

      // Blue's images cannot be read: its VARIANT_IMAGE alone.
      pick(0);
      http.expectOne(variantImagesUrl(7, 71)).flush('Server error', { status: 500, statusText: 'Server Error' });
      fixture.detectChanges();
      expect(mainImage()).toBe(SIGNED('variants/blue.png'));
      expect(galleryThumbnails()).toEqual([SIGNED('variants/blue.png')]);
      expect(priceParts()).toEqual(['₹999', '', '']);

      // The main-product image choice returns to the product's own images.
      mainImageChoice()?.click();
      fixture.detectChanges();
      expect(mainImage()).toBe(SIGNED('products/9210.png'));
      expect(galleryThumbnails()).toEqual(PRODUCT_IMAGES);
      expect(activeGalleryThumbnail()).toBe(0);
      expect(checked()).toEqual(['true', 'false', 'false', 'false']);
      expect(priceParts()).toEqual(MAIN_PRICE);
      expect(detailsImage()).toBeUndefined();
      // Red again: its images are not read twice, and the gallery starts on its first image.
      pick(2);
      expect(mainImage()).toBe(SIGNED('variants/red.png'));
      expect(galleryThumbnails()).toEqual(RED_IMAGES);
      http.expectNone((request) => request.url.includes('/product_variant/images/') || request.url.includes('/s3/images/'));

      // Opened again (after another product), it starts on the main product and reads a variant's images again.
      fixture.componentRef.setInput('id', '3');
      fixture.detectChanges();
      flushProduct(3);
      http.expectOne(variantUrl(3)).flush({ status: 'SUCCESS', data: [] });
      fixture.detectChanges();
      openS3Product([variantRow(73, { PRODUCT_ID: 7, VARIANT_NAME: 'Red', STOCK_QUANTITY: 4, VARIANT_IMAGE: 'variants/red.png' })]);
      expect(mainImage()).toBe(SIGNED('products/9210.png'));
      expect(mainImageChoice()).not.toBeNull();
      pick(0);
      http.expectOne(variantImagesUrl(7, 73)).flush({ status: true, data: [] });
    });

    // CHANGED (new)
    // CHANGED: showing it does not select that variant (no variant is selected by default any more).
    // CHANGED: the main product's gallery never shows a variant's image (the user's rule): a product without an image of
    // its own shows the placeholder until a variant with an image is selected.
    it('shows the placeholder, never a variant\'s image, for a main product without an image of its own', () => {
      openS3Product(
        [variantRow(71, { PRODUCT_ID: 7, VARIANT_NAME: 'Blue', STOCK_QUANTITY: 4, VARIANT_IMAGE: 'variants/blue.png' })],
        { PRODUCT_IMAGE: null },
      );
      flushImage('variants/blue.png');

      expect(galleryPlaceholder()?.getAttribute('aria-label')).toBe('No image for iPhone 16 Pro');
      expect(mainImageChoice()).toBeNull();
      expect(cards().map((card) => card.getAttribute('aria-checked'))).toEqual(['false']);
      expect(priceParts()).toEqual(['₹75,000', '₹80,000', '6% OFF']);

      cards()[0].click();
      fixture.detectChanges();
      flushVariantImages();
      expect(mainImage()).toBe(SIGNED('variants/blue.png'));
    });

    // CHANGED: the main product is already shown above; only its variant is listed as a card.
    it('shows a product\'s only variant as a card and selects it once clicked', () => {
      openS3Product([
        variantRow(71, { PRODUCT_ID: 7, VARIANT_NAME: '128 GB', PRICE: '80999.00', STOCK_QUANTITY: 5, VARIANT_IMAGE: 'variants/128.png' }),
      ]);
      flushImage('products/9210.png');
      flushImage('variants/128.png');

      expect(texts('app-product-variant-selector .variant-selector__label')).toEqual(['Variant: - (1 available)']);
      expect(cardLabels()).toEqual([['128 GB', 'Only 5 left']]);
      expect(mainImageChoice()?.getAttribute('aria-checked')).toBe('true');
      expect(mainImageChoice()?.querySelector('img')?.getAttribute('src')).toBe(SIGNED('products/9210.png'));
      expect(mainImageChoice()?.querySelector('.variant-selector__card-name')?.textContent?.trim()).toBe('iPhone 16 Pro');
      expect(mainImageChoice()?.querySelector('.variant-selector__card-price')?.textContent?.trim()).toBe('₹75,000');
      expect(mainImageChoice()?.querySelector('.variant-selector__card-stock')?.textContent?.trim()).toBe('In stock');
      expect(cards()[0].getAttribute('aria-checked')).toBe('false');
      expect(cards()[0].querySelector('img')?.getAttribute('src')).toBe(SIGNED('variants/128.png'));
      // The main product: its own image alone and its price.
      expect(mainImage()).toBe(SIGNED('products/9210.png'));
      expect(galleryThumbnails()).toEqual([SIGNED('products/9210.png')]);
      expect(priceParts()).toEqual(['₹75,000', '₹80,000', '6% OFF']);

      cards()[0].click();
      fixture.detectChanges();
      flushVariantImages();
      expect(mainImage()).toBe(SIGNED('variants/128.png'));
      expect(mainImageChoice()?.getAttribute('aria-checked')).toBe('false');
      expect(cards()[0].getAttribute('aria-checked')).toBe('true');
      expect(texts('app-product-variant-selector .variant-selector__label')).toEqual(['Variant: 128 GB (1 available)']);
      expect(priceParts()).toEqual(['₹80,999', '', '']);
      http.expectNone((request) => request.url.includes('/s3/images/'));
    });

    // CHANGED (new): the cart row shows the image that was in the big image area when the button was pressed.
    // CHANGED: what is added follows the selection: the main product (no PRODUCT_VARIANT_ID, its own price and image)
    // until the customer selects a variant (its PRODUCT_VARIANT_ID, price and image).
    describe('main product or variant in the cart', () => {
      const SHIRTS = [
        variantRow(71, { PRODUCT_ID: 7, VARIANT_NAME: 'White', PRICE: '999.00', STOCK_QUANTITY: 4, VARIANT_IMAGE: 'variants/white.png' }),
        variantRow(72, { PRODUCT_ID: 7, VARIANT_NAME: 'Blue', PRICE: '1099.00', STOCK_QUANTITY: 4, VARIANT_IMAGE: 'variants/blue.png' }),
      ];
      /** The shopping_cart/insert body of product 7 (seller 24) for customer 4 (user 3), without a variant. */
      const MAIN_BODY = {
        PRODUCT_ID: 7, SELLER_ID: 24, PRODUCT_VARIANT_ID: null, SIZE: null, QUANTITY: 1, UNIT_PRICE: 75000, DISCOUNT: 0, TAX: 0,
        TOTAL_AMOUNT: 75000, CUSTOMER_ID: 4, CREATED_BY: 3,
      };
      /** That body for variant `variantId` (seller 44) at `price`. */
      const variantBody = (variantId: number, price: number) => ({
        ...MAIN_BODY, SELLER_ID: 44, PRODUCT_VARIANT_ID: variantId, UNIT_PRICE: price, TOTAL_AMOUNT: price,
      });
      /**
       * A shopping_cart/get row of product 7 in customer 4's cart: the main product (`variantId` null, no variant
       * columns), or a variant, with its image.
       */
      const cartLine = (cartId: number, variantId: number | null) => ({
        CART_ID: cartId, PRODUCT_ID: 7, SELLER_ID: variantId === null ? 24 : 44, CUSTOMER_ID: 4,
        VARIANT_ID: variantId, PRODUCT_VARIANT_ID: variantId,
        CART_QUANTITY: 1, PRODUCT_NAME: 'iPhone 16 Pro', SAVE_FOR_LATER: 0, PRODUCT_IMAGE: 'products/9210.png',
        UNIT_PRICE: variantId === null ? '75000.00' : variantId === 71 ? '999.00' : '1099.00',
        VARIANT_IMAGE: variantId === null ? null : variantId === 71 ? 'variants/white.png' : 'variants/blue.png',
        ...(variantId === null ? {} : { VARIANT_NAME: variantId === 71 ? 'White' : 'Blue' }),
      });
      // The main-product image choice returns to the main product.
      const pickMain = (): void => {
        mainImageChoice()?.click();
        fixture.detectChanges();
      };
      // CHANGED: and answers the variant's own images (none).
      const pick = (index: number): void => {
        cards()[index].click();
        fixture.detectChanges();
        flushVariantImages();
      };
      function signIn(): void {
        TestBed.inject(AuthService).setSession(
          { id: '3', email: '', firstName: 'customer', lastName: '', userType: 'CUSTOMER' },
          tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 4 }),
        );
      }
      function open(): void {
        openS3Product(SHIRTS);
        http.match('/api/wishlist/get?LIMIT=100&OFFSET=0').forEach((request) => request.flush({ status: true, data: [] }));
        // CHANGED: a customer's cart, read when the session starts (CartService): empty before the first add.
        if (TestBed.inject(AuthService).isAuthenticated()) {
          http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: [] });
        }
        flushImage('products/9210.png');
        flushImage('variants/white.png');
        flushImage('variants/blue.png');
      }
      /**
       * Presses Add to Cart as a customer, checks the insert body, and reads the cart back with `rows`; returns
       * [image, price, variant text] of each row.
       */
      function addToCart(body: Record<string, unknown>, rows: Record<string, unknown>[]): (string | number | undefined)[][] {
        actionButtons()[0].click();
        fixture.detectChanges();
        const insert = http.expectOne('/api/shopping_cart/insert');
        expect(insert.request.body).toEqual(body);
        insert.flush('Shopping cart item added successfully');
        http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: rows });
        http.match((request) => request.url === '/api/products/get' && request.params.has('PRODUCT_ID'))
          .forEach((request) => request.flush({ status: 'SUCCESS', data: [] }));
        fixture.detectChanges();
        return TestBed.inject(CartService).items().map(({ product }) =>
          [product.imageKey ?? product.imageUrl, product.price, product.variantDetails]);
      }

      it('adds the main product, without a variant, at its own price and with its own image', () => {
        signIn();
        open();
        expect(mainImage()).toBe(SIGNED('products/9210.png'));
        expect(priceParts()).toEqual(['₹75,000', '₹80,000', '6% OFF']);

        expect(addToCart(MAIN_BODY, [cartLine(80, null)])).toEqual([['products/9210.png', 75000, undefined]]);
      });

      it('adds the selected variant with its ID, price and image; changing it changes all three together', () => {
        signIn();
        open();
        pick(1);
        expect(mainImage()).toBe(SIGNED('variants/blue.png'));
        expect(priceParts()).toEqual(['₹1,099', '', '']);
        expect(addToCart(variantBody(72, 1099), [cartLine(81, 72)])).toEqual([['variants/blue.png', 1099, 'Blue']]);

        // White, by its card.
        pick(0);
        expect(mainImage()).toBe(SIGNED('variants/white.png'));
        expect(priceParts()).toEqual(['₹999', '', '']);
        expect(addToCart(variantBody(71, 999), [cartLine(81, 72), cartLine(82, 71)])).toEqual([
          ['variants/blue.png', 1099, 'Blue'],
          ['variants/white.png', 999, 'White'],
        ]);

        // Back to the main product with the compact selector control.
        pickMain();
        expect(mainImage()).toBe(SIGNED('products/9210.png'));
        expect(priceParts()).toEqual(['₹75,000', '₹80,000', '6% OFF']);
        expect(addToCart(MAIN_BODY, [cartLine(81, 72), cartLine(82, 71), cartLine(83, null)])).toEqual([
          ['variants/blue.png', 1099, 'Blue'],
          ['variants/white.png', 999, 'White'],
          ['products/9210.png', 75000, undefined],
        ]);

        // Read again (a refresh, or another visit): each row keeps its product or variant, price and image.
        const refreshed: (string | number | undefined)[][] = [];
        TestBed.inject(ShoppingCartService).getCart(4).subscribe((items) =>
          refreshed.push(...items.map(({ product }) => [product.imageKey ?? product.imageUrl, product.price, product.variantDetails])));
        http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4')
          .flush({ success: true, data: [cartLine(81, 72), cartLine(82, 71), cartLine(83, null)] });
        expect(refreshed).toEqual([
          ['variants/blue.png', 1099, 'Blue'],
          ['variants/white.png', 999, 'White'],
          ['products/9210.png', 75000, undefined],
        ]);
      });

      it('keeps a guest\'s main product and variant rows apart, and Buy Now\'s main product through Login', () => {
        const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
        open();
        pick(1);
        actionButtons()[0].click();
        fixture.detectChanges();
        pickMain();
        actionButtons()[0].click();
        fixture.detectChanges();
        http.expectNone('/api/shopping_cart/insert');
        expect(TestBed.inject(CartService).guestItems().map(({ product, guest }) => [
          product.imageKey, product.price, guest?.variantId, guest?.sellerId, guest?.unitPrice, guest?.variant?.id,
        ])).toEqual([
          ['variants/blue.png', 1099, 72, 44, 1099, '72'],
          ['products/9210.png', 75000, null, 24, 75000, undefined],
        ]);

        actionButtons()[1].click();
        fixture.detectChanges();
        expect(JSON.parse(localStorage.getItem('milex.buyNow') ?? 'null')).toMatchObject({
          action: 'buyNow', productId: '7', variantId: null,
        });

        // Back after Login: Buy Now carries on with the main product.
        fixture.destroy();
        signIn();
        fixture = TestBed.createComponent(ProductDetail);
        fixture.componentRef.setInput('id', '7');
        fixture.detectChanges();
        http.match('/api/wishlist/get?LIMIT=100&OFFSET=0').forEach((request) => request.flush({ status: true, data: [] }));
        // CHANGED: the cart read the sign-in starts (CartService).
        http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: [] });
        http.expectOne(productUrl(7)).flush({
          status: 'SUCCESS',
          data: [{ ...PRODUCT_ROWS[0], PRODUCT_ID: 7, PRODUCT_NAME: 'iPhone 16 Pro', PRODUCT_IMAGE: 'products/9210.png' }],
        });
        fixture.detectChanges();
        http.expectOne(variantUrl(7)).flush({ status: 'SUCCESS', data: SHIRTS });
        fixture.detectChanges();
        const insert = http.expectOne('/api/shopping_cart/insert');
        expect(insert.request.body).toEqual(MAIN_BODY);
        insert.flush('Shopping cart item added successfully');
        // A variant row of the same product was already in the cart: Buy Now orders the main product's new row.
        http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: [cartLine(89, 72), cartLine(90, null)] });
        http.match((request) => request.url === '/api/products/get' && request.params.has('PRODUCT_ID'))
          .forEach((request) => request.flush({ status: 'SUCCESS', data: [] }));
        http.match((request) => request.url.includes('/s3/images/')).forEach((request) => {
          const key = request.request.url.replace('/api/s3/images/', '');
          request.flush({ success: true, imageKey: key, imageUrl: SIGNED(key), expiresIn: 3600 });
        });
        expect(navigate).toHaveBeenLastCalledWith(['/checkout/address'], { queryParams: { cartId: '90' } });
        const rows = TestBed.inject(CartService).items();
        expect(rows.filter((row) => row.apiDetails).map(({ product }) => product.imageKey))
          .toEqual(['variants/blue.png', 'products/9210.png']);
      });
    });

    it('gets one fresh URL when the gallery image fails to display, then shows the placeholder', () => {
      openS3Product();
      flushImage('products/9210.png');

      (fixture.nativeElement.querySelector('app-product-gallery .gallery__main img') as HTMLImageElement)
        .dispatchEvent(new Event('error'));
      fixture.detectChanges();
      flushImage('products/9210.png', 2);
      expect(mainImage()).toBe(SIGNED('products/9210.png', 2));

      (fixture.nativeElement.querySelector('app-product-gallery .gallery__main img') as HTMLImageElement)
        .dispatchEvent(new Event('error'));
      fixture.detectChanges();
      http.expectNone((request) => request.url.includes('/s3/images/'));
      expect(galleryPlaceholder()?.getAttribute('aria-label')).toBe('No image for iPhone 16 Pro');
    });

    it('shows the placeholder when the image API fails', () => {
      openS3Product();
      http.expectOne('/api/s3/images/products/9210.png').flush('Server error', { status: 500, statusText: 'Server Error' });
      fixture.detectChanges();

      expect(galleryPlaceholder()?.getAttribute('aria-label')).toBe('No image for iPhone 16 Pro');
    });
  });

  it('renders the product with price, discount and four related products', () => {
    expect(fixture.nativeElement.textContent).toContain('Samsung Galaxy S25');
    // The same "N% OFF" the listing cards show: PRICE 80000, SELLING_PRICE 75000 -> 6% OFF.
    expect(component.discountLabel()).toBe('6% OFF');
    expect(component.related().length).toBe(4);
    expect(component.related().some((item) => item.id === '3')).toBe(false);
  });

  // CHANGED: the main product has no PRODUCT_VARIANT_ID (it sent products/get's VARIANT_ID, 14): the customer chose no
  // variant (product 3 has none).
  // CHANGED: PRODUCT_VARIANT_ID null (it was left out).
  it('inserts the main product into the cart with PRODUCT_VARIANT_ID null, at its own price', () => {
    const auth = TestBed.inject(AuthService);
    auth.setSession(
      { id: '3', email: '', firstName: 'customer', lastName: '', userType: 'CUSTOMER' },
      tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 4 }),
    );

    component.addToCart();
    // CHANGED (new): pressed before the new session's cart read was in, so Add to Cart waits for it (one read, shared
    // with the session's) to know the product is not in the cart yet.
    http.expectNone('/api/shopping_cart/insert');
    http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: [] });
    const insert = http.expectOne('/api/shopping_cart/insert');
    // CHANGED: SIZE null, as product 3 has no sizes.
    expect(insert.request.body).toEqual({
      PRODUCT_ID: 3,
      SELLER_ID: 24,
      PRODUCT_VARIANT_ID: null,
      SIZE: null,
      QUANTITY: 1,
      UNIT_PRICE: 75000,
      DISCOUNT: 0,
      TAX: 0,
      TOTAL_AMOUNT: 75000,
      CUSTOMER_ID: 4,
      CREATED_BY: 3,
    });
    insert.flush('Shopping cart item added successfully');
    http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: [] });

    expect(component.addedToCart()).toBe(true);
  });

  // CHANGED (new): a product the Admin created has no SELLER_ID (products/get sends null): none is sent or made up.
  it('leaves SELLER_ID out for the main product of a product without a seller', () => {
    TestBed.inject(AuthService).setSession(
      { id: '3', email: '', firstName: 'customer', lastName: '', userType: 'CUSTOMER' },
      tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 4 }),
    );
    fixture.componentRef.setInput('id', '9');
    fixture.detectChanges();
    http.match('/api/wishlist/get?LIMIT=100&OFFSET=0').forEach((request) => request.flush({ status: true, data: [] }));
    // CHANGED: the customer's cart, read when the session starts (CartService).
    http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: [] });
    http.expectOne(productUrl(9)).flush({
      status: 'SUCCESS',
      data: [{ ...PRODUCT_ROWS[1], PRODUCT_ID: 9, SELLER_ID: null, VARIANT_ID: undefined, PRODUCT_NAME: 'Mixer Grinder' }],
    });
    fixture.detectChanges();
    http.expectOne(variantUrl(9)).flush({
      status: 'SUCCESS',
      data: [variantRow(91, { PRODUCT_ID: 9, VARIANT_NAME: '750 W', PRICE: '2100.00', STOCK_QUANTITY: 5, SELLER_ID: 1 })],
    });
    fixture.detectChanges();

    actionButtons()[0].click();
    const insert = http.expectOne('/api/shopping_cart/insert');
    expect(insert.request.body).toEqual({
      PRODUCT_ID: 9, PRODUCT_VARIANT_ID: null, SIZE: null, QUANTITY: 1, UNIT_PRICE: 749, DISCOUNT: 0, TAX: 0, TOTAL_AMOUNT: 749,
      CUSTOMER_ID: 4, CREATED_BY: 3,
    });
    insert.flush('Shopping cart item added successfully');
    http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: [] });

    // Its variant, once selected, is added with the variant's own seller.
    cards()[0].click();
    fixture.detectChanges();
    actionButtons()[0].click();
    const variantInsert = http.expectOne('/api/shopping_cart/insert');
    expect(variantInsert.request.body).toMatchObject({ PRODUCT_ID: 9, SELLER_ID: 1, PRODUCT_VARIANT_ID: 91, UNIT_PRICE: 2100 });
    variantInsert.flush('Shopping cart item added successfully');
    http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: [] });
  });

  it('keeps quantity between 1 and the units left', () => {
    component.changeQuantity(-1);
    expect(component.quantity()).toBe(1);
    for (let i = 0; i < 10; i++) component.changeQuantity(1);
    expect(component.quantity()).toBe(5);
  });

  it('validates the delivery pincode', () => {
    component.updatePincode(inputEvent('12ab'));
    component.checkDelivery();
    expect(component.deliveryMessage()?.ok).toBe(false);
    component.updatePincode(inputEvent('632004'));
    component.checkDelivery();
    expect(component.deliveryMessage()?.ok).toBe(true);
  });

  // CHANGED: the heart goes through the wishlist API; a signed-out visitor is sent to Login first.
  // CHANGED: a signed-out visitor's heart saves the item on this device, without Login (WishlistService).
  it('saves a signed-out visitor\'s gallery heart on this device, without Login', () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const heart = (): HTMLElement => fixture.nativeElement.querySelector('app-product-gallery .gallery__wish');

    component.toggleWishlist();
    fixture.detectChanges();

    expect(navigate).not.toHaveBeenCalled();
    expect(heart().classList.contains('is-active')).toBe(true);
    expect(JSON.parse(localStorage.getItem('milex.wishlist') ?? 'null')).toEqual(['3']);
    http.expectNone((request) => request.url.includes('/wishlist/'));
  });

  // CHANGED: POST wishlist/manage ADD / REMOVE with PRODUCT_ID and PRODUCT_VARIANT_ID (it was PUT
  // wishlist/save_for_later with a cart row's CART_ID, and DELETE shopping_cart/delete).
  it('turns the gallery heart red after wishlist/manage ADD and back after REMOVE', () => {
    TestBed.inject(AuthService).setSession(
      { id: '3', email: '', firstName: 'pooja123', lastName: '', userType: 'CUSTOMER' },
      tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 4 }),
    );
    const heart = (): HTMLElement => fixture.nativeElement.querySelector('app-product-gallery .gallery__wish');
    // The customer's wishlist is read once for the hearts (empty here).
    TestBed.inject(WishlistService).sync();
    http.expectOne('/api/wishlist/get?LIMIT=100&OFFSET=0').flush({ status: true, data: [] });
    fixture.detectChanges();
    // CHANGED: the customer's cart, read when the session starts (CartService).
    http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: [] });
    expect(heart().classList.contains('is-active')).toBe(false);

    // CHANGED: no variant selected: the main product, PRODUCT_VARIANT_ID null (it was the products/get row's
    // VARIANT_ID, 14).
    component.toggleWishlist();
    http.expectNone('/api/shopping_cart/insert');
    const add = http.expectOne('/api/wishlist/manage');
    expect(add.request.method).toBe('POST');
    expect(add.request.body).toEqual({ PRODUCT_ID: 3, PRODUCT_VARIANT_ID: null, ACTION: 'ADD' });
    add.flush({ status: true, message: 'ADDED TO WISHLIST', data: { CUSTOMER_ID: 4, PRODUCT_ID: 3, PRODUCT_VARIANT_ID: null } });
    fixture.detectChanges();
    expect(heart().classList.contains('is-active')).toBe(true);
    expect(heart().textContent).toContain('♥');

    component.toggleWishlist();
    const remove = http.expectOne('/api/wishlist/manage');
    expect(remove.request.body).toEqual({ PRODUCT_ID: 3, PRODUCT_VARIANT_ID: null, ACTION: 'REMOVE' });
    remove.flush({ status: true, message: 'REMOVED FROM WISHLIST', data: { CUSTOMER_ID: 4, PRODUCT_ID: 3, PRODUCT_VARIANT_ID: null } });
    fixture.detectChanges();
    expect(heart().classList.contains('is-active')).toBe(false);
    expect(heart().textContent).toContain('♡');
  });

  // CHANGED (new): a guest sees the whole product page with no error; only Add to Cart, Buy Now and the heart need
  // Login, which brings them back to this product.
  describe('guest visitor', () => {
    const ACCESS_TOKEN_REQUIRED = { status: 'FAILED', message: 'Access token is required' };
    const heart = (): HTMLButtonElement => fixture.nativeElement.querySelector('app-product-gallery .gallery__wish button');
    const heartFilled = (): boolean =>
      fixture.nativeElement.querySelector('app-product-gallery .gallery__wish').classList.contains('is-active');

    /** Opens product 5 as a guest; product_variant/get answers 401, as the backend does today without a token. */
    function openAsGuest(): ReturnType<typeof vi.spyOn> {
      vi.spyOn(TestBed.inject(Router), 'url', 'get').mockReturnValue('/products/5');
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      fixture.componentRef.setInput('id', '5');
      fixture.detectChanges();
      flushProduct(5);
      http.expectOne(variantUrl(5)).flush(ACCESS_TOKEN_REQUIRED, { status: 401, statusText: 'Unauthorized' });
      fixture.detectChanges();
      return navigate;
    }

    it('shows the whole product with no error when product_variant/get needs a token', () => {
      openAsGuest();

      expect(fixture.nativeElement.querySelector('app-alert')).toBeNull();
      expect(fixture.nativeElement.textContent).not.toContain('Access token is required');
      expect(fixture.nativeElement.textContent).not.toContain('Try again');
      expect(fixture.nativeElement.querySelector('.product-detail__info > p[role="status"]')).toBeNull();
      expect(text('h1')).toBe('Wireless Mouse');
      // The product's own price, discount and stock.
      expect(priceParts()).toEqual(['₹799', '₹999', '20% OFF']);
      expect(text('.product-detail__quantity app-badge')).toBe('In stock');
      expect(actionButtons().map((button) => button.disabled)).toEqual([false, false]);
      // An empty heart, and no wishlist/get (a guest has no wishlist).
      expect(heart().disabled).toBe(false);
      expect(heartFilled()).toBe(false);
      http.expectNone((request) => request.url.includes('/wishlist/'));
    });

    // CHANGED: Add to Cart no longer sends a guest to Login. Clothing whose options need a token cannot get its size
    // chosen, so it is not added (and the guest stays here); Buy Now and the heart still go to Login.
    // CHANGED: the heart no longer goes to Login either: it saves the main product on this device.
    it('keeps a guest here on Add to Cart for clothing whose options need a token and on the heart; Buy Now goes to Login', () => {
      const navigate = openAsGuest();
      const login = [['/auth/login'], { queryParams: { returnUrl: '/products/5' } }];

      actionButtons()[0].click();
      expect(navigate).not.toHaveBeenCalled();
      expect(TestBed.inject(ToastService).current()).toEqual({ type: 'error', message: 'Sign in to choose your size.' });
      expect(TestBed.inject(CartService).items()).toEqual([]);
      actionButtons()[1].click();
      expect(navigate).toHaveBeenLastCalledWith(...login);
      heart().click();
      fixture.detectChanges();
      expect(heartFilled()).toBe(true);
      expect(JSON.parse(localStorage.getItem('milex.wishlist') ?? 'null')).toEqual(['5']);

      expect(navigate).toHaveBeenCalledTimes(1);
      http.expectNone((request) => request.url.includes('/shopping_cart/') || request.url.includes('/wishlist/'));
    });

    // CHANGED (new)
    // CHANGED: as the main product (no variant; it was products/get's VARIANT_ID).
    it('adds a product that is not clothing to a guest\'s cart as the main product when its options need a token', () => {
      vi.spyOn(TestBed.inject(Router), 'url', 'get').mockReturnValue('/products/4');
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      fixture.componentRef.setInput('id', '4');
      fixture.detectChanges();
      flushProduct(4);
      http.expectOne(variantUrl(4)).flush(ACCESS_TOKEN_REQUIRED, { status: 401, statusText: 'Unauthorized' });
      fixture.detectChanges();

      actionButtons()[0].click();
      fixture.detectChanges();

      expect(navigate).not.toHaveBeenCalled();
      expect(component.addedToCart()).toBe(true);
      expect(TestBed.inject(CartService).guestItems()).toEqual([
        expect.objectContaining({
          product: expect.objectContaining({ id: '4', name: 'Wireless Mouse Updated', price: 749 }),
          quantity: 1,
          guest: expect.objectContaining({ variantId: null, sellerId: 25, sizeId: null, unitPrice: 749 }),
        }),
      ]);
      http.expectNone((request) => request.url.includes('/shopping_cart/'));
    });

    // CHANGED: the item goes to the guest's cart on this device (it was Login, then added).
    it('adds the item to the guest\'s cart when a customer\'s session ended during Add to Cart, without the backend text', () => {
      const auth = TestBed.inject(AuthService);
      auth.setSession(
        { id: '3', email: '', firstName: 'customer', lastName: '', userType: 'CUSTOMER' },
        tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 4 }),
      );
      vi.spyOn(TestBed.inject(Router), 'url', 'get').mockReturnValue('/products/3');
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      const toast = TestBed.inject(ToastService);

      component.addToCart();
      // CHANGED (new): the new session's cart read first (Add to Cart waits for it).
      answerSessionCart();
      const insert = http.expectOne('/api/shopping_cart/insert');
      // The error interceptor ends a session it cannot renew before the request fails.
      auth.clearSession();
      insert.flush(ACCESS_TOKEN_REQUIRED, { status: 401, statusText: 'Unauthorized' });

      expect(navigate).not.toHaveBeenCalled();
      expect(toast.current()).toEqual({ type: 'success', message: 'Samsung Galaxy S25 added to your cart.' });
      expect(component.addedToCart()).toBe(true);
      expect(TestBed.inject(CartService).guestItems()).toEqual([
        expect.objectContaining({
          quantity: 1,
          guest: expect.objectContaining({ variantId: null, sellerId: 24, sizeId: null, unitPrice: 75000 }),
        }),
      ]);
      expect(localStorage.getItem('milex.buyNow')).toBeNull();
    });

    it('shows a plain message when Add to Cart gets a 401 but the session is still there', () => {
      TestBed.inject(AuthService).setSession(
        { id: '3', email: '', firstName: 'customer', lastName: '', userType: 'CUSTOMER' },
        tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 4 }),
      );
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

      component.addToCart();
      // CHANGED (new): the new session's cart read first (Add to Cart waits for it).
      answerSessionCart();
      http.expectOne('/api/shopping_cart/insert').flush(ACCESS_TOKEN_REQUIRED, { status: 401, statusText: 'Unauthorized' });

      expect(TestBed.inject(ToastService).current()).toEqual({
        type: 'error',
        message: 'The item could not be added to the cart. Please try again.',
      });
      expect(navigate).not.toHaveBeenCalled();
    });

    // CHANGED (new): product_variant/get answers a guest now, so a guest chooses the size before Login, and the
    // option, size and quantity are kept through Login.
    describe('with the product options', () => {
      const LOGIN = [['/auth/login'], { queryParams: { returnUrl: '/products/5' } }];
      const pending = (): unknown => JSON.parse(localStorage.getItem('milex.buyNow') ?? 'null');
      const sizeError = (): string =>
        text('app-product-variant-selector [aria-labelledby="variant-option-size"] .variant-selector__error');

      /** Opens a product (product 5 by default) as a guest, with its variants answered as they are to a customer. */
      // CHANGED: with how the size list answers the guest.
      function openAsGuestWithOptions(
        variants: Record<string, unknown>[] = PRODUCT_5_VARIANTS,
        productId = 5,
        sizes: SizesAnswer = SIZE_LIST,
      ): ReturnType<typeof vi.spyOn> {
        vi.spyOn(TestBed.inject(Router), 'url', 'get').mockReturnValue(`/products/${productId}`);
        const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
        openProduct(productId, { status: 'SUCCESS', data: variants }, sizes);
        return navigate;
      }
      /** Like the dev shirt: Fashion, one variant "Charcoal S" saved without a size. */
      // CHANGED (new)
      const CHARCOAL_SHIRT = [variantRow(6, { VARIANT_NAME: 'Charcoal S', PRICE: '2000.00', STOCK_QUANTITY: 56 })];

      // CHANGED: the main product (no colour selected) offers every variant's size.
      it('asks a guest for the size before Login, and asks again after a colour change', () => {
        const navigate = openAsGuestWithOptions();
        expect(optionChoices('size')).toEqual([['M', 'available'], ['L', 'available']]);
        expect(actionButtons().map((button) => button.getAttribute('aria-disabled'))).toEqual(['true', 'true']);

        actionButtons()[0].click();
        actionButtons()[1].click();
        fixture.detectChanges();
        expect(navigate).not.toHaveBeenCalled();
        expect(sizeError()).toBe('Please select a size.');
        expect(localStorage.getItem('milex.buyNow')).toBeNull();

        // M chosen, then Grey: Grey's size (L) has to be chosen.
        chooseOption('size', 'M');
        chooseOption('colour', 'Grey');
        expect(texts('app-product-variant-selector .variant-selector__label').slice(0, 2)).toEqual(['Colour: Grey', 'Size: -']);
        actionButtons()[0].click();
        fixture.detectChanges();
        expect(navigate).not.toHaveBeenCalled();
        expect(sizeError()).toBe('Please select a size.');
        http.expectNone((request) => request.url.includes('/shopping_cart/'));
      });

      // CHANGED: the dev shirt's variant has no size, so its sizes are Size Management's (it had none to choose).
      // CHANGED: the row goes to the guest's cart on this device with that SIZE_ID (it was Login, then added).
      // CHANGED: the main product takes a size from Size Management too (no variant, its own price); the variant
      // "Charcoal S", once selected, its own.
      it('asks a guest for a size from Size Management, then adds the row with that size ID to their cart, no Login', () => {
        const navigate = openAsGuestWithOptions(CHARCOAL_SHIRT);
        expect(optionChoices('size')).toEqual([['S', 'available'], ['M', 'available'], ['L', 'available']]);
        expect(actionButtons().map((button) => button.getAttribute('aria-disabled'))).toEqual(['true', 'true']);

        actionButtons()[0].click();
        fixture.detectChanges();
        expect(navigate).not.toHaveBeenCalled();
        expect(sizeError()).toBe('Please select a size.');
        expect(TestBed.inject(CartService).items()).toEqual([]);

        chooseOption('size', 'M');
        expect(optionChoices('size')).toEqual([['S', 'available'], ['M', 'is-active'], ['L', 'available']]);
        actionButtons()[0].click();

        expect(navigate).toHaveBeenLastCalledWith(['/cart']);
        expect(TestBed.inject(ToastService).current()).toEqual({
          type: 'success', message: 'Wireless Mouse (Size M) added to your cart.',
        });
        expect(TestBed.inject(CartService).guestItems()).toEqual([
          expect.objectContaining({
            product: expect.objectContaining({ id: '5', price: 799, stockLeft: 100 }),
            quantity: 1,
            guest: expect.objectContaining({
              variantId: null, sellerId: 26, sizeId: 2, unitPrice: 799, variant: { size: 'M', sizeId: 2 },
            }),
          }),
        ]);

        // The variant, selected by its card, with its size.
        cards()[0].click();
        fixture.detectChanges();
        expect(optionChoices('size')).toEqual([['S', 'available'], ['M', 'available'], ['L', 'available']]);
        chooseOption('size', 'L');
        actionButtons()[0].click();
        expect(TestBed.inject(ToastService).current()).toEqual({
          type: 'success', message: 'Wireless Mouse (Charcoal S, Size L) added to your cart.',
        });
        expect(TestBed.inject(CartService).guestItems()[1]).toEqual(
          expect.objectContaining({
            product: expect.objectContaining({ id: '5', price: 2000, stockLeft: 56 }),
            guest: expect.objectContaining({
              variantId: 6, sellerId: 44, sizeId: 3, unitPrice: 2000,
              variant: { id: '6', name: 'Charcoal S', size: 'L', sizeId: 3 },
            }),
          }),
        );
        expect(pending()).toBeNull();
        http.expectNone((request) => request.url.includes('/shopping_cart/'));
      });

      // CHANGED (new): sizes/get needs an access token today, so a guest cannot read the sizes.
      // CHANGED: Add to Cart adds nothing then (no size can be chosen) and stays here; Buy Now signs in first.
      it('lets a guest whom the size list refuses sign in first, then asks for the size before checkout', () => {
        const navigate = openAsGuestWithOptions(CHARCOAL_SHIRT, 5, 'refused');
        expect(text('app-product-variant-selector .variant-selector__note')).toBe('Sign in to choose your size.');
        expect(optionButtons('size')).toHaveLength(0);
        expect(actionButtons().map((button) => button.getAttribute('aria-disabled'))).toEqual([null, null]);

        actionButtons()[0].click();
        expect(navigate).not.toHaveBeenCalled();
        expect(TestBed.inject(ToastService).current()).toEqual({ type: 'error', message: 'Sign in to choose your size.' });
        expect(TestBed.inject(CartService).items()).toEqual([]);

        actionButtons()[1].click();
        expect(navigate).toHaveBeenLastCalledWith(...LOGIN);
        // CHANGED: the main product (no variant was selected).
        expect(pending()).toMatchObject({ action: 'buyNow', productId: '5', variantId: null, sizeId: null });

        reopenSignedIn(5, CHARCOAL_SHIRT);
        http.expectNone('/api/shopping_cart/insert');
        expect(sizeError()).toBe('Please select a size.');

        chooseOption('size', 'L');
        actionButtons()[1].click();
        fixture.detectChanges();
        const insert = http.expectOne('/api/shopping_cart/insert');
        expect(insert.request.body).toEqual({
          PRODUCT_ID: 5, SELLER_ID: 26, PRODUCT_VARIANT_ID: null, SIZE: 3, QUANTITY: 1, UNIT_PRICE: 799, DISCOUNT: 0, TAX: 0, TOTAL_AMOUNT: 799,
          CUSTOMER_ID: 4, CREATED_BY: 3,
        });
        insert.flush('Shopping cart item added successfully');
        http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({
          success: true,
          data: [{ CART_ID: 150, PRODUCT_ID: 5, SELLER_ID: 26, CUSTOMER_ID: 4, PRODUCT_VARIANT_ID: null, CART_QUANTITY: 1, PRODUCT_NAME: 'Wireless Mouse', UNIT_PRICE: '799.00', SAVE_FOR_LATER: 0 }],
        });
        http.match((request) => request.url === '/api/products/get' && !request.params.has('STATUS'))
          .forEach((request) => request.flush({ status: 'SUCCESS', data: PRODUCT_ROWS.filter((row) => row['PRODUCT_ID'] === 5) }));
        expect(navigate).toHaveBeenLastCalledWith(['/checkout/address'], { queryParams: { cartId: '150' } });
      });

      // CHANGED: the option, size and quantity go to the guest's cart on this device, kept after a reload (it was
      // Login, then added).
      // CHANGED: the same option and size is not added again: its button is Go to Cart (it added to the quantity, up to
      // the stock).
      it('adds the option, size and quantity to the guest\'s cart and opens it; then Go to Cart, never a second add', () => {
        const navigate = openAsGuestWithOptions();
        chooseOption('size', 'M');
        component.changeQuantity(1);

        actionButtons()[0].click();
        expect(navigate).toHaveBeenLastCalledWith(['/cart']);
        expect(pending()).toBeNull();
        const stored = JSON.parse(localStorage.getItem('milex.guestCart') ?? '[]') as CartItem[];
        expect(stored).toEqual([
          expect.objectContaining({
            product: expect.objectContaining({ id: '5', price: 899, stockLeft: 3 }),
            quantity: 2,
            guest: expect.objectContaining({
              variantId: 32, sellerId: 44, sizeId: 2, unitPrice: 899,
              variant: { id: '32', name: 'Brown', color: 'Brown', size: 'M', sizeId: 2, material: 'Leather' },
            }),
          }),
        ]);

        // The same variant and size is in the cart now: Go to Cart instead of Add to Cart, which only opens the cart.
        fixture.detectChanges();
        expect(actionButtons().map((button) => button.textContent?.trim())).toEqual(['Go to Cart', 'Buy Now']);
        actionButtons()[0].click();
        expect(navigate).toHaveBeenCalledTimes(2);
        expect(navigate).toHaveBeenLastCalledWith(['/cart']);
        expect(TestBed.inject(CartService).guestItems().map((row) => row.quantity)).toEqual([2]);
        // Another option (Grey, its size L) is not in the cart: Add to Cart again.
        chooseOption('colour', 'Grey');
        chooseOption('size', 'L');
        expect(actionButtons()[0].textContent?.trim()).toBe('Add to Cart');
        http.expectNone((request) => request.url.includes('/shopping_cart/'));
      });

      it('keeps a Buy Now\'s size through Login too, then opens checkout', () => {
        const navigate = openAsGuestWithOptions();
        chooseOption('colour', 'Grey');
        chooseOption('size', 'L');

        actionButtons()[1].click();
        expect(navigate).toHaveBeenLastCalledWith(...LOGIN);
        expect(pending()).toMatchObject({ action: 'buyNow', productId: '5', variantId: '33', quantity: 1 });

        reopenSignedIn(5);
        const insert = http.expectOne('/api/shopping_cart/insert');
        expect(insert.request.body).toMatchObject({ PRODUCT_ID: 5, PRODUCT_VARIANT_ID: 33, SIZE: 3, QUANTITY: 1 });
        insert.flush('Shopping cart item added successfully');
        http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({
          success: true,
          data: [{ CART_ID: 140, PRODUCT_ID: 5, SELLER_ID: 26, CUSTOMER_ID: 4, PRODUCT_VARIANT_ID: 33, CART_QUANTITY: 1, PRODUCT_NAME: 'Wireless Mouse', UNIT_PRICE: '850.00', SAVE_FOR_LATER: 0 }],
        });
        http.match((request) => request.url === '/api/products/get' && !request.params.has('STATUS'))
          .forEach((request) => request.flush({ status: 'SUCCESS', data: PRODUCT_ROWS.filter((row) => row['PRODUCT_ID'] === 5) }));
        expect(navigate).toHaveBeenLastCalledWith(['/checkout/address'], { queryParams: { cartId: '140' } });
      });

      // CHANGED: product 4 (Electronics): no size asked, even for a variant saved with one.
      // CHANGED: added to the guest's cart on this device (it was Login, then added).
      // CHANGED: the main product first (no variant), then the variant once selected.
      it('adds a product that is not clothing to the guest\'s cart: no size asked, SIZE null, it stays here', () => {
        const black = [variantRow(41, { PRODUCT_ID: 4, VARIANT_NAME: 'Black', COLOUR_NAME: 'Black', SIZE: 2, SIZE_NAME: 'M', PRICE: '799.00', STOCK_QUANTITY: 4 })];
        const navigate = openAsGuestWithOptions(black, 4);
        expect(fixture.nativeElement.querySelector('[aria-labelledby="variant-option-size"]')).toBeNull();

        actionButtons()[0].click();
        fixture.detectChanges();
        chooseOption('colour', 'Black');
        actionButtons()[0].click();
        fixture.detectChanges();

        expect(navigate).not.toHaveBeenCalled();
        expect(component.addedToCart()).toBe(true);
        expect(TestBed.inject(CartService).guestItems()).toEqual([
          expect.objectContaining({
            quantity: 1,
            guest: expect.objectContaining({ variantId: null, sellerId: 25, sizeId: null, unitPrice: 749, variant: {} }),
          }),
          expect.objectContaining({
            quantity: 1,
            guest: expect.objectContaining({
              variantId: 41, sellerId: 44, sizeId: null, unitPrice: 799, variant: { id: '41', name: 'Black', color: 'Black' },
            }),
          }),
        ]);
        expect(pending()).toBeNull();
        http.expectNone((request) => request.url.includes('/shopping_cart/'));
      });

      // CHANGED (new): a second size of the same variant is its own row; the same size adds to its quantity.
      // CHANGED: the same size is not added again (its button is Go to Cart, which opens the cart).
      it('keeps one row per variant and size in the guest\'s cart, and never adds the same size twice', () => {
        const navigate = openAsGuestWithOptions(CHARCOAL_SHIRT);
        chooseOption('size', 'M');
        actionButtons()[0].click();
        chooseOption('size', 'L');
        actionButtons()[0].click();
        chooseOption('size', 'M');
        expect(actionButtons()[0].textContent?.trim()).toBe('Go to Cart');
        actionButtons()[0].click();

        expect(TestBed.inject(CartService).guestItems().map(({ guest, quantity }) => [guest?.sizeId, quantity])).toEqual([
          [2, 1],
          [3, 1],
        ]);
        expect(navigate).toHaveBeenLastCalledWith(['/cart']);
      });
    });
  });

  it('renders related cards with an add-to-cart button each', () => {
    const cards = fixture.nativeElement.querySelectorAll('app-product-card .product-card--aligned');
    expect(cards.length).toBe(4);
  });

  // CHANGED (new): a related card has no size choice, so a product with sizes opens its own page instead.
  describe('related Add to Cart', () => {
    let navigate: ReturnType<typeof vi.spyOn>;

    /** Presses Add to Cart on the related card of this product. */
    const addRelated = (productId: number): void => {
      const card = Array.from(fixture.nativeElement.querySelectorAll('app-product-card') as NodeListOf<HTMLElement>)
        .find((element) => element.querySelector('a')?.getAttribute('href') === `/products/${productId}`);
      (card?.querySelector('.product-card__add button') as HTMLButtonElement).click();
      fixture.detectChanges();
    };

    beforeEach(() => {
      TestBed.inject(AuthService).setSession(
        { id: '3', email: '', firstName: 'customer', lastName: '', userType: 'CUSTOMER' },
        tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 4 }),
      );
      // CHANGED: the cart read the sign-in starts (CartService).
      fixture.detectChanges();
      answerSessionCart();
      navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    });

    it('opens the page of a product with sizes, without adding it', () => {
      addRelated(5);
      http.expectNone('/api/shopping_cart/insert');
      http.expectOne(variantUrl(5)).flush({ status: 'SUCCESS', data: PRODUCT_5_VARIANTS });

      http.expectNone('/api/shopping_cart/insert');
      expect(navigate).toHaveBeenCalledWith(['/products', '5']);
      expect(TestBed.inject(ToastService).current()).toEqual({
        type: 'error', message: 'Please select a size for Wireless Mouse.',
      });
    });

    // CHANGED: product 4 (Electronics); its variant's size is not asked for (product 6 is clothing now, below).
    // CHANGED: as its main product (the card shows it, and no variant is chosen there): no PRODUCT_VARIANT_ID (it sent
    // products/get's VARIANT_ID, 15).
    it('adds a product that is not clothing as its main product, with SIZE null', () => {
      addRelated(4);
      http.expectOne(variantUrl(4)).flush({
        status: 'SUCCESS',
        data: [variantRow(61, { PRODUCT_ID: 4, VARIANT_NAME: 'Silver', COLOUR_NAME: 'Silver', SIZE: 2, SIZE_NAME: 'M', STOCK_QUANTITY: 3 })],
      });

      const insert = http.expectOne('/api/shopping_cart/insert');
      expect(insert.request.body).toEqual({
        PRODUCT_ID: 4, SELLER_ID: 25, PRODUCT_VARIANT_ID: null, SIZE: null, QUANTITY: 1, UNIT_PRICE: 749, DISCOUNT: 0, TAX: 0, TOTAL_AMOUNT: 749,
        CUSTOMER_ID: 4, CREATED_BY: 3,
      });
      insert.flush('Shopping cart item added successfully');
      http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: [] });
      expect(navigate).not.toHaveBeenCalled();
    });

    // CHANGED (new)
    it('opens the page of a clothing product even when its variants have no size, without adding it', () => {
      addRelated(6);
      http.expectOne(variantUrl(6)).flush({
        status: 'SUCCESS',
        data: [variantRow(61, { PRODUCT_ID: 6, VARIANT_NAME: 'Charcoal S', STOCK_QUANTITY: 3 })],
      });

      http.expectNone('/api/shopping_cart/insert');
      expect(navigate).toHaveBeenCalledWith(['/products', '6']);
    });

    it('adds nothing when the product\'s variants cannot be read', () => {
      addRelated(6);
      http.expectOne(variantUrl(6)).flush('Server error', { status: 500, statusText: 'Server Error' });

      http.expectNone('/api/shopping_cart/insert');
      expect(navigate).not.toHaveBeenCalled();
      expect(TestBed.inject(ToastService).current()).toEqual({
        type: 'error', message: 'The item could not be added to the cart. Please try again.',
      });
    });

    // CHANGED (new): a guest's sizes are checked before Login too.
    describe('as a guest', () => {
      beforeEach(() => TestBed.inject(AuthService).clearSession());

      it('opens the page of a product with sizes (not Login), where the guest chooses one', () => {
        addRelated(5);
        http.expectOne(variantUrl(5)).flush({ status: 'SUCCESS', data: PRODUCT_5_VARIANTS });

        expect(navigate).toHaveBeenCalledTimes(1);
        expect(navigate).toHaveBeenCalledWith(['/products', '5']);
        expect(TestBed.inject(ToastService).current()?.message).toBe('Please select a size for Wireless Mouse.');
      });

      // CHANGED: product 4 (Electronics).
      // CHANGED: added to the guest's cart (it was Login); when the variants need a token, its page opens instead.
      it('adds a product that is not clothing to the guest\'s cart, and opens its page when the variants need a token', () => {
        addRelated(4);
        http.expectOne(variantUrl(4)).flush({ status: 'SUCCESS', data: [variantRow(61, { PRODUCT_ID: 4, STOCK_QUANTITY: 3 })] });
        expect(navigate).not.toHaveBeenCalled();
        expect(TestBed.inject(ToastService).current()).toEqual({ type: 'success', message: 'Wireless Mouse Updated added to your cart.' });
        expect(TestBed.inject(CartService).guestItems()).toEqual([
          expect.objectContaining({
            product: expect.objectContaining({ id: '4' }),
            quantity: 1,
            guest: expect.objectContaining({ variantId: null, sellerId: 25, sizeId: null, unitPrice: 749 }),
          }),
        ]);
        expect(component.addedToCart()).toBe(false);

        addRelated(4);
        http.expectOne(variantUrl(4)).flush({ status: 'FAILED', message: 'Access token is required' }, { status: 401, statusText: 'Unauthorized' });
        expect(navigate).toHaveBeenCalledTimes(1);
        expect(navigate).toHaveBeenLastCalledWith(['/products', '4']);
        expect(TestBed.inject(CartService).guestItems().map((row) => row.quantity)).toEqual([1]);
        http.expectNone((request) => request.url.includes('/shopping_cart/'));
      });
    });
  });

  it('shows a not-found state for an unknown product', () => {
    fixture.componentRef.setInput('id', 'does-not-exist');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Product not found');
  });

  // CHANGED (new): the viewed product comes from its own request, not from the full catalog.
  describe('product request', () => {
    const PRODUCT_17_ROW = {
      PRODUCT_ID: 17, SELLER_ID: 24, PRODUCT_NAME: 'Leather Strap Watch', PRICE: '60000.00', SELLING_PRICE: '56666.00',
      STOCK_QUANTITY: 10, MAXIMUM_ORDER_QUANTITY: 5, CATEGORY_ID: 3, IS_ACTIVE: 'ACTIVE',
    };

    function openProduct(id: string): void {
      fixture.componentRef.setInput('id', id);
      fixture.detectChanges();
    }

    it('shows a product that is not in the full catalog, with the variants from product_variant/get', () => {
      openProduct('17');
      expect(text('main[role="status"]')).toBe('Loading product…');

      // One row per variant, as the API sends them.
      http.expectOne(productUrl(17)).flush({
        status: true,
        data: [{ ...PRODUCT_17_ROW, VARIANT_ID: 26 }, { ...PRODUCT_17_ROW, VARIANT_ID: 27 }],
      });
      fixture.detectChanges();
      http.expectOne(variantUrl(17)).flush({
        status: 'SUCCESS',
        message: 'Product variant details fetched successfully',
        data: [variantRow(27, {
          VARIANT_NAME: 'Black Leather Strong', SKU: 'SKU00027', PRICE: '56666.00', STOCK_QUANTITY: 66666,
          PRODUCT_ID: 17, SELLER_ID: 24, SELLER_NAME: 'Arun Kumar', STATUS: 'ACTIVE',
        })],
      });
      fixture.detectChanges();
      flushSizes(); // CHANGED: product 17 is in category 3 (Fashion).

      expect(fixture.nativeElement.textContent).not.toContain('Product not found');
      expect(text('h1')).toBe('Leather Strap Watch');
      expect(fixture.nativeElement.textContent).toContain('Black Leather Strong');
    });

    it('shows "Product not found" only when the API returns no active product with that ID', () => {
      openProduct('42');
      http.expectOne(productUrl(42)).flush({ status: 'SUCCESS', data: [] });
      http.expectOne(variantUrl(42)).flush({ status: 'SUCCESS', data: [] });
      fixture.detectChanges();
      expect(text('main h1')).toBe('Product not found');

      openProduct('17');
      http.expectOne(productUrl(17)).flush({ status: 'SUCCESS', data: [{ ...PRODUCT_17_ROW, IS_ACTIVE: 'INACTIVE' }] });
      http.expectOne(variantUrl(17)).flush({ status: 'SUCCESS', data: [] });
      fixture.detectChanges();
      expect(text('main h1')).toBe('Product not found');
    });

    // CHANGED: a fixed message for customers (it showed the backend's text).
    it('shows an error with Try again, and loads the product on retry', () => {
      openProduct('17');
      http.expectOne(productUrl(17)).flush({ message: 'Products are unavailable.' }, { status: 500, statusText: 'Server Error' });
      http.expectOne(variantUrl(17)).flush({ status: 'SUCCESS', data: [] });
      fixture.detectChanges();
      expect(text('main app-alert')).toBe('This product could not be loaded. Please try again. Try again');
      expect(text('main app-alert')).not.toContain('Products are unavailable.');

      (fixture.nativeElement.querySelector('.product-detail__retry') as HTMLButtonElement).click();
      fixture.detectChanges();
      http.expectOne(productUrl(17)).flush({ status: true, data: [{ ...PRODUCT_17_ROW, VARIANT_ID: 26 }] });
      fixture.detectChanges();
      flushSizes(); // CHANGED
      expect(text('h1')).toBe('Leather Strap Watch');
    });
  });

  // CHANGED (new): Product Variant Details.
  describe('variants', () => {
    // CHANGED: no Variants tab any more; the page simply shows no variant picker or variant details.
    it('keeps today\'s page for a product without variants', () => {
      expect(fixture.nativeElement.querySelector('app-product-variant-selector, app-product-variant-details')).toBeNull();
      expect(priceParts()).toEqual(['₹75,000', '₹80,000', '6% OFF']);
    });

    // CHANGED: the first in stock gives the colour; its size waits for the customer (product 5's variants have sizes).
    // CHANGED: no variant is selected: the main product's price shows, and choosing a size selects the variant.
    it('loads only the viewed product\'s ACTIVE variants, shows the main product and waits for a size', () => {
      openProduct5();

      expect(cardLabels()).toEqual([
        ['Black Leather dongle', 'Out of stock'],
        ['Brown', 'Only 3 left'],
        ['Grey', 'In stock'],
      ]);
      expect(cards().map((card) => card.getAttribute('aria-checked'))).toEqual(['false', 'false', 'false']);
      // The main product's price, MRP and "% OFF".
      expect(priceParts()).toEqual(['₹799', '₹999', '20% OFF']);
      // No units left until the size is chosen (they are that size's).
      expect(text('.product-detail__quantity app-badge')).toBe('In stock');

      chooseOption('size', 'M');
      expect(cards().map((card) => card.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false']);
      // The variant's PRICE, without the product's struck-through price or "% OFF".
      expect(priceParts()).toEqual(['₹899', '', '']);
      expect(text('.product-detail__quantity app-badge')).toBe('In stock (Only 3 left)');
      // Quantity is limited by the variant's stock.
      for (let i = 0; i < 10; i++) component.changeQuantity(1);
      expect(component.quantity()).toBe(3);
    });

    // CHANGED: only the selected colour's sizes, and none selected until the customer chooses one.
    // CHANGED: nothing selected when the page opens (the main product): every value is offered.
    // CHANGED: the main product name is not repeated in the variant list.
    it('shows colour swatches, size and material chips built from the variants, with the selected values', () => {
      openProduct5();

      expect(texts('app-product-variant-selector .variant-selector__label')).toEqual([
        'Colour: -', 'Size: -', 'Material: -', 'Variant: - (3 available)',
      ]);
      // Black is out of stock; Brown and Grey are offered (the size is chosen after the colour).
      expect(optionChoices('colour')).toEqual([['Black', 'is-out'], ['Brown', 'available'], ['Grey', 'available']]);
      expect(optionChoices('size')).toEqual([['M', 'available'], ['L', 'available']]);
      expect(optionChoices('material')).toEqual([['Leather', 'available']]);

      chooseOption('colour', 'Brown');
      expect(texts('app-product-variant-selector .variant-selector__label')).toEqual([
        'Colour: Brown', 'Size: -', 'Material: Leather', 'Variant: - (3 available)',
      ]);
      expect(optionChoices('colour')).toEqual([['Black', 'is-out'], ['Brown', 'is-active'], ['Grey', 'available']]);
      // Brown only comes in M (Grey's L is not listed).
      expect(optionChoices('size')).toEqual([['M', 'available']]);
      expect(optionChoices('material')).toEqual([['Leather', 'is-active']]);

      chooseOption('size', 'M');
      expect(texts('app-product-variant-selector .variant-selector__label')).toEqual([
        'Colour: Brown', 'Size: M', 'Material: Leather', 'Variant: Brown (3 available)',
      ]);
      expect(optionChoices('size')).toEqual([['M', 'is-active']]);
    });

    // CHANGED: a size is chosen within the colour; a colour without the chosen size clears it.
    it('chooses the matching variant from a colour or size and updates the page', () => {
      openProduct5();

      chooseOption('colour', 'Grey');
      expect(priceParts()).toEqual(['₹850', '', '']);
      expect(texts('app-product-variant-selector .variant-selector__label').slice(0, 3)).toEqual([
        'Colour: Grey', 'Size: -', 'Material: -',
      ]);
      expect(optionChoices('size')).toEqual([['L', 'available']]);
      expect(fixture.nativeElement.querySelector('app-product-variant-details')).toBeNull();

      chooseOption('size', 'L');
      expect(cards().map((card) => card.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true']);
      expect(text('app-product-variant-details .variant-details__name')).toBe('Grey');

      // Brown has no L: Brown is shown and its size has to be chosen.
      chooseOption('colour', 'Brown');
      expect(priceParts()).toEqual(['₹899', '', '']);
      expect(texts('app-product-variant-selector .variant-selector__label').slice(0, 2)).toEqual(['Colour: Brown', 'Size: -']);
      expect(fixture.nativeElement.querySelector('app-product-variant-details')).toBeNull();

      // Black has no sizes, so it is chosen as it is.
      chooseOption('colour', 'Black');
      expect(text('.product-detail__quantity app-badge')).toBe('Out of stock');
      expect(actionButtons().map((button) => button.disabled)).toEqual([true, true]);
    });

    // CHANGED (new): Add to Cart / Buy Now wait for a size.
    describe('size', () => {
      const sizeError = (): string =>
        text('app-product-variant-selector [aria-labelledby="variant-option-size"] .variant-selector__error');
      const looksDisabled = (): (string | null)[] => actionButtons().map((button) => button.getAttribute('aria-disabled'));

      /** A shirt in White (S, M, L out of stock) and Blue (M, L), each colour with its own image. */
      // CHANGED: each size with its sizes/get ID in SIZE (S 1, M 2, L 3), as product_variant/get sends it.
      const SHIRT_VARIANTS = [
        variantRow(51, { VARIANT_NAME: 'White S', COLOUR_NAME: 'White', SIZE: 1, SIZE_NAME: 'S', PRICE: '899.00', STOCK_QUANTITY: 4, VARIANT_IMAGE: 'white.png' }),
        variantRow(52, { VARIANT_NAME: 'White M', COLOUR_NAME: 'White', SIZE: 2, SIZE_NAME: 'M', PRICE: '899.00', STOCK_QUANTITY: 2, VARIANT_IMAGE: 'white.png' }),
        variantRow(53, { VARIANT_NAME: 'White L', COLOUR_NAME: 'White', SIZE: 3, SIZE_NAME: 'L', PRICE: '899.00', STOCK_QUANTITY: 0, VARIANT_IMAGE: 'white.png' }),
        variantRow(54, { VARIANT_NAME: 'Blue M', COLOUR_NAME: 'Blue', SIZE: 2, SIZE_NAME: 'M', PRICE: '949.00', STOCK_QUANTITY: 5, VARIANT_IMAGE: 'blue.png' }),
        variantRow(55, { VARIANT_NAME: 'Blue L', COLOUR_NAME: 'Blue', SIZE: 3, SIZE_NAME: 'L', PRICE: '949.00', STOCK_QUANTITY: 3, VARIANT_IMAGE: 'blue.png' }),
      ];

      let navigate: ReturnType<typeof vi.spyOn>;

      beforeEach(() => {
        TestBed.inject(AuthService).setSession(
          { id: '3', email: '', firstName: 'customer', lastName: '', userType: 'CUSTOMER' },
          tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 4 }),
        );
        navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      });

      /**
       * Presses Add to Cart and returns the shopping_cart/insert body. Once it is answered, a sized variant opens the
       * cart (no navigation before that); any other product stays here and re-reads the cart.
       */
      function addToCart(opensCart = true): unknown {
        navigate.mockClear();
        actionButtons()[0].click();
        fixture.detectChanges();
        const insert = http.expectOne('/api/shopping_cart/insert');
        expect(navigate).not.toHaveBeenCalled();
        insert.flush('Shopping cart item added successfully');
        if (opensCart) {
          expect(navigate).toHaveBeenCalledWith(['/cart']);
          http.expectNone('/api/shopping_cart/get?CUSTOMER_ID=4');
        } else {
          expect(navigate).not.toHaveBeenCalled();
          http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: [] });
        }
        fixture.detectChanges();
        return insert.request.body;
      }

      it('keeps Add to Cart and Buy Now off until a size is chosen, and says so when they are pressed', () => {
        openProduct5();
        expect(looksDisabled()).toEqual(['true', 'true']);
        expect(sizeError()).toBe('');

        actionButtons()[0].click();
        actionButtons()[1].click();
        fixture.detectChanges();
        http.expectNone('/api/shopping_cart/insert');
        expect(navigate).not.toHaveBeenCalled();
        expect(sizeError()).toBe('Please select a size.');
        // The sizes are brought into view, with the first one focused.
        expect(document.activeElement).toBe(optionButtons('size')[0]);
        expect(component.addedToCart()).toBe(false);

        chooseOption('size', 'M');
        expect(sizeError()).toBe('');
        expect(looksDisabled()).toEqual([null, null]);
        // CHANGED: with SIZE, M's ID.
        expect(addToCart()).toMatchObject({ PRODUCT_ID: 5, PRODUCT_VARIANT_ID: 32, SIZE: 2, QUANTITY: 1, UNIT_PRICE: 899 });
      });

      it('stays on the product with the message when the item with its size cannot be added', () => {
        openProduct5();
        chooseOption('size', 'M');

        actionButtons()[0].click();
        http.expectOne('/api/shopping_cart/insert').flush({ message: 'Only 1 left in stock.' }, { status: 400, statusText: 'Bad Request' });
        fixture.detectChanges();

        expect(TestBed.inject(ToastService).current()).toEqual({ type: 'error', message: 'Only 1 left in stock.' });
        expect(navigate).not.toHaveBeenCalled();
        http.expectNone('/api/shopping_cart/get?CUSTOMER_ID=4');
      });

      it('adds the colour and size chosen, with that colour\'s sizes, image and price', () => {
        openProduct5({ status: 'SUCCESS', data: SHIRT_VARIANTS });
        // CHANGED: the main product: no colour selected, every size offered. Product 5 has no image of its own, so the
        // gallery shows the first variant image without selecting that variant.
        // CHANGED: shows the placeholder: the main product's gallery never shows a variant's image.
        expect(optionChoices('colour')).toEqual([['White', 'available'], ['Blue', 'available']]);
        expect(optionChoices('size')).toEqual([['S', 'available'], ['M', 'available'], ['L', 'available']]);
        expect(fixture.nativeElement.querySelector('app-product-gallery .gallery__placeholder')?.getAttribute('aria-label'))
          .toBe('No image for Wireless Mouse');
        expect(priceParts()).toEqual(['₹799', '₹999', '20% OFF']);
        expect(looksDisabled()).toEqual(['true', 'true']);

        // White gives its sizes and image; L is out of stock in White.
        chooseOption('colour', 'White');
        expect(optionChoices('colour')).toEqual([['White', 'is-active'], ['Blue', 'available']]);
        expect(optionChoices('size')).toEqual([['S', 'available'], ['M', 'available'], ['L', 'is-out']]);
        expect(optionButtons('size').map((button) => button.disabled)).toEqual([false, false, true]);
        expect(mainImage()).toBe('/uploads/white.png');

        chooseOption('size', 'L');
        expect(texts('app-product-variant-selector .variant-selector__label')[1]).toBe('Size: -');
        chooseOption('size', 'M');
        // CHANGED: with SIZE, the chosen size's ID.
        expect(addToCart()).toMatchObject({ PRODUCT_ID: 5, PRODUCT_VARIANT_ID: 52, SIZE: 2, QUANTITY: 1, UNIT_PRICE: 899, TOTAL_AMOUNT: 899 });

        // CHANGED: another colour resets the size (Blue comes in M too): Blue's sizes are M and L only.
        chooseOption('colour', 'Blue');
        expect(texts('app-product-variant-selector .variant-selector__label').slice(0, 2)).toEqual(['Colour: Blue', 'Size: -']);
        expect(optionChoices('size')).toEqual([['M', 'available'], ['L', 'available']]);
        expect(looksDisabled()).toEqual(['true', 'true']);
        expect(mainImage()).toBe('/uploads/blue.png');
        actionButtons()[0].click();
        fixture.detectChanges();
        http.expectNone('/api/shopping_cart/insert');
        expect(sizeError()).toBe('Please select a size.');

        chooseOption('size', 'L');
        component.changeQuantity(1);
        expect(addToCart()).toMatchObject({ PRODUCT_ID: 5, PRODUCT_VARIANT_ID: 55, SIZE: 3, QUANTITY: 2, UNIT_PRICE: 949, TOTAL_AMOUNT: 1898 });

        // Back to White: the size is chosen again.
        chooseOption('colour', 'White');
        expect(texts('app-product-variant-selector .variant-selector__label').slice(0, 2)).toEqual(['Colour: White', 'Size: -']);
        expect(looksDisabled()).toEqual(['true', 'true']);
      });

      // CHANGED (new): clothing whose variants were saved without a size (like the dev shirt) offers the active sizes
      // of Admin → Size Management (sizes/get), and sends the chosen SIZE_ID with the selected variant.
      describe('from Size Management', () => {
        const labels = (): string[] => texts('app-product-variant-selector .variant-selector__label');
        const note = (): string => text('app-product-variant-selector .variant-selector__note');
        /** Two colours of a shirt, each saved as one variant without a size. */
        const COLOURS = [
          variantRow(41, { VARIANT_NAME: 'Charcoal', COLOUR_NAME: 'Charcoal', PRICE: '2000.00', STOCK_QUANTITY: 56 }),
          variantRow(42, { VARIANT_NAME: 'Navy', COLOUR_NAME: 'Navy', PRICE: '2100.00', STOCK_QUANTITY: 5 }),
        ];
        const ONE_SHIRT = [variantRow(41, { VARIANT_NAME: 'Charcoal S', PRICE: '2000.00', STOCK_QUANTITY: 56 })];

        // CHANGED: the main product first (its own SIZE, no variant), then a colour (variant) with its size.
        it('offers the listed sizes with none chosen, highlights the one picked and sends its ID as SIZE', () => {
          openProduct5({ status: 'SUCCESS', data: COLOURS });
          expect(labels().slice(0, 2)).toEqual(['Colour: -', 'Size: -']);
          expect(optionChoices('size')).toEqual([['S', 'available'], ['M', 'available'], ['L', 'available']]);
          expect(looksDisabled()).toEqual(['true', 'true']);

          actionButtons()[0].click();
          actionButtons()[1].click();
          fixture.detectChanges();
          http.expectNone('/api/shopping_cart/insert');
          expect(navigate).not.toHaveBeenCalled();
          expect(sizeError()).toBe('Please select a size.');
          expect(document.activeElement).toBe(optionButtons('size')[0]);

          // Chosen, then changed.
          chooseOption('size', 'L');
          chooseOption('size', 'M');
          expect(optionChoices('size')).toEqual([['S', 'available'], ['M', 'is-active'], ['L', 'available']]);
          expect(labels()[1]).toBe('Size: M');
          expect(sizeError()).toBe('');
          expect(looksDisabled()).toEqual([null, null]);
          expect(addToCart()).toEqual({
            PRODUCT_ID: 5, SELLER_ID: 26, PRODUCT_VARIANT_ID: null, SIZE: 2, QUANTITY: 1, UNIT_PRICE: 799, DISCOUNT: 0, TAX: 0, TOTAL_AMOUNT: 799,
            CUSTOMER_ID: 4, CREATED_BY: 3,
          });
          expect(TestBed.inject(ToastService).current()).toEqual({
            type: 'success', message: 'Wireless Mouse (Size M) added to your cart.',
          });

          // A colour (variant) clears the size.
          chooseOption('colour', 'Charcoal');
          expect(labels().slice(0, 2)).toEqual(['Colour: Charcoal', 'Size: -']);
          expect(looksDisabled()).toEqual(['true', 'true']);
          chooseOption('size', 'M');
          expect(addToCart()).toMatchObject({
            PRODUCT_ID: 5, SELLER_ID: 44, PRODUCT_VARIANT_ID: 41, SIZE: 2, QUANTITY: 1, UNIT_PRICE: 2000, TOTAL_AMOUNT: 2000,
          });
          expect(TestBed.inject(ToastService).current()).toEqual({
            type: 'success', message: 'Wireless Mouse (Charcoal, Size M) added to your cart.',
          });

          // Another colour (variant) clears the size.
          chooseOption('colour', 'Navy');
          expect(labels().slice(0, 2)).toEqual(['Colour: Navy', 'Size: -']);
          expect(optionChoices('size')).toEqual([['S', 'available'], ['M', 'available'], ['L', 'available']]);
          expect(looksDisabled()).toEqual(['true', 'true']);
          chooseOption('size', 'S');
          expect(addToCart()).toMatchObject({ PRODUCT_VARIANT_ID: 42, SIZE: 1, UNIT_PRICE: 2100 });
        });

        // CHANGED: the main product's (no variant selected).
        it('sends the chosen size with Buy Now too', () => {
          openProduct5({ status: 'SUCCESS', data: ONE_SHIRT });
          chooseOption('size', 'L');

          actionButtons()[1].click();
          fixture.detectChanges();
          const insert = http.expectOne('/api/shopping_cart/insert');
          expect(insert.request.body).toMatchObject({
            PRODUCT_ID: 5, SELLER_ID: 26, PRODUCT_VARIANT_ID: null, SIZE: 3, QUANTITY: 1, UNIT_PRICE: 799,
          });
          insert.flush('Shopping cart item added successfully');
          http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: [] });
          expect(TestBed.inject(ToastService).current()?.message).toBe(
            'The item is in your cart, but checkout could not be opened. Please continue from your cart.',
          );
        });

        it('offers only active sizes, in the API\'s order, with a size added in Admin included', () => {
          openProduct5({ status: 'SUCCESS', data: ONE_SHIRT }, {
            status: 'SUCCESS',
            data: [
              { SIZE_ID: 9, SIZE_NAME: 'XS' },
              { SIZE_ID: 1, SIZE_NAME: 'S' },
              { SIZE_ID: 2, SIZE_NAME: 'M', STATUS: 'INACTIVE' },
              { SIZE_ID: 3, SIZE_NAME: 'L', STATUS: 'ACTIVE' },
              { SIZE_ID: 12, SIZE_NAME: '3XL' },
            ],
          });

          expect(optionChoices('size')).toEqual([['XS', 'available'], ['S', 'available'], ['L', 'available'], ['3XL', 'available']]);
          chooseOption('size', '3XL');
          // CHANGED: the main product's (no variant selected).
          expect(addToCart()).toMatchObject({ PRODUCT_ID: 5, SIZE: 12 });
          cards()[0].click();
          fixture.detectChanges();
          chooseOption('size', '3XL');
          expect(addToCart()).toMatchObject({ PRODUCT_VARIANT_ID: 41, SIZE: 12 });
        });

        it('shows "No sizes available" and adds nothing when Size Management has no active size', () => {
          openProduct5({ status: 'SUCCESS', data: ONE_SHIRT }, { status: 'SUCCESS', data: [{ SIZE_ID: 1, SIZE_NAME: 'S', STATUS: 'INACTIVE' }] });
          // CHANGED: the main product stays in the page header and is not repeated in the variant list.
          expect(labels()).toEqual(['Size: -', 'Variant: - (1 available)']);
          expect(note()).toBe('No sizes available right now.');
          expect(optionButtons('size')).toHaveLength(0);
          expect(looksDisabled()).toEqual(['true', 'true']);

          actionButtons()[0].click();
          actionButtons()[1].click();
          fixture.detectChanges();
          http.expectNone('/api/shopping_cart/insert');
          expect(navigate).not.toHaveBeenCalled();
          expect(sizeError()).toBe('No sizes are available for this product right now, so it cannot be added to the cart.');
          expect(note()).toBe('');
          expect(component.addedToCart()).toBe(false);
        });

        it('waits for the size list, and adds nothing when it cannot be loaded', () => {
          openProduct5({ status: 'SUCCESS', data: ONE_SHIRT }, null);
          expect(text('.product-detail__info > p[role="status"]')).toBe('Loading variants…');
          expect(actionButtons().map((button) => button.disabled)).toEqual([true, true]);
          const sizes = http.expectOne(SIZES_URL);
          expect(sizes.request.headers.get('Authorization')).toMatch(/^Bearer /);
          sizes.flush('Server error', { status: 500, statusText: 'Server Error' });
          fixture.detectChanges();

          expect(note()).toBe('Sizes could not be loaded. Please try again later.');
          expect(looksDisabled()).toEqual(['true', 'true']);
          actionButtons()[0].click();
          fixture.detectChanges();
          http.expectNone('/api/shopping_cart/insert');
          expect(sizeError()).toBe('Sizes could not be loaded. Please try again later.');
          // The customer stays signed in.
          expect(TestBed.inject(AuthService).isAuthenticated()).toBe(true);
        });

        it('does not offer a variant whose own size is no longer in Size Management', () => {
          // M (2) was deleted: Brown M (32) is not offered.
          openProduct5(undefined, { status: 'SUCCESS', data: [{ SIZE_ID: 1, SIZE_NAME: 'S' }, { SIZE_ID: 3, SIZE_NAME: 'L' }] });

          expect(cardLabels()).toEqual([['Black Leather dongle', 'Out of stock'], ['Grey', 'In stock']]);
          expect(optionChoices('colour').map(([value]) => value)).toEqual(['Black', 'Grey']);
          // CHANGED: nothing selected (the main product); the only size left is Grey's own L.
          expect(labels().slice(0, 2)).toEqual(['Colour: -', 'Size: -']);
          expect(optionChoices('size')).toEqual([['L', 'available']]);
        });

        it('reads the size list fresh for each product opened', () => {
          openProduct5({ status: 'SUCCESS', data: ONE_SHIRT });
          expect(optionChoices('size').map(([value]) => value)).toEqual(['S', 'M', 'L']);

          openProduct(6, { status: 'SUCCESS', data: [variantRow(61, { PRODUCT_ID: 6, VARIANT_NAME: 'Olive', STOCK_QUANTITY: 3 })] }, {
            status: 'SUCCESS',
            data: [...SIZE_LIST.data, { SIZE_ID: 4, SIZE_NAME: 'XL' }],
          });
          expect(optionChoices('size').map(([value]) => value)).toEqual(['S', 'M', 'L', 'XL']);
          expect(labels()[0]).toBe('Size: -');
        });
      });

      // CHANGED (new)
      describe('sizes are for clothing only', () => {
        /** Electronics product 4 ("Wireless Mouse Updated", seller 25) whose variants were saved with sizes. */
        const SIZED_ELECTRONICS = [
          variantRow(42, { PRODUCT_ID: 4, VARIANT_NAME: 'Black S', COLOUR_NAME: 'Black', SIZE: 1, SIZE_NAME: 'S', PRICE: '749.00', STOCK_QUANTITY: 4 }),
          variantRow(43, { PRODUCT_ID: 4, VARIANT_NAME: 'Black M', COLOUR_NAME: 'Black', SIZE: 2, SIZE_NAME: 'M', PRICE: '749.00', STOCK_QUANTITY: 4 }),
        ];

        it('shows no Size for a product that is not clothing, and adds it as before with SIZE null', () => {
          openProduct(4, { status: 'SUCCESS', data: SIZED_ELECTRONICS }, null);
          // CHANGED: the size list is not read for it.
          http.expectNone(SIZES_URL);

          expect(fixture.nativeElement.querySelector('[aria-labelledby="variant-option-size"]')).toBeNull();
          // CHANGED: nothing selected (the main product).
          expect(texts('app-product-variant-selector .variant-selector__label')).toEqual(['Colour: -', 'Variant: - (2 available)']);
          expect(looksDisabled()).toEqual([null, null]);

          // Stays here with "Added to cart" (no cart navigation), as before.
          // CHANGED: the main product, then its variant (its size is not sent either).
          expect(addToCart(false)).toEqual({
            PRODUCT_ID: 4, SELLER_ID: 25, PRODUCT_VARIANT_ID: null, SIZE: null, QUANTITY: 1, UNIT_PRICE: 749, DISCOUNT: 0, TAX: 0, TOTAL_AMOUNT: 749,
            CUSTOMER_ID: 4, CREATED_BY: 3,
          });
          expect(component.addedToCart()).toBe(true);
          cards()[0].click();
          fixture.detectChanges();
          expect(texts('app-product-variant-selector .variant-selector__label')).toEqual(['Colour: Black', 'Variant: Black S (2 available)']);
          expect(addToCart(false)).toMatchObject({ PRODUCT_ID: 4, PRODUCT_VARIANT_ID: 42, SIZE: null, UNIT_PRICE: 749 });
          expect(component.addedToCart()).toBe(true);
          expect(component.selectionError()).toBe('');
        });

        it('lets the variants decide while the category\'s name is unknown', () => {
          // Product 10, here in category 9, which the category list does not name.
          fixture.componentRef.setInput('id', '10');
          fixture.detectChanges();
          http.expectOne(productUrl(10)).flush({ status: 'SUCCESS', data: [{ ...PRODUCT_ROWS[4], CATEGORY_ID: 9 }] });
          answerSessionCart(); // CHANGED: the cart read the sign-in starts (CartService).
          fixture.detectChanges();
          http.expectOne(variantUrl(10)).flush({
            status: 'SUCCESS',
            data: SIZED_ELECTRONICS.map((row) => ({ ...row, PRODUCT_ID: 10 })),
          });
          fixture.detectChanges();

          expect(optionChoices('size')).toEqual([['S', 'available'], ['M', 'available']]);
          expect(looksDisabled()).toEqual(['true', 'true']);
        });
      });

      // CHANGED (new): a size the customer chose is never sent without its ID.
      it('adds nothing when the chosen size has no ID, and says so', () => {
        openProduct5({
          status: 'SUCCESS',
          data: [
            variantRow(56, { VARIANT_NAME: 'Red M', COLOUR_NAME: 'Red', SIZE: 'M', SIZE_NAME: 'M', STOCK_QUANTITY: 4 }),
            variantRow(57, { VARIANT_NAME: 'Red L', COLOUR_NAME: 'Red', SIZE: 'L', SIZE_NAME: 'L', STOCK_QUANTITY: 4 }),
          ],
        });
        chooseOption('size', 'M');

        actionButtons()[0].click();
        actionButtons()[1].click();
        fixture.detectChanges();

        http.expectNone('/api/shopping_cart/insert');
        expect(navigate).not.toHaveBeenCalled();
        expect(TestBed.inject(ToastService).current()).toEqual({
          type: 'error', message: 'This product cannot be added to the cart right now. Size details are missing.',
        });
      });

      // CHANGED (new): variants that send their size only as an ID (SIZE, no SIZE_NAME).
      describe('sent as a size ID only', () => {
        // CHANGED: SIZES_URL moved up (shared).

        it('names the sizes from the size list, with none chosen until the customer picks one', () => {
          openProduct5({
            status: 'SUCCESS',
            data: [
              variantRow(61, { VARIANT_NAME: 'Charcoal S', SIZE: 1, PRICE: '2000.00', STOCK_QUANTITY: 4 }),
              variantRow(62, { VARIANT_NAME: 'Charcoal M', SIZE: 2, PRICE: '2000.00', STOCK_QUANTITY: 6 }),
            ],
          }, null);
          expect(text('.product-detail__info > p[role="status"]')).toBe('Loading variants…');
          const sizes = http.expectOne(SIZES_URL);
          expect(sizes.request.headers.get('Authorization')).toMatch(/^Bearer /);
          sizes.flush({ status: 'SUCCESS', data: [{ SIZE_ID: 1, SIZE_NAME: 'S' }, { SIZE_ID: 2, SIZE_NAME: 'M' }, { SIZE_ID: 3, SIZE_NAME: 'L' }] });
          fixture.detectChanges();

          expect(optionChoices('size')).toEqual([['S', 'available'], ['M', 'available']]);
          expect(texts('app-product-variant-selector .variant-selector__label')[0]).toBe('Size: -');
          expect(looksDisabled()).toEqual(['true', 'true']);

          chooseOption('size', 'M');
          expect(optionChoices('size')).toEqual([['S', 'available'], ['M', 'is-active']]);
          expect(addToCart()).toMatchObject({ PRODUCT_ID: 5, PRODUCT_VARIANT_ID: 62, SIZE: 2, UNIT_PRICE: 2000 });
        });

        it('shows the one size of a single variant by its name when the size list is refused, and sends its ID', () => {
          openProduct5({
            status: 'SUCCESS',
            data: [variantRow(6, { VARIANT_NAME: 'Charcoal S', SIZE: 1, PRICE: '2000.00', STOCK_QUANTITY: 87 })],
          }, null);
          http.expectOne(SIZES_URL).flush({ status: 'FAILED', message: 'Access denied' }, { status: 401, statusText: 'Unauthorized' });
          fixture.detectChanges();

          // The customer stays signed in, and still has to pick the size.
          expect(TestBed.inject(AuthService).isAuthenticated()).toBe(true);
          expect(optionChoices('size')).toEqual([['Charcoal S', 'available']]);
          expect(looksDisabled()).toEqual(['true', 'true']);
          actionButtons()[1].click();
          fixture.detectChanges();
          http.expectNone('/api/shopping_cart/insert');
          expect(sizeError()).toBe('Please select a size.');

          chooseOption('size', 'Charcoal S');
          expect(addToCart()).toMatchObject({ PRODUCT_ID: 5, PRODUCT_VARIANT_ID: 6, SIZE: 1, QUANTITY: 1 });
        });
      });
    });

    it('updates price, image and stock for the clicked variant and disables the buttons when it is out of stock', () => {
      openProduct5();

      cards()[0].click();
      fixture.detectChanges();
      flushVariantImages(); // CHANGED (new): the variant has no images of its own besides VARIANT_IMAGE

      expect(text('.product-detail__price')).toBe('₹40,000');
      expect(mainImage()).toBe('/uploads/Screenshot%202026-10-21%20151737.png');
      expect(text('.product-detail__quantity app-badge')).toBe('Out of stock');
      expect(actionButtons().map((button) => button.disabled)).toEqual([true, true]);

      // A variant image missing on the server shows the empty-gallery placeholder, never the product image.
      (fixture.nativeElement.querySelector('app-product-gallery .gallery__main img') as HTMLImageElement)
        .dispatchEvent(new Event('error'));
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('app-product-gallery .gallery__placeholder')?.getAttribute('aria-label'))
        .toBe('No image for Wireless Mouse');

      cards()[2].click();
      fixture.detectChanges();
      expect(text('.product-detail__price')).toBe('₹850');
      expect(actionButtons().map((button) => button.disabled)).toEqual([false, false]);
    });

    it('adds the selected variant with its VARIANT_ID, PRICE and SELLER_ID, else the product\'s seller', () => {
      TestBed.inject(AuthService).setSession(
        { id: '3', email: '', firstName: 'customer', lastName: '', userType: 'CUSTOMER' },
        tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 4 }),
      );
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      openProduct5();
      // CHANGED: Brown's size first.
      chooseOption('size', 'M');

      component.changeQuantity(1);
      component.addToCart();
      const insert = http.expectOne('/api/shopping_cart/insert');
      // CHANGED: with SIZE, M's ID.
      expect(insert.request.body).toMatchObject({
        PRODUCT_ID: 5, SELLER_ID: 44, PRODUCT_VARIANT_ID: 32, SIZE: 2, QUANTITY: 2, UNIT_PRICE: 899, TOTAL_AMOUNT: 1798,
      });
      insert.flush('Shopping cart item added successfully');
      // CHANGED: a size was chosen, so the cart opens (it reads the cart itself).
      expect(navigate).toHaveBeenCalledWith(['/cart']);
      http.expectNone('/api/shopping_cart/get?CUSTOMER_ID=4');
      fixture.detectChanges();

      // "Grey" has no SELLER_ID, so the product's seller (26) is sent.
      cards()[2].click();
      fixture.detectChanges();
      component.addToCart();
      expect(http.expectOne('/api/shopping_cart/insert').request.body).toMatchObject({
        PRODUCT_ID: 5, SELLER_ID: 26, PRODUCT_VARIANT_ID: 33, SIZE: 3, UNIT_PRICE: 850,
      });
    });

    // CHANGED: the gallery heart sends POST wishlist/manage { PRODUCT_ID, PRODUCT_VARIANT_ID, ACTION } (it was PUT
    // wishlist/save_for_later { CART_ID, VARIANT_ID }), with the variant chosen on this page, else null for the main
    // product, and is filled only when that item is in the wishlist.
    describe('gallery heart', () => {
      const heartButton = (): HTMLButtonElement =>
        fixture.nativeElement.querySelector('app-product-gallery .gallery__wish button');
      const heartActive = (): boolean =>
        fixture.nativeElement.querySelector('app-product-gallery .gallery__wish').classList.contains('is-active');

      /** Reads the customer's wishlist once (wishlist/get) with these saved items of product 5 (null: the main product). */
      function syncWishlist(variantIds: (number | null)[]): void {
        TestBed.inject(WishlistService).sync();
        http.expectOne('/api/wishlist/get?LIMIT=100&OFFSET=0').flush({
          status: true,
          data: variantIds.map((variantId) => ({
            CUSTOMER_ID: 4, PRODUCT_ID: 5, PRODUCT_VARIANT_ID: variantId, PRODUCT_NAME: 'Wireless Mouse', SELLING_PRICE: '799.00',
          })),
        });
        fixture.detectChanges();
      }

      /** Taps the heart and returns the POST wishlist/manage body (answered with success); no cart call is made. */
      function tapHeart(): unknown {
        component.toggleWishlist();
        http.expectNone('/api/shopping_cart/insert');
        const request = http.expectOne('/api/wishlist/manage');
        expect(request.request.method).toBe('POST');
        const body = request.request.body as { PRODUCT_ID: number; PRODUCT_VARIANT_ID: number | null; ACTION: string };
        request.flush({
          status: true,
          message: body.ACTION === 'ADD' ? 'ADDED TO WISHLIST' : 'REMOVED FROM WISHLIST',
          data: { CUSTOMER_ID: 4, PRODUCT_ID: body.PRODUCT_ID, PRODUCT_VARIANT_ID: body.PRODUCT_VARIANT_ID },
        });
        fixture.detectChanges();
        return body;
      }

      beforeEach(() => {
        TestBed.inject(AuthService).setSession(
          { id: '3', email: '', firstName: 'customer', lastName: '', userType: 'CUSTOMER' },
          tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 4 }),
        );
      });

      // CHANGED: the main product, PRODUCT_VARIANT_ID null (it was the first variant in stock, Brown 32).
      it('adds the main product until the customer selects a variant, never the first variant', () => {
        openProduct5();
        syncWishlist([]);
        expect(heartActive()).toBe(false);
        expect(tapHeart()).toEqual({ PRODUCT_ID: 5, PRODUCT_VARIANT_ID: null, ACTION: 'ADD' });
        expect(heartActive()).toBe(true);

        // Brown (32), the first in stock, was not saved: its heart is empty.
        cards()[1].click();
        fixture.detectChanges();
        expect(heartActive()).toBe(false);
      });

      // CHANGED: the main product's heart is empty although Brown (32) is saved.
      it('follows the selected variant: filled for a saved one, and adds the one the customer picks', () => {
        openProduct5();
        syncWishlist([32]);
        expect(heartActive()).toBe(false);
        cards()[1].click();
        fixture.detectChanges();
        expect(heartActive()).toBe(true);

        // Grey (33) is not saved, although Brown (32) of the same product is.
        cards()[2].click();
        fixture.detectChanges();
        expect(heartActive()).toBe(false);
        expect(tapHeart()).toEqual({ PRODUCT_ID: 5, PRODUCT_VARIANT_ID: 33, ACTION: 'ADD' });
        expect(heartActive()).toBe(true);
      });

      // CHANGED: the variant is selected first (none is by default); and the saved main product is removed with null.
      it('removes the selected variant, or the main product, when its filled heart is tapped', () => {
        openProduct5();
        syncWishlist([32, null]);
        expect(heartActive()).toBe(true);
        expect(tapHeart()).toEqual({ PRODUCT_ID: 5, PRODUCT_VARIANT_ID: null, ACTION: 'REMOVE' });
        expect(heartActive()).toBe(false);

        cards()[1].click();
        fixture.detectChanges();
        expect(tapHeart()).toEqual({ PRODUCT_ID: 5, PRODUCT_VARIANT_ID: 32, ACTION: 'REMOVE' });
        expect(heartActive()).toBe(false);
      });

      // CHANGED: a product with one variant opens on the main product too; its card selects the variant.
      it('sends the only variant of a product that has one once its card is selected, even when it is out of stock', () => {
        openProduct5({ status: 'SUCCESS', data: [PRODUCT_5_VARIANTS[0]] });
        syncWishlist([]);
        cards()[0].click();
        fixture.detectChanges();
        expect(tapHeart()).toEqual({ PRODUCT_ID: 5, PRODUCT_VARIANT_ID: 31, ACTION: 'ADD' });
      });

      // CHANGED: the main product when they cannot be loaded (it was the products/get row's VARIANT_ID, 16).
      it('is off while the variants load, and adds the main product when they cannot be loaded', () => {
        fixture.componentRef.setInput('id', '5');
        fixture.detectChanges();
        flushProduct(5);
        syncWishlist([]);
        expect(heartButton().disabled).toBe(true);
        component.toggleWishlist();
        http.expectNone('/api/wishlist/manage');

        http.expectOne(variantUrl(5)).flush({ status: 'FAILURE', message: 'Variants are unavailable' });
        fixture.detectChanges();
        expect(heartButton().disabled).toBe(false);
        expect(tapHeart()).toEqual({ PRODUCT_ID: 5, PRODUCT_VARIANT_ID: null, ACTION: 'ADD' });
      });
    });

    it('disables the buttons while loading, then shows an error with Retry and today\'s cart behaviour', () => {
      fixture.componentRef.setInput('id', '5');
      fixture.detectChanges();
      flushProduct(5);
      expect(text('.product-detail__info > p[role="status"]')).toBe('Loading variants…');
      expect(actionButtons().map((button) => button.disabled)).toEqual([true, true]);

      http.expectOne(variantUrl(5)).flush({ status: 'FAILURE', message: 'Variants are unavailable' });
      fixture.detectChanges();
      // CHANGED: a fixed message for customers (it showed the backend's text).
      expect(text('.product-detail__info app-alert')).toBe('Product options could not be loaded. Please try again. Try again');
      expect(cards()).toHaveLength(0);
      expect(priceParts()).toEqual(['₹799', '₹999', '20% OFF']);
      // CHANGED: product 5 is clothing (Fashion): without its options no size can be chosen, so the buttons stay off
      // (Electronics keep today's cart behaviour: see "sizes are for clothing only").
      expect(actionButtons().map((button) => button.disabled)).toEqual([true, true]);

      (fixture.nativeElement.querySelector('.product-detail__info app-alert button') as HTMLButtonElement).click();
      fixture.detectChanges();
      http.expectOne(variantUrl(5)).flush({ status: 'SUCCESS', data: PRODUCT_5_VARIANTS });
      fixture.detectChanges();
      // CHANGED: then the size list (the options wait for it).
      expect(text('.product-detail__info > p[role="status"]')).toBe('Loading variants…');
      flushSizes();
      expect(cards()).toHaveLength(3);
    });

    // CHANGED (new): replaces the Variants tab table test.
    it('shows the selected variant\'s details with "-" for empty values and image fallbacks', () => {
      openProduct5();
      // CHANGED: shown once the size is chosen.
      expect(fixture.nativeElement.querySelector('app-product-variant-details')).toBeNull();
      chooseOption('size', 'M');
      const facts = (): string[] => texts('app-product-variant-details .variant-details__facts dt, app-product-variant-details .variant-details__facts dd');
      const detailsImage = (): HTMLImageElement | null => fixture.nativeElement.querySelector('app-product-variant-details img');
      const cardImages = (): (string | null)[] =>
        cards().map((card) => card.querySelector('img')?.getAttribute('src') ?? null);

      expect(text('app-product-variant-details .variant-details__name')).toBe('Brown');
      expect(text('app-product-variant-details .variant-details__options')).toBe('Brown / M / Leather');
      expect(text('app-product-variant-details .variant-details__price')).toBe('₹899');
      expect(text('app-product-variant-details app-badge')).toBe('Only 3 left');
      expect(facts()).toEqual(['SKU', 'SKU00032', 'Barcode', '8901234', 'Weight', '0.25', 'Sold by', 'Arun Kumar']);
      // Brown has no VARIANT_IMAGE, so its image area is empty.
      expect(detailsImage()).toBeNull();
      expect(fixture.nativeElement.querySelector('app-product-variant-details .variant-details__image[role="img"]')
        ?.getAttribute('aria-label')).toBe('No image for Brown');
      expect(cardImages()).toEqual([
        '/uploads/Screenshot%202026-10-21%20151737.png',
        null,
        null,
      ]);

      cards()[2].click();
      fixture.detectChanges();
      expect(facts()).toEqual(['SKU', 'SKU00033', 'Barcode', '-', 'Weight', '-', 'Sold by', '-']);
      expect(text('app-product-variant-details app-badge')).toBe('In stock');

      // A failed variant image leaves both variant image areas empty.
      cards()[0].click();
      fixture.detectChanges();
      expect(detailsImage()?.getAttribute('src')).toBe('/uploads/Screenshot%202026-10-21%20151737.png');
      detailsImage()?.dispatchEvent(new Event('error'));
      cards()[0].querySelector('img')?.dispatchEvent(new Event('error'));
      fixture.detectChanges();
      expect(detailsImage()).toBeNull();
      expect(cardImages()[0]).toBeNull();
    });

    it('shows the product facts and the selected variant in Specifications', () => {
      openProduct5();
      // CHANGED: the variant is shown once its size is chosen.
      chooseOption('size', 'M');
      openTab('specifications');

      const specs = Array.from(
        fixture.nativeElement.querySelectorAll('app-product-info-tabs .tabs__specs') as NodeListOf<HTMLElement>,
        (list) => Array.from(list.children, (cell) => cell.textContent?.trim()),
      );
      expect(specs).toEqual([
        ['Category', 'Fashion', 'Subcategory', '-', 'Brand', '-'],
        [
          'Variant', 'Brown', 'SKU', 'SKU00032', 'Barcode', '8901234', 'Size', 'M', 'Colour', 'Brown',
          'Material', 'Leather', 'Weight', '0.25', 'Price', '₹899', 'Stock', '3', 'Status', 'Active',
          'Seller', 'Arun Kumar',
        ],
      ]);
    });
  });

  // CHANGED (new): Buy Now adds the item, reads its cart row back and opens checkout for that row only
  // (/checkout/address?cartId=…, then Payment). A guest signs in first and the page carries on afterwards.
  // CHANGED (new): a selection already in the cart shows Go to Cart instead of Add to Cart, and is never added again.
  describe('Go to Cart', () => {
    let navigate: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    });

    const buttonLabels = (): string[] => actionButtons().map((button) => (button.textContent ?? '').trim());

    function signInAs(customerId: number): void {
      TestBed.inject(AuthService).setSession(
        { id: String(customerId), email: '', firstName: 'customer', lastName: '', userType: 'CUSTOMER' },
        tokenWithClaims({ USER_ID: customerId, CUSTOMER_ID: customerId }),
      );
    }

    /** A shopping_cart/get row of customer 4: product `productId`'s main product (`variantId` null) or a variant. */
    const cartRow = (cartId: number, productId: number, variantId: number | null, extra: Record<string, unknown> = {}) => ({
      CART_ID: cartId, PRODUCT_ID: productId, CUSTOMER_ID: 4, VARIANT_ID: variantId, PRODUCT_VARIANT_ID: variantId,
      CART_QUANTITY: 1, PRODUCT_NAME: `Product ${productId}`, UNIT_PRICE: '749.00', SAVE_FOR_LATER: 0, ...extra,
    });
    const GALAXY_IN_CART = cartRow(70, 3, null, { UNIT_PRICE: '75000.00' });

    /** Answers the products/get?PRODUCT_ID=<id> status checks the cart makes for the rows it reads. */
    function flushProductChecks(): void {
      for (const request of http.match((req) => req.url === '/api/products/get' && !req.params.has('STATUS') && req.params.has('PRODUCT_ID'))) {
        request.flush({ status: 'SUCCESS', data: PRODUCT_ROWS.filter((row) => String(row['PRODUCT_ID']) === request.request.params.get('PRODUCT_ID')) });
      }
    }

    /** A new Product View of `productId` (the services, and so the cart, stay as they are). */
    function createPage(productId: number): void {
      fixture = TestBed.createComponent(ProductDetail);
      component = fixture.componentInstance as unknown as ProductDetailHarness;
      fixture.componentRef.setInput('id', String(productId));
      fixture.detectChanges();
      http.match('/api/wishlist/get?LIMIT=100&OFFSET=0').forEach((request) => request.flush({ status: true, data: [] }));
    }

    /** Leaves this page and opens `productId` again, as navigating back to it does. */
    function reopen(productId: number): void {
      fixture.destroy();
      createPage(productId);
    }

    /**
     * The page after a reload for signed-in customer 4, whose cart holds `rows`: the one shopping_cart/get the session
     * starts (CartService), then the product, its variants and (for clothing) the size list.
     */
    function openSignedIn(productId: number, variants: Record<string, unknown>[], rows: Record<string, unknown>[]): void {
      fixture.destroy();
      signInAs(4);
      createPage(productId);
      http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: rows });
      flushProductChecks();
      flushProduct(productId);
      http.expectOne(variantUrl(productId)).flush({ status: 'SUCCESS', data: variants });
      fixture.detectChanges();
      flushSizes();
    }

    it('shows Go to Cart for a product in the customer\'s cart after a reload, from the session\'s one cart read', () => {
      openSignedIn(3, [], [GALAXY_IN_CART]);

      expect(buttonLabels()).toEqual(['Go to Cart', 'Buy Now']);
      expect(fixture.nativeElement.querySelector('.product-detail__actions app-button')?.getAttribute('variant')).toBe('accent');
      actionButtons()[0].click();
      expect(navigate).toHaveBeenCalledWith(['/cart']);
      http.expectNone('/api/shopping_cart/insert');
      // No cart read of the page's own: the session's was enough.
      http.expectNone('/api/shopping_cart/get?CUSTOMER_ID=4');

      // Back to the product later in the session: still Go to Cart, still no cart read.
      reopen(3);
      flushProduct(3);
      http.expectOne(variantUrl(3)).flush({ status: 'SUCCESS', data: [] });
      fixture.detectChanges();
      expect(buttonLabels()).toEqual(['Go to Cart', 'Buy Now']);
      http.expectNone('/api/shopping_cart/get?CUSTOMER_ID=4');
    });

    it('checks the selected product and variant together, and follows the cart as it changes', () => {
      const MOUSE_COLOURS = [
        variantRow(41, { PRODUCT_ID: 4, VARIANT_NAME: 'Black', COLOUR_NAME: 'Black', PRICE: '799.00', STOCK_QUANTITY: 4 }),
        variantRow(42, { PRODUCT_ID: 4, VARIANT_NAME: 'White', COLOUR_NAME: 'White', PRICE: '829.00', STOCK_QUANTITY: 4 }),
      ];
      // Only the Black variant of product 4 is in the cart.
      openSignedIn(4, MOUSE_COLOURS, [cartRow(71, 4, 41)]);
      expect(buttonLabels()).toEqual(['Add to Cart', 'Buy Now']);
      chooseOption('colour', 'Black');
      flushVariantImages();
      expect(buttonLabels()).toEqual(['Go to Cart', 'Buy Now']);
      chooseOption('colour', 'White');
      flushVariantImages();
      expect(buttonLabels()).toEqual(['Add to Cart', 'Buy Now']);

      // White is added: Go to Cart once the cart read after the add has it.
      actionButtons()[0].click();
      fixture.detectChanges();
      const insert = http.expectOne('/api/shopping_cart/insert');
      expect(insert.request.body).toMatchObject({ PRODUCT_ID: 4, PRODUCT_VARIANT_ID: 42, UNIT_PRICE: 829 });
      insert.flush('Shopping cart item added successfully');
      http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: [cartRow(71, 4, 41), cartRow(72, 4, 42)] });
      flushProductChecks();
      fixture.detectChanges();
      expect(buttonLabels()).toEqual(['Go to Cart', 'Buy Now']);

      // Removed from the cart (as on the Cart page): Add to Cart again.
      const cart = TestBed.inject(CartService);
      cart.removeItem(cart.items().find((row) => row.apiDetails?.cartId === '72')!);
      fixture.detectChanges();
      expect(buttonLabels()).toEqual(['Add to Cart', 'Buy Now']);
    });

    it('tells sizes apart: a clothing colour shows Go to Cart only in the size that is in the cart', () => {
      const SHIRT_COLOURS = [
        variantRow(41, { VARIANT_NAME: 'Charcoal', COLOUR_NAME: 'Charcoal', PRICE: '2000.00', STOCK_QUANTITY: 56 }),
        variantRow(42, { VARIANT_NAME: 'Navy', COLOUR_NAME: 'Navy', PRICE: '2100.00', STOCK_QUANTITY: 5 }),
      ];
      openSignedIn(5, SHIRT_COLOURS, [cartRow(73, 5, 41, { SIZE_ID: 2, SIZE_NAME: 'M', UNIT_PRICE: '2000.00' })]);
      // No size chosen yet: Add to Cart (which asks for one).
      expect(buttonLabels()).toEqual(['Add to Cart', 'Buy Now']);

      chooseOption('colour', 'Charcoal');
      flushVariantImages();
      expect(buttonLabels()).toEqual(['Add to Cart', 'Buy Now']);
      chooseOption('size', 'M');
      expect(buttonLabels()).toEqual(['Go to Cart', 'Buy Now']);
      chooseOption('size', 'L');
      expect(buttonLabels()).toEqual(['Add to Cart', 'Buy Now']);
      chooseOption('colour', 'Navy');
      flushVariantImages();
      chooseOption('size', 'M');
      expect(buttonLabels()).toEqual(['Add to Cart', 'Buy Now']);
    });

    it('shows a guest Go to Cart for what they added, also when they come back, and adds it only once', () => {
      // Product 3 is open for a guest.
      actionButtons()[0].click();
      fixture.detectChanges();
      expect(buttonLabels()).toEqual(['Go to Cart', 'Buy Now']);

      reopen(3);
      flushProduct(3);
      http.expectOne(variantUrl(3)).flush({ status: 'SUCCESS', data: [] });
      fixture.detectChanges();
      expect(buttonLabels()).toEqual(['Go to Cart', 'Buy Now']);
      actionButtons()[0].click();

      expect(navigate).toHaveBeenLastCalledWith(['/cart']);
      expect(TestBed.inject(CartService).guestItems().map((row) => row.quantity)).toEqual([1]);
      http.expectNone((request) => request.url.includes('/shopping_cart/'));
    });

    it('waits for the session\'s cart read when pressed before it is in, then adds nothing the cart already has', () => {
      // Product 3 is open; the customer signs in and presses Add to Cart before their cart is read.
      signInAs(4);
      component.addToCart();
      fixture.detectChanges();
      http.expectNone('/api/shopping_cart/insert');
      // One read, shared with the session's.
      http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: [GALAXY_IN_CART] });
      flushProductChecks();
      fixture.detectChanges();

      http.expectNone('/api/shopping_cart/insert');
      expect(TestBed.inject(ToastService).current()).toEqual({
        type: 'success', message: 'Samsung Galaxy S25 is already in your cart.',
      });
      expect(buttonLabels()).toEqual(['Go to Cart', 'Buy Now']);
    });

    it('orders the row already in the cart when Buy Now is pressed before the cart read is in', () => {
      signInAs(4);
      actionButtons()[1].click();
      fixture.detectChanges();
      // Buy Now shows its loader while the cart is read.
      expect(actionButtons().map((button) => button.getAttribute('aria-busy'))).toEqual([null, 'true']);
      http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: [GALAXY_IN_CART] });
      flushProductChecks();
      fixture.detectChanges();

      http.expectNone('/api/shopping_cart/insert');
      expect(navigate).toHaveBeenLastCalledWith(['/checkout/address'], { queryParams: { cartId: '70' } });
    });

    it('never shows another customer\'s cart: a different customer signing in on this device sees Add to Cart', () => {
      openSignedIn(3, [], [GALAXY_IN_CART]);
      expect(buttonLabels()).toEqual(['Go to Cart', 'Buy Now']);

      // Customer 5 signs in on this device: customer 4's rows are not theirs, and their own cart is empty.
      signInAs(5);
      fixture.detectChanges();
      http.match('/api/wishlist/get?LIMIT=100&OFFSET=0').forEach((request) => request.flush({ status: true, data: [] }));
      expect(buttonLabels()).toEqual(['Add to Cart', 'Buy Now']);
      http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=5').flush({ success: true, data: [] });
      fixture.detectChanges();
      expect(buttonLabels()).toEqual(['Add to Cart', 'Buy Now']);
      expect(TestBed.inject(CartService).items()).toEqual([]);
    });
  });

  describe('Buy Now', () => {
    /** One shopping_cart/get row of product 5 for customer 4. */
    const cartRow = (cartId: number, variantId: number, quantity: number, extra: Record<string, unknown> = {}) => ({
      CART_ID: cartId, PRODUCT_ID: 5, SELLER_ID: 44, CUSTOMER_ID: 4, PRODUCT_VARIANT_ID: variantId,
      CART_QUANTITY: quantity, PRODUCT_NAME: 'Wireless Mouse', UNIT_PRICE: '899.00', SAVE_FOR_LATER: 0, ...extra,
    });
    let navigate: ReturnType<typeof vi.spyOn>;
    let toast: ToastService;

    beforeEach(() => {
      navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      toast = TestBed.inject(ToastService);
    });

    function signIn(): void {
      TestBed.inject(AuthService).setSession(
        { id: '3', email: '', firstName: 'customer', lastName: '', userType: 'CUSTOMER' },
        tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 4 }),
      );
    }

    /** Answers the products/get?PRODUCT_ID=<id> status checks the cart makes for the rows it reads. */
    function flushProductChecks(): void {
      for (const request of http.match((req) => req.url === '/api/products/get' && !req.params.has('STATUS') && req.params.has('PRODUCT_ID'))) {
        request.flush({ status: 'SUCCESS', data: PRODUCT_ROWS.filter((row) => String(row['PRODUCT_ID']) === request.request.params.get('PRODUCT_ID')) });
      }
    }

    /** Presses Buy Now, answers shopping_cart/insert, and returns its body. */
    function buyNow(): unknown {
      actionButtons()[1].click();
      fixture.detectChanges();
      const insert = http.expectOne('/api/shopping_cart/insert');
      insert.flush('Shopping cart item added successfully');
      return insert.request.body;
    }

    it('adds the selected option and quantity, then opens Delivery Address for that cart row only', () => {
      signIn();
      openProduct5();
      // CHANGED: Brown's size first.
      chooseOption('size', 'M');
      component.changeQuantity(1);

      actionButtons()[1].click();
      fixture.detectChanges();
      // Both buttons are off while it runs; only Buy Now shows the loader.
      expect(actionButtons().map((button) => button.disabled)).toEqual([true, true]);
      expect(actionButtons().map((button) => button.getAttribute('aria-busy'))).toEqual([null, 'true']);

      const insert = http.expectOne('/api/shopping_cart/insert');
      // CHANGED: with SIZE, M's ID (the same body as Add to Cart).
      expect(insert.request.body).toMatchObject({
        PRODUCT_ID: 5, SELLER_ID: 44, PRODUCT_VARIANT_ID: 32, SIZE: 2, QUANTITY: 2, UNIT_PRICE: 899, TOTAL_AMOUNT: 1798, CUSTOMER_ID: 4,
      });
      insert.flush('Shopping cart item added successfully');
      // The cart also holds another option (90) and this option saved for later (95); the insert made 101.
      http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({
        success: true,
        data: [cartRow(90, 33, 1), cartRow(95, 32, 1, { SAVE_FOR_LATER: 1 }), cartRow(101, 32, 2)],
      });
      flushProductChecks();
      fixture.detectChanges();

      expect(navigate).toHaveBeenCalledWith(['/checkout/address'], { queryParams: { cartId: '101' } });
      expect(TestBed.inject(CartService).checkoutItems('101').map((line) => line.quantity)).toEqual([2]);
      expect(toast.current()).toBeNull();
      expect(actionButtons().map((button) => button.disabled)).toEqual([false, false]);
    });

    // CHANGED: the option is not added again when it is in the cart already: its row is ordered (it inserted, and took
    // the row the insert made).
    it('orders the row of this option already in the cart without adding it again, with its quantity', () => {
      signIn();
      openProduct5();
      // Row 120 of this option (variant 32, Brown M, which has its own size) was in the cart before.
      const known = {
        product: { id: '5', name: 'Wireless Mouse', description: '', price: 899, currency: 'INR', imageUrl: '', category: 'c', inStock: true },
        quantity: 1,
        apiDetails: {
          cartId: '120', sellerId: 44, customerId: 4, originalQuantity: 1, unitPrice: 899, cartDiscount: 0,
          productDiscount: 0, tax: 0, totalAmount: 899, saveForLater: false, variant: { id: '32' },
        },
      } as CartItem;
      TestBed.inject(CartService).mergeFetchedItems([known]);
      flushProductChecks();
      chooseOption('size', 'M'); // CHANGED
      expect(actionButtons().map((button) => button.textContent?.trim())).toEqual(['Go to Cart', 'Buy Now']);

      actionButtons()[1].click();
      fixture.detectChanges();
      http.expectNone('/api/shopping_cart/insert');
      http.expectNone('/api/shopping_cart/get?CUSTOMER_ID=4');
      expect(navigate).toHaveBeenLastCalledWith(['/checkout/address'], { queryParams: { cartId: '120' } });
      expect(toast.current()).toBeNull();

      // Two chosen here, one in the cart: the order is for the cart's one, and the customer is told.
      component.changeQuantity(1);
      actionButtons()[1].click();
      http.expectNone('/api/shopping_cart/insert');
      expect(navigate).toHaveBeenLastCalledWith(['/checkout/address'], { queryParams: { cartId: '120' } });
      expect(toast.current()).toEqual({
        type: 'error',
        message: 'Wireless Mouse (Brown) was already in your cart, so this order is for a quantity of 1.',
      });
    });

    it('says so when the backend added to a row already in the cart, and orders that row', () => {
      signIn();
      openProduct5();
      chooseOption('size', 'M'); // CHANGED

      buyNow();
      http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: [cartRow(99, 32, 3)] });
      flushProductChecks();

      expect(navigate).toHaveBeenCalledWith(['/checkout/address'], { queryParams: { cartId: '99' } });
      expect(toast.current()).toEqual({
        type: 'error',
        message: 'Wireless Mouse (Brown) was already in your cart, so this order is for a quantity of 3.',
      });
    });

    it('stays on the product with a message when the item is not added, or its row cannot be read back', () => {
      signIn();
      openProduct5();
      chooseOption('size', 'M'); // CHANGED

      actionButtons()[1].click();
      http.expectOne('/api/shopping_cart/insert').flush({ message: 'Only 1 left in stock.' }, { status: 400, statusText: 'Bad Request' });
      fixture.detectChanges();
      expect(toast.current()).toEqual({ type: 'error', message: 'Only 1 left in stock.' });
      expect(actionButtons().map((button) => button.disabled)).toEqual([false, false]);

      buyNow();
      http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ message: 'down' }, { status: 500, statusText: 'Server Error' });
      fixture.detectChanges();
      expect(toast.current()?.message).toBe(
        'The item is in your cart, but checkout could not be opened. Please continue from your cart.',
      );
      expect(actionButtons().map((button) => button.disabled)).toEqual([false, false]);

      buyNow();
      http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: [] });
      expect(toast.current()?.message).toBe(
        'The item is in your cart, but checkout could not be opened. Please continue from your cart.',
      );
      expect(navigate).not.toHaveBeenCalled();
    });

    describe('as a guest', () => {
      // CHANGED: reopenSignedIn moved up (shared with the guest Add to Cart tests).

      /** Answers the Buy Now that carried on after Login: insert, then the cart with its new row. */
      function expectResumedBuyNow(body: object, row: object): void {
        const insert = http.expectOne('/api/shopping_cart/insert');
        expect(insert.request.body).toMatchObject(body);
        insert.flush('Shopping cart item added successfully');
        http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: [row] });
        flushProductChecks();
      }

      // CHANGED: a guest could not choose a size (no options), so back after Login the size is asked for first.
      it('signs in, asks for the size, then carries on to checkout with the same quantity', () => {
        vi.spyOn(TestBed.inject(Router), 'url', 'get').mockReturnValue('/products/5');
        // A guest sees no options (product_variant/get needs a token), so none is chosen.
        fixture.componentRef.setInput('id', '5');
        fixture.detectChanges();
        flushProduct(5);
        http.expectOne(variantUrl(5)).flush({ status: 'FAILED', message: 'Access token is required' }, { status: 401, statusText: 'Unauthorized' });
        fixture.detectChanges();
        component.changeQuantity(1);

        actionButtons()[1].click();
        expect(navigate).toHaveBeenLastCalledWith(['/auth/login'], { queryParams: { returnUrl: '/products/5' } });
        http.expectNone('/api/shopping_cart/insert');
        expect(JSON.parse(localStorage.getItem('milex.buyNow') ?? 'null')).toMatchObject({
          productId: '5', variantId: null, size: null, quantity: 2,
        });

        // Back after Login: the options load and the default colour (Brown) is shown; Buy Now asks for its size.
        reopenSignedIn(5);
        fixture.detectChanges();
        http.expectNone('/api/shopping_cart/insert');
        expect(text('app-product-variant-selector .variant-selector__error')).toBe('Please select a size.');
        expect(component.quantity()).toBe(2);

        chooseOption('size', 'M');
        actionButtons()[1].click();
        fixture.detectChanges();
        expectResumedBuyNow({ PRODUCT_ID: 5, PRODUCT_VARIANT_ID: 32, QUANTITY: 2, UNIT_PRICE: 899 }, cartRow(130, 32, 2));

        expect(navigate).toHaveBeenLastCalledWith(['/checkout/address'], { queryParams: { cartId: '130' } });
        expect(localStorage.getItem('milex.buyNow')).toBeNull();
      });

      it('signs a customer whose session ended back in, then carries on with the chosen option', () => {
        vi.spyOn(TestBed.inject(Router), 'url', 'get').mockReturnValue('/products/5');
        signIn();
        openProduct5();
        cards()[2].click(); // Grey
        fixture.detectChanges();
        component.changeQuantity(1);
        component.changeQuantity(1);

        actionButtons()[1].click();
        const insert = http.expectOne('/api/shopping_cart/insert');
        // The error interceptor ends a session it cannot renew before the request fails.
        TestBed.inject(AuthService).clearSession();
        insert.flush({ status: 'FAILED', message: 'Access token is required' }, { status: 401, statusText: 'Unauthorized' });
        expect(navigate).toHaveBeenLastCalledWith(['/auth/login'], { queryParams: { returnUrl: '/products/5' } });
        expect(toast.current()?.message ?? '').not.toContain('Access token');

        reopenSignedIn(5);
        expectResumedBuyNow({ PRODUCT_ID: 5, PRODUCT_VARIANT_ID: 33, QUANTITY: 3, UNIT_PRICE: 850 }, cartRow(131, 33, 3));
        expect(navigate).toHaveBeenLastCalledWith(['/checkout/address'], { queryParams: { cartId: '131' } });
      });

      it('does not carry on with an option that is gone, an old Buy Now, or another product\'s', () => {
        const save = (pending: object) => localStorage.setItem('milex.buyNow', JSON.stringify({
          productId: '5', variantId: '33', size: null, quantity: 1, savedAt: Date.now(), ...pending,
        }));

        save({ variantId: '34' }); // INACTIVE, so not offered
        reopenSignedIn(5);
        expect(toast.current()).toEqual({ type: 'error', message: 'The option you chose is no longer available. Please choose again.' });
        expect(localStorage.getItem('milex.buyNow')).toBeNull();

        save({ savedAt: Date.now() - 16 * 60 * 1000 });
        reopenSignedIn(5);
        expect(localStorage.getItem('milex.buyNow')).toBeNull();

        save({ productId: '6' });
        reopenSignedIn(5);
        expect(localStorage.getItem('milex.buyNow')).not.toBeNull();

        http.expectNone('/api/shopping_cart/insert');
        expect(navigate).not.toHaveBeenCalled();
      });
    });
  });

  // CHANGED: a variant a test selected reads its own images (product_variant/images/get); a test that does not look at
  // them leaves them unanswered, and they are answered here with none.
  afterEach(() => {
    flushVariantImages();
    http.verify();
  });
});
