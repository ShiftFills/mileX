import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API_BASE_URL } from '@core/config/api.config';
import { STORAGE_KEYS } from '@core/constants/storage-keys';
import { CartApiDetails, CartItem, Product } from '@shared/models';
import { AuthService } from './auth.service';
import { ProductCatalogService } from './product-catalog.service';
import { CartLine, CartService, cartRowIsLine } from './cart.service';

const PRODUCTS_RESPONSE = {
  status: 'SUCCESS',
  data: [
    { PRODUCT_ID: 3, PRODUCT_NAME: 'Samsung Galaxy S25', PRICE: '80000.00', SELLING_PRICE: '75000.00', STOCK_QUANTITY: 100, MAXIMUM_ORDER_QUANTITY: 5, CATEGORY_ID: 1, IS_ACTIVE: 1 },
    { PRODUCT_ID: 4, PRODUCT_NAME: 'Wireless Mouse Updated', PRICE: '999.00', SELLING_PRICE: '749.00', STOCK_QUANTITY: 90, MAXIMUM_ORDER_QUANTITY: 10, CATEGORY_ID: 1, IS_ACTIVE: 1 },
    { PRODUCT_ID: 5, PRODUCT_NAME: 'Wireless Mouse', PRICE: '999.00', SELLING_PRICE: '799.00', STOCK_QUANTITY: 100, MAXIMUM_ORDER_QUANTITY: 10, CATEGORY_ID: 3, IS_ACTIVE: 1 },
    { PRODUCT_ID: 6, PRODUCT_NAME: 'laptop', PRICE: '999.00', SELLING_PRICE: '799.00', STOCK_QUANTITY: 100, MAXIMUM_ORDER_QUANTITY: 10, CATEGORY_ID: 3, IS_ACTIVE: 1 },
    { PRODUCT_ID: 10, PRODUCT_NAME: 'lenovo S25', PRICE: '80000.00', SELLING_PRICE: '75000.00', STOCK_QUANTITY: 100, MAXIMUM_ORDER_QUANTITY: 10, CATEGORY_ID: 1, IS_ACTIVE: 1 },
  ],
};

function productById(catalog: ProductCatalogService, id: string) {
  const product = catalog.findById(id);
  if (!product) throw new Error(`Expected product "${id}" in the catalog.`);
  return product;
}

describe('CartService', () => {
  let cart: CartService;
  let catalog: ProductCatalogService;
  let http: HttpTestingController;

  // CHANGED: CartService no longer loads the catalog itself; a page does, so the tests load it here.
  function loadProducts(): void {
    catalog.load();
    http.expectOne((request) => request.url.endsWith('/products/get')).flush(PRODUCTS_RESPONSE);
  }

  /** Answers the product-status lookup CartService sends for an API cart row's product (CHANGED (new)). */
  function answerStatus(productId: number, isActive: 'ACTIVE' | 'INACTIVE' = 'ACTIVE'): void {
    http.expectOne(`/api/products/get?PRODUCT_ID=${productId}`).flush({
      status: true,
      data: [{ PRODUCT_ID: productId, PRODUCT_NAME: 'Product', SELLING_PRICE: '749.00', IS_ACTIVE: isActive }],
    });
  }

  beforeEach(() => {
    localStorage.removeItem(STORAGE_KEYS.cart);
    localStorage.removeItem(STORAGE_KEYS.guestCart);
    sessionStorage.clear();
      TestBed.configureTestingModule({
        providers: [provideHttpClient(), provideHttpClientTesting(), { provide: API_BASE_URL, useValue: '/api' }],
      });
    cart = TestBed.inject(CartService);
    catalog = TestBed.inject(ProductCatalogService);
    http = TestBed.inject(HttpTestingController);
    loadProducts();
  });

  afterEach(() => {
    http.verify();
    localStorage.removeItem(STORAGE_KEYS.cart);
    localStorage.removeItem(STORAGE_KEYS.guestCart);
  });

  it('keeps cart state and derived totals synchronized after add, quantity update, and remove', () => {
    const product = productById(catalog, '4');

    cart.add(product, 2);
    expect(cart.count()).toBe(2);
    expect(cart.subtotal()).toBe(1498);
    expect(cart.shippingCost()).toBe(0);
    expect(cart.total()).toBe(1498);

    cart.add(product);
    expect(cart.items()).toHaveLength(1);
    expect(cart.count()).toBe(3);

    cart.setQuantity(product.id, 1);
    expect(cart.count()).toBe(1);
    expect(cart.subtotal()).toBe(749);

    cart.remove(product.id);
    expect(cart.items()).toEqual([]);
    expect(cart.count()).toBe(0);
    expect(cart.total()).toBe(0);
  });

  it('restores persisted item IDs using the latest API product values', () => {
    const product = productById(catalog, '4');
    cart.add(product, 2);
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEYS.cart) ?? 'null') as {
      product: { id: string; price: number };
      quantity: number;
    }[];
    expect(stored).toHaveLength(1);
    stored[0]!.product.price = 1;
    localStorage.setItem(STORAGE_KEYS.cart, JSON.stringify(stored));

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
    providers: [provideHttpClient(), provideHttpClientTesting(), { provide: API_BASE_URL, useValue: '/api' }],
    });
    const restoredCart = TestBed.inject(CartService);
    const controller = TestBed.inject(HttpTestingController);
    TestBed.inject(ProductCatalogService).load();
    controller.expectOne((request) => request.url.endsWith('/products/get')).flush(PRODUCTS_RESPONSE);

    expect(restoredCart.count()).toBe(2);
    expect(restoredCart.items()[0]?.product.id).toBe(product.id);
    expect(restoredCart.subtotal()).toBe(product.price * 2);
    controller.verify();
  });

  // CHANGED (new): the storefront header creates CartService on every page, including the Home page.
  it('does not request the product catalog by itself, but counts saved rows for the header badge', () => {
    localStorage.setItem(
      STORAGE_KEYS.cart,
      JSON.stringify([{ product: { id: '4' }, quantity: 2 }, { product: { id: '5' }, quantity: 1 }]),
    );

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: API_BASE_URL, useValue: '/api' }],
    });
    const restoredCart = TestBed.inject(CartService);
    const controller = TestBed.inject(HttpTestingController);

    controller.expectNone((request) => request.url.endsWith('/products/get'));
    expect(restoredCart.badgeCount()).toBe(3);
    // Totals only include restored rows, so they are unchanged until the catalog is loaded.
    expect(restoredCart.count()).toBe(0);
    expect(restoredCart.items()).toEqual([]);

    // A page that shows the cart loads the catalog, which restores the rows with the latest values.
    TestBed.inject(ProductCatalogService).load();
    controller.expectOne((request) => request.url.endsWith('/products/get')).flush(PRODUCTS_RESPONSE);
    expect(restoredCart.items().map((item) => [item.product.id, item.quantity])).toEqual([['4', 2], ['5', 1]]);
    expect(restoredCart.count()).toBe(3);
    expect(restoredCart.badgeCount()).toBe(3);
    controller.verify();
  });

  it('ignores invalid quantities, out-of-stock products, and quantities above order limits', () => {
    const product = productById(catalog, '3');

    cart.add(product, 6);
    expect(cart.items()).toEqual([]);

    cart.add(product, 5);
    cart.add({ ...product, inStock: false });
    cart.setQuantity(product.id, 6);
    cart.setQuantity(product.id, 0);

    expect(cart.items()).toEqual([]);
    expect(localStorage.getItem(STORAGE_KEYS.cart)).toBe('[]');
  });

  it('waives shipping above the free shipping threshold', () => {
    cart.add(productById(catalog, '3'));
    expect(cart.shippingCost()).toBe(0);
    expect(cart.total()).toBe(75000);
  });

  it('drops persisted cart entries that are no longer in the API catalog', () => {
    localStorage.setItem(
      STORAGE_KEYS.cart,
      JSON.stringify([{ product: { id: 'legacy-demo-product' }, quantity: 1 }]),
    );

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: API_BASE_URL, useValue: '/api' }],
    });
    const restoredCart = TestBed.inject(CartService);
    const controller = TestBed.inject(HttpTestingController);
    TestBed.inject(ProductCatalogService).load();
    controller.expectOne((request) => request.url.endsWith('/products/get')).flush(PRODUCTS_RESPONSE);

    expect(restoredCart.items()).toEqual([]);
    expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.cart) ?? 'null')).toEqual([]);
    controller.verify();
  });

  it('merges fetched cart items with existing local items and replaces local duplicates', () => {
    const localProduct = productById(catalog, '4');
    const fetchedItem = {
      product: { ...localProduct, name: 'Server product', price: 600 },
      quantity: 2,
      apiDetails: {
        cartId: '70',
        sellerId: 12,
        customerId: 3,
        originalQuantity: 2,
        unitPrice: 600,
        cartDiscount: 50,
        productDiscount: 0,
        tax: 45,
        totalAmount: 945,
        saveForLater: false,
      },
    };

    cart.mergeFetchedItems([fetchedItem]);
    answerStatus(4);

    expect(cart.items()).toEqual([fetchedItem]);
    expect(cart.count()).toBe(2);
    expect(cart.subtotal()).toBe(1200);
  });

  // CHANGED (new): an inactive (delisted) product already in the cart.
  describe('delisted products', () => {
    function apiRow(productId: string, cartId: string, quantity: number) {
      const product = productById(catalog, productId);
      return {
        product,
        quantity,
        apiDetails: {
          cartId, sellerId: 12, customerId: 3, originalQuantity: quantity, unitPrice: product.price,
          cartDiscount: 0, productDiscount: 0, tax: 0, totalAmount: product.price * quantity, saveForLater: false,
        },
      };
    }

    it('marks an inactive product\'s row, leaves it out of the totals and blocks checkout until it is removed', () => {
      cart.mergeFetchedItems([apiRow('4', '70', 2), apiRow('5', '71', 1)]);
      expect(cart.subtotal()).toBe(749 * 2 + 799);
      answerStatus(4);
      answerStatus(5, 'INACTIVE');

      const delisted = cart.items().find((item) => item.product.id === '5');
      expect(delisted?.product).toMatchObject({ isActive: false, inStock: false });
      expect(cart.hasDelistedItems()).toBe(true);
      expect(cart.hasUnavailableItems()).toBe(true);
      expect(cart.purchasableItems().map((item) => item.product.id)).toEqual(['4']);
      expect(cart.purchasableCount()).toBe(2);
      expect(cart.subtotal()).toBe(749 * 2);
      expect(cart.total()).toBe(749 * 2 + cart.shippingCost());
      // The header badge still counts the row until it is removed.
      expect(cart.count()).toBe(3);

      // The status is remembered: a later cart load marks the row at once, without asking again.
      cart.mergeFetchedItems([apiRow('4', '70', 2), apiRow('5', '71', 1)]);
      http.expectNone((request) => request.params.has('PRODUCT_ID'));
      expect(cart.hasDelistedItems()).toBe(true);

      cart.remove('5', '71');
      expect(cart.hasDelistedItems()).toBe(false);
      expect(cart.hasUnavailableItems()).toBe(false);
    });

    it('keeps a row whose status lookup failed, and asks again on the next cart load', () => {
      cart.mergeFetchedItems([apiRow('4', '70', 1)]);
      http.expectOne('/api/products/get?PRODUCT_ID=4').flush('Server error', { status: 500, statusText: 'Server Error' });
      expect(cart.hasDelistedItems()).toBe(false);
      expect(cart.subtotal()).toBe(749);

      cart.mergeFetchedItems([apiRow('4', '70', 1)]);
      answerStatus(4);
    });
  });

  // CHANGED (new): a row without an image it can show gets its product's primary image from the status lookup's answer
  // (products/get?PRODUCT_ID=<id>), so no other request is made for images.
  describe('row images', () => {
    const FALLBACK = './images/latest-gadgets.svg';
    const NESTED = 'products/4/images/main.png';
    const MAIN_URL = 'https://bucket.example/products/4/images/main.png';
    const OTHER_URL = 'https://bucket.example/products/4/images/other.png';
    const WHITE_URL = 'https://bucket.example/products/4/variants/5/images/white.png';

    /** A shopping_cart/get row of product 4 as ShoppingCartService maps it. */
    function apiRow(cartId: string, product: Partial<Product> = {}, details: Partial<CartApiDetails> = {}): CartItem {
      return {
        product: {
          id: '4', name: 'Wi-Fi 6 Router', description: '', price: 2899, currency: 'INR', category: 'uncategorized',
          inStock: true, imageUrl: FALLBACK, ...product,
        },
        quantity: 1,
        apiDetails: {
          cartId, sellerId: 2, customerId: 3, originalQuantity: 1, unitPrice: 2899, cartDiscount: 0, productDiscount: 0,
          tax: 0, totalAmount: 2899, saveForLater: false, ...details,
        },
      };
    }

    /** products/get?PRODUCT_ID=4 as dev sends it: PRODUCT_IMAGE is the second IMAGES entry's path. */
    function answerWithImages(): void {
      http.expectOne('/api/products/get?PRODUCT_ID=4').flush({
        status: true,
        data: [{
          PRODUCT_ID: 4, PRODUCT_NAME: 'Wi-Fi 6 Router', SELLING_PRICE: '2799.00', IS_ACTIVE: 'ACTIVE', PRODUCT_IMAGE: NESTED,
          VARIANTS: [{ VARIANT_ID: 5, SELLING_PRICE: '2899.00', STOCK_QUANTITY: 89 }],
          IMAGES: [
            { PRODUCT_IMAGE_ID: 5, IMAGE_PATH: 'products/4/images/other.png', IMAGE_URL: OTHER_URL },
            { PRODUCT_IMAGE_ID: 4, IMAGE_PATH: NESTED, IMAGE_URL: MAIN_URL },
          ],
        }],
      });
    }

    const imageOf = (cartId: string) => {
      const product = cart.items().find((item) => item.apiDetails?.cartId === cartId)?.product;
      return product && { imageKey: product.imageKey, imagePath: product.imagePath, imageUrl: product.imageUrl };
    };

    it("shows the product's primary image on a variant without its own and on a products/<id>/images PRODUCT_IMAGE", () => {
      cart.mergeFetchedItems([
        apiRow('80', {}, { productImagePath: NESTED, variant: { id: '5', name: 'Wi-Fi 6 Router White' } }),
        apiRow('81', {}, { productImagePath: NESTED }),
        apiRow('82', { imageUrl: WHITE_URL }, { productImagePath: NESTED, variant: { id: '6' } }),
        apiRow('83', { imageKey: 'variants/blue.png' }, { variant: { id: '7' } }),
      ]);
      // Until the lookup answers: the empty image box, never the stored path.
      expect(imageOf('80')).toEqual({ imageKey: undefined, imagePath: undefined, imageUrl: FALLBACK });

      // One lookup for the product all rows share.
      answerWithImages();
      expect(imageOf('80')).toEqual({ imageKey: undefined, imagePath: undefined, imageUrl: MAIN_URL });
      expect(imageOf('81')).toEqual({ imageKey: undefined, imagePath: undefined, imageUrl: MAIN_URL });
      // A row with its own image (the variant's, or the one it was added with) keeps it.
      expect(imageOf('82')?.imageUrl).toBe(WHITE_URL);
      expect(imageOf('83')?.imageKey).toBe('variants/blue.png');

      // Kept for the next cart read (after a change, or back on the Cart screen): shown at once, not asked again.
      cart.mergeFetchedItems([apiRow('80', {}, { productImagePath: NESTED, variant: { id: '5' } })]);
      http.expectNone((request) => request.params.has('PRODUCT_ID'));
      expect(imageOf('80')?.imageUrl).toBe(MAIN_URL);
    });

    it('uses the listing image for a row without PRODUCT_IMAGE, and keeps the empty box when there is none', () => {
      cart.mergeFetchedItems([
        apiRow('80', {}, { variant: { id: '5' } }),
        apiRow('90', { id: '5' }, { variant: { id: '9' } }),
        apiRow('91', { id: '6' }, { productImagePath: 'products/6/images/x.png' }),
      ]);
      answerWithImages();
      // Product 5 has no image at all; product 6's lookup failed (asked again on the next cart load).
      answerStatus(5);
      http.expectOne('/api/products/get?PRODUCT_ID=6').flush('Server error', { status: 500, statusText: 'Server Error' });

      expect(imageOf('80')?.imageUrl).toBe(OTHER_URL);
      expect(imageOf('90')).toEqual({ imageKey: undefined, imagePath: undefined, imageUrl: FALLBACK });
      expect(imageOf('91')).toEqual({ imageKey: undefined, imagePath: undefined, imageUrl: FALLBACK });
    });
  });

  it('updates and removes an API cart row by CART_ID when product IDs are shared', () => {
    const product = productById(catalog, '4');
    cart.mergeFetchedItems([
      {
        product,
        quantity: 2,
        apiDetails: {
          cartId: '70',
          sellerId: 12,
          customerId: 3,
          originalQuantity: 2,
          unitPrice: product.price,
          cartDiscount: 0,
          productDiscount: 0,
          tax: 0,
          totalAmount: product.price * 2,
          saveForLater: false,
        },
      },
      {
        product: { ...product, variantDetails: 'Blue' },
        quantity: 1,
        apiDetails: {
          cartId: '71',
          sellerId: 12,
          customerId: 3,
          originalQuantity: 1,
          unitPrice: product.price,
          cartDiscount: 0,
          productDiscount: 0,
          tax: 0,
          totalAmount: product.price,
          saveForLater: false,
        },
      },
    ]);
    // One status lookup for the product both rows share.
    answerStatus(4);

    cart.setQuantity(product.id, 3, '71');
    expect(cart.items().map((item) => item.quantity)).toEqual([2, 3]);

    cart.remove(product.id, '70');
    expect(cart.items().map((item) => item.apiDetails?.cartId)).toEqual(['71']);
  });

  // CHANGED (new): a guest adds to the cart without signing in.
  describe('a guest\'s rows', () => {
    /** A guest's row of product `productId`, variant `variantId` and size `sizeId`: ₹500 each, 4 in stock. */
    function guestRow(productId: string, variantId: number, sizeId: number | null, quantity = 1): CartItem {
      return {
        product: { ...productById(catalog, productId), price: 500, stockLeft: 4 },
        quantity,
        guest: {
          variantId, sellerId: 44, sizeId, unitPrice: 500,
          variant: { id: String(variantId), name: 'Black', ...(sizeId !== null ? { size: 'M', sizeId } : {}) },
          addedAt: 1,
        },
      };
    }

    it('keeps one row per product, variant and size, adding to its quantity up to what can be ordered', () => {
      expect(cart.addGuestItem(guestRow('5', 6, 2))).toBe(true);
      expect(cart.addGuestItem(guestRow('5', 6, 3))).toBe(true);
      expect(cart.addGuestItem(guestRow('5', 6, 2, 2))).toBe(true);
      // 3 + 2 is more than the 4 in stock; an out-of-stock product is never added.
      expect(cart.addGuestItem(guestRow('5', 6, 2, 2))).toBe(false);
      const outOfStock = guestRow('4', 15, null);
      expect(cart.addGuestItem({ ...outOfStock, product: { ...outOfStock.product, inStock: false } })).toBe(false);

      expect(cart.guestItems().map((row) => [row.guest?.sizeId, row.quantity])).toEqual([[2, 3], [3, 1]]);
      expect(cart.count()).toBe(4);
      expect(cart.subtotal()).toBe(2000);
      // Saved under their own key, never the customer's cart key.
      expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.guestCart) ?? '[]')).toHaveLength(2);
      expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.cart) ?? '[]')).toEqual([]);
    });

    it('changes and removes only the row of that variant and size', () => {
      cart.addGuestItem(guestRow('5', 6, 2));
      cart.addGuestItem(guestRow('5', 6, 3));

      cart.setItemQuantity(cart.guestItems()[1]!, 4);
      cart.setItemQuantity(cart.guestItems()[1]!, 5); // more than the stock: unchanged
      expect(cart.guestItems().map((row) => row.quantity)).toEqual([1, 4]);

      cart.removeItem(cart.guestItems()[0]!);
      expect(cart.guestItems().map((row) => row.guest?.sizeId)).toEqual([3]);
      cart.removeItem(cart.guestItems()[0]!);
      expect(cart.items()).toEqual([]);
      expect(localStorage.getItem(STORAGE_KEYS.guestCart)).toBeNull();
    });

    it('restores them at once after a reload (before any catalog load), skipping invalid entries', () => {
      cart.addGuestItem(guestRow('5', 6, 2, 2));
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEYS.guestCart) ?? '[]') as unknown[];
      localStorage.setItem(
        STORAGE_KEYS.guestCart,
        JSON.stringify([...stored, { product: { id: '4', name: 'x', price: 1 }, quantity: 1, guest: { variantId: 0 } }, 'junk']),
      );

      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [provideHttpClient(), provideHttpClientTesting(), { provide: API_BASE_URL, useValue: '/api' }],
      });
      const restored = TestBed.inject(CartService);
      const controller = TestBed.inject(HttpTestingController);

      expect(restored.guestItems()).toHaveLength(1);
      expect(restored.items()[0]).toMatchObject({
        product: { id: '5', price: 500 },
        quantity: 2,
        guest: { variantId: 6, sellerId: 44, sizeId: 2, unitPrice: 500, variant: { size: 'M', sizeId: 2 } },
      });
      expect(restored.badgeCount()).toBe(2);

      // The catalog load keeps them as they were added (the variant's price, not the product's).
      TestBed.inject(ProductCatalogService).load();
      controller.expectOne((request) => request.url.endsWith('/products/get')).flush(PRODUCTS_RESPONSE);
      expect(restored.items().map((row) => [row.product.id, row.product.price, row.quantity])).toEqual([['5', 500, 2]]);
      controller.verify();
    });

    // CHANGED (new): the main product (no variant), of a product without a seller.
    it('keeps a main product row (no variant or seller) apart from its variant\'s row, also after a reload', () => {
      const variantRow = guestRow('5', 6, 2);
      const mainRow: CartItem = { ...variantRow, guest: { ...variantRow.guest!, variantId: null, sellerId: null, variant: { size: 'M', sizeId: 2 } } };
      cart.addGuestItem(mainRow);
      cart.addGuestItem(variantRow);
      cart.addGuestItem(mainRow);
      expect(cart.guestItems().map((row) => [row.guest?.variantId, row.quantity])).toEqual([[null, 2], [6, 1]]);

      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [provideHttpClient(), provideHttpClientTesting(), { provide: API_BASE_URL, useValue: '/api' }],
      });
      const restored = TestBed.inject(CartService);
      expect(restored.guestItems().map((row) => [row.guest?.variantId, row.guest?.sellerId, row.quantity])).toEqual([
        [null, null, 2],
        [6, 44, 1],
      ]);
    });

    it('keeps them next to a customer\'s rows from shopping_cart/get, even for the same product', () => {
      cart.addGuestItem(guestRow('4', 15, null));
      const product = productById(catalog, '4');
      cart.mergeFetchedItems([{
        product,
        quantity: 1,
        apiDetails: {
          cartId: '70', sellerId: 12, customerId: 3, originalQuantity: 1, unitPrice: product.price,
          cartDiscount: 0, productDiscount: 0, tax: 0, totalAmount: product.price, saveForLater: false,
        },
      }]);
      answerStatus(4);

      expect(cart.items().map((row) => row.apiDetails?.cartId ?? 'guest')).toEqual(['70', 'guest']);
      expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.guestCart) ?? '[]')).toHaveLength(1);
    });
  });

  // CHANGED (new): signing out keeps the customer's cart on this device; signing in gives it back to that account only.
  describe('sign-out and sign-in', () => {
    const SESSION_KEYS = [STORAGE_KEYS.user, STORAGE_KEYS.accessToken, STORAGE_KEYS.cartImages];
    afterEach(() => SESSION_KEYS.forEach((key) => localStorage.removeItem(key)));

    // CHANGED: answers the cart read sign-in starts (empty unless `cartRows` are given); see startSession.
    function signIn(customerId: number, userId = 3, cartRows: Record<string, unknown>[] = []): void {
      startSession(customerId, userId);
      cartRead(customerId).flush({ status: true, data: cartRows });
    }

    /** Signs in without answering the shopping_cart/get it starts (CHANGED (new)). */
    function startSession(customerId: number, userId = 3, userType = 'CUSTOMER'): void {
      const claims = btoa(JSON.stringify({ USER_ID: userId, CUSTOMER_ID: customerId })).replace(/=/g, '');
      TestBed.inject(AuthService).setSession(
        { id: String(userId), email: '', firstName: 'asha', lastName: '', userType },
        `header.${claims}.signature`,
      );
      TestBed.tick();
    }

    /** The one shopping_cart/get sent for `customerId` (CHANGED (new)). */
    function cartRead(customerId: number) {
      return http.expectOne(
        (request) => request.url.endsWith('/shopping_cart/get') && request.params.get('CUSTOMER_ID') === String(customerId),
      );
    }

    /** A shopping_cart/get row of `customerId` (CHANGED (new)). */
    function apiCartRow(cartId: number, productId: number, quantity: number, customerId = 4): Record<string, unknown> {
      return {
        CART_ID: cartId, PRODUCT_ID: productId, SELLER_ID: 44, SKU: `CRT${cartId}`, CART_QUANTITY: quantity,
        UNIT_PRICE: '899.00', CART_DISCOUNT: '0.00', TAX: '0.00', TOTAL_AMOUNT: String(899 * quantity), CUSTOMER_ID: customerId,
        SAVE_FOR_LATER: 0, PRODUCT_NAME: `Product ${productId}`, PRODUCT_CODE_SKU: `SKU${productId}`,
        PRODUCT_IMAGE: `products/${productId}.png`, MRP: '999.00', PRODUCT_DISCOUNT: '0.00', PRODUCT_STOCK_QUANTITY: 20,
        MAXIMUM_ORDER_QUANTITY: 10,
      };
    }

    function signOut(): void {
      TestBed.inject(AuthService).clearSession();
      TestBed.tick();
    }

    /**
     * Customer 4's shopping_cart/get row `cartId`: product `productId` (its own image `imageKey`), variant `variantId`
     * (null: the main product) in size `sizeId`, `quantity` × `unitPrice`, seller 44 (none for the main product).
     */
    function customerRow(
      cartId: string, productId: string, variantId: number | null, sizeId: number | null, quantity: number, unitPrice: number,
      saveForLater = false,
    ): CartItem {
      return {
        product: { ...productById(catalog, productId), price: unitPrice, originalPrice: 999, imageKey: `products/${productId}.png`, stockLeft: 6 },
        quantity,
        apiDetails: {
          cartId, customerId: 4, originalQuantity: quantity, unitPrice, cartDiscount: 0, productDiscount: 0, tax: 0,
          totalAmount: unitPrice * quantity, saveForLater,
          ...(variantId !== null ? { sellerId: 44 } : {}),
          ...(variantId !== null
            ? { variant: { id: String(variantId), name: 'Blue', ...(sizeId !== null ? { size: 'M', sizeId } : {}) } }
            : {}),
        },
      };
    }

    /** Loads customer 4's cart (rows 70 and 71, and 72 saved for later) as a page would. */
    function loadCustomerCart(): void {
      cart.mergeFetchedItems([
        customerRow('70', '5', 32, 2, 2, 899),
        customerRow('71', '3', null, null, 1, 75000),
        customerRow('72', '4', 15, null, 1, 749, true),
      ]);
      answerStatus(5);
      answerStatus(3);
    }

    const guestView = (rows: readonly CartItem[]) => rows.map((row) => ({
      product: row.product.id, variantId: row.guest?.variantId, sellerId: row.guest?.sellerId, sizeId: row.guest?.sizeId,
      quantity: row.quantity, unitPrice: row.guest?.unitPrice, price: row.product.price, image: row.product.imageKey,
      from: row.guest?.fromCustomerId,
    }));
    const KEPT = [
      { product: '5', variantId: 32, sellerId: 44, sizeId: 2, quantity: 2, unitPrice: 899, price: 899, image: 'products/5.png', from: 4 },
      { product: '3', variantId: null, sellerId: null, sizeId: null, quantity: 1, unitPrice: 75000, price: 75000, image: 'products/3.png', from: 4 },
    ];

    /** A new page load (the services are created again from what is saved on this device). */
    function reload(): CartService {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [provideHttpClient(), provideHttpClientTesting(), { provide: API_BASE_URL, useValue: '/api' }],
      });
      const restored = TestBed.inject(CartService);
      http = TestBed.inject(HttpTestingController);
      TestBed.tick();
      return restored;
    }

    it('keeps the customer\'s rows as guest rows at logout, with their variant, size, image, quantity and price, after a reload too', () => {
      signIn(4);
      loadCustomerCart();
      expect(cart.savedItems()).toHaveLength(1);

      signOut();

      expect(guestView(cart.items())).toEqual(KEPT);
      expect(cart.items().every((row) => row.apiDetails === undefined)).toBe(true);
      expect(cart.items()[0]?.guest?.variant).toMatchObject({ id: '32', name: 'Blue', size: 'M', sizeId: 2 });
      expect(cart.count()).toBe(3);
      expect(cart.subtotal()).toBe(2 * 899 + 75000);
      // Saved for later is the account's.
      expect(cart.savedItems()).toEqual([]);
      expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.cart) ?? 'null')).toEqual([]);

      const restored = reload();
      expect(guestView(restored.items())).toEqual(KEPT);
      expect(restored.badgeCount()).toBe(3);
    });

    it('keeps the rows saved on this device when no page read the cart after a reload', () => {
      signIn(4);
      loadCustomerCart();
      const local = { product: { id: '6' }, quantity: 1 };
      localStorage.setItem(STORAGE_KEYS.cart, JSON.stringify([...JSON.parse(localStorage.getItem(STORAGE_KEYS.cart) ?? '[]'), local]));

      // Signed in after a reload (Home page: the catalog is not loaded), then logout before the cart read answers.
      // CHANGED: the reload reads the cart (for the header badge); logout drops that read.
      const restored = reload();
      TestBed.inject(AuthService).clearSession();
      TestBed.tick();
      expect(cartRead(4).cancelled).toBe(true);

      expect(guestView(restored.items())).toEqual(KEPT);
      expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.cart) ?? 'null')).toEqual([local]);
      // The catalog load restores the device's own row once; the customer's rows are not added again.
      TestBed.inject(ProductCatalogService).load();
      http.expectOne((request) => request.url.endsWith('/products/get')).flush(PRODUCTS_RESPONSE);
      expect(restored.items().map((row) => [row.product.id, row.guest ? 'guest' : 'local', row.quantity])).toEqual([
        ['5', 'guest', 2], ['3', 'guest', 1], ['6', 'local', 1],
      ]);
      expect(restored.count()).toBe(4);
    });

    it('lets the guest add, change and remove rows after logout, and keeps every change after a reload', () => {
      signIn(4);
      loadCustomerCart();
      signOut();

      const [kept5, kept3] = cart.items();
      cart.setItemQuantity(kept5!, 3);
      cart.removeItem(kept3!);
      cart.addGuestItem({
        product: { ...productById(catalog, '10'), price: 75000 }, quantity: 1,
        guest: { variantId: null, sellerId: 9, sizeId: null, unitPrice: 75000, addedAt: 1 },
      });

      const restored = reload();
      expect(restored.items().map((row) => [row.product.id, row.quantity, row.guest?.fromCustomerId])).toEqual([
        ['5', 3, 4], ['10', 1, undefined],
      ]);
    });

    it('shows a kept row once when the same customer signs in again and the cart is read', () => {
      signIn(4);
      loadCustomerCart();
      signOut();
      signIn(4);

      // Nothing is dropped at sign-in: the rows are this customer's.
      expect(cart.guestItems()).toHaveLength(2);
      // Row 70 is still in the cart; row 71 is not (it was removed elsewhere), so it waits to be moved back.
      cart.mergeFetchedItems([customerRow('70', '5', 32, 2, 2, 899)]);

      expect(cart.items().map((row) => row.apiDetails?.cartId ?? `kept ${row.product.id}`)).toEqual(['70', 'kept 3']);
      expect(cart.count()).toBe(3);
      expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.guestCart) ?? '[]')).toHaveLength(1);
    });

    it('never gives a customer\'s kept rows to another account, but keeps a guest\'s own rows', () => {
      signIn(4);
      loadCustomerCart();
      signOut();
      cart.addGuestItem({
        product: { ...productById(catalog, '10'), price: 75000 }, quantity: 1,
        guest: { variantId: null, sellerId: 9, sizeId: null, unitPrice: 75000, addedAt: 1 },
      });

      signIn(7, 8);

      expect(cart.items().map((row) => [row.product.id, row.guest?.fromCustomerId])).toEqual([['10', undefined]]);
      expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.guestCart) ?? '[]')).toHaveLength(1);
    });

    it('shows an empty cart for another customer when their API cart is empty', () => {
      signIn(4);
      loadCustomerCart();

      signIn(7, 8);

      expect(cart.items()).toEqual([]);
      cart.mergeFetchedItems([], 7);
      expect(cart.items()).toEqual([]);
      expect(cart.count()).toBe(0);
      expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.cart) ?? '[]')).toEqual([]);
    });

    it('ignores a delayed cart response for a customer who is no longer signed in', () => {
      signIn(4);
      const oldCustomerRow = customerRow('70', '5', 32, 2, 1, 899);

      signIn(7, 8);
      cart.mergeFetchedItems([oldCustomerRow], 4);

      expect(cart.items()).toEqual([]);
      expect(cart.savedItems()).toEqual([]);
      expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.cart) ?? '[]')).toEqual([]);
    });

    it('keeps locally added signed-in rows with their customer and drops them on account switch', () => {
      signIn(4);
      cart.add(productById(catalog, '4'));
      expect(cart.items()[0]?.localCustomerId).toBe(4);

      signIn(7, 8);

      expect(cart.items()).toEqual([]);
      expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.cart) ?? '[]')).toEqual([]);
    });

    // CHANGED (new): the header badge after a browser reload, on every page (it used to wait for the Cart page).
    describe('the customer\'s cart for the header badge', () => {
      it('reads the cart after a reload, so the badge counts it before any page reads the cart', () => {
        signIn(4, 3, [apiCartRow(70, 5, 2), apiCartRow(71, 6, 1)]);
        answerStatus(5);
        answerStatus(6);
        expect(cart.badgeCount()).toBe(3);

        // A reload on the Product View: no page has read the cart or loaded the catalog yet.
        const restored = reload();
        cartRead(4).flush({ status: true, data: [apiCartRow(70, 5, 2), apiCartRow(71, 6, 1)] });
        answerStatus(5);
        answerStatus(6);
        expect(restored.badgeCount()).toBe(3);

        // The page loads the catalog: the same count.
        TestBed.inject(ProductCatalogService).load();
        http.expectOne((request) => request.url.endsWith('/products/get')).flush(PRODUCTS_RESPONSE);
        expect(restored.badgeCount()).toBe(3);
        expect(restored.count()).toBe(3);
      });

      it('sends one shopping_cart/get while a read is running, and a new one after it answered', () => {
        startSession(4);
        const cartPage = vi.fn();
        const checkout = vi.fn();
        cart.loadCustomerCart().subscribe(cartPage);
        cart.loadCustomerCart().subscribe(checkout);
        cartRead(4).flush({ status: true, data: [apiCartRow(70, 5, 2)] });
        answerStatus(5);

        expect(cartPage).toHaveBeenCalledOnce();
        expect(checkout).toHaveBeenCalledOnce();
        expect(cart.badgeCount()).toBe(2);

        // Read again (after a change elsewhere): an empty cart shows no count.
        cart.loadCustomerCart().subscribe();
        cartRead(4).flush({ status: true, data: [] });
        expect(cart.badgeCount()).toBe(0);
      });

      it('updates the badge at once when a row\'s quantity changes or it is removed', () => {
        signIn(4, 3, [apiCartRow(70, 5, 2), apiCartRow(71, 6, 1)]);
        answerStatus(5);
        answerStatus(6);
        const [row70, row71] = cart.items();

        cart.setItemQuantity(row70!, 4);
        expect(cart.badgeCount()).toBe(5);
        cart.removeItem(row71!);
        expect(cart.badgeCount()).toBe(4);
      });

      it('shows only the new customer\'s count after logout and another customer\'s login', () => {
        signIn(4, 3, [apiCartRow(70, 5, 2)]);
        answerStatus(5);
        signOut();

        signIn(7, 8, [apiCartRow(90, 6, 1, 7)]);
        answerStatus(6);

        expect(cart.badgeCount()).toBe(1);
        expect(cart.items().map((row) => row.apiDetails?.customerId)).toEqual([7]);
      });

      it('drops a read still running at logout or when another customer signs in', () => {
        startSession(4);
        signOut();
        expect(cartRead(4).cancelled).toBe(true);

        startSession(4);
        startSession(7, 8);
        expect(cartRead(4).cancelled).toBe(true);
        cartRead(7).flush({ status: true, data: [apiCartRow(90, 6, 1, 7)] });
        answerStatus(6);

        expect(cart.badgeCount()).toBe(1);
      });

      it('keeps the badge as it is when the read fails, and reads again when a page asks', () => {
        cart.addGuestItem({
          product: { ...productById(catalog, '10'), price: 75000 }, quantity: 1,
          guest: { variantId: null, sellerId: 9, sizeId: null, unitPrice: 75000, addedAt: 1 },
        });
        startSession(4);
        cartRead(4).flush('Server error', { status: 500, statusText: 'Server Error' });
        expect(cart.badgeCount()).toBe(1);

        const failed = vi.fn();
        cart.loadCustomerCart().subscribe({ error: failed });
        cartRead(4).flush({ status: true, data: [apiCartRow(70, 5, 2)] });
        answerStatus(5);

        expect(failed).not.toHaveBeenCalled();
        expect(cart.badgeCount()).toBe(3);
      });

      it('reads no cart for a guest or a Seller', () => {
        TestBed.tick();
        http.expectNone((request) => request.url.endsWith('/shopping_cart/get'));

        startSession(9, 9, 'SELLER');
        http.expectNone((request) => request.url.endsWith('/shopping_cart/get'));
        expect(cart.badgeCount()).toBe(0);
      });
    });

    // CHANGED (new): the Cart page's quantity buttons change the customer's row through PUT quantity.
    describe('quantity changes (PUT quantity)', () => {
      const QUANTITY_URL = '/api/quantity';
      const answer = (cartId: number, productId: number, quantity: number, message = 'Quantity increased successfully') =>
        ({ success: true, message, data: { CART_ID: cartId, PRODUCT_ID: productId, QUANTITY: quantity } });
      const rows = (): [string | undefined, number][] => cart.items().map((row) => [row.apiDetails?.cartId, row.quantity]);

      it('gives only the row with that CART_ID the answered QUANTITY, with the badge and totals', () => {
        // Two rows of product 5: only the CART_ID tells them apart.
        signIn(4, 3, [apiCartRow(70, 5, 2), apiCartRow(71, 5, 1)]);
        answerStatus(5);
        const [row70] = cart.items();

        cart.changeQuantity(row70!, 'INCREASE').subscribe();
        expect(cart.quantityChanging(row70!)).toBe(true);
        // Unchanged until the backend answers.
        expect(rows()).toEqual([['70', 2], ['71', 1]]);
        const request = http.expectOne(QUANTITY_URL);
        expect(request.request.method).toBe('PUT');
        expect(request.request.body).toEqual({ CART_ID: 70, ACTION: 'INCREASE' });
        request.flush(answer(70, 5, 3));

        expect(rows()).toEqual([['70', 3], ['71', 1]]);
        expect(cart.quantityChanging(row70!)).toBe(false);
        expect(cart.badgeCount()).toBe(4);
        expect(cart.subtotal()).toBe(899 * 4);
      });

      it('recalculates shipping after a DECREASE, and never goes below 1', () => {
        signIn(4, 3, [apiCartRow(70, 5, 2)]);
        answerStatus(5);
        const [row] = cart.items();
        expect(cart.shippingCost()).toBe(0);

        cart.changeQuantity(row!, 'DECREASE').subscribe();
        const request = http.expectOne(QUANTITY_URL);
        expect(request.request.body).toEqual({ CART_ID: 70, ACTION: 'DECREASE' });
        request.flush(answer(70, 5, 1, 'Quantity decreased successfully'));
        expect(rows()).toEqual([['70', 1]]);
        expect(cart.subtotal()).toBe(899);
        expect(cart.shippingCost()).toBe(50);
        expect(cart.total()).toBe(949);

        // The page's older copy of the row (quantity 2): the cart's own row (quantity 1) decides.
        const refused = vi.fn();
        cart.changeQuantity(row!, 'DECREASE').subscribe({ error: refused });
        expect(refused).toHaveBeenCalledWith(new RangeError('The quantity cannot be less than 1.'));
        // A row without a CART_ID changes on this device only (setItemQuantity).
        cart.changeQuantity({ product: row!.product, quantity: 2 }, 'DECREASE').subscribe({ error: refused });
        expect(refused).toHaveBeenLastCalledWith(
          new Error('This item is not in the saved shopping cart, so its quantity cannot be changed through the API.'),
        );
        http.expectNone(QUANTITY_URL);
      });

      it('sends one change per row at a time, and keeps the quantity when the request fails', () => {
        signIn(4, 3, [apiCartRow(70, 5, 2), apiCartRow(71, 6, 1)]);
        answerStatus(5);
        answerStatus(6);
        const [row70, row71] = cart.items();
        const failed = vi.fn();

        cart.changeQuantity(row70!, 'INCREASE').subscribe({ error: failed });
        cart.changeQuantity(row70!, 'INCREASE').subscribe({ error: failed });
        cart.changeQuantity(row71!, 'INCREASE').subscribe({ error: failed });
        const requests = http.match(QUANTITY_URL);
        expect(requests.map((request) => request.request.body.CART_ID)).toEqual([70, 71]);

        requests[0]!.flush({ success: false, message: 'Only 2 left in stock' }, { status: 400, statusText: 'Bad Request' });
        expect(failed).toHaveBeenCalledOnce();
        expect(rows()).toEqual([['70', 2], ['71', 1]]);
        expect(cart.quantityChanging(row70!)).toBe(false);
        expect(cart.quantityChanging(row71!)).toBe(true);
        requests[1]!.flush(answer(71, 6, 2));
        expect(rows()).toEqual([['70', 2], ['71', 2]]);

        // Answered: the row can change again.
        cart.changeQuantity(row70!, 'INCREASE').subscribe({ error: failed });
        http.expectOne(QUANTITY_URL).flush(answer(70, 5, 3));
        expect(rows()).toEqual([['70', 3], ['71', 2]]);
        expect(failed).toHaveBeenCalledOnce();
      });

      it('changes nothing when the answer comes after the customer signed out', () => {
        signIn(4, 3, [apiCartRow(70, 5, 2)]);
        answerStatus(5);
        cart.changeQuantity(cart.items()[0]!, 'INCREASE').subscribe();
        const request = http.expectOne(QUANTITY_URL);

        signOut();
        request.flush(answer(70, 5, 3));

        // The row stays on this device as it was (a guest row), at its old quantity.
        expect(cart.items().map((row) => [row.guest?.fromCustomerId, row.quantity])).toEqual([[4, 2]]);
      });

      it('changes nothing in another customer\'s cart when the answer comes after their sign-in', () => {
        signIn(4, 3, [apiCartRow(70, 5, 2)]);
        answerStatus(5);
        cart.changeQuantity(cart.items()[0]!, 'INCREASE').subscribe();
        const request = http.expectOne(QUANTITY_URL);

        signIn(7, 8, [apiCartRow(70, 6, 1, 7)]);
        answerStatus(6);
        request.flush(answer(70, 5, 3));

        // Customer 7's row (even with the same CART_ID) keeps its own quantity.
        expect(cart.items().map((row) => [row.apiDetails?.customerId, row.quantity])).toEqual([[7, 1]]);
        expect(cart.badgeCount()).toBe(1);
      });
    });

    // CHANGED (new): the Product View's Go to Cart (hasLine, customerRowOf) and its wait for the session's cart read
    // (customerCartLoaded).
    describe('cart lines', () => {
      /** Product `productId`, variant `variantId` (null: the main product), size `sizeId` (2 is M, 3 is L). */
      const line = (productId: string, variantId: string | null, sizeId: number | null = null, sizeOfVariant = false): CartLine => ({
        productId, variantId, sizeId, sizeName: sizeId === 2 ? 'M' : sizeId === 3 ? 'L' : null, sizeOfVariant,
      });

      it('tells the customer\'s lines apart by product, variant and size, never a row saved for later', () => {
        signIn(4);
        loadCustomerCart();

        expect(cart.hasLine(line('5', '32', 2))).toBe(true);
        expect(cart.hasLine(line('5', '32', 3))).toBe(false);
        expect(cart.hasLine(line('5', '33', 2))).toBe(false);
        expect(cart.hasLine(line('5', null, 2))).toBe(false);
        expect(cart.hasLine(line('3', null))).toBe(true);
        expect(cart.hasLine(line('3', '14'))).toBe(false);
        // Row 72 (product 4, variant 15) is saved for later only.
        expect(cart.hasLine(line('4', '15'))).toBe(false);
        expect(cart.customerRowOf(line('3', null))?.apiDetails?.cartId).toBe('71');
        expect(cart.customerRowOf(line('5', '32', 2))?.apiDetails?.cartId).toBe('70');
      });

      it('matches a row that names no size only to a line without one, or to a variant that has its own size', () => {
        const unsized = customerRow('80', '5', 32, null, 1, 899);
        expect(cartRowIsLine(unsized, line('5', '32'))).toBe(true);
        // A size chosen from the size list is not known from such a row.
        expect(cartRowIsLine(unsized, line('5', '32', 2))).toBe(false);
        // The variant's own size: the variant alone tells it.
        expect(cartRowIsLine(unsized, line('5', '32', 2, true))).toBe(true);

        // SIZE_NAME without SIZE_ID.
        const named: CartItem = { ...unsized, apiDetails: { ...unsized.apiDetails!, variant: { id: '32', size: 'M' } } };
        expect(cartRowIsLine(named, line('5', '32', 2))).toBe(true);
        expect(cartRowIsLine(named, line('5', '32', 3))).toBe(false);

        // A row added by product only (no variant or size details) is never a line.
        expect(cartRowIsLine({ product: unsized.product, quantity: 1 }, line('5', null))).toBe(false);
      });

      it('knows a guest\'s lines by product, variant and size, also after a reload', () => {
        cart.addGuestItem({
          product: { ...productById(catalog, '5'), price: 899 }, quantity: 1,
          guest: { variantId: 32, sellerId: 44, sizeId: 2, unitPrice: 899, variant: { id: '32', size: 'M', sizeId: 2 }, addedAt: 1 },
        });
        expect(cart.hasLine(line('5', '32', 2))).toBe(true);
        expect(cart.hasLine(line('5', '32', 3))).toBe(false);
        expect(cart.hasLine(line('5', null, 2))).toBe(false);
        // Not a customer's row: Buy Now has no CART_ID for it.
        expect(cart.customerRowOf(line('5', '32', 2))).toBeUndefined();

        const restored = reload();
        expect(restored.hasLine(line('5', '32', 2))).toBe(true);
        expect(restored.customerCartLoaded()).toBe(false);
      });

      it('knows only the signed-in customer\'s lines, once their own cart read is in', () => {
        expect(cart.customerCartLoaded()).toBe(false);
        startSession(4);
        expect(cart.customerCartLoaded()).toBe(false);
        cartRead(4).flush({ status: true, data: [apiCartRow(70, 5, 2)] });
        answerStatus(5);
        expect(cart.customerCartLoaded()).toBe(true);
        expect(cart.hasLine(line('5', null))).toBe(true);

        // Another customer: none of customer 4's lines, before or after their own (empty) cart is read.
        startSession(7, 8);
        expect(cart.customerCartLoaded()).toBe(false);
        expect(cart.hasLine(line('5', null))).toBe(false);
        cartRead(7).flush({ status: true, data: [] });
        expect(cart.customerCartLoaded()).toBe(true);
        expect(cart.hasLine(line('5', null))).toBe(false);

        signOut();
        expect(cart.customerCartLoaded()).toBe(false);
      });
    });
  });
});
