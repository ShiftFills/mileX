// CHANGED: category lookups now expect '/all_category/get' (was '/category_management/get') and no longer check CATEGORY_ID=-1.
import { HttpErrorResponse, provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { PaginatedResponse, Product } from '@shared/models';
import { AuthService } from './auth.service';
import { MASTER_DATA_CHANNEL, MasterDataKind, MasterDataSyncService } from './master-data-sync.service';
import { authInterceptor } from '../interceptors/auth.interceptor';
import {
  ProductCatalogService, ProductDetails, ProductFormFields, ProductInsertPayload, ProductInsertResult, ProductUpdatePayload,
  productDetailsImage,
} from './product-catalog.service';
import { API_BASE_URL } from '../config/api.config';
import { API_ENDPOINTS } from '../constants/api-endpoints';

describe('ProductCatalogService', () => {
  let catalog: ProductCatalogService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        { provide: AuthService, useValue: { token: () => 'demo-token', userId: () => 60 } },
        { provide: API_BASE_URL, useValue: '/api' },
        provideHttpClientTesting(),
      ],
    });
    catalog = TestBed.inject(ProductCatalogService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('loads category, active brand, and tax-rate dropdown options with master IDs', () => {
    let categories: unknown;
    let brands: unknown;
    let allBrands: unknown;
    let taxRates: unknown;
    catalog.loadCategories().subscribe((options) => (categories = options));
    catalog.loadBrands('1', '11').subscribe((options) => (brands = options));
    catalog.loadAllBrands().subscribe((options) => (allBrands = options));
    catalog.loadTaxRates().subscribe((options) => (taxRates = options));

    http.expectOne(
      (request) =>
        request.url.endsWith('/all_category/get') &&
        request.method === 'GET',
    ).flush({
      status: 'SUCCESS',
      data: [{ CATEGORY_ID: 1, CATEGORY_NAME: 'Electronics' }],
    });
    http.expectOne(
      (request) =>
        request.url.endsWith('/brand_management/get') &&
        request.params.get('BRAND_ID') === '-1' &&
        request.params.get('CATEGORY_ID') === '1' &&
        request.params.get('SUB_CATEGORY_ID') === '11' &&
        request.method === 'GET',
    ).flush({
      status: 'SUCCESS',
      data: [
        { BRAND_ID: 1, BRAND_NAME: 'Samsung', STATUS: 'Active' },
        { BRAND_ID: 2, BRAND_NAME: 'Other Brand', STATUS: 'Inactive' },
      ],
    });
    http.expectOne(
      (request) =>
        request.url.endsWith('/brand_management/get') &&
        request.params.get('BRAND_ID') === '-1' &&
        request.params.get('CATEGORY_ID') === null &&
        request.params.get('SUB_CATEGORY_ID') === null &&
        request.method === 'GET',
    ).flush({
      status: 'SUCCESS',
      data: [
        { BRAND_ID: 1, BRAND_NAME: 'Samsung' },
        { BRAND_ID: 2, BRAND_NAME: 'Other Brand' },
      ],
    });
    http.expectOne(
      (request) =>
        request.url.endsWith('/tax_rate/get') &&
        request.params.get('TAX_RATE_ID') === '-1' &&
        request.method === 'GET',
    ).flush({
      status: 'SUCCESS',
      data: [
        { TAX_RATE_ID: 4, TAX_PERCENTAGE: 18.0 },
        { TAX_RATE_ID: 5, TAX_PERCENTAGE: '28.00' },
      ],
    });

    expect(categories).toEqual([{ id: '1', label: 'Electronics' }]);
    expect(brands).toEqual([
      { id: '1', label: 'Samsung' },
      { id: '2', label: 'Other Brand' },
    ]);
    expect(allBrands).toEqual([
      { id: '1', label: 'Samsung' },
      { id: '2', label: 'Other Brand' },
    ]);
    expect(taxRates).toEqual([
      { id: '4', label: '18%' },
      { id: '5', label: '28%' },
    ]);
  });

  it('shares each in-flight and successful master lookup request', () => {
    catalog.loadCategories().subscribe();
    catalog.loadCategories().subscribe();

    http
      .expectOne((request) => request.url.endsWith('/all_category/get'))
      .flush({ status: 'SUCCESS', data: [] });

    catalog.loadCategories().subscribe((options) => expect(options).toEqual([]));
    http.expectNone((request) => request.url.endsWith('/all_category/get'));
  });

  it('loads subcategories using both the wildcard subcategory ID and selected category ID', () => {
    let subcategories: unknown;
    catalog.loadSubCategories('7').subscribe((options) => (subcategories = options));

    http.expectOne((request) =>
      request.url.endsWith('/sub_category/get') &&
      request.params.get('SUB_CATEGORY_ID') === '-1' &&
      request.params.get('CATEGORY_ID') === '7' &&
      request.method === 'GET',
    ).flush({
      status: 'SUCCESS',
      data: [{ SUB_CATEGORY_ID: 71, SUB_CATEGORY_NAME: 'Phones' }],
    });

    expect(subcategories).toEqual([{ id: '71', label: 'Phones' }]);
  });

  // CHANGED (new): Category Management drops the cached category lists after a change.
  it('reads categories and subcategories again after invalidateCategoryLookups, keeping the other lookups cached', () => {
    const subscribeAll = (): void => {
      catalog.loadCategories().subscribe();
      catalog.loadSubCategories('7').subscribe();
      catalog.loadTaxRates().subscribe();
    };
    const flushAll = (urls: string[]): number =>
      http.match((request) => urls.some((url) => request.url.endsWith(url)))
        .map((request) => request.flush({ status: 'SUCCESS', data: [] })).length;

    subscribeAll();
    expect(flushAll(['/all_category/get', '/sub_category/get', '/tax_rate/get'])).toBe(3);
    subscribeAll();
    expect(flushAll(['/all_category/get', '/sub_category/get', '/tax_rate/get'])).toBe(0);

    catalog.invalidateCategoryLookups();
    subscribeAll();
    expect(flushAll(['/all_category/get', '/sub_category/get'])).toBe(2);
    http.expectNone((request) => request.url.endsWith('/tax_rate/get'));
  });

  // CHANGED (new): Brand Management drops the cached brand lists after a change.
  it('reads every brand list again after invalidateBrandLookups, keeping the other lookups cached', () => {
    const subscribeAll = (): void => {
      catalog.loadAllBrands().subscribe();
      catalog.loadBrands('3', '2').subscribe();
      catalog.loadCategories().subscribe();
    };
    const flushAll = (urls: string[]): number =>
      http.match((request) => urls.some((url) => request.url.endsWith(url)))
        .map((request) => request.flush({ status: 'SUCCESS', data: [] })).length;

    subscribeAll();
    expect(flushAll(['/brand_management/get', '/all_category/get'])).toBe(3);
    subscribeAll();
    expect(flushAll(['/brand_management/get', '/all_category/get'])).toBe(0);

    catalog.invalidateBrandLookups();
    subscribeAll();
    expect(flushAll(['/brand_management/get'])).toBe(2);
    http.expectNone((request) => request.url.endsWith('/all_category/get'));
  });

  // CHANGED (new): cross-tab master data synchronization.
  describe('master data changed in another tab', () => {
    const LOOKUP_URLS = ['/all_category/get', '/sub_category/get', '/brand_management/get', '/tax_rate/get'];
    let otherTab: BroadcastChannel;
    let fromThisTab: unknown[];

    beforeEach(() => {
      fromThisTab = [];
      otherTab = new BroadcastChannel(MASTER_DATA_CHANNEL);
      otherTab.addEventListener('message', (event) => fromThisTab.push((event as MessageEvent).data));
    });

    afterEach(() => otherTab.close());

    const subscribeAll = (): void => {
      catalog.loadCategories().subscribe();
      catalog.loadSubCategories('7').subscribe();
      catalog.loadBrands('3', '2').subscribe();
      catalog.loadTaxRates().subscribe();
    };
    const flushed = (): string[] =>
      http
        .match((request) => LOOKUP_URLS.some((url) => request.url.endsWith(url)))
        .map((request) => {
          request.flush({ status: 'SUCCESS', data: [] });
          return LOOKUP_URLS.find((url) => request.request.url.endsWith(url)) ?? '';
        })
        .sort();

    /** Posts another tab's change and waits until this tab has heard of it (the catalog hears first). */
    async function changedInAnotherTab(...kinds: MasterDataKind[]): Promise<void> {
      const heard = firstValueFrom(TestBed.inject(MasterDataSyncService).stale$);
      otherTab.postMessage({ type: 'master-data-changed', source: 'another-tab', kinds });
      await heard;
    }

    it('drops the lists of the changed kind only, so the next read asks the API again', async () => {
      subscribeAll();
      expect(flushed()).toHaveLength(4);

      await changedInAnotherTab('subcategories');
      subscribeAll();
      expect(flushed()).toEqual(['/all_category/get', '/sub_category/get']);

      await changedInAnotherTab('brands');
      subscribeAll();
      expect(flushed()).toEqual(['/brand_management/get']);

      await changedInAnotherTab('taxRates');
      subscribeAll();
      expect(flushed()).toEqual(['/tax_rate/get']);

      await changedInAnotherTab('colours');
      subscribeAll();
      expect(flushed()).toEqual([]);
    });

    it('never tells the other tabs again (no echo between tabs)', async () => {
      await changedInAnotherTab('categories');
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(fromThisTab).toEqual([]);
    });
  });

  // CHANGED (new): the category lists are top-level categories; a row with a PARENT_CATEGORY_ID is a subcategory.
  it('leaves rows with a PARENT_CATEGORY_ID out of the category list', () => {
    let categories: unknown;
    catalog.loadCategories().subscribe((options) => (categories = options));
    http.expectOne((request) => request.url.endsWith('/all_category/get')).flush({
      status: 'SUCCESS',
      data: [
        { CATEGORY_ID: 7, CATEGORY_NAME: 'Fashion' },
        { CATEGORY_ID: 8, CATEGORY_NAME: 'Furniture', PARENT_CATEGORY_ID: null },
        { CATEGORY_ID: 12, CATEGORY_NAME: 'Bags', PARENT_CATEGORY_ID: 7 },
      ],
    });
    expect(categories).toEqual([{ id: '7', label: 'Fashion' }, { id: '8', label: 'Furniture' }]);
  });

  // CHANGED (new): the Home category section shows each category's own CATEGORY_IMAGE (only the key is stored).
  it('carries CATEGORY_IMAGE as an S3 image key, as a path when it is not one, and nothing when it is empty', () => {
    let categories: unknown;
    catalog.loadCategories().subscribe((options) => (categories = options));
    http.expectOne((request) => request.url.endsWith('/all_category/get')).flush({
      status: 'SUCCESS',
      data: [
        { CATEGORY_ID: 7, CATEGORY_NAME: 'Fashion', CATEGORY_IMAGE: ' categories/3f9c1e.png ' },
        { CATEGORY_ID: 8, CATEGORY_NAME: 'Furniture', CATEGORY_IMAGE: 'uploads/categories/sofa.png' },
        { CATEGORY_ID: 9, CATEGORY_NAME: 'Toys', CATEGORY_IMAGE: null },
        { CATEGORY_ID: 10, CATEGORY_NAME: 'Books', CATEGORY_IMAGE: '  ' },
        { CATEGORY_ID: 11, CATEGORY_NAME: 'Garden' },
      ],
    });
    expect(categories).toEqual([
      { id: '7', label: 'Fashion', imageKey: 'categories/3f9c1e.png' },
      { id: '8', label: 'Furniture', imagePath: 'uploads/categories/sofa.png' },
      { id: '9', label: 'Toys' },
      { id: '10', label: 'Books' },
      { id: '11', label: 'Garden' },
    ]);
    expect(Object.keys((categories as object[])[2])).toEqual(['id', 'label']);
  });

  // CHANGED (new): only the category list reads an image; the other lookups keep { id, label }.
  it('reads no image for the other lookups', () => {
    let brands: unknown;
    catalog.loadAllBrands().subscribe((options) => (brands = options));
    http.expectOne((request) => request.url.endsWith('/brand_management/get')).flush({
      status: 'SUCCESS',
      data: [{ BRAND_ID: 4, BRAND_NAME: 'Samsung', BRAND_LOGO: 'brands/samsung.png', IMAGE: 'images/a1.png' }],
    });
    expect(brands).toEqual([{ id: '4', label: 'Samsung' }]);
    expect(Object.keys((brands as object[])[0])).toEqual(['id', 'label']);
  });

  it('loads the full product-code list and product-specific codes with their respective IDs', () => {
    let allProductCodes: unknown;
    let productCodes: unknown;
    catalog.loadProductCodes(-1).subscribe((options) => (allProductCodes = options));
    catalog.loadProductCodes(21).subscribe((options) => (productCodes = options));

    http.expectOne((request) =>
      request.url.endsWith('/product_code/get') &&
      request.params.get('PRODUCT_ID') === '-1' &&
      request.params.keys().length === 1 &&
      request.method === 'GET',
    ).flush({
      status: 'SUCCESS',
      success: true,
      message: 'Product codes fetched successfully',
      data: [
        { PRODUCT_ID: 3, PRODUCT_CODE_SKU: 'SKU0003' },
        { PRODUCT_ID: 4, PRODUCT_CODE_SKU: 'SKU0004' },
      ],
    });
    http.expectOne((request) =>
      request.url.endsWith('/product_code/get') &&
      request.params.get('PRODUCT_ID') === '21' &&
      request.params.keys().length === 1 &&
      request.method === 'GET',
    ).flush({
      status: 'SUCCESS',
      success: true,
      message: 'Product codes fetched successfully',
      data: [{ PRODUCT_ID: 14, PRODUCT_CODE_SKU: 'SKU0014' }],
    });

    expect(allProductCodes).toEqual([
      { id: '3', label: 'SKU0003' },
      { id: '4', label: 'SKU0004' },
    ]);
    expect(productCodes).toEqual([{ id: '14', label: 'SKU0014' }]);
  });

  it('loads the complete product details using only the selected Product ID', () => {
    let product: ProductDetails | null | undefined;
    catalog.loadProductById(21).subscribe((details) => (product = details));
    http.expectOne((request) =>
      request.url.endsWith('/products/get') &&
      request.method === 'GET' &&
      request.params.keys().length === 1 &&
      request.params.get('PRODUCT_ID') === '21',
    ).flush({
      status: true,
      message: 'Product details fetched successfully',
      data: [{
        PRODUCT_ID: 21,
        PRODUCT_NAME: 'Wireles',
        CATEGORY_ID: 3,
        SUB_CATEGORY_ID: 2,
        BRAND_ID: 4,
        PRODUCT_CODE_SKU: 'SKU0021',
        PRODUCT_IMAGE: 'uploads/products/Screenshot 2026-10-21 144743.png',
        PRODUCT_VIDEO: null,
        PRODUCT_DIMENSION: 0,
        PRODUCT_DESCRIPTION: 'xhhhhhhhhhhhhhhh',
        HSN_CODE: '76654435',
        TAX_RATE: '18.00',
        SELLING_PRICE: '200.00',
        PRICE: '300.00',
        DISCOUNT: '0.00',
        STOCK_QUANTITY: 34,
        MINIMUM_ORDER_QUANTITY: 1,
        MAXIMUM_ORDER_QUANTITY: 4,
        WEIGHT: null,
        LENGTH: null,
        WIDTH: null,
        HEIGHT: null,
        SELLER_ID: 2,
        IS_ACTIVE: 'ACTIVE',
        CREATED_BY: 2,
        UPDATED_BY: null,
        CREATED_AT: '2026-11-05T04:09:32.000Z',
        UPDATED_AT: '2026-11-05T06:00:57.000Z',
      }],
    });

    expect(product).toEqual({
      PRODUCT_ID: 21,
      PRODUCT_NAME: 'Wireles',
      CATEGORY_ID: '3',
      SUB_CATEGORY_ID: '2',
      BRAND_ID: '4',
      PRODUCT_CODE_SKU: 'SKU0021',
      PRODUCT_IMAGE: 'uploads/products/Screenshot 2026-10-21 144743.png',
      PRODUCT_VIDEO: null,
      PRODUCT_DESCRIPTION: 'xhhhhhhhhhhhhhhh',
      HSN_CODE: '76654435',
      TAX_RATE: '18.00',
      SELLING_PRICE: '200.00',
      PRICE: '300.00',
      DISCOUNT: '0.00',
      STOCK_QUANTITY: '34',
      MINIMUM_ORDER_QUANTITY: '1',
      MAXIMUM_ORDER_QUANTITY: '4',
      WEIGHT: '',
      LENGTH: '',
      WIDTH: '',
      HEIGHT: '',
      // CHANGED (new): Admin Edit Product's lists; a PRODUCT_IMAGE without an IMAGES record has no ID.
      IMAGE_RECORDS: [{
        id: null,
        path: 'uploads/products/Screenshot 2026-10-21 144743.png',
        imagePath: 'uploads/products/Screenshot 2026-10-21 144743.png',
      }],
      VIDEO_RECORDS: [],
    });
  });

  it('preserves null media and optional dimensions as empty edit values', () => {
    let product: ProductDetails | null | undefined;
    catalog.loadProductById(6).subscribe((details) => (product = details));
    http.expectOne((request) => request.params.get('PRODUCT_ID') === '6').flush({
      success: true,
      data: [{ PRODUCT_ID: 6, PRODUCT_NAME: 'Product', PRODUCT_IMAGE: null, PRODUCT_VIDEO: null, WEIGHT: null, LENGTH: '', WIDTH: null, HEIGHT: null }],
    });

    expect(product?.PRODUCT_IMAGE).toBeNull();
    expect(product?.PRODUCT_VIDEO).toBeNull();
    expect(product?.WEIGHT).toBe('');
    expect(product?.LENGTH).toBe('');
    expect(product?.WIDTH).toBe('');
    expect(product?.HEIGHT).toBe('');
  });

  it('posts product details and rejects API-level validation failures', () => {
    const payload: Omit<ProductInsertPayload, 'CREATED_BY'> = {
      PRODUCT_NAME: 'Wireless Earbuds', CATEGORY_ID: 3, SUB_CATEGORY_ID: 2, BRAND_ID: 4,
      PRODUCT_IMAGE: 'uploads/products/Screenshot 2026-10-21 153010.png', PRODUCT_VIDEO: null,
      PRODUCT_DESCRIPTION: 'dddd', HSN_CODE: '222223', TAX_RATE: 18,
      SELLING_PRICE: 2222, PRICE: 3333, DISCOUNT: 0,
      STOCK_QUANTITY: 33, MINIMUM_ORDER_QUANTITY: 1, MAXIMUM_ORDER_QUANTITY: 3,
      WEIGHT: null, LENGTH: null, WIDTH: null, HEIGHT: null, SELLER_ID: 2,
    };
    let result: string | undefined;
    catalog.insertProduct(payload).subscribe((message) => (result = message));

    const request = http.expectOne((req) => req.url.endsWith('/products/insert'));
    expect(request.request.method).toBe('POST');
    expect(request.request.url).toBe('/api/products/insert');
    expect(request.request.headers.get('Content-Type')).toBe('application/json');
    expect(request.request.headers.get('Authorization')).toBe('Bearer demo-token');
    expect(Object.keys(request.request.body as ProductInsertPayload)).toHaveLength(21);
    expect(request.request.body).toEqual({ ...payload, CREATED_BY: 60 });
    expect(request.request.responseType).toBe('text');
    request.flush('Product inserted successfully');
    expect(result).toBe('Product inserted successfully');

    let plainTextFailure: unknown;
    catalog.insertProduct(payload).subscribe({ error: (error) => (plainTextFailure = error) });
    http.expectOne((req) => req.url.endsWith('/products/insert')).flush('Product was not inserted: duplicate HSN code.');
    expect(catalog.getErrorMessage(plainTextFailure)).toBe('Product was not inserted: duplicate HSN code.');

    let failure: unknown;
    catalog.insertProduct(payload).subscribe({ error: (error) => (failure = error) });
    http.expectOne((req) => req.url.endsWith('/products/insert')).flush(
      '{"success":false,"message":"Brand is not valid for this category."}',
      { status: 400, statusText: 'Bad Request' },
    );
    expect(failure).toBeInstanceOf(HttpErrorResponse);
    expect(catalog.getErrorMessage(failure)).toBe('Brand is not valid for this category.');
  });

  // CHANGED (new): the Add Product success toast reads as a sentence, never a bare status.
  it('words the product added message for the user, and fails a 200 reply that reports a failure', () => {
    const payload = {
      PRODUCT_NAME: 'Wireless Earbuds', CATEGORY_ID: 3, SUB_CATEGORY_ID: 2, BRAND_ID: 4,
      PRODUCT_IMAGE: 'products/earbuds.png', PRODUCT_VIDEO: null, PRODUCT_DESCRIPTION: 'Audio', HSN_CODE: '851762',
      TAX_RATE: 18, SELLING_PRICE: 2222, PRICE: 3333, DISCOUNT: 0, STOCK_QUANTITY: 33,
      MINIMUM_ORDER_QUANTITY: 1, MAXIMUM_ORDER_QUANTITY: 3, WEIGHT: null, LENGTH: null, WIDTH: null, HEIGHT: null,
      SELLER_ID: 2,
    } satisfies Omit<ProductInsertPayload, 'CREATED_BY'>;
    const reply = (body: string): { message?: string; error?: unknown } => {
      const outcome: { message?: string; error?: unknown } = {};
      catalog.insertProduct(payload).subscribe({
        next: (message) => (outcome.message = message),
        error: (error: unknown) => (outcome.error = error),
      });
      http.expectOne((req) => req.url.endsWith('/products/insert')).flush(body);
      return outcome;
    };

    for (const body of [
      'SUCCESS', 'ok', '201', '{"status":"SUCCESS"}', '{"STATUS":"SUCCESS","MESSAGE":"SUCCESS"}', '{"success":true,"message":"OK"}',
    ]) {
      expect(reply(body), body).toEqual({ message: 'Product added successfully.' });
    }
    expect(reply('{"STATUS":"SUCCESS","MESSAGE":"Product inserted successfully"}'))
      .toEqual({ message: 'Product inserted successfully' });

    const failed = reply('{"STATUS":"FAILED","MESSAGE":"HSN code is required."}');
    expect(failed.message).toBeUndefined();
    expect(catalog.getErrorMessage(failed.error)).toBe('HSN code is required.');
  });

  it('updates the selected product and invalidates cached listing pages', () => {
    const payload: Omit<ProductUpdatePayload, 'CREATED_BY'> = {
      PRODUCT_ID: 83,
      PRODUCT_NAME: 'Wireless Earbuds Updated', CATEGORY_ID: 3, SUB_CATEGORY_ID: 2, BRAND_ID: 4,
      PRODUCT_IMAGE: 'uploads/products/earbuds.png', PRODUCT_VIDEO: 'uploads/videos/earbuds.mp4',
      PRODUCT_DESCRIPTION: 'Updated audio', HSN_CODE: '851762', TAX_RATE: 18,
      SELLING_PRICE: 2200, PRICE: 3000, DISCOUNT: 800,
      STOCK_QUANTITY: 40, MINIMUM_ORDER_QUANTITY: 1, MAXIMUM_ORDER_QUANTITY: 8,
      WEIGHT: 0.25, LENGTH: 5, WIDTH: 5, HEIGHT: 3, SELLER_ID: 2,
    };
    catalog.loadPage(1, 5).subscribe();
    http.expectOne((request) => request.params.get('OFFSET') === '0').flush({
      status: 'SUCCESS', data: [], total: 0, page: 1, pageSize: 5,
    });

    let result: string | undefined;
    catalog.updateProduct(payload).subscribe((message) => (result = message));
    const updateRequest = http.expectOne((request) => request.url.endsWith('/products/update'));
    expect(updateRequest.request.method).toBe('PUT');
    expect(updateRequest.request.url).toBe('/api/products/update');
    expect(updateRequest.request.responseType).toBe('text');
    expect(updateRequest.request.body).toEqual({ ...payload, CREATED_BY: 60 });
    updateRequest.flush('{"status":true,"message":"Product updated successfully"}');
    expect(result).toBe('Product updated successfully');

    catalog.loadPage(1, 5).subscribe();
    http.expectOne((request) => request.params.get('OFFSET') === '0').flush({
      status: 'SUCCESS', data: [], total: 0, page: 1, pageSize: 5,
    });
  });

  it('rejects API-level update failures and invalid product IDs', () => {
    const payload: Omit<ProductUpdatePayload, 'CREATED_BY'> = {
      PRODUCT_ID: 83,
      PRODUCT_NAME: 'Product', CATEGORY_ID: 3, SUB_CATEGORY_ID: 2, BRAND_ID: 4,
      PRODUCT_IMAGE: 'uploads/products/product.png', PRODUCT_VIDEO: null,
      PRODUCT_DESCRIPTION: 'Description', HSN_CODE: '851762', TAX_RATE: 18,
      SELLING_PRICE: 2200, PRICE: 3000, DISCOUNT: 800,
      STOCK_QUANTITY: 40, MINIMUM_ORDER_QUANTITY: 1, MAXIMUM_ORDER_QUANTITY: 8,
      WEIGHT: 0.25, LENGTH: 5, WIDTH: 5, HEIGHT: 3, SELLER_ID: 2,
    };
    let apiError: unknown;
    catalog.updateProduct(payload).subscribe({ error: (error: unknown) => (apiError = error) });
    http.expectOne((request) => request.url.endsWith('/products/update')).flush(
      '{"status":false,"message":"Product update failed."}',
    );
    expect(apiError).toEqual(new Error('Product update failed.'));
    expect(catalog.getErrorMessage(apiError)).toBe('Product update failed.');

    let idError: unknown;
    catalog.updateProduct({ ...payload, PRODUCT_ID: 0 }).subscribe({
      error: (error: unknown) => (idError = error),
    });
    expect(idError).toEqual(new RangeError('Product ID must be a positive safe integer.'));
    http.expectNone((request) => request.url.endsWith('/products/update'));
  });

  it('loads and maps API products, using safe defaults for missing optional fields', () => {
    catalog.load();
    catalog.load();

    http.expectOne((request) => request.url.endsWith('/products/get')).flush({
      status: 'SUCCESS',
      message: 'Product details fetched successfully',
      data: [
        {
          PRODUCT_ID: 3,
          PRODUCT_NAME: ' Samsung Galaxy S25 ',
          PRODUCT_DESCRIPTION: ' Smartphone ',
          CATEGORY_ID: 1,
          SELLING_PRICE: '75000.00',
          PRICE: '80000.00',
          STOCK_QUANTITY: 100,
          MAXIMUM_ORDER_QUANTITY: 5,
          VARIANT_ID: 14,
          SELLER_ID: 24,
          IS_ACTIVE: 'ACTIVE',
        },
        {
          PRODUCT_ID: 4,
          PRODUCT_NAME: 'Wireless Mouse',
          SELLING_PRICE: '749.00',
          IS_ACTIVE: 'INACTIVE',
        },
      ],
    });

    expect(catalog.status()).toBe('success');
    expect(catalog.error()).toBeNull();
    expect(catalog.products()).toEqual([
      {
        id: '3',
        name: 'Samsung Galaxy S25',
        description: 'Smartphone',
        price: 75000,
        currency: 'INR',
        imageUrl: './images/latest-gadgets.svg',
        category: 'category-1',
        inStock: true,
        isActive: true,
        stockLeft: 100,
        maxOrderQuantity: 5,
        variantId: 14,
        sellerId: 24,
        originalPrice: 80000,
        discountLabel: '6% OFF',
        // CHANGED (new): CATEGORY_ID as a number (no SUB_CATEGORY_ID / BRAND_ID in this row: none set).
        categoryId: 1,
      },
    ]);
  });

  // CHANGED (new): the numeric IDs Admin All Products' Delete sends.
  it('maps CATEGORY_ID, SUB_CATEGORY_ID and BRAND_ID as numbers, and leaves out a missing or invalid one', () => {
    catalog.load();
    http.expectOne((request) => request.url.endsWith('/products/get')).flush({
      status: true,
      data: [
        { PRODUCT_ID: 1, PRODUCT_NAME: 'Mixer', SELLING_PRICE: '2000.00', CATEGORY_ID: 1, SUB_CATEGORY_ID: 1, BRAND_ID: 1 },
        { PRODUCT_ID: 2, PRODUCT_NAME: 'Phone', SELLING_PRICE: '9.00', CATEGORY_ID: '4', SUB_CATEGORY_ID: null, BRAND_ID: 0 },
      ],
    });

    expect(catalog.products()[0]).toMatchObject({ categoryId: 1, subCategoryId: 1, brandId: 1 });
    expect(catalog.products()[1]).toMatchObject({ categoryId: 4 });
    expect(catalog.products()[1]).not.toHaveProperty('subCategoryId');
    expect(catalog.products()[1]).not.toHaveProperty('brandId');
  });

  // CHANGED (new): products added with several images are shown from their IMAGES URLs.
  it('shows a product without IMAGE_URL by its IMAGES URLs, and keeps an S3 PRODUCT_IMAGE as its image key', () => {
    catalog.load();
    http.expectOne((request) => request.url.endsWith('/products/get')).flush({
      status: true,
      data: [
        {
          PRODUCT_ID: 12, PRODUCT_NAME: 'Kettle', SELLING_PRICE: '900.00', PRODUCT_IMAGE: null,
          IMAGES: [
            { IMAGE_PATH: 'products/12/images/a.jpeg', IMAGE_URL: 'https://bucket.s3.amazonaws.com/products/12/images/a.jpeg' },
            { IMAGE_PATH: 'products/12/images/b.jpeg', IMAGE_URL: 'https://bucket.s3.amazonaws.com/products/12/images/b.jpeg' },
            { IMAGE_PATH: 'products/12/images/no-url.jpeg' },
          ],
          VIDEOS: [],
        },
        { PRODUCT_ID: 1, PRODUCT_NAME: 'Mixer', SELLING_PRICE: '2000.00', PRODUCT_IMAGE: 'products/3c88.png', IMAGES: [], VIDEOS: [] },
      ],
    });

    expect(catalog.products()[0]).toMatchObject({
      imageUrl: 'https://bucket.s3.amazonaws.com/products/12/images/a.jpeg',
      images: [
        'https://bucket.s3.amazonaws.com/products/12/images/a.jpeg',
        'https://bucket.s3.amazonaws.com/products/12/images/b.jpeg',
      ],
    });
    expect(catalog.products()[0]).not.toHaveProperty('imageKey');
    expect(catalog.products()[1]).toMatchObject({ imageKey: 'products/3c88.png', imageUrl: './images/latest-gadgets.svg' });
    expect(catalog.products()[1]).not.toHaveProperty('images');
  });

  // CHANGED (new)
  it('gives Edit Product the IMAGES and VIDEOS of a product that has them, and leaves them out otherwise', () => {
    let product: ProductDetails | null | undefined;
    catalog.loadProductById(12).subscribe((details) => (product = details));
    http.expectOne((request) => request.params.get('PRODUCT_ID') === '12').flush({
      status: true,
      data: [{
        PRODUCT_ID: 12, PRODUCT_NAME: 'Kettle', PRODUCT_IMAGE: null, PRODUCT_VIDEO: null,
        IMAGES: [{ IMAGE_PATH: 'products/12/images/a.jpeg', IMAGE_URL: 'https://cdn.test/a.jpeg' }],
        VIDEOS: [{ VIDEO_PATH: 'products/12/videos/v.mp4', VIDEO_URL: 'https://cdn.test/v.mp4' }],
      }],
    });
    expect(product?.IMAGES).toEqual([{ path: 'products/12/images/a.jpeg', url: 'https://cdn.test/a.jpeg' }]);
    expect(product?.VIDEOS).toEqual([{ path: 'products/12/videos/v.mp4', url: 'https://cdn.test/v.mp4' }]);

    catalog.loadProductById(13).subscribe((details) => (product = details));
    http.expectOne((request) => request.params.get('PRODUCT_ID') === '13').flush({
      status: true, data: [{ PRODUCT_ID: 13, PRODUCT_NAME: 'Mixer', IMAGES: [], VIDEOS: [] }],
    });
    expect(product).not.toHaveProperty('IMAGES');
    expect(product).not.toHaveProperty('VIDEOS');
  });

  // CHANGED (new): Admin Add Product's multipart insert, as the working Postman request sends it.
  describe('insertProductWithMedia', () => {
    const FIELDS: ProductFormFields = {
      PRODUCT_NAME: 'lenovo 10', CATEGORY_ID: 3, SUB_CATEGORY_ID: 2, BRAND_ID: 4,
      PRODUCT_DESCRIPTION: 'Lenovo smartphone', HSN_CODE: '851712', TAX_RATE: 18,
      SELLING_PRICE: 65000, PRICE: 70000, DISCOUNT: 5000,
      STOCK_QUANTITY: 50, MINIMUM_ORDER_QUANTITY: 1, MAXIMUM_ORDER_QUANTITY: 28,
      WEIGHT: 0.2, LENGTH: null, WIDTH: null, HEIGHT: 15,
    };
    const image1 = new File(['front'], 'front.png', { type: 'image/png' });
    const image2 = new File(['side'], 'side.jpg', { type: 'image/jpeg' });
    const image3 = new File(['back'], 'back.webp', { type: 'image/webp' });
    const video1 = new File(['demo'], 'demo.mp4', { type: 'video/mp4' });
    const video2 = new File(['unbox'], 'unbox.mov', { type: 'video/quicktime' });
    /** The reply the backend documents: the image and video records it stored, each with its S3 URL. */
    const SUCCESS = {
      status: true,
      message: 'Product inserted successfully',
      data: {
        PRODUCT_ID: 21, PRODUCT_CODE_SKU: 'SKU0021',
        images: [
          { IMAGE_PATH: 'products/21/images/a.png', IMAGE_URL: 'https://bucket.s3.amazonaws.com/products/21/images/a.png' },
          { IMAGE_PATH: 'products/21/images/b.jpg', IMAGE_URL: 'https://bucket.s3.amazonaws.com/products/21/images/b.jpg' },
        ],
        videos: [{ VIDEO_PATH: 'products/21/videos/v.mp4', VIDEO_URL: 'https://bucket.s3.amazonaws.com/products/21/videos/v.mp4' }],
      },
    };

    function insertWith(body: unknown, init?: { status: number; statusText: string }): { result?: ProductInsertResult; error?: unknown } {
      const outcome: { result?: ProductInsertResult; error?: unknown } = {};
      catalog.insertProductWithMedia(FIELDS, [image1], []).subscribe({
        next: (result) => (outcome.result = result),
        error: (error: unknown) => (outcome.error = error),
      });
      http.expectOne('/api/products/insert').flush(body as object, init);
      return outcome;
    }

    it('POSTs every field as text and each file under the same images / videos key, with no SELLER_ID or Content-Type', () => {
      let result: ProductInsertResult | undefined;
      catalog.insertProductWithMedia(FIELDS, [image1, image2, image3], [video1, video2]).subscribe((answer) => (result = answer));

      const request = http.expectOne('/api/products/insert');
      expect(request.request.method).toBe('POST');
      // The browser adds "multipart/form-data; boundary=…" itself.
      expect(request.request.headers.has('Content-Type')).toBe(false);
      expect(request.request.headers.get('Authorization')).toBe('Bearer demo-token');
      const body = request.request.body as FormData;
      expect(body).toBeInstanceOf(FormData);
      expect([...body.keys()]).toEqual([
        'PRODUCT_NAME', 'CATEGORY_ID', 'SUB_CATEGORY_ID', 'BRAND_ID', 'PRODUCT_DESCRIPTION', 'HSN_CODE', 'TAX_RATE',
        'SELLING_PRICE', 'PRICE', 'DISCOUNT', 'STOCK_QUANTITY', 'MINIMUM_ORDER_QUANTITY', 'MAXIMUM_ORDER_QUANTITY',
        'WEIGHT', 'HEIGHT', 'CREATED_BY', 'images', 'images', 'images', 'videos', 'videos',
      ]);
      expect(Object.fromEntries([...body.entries()].filter(([, value]) => typeof value === 'string'))).toEqual({
        PRODUCT_NAME: 'lenovo 10', CATEGORY_ID: '3', SUB_CATEGORY_ID: '2', BRAND_ID: '4',
        PRODUCT_DESCRIPTION: 'Lenovo smartphone', HSN_CODE: '851712', TAX_RATE: '18', SELLING_PRICE: '65000',
        PRICE: '70000', DISCOUNT: '5000', STOCK_QUANTITY: '50', MINIMUM_ORDER_QUANTITY: '1',
        MAXIMUM_ORDER_QUANTITY: '28', WEIGHT: '0.2', HEIGHT: '15', CREATED_BY: '60',
      });
      // A blank optional dimension is left out, not sent as "" or "null".
      expect(body.has('LENGTH')).toBe(false);
      expect(body.has('WIDTH')).toBe(false);
      expect(body.has('SELLER_ID')).toBe(false);
      expect(body.has('PRODUCT_IMAGE')).toBe(false);
      expect(body.has('PRODUCT_VIDEO')).toBe(false);
      // The files themselves (not paths, JSON or Base64), in the order they were picked.
      expect(body.getAll('images').every((file) => file instanceof File)).toBe(true);
      expect(body.getAll('images').map((file) => (file as File).name)).toEqual(['front.png', 'side.jpg', 'back.webp']);
      expect(body.getAll('videos').every((file) => file instanceof File)).toBe(true);
      expect(body.getAll('videos').map((file) => (file as File).name)).toEqual(['demo.mp4', 'unbox.mov']);

      request.flush(SUCCESS);
      expect(result).toEqual({
        message: 'Product inserted successfully',
        productId: 21,
        sku: 'SKU0021',
        images: [
          { path: 'products/21/images/a.png', url: 'https://bucket.s3.amazonaws.com/products/21/images/a.png' },
          { path: 'products/21/images/b.jpg', url: 'https://bucket.s3.amazonaws.com/products/21/images/b.jpg' },
        ],
        videos: [{ path: 'products/21/videos/v.mp4', url: 'https://bucket.s3.amazonaws.com/products/21/videos/v.mp4' }],
      });
    });

    it('sends no videos key without videos', () => {
      catalog.insertProductWithMedia(FIELDS, [image1]).subscribe();
      const body = http.expectOne('/api/products/insert').request.body as FormData;
      expect(body.getAll('images')).toHaveLength(1);
      expect(body.has('videos')).toBe(false);
    });

    it('reads IMAGES / VIDEOS too, accepts a success without data, and fails a reply that reports a failure', () => {
      expect(insertWith({ ...SUCCESS, data: { PRODUCT_ID: 22, IMAGES: SUCCESS.data.images, VIDEOS: [] } }).result)
        .toEqual({ message: 'Product inserted successfully', productId: 22, images: [
          { path: 'products/21/images/a.png', url: 'https://bucket.s3.amazonaws.com/products/21/images/a.png' },
          { path: 'products/21/images/b.jpg', url: 'https://bucket.s3.amazonaws.com/products/21/images/b.jpg' },
        ], videos: [] });
      expect(insertWith({ status: true, message: 'Product inserted successfully' }).result)
        .toEqual({ message: 'Product inserted successfully', images: [], videos: [] });
      expect(insertWith({ status: 1 }).result).toEqual({ message: 'Product added successfully.', images: [], videos: [] });

      for (const [body, message] of [
        [{ status: false, message: 'HSN code is required.' }, 'HSN code is required.'],
        [{ status: 0 }, 'The product could not be added.'],
        [{ status: true, message: 'Image upload failed' }, 'Image upload failed'],
      ] as const) {
        const failed = insertWith(body);
        expect(failed.result, JSON.stringify(body)).toBeUndefined();
        expect(catalog.getErrorMessage(failed.error), JSON.stringify(body)).toBe(message);
      }

      const rejected = insertWith({ status: false, message: 'Brand is not valid for this category.' }, { status: 400, statusText: 'Bad Request' });
      expect(rejected.error).toBeInstanceOf(HttpErrorResponse);
      expect(catalog.getErrorMessage(rejected.error)).toBe('Brand is not valid for this category.');
    });

    it('drops the cached product pages after a product is added', () => {
      const invalidate = vi.spyOn(catalog, 'invalidatePageCache');
      insertWith(SUCCESS);
      expect(invalidate).toHaveBeenCalledTimes(1);
    });

    it('sends nothing without an image', () => {
      let failure: unknown;
      catalog.insertProductWithMedia(FIELDS, [], [video1]).subscribe({ error: (error: unknown) => (failure = error) });
      http.expectNone('/api/products/insert');
      expect(catalog.getErrorMessage(failure)).toBe('At least one product image is required.');
    });
  });

  // CHANGED (new): Admin All Products' Delete.
  describe('deleteProduct', () => {
    const IDS = { PRODUCT_ID: 4, CATEGORY_ID: 3, SUB_CATEGORY_ID: 2, BRAND_ID: 4 };

    function deleteWith(body: string, status = 200): { message?: string; error?: unknown } {
      const result: { message?: string; error?: unknown } = {};
      catalog.deleteProduct(IDS).subscribe({
        next: (message) => (result.message = message),
        error: (error: unknown) => (result.error = error),
      });
      http.expectOne('/api/products/delete').flush(body, { status, statusText: status === 200 ? 'OK' : 'Error' });
      return result;
    }

    // CHANGED: DELETE with the JSON body (was POST).
    it('DELETEs products/delete with the four IDs as its JSON body and drops the cached product pages', () => {
      catalog.loadPage(1, 5).subscribe();
      http.expectOne((request) => request.url.endsWith('/products/get')).flush({ status: 'SUCCESS', data: [] });
      let message: string | undefined;
      catalog.deleteProduct(IDS).subscribe((value) => (message = value));

      const request = http.expectOne('/api/products/delete');
      expect(request.request.method).toBe('DELETE');
      expect(request.request.headers.get('Content-Type')).toBe('application/json');
      expect(request.request.body).toEqual({ PRODUCT_ID: 4, CATEGORY_ID: 3, SUB_CATEGORY_ID: 2, BRAND_ID: 4 });
      expect(request.request.headers.get('Authorization')).toBe('Bearer demo-token');
      request.flush(JSON.stringify({ status: true, message: 'Product deleted successfully' }));
      expect(message).toBe('Product deleted successfully');

      // The same page is requested again rather than served from the cache.
      catalog.loadPage(1, 5).subscribe();
      http.expectOne((request) => request.url.endsWith('/products/get')).flush({ status: 'SUCCESS', data: [] });
    });

    it('accepts JSON or text answers and uses its own sentence for a bare status or an empty body', () => {
      expect(deleteWith(JSON.stringify({ STATUS: 'SUCCESS', MESSAGE: 'SUCCESS' })).message).toBe('Product deleted successfully.');
      expect(deleteWith(JSON.stringify({ success: true })).message).toBe('Product deleted successfully.');
      expect(deleteWith('').message).toBe('Product deleted successfully.');
      expect(deleteWith('Product removed').message).toBe('Product removed');
    });

    it('turns a failed answer into an error with the API\'s message', () => {
      const failures = [
        deleteWith(JSON.stringify({ status: false, message: 'Product is linked to orders' })),
        deleteWith(JSON.stringify({ status: 'FAILED', message: 'Product is linked to orders' })),
        deleteWith(JSON.stringify({ status: true, message: 'Product not found' })),
        deleteWith('Cannot delete a product with orders'),
      ];
      expect(failures.map(({ message, error }) => [message, error instanceof Error ? error.message : error])).toEqual([
        [undefined, 'Product is linked to orders'],
        [undefined, 'Product is linked to orders'],
        [undefined, 'Product not found'],
        [undefined, 'Cannot delete a product with orders'],
      ]);

      const { error } = deleteWith(JSON.stringify({ message: 'Product is linked to orders' }), 409);
      expect(error).toBeInstanceOf(HttpErrorResponse);
      expect(catalog.getErrorMessage(error)).toBe('Product is linked to orders');
    });

    it('sends nothing when an ID is missing or not a positive whole number', () => {
      const errors: string[] = [];
      for (const ids of [
        { ...IDS, SUB_CATEGORY_ID: undefined },
        { ...IDS, BRAND_ID: 0 },
        { ...IDS, CATEGORY_ID: 2.5 },
        { ...IDS, PRODUCT_ID: -1 },
      ]) {
        catalog.deleteProduct(ids).subscribe({ error: (error: Error) => errors.push(error.message) });
      }

      http.expectNone('/api/products/delete');
      expect(errors).toEqual([
        'This product has no valid subcategory ID, so it cannot be deleted.',
        'This product has no valid brand ID, so it cannot be deleted.',
        'This product has no valid category ID, so it cannot be deleted.',
        'This product has no valid product ID, so it cannot be deleted.',
      ]);
    });
  });

  // CHANGED (new): Admin Edit Product's image and video lists (products/get IMAGES / VIDEOS with their IDs).
  describe('the image and video records of loadProductById', () => {
    function loadRecords(record: Record<string, unknown>): ProductDetails | null | undefined {
      let product: ProductDetails | null | undefined;
      catalog.loadProductById(14).subscribe((details) => (product = details));
      http.expectOne((request) => request.params.get('PRODUCT_ID') === '14').flush({
        status: true,
        data: [{ PRODUCT_ID: 14, PRODUCT_NAME: 'Laptop', ...record }],
      });
      return product;
    }

    it('lists IMAGES and VIDEOS with their IDs, in order, without repeating PRODUCT_IMAGE / PRODUCT_VIDEO', () => {
      const product = loadRecords({
        PRODUCT_IMAGE: 'products/14/images/a.png',
        PRODUCT_VIDEO: 'products/14/videos/v.mp4',
        IMAGES: [
          { PRODUCT_IMAGE_ID: 3, IMAGE_PATH: 'products/14/images/a.png', IMAGE_URL: 'https://s3.test/products/14/images/a.png' },
          { PRODUCT_IMAGE_ID: 4, IMAGE_PATH: 'products/14/images/b.png', IMAGE_URL: 'https://s3.test/products/14/images/b.png' },
          { PRODUCT_IMAGE_ID: 4, IMAGE_PATH: 'products/14/images/b.png', IMAGE_URL: 'https://s3.test/products/14/images/b.png' },
          // An ID without a usable image is kept, so it can still be replaced or deleted.
          { PRODUCT_IMAGE_ID: 7, IMAGE_PATH: null, IMAGE_URL: null },
        ],
        VIDEOS: [
          { PRODUCT_VIDEO_ID: 5, VIDEO_PATH: 'products/14/videos/v.mp4', VIDEO_URL: 'https://s3.test/products/14/videos/v.mp4' },
        ],
      });

      expect(product?.IMAGE_RECORDS).toEqual([
        { id: 3, path: 'products/14/images/a.png', imageUrl: 'https://s3.test/products/14/images/a.png', imagePath: 'products/14/images/a.png' },
        { id: 4, path: 'products/14/images/b.png', imageUrl: 'https://s3.test/products/14/images/b.png', imagePath: 'products/14/images/b.png' },
        { id: 7, path: '' },
      ]);
      expect(product?.VIDEO_RECORDS).toEqual([
        { id: 5, path: 'products/14/videos/v.mp4', url: 'https://s3.test/products/14/videos/v.mp4' },
      ]);
    });

    it('puts a PRODUCT_IMAGE / PRODUCT_VIDEO that no record holds first, without an ID', () => {
      const product = loadRecords({
        PRODUCT_IMAGE: 'products/3c88f6.png',
        PRODUCT_VIDEO: 'uploads/videos/demo.mp4',
        IMAGES: [{ PRODUCT_IMAGE_ID: 1, IMAGE_PATH: 'products/14/images/x.jpeg', IMAGE_URL: 'https://s3.test/x.jpeg' }],
        VIDEOS: [],
      });

      expect(product?.IMAGE_RECORDS).toEqual([
        // A one-folder S3 key is signed like PRODUCT_IMAGE elsewhere.
        { id: null, path: 'products/3c88f6.png', imageKey: 'products/3c88f6.png' },
        { id: 1, path: 'products/14/images/x.jpeg', imageUrl: 'https://s3.test/x.jpeg', imagePath: 'products/14/images/x.jpeg' },
      ]);
      expect(product?.VIDEO_RECORDS).toEqual([{ id: null, path: 'uploads/videos/demo.mp4', url: '/uploads/videos/demo.mp4' }]);
    });

    it('gives empty lists when the product has no media', () => {
      const product = loadRecords({ PRODUCT_IMAGE: null, PRODUCT_VIDEO: null, IMAGES: [], VIDEOS: [] });

      expect(product?.IMAGE_RECORDS).toEqual([]);
      expect(product?.VIDEO_RECORDS).toEqual([]);
    });
  });

  // CHANGED (new): Admin Edit Product replaces and deletes a product's own images and videos.
  // CHANGED: and never adds any: there is no products/images|videos/insert (a 404 on dev; removed 2026-12-10).
  describe('product image and video writes', () => {
    const image = (name: string) => new File([name], name, { type: 'image/png' });
    const video = (name: string) => new File([name], name, { type: 'video/mp4' });
    const formEntries = (body: FormData) =>
      [...body.entries()].map(([key, value]) => [key, value instanceof File ? `file:${value.name}` : value]);

    // CHANGED (new)
    it('has only update and delete routes for a saved product\'s images and videos (no insert)', () => {
      expect(API_ENDPOINTS.products.images).toEqual({ update: 'products/images/update', delete: 'products/images/delete' });
      expect(API_ENDPOINTS.products.videos).toEqual({ update: 'products/videos/update', delete: 'products/videos/delete' });
      expect('addProductMedia' in catalog).toBe(false);
    });

    // CHANGED: an image's ID goes in PRODUCT_IMAGE_IDS, a JSON array (it was PRODUCT_IMAGE_ID).
    // CHANGED: a video's ID goes in PRODUCT_VIDEO_IDS, a JSON array (dev rejected PRODUCT_VIDEO_ID, 2026-12-12).
    it('PUTs a replacement image with PRODUCT_IMAGE_IDS, and a replacement video with PRODUCT_VIDEO_IDS', () => {
      let message: string | undefined;
      catalog.replaceProductMedia('image', 4, [{ mediaId: 10, file: image('new.png') }]).subscribe((value) => (message = value));
      const imageRequest = http.expectOne('/api/products/images/update');
      expect(imageRequest.request.method).toBe('PUT');
      expect(imageRequest.request.body).toBeInstanceOf(FormData);
      // No Content-Type is set: the browser adds the multipart boundary.
      expect(imageRequest.request.headers.has('Content-Type')).toBe(false);
      expect(formEntries(imageRequest.request.body as FormData)).toEqual([
        ['PRODUCT_ID', '4'], ['PRODUCT_IMAGE_IDS', '[10]'], ['images', 'file:new.png'],
      ]);
      imageRequest.flush({ status: true, message: 'SUCCESS' });
      expect(message).toBe('The product image was replaced successfully.');

      catalog.replaceProductMedia('video', 4, [{ mediaId: 5, file: video('new.mp4') }]).subscribe();
      const videoRequest = http.expectOne('/api/products/videos/update');
      expect(videoRequest.request.method).toBe('PUT');
      expect(formEntries(videoRequest.request.body as FormData)).toEqual([
        ['PRODUCT_ID', '4'], ['PRODUCT_VIDEO_IDS', '[5]'], ['videos', 'file:new.mp4'],
      ]);
      videoRequest.flush({ status: true });
    });

    // CHANGED (new): several images (or videos) in one request, the Nth file for the Nth ID.
    // CHANGED: the image IDs as one PRODUCT_IMAGE_IDS JSON array, the video IDs as one PRODUCT_VIDEO_IDS JSON array.
    it('PUTs several replacements in one request: PRODUCT_ID once, then every ID and every file in the same order', () => {
      let message: string | undefined;
      catalog.replaceProductMedia('image', 4, [
        { mediaId: 12, file: image('c.png') },
        { mediaId: 10, file: image('a.png') },
        { mediaId: 11, file: image('b.png') },
      ]).subscribe((value) => (message = value));
      const imageRequest = http.expectOne('/api/products/images/update');
      expect(formEntries(imageRequest.request.body as FormData)).toEqual([
        ['PRODUCT_ID', '4'],
        ['PRODUCT_IMAGE_IDS', '[12,10,11]'],
        ['images', 'file:c.png'], ['images', 'file:a.png'], ['images', 'file:b.png'],
      ]);
      imageRequest.flush({ status: true });
      expect(message).toBe('The product images were replaced successfully.');

      const errors: string[] = [];
      catalog.replaceProductMedia('video', 4, [{ mediaId: 5, file: video('a.mp4') }, { mediaId: 6, file: video('b.mp4') }])
        .subscribe({ error: (error: Error) => errors.push(error.message) });
      const videoRequest = http.expectOne('/api/products/videos/update');
      expect(formEntries(videoRequest.request.body as FormData)).toEqual([
        ['PRODUCT_ID', '4'], ['PRODUCT_VIDEO_IDS', '[5,6]'],
        ['videos', 'file:a.mp4'], ['videos', 'file:b.mp4'],
      ]);
      videoRequest.flush({ status: false });
      expect(errors).toEqual(['The product videos could not be replaced.']);
    });

    // CHANGED (new): the request and the answer of the user's Postman call on dev (2026-12-10), as they are.
    it('matches the dev images/update call: PRODUCT_ID 14, PRODUCT_IMAGE_IDS [3,4], two images, and reads its answer', () => {
      const invalidate = vi.spyOn(catalog, 'invalidatePageCache');
      let message: string | undefined;
      catalog.replaceProductMedia('image', 14, [
        { mediaId: 3, file: image('banner.jpeg') },
        { mediaId: 4, file: image('broswe.jpeg') },
      ]).subscribe((value) => (message = value));
      const request = http.expectOne('/api/products/images/update');
      expect(request.request.method).toBe('PUT');
      expect(formEntries(request.request.body as FormData)).toEqual([
        ['PRODUCT_ID', '14'], ['PRODUCT_IMAGE_IDS', '[3,4]'], ['images', 'file:banner.jpeg'], ['images', 'file:broswe.jpeg'],
      ]);
      request.flush({
        status: true,
        message: 'Product images updated successfully',
        data: {
          PRODUCT_ID: 14,
          updatedImages: [
            {
              PRODUCT_IMAGE_ID: 3,
              IMAGE_PATH: 'products/14/images/0b52b5f5-0231-4ae2-80c4-18999d5b081c.jpeg',
              IMAGE_URL: 'https://shiftfills.s3.ap-south-1.amazonaws.com/products/14/images/0b52b5f5-0231-4ae2-80c4-18999d5b081c.jpeg',
            },
            {
              PRODUCT_IMAGE_ID: 4,
              IMAGE_PATH: 'products/14/images/28ed33f0-6aed-4840-a2d7-f0f0356da078.jpeg',
              IMAGE_URL: 'https://shiftfills.s3.ap-south-1.amazonaws.com/products/14/images/28ed33f0-6aed-4840-a2d7-f0f0356da078.jpeg',
            },
          ],
          mainProductImage: 'products/14/images/0b52b5f5-0231-4ae2-80c4-18999d5b081c.jpeg',
          mainProductImageURL: 'https://shiftfills.s3.ap-south-1.amazonaws.com/products/14/images/0b52b5f5-0231-4ae2-80c4-18999d5b081c.jpeg',
        },
      });
      expect(message).toBe('Product images updated successfully');
      expect(invalidate).toHaveBeenCalled();
    });

    it('DELETEs one image or one video with a JSON body', () => {
      const messages: string[] = [];
      catalog.deleteProductMedia('image', 4, 10).subscribe((message) => messages.push(message));
      const imageRequest = http.expectOne('/api/products/images/delete');
      expect(imageRequest.request.method).toBe('DELETE');
      expect(imageRequest.request.headers.get('Content-Type')).toBe('application/json');
      expect(imageRequest.request.body).toEqual({ PRODUCT_ID: 4, PRODUCT_IMAGE_ID: 10 });
      imageRequest.flush(JSON.stringify({ status: true, message: 'Image deleted successfully' }));

      catalog.deleteProductMedia('video', 4, 5).subscribe((message) => messages.push(message));
      const videoRequest = http.expectOne('/api/products/videos/delete');
      expect(videoRequest.request.body).toEqual({ PRODUCT_ID: 4, PRODUCT_VIDEO_ID: 5 });
      videoRequest.flush('');

      expect(messages).toEqual(['Image deleted successfully', 'The product video was deleted successfully.']);
    });

    it('turns a failed answer into an error with the API\'s message', () => {
      const errors: string[] = [];
      catalog.deleteProductMedia('image', 4, 10).subscribe({ error: (error: Error) => errors.push(error.message) });
      http.expectOne('/api/products/images/delete').flush(JSON.stringify({ status: 'FAILURE', message: 'Image not found' }));
      catalog.replaceProductMedia('video', 4, [{ mediaId: 5, file: video('v.mp4') }])
        .subscribe({ error: (error: Error) => errors.push(error.message) });
      http.expectOne('/api/products/videos/update').flush({ status: false });
      catalog.deleteProductMedia('image', 4, 11).subscribe({ error: (error: Error) => errors.push(error.message) });
      http.expectOne('/api/products/images/delete').flush({});

      expect(errors).toEqual([
        'Image not found',
        'The product video could not be replaced.',
        'The product image could not be deleted.',
      ]);
    });

    it('sends nothing without a valid product or media ID', () => {
      const errors: string[] = [];
      const fail = { error: (error: Error) => errors.push(error.message) };
      catalog.replaceProductMedia('video', 0, [{ mediaId: 5, file: video('v.mp4') }]).subscribe(fail);
      catalog.replaceProductMedia('image', 4, [{ mediaId: 10, file: image('a.png') }, { mediaId: 0, file: image('b.png') }])
        .subscribe(fail);
      catalog.deleteProductMedia('video', 4, 2.5).subscribe(fail);

      http.expectNone(() => true);
      expect(errors).toEqual([
        'Product ID must be a positive whole number.',
        "The image's ID must be a positive whole number.",
        "The video's ID must be a positive whole number.",
      ]);
    });

    // CHANGED (new)
    it('sends nothing for an empty list or the same ID twice', () => {
      const errors: string[] = [];
      const fail = { error: (error: Error) => errors.push(error.message) };
      catalog.replaceProductMedia('image', 4, []).subscribe(fail);
      catalog.replaceProductMedia('video', 4, [{ mediaId: 5, file: video('a.mp4') }, { mediaId: 5, file: video('b.mp4') }])
        .subscribe(fail);

      http.expectNone(() => true);
      expect(errors).toEqual([
        'Choose at least one new image file.',
        'The same video cannot be replaced twice in one request.',
      ]);
    });
  });

  // CHANGED (new): optional display names for the Product View.
  it('keeps CATEGORY_NAME, SUB_CATEGORY_NAME and BRAND_NAME when products/get sends them', () => {
    catalog.load();
    http.expectOne((request) => request.url.endsWith('/products/get')).flush({
      status: 'SUCCESS',
      data: [
        {
          PRODUCT_ID: 5, PRODUCT_NAME: 'Wireless Mouse', SELLING_PRICE: '799.00', CATEGORY_ID: 3, BRAND_ID: 7,
          CATEGORY_NAME: ' Fashion ', SUB_CATEGORY_NAME: 'Bags', BRAND_NAME: 'MileX',
        },
        { PRODUCT_ID: 6, PRODUCT_NAME: 'Laptop', SELLING_PRICE: '799.00', CATEGORY_NAME: null },
      ],
    });

    expect(catalog.products()[0]).toMatchObject({
      category: 'category-3', brand: 'brand-7',
      categoryName: 'Fashion', subCategoryName: 'Bags', brandName: 'MileX',
    });
    expect(catalog.products()[1]).not.toHaveProperty('categoryName');
    expect(catalog.products()[1]).not.toHaveProperty('brandName');
  });

  // CHANGED (new): products/get also sends the names inside VARIANTS.
  it('takes CATEGORY_NAME and BRAND_NAME from the first variant that has them when the product has none', () => {
    catalog.load();
    http.expectOne((request) => request.url.endsWith('/products/get')).flush({
      status: 'SUCCESS',
      data: [
        {
          PRODUCT_ID: 5, PRODUCT_NAME: 'Shirt', SELLING_PRICE: '799.00', CATEGORY_ID: 3, BRAND_ID: 7,
          CATEGORY_NAME: null, BRAND_NAME: ' ',
          VARIANTS: [
            { VARIANT_ID: 1, SELLING_PRICE: '799.00', CATEGORY_NAME: '', BRAND_NAME: null },
            { VARIANT_ID: 2, SELLING_PRICE: '899.00', CATEGORY_NAME: ' Fashion ', BRAND_NAME: 'MileX' },
            { VARIANT_ID: 3, SELLING_PRICE: '999.00', CATEGORY_NAME: 'Other', BRAND_NAME: 'Other' },
          ],
        },
        // The product's own names win over its variants'.
        {
          PRODUCT_ID: 6, PRODUCT_NAME: 'Laptop', SELLING_PRICE: '799.00', CATEGORY_NAME: 'Electronics', BRAND_NAME: 'Lenovo',
          VARIANTS: [{ VARIANT_ID: 4, SELLING_PRICE: '799.00', CATEGORY_NAME: 'Other', BRAND_NAME: 'Other' }],
        },
        { PRODUCT_ID: 7, PRODUCT_NAME: 'Mug', SELLING_PRICE: '99.00', VARIANTS: [{ VARIANT_ID: 5, SELLING_PRICE: '99.00' }] },
      ],
    });

    expect(catalog.products()[0]).toMatchObject({
      category: 'category-3', brand: 'brand-7', categoryName: 'Fashion', brandName: 'MileX',
    });
    expect(catalog.products()[1]).toMatchObject({ categoryName: 'Electronics', brandName: 'Lenovo' });
    expect(catalog.products()[2]).not.toHaveProperty('categoryName');
    expect(catalog.products()[2]).not.toHaveProperty('brandName');
  });

  it('loads a paginated product page with LIMIT and OFFSET and maps API metadata', () => {
    let response: unknown;
    catalog.loadPage(3, 5).subscribe((page) => (response = page));

    http.expectOne((request) =>
      request.url.endsWith('/products/get') &&
      request.params.get('PRODUCT_ID') === '-1' &&
      request.params.get('LIMIT') === '5' &&
      request.params.get('OFFSET') === '10',
    ).flush({
      status: 'SUCCESS',
      message: 'Products fetched successfully',
      data: [
        {
          PRODUCT_ID: 13,
          PRODUCT_NAME: 'Bluetooth Speaker',
          SELLING_PRICE: '1500.00',
          STOCK_QUANTITY: 8,
          IS_ACTIVE: 1,
        },
      ],
      pagination: {
        totalRecords: 13,
        totalPages: 3,
        currentPage: 3,
        limit: 5,
      },
    });

    expect(response).toEqual({
      items: [
        {
          id: '13',
          name: 'Bluetooth Speaker',
          description: 'Product description is not available.',
          price: 1500,
          currency: 'INR',
          imageUrl: './images/latest-gadgets.svg',
          category: 'uncategorized',
          inStock: true,
          isActive: true,
          stockLeft: 8,
        },
      ],
      total: 13,
      page: 3,
      pageSize: 5,
      totalPages: 3,
      hasNext: false,
    });
  });

  it('reuses cached paginated requests for the same page', () => {
    const results: number[] = [];
    catalog.loadPage(1, 5).subscribe((page) => results.push(page.total ?? 0));
    catalog.loadPage(1, 5).subscribe((page) => results.push(page.total ?? 0));

    http.expectOne((request) =>
      request.url.endsWith('/products/get') &&
      request.params.get('LIMIT') === '5' &&
      request.params.get('OFFSET') === '0',
    ).flush({
      status: 'SUCCESS',
      data: [],
      total: 0,
      page: 1,
      pageSize: 5,
    });

    expect(results).toEqual([0, 0]);
  });

  it('accepts the new products endpoint success flag and keeps product IDs numeric in the query', () => {
    let result: PaginatedResponse<Product> | undefined;
    catalog.loadPage(1, 5).subscribe((page) => (result = page));

    http.expectOne((request) =>
      request.url.endsWith('/products/get') &&
      request.params.get('PRODUCT_ID') === '-1' &&
      request.params.get('LIMIT') === '5' &&
      request.params.get('OFFSET') === '0',
    ).flush({
      status: true,
      message: 'Product details fetched successfully',
      data: [{ PRODUCT_ID: 13, PRODUCT_NAME: 'Bluetooth Speaker', SELLING_PRICE: 1500 }],
    });

    expect(result?.items).toMatchObject([{ id: '13', name: 'Bluetooth Speaker', price: 1500 }]);
    expect(result?.hasNext).toBe(false);
  });

  it('does not cache failed paginated requests so the page can be retried', () => {
    let firstError: unknown;
    catalog.loadPage(1, 5).subscribe({ error: (error: unknown) => (firstError = error) });
    http.expectOne((request) => request.params.get('LIMIT') === '5').flush(
      { status: 'ERROR', message: 'Service unavailable' },
    );
    expect(firstError).toEqual(new Error('Service unavailable'));

    let retryResult: unknown;
    catalog.loadPage(1, 5).subscribe((page) => (retryResult = page));
    http.expectOne((request) => request.params.get('LIMIT') === '5').flush({
      status: 'SUCCESS',
      data: [],
      total: 0,
      page: 1,
      pageSize: 5,
    });

    expect(retryResult).toEqual({
      items: [],
      total: 0,
      page: 1,
      pageSize: 5,
      totalPages: 0,
      hasNext: false,
    });
  });

  it('rejects invalid pagination arguments without making an API request', () => {
    let pageError: unknown;
    let pageSizeError: unknown;
    catalog.loadPage(0, 5).subscribe({ error: (error: unknown) => (pageError = error) });
    catalog.loadPage(1, 0).subscribe({ error: (error: unknown) => (pageSizeError = error) });

    expect(pageError).toEqual(new RangeError('Page must be a positive safe integer.'));
    expect(pageSizeError).toEqual(new RangeError('Page size must be a positive safe integer.'));
    http.expectNone((request) => request.url.endsWith('/products/get'));
  });

  // CHANGED: the All Products listing (Admin and Seller) uses loadListingPage, which replaced loadSellerPage.
  describe('All Products listing page', () => {
    const empty = { status: 'SUCCESS', data: [], total: 0, page: 1, pageSize: 10 };

    it('sends the Admin request with every filter at -1 and no SELLER_ID or STATUS for "all"', () => {
      catalog.loadListingPage({}, 1, 10).subscribe();

      const request = http.expectOne((candidate) => candidate.url === '/api/products/get');
      expect(request.request.method).toBe('GET');
      expect(request.request.urlWithParams).toBe(
        '/api/products/get?PRODUCT_ID=-1&CATEGORY_ID=-1&BRAND_ID=-1&LIMIT=10&OFFSET=0',
      );
      request.flush(empty);
    });

    it('sends the Admin request with the selected category, brand and status', () => {
      catalog.loadListingPage({ categoryId: 3, brandId: 7, status: 'ACTIVE' }, 2, 10).subscribe();

      http.expectOne(
        '/api/products/get?PRODUCT_ID=-1&CATEGORY_ID=3&BRAND_ID=7&STATUS=ACTIVE&LIMIT=10&OFFSET=10',
      ).flush(empty);
    });

    it('adds SELLER_ID only for a seller and maps the seller\'s page', () => {
      let response: PaginatedResponse<Product> | undefined;
      catalog.loadListingPage({ sellerId: 5, status: 'ACTIVE' }, 2, 10).subscribe((page) => (response = page));

      http.expectOne(
        '/api/products/get?PRODUCT_ID=-1&CATEGORY_ID=-1&BRAND_ID=-1&SELLER_ID=5&STATUS=ACTIVE&LIMIT=10&OFFSET=10',
      ).flush({
        status: 'SUCCESS',
        data: [{ PRODUCT_ID: 9, PRODUCT_NAME: 'Seller product', SELLING_PRICE: '100.00', SELLER_ID: 5 }],
        pagination: { totalRecords: 11, currentPage: 2, limit: 10, totalPages: 2 },
      });

      expect(response?.items.map((product) => product.name)).toEqual(['Seller product']);
      expect(response?.total).toBe(11);
      expect(response?.page).toBe(2);
    });

    // CHANGED (new): the Home page request sends SELLER_ID=-1 (every seller) and STATUS=ACTIVE.
    it('sends the Home page request with SELLER_ID=-1 and STATUS=ACTIVE', () => {
      catalog.loadListingPage({ sellerId: -1, status: 'ACTIVE' }, 1, 10).subscribe();

      http.expectOne(
        '/api/products/get?PRODUCT_ID=-1&CATEGORY_ID=-1&BRAND_ID=-1&SELLER_ID=-1&STATUS=ACTIVE&LIMIT=10&OFFSET=0',
      ).flush(empty);
    });

    it('never shares cached pages between storefront pages, filters and different sellers', () => {
      catalog.loadPage(1, 10).subscribe();
      http.expectOne('/api/products/get?PRODUCT_ID=-1&LIMIT=10&OFFSET=0').flush(empty);

      catalog.loadListingPage({}, 1, 10).subscribe();
      http.expectOne((request) => request.params.get('BRAND_ID') === '-1' && !request.params.has('SELLER_ID')).flush(empty);
      catalog.loadListingPage({ status: 'INACTIVE' }, 1, 10).subscribe();
      http.expectOne((request) => request.params.get('STATUS') === 'INACTIVE').flush(empty);
      catalog.loadListingPage({ sellerId: 44 }, 1, 10).subscribe();
      http.expectOne((request) => request.params.get('SELLER_ID') === '44').flush(empty);
      catalog.loadListingPage({ sellerId: 45 }, 1, 10).subscribe();
      http.expectOne((request) => request.params.get('SELLER_ID') === '45').flush(empty);

      // The same requests again are served from the cache.
      catalog.loadPage(1, 10).subscribe();
      catalog.loadListingPage({}, 1, 10).subscribe();
      catalog.loadListingPage({ status: 'INACTIVE' }, 1, 10).subscribe();
      catalog.loadListingPage({ sellerId: 44 }, 1, 10).subscribe();
      http.expectNone((request) => request.url.endsWith('/products/get'));
    });

    // CHANGED (new): the Admin listing's All products (STATUS=-1), and `fresh` reads (All Products).
    it('sends STATUS=-1, and asks the API again for a fresh read, keeping its answer for later cached reads', () => {
      const url = '/api/products/get?PRODUCT_ID=-1&CATEGORY_ID=-1&BRAND_ID=-1&STATUS=-1&LIMIT=5&OFFSET=0';
      const product = (name: string) => ({
        status: 'SUCCESS', data: [{ PRODUCT_ID: 9, PRODUCT_NAME: name, SELLING_PRICE: '100.00', IS_ACTIVE: 'ACTIVE' }],
      });
      const names: string[] = [];
      const read = (fresh?: boolean) =>
        catalog.loadListingPage({ status: -1 }, 1, 5, fresh === undefined ? {} : { fresh })
          .subscribe((page) => names.push(page.items[0]?.name ?? ''));

      read(true);
      http.expectOne(url).flush(product('First'));
      read(true);
      http.expectOne(url).flush(product('Second'));
      // A read without `fresh` gets the latest answer without a request.
      read();
      http.expectNone((request) => request.url.endsWith('/products/get'));
      read(false);
      http.expectNone((request) => request.url.endsWith('/products/get'));
      expect(names).toEqual(['First', 'Second', 'Second', 'Second']);

      catalog.loadListingProduct(9, { status: -1 }, { fresh: true }).subscribe();
      http.expectOne('/api/products/get?PRODUCT_ID=9&CATEGORY_ID=-1&BRAND_ID=-1&STATUS=-1&LIMIT=1&OFFSET=0')
        .flush(product('Third'));
      catalog.loadListingProduct(9, { status: -1 }, { fresh: true }).subscribe();
      http.expectOne((request) => request.params.get('PRODUCT_ID') === '9').flush(product('Fourth'));
    });

    it('rejects invalid paging or IDs without making an API request', () => {
      const errors: unknown[] = [];
      const record = { error: (error: unknown) => errors.push(error) };
      catalog.loadListingPage({ sellerId: 44 }, 0, 10).subscribe(record);
      catalog.loadListingPage({ sellerId: 44 }, 1, 0).subscribe(record);
      catalog.loadListingPage({ categoryId: 0 }, 1, 10).subscribe(record);
      catalog.loadListingPage({ brandId: 1.5 }, 1, 10).subscribe(record);
      // CHANGED: -1 now means every seller (Home page), so 0 is the invalid seller case.
      catalog.loadListingPage({ sellerId: 0 }, 1, 10).subscribe(record);

      expect(errors).toEqual([
        new RangeError('Page must be a positive safe integer.'),
        new RangeError('Page size must be a positive safe integer.'),
        new RangeError('Category ID must be a positive safe integer.'),
        new RangeError('Brand ID must be a positive safe integer.'),
        new RangeError('Seller ID must be a positive safe integer.'),
      ]);
      http.expectNone((request) => request.url.endsWith('/products/get'));
    });
  });

  it('evicts least-recently-used pages and reloads an evicted page', () => {
    for (let page = 1; page <= 21; page += 1) {
      catalog.loadPage(page, 5).subscribe();
    }
    for (let page = 1; page <= 21; page += 1) {
      const offset = (page - 1) * 5;
      http.expectOne((request) =>
        request.params.get('LIMIT') === '5' && request.params.get('OFFSET') === String(offset),
      ).flush({ status: 'SUCCESS', data: [], total: 105, page, pageSize: 5 });
    }

    catalog.loadPage(1, 5).subscribe();
    http.expectOne((request) =>
      request.params.get('LIMIT') === '5' && request.params.get('OFFSET') === '0',
    ).flush({ status: 'SUCCESS', data: [], total: 105, page: 1, pageSize: 5 });
  });

  it('invalidates successful cached pages when fresh catalog data is required', () => {
    catalog.loadPage(1, 5).subscribe();
    http.expectOne((request) => request.params.get('OFFSET') === '0').flush({
      status: 'SUCCESS', data: [], total: 10, page: 1, pageSize: 5,
    });

    catalog.invalidatePageCache();
    catalog.loadPage(1, 5).subscribe();
    http.expectOne((request) => request.params.get('OFFSET') === '0').flush({
      status: 'SUCCESS', data: [], total: 10, page: 1, pageSize: 5,
    });
  });

  it('accepts the live API envelope without pagination metadata and keeps next-page navigation available', () => {
    let response: PaginatedResponse<Product> | undefined;
    catalog.loadPage(1, 5).subscribe((page) => (response = page));
    http.expectOne((request) => request.params.get('OFFSET') === '0').flush({
      status: 'SUCCESS',
      message: 'Product details fetched successfully',
      data: [
        {
          PRODUCT_ID: 3,
          PRODUCT_NAME: 'Samsung Galaxy S25',
          PRODUCT_CODE_SKU: 'SKU0003',
          CATEGORY_ID: 1,
          BRAND_ID: 1,
          PRODUCT_DESCRIPTION: 'Samsung smartphone',
          SELLING_PRICE: '75000.00',
          PRICE: '80000.00',
          STOCK_QUANTITY: 100,
          IS_ACTIVE: 1,
        },
        {
          PRODUCT_ID: 4,
          PRODUCT_NAME: 'Wireless Mouse Updated',
          PRODUCT_CODE_SKU: 'SKU0004',
          CATEGORY_ID: 1,
          BRAND_ID: 1,
          PRODUCT_DESCRIPTION: 'Updated wireless optical mouse',
          SELLING_PRICE: '749.00',
          PRICE: '999.00',
          STOCK_QUANTITY: 90,
          IS_ACTIVE: 1,
        },
        {
          PRODUCT_ID: 5,
          PRODUCT_NAME: 'Wireless Mouse',
          PRODUCT_CODE_SKU: 'SKU0005',
          CATEGORY_ID: 3,
          BRAND_ID: 1,
          PRODUCT_DESCRIPTION: 'Wireless optical mouse',
          SELLING_PRICE: '799.00',
          PRICE: '999.00',
          STOCK_QUANTITY: 100,
          IS_ACTIVE: 1,
        },
        {
          PRODUCT_ID: 6,
          PRODUCT_NAME: 'laptop',
          PRODUCT_CODE_SKU: 'SKU0006',
          CATEGORY_ID: 3,
          BRAND_ID: 1,
          PRODUCT_DESCRIPTION: 'office laptop',
          SELLING_PRICE: '799.00',
          PRICE: '999.00',
          STOCK_QUANTITY: 100,
          IS_ACTIVE: 1,
        },
        {
          PRODUCT_ID: 10,
          PRODUCT_NAME: 'lenovo S25',
          PRODUCT_CODE_SKU: 'SKU0010',
          CATEGORY_ID: 1,
          BRAND_ID: 1,
          PRODUCT_DESCRIPTION: 'Samsung Smartphone',
          SELLING_PRICE: '75000.00',
          PRICE: '80000.00',
          STOCK_QUANTITY: 100,
          IS_ACTIVE: 1,
        },
      ],
    });

    expect(response).toMatchObject({
      items: [
        { id: '3', name: 'Samsung Galaxy S25', sku: 'SKU0003', brand: 'brand-1', isActive: true },
        { id: '4', name: 'Wireless Mouse Updated', sku: 'SKU0004', isActive: true },
        { id: '5', name: 'Wireless Mouse', sku: 'SKU0005', isActive: true },
        { id: '6', name: 'laptop', sku: 'SKU0006', isActive: true },
        { id: '10', name: 'lenovo S25', sku: 'SKU0010', isActive: true },
      ],
      page: 1,
      pageSize: 5,
      hasNext: true,
    });
    expect(response?.total).toBeUndefined();
    expect(response?.totalPages).toBeUndefined();
  });

  it('treats a successful empty response as an empty catalog', () => {
    catalog.load();
    http.expectOne((request) => request.url.endsWith('/products/get')).flush({
      status: 'SUCCESS',
      data: [],
    });

    expect(catalog.status()).toBe('success');
    expect(catalog.products()).toEqual([]);
    expect(catalog.error()).toBeNull();
  });

  it('exposes API and transport errors and allows retrying', () => {
    catalog.load();
    http.expectOne((request) => request.url.endsWith('/products/get')).flush(
      { message: 'Service unavailable' },
      { status: 503, statusText: 'Service Unavailable' },
    );

    expect(catalog.status()).toBe('error');
    expect(catalog.error()).toBe('Service unavailable');

    catalog.load();
    http.expectOne((request) => request.url.endsWith('/products/get')).flush({
      status: 'SUCCESS',
      data: [],
    });

    expect(catalog.status()).toBe('success');
    expect(catalog.error()).toBeNull();
  });

  it('reports malformed product records instead of treating them as an empty catalog', () => {
    catalog.load();
    http.expectOne((request) => request.url.endsWith('/products/get')).flush({
      status: 'SUCCESS',
      data: [{ PRODUCT_ID: 1, PRODUCT_NAME: 'Missing price' }],
    });

    expect(catalog.status()).toBe('error');
    expect(catalog.error()).toContain('missing or invalid required fields');
    expect(catalog.products()).toEqual([]);
  });

  // CHANGED (new): inactive products are delisted: storefront calls send STATUS=ACTIVE, Admin calls do not.
  describe('STATUS=ACTIVE on storefront requests', () => {
    const empty = { status: 'SUCCESS', data: [] };

    it('asks for active products only in the catalog, the Product View and the Products listing page', () => {
      catalog.load();
      http.expectOne('/api/products/get?STATUS=ACTIVE').flush(empty);

      catalog.loadProduct(16).subscribe();
      http.expectOne('/api/products/get?PRODUCT_ID=16&STATUS=ACTIVE').flush(empty);

      catalog.loadPage(2, 12, 3, 'ACTIVE').subscribe();
      http.expectOne('/api/products/get?PRODUCT_ID=-1&CATEGORY_ID=3&STATUS=ACTIVE&LIMIT=12&OFFSET=12').flush(empty);
    });

    it('keeps every status for the Admin page request and for the wishlist\'s product lookup', () => {
      catalog.loadPage(1, 12).subscribe();
      http.expectOne('/api/products/get?PRODUCT_ID=-1&LIMIT=12&OFFSET=0').flush(empty);

      // The wishlist and the cart need inactive products too, to show them as no longer available.
      catalog.loadProductOffer(3).subscribe();
      http.expectOne('/api/products/get?PRODUCT_ID=3').flush(empty);
    });
  });

  // CHANGED (new): the Product View gallery's own images, from products/get IMAGES (dev product 11's shape).
  describe('loadProduct gallery images', () => {
    const STORED = 'https://milex-bucket.s3.ap-south-1.amazonaws.com/products/11/images';
    const load = (row: Record<string, unknown>) => {
      let product: Product | null | undefined;
      catalog.loadProduct(11).subscribe((value) => (product = value));
      http.expectOne('/api/products/get?PRODUCT_ID=11&STATUS=ACTIVE').flush({
        status: true,
        data: [{ PRODUCT_ID: 11, PRODUCT_NAME: 'Earbuds', SELLING_PRICE: '1499.00', PRICE: '1999.00', STOCK_QUANTITY: 5, ...row }],
      });
      return product;
    };

    it('maps each IMAGES entry once, in order: an S3 key to sign, else its IMAGE_URL, else a legacy uploads path', () => {
      const product = load({
        PRODUCT_IMAGE: 'products/11/images/front.jpeg',
        VARIANTS: [{ VARIANT_ID: 9, SELLING_PRICE: '1599.00', STOCK_QUANTITY: 2, VARIANT_IMAGE: 'variants/blue.png' }],
        IMAGES: [
          { PRODUCT_IMAGE_ID: 1, IMAGE_PATH: 'products/11/images/front.jpeg', IMAGE_URL: `${STORED}/front.jpeg` },
          { PRODUCT_IMAGE_ID: 2, IMAGE_PATH: 'products/side.png', IMAGE_URL: null },
          { PRODUCT_IMAGE_ID: 3, IMAGE_PATH: 'products/11/images/front.jpeg', IMAGE_URL: `${STORED}/front.jpeg` },
          { PRODUCT_IMAGE_ID: 4, IMAGE_PATH: 'uploads/products/old.png', IMAGE_URL: '' },
          { PRODUCT_IMAGE_ID: 5, IMAGE_PATH: 'products/11/images/lost.jpeg', IMAGE_URL: null },
          { PRODUCT_IMAGE_ID: 6, IMAGE_PATH: null, IMAGE_URL: `${STORED}/back.jpeg` },
          'not an image record',
        ],
      });

      expect(product?.galleryImages).toEqual([
        { imageUrl: `${STORED}/front.jpeg`, imagePath: 'products/11/images/front.jpeg' },
        { imageKey: 'products/side.png' },
        { imagePath: 'uploads/products/old.png' },
        { imageUrl: `${STORED}/back.jpeg` },
      ]);
      // The product's own image and its listing image are as before; the variant's image is not a gallery image.
      expect(product?.imagePath).toBe('products/11/images/front.jpeg');
      expect(product?.imageKey).toBeUndefined();
      expect(product?.imageUrl).toBe(`${STORED}/front.jpeg`);
    });

    it('has no gallery images when IMAGES is empty or missing', () => {
      expect(load({ PRODUCT_IMAGE: 'products/9210.png', IMAGES: [] })?.galleryImages).toBeUndefined();
      expect(load({ PRODUCT_IMAGE: 'products/9210.png' })?.galleryImages).toBeUndefined();
    });
  });

  // CHANGED (new): the wishlist's product lookup (the response shape of products/get?PRODUCT_ID=3).
  describe('loadProductOffer', () => {
    const DELL = {
      PRODUCT_ID: 3, PRODUCT_NAME: 'Dell Inspiron 15', BRAND_ID: 4, PRODUCT_IMAGE: 'uploads/products/dell_inspiron15.png',
      SELLING_PRICE: '55000.00', PRICE: '60000.00', DISCOUNT: '5000.00', STOCK_QUANTITY: 30, SELLER_ID: 1,
      IS_ACTIVE: 'INACTIVE',
      VARIANTS: [
        { VARIANT_ID: 3, SELLING_PRICE: '55000.00', PRICE: '60000.00', DISCOUNT: '5000.00', STOCK_QUANTITY: 30 },
        { VARIANT_ID: 9, SELLING_PRICE: '52000.00', PRICE: '52000.00', DISCOUNT: '0.00', STOCK_QUANTITY: 30 },
        { VARIANT_ID: null, SELLING_PRICE: '1.00' },
      ],
    };

    it('returns an inactive product too, with the listing prices of the product and of its VARIANTS', () => {
      let offer: unknown;
      catalog.loadProductOffer(3).subscribe((result) => (offer = result));
      http.expectOne('/api/products/get?PRODUCT_ID=3').flush({ status: true, data: [DELL] });

      expect(offer).toMatchObject({
        product: {
          id: '3', name: 'Dell Inspiron 15', isActive: false,
          // The same prices and badge the product listing shows: round((60000 − 55000) ÷ 60000 × 100) = 8.
          price: 55000, originalPrice: 60000, discountLabel: '8% OFF',
        },
        variantPrices: [
          { variantId: '3', price: 55000, originalPrice: 60000, discountLabel: '8% OFF' },
          // PRICE not above SELLING_PRICE: the selling price only.
          { variantId: '9', price: 52000 },
        ],
      });
      expect((offer as { variantPrices: unknown[] }).variantPrices).toHaveLength(2);
    });

    it('returns null when the API has no row for the product, unlike an error response', () => {
      let offer: unknown = 'not set';
      catalog.loadProductOffer(3).subscribe((result) => (offer = result));
      http.expectOne('/api/products/get?PRODUCT_ID=3').flush({ status: true, data: [] });
      expect(offer).toBeNull();

      let error: unknown;
      catalog.loadProductOffer(3).subscribe({ error: (caught: unknown) => (error = caught) });
      http.expectOne('/api/products/get?PRODUCT_ID=3').flush({ status: false, message: 'Product lookup failed' });
      expect(error).toEqual(new Error('Product lookup failed'));
    });
  });
});

// CHANGED (new): the image Customer Orders and Order Details show for a product ordered without a variant.
describe('productDetailsImage', () => {
  const BUCKET = 'https://shiftfills.s3.ap-south-1.amazonaws.com';
  const MAIN = 'products/1/images/69794ba9-9068-49e5-80c5-a996c958b927.jpg';
  const SECOND = 'products/1/images/df6407b6-3403-47c2-909c-aa4cb8000d7c.webp';
  const product = (image: string | null, images: { path: string; url: string }[] = []): ProductDetails =>
    ({ PRODUCT_ID: 1, PRODUCT_NAME: 'samsung s23', PRODUCT_IMAGE: image, ...(images.length ? { IMAGES: images } : {}) }) as ProductDetails;

  it('shows the backend\'s own "products/<id>/images/<file>" path by its IMAGES URL, never as an app-relative path', () => {
    const details = product(MAIN, [{ path: SECOND, url: `${BUCKET}/${SECOND}` }, { path: MAIN, url: `${BUCKET}/${MAIN}` }]);
    expect(productDetailsImage(details)).toEqual({ imageUrl: `${BUCKET}/${MAIN}` });
  });

  it('keeps an S3 key as a key (signed through s3/images), and a full URL or an uploads path as its URL', () => {
    expect(productDetailsImage(product('products/866dea6f.png'))).toEqual({ imageKey: 'products/866dea6f.png' });
    expect(productDetailsImage(product(`${BUCKET}/${MAIN}`))).toEqual({ imageUrl: `${BUCKET}/${MAIN}` });
    expect(productDetailsImage(product('uploads/products/headset.png'))).toEqual({ imageUrl: '/uploads/products/headset.png' });
  });

  it('falls back to the first IMAGES URL (the listing image) when PRODUCT_IMAGE is empty or held by no entry', () => {
    const images = [{ path: SECOND, url: `${BUCKET}/${SECOND}` }];
    expect(productDetailsImage(product(null, images))).toEqual({ imageUrl: `${BUCKET}/${SECOND}` });
    expect(productDetailsImage(product(MAIN, images))).toEqual({ imageUrl: `${BUCKET}/${SECOND}` });
  });

  it('gives nothing to show, never a broken URL, without a usable image or without a product', () => {
    expect(productDetailsImage(product(null))).toEqual({});
    expect(productDetailsImage(product(MAIN))).toEqual({});
    expect(productDetailsImage(null)).toEqual({});
  });
});
