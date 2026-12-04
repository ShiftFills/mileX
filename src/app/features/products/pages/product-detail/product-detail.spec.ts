import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { AuthService } from '@core/services/auth.service';
import { CartService } from '@core/services/cart.service';
import { ToastService } from '@core/services/toast.service';
import { WishlistService } from '@core/services/wishlist.service';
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
  variantRow(33, {
    VARIANT_NAME: 'Grey', PRICE: '850.00', STOCK_QUANTITY: 10, SELLER_ID: null, SELLER_NAME: null,
    COLOUR_NAME: 'Grey', SIZE_NAME: 'L',
  }),
  variantRow(34, { VARIANT_NAME: 'Retired colour', STOCK_QUANTITY: 9, STATUS: 'INACTIVE' }),
  variantRow(35, { VARIANT_NAME: 'Other product variant', STOCK_QUANTITY: 9, PRODUCT_ID: 6 }),
];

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
  function flushProduct(productId: number): void {
    http.expectOne(productUrl(productId)).flush({
      status: 'SUCCESS',
      data: PRODUCT_ROWS.filter((row) => row['PRODUCT_ID'] === productId),
    });
    fixture.detectChanges();
  }

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [ProductDetail],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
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
  const text = (selector: string): string =>
    (fixture.nativeElement.querySelector(selector)?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const texts = (selector: string): string[] =>
    Array.from(fixture.nativeElement.querySelectorAll(selector) as NodeListOf<HTMLElement>, (element) =>
      (element.textContent ?? '').replace(/\s+/g, ' ').trim(),
    );
  const cards = (): HTMLButtonElement[] =>
    Array.from(fixture.nativeElement.querySelectorAll('app-product-variant-selector .variant-selector__card'));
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
  function openProduct5(response: object = { status: 'SUCCESS', data: PRODUCT_5_VARIANTS }): void {
    fixture.componentRef.setInput('id', '5');
    fixture.detectChanges();
    flushProduct(5);
    http.expectOne(variantUrl(5)).flush(response);
    fixture.detectChanges();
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
    const openS3Product = (variants: Record<string, unknown>[] = []) => {
      fixture.componentRef.setInput('id', '7');
      fixture.detectChanges();
      http.expectOne(productUrl(7)).flush({
        status: 'SUCCESS',
        data: [{ ...PRODUCT_ROWS[0], PRODUCT_ID: 7, PRODUCT_NAME: 'iPhone 16 Pro', PRODUCT_IMAGE: 'products/9210.png' }],
      });
      fixture.detectChanges();
      http.expectOne(variantUrl(7)).flush({ status: 'SUCCESS', data: variants });
      fixture.detectChanges();
    };
    const galleryPlaceholder = () =>
      fixture.nativeElement.querySelector('app-product-gallery .gallery__placeholder') as HTMLElement | null;

    it('shows the product\'s own S3 image in the gallery, with a loading placeholder until its URL arrives', () => {
      openS3Product();
      expect(galleryPlaceholder()?.classList.contains('is-loading')).toBe(true);
      expect(galleryPlaceholder()?.getAttribute('aria-label')).toBe('Loading image of iPhone 16 Pro');

      flushImage('products/9210.png');

      expect(mainImage()).toBe(SIGNED('products/9210.png'));
      expect(mainImage()).not.toContain('latest-gadgets');
    });

    it('shows a selected variant\'s own S3 image first, and in its variant card and details', () => {
      openS3Product([
        variantRow(71, { PRODUCT_ID: 7, VARIANT_NAME: 'Blue', STOCK_QUANTITY: 4, VARIANT_IMAGE: 'variants/blue.png' }),
        variantRow(72, { PRODUCT_ID: 7, VARIANT_NAME: 'Plain', STOCK_QUANTITY: 4 }),
      ]);
      flushImage('products/9210.png');
      flushImage('variants/blue.png');

      expect(mainImage()).toBe(SIGNED('variants/blue.png'));
      const cardImages = cards().map((card) => card.querySelector('img')?.getAttribute('src'));
      // The variant without an image shows the product's own image.
      expect(cardImages).toEqual([SIGNED('variants/blue.png'), SIGNED('products/9210.png')]);
      expect((fixture.nativeElement.querySelector('app-product-variant-details img') as HTMLImageElement).getAttribute('src'))
        .toBe(SIGNED('variants/blue.png'));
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

  it('inserts the selected product and its actual variant ID into the cart', () => {
    const auth = TestBed.inject(AuthService);
    auth.setSession(
      { id: '3', email: '', firstName: 'customer', lastName: '', userType: 'CUSTOMER' },
      tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 4 }),
    );

    component.addToCart();
    const insert = http.expectOne('/api/shopping_cart/insert');
    expect(insert.request.body).toMatchObject({
      PRODUCT_ID: 3,
      SELLER_ID: 24,
      PRODUCT_VARIANT_ID: 14,
      CUSTOMER_ID: 4,
      UNIT_PRICE: 75000,
    });
    insert.flush('Shopping cart item added successfully');
    http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: [] });

    expect(component.addedToCart()).toBe(true);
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
  it('sends a signed-out visitor to Login from the gallery heart', () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const heart = (): HTMLElement => fixture.nativeElement.querySelector('app-product-gallery .gallery__wish');

    component.toggleWishlist();
    fixture.detectChanges();

    expect(navigate).toHaveBeenCalledWith(['/auth/login'], expect.objectContaining({ queryParams: expect.any(Object) }));
    expect(heart().classList.contains('is-active')).toBe(false);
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
    expect(heart().classList.contains('is-active')).toBe(false);

    // Product 3 lists no variants: its products/get row's VARIANT_ID (14), the variant Add to Cart sends too.
    component.toggleWishlist();
    http.expectNone('/api/shopping_cart/insert');
    const add = http.expectOne('/api/wishlist/manage');
    expect(add.request.method).toBe('POST');
    expect(add.request.body).toEqual({ PRODUCT_ID: 3, PRODUCT_VARIANT_ID: 14, ACTION: 'ADD' });
    add.flush({ status: true, message: 'ADDED TO WISHLIST', data: { CUSTOMER_ID: 4, PRODUCT_ID: 3, PRODUCT_VARIANT_ID: 14 } });
    fixture.detectChanges();
    expect(heart().classList.contains('is-active')).toBe(true);
    expect(heart().textContent).toContain('♥');

    component.toggleWishlist();
    const remove = http.expectOne('/api/wishlist/manage');
    expect(remove.request.body).toEqual({ PRODUCT_ID: 3, PRODUCT_VARIANT_ID: 14, ACTION: 'REMOVE' });
    remove.flush({ status: true, message: 'REMOVED FROM WISHLIST', data: { CUSTOMER_ID: 4, PRODUCT_ID: 3, PRODUCT_VARIANT_ID: 14 } });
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

    it('sends a guest to Login, and back to this product, from Add to Cart, Buy Now and the heart', () => {
      const navigate = openAsGuest();
      const login = [['/auth/login'], { queryParams: { returnUrl: '/products/5' } }];

      actionButtons()[0].click();
      expect(navigate).toHaveBeenLastCalledWith(...login);
      actionButtons()[1].click();
      expect(navigate).toHaveBeenLastCalledWith(...login);
      heart().click();
      expect(navigate).toHaveBeenLastCalledWith(...login);

      expect(navigate).toHaveBeenCalledTimes(3);
      http.expectNone((request) => request.url.includes('/shopping_cart/') || request.url.includes('/wishlist/'));
    });

    it('sends a customer whose session ended during Add to Cart to Login and back, without the backend text', () => {
      const auth = TestBed.inject(AuthService);
      auth.setSession(
        { id: '3', email: '', firstName: 'customer', lastName: '', userType: 'CUSTOMER' },
        tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 4 }),
      );
      vi.spyOn(TestBed.inject(Router), 'url', 'get').mockReturnValue('/products/3');
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      const toast = TestBed.inject(ToastService);

      component.addToCart();
      const insert = http.expectOne('/api/shopping_cart/insert');
      // The error interceptor ends a session it cannot renew before the request fails.
      auth.clearSession();
      insert.flush(ACCESS_TOKEN_REQUIRED, { status: 401, statusText: 'Unauthorized' });

      expect(navigate).toHaveBeenCalledWith(['/auth/login'], { queryParams: { returnUrl: '/products/3' } });
      expect(toast.current()?.message ?? '').not.toContain('Access token');
      expect(component.addedToCart()).toBe(false);
    });

    it('shows a plain message when Add to Cart gets a 401 but the session is still there', () => {
      TestBed.inject(AuthService).setSession(
        { id: '3', email: '', firstName: 'customer', lastName: '', userType: 'CUSTOMER' },
        tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 4 }),
      );
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

      component.addToCart();
      http.expectOne('/api/shopping_cart/insert').flush(ACCESS_TOKEN_REQUIRED, { status: 401, statusText: 'Unauthorized' });

      expect(TestBed.inject(ToastService).current()).toEqual({
        type: 'error',
        message: 'The item could not be added to the cart. Please try again.',
      });
      expect(navigate).not.toHaveBeenCalled();
    });
  });

  it('renders related cards with an add-to-cart button each', () => {
    const cards = fixture.nativeElement.querySelectorAll('app-product-card .product-card--aligned');
    expect(cards.length).toBe(4);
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

    it('loads only the viewed product\'s ACTIVE variants and selects the first one in stock', () => {
      openProduct5();

      expect(cardLabels()).toEqual([
        ['Black Leather dongle', 'Out of stock'],
        ['Brown', 'Only 3 left'],
        ['Grey', 'In stock'],
      ]);
      expect(cards().map((card) => card.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false']);
      // The variant's PRICE, without the product's struck-through price or "% OFF".
      expect(priceParts()).toEqual(['₹899', '', '']);
      expect(text('.product-detail__quantity app-badge')).toBe('In stock (Only 3 left)');
      // Quantity is limited by the variant's stock.
      for (let i = 0; i < 10; i++) component.changeQuantity(1);
      expect(component.quantity()).toBe(3);
    });

    it('shows colour swatches, size and material chips built from the variants, with the selected values', () => {
      openProduct5();

      expect(texts('app-product-variant-selector .variant-selector__label')).toEqual([
        'Colour: Brown', 'Size: M', 'Material: Leather', 'Variant: Brown (3 available)',
      ]);
      // Black (with Brown's material) is out of stock; Grey only comes in size L, so it is not offered with M.
      expect(optionChoices('colour')).toEqual([['Black', 'is-out'], ['Brown', 'is-active'], ['Grey', 'is-unavailable']]);
      expect(optionChoices('size')).toEqual([['M', 'is-active'], ['L', 'is-unavailable']]);
      expect(optionChoices('material')).toEqual([['Leather', 'is-active']]);
    });

    it('chooses the matching variant from a colour or size and updates the page', () => {
      openProduct5();

      chooseOption('colour', 'Grey');
      expect(priceParts()).toEqual(['₹850', '', '']);
      expect(texts('app-product-variant-selector .variant-selector__label').slice(0, 3)).toEqual([
        'Colour: Grey', 'Size: L', 'Material: -',
      ]);
      expect(cards().map((card) => card.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true']);

      chooseOption('size', 'M');
      expect(priceParts()).toEqual(['₹899', '', '']);
      expect(text('app-product-variant-details .variant-details__name')).toBe('Brown');

      chooseOption('colour', 'Black');
      expect(text('.product-detail__quantity app-badge')).toBe('Out of stock');
      expect(actionButtons().map((button) => button.disabled)).toEqual([true, true]);
    });

    it('updates price, image and stock for the clicked variant and disables the buttons when it is out of stock', () => {
      openProduct5();

      cards()[0].click();
      fixture.detectChanges();

      expect(text('.product-detail__price')).toBe('₹40,000');
      expect(mainImage()).toBe('/uploads/Screenshot%202026-10-21%20151737.png');
      expect(text('.product-detail__quantity app-badge')).toBe('Out of stock');
      expect(actionButtons().map((button) => button.disabled)).toEqual([true, true]);

      // A variant image missing on the server falls back to the product image.
      // CHANGED: product 5 has no image, so the gallery shows its placeholder (it used to show the stock image).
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
      openProduct5();

      component.changeQuantity(1);
      component.addToCart();
      const insert = http.expectOne('/api/shopping_cart/insert');
      expect(insert.request.body).toMatchObject({
        PRODUCT_ID: 5, SELLER_ID: 44, PRODUCT_VARIANT_ID: 32, QUANTITY: 2, UNIT_PRICE: 899, TOTAL_AMOUNT: 1798,
      });
      insert.flush('Shopping cart item added successfully');
      http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: [] });
      fixture.detectChanges();

      // "Grey" has no SELLER_ID, so the product's seller (26) is sent.
      cards()[2].click();
      fixture.detectChanges();
      component.addToCart();
      expect(http.expectOne('/api/shopping_cart/insert').request.body).toMatchObject({
        PRODUCT_ID: 5, SELLER_ID: 26, PRODUCT_VARIANT_ID: 33, UNIT_PRICE: 850,
      });
    });

    // CHANGED: the gallery heart sends POST wishlist/manage { PRODUCT_ID, PRODUCT_VARIANT_ID, ACTION } (it was PUT
    // wishlist/save_for_later { CART_ID, VARIANT_ID }), with the variant chosen on this page, and is filled only when
    // that variant is in the wishlist.
    describe('gallery heart', () => {
      const heartButton = (): HTMLButtonElement =>
        fixture.nativeElement.querySelector('app-product-gallery .gallery__wish button');
      const heartActive = (): boolean =>
        fixture.nativeElement.querySelector('app-product-gallery .gallery__wish').classList.contains('is-active');

      /** Reads the customer's wishlist once (wishlist/get) with these saved variants of product 5. */
      function syncWishlist(variantIds: number[]): void {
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
        const body = request.request.body as { PRODUCT_ID: number; PRODUCT_VARIANT_ID: number; ACTION: string };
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

      it('adds the selected variant (the first in stock until the customer chooses)', () => {
        openProduct5();
        syncWishlist([]);
        expect(heartActive()).toBe(false);
        // Brown (32), the first in stock.
        expect(tapHeart()).toEqual({ PRODUCT_ID: 5, PRODUCT_VARIANT_ID: 32, ACTION: 'ADD' });
        expect(heartActive()).toBe(true);
      });

      it('follows the selected variant: filled for a saved one, and adds the one the customer picks', () => {
        openProduct5();
        syncWishlist([32]);
        expect(heartActive()).toBe(true);

        // Grey (33) is not saved, although Brown (32) of the same product is.
        cards()[2].click();
        fixture.detectChanges();
        expect(heartActive()).toBe(false);
        expect(tapHeart()).toEqual({ PRODUCT_ID: 5, PRODUCT_VARIANT_ID: 33, ACTION: 'ADD' });
        expect(heartActive()).toBe(true);
      });

      it('removes the selected variant when its filled heart is tapped', () => {
        openProduct5();
        syncWishlist([32]);
        expect(tapHeart()).toEqual({ PRODUCT_ID: 5, PRODUCT_VARIANT_ID: 32, ACTION: 'REMOVE' });
        expect(heartActive()).toBe(false);
      });

      it('sends the only variant of a product that has one, even when it is out of stock', () => {
        openProduct5({ status: 'SUCCESS', data: [PRODUCT_5_VARIANTS[0]] });
        syncWishlist([]);
        expect(tapHeart()).toEqual({ PRODUCT_ID: 5, PRODUCT_VARIANT_ID: 31, ACTION: 'ADD' });
      });

      it('is off while the variants load, and uses the product\'s own VARIANT_ID when they cannot be loaded', () => {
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
        // Product 5's products/get row: VARIANT_ID 16 (the variant Add to Cart sends too).
        expect(tapHeart()).toEqual({ PRODUCT_ID: 5, PRODUCT_VARIANT_ID: 16, ACTION: 'ADD' });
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
      expect(actionButtons().map((button) => button.disabled)).toEqual([false, false]);

      (fixture.nativeElement.querySelector('.product-detail__info app-alert button') as HTMLButtonElement).click();
      fixture.detectChanges();
      http.expectOne(variantUrl(5)).flush({ status: 'SUCCESS', data: PRODUCT_5_VARIANTS });
      fixture.detectChanges();
      expect(cards()).toHaveLength(3);
    });

    // CHANGED (new): replaces the Variants tab table test.
    it('shows the selected variant\'s details with "-" for empty values and image fallbacks', () => {
      openProduct5();
      const facts = (): string[] => texts('app-product-variant-details .variant-details__facts dt, app-product-variant-details .variant-details__facts dd');
      const detailsImage = (): HTMLImageElement => fixture.nativeElement.querySelector('app-product-variant-details img');
      const cardImages = (): (string | null)[] =>
        cards().map((card) => card.querySelector('img')?.getAttribute('src') ?? null);

      expect(text('app-product-variant-details .variant-details__name')).toBe('Brown');
      expect(text('app-product-variant-details .variant-details__options')).toBe('Brown / M / Leather');
      expect(text('app-product-variant-details .variant-details__price')).toBe('₹899');
      expect(text('app-product-variant-details app-badge')).toBe('Only 3 left');
      expect(facts()).toEqual(['SKU', 'SKU00032', 'Barcode', '8901234', 'Weight', '0.25', 'Sold by', 'Arun Kumar']);
      // Brown has no VARIANT_IMAGE, so the product image is shown.
      expect(detailsImage().getAttribute('src')).toBe('./images/latest-gadgets.svg');
      expect(cardImages()).toEqual([
        '/uploads/Screenshot%202026-10-21%20151737.png',
        './images/latest-gadgets.svg',
        './images/latest-gadgets.svg',
      ]);

      cards()[2].click();
      fixture.detectChanges();
      expect(facts()).toEqual(['SKU', 'SKU00033', 'Barcode', '-', 'Weight', '-', 'Sold by', '-']);
      expect(text('app-product-variant-details app-badge')).toBe('In stock');

      // A variant image missing on the server falls back to the product image (details card and variant card).
      cards()[0].click();
      fixture.detectChanges();
      expect(detailsImage().getAttribute('src')).toBe('/uploads/Screenshot%202026-10-21%20151737.png');
      detailsImage().dispatchEvent(new Event('error'));
      cards()[0].querySelector('img')?.dispatchEvent(new Event('error'));
      fixture.detectChanges();
      expect(detailsImage().getAttribute('src')).toBe('./images/latest-gadgets.svg');
      expect(cardImages()[0]).toBe('./images/latest-gadgets.svg');
    });

    it('shows the product facts and the selected variant in Specifications', () => {
      openProduct5();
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
      component.changeQuantity(1);

      actionButtons()[1].click();
      fixture.detectChanges();
      // Both buttons are off while it runs; only Buy Now shows the loader.
      expect(actionButtons().map((button) => button.disabled)).toEqual([true, true]);
      expect(actionButtons().map((button) => button.getAttribute('aria-busy'))).toEqual([null, 'true']);

      const insert = http.expectOne('/api/shopping_cart/insert');
      expect(insert.request.body).toMatchObject({
        PRODUCT_ID: 5, SELLER_ID: 44, PRODUCT_VARIANT_ID: 32, QUANTITY: 2, UNIT_PRICE: 899, TOTAL_AMOUNT: 1798, CUSTOMER_ID: 4,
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

    it('takes the row the insert added, not one of this option that was already in the cart', () => {
      signIn();
      openProduct5();
      // Row 120 of this option was in the cart before; the insert made row 101.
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

      buyNow();
      http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: [cartRow(120, 32, 1), cartRow(101, 32, 1)] });
      flushProductChecks();

      expect(navigate).toHaveBeenCalledWith(['/checkout/address'], { queryParams: { cartId: '101' } });
    });

    it('says so when the backend added to a row already in the cart, and orders that row', () => {
      signIn();
      openProduct5();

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
      /** The page as it opens again after Login (returnUrl), for a signed-in customer. */
      function reopenSignedIn(productId: number): void {
        fixture.destroy();
        signIn();
        fixture = TestBed.createComponent(ProductDetail);
        component = fixture.componentInstance as unknown as ProductDetailHarness;
        fixture.componentRef.setInput('id', String(productId));
        fixture.detectChanges();
        http.match('/api/wishlist/get?LIMIT=100&OFFSET=0').forEach((request) => request.flush({ status: true, data: [] }));
        flushProduct(productId);
        http.expectOne(variantUrl(productId)).flush({ status: 'SUCCESS', data: PRODUCT_5_VARIANTS });
        fixture.detectChanges();
      }

      /** Answers the Buy Now that carried on after Login: insert, then the cart with its new row. */
      function expectResumedBuyNow(body: object, row: object): void {
        const insert = http.expectOne('/api/shopping_cart/insert');
        expect(insert.request.body).toMatchObject(body);
        insert.flush('Shopping cart item added successfully');
        http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: [row] });
        flushProductChecks();
      }

      it('signs in, then carries on to checkout with the same quantity', () => {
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

        // Back after Login: the options load, the default one (Brown) is selected, and Buy Now carries on.
        reopenSignedIn(5);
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

  afterEach(() => http.verify());
});
