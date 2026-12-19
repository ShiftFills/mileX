// CHANGED: category lookups now expect '/all_category/get' (was '/category_management/get') and no longer check CATEGORY_ID=-1.
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { WritableSignal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { AuthService } from '@core/services/auth.service';
import { ToastService } from '@core/services/toast.service';
import { AllProducts } from './all-products';

// CHANGED (new): Variants dialog request and rows (the first row follows the sample API response).
function variantUrl(productId: number): string {
  return `/api/product_variant/get?PRODUCT_ID=${productId}&VARIANT_ID=-1&LIMIT=10&OFFSET=0`;
}

const PRODUCT_4_VARIANTS = {
  status: 'SUCCESS',
  message: 'Product variant details fetched successfully',
  data: [
    {
      VARIANT_ID: 25, VARIANT_NAME: 'Green product', SKU: 'SKU00025', BARCODE: null,
      SIZE: null, SIZE_NAME: null, COLOR: null, COLOUR_NAME: null, MATERIAL: null, MATERIAL_NAME: null,
      WEIGHT: null, PRICE: '6000.00', STOCK_QUANTITY: 67, VARIANT_IMAGE: 'Screenshot 2026-10-21 175522.png',
      PRODUCT_ID: 4, SELLER_ID: 49, SELLER_NAME: 'Arun Kumar', STATUS: 'ACTIVE',
    },
    {
      VARIANT_ID: 26, VARIANT_NAME: 'Black Leather', SKU: 'SKU00026', BARCODE: '8901234',
      SIZE: 2, SIZE_NAME: 'M', COLOR: 4, COLOUR_NAME: 'Black', MATERIAL: 3, MATERIAL_NAME: 'Leather',
      WEIGHT: '0.25', PRICE: '899.50', STOCK_QUANTITY: 0, VARIANT_IMAGE: null,
      PRODUCT_ID: 4, SELLER_ID: 49, SELLER_NAME: 'Arun Kumar', STATUS: 'INACTIVE',
    },
    {
      VARIANT_ID: 27, VARIANT_NAME: 'Another product variant', SKU: 'SKU00027', PRICE: '10.00',
      STOCK_QUANTITY: 1, PRODUCT_ID: 9, STATUS: 'ACTIVE',
    },
  ],
};

interface ProductRow {
  id: number;
  name: string;
  sku: string;
  category: string;
  brand: string;
  price: string;
  stock: number | null;
  status: 'Active' | 'Inactive' | 'Unknown';
  image: string;
  // CHANGED (new)
  categoryId?: number;
  subCategoryId?: number;
  brandId?: number;
}

interface ProductForm {
  name: string;
  sku: string;
  category: string;
  brand: string;
  price: string;
  stock: string;
  status: ProductRow['status'];
}

interface AllProductsHarness {
  products: WritableSignal<ProductRow[]>;
  visibleRows(): ProductRow[];
  loadStatus(): 'loading' | 'success' | 'error';
  loadError(): string | null;
  totalProducts(): number;
  page(): number;
  pageSize(): number;
  editingProduct(): ProductRow | null;
  editForm: WritableSignal<ProductForm | null>;
  editError(): string;
  openEdit(product: ProductRow): void;
  toggleActionMenu(id: number): void;
  openActionMenuId(): number | null;
  saveEdit(): void;
  closeEdit(): void;
  setQuery(event: Event): void;
  setCategory(event: Event): void;
  setBrand(event: Event): void;
  setStatus(status: 'All' | 'Active' | 'Inactive'): void;
  statusTab(): 'All' | 'Active' | 'Inactive';
  categoryLookup(): { status: string; options: { id: string; label: string }[]; error: string | null };
  brandLookup(): { status: string; options: { id: string; label: string }[]; error: string | null };
  retryCategoryLookup(): void;
  // CHANGED (new)
  deleteTarget(): ProductRow | null;
  deleting(): boolean;
}

const API_PRODUCTS = [
  {
    PRODUCT_ID: 3,
    PRODUCT_NAME: 'Samsung Galaxy S25',
    PRODUCT_CODE_SKU: 'SKU0003',
    CATEGORY_ID: 1,
    // CHANGED (new): products/get rows carry SUB_CATEGORY_ID (as the live API sends it).
    SUB_CATEGORY_ID: 5,
    BRAND_ID: 1,
    // CHANGED (new): the names products/get sends with the IDs (the table shows these).
    CATEGORY_NAME: 'Electronics',
    BRAND_NAME: 'Samsung',
    PRODUCT_DESCRIPTION: 'Samsung smartphone',
    SELLING_PRICE: '2500.00',
    PRICE: '3000.00',
    STOCK_QUANTITY: 100,
    IS_ACTIVE: 'ACTIVE',
    IMAGE_URL: 'https://example.test/galaxy.jpg',
  },
  {
    PRODUCT_ID: 4,
    PRODUCT_NAME: 'Wireless Mouse',
    PRODUCT_CODE_SKU: 'SKU0004',
    CATEGORY_ID: 2,
    SUB_CATEGORY_ID: 6,
    BRAND_ID: 2,
    SELLING_PRICE: '749.00',
    STOCK_QUANTITY: 0,
    IS_ACTIVE: 'INACTIVE',
    // CHANGED (new): a product with several variants whose names are only in VARIANTS.
    VARIANTS: [
      { VARIANT_ID: 41, SELLING_PRICE: '749.00', STOCK_QUANTITY: 0, CATEGORY_NAME: null, BRAND_NAME: '' },
      { VARIANT_ID: 42, SELLING_PRICE: '799.00', STOCK_QUANTITY: 0, CATEGORY_NAME: 'Home', BRAND_NAME: 'MileX' },
    ],
  },
];

function response(
  data: Record<string, unknown>[],
  totalRecords = data.length,
  currentPage = 1,
  limit = 5,
) {
  return {
    status: 'SUCCESS',
    message: 'Products fetched successfully',
    data,
    pagination: {
      totalRecords,
      currentPage,
      limit,
      totalPages: Math.ceil(totalRecords / limit),
    },
  };
}

/** Access token whose claims carry the given USER_ID (decoded by AuthService.userId()). */
function tokenFor(userId: number): string {
  return `header.${btoa(JSON.stringify({ USER_ID: userId })).replace(/=/g, '')}.signature`;
}

function selectEvent(value: string): Event {
  const select = document.createElement('select');
  const option = document.createElement('option');
  option.value = value;
  select.append(option);
  select.value = value;
  return { target: select } as unknown as Event;
}

function inputEvent(value: string): Event {
  const input = document.createElement('input');
  input.value = value;
  return { target: input } as unknown as Event;
}

describe('AllProducts', () => {
  let fixture: ComponentFixture<AllProducts>;
  let component: AllProductsHarness;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AllProducts],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    fixture = TestBed.createComponent(AllProducts);
    component = fixture.componentInstance as unknown as AllProductsHarness;
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  function loadLookups(): void {
    fixture.detectChanges();
    http.expectOne((req) =>
      req.url.endsWith('/all_category/get') &&
      req.method === 'GET',
    ).flush({
      status: 'SUCCESS',
      data: [
        { CATEGORY_ID: 1, CATEGORY_NAME: 'Electronics' },
        { CATEGORY_ID: 2, CATEGORY_NAME: 'Home' },
      ],
    });
    http.expectOne((req) =>
      req.url.endsWith('/brand_management/get') &&
      req.method === 'GET' &&
      req.params.get('BRAND_ID') === '-1' &&
      req.params.get('CATEGORY_ID') === null &&
      req.params.get('SUB_CATEGORY_ID') === null,
    ).flush({
      status: 'SUCCESS',
      data: [
        { BRAND_ID: 1, BRAND_NAME: 'Samsung' },
        { BRAND_ID: 2, BRAND_NAME: 'MileX' },
      ],
    });
    fixture.detectChanges();
  }

  /** The text of one column's cells, row by row (the column found by its header). */
  // CHANGED (new)
  function columnCells(label: string): string[] {
    const root = fixture.nativeElement as HTMLElement;
    const clean = (element: Element | undefined): string => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const index = Array.from(root.querySelectorAll('.products-table-wrap thead th'), (th) => clean(th)).indexOf(label);
    expect(index).toBeGreaterThan(-1);
    return Array.from(root.querySelectorAll('.products-table-wrap tbody tr'), (row) => clean(row.querySelectorAll('td')[index]));
  }

  function loadFirstPage(total = 12): void {
    loadLookups();
    // CHANGED: the Admin request carries CATEGORY_ID/BRAND_ID (-1 = all) and starts on the Active products
    // (STATUS=ACTIVE; the Admin's All tab is STATUS=-1).
    const request = http.expectOne((req) =>
      req.url.endsWith('/products/get') &&
      req.method === 'GET' &&
      req.params.get('PRODUCT_ID') === '-1' &&
      req.params.get('CATEGORY_ID') === '-1' &&
      req.params.get('BRAND_ID') === '-1' &&
      req.params.get('SELLER_ID') === null &&
      req.params.get('STATUS') === 'ACTIVE' &&
      req.params.get('LIMIT') === '5' &&
      req.params.get('OFFSET') === '0',
    );
    request.flush(response(API_PRODUCTS, total));
    fixture.detectChanges();
  }

  // CHANGED (new): the global search (GET search) and the typing debounce (300 ms).
  /** The search API's answer: these PRODUCTS (and a CATEGORIES record, which this screen must not show). */
  function searchAnswer(ids: number[]) {
    return {
      status: 'SUCCESS',
      userType: 'ADMIN',
      data: {
        PRODUCTS: ids.map((id) => ({ MODULE: 'PRODUCTS', RECORD_ID: id, TITLE: `Product ${id}` })),
        CATEGORIES: [{ MODULE: 'CATEGORIES', RECORD_ID: 3, TITLE: 'Mouse pads' }],
      },
    };
  }

  async function pause(): Promise<void> {
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 350));
    fixture.detectChanges();
  }

  /** The products/get read of one product the search found (Admin: no SELLER_ID; Active is STATUS=ACTIVE, All -1). */
  function productById(id: number, status: string | null = 'ACTIVE') {
    return http.expectOne((req) =>
      req.url.endsWith('/products/get') &&
      req.params.get('PRODUCT_ID') === String(id) &&
      req.params.get('CATEGORY_ID') === '-1' &&
      req.params.get('BRAND_ID') === '-1' &&
      req.params.get('SELLER_ID') === null &&
      req.params.get('STATUS') === status &&
      req.params.get('LIMIT') === '1' &&
      req.params.get('OFFSET') === '0',
    );
  }

  const text = (): string => (fixture.nativeElement as HTMLElement).textContent?.replace(/\s+/g, ' ') ?? '';

  // CHANGED (new): the search is the global search API's PRODUCTS (it searched the loaded page in the browser).
  describe('search', () => {
    it('shows every matching product, each read by its PRODUCT_ID with the filters, and never the page\'s others', async () => {
      loadFirstPage();
      component.setQuery(inputEvent('mouse'));
      await pause();

      http.expectOne('/api/search?search=mouse').flush(searchAnswer([4, 30]));
      fixture.detectChanges();
      productById(4).flush(response([{ ...API_PRODUCTS[1], IS_ACTIVE: 'ACTIVE' }], 1, 1, 1));
      // Product 30 is not in the Active filter: no row.
      productById(30).flush(response([], 0, 1, 1));
      fixture.detectChanges();

      expect(component.visibleRows().map((row) => row.id)).toEqual([4]);
      expect(component.visibleRows()[0]).toEqual(expect.objectContaining({ name: 'Wireless Mouse', stock: 0, status: 'Active' }));
      expect(text()).toContain('Showing 1–1 of 1 products');
      expect(text()).not.toContain('Samsung Galaxy S25');
    });

    it('searches again with the new filters when a filter changes', async () => {
      loadFirstPage();
      component.setQuery(inputEvent('mouse'));
      await pause();
      http.expectOne('/api/search?search=mouse').flush(searchAnswer([4]));
      fixture.detectChanges();
      productById(4).flush(response([{ ...API_PRODUCTS[1], IS_ACTIVE: 'ACTIVE' }], 1, 1, 1));
      fixture.detectChanges();

      component.setStatus('Inactive');
      await pause();
      http.expectOne((req) => req.url.endsWith('/products/get') && req.params.get('PRODUCT_ID') === '-1')
        .flush(response([API_PRODUCTS[1]], 1));
      // The kept search answer is reused; the product is read again with STATUS=INACTIVE.
      http.expectNone((req) => req.url.endsWith('/search'));
      productById(4, 'INACTIVE').flush(response([API_PRODUCTS[1]], 1, 1, 1));
      fixture.detectChanges();
      expect(component.visibleRows().map((row) => row.status)).toEqual(['Inactive']);
    });

    it('shows "No products found" without reading any product when PRODUCTS is empty, and the page again once cleared', async () => {
      loadFirstPage();
      component.setQuery(inputEvent('zzz'));
      await pause();
      http.expectOne('/api/search?search=zzz').flush(searchAnswer([]));
      fixture.detectChanges();

      http.expectNone((req) => req.url.endsWith('/products/get'));
      expect(component.visibleRows()).toEqual([]);
      expect(text()).toContain('No products found for “zzz”.');

      component.setQuery(inputEvent(''));
      await pause();
      http.expectNone((req) => req.url.endsWith('/products/get') || req.url.endsWith('/search'));
      expect(component.visibleRows().map((row) => row.id)).toEqual([3, 4]);
      expect(text()).toContain('of 12 products');
    });

    it('shows a failed search with Try again', async () => {
      loadFirstPage();
      component.setQuery(inputEvent('mouse'));
      await pause();
      http.expectOne('/api/search?search=mouse').flush('', { status: 503, statusText: 'Unavailable' });
      fixture.detectChanges();
      expect(text()).toContain('Products could not be searched. (HTTP 503)');

      (Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button'))
        .find((button) => button.textContent?.includes('Try again')) as HTMLButtonElement).click();
      fixture.detectChanges();
      http.expectOne('/api/search?search=mouse').flush(searchAnswer([]));
      fixture.detectChanges();
      expect(text()).toContain('No products found for “mouse”.');
    });
  });

  /** Status tab labels with whitespace collapsed, e.g. "All Products (12)". */
  function tabLabels(): (string | undefined)[] {
    return Array.from(
      fixture.nativeElement.querySelectorAll('.product-tabs button') as NodeListOf<HTMLButtonElement>,
      (tab) => tab.textContent?.replace(/\s+/g, ' ').trim(),
    );
  }

  // CHANGED (new): Seller login lists only the logged-in seller's products with the same table and controls.
  describe('for a Seller login', () => {
    beforeEach(() => {
      TestBed.inject(AuthService).setSession(
        { id: '60', email: '', firstName: 'Seller', lastName: '', userType: 'SELLER' },
        tokenFor(60),
      );
    });

    afterEach(() => TestBed.inject(AuthService).clearSession());

    /** The seller record lookup that turns the logged-in USER_ID into its SELLER_ID. */
    function resolveSeller(sellerId = 44): void {
      http.expectOne((req) =>
        req.url.endsWith('/seller_onboarding/get') && req.params.get('USER_ID') === '60',
      ).flush({
        STATUS: 'SUCCESS',
        DATA: [{ USER_ID: 60, SELLER_ID: sellerId, SELLER_STATUS: 'ACTIVE' }],
      });
    }

    // CHANGED: the Seller request is the Admin request plus SELLER_ID.
    // CHANGED: STATUS defaults to ACTIVE (the Seller's first tab); pass `status: null` for no STATUS ("All").
    function expectSellerPage(
      sellerId: number,
      limit: number,
      offset: number,
      filters: { category?: string; brand?: string; status?: string | null } = {},
    ) {
      return http.expectOne((req) =>
        req.url.endsWith('/products/get') &&
        req.method === 'GET' &&
        req.params.get('PRODUCT_ID') === '-1' &&
        req.params.get('CATEGORY_ID') === (filters.category ?? '-1') &&
        req.params.get('BRAND_ID') === (filters.brand ?? '-1') &&
        req.params.get('SELLER_ID') === String(sellerId) &&
        req.params.get('STATUS') === (filters.status === undefined ? 'ACTIVE' : filters.status) &&
        req.params.get('LIMIT') === String(limit) &&
        req.params.get('OFFSET') === String(offset),
      );
    }

    it('requests only the logged-in seller\'s products by SELLER_ID and shows them in the table', () => {
      loadLookups();
      resolveSeller(44);
      const request = expectSellerPage(44, 5, 0);
      // CHANGED: STATUS=ACTIVE is sent with the Seller's first request.
      expect(request.request.urlWithParams).toBe(
        '/api/products/get?PRODUCT_ID=-1&CATEGORY_ID=-1&BRAND_ID=-1&SELLER_ID=44&STATUS=ACTIVE&LIMIT=5&OFFSET=0',
      );
      request.flush(response(API_PRODUCTS, 7));
      fixture.detectChanges();

      expect(component.loadStatus()).toBe('success');
      expect(component.visibleRows().map((row) => row.id)).toEqual([3, 4]);
      expect(fixture.nativeElement.textContent).toContain('of 7 products');
      // CHANGED (new): the same Category and Brand names as for an Admin.
      expect(columnCells('Category')).toEqual(['Electronics', 'Home']);
      expect(columnCells('Brand')).toEqual(['Samsung', 'MileX']);
    });

    // CHANGED (new): the Seller starts on the Active tab; the other tabs still work.
    it('starts on the Active tab with STATUS=ACTIVE and still lets the seller switch to All', () => {
      loadLookups();
      resolveSeller(44);
      expectSellerPage(44, 5, 0).flush(response([API_PRODUCTS[0]], 1));
      fixture.detectChanges();

      expect(tabLabels()).toEqual(['All Products', 'Active (1)', 'Inactive']);
      expect(fixture.nativeElement.querySelector('.product-tabs button.is-active')?.textContent).toContain('Active');
      expect(component.visibleRows().map((row) => row.status)).toEqual(['Active']);

      component.setStatus('All');
      fixture.detectChanges();
      expectSellerPage(44, 5, 0, { status: null }).flush(response(API_PRODUCTS, 2));
      fixture.detectChanges();
      expect(component.visibleRows().map((row) => row.id)).toEqual([3, 4]);
    });

    // CHANGED (new): Delete is an Admin action; the Seller's row menu is unchanged (Edit only).
    // CHANGED: a Seller gets Delete too (the user's requirement, 2026-12-12), the same menu as an Admin's.
    it('shows Edit and Delete in a seller\'s row menu', () => {
      loadLookups();
      resolveSeller(44);
      expectSellerPage(44, 5, 0).flush(response(API_PRODUCTS, 2));
      fixture.detectChanges();

      (fixture.nativeElement.querySelector('.more-actions') as HTMLButtonElement).click();
      fixture.detectChanges();
      const items = Array.from(
        fixture.nativeElement.querySelectorAll('.product-action-menu button') as NodeListOf<HTMLButtonElement>,
        (item) => item.textContent?.trim(),
      );
      expect(items).toEqual(['Edit', 'Delete']);
    });

    // CHANGED (new): the Seller's Delete asks first, sends the same products/delete as an Admin's (the row's own IDs),
    // then reads the seller's own page again.
    it('lets a seller delete a product after the confirmation, then reads the seller\'s page again', () => {
      const toast = TestBed.inject(ToastService);
      const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
      const popup = (): HTMLElement | null => root().querySelector('.product-delete-dialog');
      const popupButton = (label: string): HTMLButtonElement =>
        Array.from(popup()!.querySelectorAll('.product-edit-actions app-button button') as NodeListOf<HTMLButtonElement>)
          .find((button) => button.textContent?.replace(/\s+/g, ' ').trim() === label)!;
      const deleteRequests = () => http.match((req) => req.url.endsWith('/products/delete'));
      loadLookups();
      resolveSeller(44);
      expectSellerPage(44, 5, 0).flush(response(API_PRODUCTS, 2));
      fixture.detectChanges();

      (root().querySelectorAll('.more-actions')[1] as HTMLButtonElement).click();
      fixture.detectChanges();
      (root().querySelector('.product-action-menu__delete') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(popup()?.textContent).toContain('Are you sure you want to delete “Wireless Mouse”?');
      expect(deleteRequests()).toEqual([]);

      popupButton('Delete').click();
      fixture.detectChanges();
      const [request, ...others] = deleteRequests();
      expect(others).toEqual([]);
      expect(request!.request.method).toBe('DELETE');
      expect(request!.request.body).toEqual({ PRODUCT_ID: 4, CATEGORY_ID: 2, SUB_CATEGORY_ID: 6, BRAND_ID: 2 });

      request!.flush(JSON.stringify({ status: true, message: 'Product deleted successfully' }));
      fixture.detectChanges();
      expect(toast.current()).toEqual({ type: 'success', message: 'Product deleted successfully' });
      expect(popup()).toBeNull();
      expect(component.visibleRows().map((row) => row.id)).toEqual([3]);

      expectSellerPage(44, 5, 0).flush(response([API_PRODUCTS[0]], 1));
      fixture.detectChanges();
      expect(component.visibleRows().map((row) => row.id)).toEqual([3]);
      toast.dismiss();
    });

    it('uses whichever SELLER_ID the logged-in seller resolves to', () => {
      loadLookups();
      resolveSeller(57);
      expectSellerPage(57, 5, 0).flush(response([], 0));
      fixture.detectChanges();

      expect(component.loadStatus()).toBe('success');
    });

    it('paginates and changes page size with the same SELLER_ID, resolving the seller only once', () => {
      loadLookups();
      resolveSeller(44);
      expectSellerPage(44, 5, 0).flush(response(API_PRODUCTS, 12));
      fixture.detectChanges();

      (fixture.nativeElement.querySelector(
        '.pagination__nav button[aria-label="Next page"]',
      ) as HTMLButtonElement).click();
      fixture.detectChanges();
      expectSellerPage(44, 5, 5).flush(response([API_PRODUCTS[0]], 12, 2, 5));
      fixture.detectChanges();
      expect(component.page()).toBe(2);
      expect(fixture.nativeElement.textContent).toContain('Showing 6–10 of 12 products');

      const select = fixture.nativeElement.querySelector('#admin-product-page-size') as HTMLSelectElement;
      select.value = '10';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      fixture.detectChanges();
      expectSellerPage(44, 10, 0).flush(response(API_PRODUCTS, 12, 1, 10));
      fixture.detectChanges();

      expect(component.pageSize()).toBe(10);
      expect(fixture.nativeElement.textContent).toContain('Showing 1–10 of 12 products');
      // The seller lookup is cached for the session, so no second seller_onboarding request is made.
      http.expectNone((req) => req.url.endsWith('/seller_onboarding/get'));
    });

    // CHANGED: category, brand and status go to the API with SELLER_ID (the search is the global search API, below).
    it('sends the category, brand and status filters with SELLER_ID', () => {
      loadLookups();
      resolveSeller(44);
      expectSellerPage(44, 5, 0).flush(response(API_PRODUCTS, 2));
      fixture.detectChanges();

      component.setCategory(selectEvent('2'));
      component.setBrand(selectEvent('2'));
      component.setStatus('Active');
      fixture.detectChanges();
      expectSellerPage(44, 5, 0, { category: '2', brand: '2', status: 'ACTIVE' })
        .flush(response([{ ...API_PRODUCTS[1], IS_ACTIVE: 'ACTIVE' }], 1));
      fixture.detectChanges();

      expect(component.visibleRows().map((row) => row.id)).toEqual([4]);
      expect(tabLabels()).toEqual(['All Products', 'Active (1)', 'Inactive']);
      http.expectNone((req) => req.url.endsWith('/seller_onboarding/get'));
    });

    // CHANGED (new): a Seller's search shows only their own products: each match is read with SELLER_ID.
    it('searches with the global search API and reads each match with the seller\'s SELLER_ID', async () => {
      loadLookups();
      resolveSeller(44);
      expectSellerPage(44, 5, 0).flush(response(API_PRODUCTS, 2));
      fixture.detectChanges();

      component.setQuery(inputEvent('mouse'));
      await pause();
      http.expectOne('/api/search?search=mouse').flush(searchAnswer([4, 30]));
      fixture.detectChanges();
      const byId = (id: number) => (req: { url: string; params: { get(name: string): string | null } }) =>
        req.url.endsWith('/products/get') && req.params.get('PRODUCT_ID') === String(id);
      const four = http.expectOne(byId(4));
      expect(four.request.urlWithParams).toBe(
        '/api/products/get?PRODUCT_ID=4&CATEGORY_ID=-1&BRAND_ID=-1&SELLER_ID=44&STATUS=ACTIVE&LIMIT=1&OFFSET=0',
      );
      four.flush(response([{ ...API_PRODUCTS[1], IS_ACTIVE: 'ACTIVE' }], 1, 1, 1));
      // Product 30 is another seller's: the API answers no row for this SELLER_ID.
      http.expectOne(byId(30)).flush(response([], 0, 1, 1));
      fixture.detectChanges();

      expect(component.visibleRows().map((row) => row.id)).toEqual([4]);
    });

    it('shows an error and loads no products when the user has no seller account', () => {
      loadLookups();
      http.expectOne((req) => req.url.endsWith('/seller_onboarding/get')).flush({
        STATUS: 'SUCCESS',
        DATA: [],
      });
      fixture.detectChanges();

      expect(component.loadStatus()).toBe('error');
      expect(component.loadError()).toBe('The authenticated user does not have a valid seller account.');
      expect(component.visibleRows()).toEqual([]);
      http.expectNone((req) => req.url.endsWith('/products/get'));
    });
  });

  it('calls the paginated products API and maps actual API rows into the table', () => {
    loadFirstPage();

    // CHANGED: Admin keeps the full catalog request and never resolves a seller.
    http.expectNone((req) => req.url.endsWith('/seller_onboarding/get'));
    expect(component.loadStatus()).toBe('success');
    expect(component.totalProducts()).toBe(12);
    expect(component.visibleRows()).toEqual([
      {
        id: 3,
        name: 'Samsung Galaxy S25',
        sku: 'SKU0003',
        // CHANGED: CATEGORY_NAME and BRAND_NAME (they were the ID slugs "category-1" and "brand-1").
        category: 'Electronics',
        brand: 'Samsung',
        price: '₹2,500',
        stock: 100,
        status: 'Active',
        image: 'https://example.test/galaxy.jpg',
        // CHANGED (new): the IDs Delete sends.
        categoryId: 1,
        subCategoryId: 5,
        brandId: 1,
      },
      {
        id: 4,
        name: 'Wireless Mouse',
        sku: 'SKU0004',
        // CHANGED: from its VARIANTS (the first variant with a name).
        category: 'Home',
        brand: 'MileX',
        price: '₹749',
        stock: 0,
        status: 'Inactive',
        image: './images/latest-gadgets.svg',
        categoryId: 2,
        subCategoryId: 6,
        brandId: 2,
      },
    ]);

    const rows = fixture.nativeElement.querySelectorAll('.products-table-wrap tbody tr');
    expect(rows.length).toBe(2);
    expect(fixture.nativeElement.textContent).toContain('Samsung Galaxy S25');
    expect(fixture.nativeElement.textContent).not.toContain('Wireless Earbuds');
    expect(fixture.nativeElement.textContent).toContain('of 12 products');
    // CHANGED (new): the Category and Brand columns show the names.
    expect(columnCells('Category')).toEqual(['Electronics', 'Home']);
    expect(columnCells('Brand')).toEqual(['Samsung', 'MileX']);
  });

  // CHANGED (new): never an ID ("category-7", "brand-9") or "Unknown" for a product without names.
  it('shows "—" for a missing category or brand name, never the ID', () => {
    loadLookups();
    http.expectOne((req) => req.url.endsWith('/products/get')).flush(response([
      { ...API_PRODUCTS[0], PRODUCT_ID: 7, CATEGORY_ID: 7, BRAND_ID: 9, CATEGORY_NAME: null, BRAND_NAME: '  ' },
      {
        ...API_PRODUCTS[0], PRODUCT_ID: 8, CATEGORY_ID: 7, BRAND_ID: 9, CATEGORY_NAME: undefined, BRAND_NAME: 'Apple',
        VARIANTS: [{ VARIANT_ID: 81, SELLING_PRICE: '10.00', CATEGORY_NAME: null }],
      },
    ]));
    fixture.detectChanges();

    expect(columnCells('Category')).toEqual(['—', '—']);
    expect(columnCells('Brand')).toEqual(['—', 'Apple']);
    const tableText = (fixture.nativeElement as HTMLElement).querySelector('.products-table-wrap tbody')?.textContent ?? '';
    expect(tableText).not.toMatch(/category-|brand-|Unknown/);
    // The IDs Delete sends are unchanged.
    expect(component.visibleRows().map(({ categoryId, brandId }) => ({ categoryId, brandId }))).toEqual([
      { categoryId: 7, brandId: 9 },
      { categoryId: 7, brandId: 9 },
    ]);
  });

  // CHANGED (new): Admin's first request is exactly the expected Admin API, with the Active status.
  // CHANGED: the Admin listing API's All tab is STATUS=-1 (it sent no STATUS); Active stays STATUS=ACTIVE.
  it('starts an Admin on the Active tab with STATUS=ACTIVE, and sends STATUS=-1 for All', () => {
    loadLookups();
    const request = http.expectOne((req) => req.url.endsWith('/products/get'));
    expect(request.request.urlWithParams).toBe(
      '/api/products/get?PRODUCT_ID=-1&CATEGORY_ID=-1&BRAND_ID=-1&STATUS=ACTIVE&LIMIT=5&OFFSET=0',
    );
    request.flush(response([API_PRODUCTS[0]], 12));
    fixture.detectChanges();

    const selectedTab = fixture.nativeElement.querySelector('.product-tabs button[aria-selected="true"]') as HTMLButtonElement;
    expect(selectedTab.textContent?.replace(/\s+/g, ' ').trim()).toBe('Active (12)');
    expect((fixture.nativeElement.querySelector('#admin-product-status') as HTMLSelectElement).value).toBe('Active');
    expect(tabLabels()).toEqual(['All Products', 'Active (12)', 'Inactive']);

    // "All" sends STATUS=-1 (every status).
    component.setStatus('All');
    fixture.detectChanges();
    const allRequest = http.expectOne((req) => req.url.endsWith('/products/get'));
    expect(allRequest.request.urlWithParams).toBe(
      '/api/products/get?PRODUCT_ID=-1&CATEGORY_ID=-1&BRAND_ID=-1&STATUS=-1&LIMIT=5&OFFSET=0',
    );
    allRequest.flush(response(API_PRODUCTS, 20));
    fixture.detectChanges();
    expect(tabLabels()).toEqual(['All Products (20)', 'Active (1 on page)', 'Inactive (1 on page)']);
  });

  // CHANGED: category, brand and status are sent to the products API; search still filters the loaded page.
  it('loads category and brand filter options and sends the selected filters to the products API', () => {
    loadFirstPage();
    expect(tabLabels()).toEqual(['All Products', 'Active (12)', 'Inactive']);

    const categorySelect = fixture.nativeElement.querySelector('#admin-product-category') as HTMLSelectElement;
    const brandSelect = fixture.nativeElement.querySelector('#admin-product-brand') as HTMLSelectElement;
    expect(Array.from(categorySelect.options).map((option) => [option.value, option.textContent?.trim()])).toEqual([
      ['', 'All Categories'],
      ['1', 'Electronics'],
      ['2', 'Home'],
    ]);
    expect(Array.from(brandSelect.options).map((option) => [option.value, option.textContent?.trim()])).toEqual([
      ['', 'All Brands'],
      ['1', 'Samsung'],
      ['2', 'MileX'],
    ]);

    component.setCategory(selectEvent('2'));
    component.setBrand(selectEvent('2'));
    component.setStatus('Inactive');
    fixture.detectChanges();

    const request = http.expectOne((req) => req.url.endsWith('/products/get'));
    expect(request.request.urlWithParams).toBe(
      '/api/products/get?PRODUCT_ID=-1&CATEGORY_ID=2&BRAND_ID=2&STATUS=INACTIVE&LIMIT=5&OFFSET=0',
    );
    request.flush(response([API_PRODUCTS[1]], 1));
    fixture.detectChanges();

    expect(component.visibleRows().map((row) => row.id)).toEqual([4]);
    expect(tabLabels()).toEqual(['All Products', 'Active', 'Inactive (1)']);
    expect(fixture.nativeElement.textContent).toContain('Showing 1–1 of 1 products');

    component.setCategory(selectEvent(''));
    component.setBrand(selectEvent(''));
    component.setStatus('Active');
    fixture.detectChanges();
    // CHANGED: back to the first request (all categories and brands, STATUS=ACTIVE), asked of the API again (it used
    // to come from the page kept earlier, with no call).
    const again = http.expectOne((req) => req.url.endsWith('/products/get'));
    expect(again.request.urlWithParams).toBe(
      '/api/products/get?PRODUCT_ID=-1&CATEGORY_ID=-1&BRAND_ID=-1&STATUS=ACTIVE&LIMIT=5&OFFSET=0',
    );
    again.flush(response(API_PRODUCTS, 12));
    fixture.detectChanges();
    expect(component.totalProducts()).toBe(12);
  });

  // CHANGED (new): a filter change is a new API result set, so paging and the remembered total restart.
  it('restarts at page 1 for a new filter and does not reuse the previous filter\'s total', () => {
    loadFirstPage(12);
    (fixture.nativeElement.querySelector(
      '.pagination__nav button[aria-label="Next page"]',
    ) as HTMLButtonElement).click();
    fixture.detectChanges();
    http.expectOne((req) => req.params.get('OFFSET') === '5').flush(response([API_PRODUCTS[0]], 12, 2, 5));
    fixture.detectChanges();
    expect(component.page()).toBe(2);

    component.setStatus('Inactive');
    fixture.detectChanges();
    expect(component.page()).toBe(1);
    // A full page without pagination metadata: the total for the Inactive filter is not known yet.
    const inactivePage = Array.from({ length: 5 }, (_, index) => ({
      ...API_PRODUCTS[1],
      PRODUCT_ID: 40 + index,
      PRODUCT_NAME: `Inactive product ${index + 1}`,
    }));
    http.expectOne((req) =>
      req.params.get('STATUS') === 'INACTIVE' && req.params.get('LIMIT') === '5' && req.params.get('OFFSET') === '0',
    ).flush({ status: 'SUCCESS', data: inactivePage });
    fixture.detectChanges();

    expect(component.visibleRows()).toHaveLength(5);
    expect(component.totalProducts()).toBeUndefined();
    expect(tabLabels()).toEqual(['All Products', 'Active', 'Inactive (total unavailable)']);
    expect(fixture.nativeElement.textContent).not.toContain('of 12 products');
    expect(fixture.nativeElement.querySelector('.pagination__nav button[aria-label="Next page"]')).toBeTruthy();
  });

  // CHANGED (new): the Admin listing API. Active products are STATUS=ACTIVE, Inactive products STATUS=INACTIVE and All
  // products STATUS=-1, each LIMIT=5 with the page's OFFSET (a Seller's listing keeps ACTIVE / INACTIVE and sends no
  // STATUS for All: see "Seller product listing").
  describe('Admin All, Active and Inactive listings', () => {
    /** The listing's products/get page for this STATUS and OFFSET (Admin: no SELLER_ID), with any other params. */
    const listingPage = (status: string, offset: number, params: Record<string, string> = {}) =>
      http.expectOne((req) =>
        req.url.endsWith('/products/get') &&
        req.params.get('PRODUCT_ID') === '-1' &&
        req.params.get('SELLER_ID') === null &&
        req.params.get('STATUS') === status &&
        req.params.get('LIMIT') === '5' &&
        req.params.get('OFFSET') === String(offset) &&
        Object.entries(params).every(([key, value]) => req.params.get(key) === value),
      );
    const rowsOf = (base: Record<string, unknown>, firstId: number, count: number) =>
      Array.from({ length: count }, (_, index) => ({
        ...base, PRODUCT_ID: firstId + index, PRODUCT_NAME: `Product ${firstId + index}`,
      }));
    /** Active and inactive products in turn (Active first), as the All listing returns them. */
    const mixedRows = (firstId: number, count: number) =>
      Array.from({ length: count }, (_, index) => ({
        ...API_PRODUCTS[index % 2], PRODUCT_ID: firstId + index, PRODUCT_NAME: `Product ${firstId + index}`,
      }));
    const nextPage = (): void => {
      (fixture.nativeElement.querySelector('.pagination__nav button[aria-label="Next page"]') as HTMLButtonElement).click();
      fixture.detectChanges();
    };
    const badges = (): (string | undefined)[] =>
      Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll('.products-table-wrap tbody app-badge'),
        (badge) => badge.textContent?.trim(),
      );
    const clickTryAgain = (): void => {
      (Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button'))
        .find((button) => button.textContent?.includes('Try again')) as HTMLButtonElement).click();
      fixture.detectChanges();
    };

    it('pages Active (STATUS=ACTIVE), Inactive (STATUS=INACTIVE) and All (STATUS=-1), 5 a page, each with its own count and status', () => {
      loadLookups();
      listingPage('ACTIVE', 0).flush(response(rowsOf(API_PRODUCTS[0], 10, 5), 7));
      fixture.detectChanges();
      expect(component.visibleRows()).toHaveLength(5);
      expect(badges()).toEqual(['Active', 'Active', 'Active', 'Active', 'Active']);
      expect(tabLabels()).toEqual(['All Products', 'Active (7)', 'Inactive']);
      expect(text()).toContain('Showing 1–5 of 7 products');

      nextPage();
      listingPage('ACTIVE', 5).flush(response(rowsOf(API_PRODUCTS[0], 15, 2), 7, 2, 5));
      fixture.detectChanges();
      expect(component.visibleRows().map((row) => row.id)).toEqual([15, 16]);
      expect(text()).toContain('Showing 6–7 of 7 products');

      // Switching to Inactive starts again at page 1 with the Inactive API.
      component.setStatus('Inactive');
      fixture.detectChanges();
      expect(component.page()).toBe(1);
      listingPage('INACTIVE', 0).flush(response(rowsOf(API_PRODUCTS[1], 40, 5), 6));
      fixture.detectChanges();
      expect(badges()).toEqual(['Inactive', 'Inactive', 'Inactive', 'Inactive', 'Inactive']);
      expect(tabLabels()).toEqual(['All Products', 'Active', 'Inactive (6)']);
      expect(text()).toContain('Showing 1–5 of 6 products');
      expect(text()).not.toContain('of 7 products');

      nextPage();
      listingPage('INACTIVE', 5).flush(response(rowsOf(API_PRODUCTS[1], 45, 1), 6, 2, 5));
      fixture.detectChanges();
      expect(component.visibleRows().map((row) => row.id)).toEqual([45]);
      expect(text()).toContain('Showing 6–6 of 6 products');

      // All: every status (STATUS=-1), from page 1, each row with its own status.
      component.setStatus('All');
      fixture.detectChanges();
      expect(component.page()).toBe(1);
      listingPage('-1', 0).flush(response(mixedRows(60, 5), 13));
      fixture.detectChanges();
      expect(badges()).toEqual(['Active', 'Inactive', 'Active', 'Inactive', 'Active']);
      expect(tabLabels()).toEqual(['All Products (13)', 'Active (3 on page)', 'Inactive (2 on page)']);
      expect(text()).toContain('Showing 1–5 of 13 products');
      expect(text()).not.toContain('of 6 products');

      nextPage();
      listingPage('-1', 5).flush(response(mixedRows(65, 5), 13, 2, 5));
      fixture.detectChanges();
      expect(component.visibleRows().map((row) => row.id)).toEqual([65, 66, 67, 68, 69]);
      expect(text()).toContain('Showing 6–10 of 13 products');

      // And back to Active, page 1: asked of the API again (STATUS=ACTIVE), so a product activated meanwhile shows.
      component.setStatus('Active');
      fixture.detectChanges();
      expect(component.page()).toBe(1);
      expect(text()).toContain('Loading products from API');
      listingPage('ACTIVE', 0).flush(response(rowsOf(API_PRODUCTS[0], 10, 5), 8));
      fixture.detectChanges();
      expect(component.visibleRows().map((row) => row.id)).toEqual([10, 11, 12, 13, 14]);
      expect(tabLabels()).toEqual(['All Products', 'Active (8)', 'Inactive']);

      // Every switch calls the API, also back to a page and a tab read before.
      component.setStatus('Inactive');
      fixture.detectChanges();
      listingPage('INACTIVE', 0).flush(response(rowsOf(API_PRODUCTS[1], 40, 5), 6));
      fixture.detectChanges();
      expect(tabLabels()).toEqual(['All Products', 'Active', 'Inactive (6)']);
      nextPage();
      listingPage('INACTIVE', 5).flush(response(rowsOf(API_PRODUCTS[1], 45, 1), 6, 2, 5));
      fixture.detectChanges();
      expect(component.visibleRows().map((row) => row.id)).toEqual([45]);
    });

    it('calls the API on every switch between All, Active and Inactive, as fast as the user clicks', () => {
      loadLookups();
      listingPage('ACTIVE', 0).flush(response(rowsOf(API_PRODUCTS[0], 10, 2), 2));
      fixture.detectChanges();
      for (let round = 0; round < 3; round++) {
        component.setStatus('Inactive');
        fixture.detectChanges();
        listingPage('INACTIVE', 0).flush(response(rowsOf(API_PRODUCTS[1], 40, 1), 1));
        fixture.detectChanges();
        expect(badges()).toEqual(['Inactive']);
        component.setStatus('All');
        fixture.detectChanges();
        listingPage('-1', 0).flush(response(mixedRows(60, 3), 3));
        fixture.detectChanges();
        expect(badges()).toEqual(['Active', 'Inactive', 'Active']);
        component.setStatus('Active');
        fixture.detectChanges();
        listingPage('ACTIVE', 0).flush(response(rowsOf(API_PRODUCTS[0], 10, 2), 2));
        fixture.detectChanges();
        expect(badges()).toEqual(['Active', 'Active']);
      }

      // A switch before the previous answer arrived: only the latest tab's answer is shown.
      component.setStatus('Inactive');
      fixture.detectChanges();
      const inactive = listingPage('INACTIVE', 0);
      component.setStatus('All');
      fixture.detectChanges();
      expect(inactive.cancelled).toBe(true);
      const all = listingPage('-1', 0);
      component.setStatus('Active');
      fixture.detectChanges();
      expect(all.cancelled).toBe(true);
      listingPage('ACTIVE', 0).flush(response(rowsOf(API_PRODUCTS[0], 10, 2), 2));
      fixture.detectChanges();
      expect(component.statusTab()).toBe('Active');
      expect(badges()).toEqual(['Active', 'Active']);
    });

    it('sends the category and brand filters with STATUS=ACTIVE, STATUS=INACTIVE and STATUS=-1', () => {
      loadLookups();
      listingPage('ACTIVE', 0, { CATEGORY_ID: '-1', BRAND_ID: '-1' }).flush(response(API_PRODUCTS, 2));
      fixture.detectChanges();

      component.setCategory(selectEvent('1'));
      component.setBrand(selectEvent('1'));
      fixture.detectChanges();
      listingPage('ACTIVE', 0, { CATEGORY_ID: '1', BRAND_ID: '1' }).flush(response([API_PRODUCTS[0]], 1));
      fixture.detectChanges();
      expect(component.visibleRows().map((row) => row.id)).toEqual([3]);

      component.setStatus('Inactive');
      fixture.detectChanges();
      listingPage('INACTIVE', 0, { CATEGORY_ID: '1', BRAND_ID: '1' }).flush(response([], 0));
      fixture.detectChanges();
      expect(component.visibleRows()).toEqual([]);

      component.setStatus('All');
      fixture.detectChanges();
      listingPage('-1', 0, { CATEGORY_ID: '1', BRAND_ID: '1' }).flush(response([API_PRODUCTS[0]], 1));
      fixture.detectChanges();
      expect(component.visibleRows().map((row) => row.id)).toEqual([3]);

      component.setBrand(selectEvent('2'));
      fixture.detectChanges();
      listingPage('-1', 0, { CATEGORY_ID: '1', BRAND_ID: '2' }).flush(response([API_PRODUCTS[1]], 1));
      fixture.detectChanges();
      expect(component.visibleRows().map((row) => row.id)).toEqual([4]);
    });

    it('shows each status\'s own empty state, and an error whose Try again asks the same API again', () => {
      loadLookups();
      listingPage('ACTIVE', 0).flush(response([], 0));
      fixture.detectChanges();
      expect(text()).toContain('No active products match these filters.');

      component.setStatus('Inactive');
      fixture.detectChanges();
      expect(text()).toContain('Loading products from API');
      listingPage('INACTIVE', 0).flush({ status: 'ERROR', message: 'Products service unavailable' });
      fixture.detectChanges();
      expect(component.loadStatus()).toBe('error');
      expect(text()).toContain('Products service unavailable');

      clickTryAgain();
      listingPage('INACTIVE', 0).flush(response([], 0));
      fixture.detectChanges();
      expect(component.loadStatus()).toBe('success');
      expect(text()).toContain('No inactive products match these filters.');

      component.setStatus('All');
      fixture.detectChanges();
      expect(text()).toContain('Loading products from API');
      listingPage('-1', 0).flush({ status: 'ERROR', message: 'Products service unavailable' });
      fixture.detectChanges();
      expect(component.loadStatus()).toBe('error');

      clickTryAgain();
      listingPage('-1', 0).flush(response([], 0));
      fixture.detectChanges();
      expect(component.loadStatus()).toBe('success');
      expect(text()).toContain('No products match these filters.');
      expect(tabLabels()).toEqual(['All Products (0)', 'Active (0 on page)', 'Inactive (0 on page)']);
    });
  });

  it('shows lookup loading, error, and empty states and allows retrying a failed lookup', () => {
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Loading categories');
    expect(fixture.nativeElement.textContent).toContain('Loading brands');

    http.expectOne((req) => req.url.endsWith('/all_category/get')).flush({
      status: 'ERROR',
      message: 'Category service unavailable',
    });
    http.expectOne((req) => req.url.endsWith('/brand_management/get')).flush({
      status: 'SUCCESS',
      data: [],
    });
    http.expectOne((req) =>
      req.url.endsWith('/products/get') && req.params.get('LIMIT') === '5',
    ).flush(response([], 0));
    fixture.detectChanges();

    expect(component.categoryLookup()).toMatchObject({
      status: 'error',
      error: 'Category service unavailable',
    });
    expect(component.brandLookup()).toMatchObject({ status: 'success', options: [] });
    expect(fixture.nativeElement.textContent).toContain('Categories could not be loaded');
    expect(fixture.nativeElement.textContent).toContain('No brands available');

    component.retryCategoryLookup();
    http.expectOne((req) => req.url.endsWith('/all_category/get')).flush({
      status: 'SUCCESS',
      data: [{ CATEGORY_ID: 1, CATEGORY_NAME: 'Electronics' }],
    });
    fixture.detectChanges();

    expect(component.categoryLookup()).toMatchObject({
      status: 'success',
      options: [{ id: '1', label: 'Electronics' }],
    });
  });

  it('requests the next server page and updates the total/range from response metadata', async () => {
    loadFirstPage(12);
    const next = fixture.nativeElement.querySelector(
      '.pagination__nav button[aria-label="Next page"]',
    ) as HTMLButtonElement;
    next.click();
    fixture.detectChanges();

    const request = http.expectOne((req) =>
      req.url.endsWith('/products/get') &&
      req.params.get('LIMIT') === '5' &&
      req.params.get('OFFSET') === '5',
    );
    expect(component.loadStatus()).toBe('loading');
    request.flush(response([API_PRODUCTS[0]], 11, 2, 5));
    fixture.detectChanges();

    expect(component.page()).toBe(2);
    expect(component.visibleRows()[0].id).toBe(3);
    expect(fixture.nativeElement.textContent).toContain('Showing 6–10 of 11 products');
  });

  it('returns to page 1 from page 2 using cached API rows without another request', () => {
    loadFirstPage(12);

    const next = fixture.nativeElement.querySelector(
      '.pagination__nav button[aria-label="Next page"]',
    ) as HTMLButtonElement;
    next.click();
    fixture.detectChanges();

    http.expectOne((req) =>
      req.url.endsWith('/products/get') &&
      req.params.get('LIMIT') === '5' &&
      req.params.get('OFFSET') === '5',
    ).flush(response([{
      ...API_PRODUCTS[0],
      PRODUCT_ID: 8,
      PRODUCT_NAME: 'Page two product',
    }], 12, 2, 5));
    fixture.detectChanges();
    expect(component.visibleRows().map((row) => row.name)).toEqual(['Page two product']);

    const firstPage = fixture.nativeElement.querySelector(
      '.pagination__nav button[aria-current="page"]',
    ) as HTMLButtonElement;
    expect(firstPage.textContent?.trim()).toBe('2');
    const pageButtons = Array.from(
      fixture.nativeElement.querySelectorAll('.pagination__nav button'),
    ) as HTMLButtonElement[];
    const pageOne = pageButtons.find((button) => button.textContent?.trim() === '1');
    pageOne?.click();
    fixture.detectChanges();

    expect(component.page()).toBe(1);
    expect(component.visibleRows().map((row) => row.id)).toEqual([3, 4]);

    (fixture.nativeElement.querySelector(
      '.pagination__nav button[aria-label="Next page"]',
    ) as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(component.page()).toBe(2);
    (fixture.nativeElement.querySelector(
      '.pagination__nav button[aria-label="Previous page"]',
    ) as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(component.page()).toBe(1);
    expect(component.visibleRows().map((row) => row.id)).toEqual([3, 4]);
    http.expectNone((req) =>
      req.url.endsWith('/products/get') &&
      req.params.get('LIMIT') === '5' &&
      req.params.get('OFFSET') === '0',
    );
  });

  it('keeps Previous and page 1 accessible when page 2 contains records but the API total is stale', () => {
    loadFirstPage(12);
    (fixture.nativeElement.querySelector(
      '.pagination__nav button[aria-label="Next page"]',
    ) as HTMLButtonElement).click();
    fixture.detectChanges();

    http.expectOne((req) =>
      req.url.endsWith('/products/get') &&
      req.params.get('LIMIT') === '5' &&
      req.params.get('OFFSET') === '5',
    ).flush(response([{
      ...API_PRODUCTS[0],
      PRODUCT_ID: 8,
      PRODUCT_NAME: 'Page two product',
    }], 5, 2, 5));
    fixture.detectChanges();

    expect(component.page()).toBe(2);
    expect(component.visibleRows().map((row) => row.name)).toEqual(['Page two product']);
    const previous = fixture.nativeElement.querySelector(
      '.pagination__nav button[aria-label="Previous page"]',
    ) as HTMLButtonElement;
    const buttons = Array.from(
      fixture.nativeElement.querySelectorAll('.pagination__nav button'),
    ) as HTMLButtonElement[];
    const pageOne = buttons.find((button) => button.textContent?.trim() === '1');
    expect(previous.disabled).toBe(false);
    expect(pageOne).toBeTruthy();

    previous.click();
    fixture.detectChanges();
    expect(component.page()).toBe(1);
    expect(component.visibleRows().map((row) => row.id)).toEqual([3, 4]);
  });

  it('changes page size by requesting the first page with the selected LIMIT', () => {
    loadFirstPage();
    const select = fixture.nativeElement.querySelector('#admin-product-page-size') as HTMLSelectElement;
    select.value = '10';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    fixture.detectChanges();

    const request = http.expectOne((req) =>
      req.url.endsWith('/products/get') &&
      req.params.get('LIMIT') === '10' &&
      req.params.get('OFFSET') === '0',
    );
    request.flush(response(API_PRODUCTS, 12, 1, 10));
    fixture.detectChanges();

    expect(component.pageSize()).toBe(10);
    expect(component.totalProducts()).toBe(12);
    expect(fixture.nativeElement.textContent).toContain('Showing 1–10 of 12 products');
  });

  it('displays the live five-row response and infers the final total when the API omits metadata', () => {
    const fullPage = Array.from({ length: 5 }, (_, index) => ({
      PRODUCT_ID: 30 + index,
      PRODUCT_NAME: `Live API product ${index + 1}`,
      PRODUCT_CODE_SKU: `LIVE-${index + 1}`,
      CATEGORY_ID: 1,
      BRAND_ID: 1,
      SELLING_PRICE: '100.00',
      STOCK_QUANTITY: 10,
      IS_ACTIVE: 1,
    }));

    loadLookups();
    http.expectOne((req) =>
      req.url.endsWith('/products/get') &&
      req.params.get('LIMIT') === '5' &&
      req.params.get('OFFSET') === '0',
    ).flush({
      status: 'SUCCESS',
      message: 'Product details fetched successfully',
      data: fullPage,
    });
    fixture.detectChanges();

    expect(component.visibleRows().map((row) => row.name)).toEqual([
      'Live API product 1',
      'Live API product 2',
      'Live API product 3',
      'Live API product 4',
      'Live API product 5',
    ]);
    expect(fixture.nativeElement.textContent).not.toContain('Wireless Earbuds');
    expect(fixture.nativeElement.textContent).toContain('Showing 1–5 products on this page');

    (fixture.nativeElement.querySelector(
      '.pagination__nav button[aria-label="Next page"]',
    ) as HTMLButtonElement).click();
    fixture.detectChanges();
    http.expectOne((req) =>
      req.url.endsWith('/products/get') &&
      req.params.get('LIMIT') === '5' &&
      req.params.get('OFFSET') === '5',
    ).flush({ status: 'SUCCESS', message: 'Product details fetched successfully', data: [] });
    fixture.detectChanges();

    expect(component.page()).toBe(1);
    expect(component.totalProducts()).toBe(5);
    expect(component.visibleRows().map((row) => row.name)).toEqual([
      'Live API product 1',
      'Live API product 2',
      'Live API product 3',
      'Live API product 4',
      'Live API product 5',
    ]);
    expect(fixture.nativeElement.textContent).toContain('Showing 1–5 of 5 products');
    expect(fixture.nativeElement.textContent).toContain(
      'Page 2 has no products. Showing page 1, the last available page.',
    );
  });

  it('keeps API errors visible and never restores demo rows', () => {
    loadLookups();
    http.expectOne((req) =>
      req.url.endsWith('/products/get') &&
      req.params.get('LIMIT') === '5' &&
      req.params.get('OFFSET') === '0',
    ).flush({ status: 'ERROR', message: 'Products service unavailable' });
    fixture.detectChanges();

    expect(component.loadStatus()).toBe('error');
    expect(component.loadError()).toBe('Products service unavailable');
    expect(component.visibleRows()).toEqual([]);
    expect(fixture.nativeElement.textContent).toContain('Products service unavailable');
    expect(fixture.nativeElement.textContent).not.toContain('Wireless Earbuds');
  });

  it('opens an edit draft prefilled with the selected API product and saves only that row', () => {
    loadFirstPage();
    const [selected, untouched] = component.visibleRows();
    component.toggleActionMenu(selected.id);
    component.openEdit(selected);

    expect(component.editingProduct()?.id).toBe(selected.id);
    expect(component.editForm()).toEqual({
      name: selected.name,
      sku: selected.sku,
      category: selected.category,
      brand: selected.brand,
      price: '2500',
      stock: String(selected.stock),
      status: selected.status,
    });

    component.editForm.update((form) => form ? {
      ...form,
      name: 'Edited Galaxy',
      price: '2999',
      stock: '75',
      status: 'Inactive',
    } : form);
    component.saveEdit();

    expect(component.products().find((product) => product.id === selected.id)).toMatchObject({
      name: 'Edited Galaxy',
      price: '₹2,999',
      stock: 75,
      status: 'Inactive',
    });
    expect(component.products().find((product) => product.id === untouched.id)).toEqual(untouched);
    expect(component.editingProduct()).toBeNull();
  });

  it('cancels without changing API rows and rejects invalid edit data', () => {
    loadFirstPage();
    const selected = component.visibleRows()[0];
    const original = component.products().find((product) => product.id === selected.id);

    component.openEdit(selected);
    component.editForm.update((form) => form ? { ...form, name: 'Unsaved name' } : form);
    component.closeEdit();
    expect(component.products().find((product) => product.id === selected.id)).toEqual(original);

    component.openEdit(selected);
    component.editForm.update((form) => form ? { ...form, stock: '-1' } : form);
    component.saveEdit();
    expect(component.editError()).toBeTruthy();
    expect(component.editingProduct()?.id).toBe(selected.id);
    expect(component.products().find((product) => product.id === selected.id)).toEqual(original);
  });

  it('closes the action menu for outside clicks', () => {
    loadFirstPage();
    const product = component.visibleRows()[0];
    const trigger = fixture.nativeElement.querySelector('.more-actions') as HTMLButtonElement;
    trigger.click();
    fixture.detectChanges();
    expect(component.openActionMenuId()).toBe(product.id);

    const menu = fixture.nativeElement.querySelector('.product-action-menu') as HTMLDivElement;
    menu.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    fixture.detectChanges();
    expect(component.openActionMenuId()).toBe(product.id);

    fixture.nativeElement.querySelector('h1').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    fixture.detectChanges();
    expect(component.openActionMenuId()).toBeNull();
  });

  // CHANGED (new): the menu now holds Edit and Delete, so it is placed on screen (the table's scroll box clipped it).
  it('places the row menu on screen next to its ⋮ button, with Edit and Delete, and closes it on scroll', () => {
    loadFirstPage();
    (fixture.nativeElement.querySelector('.more-actions') as HTMLButtonElement).click();
    fixture.detectChanges();

    const menu = fixture.nativeElement.querySelector('.product-action-menu') as HTMLElement;
    expect(menu.classList.contains('is-placed')).toBe(true);
    // No room above the button (jsdom reports it at the top of the screen): it opens below.
    expect(menu.classList.contains('opens-above')).toBe(false);
    expect(menu.style.top).toBe('3px');
    expect(Array.from(menu.querySelectorAll('button'), (item) => item.textContent?.trim())).toEqual(['Edit', 'Delete']);

    window.dispatchEvent(new Event('scroll'));
    fixture.detectChanges();
    expect(component.openActionMenuId()).toBeNull();
    expect(fixture.nativeElement.querySelector('.product-action-menu')).toBeNull();
  });

  // CHANGED (new): Delete in a row's menu: confirmation popup, then products/delete (DELETE) with the row's own IDs.
  describe('Delete', () => {
    let toast: ToastService;
    const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
    const popup = (): HTMLElement | null => root().querySelector('.product-delete-dialog');
    const clean = (element: Element | null | undefined): string => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const popupButton = (label: string): HTMLButtonElement =>
      Array.from(popup()!.querySelectorAll('.product-edit-actions app-button button') as NodeListOf<HTMLButtonElement>)
        .find((button) => clean(button) === label || (label === 'Delete' && clean(button) === 'Deleting…'))!;
    const deleteRequests = () => http.match((req) => req.url.endsWith('/products/delete'));
    /** The products/get page read the listing makes (the first page unless `offset` says otherwise). */
    const pageRead = (offset = 0) => http.expectOne((req) =>
      req.url.endsWith('/products/get') && req.params.get('PRODUCT_ID') === '-1' &&
      req.params.get('LIMIT') === '5' && req.params.get('OFFSET') === String(offset),
    );

    /** Opens the ⋮ menu of the table row at `rowIndex` and clicks its Delete. */
    function clickDelete(rowIndex: number): void {
      (root().querySelectorAll('.more-actions')[rowIndex] as HTMLButtonElement).click();
      fixture.detectChanges();
      (root().querySelector('.product-action-menu__delete') as HTMLButtonElement).click();
      fixture.detectChanges();
    }

    beforeEach(() => {
      toast = TestBed.inject(ToastService);
    });

    afterEach(() => toast.dismiss());

    it('asks first and sends nothing when the admin cancels, closes with × or clicks the backdrop', () => {
      loadFirstPage();
      clickDelete(1);

      expect(popup()?.getAttribute('role')).toBe('alertdialog');
      expect(clean(popup()?.querySelector('h2'))).toBe('Delete Product');
      expect(clean(popup())).toContain('Are you sure you want to delete “Wireless Mouse”?');
      expect(clean(popup()?.querySelector('.product-delete-summary'))).toContain('SKU: SKU0004');
      expect(root().querySelector('.product-action-menu')).toBeNull();

      popupButton('Cancel').click();
      fixture.detectChanges();
      expect(popup()).toBeNull();

      clickDelete(1);
      (popup()!.querySelector('.product-edit-close') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(popup()).toBeNull();

      clickDelete(1);
      (root().querySelector('.dialog-backdrop') as HTMLElement).click();
      fixture.detectChanges();
      expect(popup()).toBeNull();

      expect(deleteRequests()).toEqual([]);
      expect(component.visibleRows().map((row) => row.id)).toEqual([3, 4]);
    });

    // CHANGED: DELETE with a JSON body (was POST).
    it('DELETEs with the row\'s own PRODUCT_ID, CATEGORY_ID, SUB_CATEGORY_ID and BRAND_ID once, then removes and refreshes', () => {
      loadFirstPage();
      clickDelete(1);
      popupButton('Delete').click();
      fixture.detectChanges();

      // One request, with the spinner on Delete; nothing else can be sent or closed meanwhile.
      const [request, ...others] = deleteRequests();
      expect(others).toEqual([]);
      expect(request!.request.method).toBe('DELETE');
      expect(request!.request.urlWithParams).toBe('/api/products/delete');
      expect(request!.request.body).toEqual({ PRODUCT_ID: 4, CATEGORY_ID: 2, SUB_CATEGORY_ID: 6, BRAND_ID: 2 });
      const busy = popupButton('Delete');
      expect(clean(busy)).toBe('Deleting…');
      expect(busy.disabled).toBe(true);
      expect(busy.getAttribute('aria-busy')).toBe('true');
      expect(popupButton('Cancel').disabled).toBe(true);
      busy.click();
      (root().querySelector('.dialog-backdrop') as HTMLElement).click();
      fixture.detectChanges();
      expect(deleteRequests()).toEqual([]);
      expect(popup()).not.toBeNull();

      request!.flush(JSON.stringify({ status: true, message: 'Product deleted successfully' }));
      fixture.detectChanges();

      expect(toast.current()).toEqual({ type: 'success', message: 'Product deleted successfully' });
      expect(popup()).toBeNull();
      // Off the table at once, with the table kept on screen while the page is read again.
      expect(component.visibleRows().map((row) => row.id)).toEqual([3]);
      expect(component.loadStatus()).toBe('success');
      expect(text()).not.toContain('Loading products from API');

      const refresh = pageRead();
      expect(refresh.request.urlWithParams).toBe(
        '/api/products/get?PRODUCT_ID=-1&CATEGORY_ID=-1&BRAND_ID=-1&STATUS=ACTIVE&LIMIT=5&OFFSET=0',
      );
      refresh.flush(response([API_PRODUCTS[0]], 11));
      fixture.detectChanges();
      expect(component.visibleRows().map((row) => row.id)).toEqual([3]);
      expect(text()).toContain('of 11 products');
    });

    it('keeps the product and the popup open with the API\'s reason when the delete fails', () => {
      loadFirstPage();
      clickDelete(0);
      popupButton('Delete').click();
      fixture.detectChanges();

      deleteRequests()[0]!.flush(JSON.stringify({ status: false, message: 'Product is linked to orders' }));
      fixture.detectChanges();

      expect(toast.current()).toEqual({ type: 'error', message: 'Product is linked to orders' });
      expect(clean(popup()?.querySelector('[role="alert"]'))).toBe('Product is linked to orders');
      expect(clean(popupButton('Delete'))).toBe('Delete');
      expect(popupButton('Delete').disabled).toBe(false);
      expect(component.visibleRows().map((row) => row.id)).toEqual([3, 4]);
      http.expectNone((req) => req.url.endsWith('/products/get'));

      // Try again from the same popup.
      popupButton('Delete').click();
      fixture.detectChanges();
      deleteRequests()[0]!.flush('', { status: 404, statusText: 'Not Found' });
      fixture.detectChanges();
      expect(toast.current()?.message).toBe('The request failed (HTTP 404).');
    });

    it('shows a short message, not an HTML error page, when the server answers with one', () => {
      loadFirstPage();
      clickDelete(0);
      popupButton('Delete').click();
      fixture.detectChanges();

      deleteRequests()[0]!.flush(
        '<!DOCTYPE html><html><body><pre>Cannot DELETE /api/products/delete</pre></body></html>',
        { status: 404, statusText: 'Not Found' },
      );
      fixture.detectChanges();

      expect(clean(popup()?.querySelector('[role="alert"]'))).toBe('The product could not be deleted. (HTTP 404)');
    });

    it('sends nothing when the product has no subcategory ID, and says so', () => {
      loadLookups();
      pageRead().flush(response([API_PRODUCTS[0], { ...API_PRODUCTS[1], SUB_CATEGORY_ID: null }], 2));
      fixture.detectChanges();

      clickDelete(1);
      popupButton('Delete').click();
      fixture.detectChanges();

      expect(deleteRequests()).toEqual([]);
      expect(clean(popup()?.querySelector('[role="alert"]')))
        .toBe('This product has no valid subcategory ID, so it cannot be deleted.');
      expect(component.deleting()).toBe(false);
    });

    it('goes back a page when the last product of a later page was deleted', () => {
      loadFirstPage(6);
      (root().querySelector('.pagination__nav button[aria-label="Next page"]') as HTMLButtonElement).click();
      fixture.detectChanges();
      pageRead(5).flush(response([{ ...API_PRODUCTS[0], PRODUCT_ID: 8, PRODUCT_NAME: 'Last one' }], 6, 2, 5));
      fixture.detectChanges();

      clickDelete(0);
      popupButton('Delete').click();
      fixture.detectChanges();
      const [request] = deleteRequests();
      expect(request!.request.body).toEqual({ PRODUCT_ID: 8, CATEGORY_ID: 1, SUB_CATEGORY_ID: 5, BRAND_ID: 1 });
      request!.flush(JSON.stringify({ status: 'SUCCESS' }));
      fixture.detectChanges();

      // A bare status: the default sentence is shown.
      expect(toast.current()).toEqual({ type: 'success', message: 'Product deleted successfully.' });
      expect(component.page()).toBe(1);
      // Page 1 is read again (the cached copy was dropped by the delete).
      pageRead(0).flush(response(API_PRODUCTS, 5));
      fixture.detectChanges();
      expect(component.visibleRows().map((row) => row.id)).toEqual([3, 4]);
      expect(text()).not.toContain('has no products');
    });

    it('reads a search on screen again, so the deleted product leaves the search results too', async () => {
      loadFirstPage();
      component.setQuery(inputEvent('mouse'));
      await pause();
      http.expectOne('/api/search?search=mouse').flush(searchAnswer([4]));
      fixture.detectChanges();
      productById(4).flush(response([{ ...API_PRODUCTS[1], IS_ACTIVE: 'ACTIVE' }], 1, 1, 1));
      fixture.detectChanges();
      expect(component.visibleRows().map((row) => row.id)).toEqual([4]);

      clickDelete(0);
      popupButton('Delete').click();
      fixture.detectChanges();
      deleteRequests()[0]!.flush('Product deleted successfully');
      fixture.detectChanges();

      // The search answer is not reused (it still lists product 4), and product 4 is read again: no row now.
      http.expectOne('/api/search?search=mouse').flush(searchAnswer([4]));
      fixture.detectChanges();
      productById(4).flush(response([], 0, 1, 1));
      pageRead().flush(response([API_PRODUCTS[0]], 1));
      fixture.detectChanges();
      expect(component.visibleRows()).toEqual([]);
      expect(text()).toContain('No products found for “mouse”.');
    });
  });

  // CHANGED (new): the row's Variant button shows that product's variants in a dialog.
  describe('Variants dialog', () => {
    const dialog = (): HTMLElement | null => fixture.nativeElement.querySelector('.product-variants-dialog');
    const text = (element: Element | null | undefined): string =>
      (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const texts = (selector: string): string[] =>
      Array.from(dialog()?.querySelectorAll(selector) ?? [], (element) => text(element));

    /** Clicks the Variant button of the table row at `rowIndex` (row 0 = product 3, row 1 = product 4). */
    function clickVariant(rowIndex: number): void {
      const buttons = fixture.nativeElement.querySelectorAll('.product-row-actions app-button button') as NodeListOf<HTMLButtonElement>;
      buttons[rowIndex]!.click();
      fixture.detectChanges();
    }

    it('loads only the clicked row\'s variants by its PRODUCT_ID and shows the useful details', () => {
      loadFirstPage();
      clickVariant(1);

      expect(text(dialog()?.querySelector('h2'))).toBe('Product Variants');
      expect(text(dialog()?.querySelector('[role="status"]'))).toContain('Loading variants');
      http.expectOne(variantUrl(4)).flush(PRODUCT_4_VARIANTS);
      fixture.detectChanges();

      expect(text(dialog()?.querySelector('.product-edit-heading p'))).toBe('Wireless Mouse · 2 variants');
      expect(texts('.variant-item__name')).toEqual(['Green product', 'Black Leather']);
      expect(texts('.variant-item__sku')).toEqual(['SKU: SKU00025', 'SKU: SKU00026']);
      expect(texts('.variant-item__price')).toEqual(['₹6,000', '₹899.5']);
      expect(texts('.variant-item__stock')).toEqual(['Stock: 67', 'Out of stock']);
      expect(texts('.variant-item app-badge')).toEqual(['Active', 'Inactive']);
      // Size, colour and material only when available (the numeric SIZE / COLOR / MATERIAL IDs are not shown).
      const items = Array.from(dialog()!.querySelectorAll('.variant-item'));
      expect(items[0]!.querySelector('.variant-item__options')).toBeNull();
      expect(Array.from(items[1]!.querySelectorAll('.variant-item__options li'), (li) => text(li)))
        .toEqual(['Colour: Black', 'Size: M', 'Material: Leather']);
      // Seller and other internal fields are not displayed.
      expect(text(dialog())).not.toContain('Arun Kumar');
      expect(text(dialog())).not.toContain('8901234');

      const images = Array.from(dialog()!.querySelectorAll('.variant-item__image') as NodeListOf<HTMLImageElement>);
      expect(images[0]!.getAttribute('src')).toBe('/uploads/Screenshot%202026-10-21%20175522.png');
      expect(images[1]!.getAttribute('src')).toBe('./images/latest-gadgets.svg');
      images[0]!.dispatchEvent(new Event('error'));
      fixture.detectChanges();
      expect(images[0]!.getAttribute('src')).toBe('./images/latest-gadgets.svg');
    });

    it('reuses loaded variants when reopened, loads another product separately, and shows the empty state', () => {
      loadFirstPage();
      clickVariant(1);
      http.expectOne(variantUrl(4)).flush(PRODUCT_4_VARIANTS);
      fixture.detectChanges();

      (dialog()!.querySelector('.product-edit-close') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(dialog()).toBeNull();

      clickVariant(1);
      http.expectNone((request) => request.url.endsWith('/product_variant/get'));
      expect(texts('.variant-item__name')).toEqual(['Green product', 'Black Leather']);

      (fixture.nativeElement.querySelector('.dialog-backdrop') as HTMLElement).click();
      fixture.detectChanges();
      expect(dialog()).toBeNull();

      clickVariant(0);
      http.expectOne(variantUrl(3)).flush({ status: 'SUCCESS', message: 'No variants', data: [] });
      fixture.detectChanges();
      expect(text(dialog()?.querySelector('.variant-empty'))).toBe('This product has no variants yet.');
      expect(text(dialog()?.querySelector('.product-edit-heading p'))).toBe('Samsung Galaxy S25 · 0 variants');
    });

    it('shows the API error and retries the same product', () => {
      loadFirstPage();
      clickVariant(0);
      http.expectOne(variantUrl(3)).flush(
        { status: 'FAILED', message: 'Variants are unavailable.' },
        { status: 500, statusText: 'Server Error' },
      );
      fixture.detectChanges();
      expect(text(dialog()?.querySelector('[role="alert"]'))).toContain('Variants are unavailable.');

      (dialog()!.querySelector('[role="alert"] app-button button') as HTMLButtonElement).click();
      fixture.detectChanges();
      http.expectOne(variantUrl(3)).flush({
        status: 'SUCCESS',
        data: [{ VARIANT_ID: 30, VARIANT_NAME: 'Blue', SKU: 'SKU00030', PRICE: '2500.00', STOCK_QUANTITY: 4, PRODUCT_ID: 3, STATUS: 'ACTIVE' }],
      });
      fixture.detectChanges();
      expect(texts('.variant-item__name')).toEqual(['Blue']);
    });

    it('keeps the link to the Variants management page', () => {
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
      loadFirstPage();
      clickVariant(0);
      http.expectOne(variantUrl(3)).flush({ status: 'SUCCESS', data: [] });
      fixture.detectChanges();

      const manage = Array.from(dialog()!.querySelectorAll('.product-edit-actions app-button button') as NodeListOf<HTMLButtonElement>)
        .find((button) => text(button) === 'Manage Variants');
      manage!.click();
      expect(navigate).toHaveBeenCalledWith('/admin/products/variants');
    });
  });

  // CHANGED (new): Edit selected opens Edit Products with the ticked products (several products at once).
  describe('Edit selected', () => {
    const editSelected = () => [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.products-heading__actions button')]
      .find((button) => button.textContent?.includes('Edit selected'));
    const tick = (name: string) => {
      const box = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(`input[aria-label="Select ${name}"]`);
      box!.click();
      fixture.detectChanges();
    };

    it('appears once products are ticked, and opens Edit Products with their IDs and names', () => {
      loadFirstPage();
      expect(editSelected()).toBeUndefined();
      tick('Wireless Mouse');
      tick('Samsung Galaxy S25');
      expect(editSelected()?.textContent?.trim()).toBe('Edit selected (2)');
      expect(editSelected()?.getAttribute('aria-label')).toBe('Edit the 2 selected products');

      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      editSelected()!.click();
      expect(navigate).toHaveBeenCalledWith(['/admin/products/edit'], {
        queryParams: { ids: '4,3' },
        state: { productNames: { '4': 'Wireless Mouse', '3': 'Samsung Galaxy S25' } },
      });

      tick('Wireless Mouse');
      tick('Samsung Galaxy S25');
      expect(editSelected()).toBeUndefined();
    });

    it('opens at most 10 products at once', () => {
      loadFirstPage();
      const showError = vi.spyOn(TestBed.inject(ToastService), 'showError');
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      const listing = component as unknown as { toggleSelected(id: number, checked: boolean): void };
      for (let id = 1; id <= 11; id++) listing.toggleSelected(id, true);
      fixture.detectChanges();
      editSelected()!.click();

      expect(navigate).not.toHaveBeenCalled();
      expect(showError).toHaveBeenCalledWith('Select up to 10 products to edit at once (11 are selected).');
    });
  });

  // CHANGED: products whose PRODUCT_IMAGE is an S3 key ("<folder>/<file name>") show their own image from
  // s3/images/<image key>; rows without a usable image show a neutral placeholder, not the catalog's stock photo.
  describe('S3 product images', () => {
    const SIGNED = (key: string, version = 1) =>
      `https://bucket.s3.ap-south-1.amazonaws.com/${key}?X-Amz-Signature=sig${version}`;
    const signedResponse = (key: string, version = 1) => ({
      success: true, folderName: key.split('/')[0], fileName: key.split('/')[1], imageKey: key,
      imageUrl: SIGNED(key, version), expiresIn: 3600,
    });
    // CHANGED: the key from the live data (product 22) and the response shape of s3/images/<image key>.
    const GALAXY_KEY = 'images/galaxy.png';
    const LENOVO_KEY = 'products/eaccde8a263beb0d630e83a3407f9684.png';
    const LEGACY_PATH = 'uploads/products/Screenshot 2026-10-21 154159.png';
    const LEGACY_SRC = `/${LEGACY_PATH}`;
    // Modelled on the live products/get data: S3 keys in two folders, two products sharing one legacy path that
    // was never uploaded, and one product with a direct image URL.
    const S3_PRODUCTS = [
      { ...API_PRODUCTS[0], IMAGE_URL: undefined, PRODUCT_IMAGE: GALAXY_KEY },
      { ...API_PRODUCTS[1], PRODUCT_ID: 16, PRODUCT_NAME: 'Lenovo IdeaPad Slim 57', PRODUCT_IMAGE: LENOVO_KEY },
      { ...API_PRODUCTS[1], PRODUCT_ID: 6, PRODUCT_NAME: 'Old Lamp', PRODUCT_IMAGE: LEGACY_PATH },
      { ...API_PRODUCTS[1], PRODUCT_ID: 7, PRODUCT_NAME: 'Old Chair', PRODUCT_IMAGE: LEGACY_PATH },
      { ...API_PRODUCTS[1], PRODUCT_ID: 8, PRODUCT_NAME: 'Direct', PRODUCT_IMAGE: null, IMAGE_URL: 'https://example.test/direct.jpg' },
    ];
    /** Each row's image cell: its src, or "loading" / "no image" for the placeholder. */
    const cells = () => Array.from(
      fixture.nativeElement.querySelectorAll('.product-thumbnail') as NodeListOf<HTMLElement>,
      (cell) => cell instanceof HTMLImageElement
        ? cell.getAttribute('src')
        : cell.classList.contains('is-loading') ? 'loading' : 'no image',
    );
    /** Fires the browser's load error on the image cell of row `index`. */
    const failImage = (index: number) => {
      const cell = fixture.nativeElement.querySelectorAll('.product-thumbnail')[index] as HTMLElement;
      cell.dispatchEvent(new Event('error'));
      fixture.detectChanges();
    };

    afterEach(() => vi.useRealTimers());

    function loadS3Page(products: Record<string, unknown>[] = S3_PRODUCTS): void {
      loadLookups();
      http.expectOne((req) => req.url.endsWith('/products/get')).flush(response(products, products.length));
      fixture.detectChanges();
    }

    function reloadPage(): void {
      component.setStatus(component.statusTab() === 'All' ? 'Active' : 'All');
      fixture.detectChanges();
      http.expectOne((req) => req.url.endsWith('/products/get')).flush(response(S3_PRODUCTS, S3_PRODUCTS.length));
      fixture.detectChanges();
    }

    function flushImages(keys: string[], version = 1): void {
      for (const key of keys) http.expectOne(`/api/s3/images/${key}`).flush(signedResponse(key, version));
      fixture.detectChanges();
    }

    it('binds each product\'s own imageUrl from s3/images/<PRODUCT_IMAGE>, with one request per key', () => {
      loadS3Page();
      expect(cells()).toEqual(['loading', 'loading', LEGACY_SRC, LEGACY_SRC, 'https://example.test/direct.jpg']);

      flushImages([GALAXY_KEY, LENOVO_KEY]);

      expect(cells()).toEqual([
        SIGNED(GALAXY_KEY), SIGNED(LENOVO_KEY), LEGACY_SRC, LEGACY_SRC, 'https://example.test/direct.jpg',
      ]);
      expect(cells()).not.toContain('./images/latest-gadgets.svg');
    });

    it('uses the matching products/get IMAGE_URL for a nested product image path', () => {
      const path = 'products/14/images/front.jpeg';
      const imageUrl = 'https://bucket.s3.ap-south-1.amazonaws.com/products/14/images/front.jpeg';
      loadS3Page([{
        ...API_PRODUCTS[0],
        IMAGE_URL: undefined,
        PRODUCT_IMAGE: path,
        IMAGES: [{ PRODUCT_IMAGE_ID: 1, IMAGE_PATH: path, IMAGE_URL: imageUrl }],
      }]);

      expect(cells()).toEqual([imageUrl]);
      http.expectNone(`/api/s3/images/${path}`);
    });

    // CHANGED (new): legacy paths use the existing /uploads route and never reach the S3 API.
    it('shows a legacy path through /uploads, never sends it to the S3 API, and shows the placeholder if it is missing', () => {
      loadS3Page();
      flushImages([GALAXY_KEY, LENOVO_KEY]);
      http.expectNone((req) => req.url.includes('/s3/images/uploads'));

      failImage(2);

      expect(cells().slice(2, 4)).toEqual(['no image', 'no image']);
      const placeholder = fixture.nativeElement.querySelector('.product-thumbnail--empty') as HTMLElement;
      expect(placeholder.getAttribute('role')).toBe('img');
      expect(placeholder.getAttribute('aria-label')).toBe('No image for Old Lamp');
      http.expectNone((req) => req.url.includes('/s3/images/'));
    });

    it('requests a key shared by several products only once', () => {
      loadS3Page([
        { ...API_PRODUCTS[0], IMAGE_URL: undefined, PRODUCT_IMAGE: GALAXY_KEY },
        { ...API_PRODUCTS[1], PRODUCT_ID: 9, PRODUCT_IMAGE: GALAXY_KEY },
      ]);
      flushImages([GALAXY_KEY]);

      expect(cells()).toEqual([SIGNED(GALAXY_KEY), SIGNED(GALAXY_KEY)]);
    });

    it('reuses the URLs while they are valid when the page is loaded again', () => {
      loadS3Page();
      flushImages([GALAXY_KEY, LENOVO_KEY]);

      reloadPage();

      http.expectNone((req) => req.url.includes('/s3/images/'));
      expect(cells().slice(0, 2)).toEqual([SIGNED(GALAXY_KEY), SIGNED(LENOVO_KEY)]);
    });

    // CHANGED (new): expiresIn is 3600 s; a URL is renewed 5 minutes before it expires.
    it('gets fresh URLs after they expire and never shows an expired one meanwhile', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-11-21T10:00:00Z'));
      loadS3Page();
      flushImages([GALAXY_KEY, LENOVO_KEY]);

      vi.setSystemTime(new Date('2026-11-21T10:56:00Z'));
      reloadPage();
      expect(cells().slice(0, 2)).toEqual(['loading', 'loading']);

      flushImages([GALAXY_KEY, LENOVO_KEY], 2);
      expect(cells().slice(0, 2)).toEqual([SIGNED(GALAXY_KEY, 2), SIGNED(LENOVO_KEY, 2)]);
    });

    // CHANGED: a failed S3 image gets one fresh URL before the placeholder is shown.
    it('gets one fresh URL when an S3 image fails to display, then shows the placeholder if that fails too', () => {
      loadS3Page();
      flushImages([GALAXY_KEY, LENOVO_KEY]);

      failImage(0);
      expect(cells()[0]).toBe('loading');
      flushImages([GALAXY_KEY], 2);
      expect(cells().slice(0, 2)).toEqual([SIGNED(GALAXY_KEY, 2), SIGNED(LENOVO_KEY)]);

      failImage(0);
      http.expectNone((req) => req.url.includes('/s3/images/'));
      expect(cells().slice(0, 2)).toEqual(['no image', SIGNED(LENOVO_KEY)]);
    });

    it('shows the placeholder when the image API fails and keeps the listing usable', () => {
      loadS3Page();
      http.expectOne(`/api/s3/images/${GALAXY_KEY}`).flush('Server error', { status: 500, statusText: 'Server Error' });
      flushImages([LENOVO_KEY]);

      expect(component.loadStatus()).toBe('success');
      expect(cells().slice(0, 2)).toEqual(['no image', SIGNED(LENOVO_KEY)]);
    });
  });
});
