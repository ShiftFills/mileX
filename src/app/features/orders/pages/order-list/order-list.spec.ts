import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API_BASE_URL } from '@core/config/api.config';
import { AuthService } from '@core/services/auth.service';
import { ToastService } from '@core/services/toast.service';
import { authInterceptor } from '@core/interceptors/auth.interceptor';
import { OrderList } from './order-list';

const CUSTOMER_ID = 1;
const USER_ID = 3;
const TOKEN = `header.${btoa(JSON.stringify({ USER_ID, CUSTOMER_ID })).replace(/=/g, '')}.signature`;

function orderRow(
  orderId = 15,
  orderNumber = 'ORD0005',
): Record<string, unknown> {
  return {
    ORDER_ID: orderId,
    ORDER_NUMBER: orderNumber,
    CUSTOMER_ID,
    PRODUCT_ID: 1,
    PRODUCT_VARIANT_ID: 13,
    QUANTITY: 1,
    SUBTOTAL: '2000.00',
    DISCOUNT: '0.00',
    TAX: '0.00',
    ORDER_DATE: '2026-11-16T01:59:01.000Z',
    SHIPPING_CHARGES: '0.00',
    TOTAL_AMOUNT: '2000.00',
    PAYMENT_METHOD: 1,
    STATUS: 'ORDERED',
  };
}

function ordersResponse(
  totalRecords: number,
  data: Record<string, unknown>[] = [orderRow()],
): Record<string, unknown> {
  return { success: true, message: 'Customer orders fetched successfully', total_records: totalRecords, data };
}

describe('OrderList', () => {
  let fixture: ComponentFixture<OrderList>;
  let http: HttpTestingController;
  let root: HTMLElement;

  /** product_variant/get of product 1: variant 13 (the one the rows ordered), with this VARIANT_IMAGE. */
  // CHANGED (new)
  function variantsResponse(variantImage: string | null = null): Record<string, unknown> {
    return {
      status: 'SUCCESS',
      data: [
        { VARIANT_ID: 13, VARIANT_NAME: 'White S', PRODUCT_ID: 1, STATUS: 'ACTIVE', PRICE: '2000.00', STOCK_QUANTITY: 4, VARIANT_IMAGE: variantImage },
        { VARIANT_ID: 14, VARIANT_NAME: 'Blue M', PRODUCT_ID: 1, STATUS: 'ACTIVE', PRICE: '2000.00', STOCK_QUANTITY: 4, VARIANT_IMAGE: 'variants/blue.png' },
      ],
    };
  }

  // CHANGED: also answers the variant lookup of the ordered variant's product (`variantResponse`).
  async function render(
    response: Record<string, unknown>,
    productResponse: Record<string, unknown> = {
      success: true,
      data: [{
        PRODUCT_ID: 1,
        PRODUCT_NAME: 'Head Settttt',
        PRODUCT_IMAGE: 'uploads/products/headset.png',
      }],
    },
    variantResponse: Record<string, unknown> = variantsResponse(),
  ): Promise<void> {
    localStorage.clear();
    const auth = TestBed.inject(AuthService);
    auth.setSession(
      { id: String(USER_ID), email: '', firstName: 'customer', lastName: '', userType: 'CUSTOMER' },
      TOKEN,
    );
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(OrderList);

    // CHANGED: LIMIT=5, the screen's page size since it pages 5 orders at a time (was 10).
    const request = http.expectOne('/api/customer_orders/get?LIMIT=5&OFFSET=0');
    expect(request.request.headers.get('Authorization')).toBe(`Bearer ${TOKEN}`);
    request.flush(response);

    if (Array.isArray(response['data']) && response['data'].length) {
      http.expectOne('/api/products/get?PRODUCT_ID=1').flush(productResponse);
      // CHANGED: variants are read only for lines that ordered a variant.
      const rows = response['data'] as Record<string, unknown>[];
      if (rows.some((row) => row['PRODUCT_VARIANT_ID'] !== null && row['PRODUCT_VARIANT_ID'] !== undefined)) {
        http.expectOne('/api/product_variant/get?PRODUCT_ID=1&VARIANT_ID=-1&LIMIT=10&OFFSET=0').flush(variantResponse);
      }
    }

    await fixture.whenStable();
    fixture.detectChanges();
    root = fixture.nativeElement as HTMLElement;
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [OrderList],
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: '/api' },
        provideRouter([]),
      ],
    }).compileComponents();
  });

  afterEach(() => {
    http.verify();
    TestBed.inject(ToastService).dismiss();
  });

  it('renders the existing order summary from API data without duplicate financial details', async () => {
    // CHANGED: 5 orders, one page of 5 (was 9 of 10): no pagination. The line orders the product itself
    // (no variant): a variant line shows only its own image, never PRODUCT_IMAGE.
    await render(ordersResponse(5, [{ ...orderRow(), PRODUCT_VARIANT_ID: null }]));

    expect(root.querySelector('h1')?.textContent).toContain('My Orders');
    expect(root.querySelector('.my-order__id')?.textContent).toContain('#ORD0005');
    expect(root.querySelector('.my-order__items strong')?.textContent).toContain('Head Settttt');
    expect(root.querySelector('.my-order__items img')?.getAttribute('src')).toBe('/uploads/products/headset.png');
    expect(root.querySelector('.my-order__items')?.textContent).toContain('Qty: 1');
    expect(root.querySelector('.my-order__amounts')).toBeNull();
    expect(root.textContent).not.toContain('Payment Method');
    expect(root.textContent).not.toContain('Subtotal');
    expect(root.textContent).not.toContain('Discount');
    expect(root.textContent).not.toContain('Tax');
    expect(root.textContent).not.toContain('Shipping Charges');
    expect(root.querySelector('.my-order__status')?.textContent).toContain('ORDERED');
    expect(root.querySelector('app-pagination')).toBeNull();
  });

  it('requests the next page using LIMIT and OFFSET and shows the returned page', async () => {
    await render(ordersResponse(11));
    root.querySelector<HTMLButtonElement>('button[aria-label="Next page"]')?.click();
    fixture.detectChanges();

    // CHANGED: 5 orders a page (was 10).
    const request = http.expectOne('/api/customer_orders/get?LIMIT=5&OFFSET=5');
    request.flush(ordersResponse(11, [orderRow(16, 'ORD0006')]));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(root.querySelector('.my-order__id')?.textContent).toContain('#ORD0006');
    expect(root.querySelector('app-pagination')?.textContent).toContain('2');
  });

  it('shows an empty state for a successful response with no orders', async () => {
    await render(ordersResponse(0, []));

    expect(root.textContent).toContain("You haven't placed any orders yet.");
    expect(root.querySelector('app-order-card')).toBeNull();
  });

  it('shows the shared loader while the order request is pending', async () => {
    localStorage.clear();
    TestBed.inject(AuthService).setSession(
      { id: String(USER_ID), email: '', firstName: 'customer', lastName: '', userType: 'CUSTOMER' },
      TOKEN,
    );
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(OrderList);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('app-loading-spinner')).not.toBeNull();
    http.expectOne('/api/customer_orders/get?LIMIT=5&OFFSET=0').flush(ordersResponse(0, []));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain("You haven't placed any orders yet.");
  });

  // CHANGED (new)
  it('shows the signed S3 URL of an S3 PRODUCT_IMAGE instead of a relative "/products/..." URL', async () => {
    const key = 'products/866dea6fc30de9342300a6e901f8df6f.png';
    const signed = `https://milex.s3.amazonaws.com/${key}?X-Amz-Signature=abc`;
    // CHANGED: a product-only line (PRODUCT_VARIANT_ID null); a variant line shows only its own image.
    await render(ordersResponse(1, [{ ...orderRow(), PRODUCT_VARIANT_ID: null }]), {
      success: true,
      data: [{ PRODUCT_ID: 1, PRODUCT_NAME: 'Lenovo IdeaPad Slim 5', PRODUCT_IMAGE: key }],
    });

    const request = http.expectOne(`/api/s3/images/${key}`);
    expect(request.request.headers.has('Authorization')).toBe(false);
    expect(root.querySelector(`.my-order__items img[src="/${key}"]`)).toBeNull();
    expect(root.querySelector('.my-order__items [role="img"]')?.getAttribute('aria-label'))
      .toBe('Loading image of Lenovo IdeaPad Slim 5');

    request.flush({ success: true, imageKey: key, imageUrl: signed, expiresIn: 3600 });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(root.querySelector('.my-order__items img')?.getAttribute('src')).toBe(signed);
  });

  // CHANGED (new): the item shows the image of the variant that was ordered.
  describe('ordered variant image', () => {
    const PRODUCT_KEY = 'products/blue-shirt.png';
    const productWithS3Image = { success: true, data: [{ PRODUCT_ID: 1, PRODUCT_NAME: 'Casual Shirt', PRODUCT_IMAGE: PRODUCT_KEY }] };
    const signed = (key: string) => `https://milex.s3.amazonaws.com/${key}?X-Amz-Signature=abc`;
    async function flushImage(key: string): Promise<void> {
      http.expectOne(`/api/s3/images/${key}`).flush({ success: true, imageKey: key, imageUrl: signed(key), expiresIn: 3600 });
      await fixture.whenStable();
      fixture.detectChanges();
    }

    it("shows the ordered variant's own image instead of the product image", async () => {
      await render(ordersResponse(1), productWithS3Image, variantsResponse('variants/white-shirt.png'));

      // Only the ordered variant's image is asked for (not the product's, nor variant 14's).
      await flushImage('variants/white-shirt.png');
      expect(root.querySelector('.my-order__items img')?.getAttribute('src')).toBe(signed('variants/white-shirt.png'));
    });

    it('keeps the image empty when the ordered variant has none', async () => {
      await render(ordersResponse(1), productWithS3Image, variantsResponse(null));

      http.expectNone(`/api/s3/images/${PRODUCT_KEY}`);
      expect(root.querySelector('.my-order__items img')).toBeNull();
    });

    it('keeps the variant image empty, with the usual toast, when the variants cannot be read', async () => {
      await render(ordersResponse(1), productWithS3Image, { status: 'FAILED', message: 'Variants are unavailable.' });

      http.expectNone(`/api/s3/images/${PRODUCT_KEY}`);
      expect(root.querySelector('.my-order__items img')).toBeNull();
      expect(TestBed.inject(ToastService).current()?.message).toBe(
        'Some product details could not be loaded. Order totals are still available.',
      );
    });

    it('reads no variants for an item ordered without a variant', async () => {
      localStorage.clear();
      TestBed.inject(AuthService).setSession(
        { id: String(USER_ID), email: '', firstName: 'customer', lastName: '', userType: 'CUSTOMER' },
        TOKEN,
      );
      http = TestBed.inject(HttpTestingController);
      fixture = TestBed.createComponent(OrderList);
      http.expectOne('/api/customer_orders/get?LIMIT=5&OFFSET=0')
        .flush(ordersResponse(1, [{ ...orderRow(), PRODUCT_VARIANT_ID: null }]));
      http.expectOne('/api/products/get?PRODUCT_ID=1').flush(productWithS3Image);
      await fixture.whenStable();
      fixture.detectChanges();
      root = fixture.nativeElement as HTMLElement;

      http.expectNone((request) => request.url.endsWith('/product_variant/get'));
      await flushImage(PRODUCT_KEY);
      expect(root.querySelector('.my-order__items img')?.getAttribute('src')).toBe(signed(PRODUCT_KEY));
    });
  });

  // CHANGED (new): the user's orders (2026-12-17). The backend stores an Admin-added product's PRODUCT_IMAGE as
  // "products/<id>/images/<file>": s3/images cannot sign it (404) and, as a path, it became the broken URL
  // "/products/1/images/…" on the app's host, so ORD0004 and ORD0005 showed an empty image box.
  describe('product images stored by the backend as "products/<id>/images/<file>"', () => {
    const BUCKET = 'https://shiftfills.s3.ap-south-1.amazonaws.com';
    const MAIN = 'products/1/images/69794ba9-9068-49e5-80c5-a996c958b927.jpg';
    const SECOND = 'products/1/images/df6407b6-3403-47c2-909c-aa4cb8000d7c.webp';
    const samsung = (productImage: string | null, images = [MAIN, SECOND]) => ({
      status: true,
      data: [{
        PRODUCT_ID: 1, PRODUCT_NAME: 'samsung s23', PRODUCT_IMAGE: productImage,
        IMAGES: images.map((path, index) => ({ PRODUCT_IMAGE_ID: index + 1, IMAGE_PATH: path, IMAGE_URL: `${BUCKET}/${path}` })),
      }],
    });
    const line = (orderId: number, orderNumber: string, quantity: number, variantId: number | null) =>
      ({ ...orderRow(orderId, orderNumber), QUANTITY: quantity, PRODUCT_VARIANT_ID: variantId });
    const cards = (): HTMLElement[] => Array.from(root.querySelectorAll<HTMLElement>('app-order-card'));
    const imageOf = (card: HTMLElement) => card.querySelector<HTMLImageElement>('.my-order__items img');

    it('shows ORD0004 and ORD0005 their product image (IMAGES URL) and ORD0003 its variant\'s, with no broken URL', async () => {
      await render(
        ordersResponse(3, [line(5, 'ORD0005', 1, null), line(4, 'ORD0004', 2, null), line(3, 'ORD0003', 2, 13)]),
        samsung(MAIN),
        variantsResponse('variants/white-shirt.png'),
      );

      // Product 1 is read once for both orders; its nested path never goes to the S3 signing API.
      http.expectNone((request) => request.url.includes(`/s3/images/${MAIN}`) || request.url.includes('/s3/images/products/1'));
      const [ord5, ord4, ord3] = cards();
      expect(ord5.querySelector('.my-order__id')?.textContent).toContain('#ORD0005');
      expect(imageOf(ord5)?.getAttribute('src')).toBe(`${BUCKET}/${MAIN}`);
      expect(imageOf(ord4)?.getAttribute('src')).toBe(`${BUCKET}/${MAIN}`);
      expect(root.querySelector('.my-order__items img[src^="/products/"]')).toBeNull();

      // ORD0003 was ordered with variant 13: its own image (a one-level S3 key, signed), as before.
      http.expectOne('/api/s3/images/variants/white-shirt.png').flush({
        success: true, imageKey: 'variants/white-shirt.png', imageUrl: `${BUCKET}/variants/white-shirt.png?X-Amz-Signature=abc`, expiresIn: 3600,
      });
      await fixture.whenStable();
      fixture.detectChanges();
      expect(imageOf(ord3)?.getAttribute('src')).toBe(`${BUCKET}/variants/white-shirt.png?X-Amz-Signature=abc`);
    });

    it('shows the empty image box, not a broken image, when the image cannot be displayed', async () => {
      await render(ordersResponse(2, [line(5, 'ORD0005', 1, null), line(3, 'ORD0003', 2, 13)]), samsung(MAIN), variantsResponse(null));

      const [ord5] = cards();
      imageOf(ord5)?.dispatchEvent(new Event('error'));
      fixture.detectChanges();
      expect(imageOf(ord5)).toBeNull();
      expect(ord5.querySelector('.my-order__items [role="img"]')?.getAttribute('aria-label')).toBe('No image for samsung s23');
    });

    it('shows no image at all (no broken one) for a product without PRODUCT_IMAGE or IMAGES', async () => {
      localStorage.clear();
      TestBed.inject(AuthService).setSession(
        { id: String(USER_ID), email: '', firstName: 'customer', lastName: '', userType: 'CUSTOMER' },
        TOKEN,
      );
      http = TestBed.inject(HttpTestingController);
      fixture = TestBed.createComponent(OrderList);
      http.expectOne('/api/customer_orders/get?LIMIT=5&OFFSET=0').flush(ordersResponse(1, [line(3, 'ORD0003', 2, null)]));
      http.expectOne('/api/products/get?PRODUCT_ID=1').flush(samsung(null, []));
      await fixture.whenStable();
      fixture.detectChanges();
      root = fixture.nativeElement as HTMLElement;

      expect(root.querySelector('.my-order__items img')).toBeNull();
      expect(root.querySelector('.my-order__items [role="img"]')).toBeNull();
      http.expectNone((request) => request.url.includes('/s3/images/'));
    });
  });

  it('does not fabricate product names or images when the product lookup has no match', async () => {
    await render(ordersResponse(1), { success: true, data: [] });

    expect(root.querySelector('.my-order__items strong')?.textContent).toContain('Product ID: 1');
    expect(root.querySelector('.my-order__items img')).toBeNull();
  });

  it('shows an error state and toast when the orders API reports failure', async () => {
    await render({
      success: false,
      message: 'Orders are unavailable.',
      total_records: 0,
      data: [],
    });

    expect(root.textContent).toContain('Orders are unavailable.');
    expect(root.querySelector('button.order-list__retry')).not.toBeNull();
    expect(TestBed.inject(ToastService).current()?.message).toBe('Orders are unavailable.');

    root.querySelector<HTMLButtonElement>('button.order-list__retry')?.click();
    fixture.detectChanges();
    http.expectOne('/api/customer_orders/get?LIMIT=5&OFFSET=0').flush(ordersResponse(0, []));
    await fixture.whenStable();
    fixture.detectChanges();
    expect(root.textContent).toContain("You haven't placed any orders yet.");
  });

  it('does not request orders for a customer session missing CUSTOMER_ID', () => {
    localStorage.clear();
    TestBed.inject(AuthService).setSession(
      { id: String(USER_ID), email: '', firstName: 'customer', lastName: '', userType: 'CUSTOMER' },
      `header.${btoa(JSON.stringify({ USER_ID })).replace(/=/g, '')}.signature`,
    );
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(OrderList);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Sign in with a customer account');
    http.expectNone((request) => request.url.includes('customer_orders/get'));
  });

  // CHANGED (new): search your orders (the global search's ORDERS, among the customer's own orders).
  describe('search', () => {
    const orderNumbers = (): string[] =>
      Array.from(root.querySelectorAll('.my-order__id'), (id) => id.textContent?.trim() ?? '');
    /** The search API's answer: these ORDERS (RECORD_ID: ORDER_ID, TITLE: order number). */
    const searchAnswer = (orders: { id: number; number: string }[]) => ({
      status: 'SUCCESS',
      userType: 'CUSTOMER',
      data: {
        PRODUCTS: [{ MODULE: 'PRODUCTS', RECORD_ID: 15, TITLE: 'Head Set' }],
        ORDERS: orders.map(({ id, number }) => ({ MODULE: 'ORDERS', RECORD_ID: id, TITLE: number })),
      },
    });
    async function type(text: string): Promise<void> {
      const input = root.querySelector('#order-search') as HTMLInputElement;
      input.value = text;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      fixture.detectChanges();
      await new Promise((resolve) => setTimeout(resolve, 350));
      fixture.detectChanges();
    }
    async function settle(): Promise<void> {
      await fixture.whenStable();
      fixture.detectChanges();
    }

    it('shows only the customer\'s orders the search found, every line of an order number', async () => {
      await render(ordersResponse(2, [orderRow(15, 'ORD0005'), orderRow(16, 'ORD0006')]));
      expect(orderNumbers()).toEqual(['#ORD0005', '#ORD0006']);

      await type('ord0006');
      http.expectOne('/api/search?search=ord0006').flush(searchAnswer([{ id: 16, number: 'ORD0006' }]));
      // The customer's own orders are read to find it (with its second line, 17).
      http.expectOne('/api/customer_orders/get?LIMIT=100&OFFSET=0').flush(
        ordersResponse(3, [orderRow(15, 'ORD0005'), orderRow(16, 'ORD0006'), orderRow(17, 'ORD0006')]),
      );
      await settle();

      expect(orderNumbers()).toEqual(['#ORD0006', '#ORD0006']);
      expect(root.querySelector('.my-order__items strong')?.textContent).toContain('Head Settttt');
    });

    it('never shows an order that is not the customer\'s, and says "No orders found"', async () => {
      await render(ordersResponse(1, [orderRow(15, 'ORD0005')]));
      await type('ord0099');
      http.expectOne('/api/search?search=ord0099').flush(searchAnswer([{ id: 99, number: 'ORD0099' }]));
      http.expectOne('/api/customer_orders/get?LIMIT=100&OFFSET=0').flush(ordersResponse(1, [orderRow(15, 'ORD0005')]));
      await settle();

      expect(root.querySelector('app-order-card')).toBeNull();
      expect(root.textContent).toContain('No orders found for “ord0099”.');
    });

    it('reads no orders when ORDERS is empty, and shows the history again without a request once cleared', async () => {
      await render(ordersResponse(1, [orderRow(15, 'ORD0005')]));
      await type('zzz');
      http.expectOne('/api/search?search=zzz').flush(searchAnswer([]));
      await settle();
      http.expectNone((request) => request.url.includes('customer_orders/get'));
      expect(root.textContent).toContain('No orders found for “zzz”.');

      await type('');
      http.expectNone((request) => request.url.includes('customer_orders/get') || request.url.endsWith('/search'));
      expect(orderNumbers()).toEqual(['#ORD0005']);
    });

    it('offers no search to a customer without orders', async () => {
      await render(ordersResponse(0, []));
      expect(root.querySelector('#order-search')).toBeNull();
    });
  });
});
