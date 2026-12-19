import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API_BASE_URL } from '@core/config/api.config';
import { STORAGE_KEYS } from '@core/constants/storage-keys';
import { guestCartCheckoutGuard } from '@core/guards/guest-cart-checkout.guard';
import { AddressService } from '@core/services/address.service';
import { AuthService } from '@core/services/auth.service';
import { CartService } from '@core/services/cart.service';
import { ToastService } from '@core/services/toast.service';
import { PaymentPage } from '../payment/payment';
import { DeliveryAddressPage } from './delivery-address';

function clearStorage(): void {
  for (const key of [STORAGE_KEYS.cart, STORAGE_KEYS.addresses, STORAGE_KEYS.selectedAddress]) {
    localStorage.removeItem(key);
  }
}

// CHANGED: these tests read the customer's addresses from customer_address/get (they used to come from storage, so the
// old tests had no customer and no API and failed), and Confirm to Payment really opens the Payment page through the
// app's guard, so they check what the customer sees there: the same rows, quantities and total.
describe('DeliveryAddressPage', () => {
  const HOME = {
    ADDRESS_ID: 7, CUSTOMER_ID: 4, FULL_NAME: 'Sujan Saha', MOBILE_NUMBER: '9876543210', PINCODE: '700001',
    ADDRESS_LINE_1: '4 Park Street', ADDRESS_LINE_2: 'Esplanade', CITY: 'Kolkata', STATE: 'West Bengal', COUNTRY: 'India',
    ADDRESS_TYPE: 'HOME', DEFAULT_ADDRESS: 1,
  };
  const WORK = {
    ...HOME, ADDRESS_ID: 8, FULL_NAME: 'Asha K', MOBILE_NUMBER: '9876501234', PINCODE: '600001',
    ADDRESS_LINE_1: '12B', ADDRESS_LINE_2: 'Anna Salai', CITY: 'Chennai', STATE: 'Tamil Nadu', ADDRESS_TYPE: 'WORK',
    DEFAULT_ADDRESS: 0,
  };
  const cartRow = (cartId: number, productId: number, name: string, price: string, quantity: number, stock = 20) => ({
    CART_ID: cartId, PRODUCT_ID: productId, SELLER_ID: 44, CUSTOMER_ID: 4, PRODUCT_VARIANT_ID: 30 + productId,
    CART_QUANTITY: quantity, PRODUCT_NAME: name, UNIT_PRICE: price, MRP: '999.00', SAVE_FOR_LATER: 0,
    PRODUCT_STOCK_QUANTITY: stock,
  });
  // ₹749 × 1 + ₹100 × 2 = ₹949, under the free shipping threshold: Payment adds ₹50 shipping.
  const MOUSE = cartRow(90, 4, 'Wireless Mouse', '749.00', 1);
  const CABLE = cartRow(102, 6, 'USB Cable', '100.00', 2);

  let http: HttpTestingController;
  let harness: RouterTestingHarness;

  const root = (): HTMLElement => harness.routeNativeElement!;
  const text = (): string => root().textContent?.replace(/\s+/g, ' ') ?? '';
  const url = (): string => TestBed.inject(Router).url;
  const settle = async (): Promise<void> => {
    harness.detectChanges();
    await harness.fixture.whenStable();
  };
  const type = async (selector: string, value: string): Promise<void> => {
    const input = root().querySelector<HTMLInputElement>(selector)!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await settle();
  };
  const confirm = async (): Promise<void> => {
    (root().querySelector('.order-summary__confirm button') as HTMLButtonElement).click();
    await settle();
  };
  const summaryAlerts = (): string[] =>
    Array.from(root().querySelectorAll('.order-summary__alert'), (alert) => alert.textContent?.trim() ?? '');
  /** Payment's order summary rows: name and quantity. */
  const paymentRows = (): string[] =>
    Array.from(root().querySelectorAll('.pay-summary__item'), (item) =>
      `${item.querySelector('.pay-summary__name')?.textContent?.trim()} ${item.querySelector('.pay-summary__meta:last-of-type')?.textContent?.trim()}`);

  beforeEach(async () => {
    clearStorage();
    await TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: '/api' },
        // As app.routes: both steps behind the guest-cart guard.
        provideRouter([
          { path: 'checkout/address', canActivate: [guestCartCheckoutGuard], component: DeliveryAddressPage },
          { path: 'checkout/payment', canActivate: [guestCartCheckoutGuard], component: PaymentPage },
          { path: 'cart', children: [] },
        ]),
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(AuthService).setSession(
      { id: '3', email: '', firstName: 'customer', lastName: '', userType: 'CUSTOMER' },
      `header.${btoa(JSON.stringify({ USER_ID: 3, CUSTOMER_ID: 4 })).replace(/=/g, '')}.signature`,
    );
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => {
    http.verify();
    TestBed.inject(AuthService).clearSession();
    clearStorage();
  });

  /** The customer's cart as the Cart page leaves it (CartService reads it when the session starts). */
  function cartInMemory(rows: readonly unknown[] = [MOUSE, CABLE]): CartService {
    const cart = TestBed.inject(CartService);
    TestBed.tick();
    http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: rows });
    for (const request of http.match((req) => req.url === '/api/products/get' && req.params.has('PRODUCT_ID'))) {
      request.flush({ status: 'SUCCESS', data: [] });
    }
    return cart;
  }

  async function openAddress(path = '/checkout/address', addresses: readonly unknown[] = [HOME, WORK]): Promise<void> {
    await harness.navigateByUrl(path);
    http.expectOne((request) => request.url === '/api/products/get' && !request.params.has('PRODUCT_ID'))
      .flush({ status: 'SUCCESS', data: [] });
    http.expectOne('/api/customer_address/get?CUSTOMER_ID=4').flush({ status: 'SUCCESS', data: addresses });
    await settle();
  }

  /** Payment asks for the payment methods once it opens (the catalog is loaded already). */
  async function paymentOpened(): Promise<void> {
    http.expectOne('/api/payment_method/get?PAYMENT_METHOD_ID=-1')
      .flush({ success: true, data: [{ PAYMENT_METHOD_ID: 1, PAYMENT_METHOD_NAME: 'Cash on Delivery' }] });
    await settle();
  }

  it('shows the saved addresses with the default one selected, and the order summary', async () => {
    cartInMemory();
    await openAddress();

    const cards = root().querySelectorAll('.address-card');
    expect(cards.length).toBe(2);
    expect(cards[0].classList).toContain('is-selected');
    expect(text()).toContain('Sujan Saha');
    expect(root().querySelector('.order-summary__total strong')?.textContent?.trim()).toBe('₹949');
    const button = root().querySelector<HTMLButtonElement>('.order-summary__confirm button')!;
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBeNull();
  });

  it('shows saved addresses and keeps Add New Address available when the cart is empty', async () => {
    cartInMemory([]);
    await openAddress('/checkout/address', [HOME]);

    expect(root().querySelectorAll('.address-card').length).toBe(1);
    expect(text()).toContain('Your cart is empty');
    (root().querySelector('.address-add button') as HTMLButtonElement).click();
    await settle();
    expect(root().querySelector('#form-title')?.textContent).toContain('Add New Address');
  });

  it('shows the saved-address empty state when the cart and address list are both empty', async () => {
    cartInMemory([]);
    await openAddress('/checkout/address', []);

    expect(root().querySelector('.address-section__empty')?.textContent).toContain('You have no saved addresses yet.');
    expect(root().querySelector('.address-empty')?.textContent).toContain('Your cart is empty');
  });

  it('clears the previous customer addresses and reloads for the newly authenticated customer', async () => {
    cartInMemory();
    await openAddress();
    const auth = TestBed.inject(AuthService);
    auth.clearSession();
    await settle();
    expect(root().textContent).not.toContain('Sujan Saha');

    auth.setSession(
      { id: '9', email: '', firstName: 'new customer', lastName: '', userType: 'CUSTOMER' },
      `header.${btoa(JSON.stringify({ USER_ID: 9, CUSTOMER_ID: 10 })).replace(/=/g, '')}.signature`,
    );
    await settle();
    for (const request of http.match('/api/shopping_cart/get?CUSTOMER_ID=10')) {
      request.flush({ success: true, data: [] });
    }
    http.expectOne('/api/customer_address/get?CUSTOMER_ID=10').flush({
      status: 'SUCCESS',
      data: [{ ...HOME, ADDRESS_ID: 20, CUSTOMER_ID: 10, FULL_NAME: 'New Customer' }],
    });
    await settle();

    expect(root().querySelectorAll('.address-card').length).toBe(1);
    expect(root().textContent).toContain('New Customer');
    expect(root().textContent).not.toContain('Sujan Saha');
  });

  it('cancels address deletion without calling the API', async () => {
    cartInMemory();
    await openAddress();
    (root().querySelector('.address-card__footer app-button:last-child button') as HTMLButtonElement).click();
    await settle();
    expect(root().querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(root().querySelector('#address-delete-title')?.textContent).toBe('Delete Address?');
    expect(root().querySelector('.address-delete-dialog__address')?.textContent).toContain('Sujan Saha');

    (root().querySelector('.address-delete-dialog__actions app-button:first-child button') as HTMLButtonElement).click();
    await settle();
    http.expectNone('/api/customer_address/delete');
    expect(root().querySelector('[role="alertdialog"]')).toBeNull();
    expect(root().querySelectorAll('.address-card').length).toBe(2);
  });

  it('closes the delete confirmation with Escape without calling the API', async () => {
    cartInMemory();
    await openAddress();
    (root().querySelector('.address-card__footer app-button:last-child button') as HTMLButtonElement).click();
    await settle();

    root().querySelector('[role="alertdialog"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();

    http.expectNone('/api/customer_address/delete');
    expect(root().querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('deletes only the selected customer address, refreshes the list and shows success', async () => {
    cartInMemory();
    await openAddress();
    (root().querySelectorAll('.address-card__footer app-button:last-child button')[1] as HTMLButtonElement).click();
    await settle();

    const deleteButton = root().querySelector<HTMLButtonElement>('.address-delete-dialog__actions app-button:last-child button')!;
    deleteButton.click();
    await settle();
    const deletion = http.expectOne('/api/customer_address/delete');
    expect(deletion.request.method).toBe('DELETE');
    expect(deletion.request.body).toEqual({ ADDRESS_ID: 8, CUSTOMER_ID: 4 });
    expect(deletion.request.body).not.toHaveProperty('USER_ID');
    expect(deleteButton.getAttribute('aria-busy')).toBe('true');
    deletion.flush('Address deleted successfully');
    http.expectOne('/api/customer_address/get?CUSTOMER_ID=4').flush({ status: 'SUCCESS', data: [HOME] });
    await settle();

    expect(root().querySelectorAll('.address-card').length).toBe(1);
    expect(text()).not.toContain('Asha K');
    expect(TestBed.inject(ToastService).current()).toEqual({ type: 'success', message: 'Address deleted successfully.' });
    expect(root().querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('keeps the address and reports an API error when deletion fails', async () => {
    cartInMemory();
    await openAddress();
    (root().querySelector('.address-card__footer app-button:last-child button') as HTMLButtonElement).click();
    await settle();
    (root().querySelector('.address-delete-dialog__actions app-button:last-child button') as HTMLButtonElement).click();

    http.expectOne('/api/customer_address/delete').flush({ message: 'Address cannot be deleted' }, { status: 500, statusText: 'Server Error' });
    await settle();

    expect(root().querySelectorAll('.address-card').length).toBe(2);
    expect(root().querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(root().querySelector('.address-delete-dialog__error')?.textContent).toContain('Address cannot be deleted');
  });

  it('continues to payment with the selected saved address, the whole cart and its quantities', async () => {
    cartInMemory();
    await openAddress();
    (root().querySelectorAll('.address-card')[1] as HTMLElement).click();
    await settle();

    await confirm();
    await paymentOpened();

    expect(url()).toBe('/checkout/payment');
    expect(TestBed.inject(AddressService).selected()?.id).toBe('8');
    expect(paymentRows()).toEqual(['Wireless Mouse Qty: 1', 'USB Cable Qty: 2']);
    // ₹949 + ₹50 shipping.
    expect(root().querySelector('.pay-summary__total strong')?.textContent?.trim()).toBe('₹999');
  });

  it('keeps a quantity changed on the Cart page', async () => {
    const cart = cartInMemory();
    cart.setItemQuantity(cart.items().find((item) => item.apiDetails?.cartId === '102')!, 3);
    await openAddress();
    expect(text()).toContain('Qty: 3');

    await confirm();
    await paymentOpened();

    expect(url()).toBe('/checkout/payment');
    expect(paymentRows()).toEqual(['Wireless Mouse Qty: 1', 'USB Cable Qty: 3']);
  });

  it('opens Payment for the Buy Now row only, keeping its cartId', async () => {
    cartInMemory();
    await openAddress('/checkout/address?cartId=102');

    await confirm();
    await paymentOpened();

    expect(url()).toBe('/checkout/payment?cartId=102');
    expect(paymentRows()).toEqual(['USB Cable Qty: 2']);
  });

  it('validates a partially filled form and does not continue', async () => {
    cartInMemory();
    await openAddress();
    await type('#address-fullName', 'Asha K');
    await type('#address-mobile', '12ab345');
    expect(root().querySelector<HTMLInputElement>('#address-mobile')!.value).toBe('12345');

    await confirm();
    expect(url()).toBe('/checkout/address');
    expect(summaryAlerts()).toEqual(['Please save your address before continuing.']);

    root().querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(text()).toContain('Enter a valid 10-digit mobile number');
    expect(text()).toContain('Please select your state');
  });

  it('saves a valid new address and continues with it', async () => {
    cartInMemory();
    await openAddress('/checkout/address', [HOME]);
    await type('#address-fullName', 'Asha K');
    await type('#address-mobile', '9876501234');
    await type('#address-pincode', '600001');
    await type('#address-house', '12B');
    await type('#address-street', 'Anna Salai');
    await type('#address-city', 'Chennai');
    const state = root().querySelector<HTMLSelectElement>('#address-state')!;
    state.value = 'Tamil Nadu';
    state.dispatchEvent(new Event('change'));
    await settle();

    root().querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    const insert = http.expectOne('/api/customer_address/insert');
    expect(insert.request.body).toEqual(expect.objectContaining({ CUSTOMER_ID: 4, FULL_NAME: 'Asha K', STATE: 'Tamil Nadu' }));
    insert.flush(JSON.stringify({ success: true, message: 'Address added successfully' }));
    http.expectOne('/api/customer_address/get?CUSTOMER_ID=4').flush({ status: 'SUCCESS', data: [HOME, WORK] });
    await settle();
    expect(TestBed.inject(AddressService).selected()?.fullName).toBe('Asha K');

    await confirm();
    await paymentOpened();
    expect(url()).toBe('/checkout/payment');
  });

  // CHANGED (new)
  it('asks for an address when the customer has none, and does not continue', async () => {
    cartInMemory();
    await openAddress('/checkout/address', []);

    await confirm();

    expect(url()).toBe('/checkout/address');
    expect(root().querySelector('#address-selection-error')?.textContent).toContain('Select a saved address or add a new one to continue.');
  });

  // CHANGED (new): the button used to be natively disabled, with the reason only at the top of the page.
  it('says next to the button why a cart with an out-of-stock product cannot continue', async () => {
    cartInMemory([MOUSE, cartRow(102, 6, 'USB Cable', '100.00', 2, 0)]);
    await openAddress();
    const button = root().querySelector<HTMLButtonElement>('.order-summary__confirm button')!;
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');

    await confirm();

    expect(url()).toBe('/checkout/address');
    expect(summaryAlerts()).toEqual(['Remove out-of-stock or unavailable items from your cart before continuing.']);
  });

  // CHANGED (new): a refused or failed navigation used to end silently.
  it('says so when the Payment step does not open', async () => {
    cartInMemory();
    await openAddress();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValueOnce(false);

    await confirm();
    // The navigation's result arrives after the click.
    await settle();
    expect(navigate).toHaveBeenCalledWith(['/checkout/payment']);
    expect(summaryAlerts()).toEqual(['The payment step could not be opened. Please try again.']);

    navigate.mockRejectedValueOnce(new Error('Failed to fetch dynamically imported module'));
    await confirm();
    await settle();
    expect(navigate).toHaveBeenCalledTimes(2);
    expect(summaryAlerts()).toEqual(['The payment step could not be opened. Please try again.']);

    // A third try that opens Payment clears it.
    navigate.mockRestore();
    await confirm();
    await paymentOpened();
    expect(url()).toBe('/checkout/payment');
  });
});

// CHANGED (new): Buy Now opens this page with `?cartId=<CART_ID>`: only that cart row is summarised and checked, and
// the cartId is passed on to Payment. Without it, the whole cart (unchanged).
describe('DeliveryAddressPage checkout rows', () => {
  const ADDRESS = {
    ADDRESS_ID: 7, CUSTOMER_ID: 4, FULL_NAME: 'Asha K', MOBILE_NUMBER: '9876501234', PINCODE: '600001',
    ADDRESS_LINE_1: '12B', ADDRESS_LINE_2: 'Anna Salai', CITY: 'Chennai', STATE: 'Tamil Nadu', COUNTRY: 'India',
    ADDRESS_TYPE: 'HOME', DEFAULT_ADDRESS: 1,
  };
  /** shopping_cart/get rows: product 4 (₹749 × 1) already in the cart, and the Buy Now row 101 (product 5, ₹899 × 2). */
  const cartRow = (cartId: number, productId: number, name: string, price: string, quantity: number) => ({
    CART_ID: cartId, PRODUCT_ID: productId, SELLER_ID: 44, CUSTOMER_ID: 4, PRODUCT_VARIANT_ID: 30 + productId,
    CART_QUANTITY: quantity, PRODUCT_NAME: name, UNIT_PRICE: price, MRP: '999.00', SAVE_FOR_LATER: 0,
    PRODUCT_STOCK_QUANTITY: 20,
  });
  const CART_ROWS = [cartRow(90, 4, 'Wireless Mouse Updated', '749.00', 1), cartRow(101, 5, 'Wireless Mouse', '899.00', 2)];

  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  let root: HTMLElement;

  const text = (): string => root.textContent?.replace(/\s+/g, ' ') ?? '';
  const summaryNames = (): string[] =>
    Array.from(root.querySelectorAll('.order-summary__name'), (name) => name.textContent?.trim() ?? '');

  beforeEach(async () => {
    clearStorage();
    await TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: '/api' },
        provideRouter([{ path: 'checkout/address', component: DeliveryAddressPage }]),
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(AuthService).setSession(
      { id: '3', email: '', firstName: 'customer', lastName: '', userType: 'CUSTOMER' },
      `header.${btoa(JSON.stringify({ USER_ID: 3, CUSTOMER_ID: 4 })).replace(/=/g, '')}.signature`,
    );
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => {
    http.verify();
    TestBed.inject(AuthService).clearSession();
    clearStorage();
  });

  /** Answers the products/get?PRODUCT_ID=<id> status checks the cart makes for the rows it reads. */
  function flushProductChecks(): void {
    for (const request of http.match((req) => req.url === '/api/products/get' && req.params.has('PRODUCT_ID'))) {
      request.flush({ status: 'SUCCESS', data: [] });
    }
  }

  /** The cart as the product page leaves it after Buy Now (shopping_cart/get already read). */
  // CHANGED: the read is CartService's own: it reads the signed-in customer's cart when the session starts.
  function cartInMemory(rows: readonly unknown[] = CART_ROWS): void {
    TestBed.inject(CartService);
    TestBed.tick();
    http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: rows });
    flushProductChecks();
  }

  async function open(url: string): Promise<ReturnType<typeof vi.spyOn>> {
    await harness.navigateByUrl(url);
    http.expectOne((request) => request.url === '/api/products/get' && !request.params.has('PRODUCT_ID'))
      .flush({ status: 'SUCCESS', data: [] });
    http.expectOne('/api/customer_address/get?CUSTOMER_ID=4').flush({ status: 'SUCCESS', data: [ADDRESS] });
    harness.detectChanges();
    await harness.fixture.whenStable();
    root = harness.routeNativeElement!;
    return vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  }

  const confirm = async (): Promise<void> => {
    (root.querySelector('.order-summary__confirm button') as HTMLButtonElement).click();
    await harness.fixture.whenStable();
  };

  it('summarises only the Buy Now row and passes its cartId on to Payment', async () => {
    cartInMemory();
    const navigate = await open('/checkout/address?cartId=101');

    expect(summaryNames()).toEqual(['Wireless Mouse']);
    expect(text()).toContain('Qty: 2');
    // 2 × ₹899 = ₹1,798 (MRP ₹999 each, so ₹200 product discount); product 4 is not counted.
    expect(root.querySelector('.order-summary__total strong')?.textContent?.trim()).toBe('₹1,798');
    expect(text()).toContain('− ₹200');

    await confirm();
    expect(navigate).toHaveBeenCalledWith(['/checkout/payment'], { queryParams: { cartId: '101' } });
  });

  it('reads the Buy Now row from the cart when it is not in memory (e.g. after a reload)', async () => {
    const navigate = await open('/checkout/address?cartId=101');
    // Shown until shopping_cart/get answers.
    expect(root.textContent).toContain('Loading your cart');
    http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: CART_ROWS });
    flushProductChecks();
    harness.detectChanges();

    expect(summaryNames()).toEqual(['Wireless Mouse']);
    await confirm();
    expect(navigate).toHaveBeenCalledWith(['/checkout/payment'], { queryParams: { cartId: '101' } });
  });

  it('shows an error, and no order summary, when that cart read fails', async () => {
    const navigate = await open('/checkout/address?cartId=101');
    http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ message: 'down' }, { status: 500, statusText: 'Server Error' });
    harness.detectChanges();

    expect(root.querySelector('app-alert[tone="danger"]')?.textContent?.trim()).toBeTruthy();
    expect(summaryNames()).toEqual([]);
    expect(root.querySelector('.order-summary__confirm')).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('offers nothing to order for a cartId that is not a cart row id', async () => {
    cartInMemory();
    await open('/checkout/address?cartId=abc');

    expect(summaryNames()).toEqual([]);
    expect(text()).toContain('Your cart is empty');
  });

  it('keeps the whole-cart checkout as it was without a cartId', async () => {
    cartInMemory();
    const navigate = await open('/checkout/address');

    expect(summaryNames()).toEqual(['Wireless Mouse Updated', 'Wireless Mouse']);
    expect(root.querySelector('.order-summary__total strong')?.textContent?.trim()).toBe('₹2,547');

    await confirm();
    expect(navigate).toHaveBeenCalledWith(['/checkout/payment']);
  });

  // CHANGED (new): each row's own colour and size (COLOUR_NAME / SIZE_NAME of shopping_cart/get), two of one product too.
  it('shows each row\'s colour and size, for two options of the same product', async () => {
    const shirt = (cartId: number, variantId: number, colour: string, size: string) => ({
      ...cartRow(cartId, 7, 'Casual Shirt', '899.00', 1), PRODUCT_VARIANT_ID: variantId, VARIANT_ID: variantId,
      VARIANT_NAME: `${colour} ${size}`, COLOUR_NAME: colour, SIZE_NAME: size,
    });
    cartInMemory([shirt(110, 52, 'White', 'M'), shirt(111, 55, 'Blue', 'L')]);
    await open('/checkout/address');

    expect(summaryNames()).toEqual(['Casual Shirt', 'Casual Shirt']);
    expect(Array.from(root.querySelectorAll('.order-summary__info'), (info) =>
      info.querySelector('.order-summary__meta')?.textContent?.trim())).toEqual(['White • Size M', 'Blue • Size L']);
  });
});
