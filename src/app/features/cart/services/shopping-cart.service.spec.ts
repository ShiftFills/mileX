import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API_BASE_URL } from '@core/config/api.config';
import { AuthService } from '@core/services/auth.service';
import { CartInsertPayload, CartItem } from '@shared/models';
import { ShoppingCartService } from './shopping-cart.service';

const CART_RESPONSE = {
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
      CUSTOMER_ID: 3,
      SAVE_FOR_LATER: 0,
      PRODUCT_NAME: 'Head Set',
      PRODUCT_CODE_SKU: 'SKU0012',
      PRODUCT_IMAGE: 'uploads/products/headset.png',
      PRODUCT_DESCRIPTION: 'Head set',
      SELLING_PRICE: '2000.00',
      MRP: '3000.00',
      PRODUCT_DISCOUNT: '0.00',
      PRODUCT_STOCK_QUANTITY: 34,
      MINIMUM_ORDER_QUANTITY: 2,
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
      VARIANT_PRICE: null,
      VARIANT_STOCK_QUANTITY: null,
      VARIANT_IMAGE: null,
      VARIANT_STATUS: null,
    },
    {
      CART_ID: 71,
      PRODUCT_ID: 13,
      SELLER_ID: 9,
      SKU: 'CRT0071',
      CART_QUANTITY: 1,
      UNIT_PRICE: '450.00',
      CART_DISCOUNT: '0.00',
      TAX: '22.50',
      TOTAL_AMOUNT: '472.50',
      CUSTOMER_ID: 3,
      SAVE_FOR_LATER: 0,
      PRODUCT_NAME: 'Travel Mug',
      PRODUCT_CODE_SKU: 'SKU0013',
      PRODUCT_IMAGE: null,
      PRODUCT_DESCRIPTION: 'Insulated mug',
      SELLING_PRICE: '450.00',
      MRP: '500.00',
      PRODUCT_DISCOUNT: '50.00',
      PRODUCT_STOCK_QUANTITY: 10,
      MINIMUM_ORDER_QUANTITY: 1,
      MAXIMUM_ORDER_QUANTITY: 4,
      VARIANT_ID: 21,
      VARIANT_NAME: 'Steel',
      VARIANT_SKU: 'VAR0021',
      BARCODE: '12345',
      COLOR_ID: 4,
      COLOUR_NAME: 'Silver',
      SIZE_ID: 2,
      SIZE_NAME: 'Large',
      MATERIAL_ID: 3,
      MATERIAL_NAME: 'Stainless steel',
    },
  ],
};

/** The item part of the insert payload; CUSTOMER_ID and CREATED_BY come from the session. */
// CHANGED: with SIZE (the chosen size's ID), as in the new shopping_cart/insert body.
const CART_ITEM: Omit<CartInsertPayload, 'CUSTOMER_ID' | 'CREATED_BY'> = {
  PRODUCT_ID: 9,
  SELLER_ID: 1,
  PRODUCT_VARIANT_ID: 14,
  SIZE: 2,
  QUANTITY: 1,
  UNIT_PRICE: 115000,
  DISCOUNT: 0,
  TAX: 0,
  TOTAL_AMOUNT: 115000,
};

const INSERT_URL = '/api/shopping_cart/insert';

function tokenWithClaims(claims: Record<string, unknown>): string {
  return `header.${btoa(JSON.stringify(claims)).replace(/=/g, '')}.signature`;
}

describe('ShoppingCartService', () => {
  let service: ShoppingCartService;
  let auth: AuthService;
  let http: HttpTestingController;

  /** Signs in a session whose IDs come from the access token claims, like a real login. */
  function signIn(userType: string, claims: Record<string, unknown>): void {
    auth.setSession(
      { id: String(claims['USER_ID']), email: '', firstName: 'user', lastName: '', userType },
      tokenWithClaims(claims),
    );
  }

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: '/api' },
      ],
    });
    service = TestBed.inject(ShoppingCartService);
    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('loads all customer items using only the dynamically provided CUSTOMER_ID', () => {
    let items: CartItem[] = [];
    service.getCart(3).subscribe((result) => (items = result));

    const request = http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=3');
    expect(request.request.method).toBe('GET');
    expect(request.request.params.get('PRODUCT_ID')).toBeNull();
    expect(request.request.params.get('SELLER_ID')).toBeNull();
    request.flush(CART_RESPONSE);

    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      product: {
        id: '12',
        name: 'Head Set',
        sku: 'SKU0012',
        imageUrl: '/uploads/products/headset.png',
        price: 600,
        originalPrice: 3000,
      },
      quantity: 2,
      apiDetails: {
        cartId: '70',
        sellerId: 8,
        customerId: 3,
        unitPrice: 600,
        cartDiscount: 50,
        tax: 45,
        totalAmount: 945,
      },
    });
    expect(items[0]?.apiDetails?.variant).toBeUndefined();
    expect(items[1]?.apiDetails?.variant).toEqual({
      id: '21',
      name: 'Steel',
      sku: 'VAR0021',
      barcode: '12345',
      color: 'Silver',
      size: 'Large',
      // CHANGED (new): SIZE_ID, so a guest's row of the same variant and size is not added again after Login.
      sizeId: 2,
      material: 'Stainless steel',
    });
    expect(items[1]?.product.imageUrl).toBe('./images/latest-gadgets.svg');
  });

  // CHANGED (new)
  it('keeps an S3 PRODUCT_IMAGE as imageKey instead of a relative URL', () => {
    let items: CartItem[] = [];
    service.getCart(3).subscribe((result) => (items = result));
    http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=3').flush({
      ...CART_RESPONSE,
      data: [{ ...CART_RESPONSE.data[0], PRODUCT_IMAGE: 'products/866dea6fc30de9342300a6e901f8df6f.png' }],
    });

    expect(items[0]?.product.imageKey).toBe('products/866dea6fc30de9342300a6e901f8df6f.png');
    expect(items[0]?.product.imageUrl).toBe('./images/latest-gadgets.svg');
    expect(items[0]?.product.imageUrl).not.toBe('/products/866dea6fc30de9342300a6e901f8df6f.png');
  });

  // CHANGED: a variant row shows its VARIANT_IMAGE, else the product's primary image (PRODUCT_IMAGE).
  describe('variant image', () => {
    const PRODUCT_KEY = 'products/blue-shirt.png';
    /** A row of product 7 added with variant 22, whose VARIANT_IMAGE is `variantImage`. */
    const variantRow = (variantImage: string | null) => ({
      ...CART_RESPONSE.data[0],
      PRODUCT_ID: 7,
      PRODUCT_IMAGE: PRODUCT_KEY,
      PRODUCT_VARIANT_ID: 22,
      VARIANT_ID: 22,
      VARIANT_NAME: 'White S',
      VARIANT_IMAGE: variantImage,
    });
    function cartWith(row: Record<string, unknown>): CartItem {
      let items: CartItem[] = [];
      service.getCart(3).subscribe((result) => (items = result));
      http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=3').flush({ ...CART_RESPONSE, data: [row] });
      return items[0]!;
    }

    it("uses the variant's S3 image instead of the product image", () => {
      const item = cartWith(variantRow('variants/white-shirt.png'));
      expect(item.product.imageKey).toBe('variants/white-shirt.png');
      expect(item.product.imageUrl).toBe('./images/latest-gadgets.svg');
      expect(item.apiDetails?.variant?.id).toBe('22');
    });

    it("serves a legacy variant image file name from /uploads, like the product page", () => {
      const item = cartWith(variantRow('white-shirt.png'));
      expect(item.product.imageKey).toBeUndefined();
      expect(item.product.imageUrl).toBe('/uploads/white-shirt.png');
    });

    // CHANGED: a variant without its own image shows the product's primary image (it kept the empty image box).
    it("falls back to the product's primary image when the variant has no image of its own", () => {
      for (const variantImage of [null, '', '  ']) {
        const item = cartWith(variantRow(variantImage));
        expect(item.product.imageKey).toBe(PRODUCT_KEY);
        expect(item.product.imageUrl).toBe('./images/latest-gadgets.svg');
        expect(item.apiDetails?.variant?.id).toBe('22');
      }
    });

    // CHANGED (new)
    it('keeps the empty image box when neither the variant nor the product has an image', () => {
      for (const productImage of [null, '']) {
        const item = cartWith({ ...variantRow(null), PRODUCT_IMAGE: productImage });
        expect(item.product.imageKey).toBeUndefined();
        expect(item.product.imageUrl).toBe('./images/latest-gadgets.svg');
        expect(item.apiDetails?.productImagePath).toBeUndefined();
      }
    });

    // CHANGED (new): the backend's multipart products/insert stores PRODUCT_IMAGE as "products/<id>/images/<file>".
    it('leaves a "products/<id>/images/<file>" PRODUCT_IMAGE to CartService, never as a broken relative URL', () => {
      const NESTED = 'products/4/images/ef802eac-adac-4d9f-a135-81de14fa32e6.png';
      for (const row of [{ ...variantRow(null), PRODUCT_IMAGE: NESTED }, { ...CART_RESPONSE.data[0], PRODUCT_IMAGE: NESTED }]) {
        const item = cartWith(row);
        expect(item.product.imageKey).toBeUndefined();
        expect(item.product.imagePath).toBeUndefined();
        expect(item.product.imageUrl).toBe('./images/latest-gadgets.svg');
        expect(item.apiDetails?.productImagePath).toBe(NESTED);
      }
      // A variant's own image still wins.
      const own = cartWith({ ...variantRow('variants/white-shirt.png'), PRODUCT_IMAGE: NESTED });
      expect(own.product.imageKey).toBe('variants/white-shirt.png');
      expect(own.apiDetails?.productImagePath).toBeUndefined();
    });

    it('keeps the product image for a row without a variant', () => {
      const item = cartWith({ ...CART_RESPONSE.data[0], PRODUCT_IMAGE: PRODUCT_KEY });
      expect(item.product.imageKey).toBe(PRODUCT_KEY);
      expect(item.apiDetails?.variant).toBeUndefined();
    });
  });

  it('returns an empty cart for a successful response with no customer rows', () => {
    let items: CartItem[] | undefined;
    service.getCart(3).subscribe((result) => (items = result));

    http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=3').flush({
      success: true,
      message: 'No shopping cart records found for this customer',
      CUSTOMER_ID: 3,
      total_records: 0,
      data: [],
    });

    expect(items).toEqual([]);
  });

  it('returns an empty list for a successful empty cart', () => {
    let items: unknown;
    service.getCart(3).subscribe((result) => (items = result));
    http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=3').flush({
      success: true,
      message: 'Shopping cart details fetched successfully',
      data: [],
    });

    expect(items).toEqual([]);
  });

  it('rejects invalid customer IDs and cart records returned for another customer', () => {
    expect(() => service.getCart(0)).toThrowError(RangeError);

    let error: unknown;
    service.getCart(3).subscribe({ error: (caught: unknown) => (error = caught) });
    const response = {
      ...CART_RESPONSE,
      data: CART_RESPONSE.data.map((item, index) =>
        index === 0 ? { ...item, CUSTOMER_ID: 4 } : item,
      ),
    };
    http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=3').flush(response);

    expect(error).toEqual(new Error('The shopping cart API returned an item for a different customer.'));
  });

  it('does not write diagnostic output to the console when a customer mismatch is rejected', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    service.getCart(1).subscribe({ error: () => undefined });
    http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=1').flush(CART_RESPONSE);

    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  describe('with a customer session (USER_ID 3, CUSTOMER_ID 1)', () => {
    beforeEach(() => signIn('CUSTOMER', { USER_ID: 3, CUSTOMER_ID: 1 }));

    it('loads the cart with the CUSTOMER_ID, not the USER_ID', () => {
      let items: CartItem[] = [];
      service.getCart(auth.customerId() as number).subscribe((result) => (items = result));

      const request = http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=1');
      request.flush({
        ...CART_RESPONSE,
        data: CART_RESPONSE.data.map((item) => ({ ...item, CUSTOMER_ID: 1 })),
      });

      expect(items).toHaveLength(2);
      expect(items.every((item) => item.apiDetails?.customerId === 1)).toBe(true);
    });

    it('rejects rows saved under the USER_ID when the logged-in customer is a different ID', () => {
      let error: unknown;
      service.getCart(auth.customerId() as number).subscribe({ error: (caught: unknown) => (error = caught) });

      // CART_RESPONSE rows carry CUSTOMER_ID 3, which is this person's USER_ID, not their customer.
      http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=1').flush(CART_RESPONSE);

      expect(error).toEqual(new Error('The shopping cart API returned an item for a different customer.'));
    });

    // CHANGED: the body also carries SIZE.
    it('posts CUSTOMER_ID 1 and CREATED_BY 3 to shopping_cart/insert', () => {
      let completed = false;
      service.addItem(CART_ITEM).subscribe({ complete: () => (completed = true) });

      const request = http.expectOne(INSERT_URL);
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual({
        PRODUCT_ID: 9,
        SELLER_ID: 1,
        PRODUCT_VARIANT_ID: 14,
        SIZE: 2,
        QUANTITY: 1,
        UNIT_PRICE: 115000,
        DISCOUNT: 0,
        TAX: 0,
        TOTAL_AMOUNT: 115000,
        CUSTOMER_ID: 1,
        CREATED_BY: 3,
      });
      request.flush('Shopping cart item added successfully');

      expect(completed).toBe(true);
    });

    it('never sends the USER_ID as CUSTOMER_ID', () => {
      service.addItem(CART_ITEM).subscribe();

      const request = http.expectOne(INSERT_URL);
      const body = request.request.body as Record<string, number>;
      expect(body['CUSTOMER_ID']).toBe(auth.customerId());
      expect(body['CUSTOMER_ID']).not.toBe(auth.userId());
      expect(body['CREATED_BY']).toBe(auth.userId());
      request.flush('');
    });

    it('ignores CUSTOMER_ID and CREATED_BY values passed in by the caller', () => {
      service
        .addItem({ ...CART_ITEM, CUSTOMER_ID: 99, CREATED_BY: 99 } as unknown as typeof CART_ITEM)
        .subscribe();

      const request = http.expectOne(INSERT_URL);
      expect(request.request.body).toMatchObject({ CUSTOMER_ID: 1, CREATED_BY: 3 });
      request.flush('');
    });

    // CHANGED (new): a product without sizes sends SIZE null.
    it('sends SIZE null for a product without sizes', () => {
      service.addItem({ ...CART_ITEM, SIZE: null }).subscribe();

      const request = http.expectOne(INSERT_URL);
      expect(request.request.body).toMatchObject({ PRODUCT_VARIANT_ID: 14, SIZE: null });
      request.flush('');
    });

    // CHANGED (new): the main product (no variant selected) of a product the Admin created (no seller).
    // CHANGED: PRODUCT_VARIANT_ID null (it was left out).
    it('sends a main product with PRODUCT_VARIANT_ID null, and without SELLER_ID when it has none', () => {
      const mainProduct = {
        PRODUCT_ID: 9, PRODUCT_VARIANT_ID: null, SIZE: null, QUANTITY: 1, UNIT_PRICE: 120000, DISCOUNT: 0, TAX: 0,
        TOTAL_AMOUNT: 120000,
      };
      service.addItem({ ...mainProduct, SELLER_ID: 1 }).subscribe();
      const withSeller = http.expectOne(INSERT_URL);
      expect(withSeller.request.body).toEqual({ ...mainProduct, SELLER_ID: 1, CUSTOMER_ID: 1, CREATED_BY: 3 });
      withSeller.flush('Shopping cart item added successfully');

      service.addItem(mainProduct).subscribe();
      const withoutSeller = http.expectOne(INSERT_URL);
      expect(withoutSeller.request.body).toEqual({ ...mainProduct, CUSTOMER_ID: 1, CREATED_BY: 3 });
      withoutSeller.flush('Shopping cart item added successfully');
    });

    // CHANGED: also an invalid SIZE.
    it('rejects invalid IDs and amounts without sending a request', () => {
      const invalid = [
        { PRODUCT_ID: 0 },
        { SELLER_ID: -1 },
        { SELLER_ID: 1.5 },
        { PRODUCT_VARIANT_ID: 0 },
        { SIZE: 0 },
        { SIZE: 2.5 },
        { QUANTITY: 0 },
        { UNIT_PRICE: -1 },
        { DISCOUNT: Number.NaN },
        { TAX: -0.5 },
        { TOTAL_AMOUNT: Number.POSITIVE_INFINITY },
      ];

      for (const override of invalid) {
        let error: unknown;
        service.addItem({ ...CART_ITEM, ...override }).subscribe({ error: (caught: unknown) => (error = caught) });
        expect(error).toBeInstanceOf(RangeError);
      }
      http.expectNone(INSERT_URL);
    });

    it('reports a failure returned in a JSON body', () => {
      let error: unknown;
      service.addItem(CART_ITEM).subscribe({ error: (caught: unknown) => (error = caught) });

      http.expectOne(INSERT_URL).flush(JSON.stringify({ status: 'FAILURE', message: 'Product is out of stock.' }));

      expect(error).toEqual(new Error('Product is out of stock.'));
    });

    it('reports a failure returned as plain text', () => {
      let error: unknown;
      service.addItem(CART_ITEM).subscribe({ error: (caught: unknown) => (error = caught) });

      http.expectOne(INSERT_URL).flush('Failed to add the item.');

      expect(error).toEqual(new Error('Failed to add the item.'));
    });

    // CHANGED (new): the image the customer had in the Product View's big image when they added the line.
    describe('image added with', () => {
      /** Product 9, variant 14, size 2 (CART_ITEM's line) in customer 1's cart, sent with `image` fields. */
      const lineRow = (image: Record<string, unknown>) => ({
        ...CART_RESPONSE.data[1], CUSTOMER_ID: 1, PRODUCT_ID: 9, SELLER_ID: 1, VARIANT_ID: 14, SIZE_ID: 2, ...image,
      });
      function readCart(rows: Record<string, unknown>[]): CartItem[] {
        let items: CartItem[] = [];
        service.getCart(1).subscribe((result) => (items = result));
        http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=1').flush({ ...CART_RESPONSE, data: rows });
        return items;
      }

      it('shows it on the line once added, instead of VARIANT_IMAGE, without sending it to the API', () => {
        service.addItem(CART_ITEM, { imageKey: 'products/main.png' }).subscribe();
        const request = http.expectOne(INSERT_URL);
        expect(Object.keys(request.request.body as object).some((key) => /image/i.test(key))).toBe(false);
        request.flush('Shopping cart item added successfully');

        const [line, other] = readCart([
          lineRow({ PRODUCT_IMAGE: 'products/main.png', VARIANT_IMAGE: 'variants/white.png' }),
          lineRow({ CART_ID: 72, SIZE_ID: 3, PRODUCT_IMAGE: 'products/main.png', VARIANT_IMAGE: 'variants/white.png' }),
        ]);
        expect(line.product.imageKey).toBe('products/main.png');
        // The same variant in another size is another line: its own image.
        expect(other.product.imageKey).toBe('variants/white.png');
      });

      it('keeps the variant image the customer chose, also after the page is opened again', () => {
        service.addItem(CART_ITEM, { imageUrl: '/uploads/white.png' }).subscribe();
        http.expectOne(INSERT_URL).flush('');

        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
          providers: [provideHttpClient(), provideHttpClientTesting(), { provide: API_BASE_URL, useValue: '/api' }],
        });
        service = TestBed.inject(ShoppingCartService);
        http = TestBed.inject(HttpTestingController);

        const [line] = readCart([lineRow({ PRODUCT_IMAGE: 'products/main.png', VARIANT_IMAGE: 'variants/white.png' })]);
        expect(line.product.imageKey).toBeUndefined();
        expect(line.product.imageUrl).toBe('/uploads/white.png');
      });

      // CHANGED (new): dev variant 5 of product 4 has VARIANT_IMAGE null; its images are only in product_variant/get IMAGES.
      it("shows it on a variant line whose row has no image of its own (VARIANT_IMAGE null)", () => {
        const WHITE = 'https://bucket.example/products/9/variants/14/images/white.png';
        service.addItem(CART_ITEM, { imageUrl: WHITE, imagePath: WHITE }).subscribe();
        http.expectOne(INSERT_URL).flush('Shopping cart item added successfully');

        const [line] = readCart([lineRow({ PRODUCT_IMAGE: 'products/9/images/main.png', VARIANT_IMAGE: null })]);
        expect(line.product.imageKey).toBeUndefined();
        expect(line.product.imageUrl).toBe(WHITE);
      });

      it('keeps nothing when the insert fails, and forgets the line when it is removed', () => {
        service.addItem(CART_ITEM, { imageKey: 'products/main.png' }).subscribe({ error: () => undefined });
        http.expectOne(INSERT_URL).flush('Failed to add the item.');
        expect(readCart([lineRow({ VARIANT_IMAGE: 'variants/white.png' })])[0].product.imageKey).toBe('variants/white.png');

        service.addItem(CART_ITEM, { imageKey: 'products/main.png' }).subscribe();
        http.expectOne(INSERT_URL).flush('');
        const [line] = readCart([lineRow({ VARIANT_IMAGE: 'variants/white.png' })]);
        expect(line.product.imageKey).toBe('products/main.png');

        service.removeItem(line).subscribe();
        http.expectOne('/api/shopping_cart/delete').flush('Cart item deleted successfully');
        expect(readCart([lineRow({ VARIANT_IMAGE: 'variants/white.png' })])[0].product.imageKey).toBe('variants/white.png');
      });
    });
  });

  describe('addItem without a usable customer ID', () => {
    function expectNoInsert(): void {
      let error: unknown;
      service.addItem(CART_ITEM).subscribe({ error: (caught: unknown) => (error = caught) });

      expect(error).toEqual(new Error('Sign in as a customer to add items to your cart.'));
      http.expectNone(INSERT_URL);
    }

    it('sends nothing when signed out', () => {
      expectNoInsert();
    });

    it('sends nothing for a customer whose token has no CUSTOMER_ID, and never falls back to USER_ID', () => {
      signIn('CUSTOMER', { USER_ID: 3 });

      expect(auth.userId()).toBe(3);
      expect(auth.customerId()).toBeUndefined();
      expectNoInsert();
    });

    it('sends nothing for a customer whose CUSTOMER_ID claim is null', () => {
      signIn('CUSTOMER', { USER_ID: 3, CUSTOMER_ID: null });

      expectNoInsert();
    });

    it('sends nothing for a seller or an admin session', () => {
      signIn('SELLER', { USER_ID: 8, SELLER_ID: 5 });
      expectNoInsert();

      signIn('ADMIN', { USER_ID: 1, ADMIN_ID: 2 });
      expectNoInsert();
    });
  });
  // CHANGED (new): Remove sends PRODUCT_VARIANT_ID only for a row with a variant (a row without one sent NaN, which
  // failed before any request with "Cart, product, seller and customer IDs must be positive safe integers.").
  describe('removeItem (DELETE shopping_cart/delete)', () => {
    function loadRows(): CartItem[] {
      signIn('CUSTOMER', { USER_ID: 3, CUSTOMER_ID: 3 });
      let items: CartItem[] = [];
      service.getCart(3).subscribe((result) => (items = result));
      http.expectOne((request) => request.url.endsWith('/shopping_cart/get')).flush(CART_RESPONSE);
      return items;
    }

    it('deletes a row without a variant with its four IDs and no PRODUCT_VARIANT_ID', () => {
      const [headSet] = loadRows();
      let removed = false;
      service.removeItem(headSet).subscribe({ complete: () => (removed = true) });

      const request = http.expectOne('/api/shopping_cart/delete');
      expect(request.request.method).toBe('DELETE');
      expect(request.request.body).toEqual({ CART_ID: 70, PRODUCT_ID: 12, SELLER_ID: 8, CUSTOMER_ID: 3 });
      request.flush('Cart item deleted successfully');
      expect(removed).toBe(true);
    });

    it('does not delete a row belonging to a different signed-in customer', () => {
      const [headSet] = loadRows();
      signIn('CUSTOMER', { USER_ID: 8, CUSTOMER_ID: 8 });

      let error: unknown;
      service.removeItem(headSet).subscribe({ error: (caught: unknown) => (error = caught) });

      expect(error).toEqual(new Error('This cart item does not belong to the signed-in customer.'));
      http.expectNone('/api/shopping_cart/delete');
    });

    it('sends the PRODUCT_VARIANT_ID of a row with a variant', () => {
      const [, mug] = loadRows();
      service.removeItem(mug).subscribe();

      const request = http.expectOne('/api/shopping_cart/delete');
      expect(request.request.body).toEqual({ CART_ID: 71, PRODUCT_ID: 13, SELLER_ID: 9, CUSTOMER_ID: 3, PRODUCT_VARIANT_ID: 21 });
      request.flush('Cart item deleted successfully');
    });

    // CHANGED (new): the main product of a product the Admin created has no seller.
    it('reads and deletes a row without a seller (SELLER_ID null), with no SELLER_ID; an invalid one is still an error', () => {
      signIn('CUSTOMER', { USER_ID: 3, CUSTOMER_ID: 3 });
      let items: CartItem[] = [];
      service.getCart(3).subscribe((result) => (items = result));
      http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=3').flush({ ...CART_RESPONSE, data: [{ ...CART_RESPONSE.data[0], SELLER_ID: null }] });
      expect(items).toHaveLength(1);
      expect(items[0].apiDetails?.sellerId).toBeUndefined();

      service.removeItem(items[0]).subscribe();
      const request = http.expectOne('/api/shopping_cart/delete');
      expect(request.request.body).toEqual({ CART_ID: 70, PRODUCT_ID: 12, CUSTOMER_ID: 3 });
      request.flush('Cart item deleted successfully');

      let error: unknown;
      service.getCart(3).subscribe({ error: (caught: unknown) => (error = caught) });
      http.expectOne('/api/shopping_cart/get?CUSTOMER_ID=3').flush({ ...CART_RESPONSE, data: [{ ...CART_RESPONSE.data[0], SELLER_ID: 0 }] });
      expect(error).toEqual(new Error('The shopping cart API returned an invalid seller ID.'));
    });
  });
  // CHANGED (new): the cart's quantity buttons.
  describe('changeQuantity (PUT quantity)', () => {
    const QUANTITY_URL = '/api/quantity';

    function loadRows(): CartItem[] {
      signIn('CUSTOMER', { USER_ID: 3, CUSTOMER_ID: 3 });
      let items: CartItem[] = [];
      service.getCart(3).subscribe((result) => (items = result));
      http.expectOne((request) => request.url.endsWith('/shopping_cart/get')).flush(CART_RESPONSE);
      return items;
    }

    function answer(cartId: number, productId: number, quantity: unknown, message = 'Quantity increased successfully') {
      return { success: true, message, data: { CART_ID: cartId, PRODUCT_ID: productId, QUANTITY: quantity } };
    }

    it('sends the row\'s CART_ID (not its PRODUCT_ID) with INCREASE or DECREASE and emits the answered QUANTITY', () => {
      const [headSet, mug] = loadRows();
      const quantities: number[] = [];

      service.changeQuantity(headSet, 'INCREASE').subscribe((quantity) => quantities.push(quantity));
      const increase = http.expectOne(QUANTITY_URL);
      expect(increase.request.method).toBe('PUT');
      expect(increase.request.body).toEqual({ CART_ID: 70, ACTION: 'INCREASE' });
      increase.flush(answer(70, 12, 3));

      service.changeQuantity(mug, 'DECREASE').subscribe((quantity) => quantities.push(quantity));
      const decrease = http.expectOne(QUANTITY_URL);
      expect(decrease.request.body).toEqual({ CART_ID: 71, ACTION: 'DECREASE' });
      decrease.flush(answer(71, 13, 1, 'Quantity decreased successfully'));

      expect(quantities).toEqual([3, 1]);
    });

    it('reports a failure the answer gives, with its message', () => {
      const [headSet] = loadRows();
      let error: unknown;
      service.changeQuantity(headSet, 'INCREASE').subscribe({ error: (caught: unknown) => (error = caught) });
      http.expectOne(QUANTITY_URL).flush({ success: false, message: 'Only 2 left in stock', data: null });
      expect(error).toEqual(new Error('Only 2 left in stock'));
    });

    it('rejects an answer for another cart row or product, or without a valid QUANTITY', () => {
      const [headSet] = loadRows();
      const cases: [unknown, string][] = [
        [answer(71, 12, 3), 'The cart quantity API returned another cart item.'],
        [answer(70, 13, 3), 'The cart quantity API returned another product.'],
        [answer(70, 12, 0), 'The cart quantity API returned an invalid quantity.'],
        [answer(70, 12, '2.5'), 'The cart quantity API returned an invalid quantity.'],
        [{ success: true, message: 'Quantity increased successfully' }, 'The cart quantity API returned an invalid response.'],
        ['OK', 'The cart quantity API returned an invalid response.'],
      ];
      for (const [body, message] of cases) {
        let error: unknown;
        service.changeQuantity(headSet, 'INCREASE').subscribe({ error: (caught: unknown) => (error = caught) });
        http.expectOne(QUANTITY_URL).flush(body as object);
        expect(error).toEqual(new Error(message));
      }
    });

    it('sends nothing for a row of another customer or a row that is not in the saved cart', () => {
      const [headSet] = loadRows();
      const errors: unknown[] = [];
      service.changeQuantity({ product: headSet.product, quantity: 2 }, 'INCREASE').subscribe({ error: (caught: unknown) => errors.push(caught) });
      signIn('CUSTOMER', { USER_ID: 8, CUSTOMER_ID: 8 });
      service.changeQuantity(headSet, 'INCREASE').subscribe({ error: (caught: unknown) => errors.push(caught) });

      expect(errors).toEqual([
        new Error('This item is not in the saved shopping cart, so its quantity cannot be changed through the API.'),
        new Error('This cart item does not belong to the signed-in customer.'),
      ]);
      http.expectNone(QUANTITY_URL);
    });
  });
  // CHANGED: the wishlist tests (move_to_cart/get, move_to_cart/update, wishlist/save_for_later) moved to
  // wishlist.service.spec.ts with the new wishlist APIs.
});
