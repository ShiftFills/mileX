// CHANGED (new): Place Order sends one place_order per cart row, with its CART_ID and the QUANTITY the checkout shows.
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { STORAGE_KEYS } from '@core/constants/storage-keys';
import { AddressService } from '@core/services/address.service';
import { AuthService } from '@core/services/auth.service';
import { CartService } from '@core/services/cart.service';
import { ToastService } from '@core/services/toast.service';
import { PaymentPage } from './payment';

function clearStorage(): void {
  for (const key of [STORAGE_KEYS.cart, STORAGE_KEYS.addresses, STORAGE_KEYS.selectedAddress]) {
    localStorage.removeItem(key);
  }
}

describe('PaymentPage place order', () => {
  const PLACE_ORDER_URL = '/api/place_order';
  const ADDRESS = {
    ADDRESS_ID: 7, CUSTOMER_ID: 4, FULL_NAME: 'Asha K', MOBILE_NUMBER: '9876501234', PINCODE: '600001',
    ADDRESS_LINE_1: '12B', ADDRESS_LINE_2: 'Anna Salai', CITY: 'Chennai', STATE: 'Tamil Nadu', COUNTRY: 'India',
    ADDRESS_TYPE: 'HOME', DEFAULT_ADDRESS: 1,
  };
  /** shopping_cart/get rows (CART_QUANTITY is the quantity saved in the backend). */
  const cartRow = (cartId: number, productId: number, name: string, price: string, quantity: number) => ({
    CART_ID: cartId, PRODUCT_ID: productId, SELLER_ID: 44, CUSTOMER_ID: 4, PRODUCT_VARIANT_ID: 30 + productId,
    CART_QUANTITY: quantity, PRODUCT_NAME: name, UNIT_PRICE: price, MRP: '999.00', SAVE_FOR_LATER: 0,
    PRODUCT_STOCK_QUANTITY: 20,
  });
  // ₹749 × 1 + ₹100 × 2 = ₹949: under the free shipping threshold, so the checkout's shipping charge is ₹50.
  const MOUSE = cartRow(90, 4, 'Wireless Mouse', '749.00', 1);
  const CABLE = cartRow(102, 6, 'USB Cable', '100.00', 2);
  const placed = (orderNumber: string) =>
    JSON.stringify({ success: true, message: 'Order placed successfully', data: { ORDER_NUMBER: orderNumber, STATUS: 'SUCCESS' } });

  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  let cart: CartService;
  let toastSuccess: ReturnType<typeof vi.spyOn>;
  let toastError: ReturnType<typeof vi.spyOn>;

  const root = (): HTMLElement => harness.routeNativeElement!;
  const text = (): string => root().textContent?.replace(/\s+/g, ' ') ?? '';

  beforeEach(async () => {
    clearStorage();
    await TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        provideRouter([
          { path: 'checkout/payment', component: PaymentPage },
          { path: 'checkout/address', children: [] },
        ]),
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(AuthService).setSession(
      { id: '3', email: '', firstName: 'customer', lastName: '', userType: 'CUSTOMER' },
      `header.${btoa(JSON.stringify({ USER_ID: 3, CUSTOMER_ID: 4 })).replace(/=/g, '')}.signature`,
    );
    const toast = TestBed.inject(ToastService);
    toastSuccess = vi.spyOn(toast, 'showSuccess');
    toastError = vi.spyOn(toast, 'showError');
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => {
    http.verify();
    TestBed.inject(AuthService).clearSession();
    clearStorage();
  });

  /** The customer's cart as Cart → Delivery Address leaves it, and the delivery address chosen there. */
  function checkoutFrom(rows: readonly unknown[]): void {
    cart = TestBed.inject(CartService);
    TestBed.tick();
    http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: rows });
    for (const request of http.match((req) => req.url === '/api/products/get' && req.params.has('PRODUCT_ID'))) {
      request.flush({ status: 'SUCCESS', data: [] });
    }
    const addresses = TestBed.inject(AddressService);
    addresses.load();
    http.expectOne('/api/customer_address/get?CUSTOMER_ID=4').flush({ status: 'SUCCESS', data: [ADDRESS] });
    expect(addresses.selected()?.id).toBe('7');
  }

  async function open(url: string): Promise<void> {
    await harness.navigateByUrl(url);
    http.expectOne((request) => request.url === '/api/products/get' && !request.params.has('PRODUCT_ID'))
      .flush({ status: 'SUCCESS', data: [] });
    http.expectOne('/api/payment_method/get?PAYMENT_METHOD_ID=-1')
      .flush({ success: true, data: [{ PAYMENT_METHOD_ID: 1, PAYMENT_METHOD_NAME: 'Cash on Delivery' }] });
    harness.detectChanges();
    await harness.fixture.whenStable();
  }

  async function placeOrder(): Promise<void> {
    (root().querySelector('.pay-summary__pay button') as HTMLButtonElement).click();
    harness.detectChanges();
    await harness.fixture.whenStable();
  }

  function nextOrder(): TestRequest {
    const request = http.expectOne(PLACE_ORDER_URL);
    expect(request.request.method).toBe('POST');
    return request;
  }

  const body = (cartId: number, quantity: number, shipping: number) => ({
    CART_ID: cartId, QUANTITY: quantity, DELIVERY_ADDRESS_ID: 7, BILLING_ADDRESS_ID: 7, PAYMENT_METHOD: 1,
    SHIPPING_CHARGES: shipping,
  });

  it('orders a Buy Now row with its CART_ID and quantity 1', async () => {
    checkoutFrom([MOUSE, CABLE]);
    await open('/checkout/payment?cartId=90');

    await placeOrder();
    const request = nextOrder();
    expect(request.request.body).toEqual(body(90, 1, 50));
    request.flush(placed('ORD0009'));
    harness.detectChanges();

    expect(text()).toContain('Your order number is ORD0009.');
    expect(cart.items().map((item) => item.apiDetails?.cartId)).toEqual(['102']);
    expect(toastSuccess).toHaveBeenCalledWith('Order placed successfully');
  });

  it('orders a Buy Now row with quantity 3', async () => {
    checkoutFrom([MOUSE, cartRow(101, 5, 'Keyboard', '899.00', 3)]);
    await open('/checkout/payment?cartId=101');

    await placeOrder();
    // ₹899 × 3 = ₹2,697: free shipping.
    const request = nextOrder();
    expect(request.request.body).toEqual(body(101, 3, 0));
    request.flush(placed('ORD0010'));
  });

  it('sends the quantity changed in the cart, not the one saved in the backend', async () => {
    checkoutFrom([MOUSE, CABLE]);
    cart.setItemQuantity(cart.items().find((item) => item.apiDetails?.cartId === '90')!, 3);
    await open('/checkout/payment?cartId=90');
    expect(text()).toContain('Qty: 3');

    await placeOrder();
    const request = nextOrder();
    expect(request.request.body).toEqual(body(90, 3, 0));
    request.flush(placed('ORD0011'));
  });

  it('orders the whole cart one row at a time, each with its quantity, the shipping charge with the first', async () => {
    checkoutFrom([MOUSE, CABLE]);
    await open('/checkout/payment');

    await placeOrder();
    const first = nextOrder();
    expect(first.request.body).toEqual(body(90, 1, 50));
    // The next row is sent once the first is ordered.
    http.expectNone(PLACE_ORDER_URL);
    first.flush(placed('ORD0012'));

    const second = nextOrder();
    expect(second.request.body).toEqual(body(102, 2, 0));
    second.flush(placed('ORD0013'));
    harness.detectChanges();

    expect(text()).toContain('Your order numbers are ORD0012, ORD0013.');
    expect(cart.items()).toEqual([]);
    expect(toastSuccess).toHaveBeenCalledOnce();
  });

  it('keeps the rows not ordered in the cart when an order fails, and says which were ordered', async () => {
    checkoutFrom([MOUSE, CABLE]);
    await open('/checkout/payment');

    await placeOrder();
    nextOrder().flush(placed('ORD0014'));
    nextOrder().flush(JSON.stringify({ message: 'USB Cable is out of stock' }), { status: 400, statusText: 'Bad Request' });
    harness.detectChanges();
    await harness.fixture.whenStable();

    expect(toastError).toHaveBeenCalledWith(
      'Ordered 1 of 2 products (ORD0014). USB Cable could not be ordered, so it is still in your cart. USB Cable is out of stock',
    );
    expect(text()).not.toContain('Order placed');
    expect(cart.items().map((item) => item.apiDetails?.cartId)).toEqual(['102']);

    // Placing the order again orders what is left (its own shipping charge: ₹200 is under the threshold).
    await placeOrder();
    const retry = nextOrder();
    expect(retry.request.body).toEqual(body(102, 2, 50));
    retry.flush(placed('ORD0015'));
  });

  it('orders nothing when the first row fails', async () => {
    checkoutFrom([MOUSE, CABLE]);
    await open('/checkout/payment');

    await placeOrder();
    nextOrder().flush(JSON.stringify({ success: false, message: 'Address not deliverable' }));
    harness.detectChanges();

    expect(toastError).toHaveBeenCalledWith('Address not deliverable');
    http.expectNone(PLACE_ORDER_URL);
    expect(cart.items()).toHaveLength(2);
  });

  it('orders nothing while a row is only on this device (no CART_ID), and says which', async () => {
    checkoutFrom([MOUSE]);
    await open('/checkout/payment');
    // Added on this device after the catalog restored the saved rows: in the summary, with no CART_ID.
    cart.add({ ...cart.items()[0].product, id: '77', name: 'Desk Lamp' });
    harness.detectChanges();
    expect(text()).toContain('Desk Lamp');

    await placeOrder();

    http.expectNone(PLACE_ORDER_URL);
    expect(toastError).toHaveBeenCalledWith(
      'Desk Lamp is not saved in your cart yet. Remove it from your cart and add it again from the product page to order it.',
    );
  });
});
