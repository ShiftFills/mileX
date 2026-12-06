import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { STORAGE_KEYS } from '@core/constants/storage-keys';
import { AddressService } from '@core/services/address.service';
import { AuthService } from '@core/services/auth.service';
import { CartService } from '@core/services/cart.service';
import { ShoppingCartService } from '@features/cart/services/shopping-cart.service';
import { DeliveryAddressPage } from './delivery-address';

function clearStorage(): void {
  for (const key of [STORAGE_KEYS.cart, STORAGE_KEYS.addresses, STORAGE_KEYS.selectedAddress]) {
    localStorage.removeItem(key);
  }
}

const PRODUCTS_RESPONSE = {
  status: 'SUCCESS',
  data: [
    { PRODUCT_ID: 4, PRODUCT_NAME: 'Wireless Mouse Updated', PRICE: '999.00', SELLING_PRICE: '749.00', STOCK_QUANTITY: 90, MAXIMUM_ORDER_QUANTITY: 10, CATEGORY_ID: 1, IS_ACTIVE: 1 },
  ],
};

describe('DeliveryAddressPage', () => {
  let fixture: ComponentFixture<DeliveryAddressPage>;
  let root: HTMLElement;
  let navigate: ReturnType<typeof vi.spyOn>;
  let http: HttpTestingController;

  const text = (): string => root.textContent?.replace(/\s+/g, ' ') ?? '';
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
  const confirm = (): Promise<void> => click(root.querySelector('.order-summary__confirm button'));

  beforeEach(async () => {
    clearStorage();
    localStorage.setItem(
      STORAGE_KEYS.cart,
      JSON.stringify([{ product: { id: '4' }, quantity: 1 }]),
    );
    await TestBed.configureTestingModule({
      imports: [DeliveryAddressPage],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    fixture = TestBed.createComponent(DeliveryAddressPage);
    http.expectOne((request) => request.url.endsWith('/products/get')).flush(PRODUCTS_RESPONSE);
    root = fixture.nativeElement;
    await fixture.whenStable();
    fixture.detectChanges();
  });

  afterEach(() => {
    http.verify();
    clearStorage();
  });

  it('shows the saved addresses with the first one selected, and the order summary', () => {
    const cards = root.querySelectorAll('.address-card');
    expect(cards.length).toBe(2);
    expect(cards[0].classList).toContain('is-selected');
    expect(text()).toContain('Sujan Saha');
    expect(text()).toContain('Order total');
    expect(text()).toContain('₹749');
  });

  it('continues to payment with the selected saved address', async () => {
    await click(root.querySelectorAll('.address-card')[1]);
    await confirm();
    expect(TestBed.inject(AddressService).selected()?.id).toBe('address-work');
    expect(navigate).toHaveBeenCalledWith(['/checkout/payment']);
  });

  it('validates a partially filled form and does not continue', async () => {
    await type('#address-fullName', 'Asha K');
    await type('#address-mobile', '12ab345');
    expect(root.querySelector<HTMLInputElement>('#address-mobile')!.value).toBe('12345');
    await confirm();
    expect(navigate).not.toHaveBeenCalled();
    expect(text()).toContain('Enter a valid 10-digit mobile number');
    expect(text()).toContain('Please select your state');
  });

  it('saves a valid new address and continues', async () => {
    await type('#address-fullName', 'Asha K');
    await type('#address-mobile', '9876501234');
    await type('#address-pincode', '600001');
    await type('#address-house', '12B');
    await type('#address-street', 'Anna Salai');
    await type('#address-city', 'Chennai');
    const state = root.querySelector<HTMLSelectElement>('#address-state')!;
    state.value = 'Tamil Nadu';
    state.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    await confirm();
    const saved = TestBed.inject(AddressService);
    expect(saved.addresses().length).toBe(3);
    expect(saved.selected()?.fullName).toBe('Asha K');
    expect(navigate).toHaveBeenCalledWith(['/checkout/payment']);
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
  function cartInMemory(): void {
    TestBed.inject(ShoppingCartService).getCart(4).subscribe((items) => TestBed.inject(CartService).mergeFetchedItems(items));
    http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({ success: true, data: CART_ROWS });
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
    TestBed.inject(ShoppingCartService).getCart(4).subscribe((items) => TestBed.inject(CartService).mergeFetchedItems(items));
    http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=4').flush({
      success: true,
      data: [shirt(110, 52, 'White', 'M'), shirt(111, 55, 'Blue', 'L')],
    });
    flushProductChecks();
    await open('/checkout/address');

    expect(summaryNames()).toEqual(['Casual Shirt', 'Casual Shirt']);
    expect(Array.from(root.querySelectorAll('.order-summary__info'), (info) =>
      info.querySelector('.order-summary__meta')?.textContent?.trim())).toEqual(['White • Size M', 'Blue • Size L']);
  });
});
