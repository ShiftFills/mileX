import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API_BASE_URL, S3_API_BASE_URL } from '@core/config/api.config';
import { Subject, of, throwError } from 'rxjs';
import { SearchModuleResults, SearchRecord, SearchResults, SearchService } from '@core/services/search.service';
import { PaginatedResponse, Product } from '@shared/models';
import { ProductService } from '../../services/product.service';
import { WishlistService } from '../../services/wishlist.service';
import { ProductList } from './product-list';

// CHANGED (new): the Products page shows the product listing, or the global search's products for a keyword (?q=).

/** Listing products whose descriptions all contain "wi" (the old in-browser filter matched every one of them). */
const LISTING: Product[] = ['Lenovo IdeaPad Slim 57', 'Wireless Mosue', 'tissuee', 'Ear Buds'].map((name, index) => ({
  id: String(index + 1),
  name,
  description: 'Comes with a one-year warranty.',
  price: 1000 * (index + 1),
  currency: 'INR',
  imageUrl: './images/latest-gadgets.svg',
  category: 'category-31',
  inStock: true,
}));

const listingPage: PaginatedResponse<Product> = { items: LISTING, page: 1, pageSize: 5, total: 4, totalPages: 1, hasNext: false };

const record = (id: number, overrides: Partial<SearchRecord> = {}): SearchRecord => ({
  module: 'PRODUCTS', id, title: `Wireless Mouse ${id}`, sku: `SKU00${id}`, brandName: 'Samsung Electronics',
  categoryName: 'Electronics', price: 2000, ...overrides,
});

/** A search answer with these PRODUCTS RECORD_IDs, then any other modules. */
// CHANGED: every result of the keyword (the API has no LIMIT / OFFSET pages).
const results = (ids: number[], others: SearchModuleResults[] = []): SearchResults => ({
  modules: [...(ids.length ? [{ module: 'PRODUCTS', records: ids.map((id) => record(id)) }] : []), ...others],
});

describe('ProductList', () => {
  let harness: RouterTestingHarness;
  let root: HTMLElement;
  let http: HttpTestingController;
  let catalog: {
    loadPage: ReturnType<typeof vi.fn>;
    // CHANGED (new): never called for a search (its PRODUCTS are shown directly).
    loadListingPage: ReturnType<typeof vi.fn>;
    loadCategories: ReturnType<typeof vi.fn>;
    getErrorMessage: ReturnType<typeof vi.fn>;
  };
  let search: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    catalog = {
      loadPage: vi.fn(() => of(listingPage)),
      loadListingPage: vi.fn(() => of(listingPage)),
      loadCategories: vi.fn(() => of([{ id: '31', label: 'Electronics' }])),
      getErrorMessage: vi.fn(() => 'Products could not be loaded.'),
    };
    search = vi.fn(() => of(results([17])));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'products', component: ProductList }, { path: 'products/:id', children: [] }]),
        { provide: API_BASE_URL, useValue: '/api' },
        { provide: S3_API_BASE_URL, useValue: '/api' },
        { provide: ProductService, useValue: catalog },
        { provide: SearchService, useValue: { search } },
        {
          provide: WishlistService,
          useValue: { sync: vi.fn(), has: vi.fn(() => false), isPending: vi.fn(() => false), toggleProduct: vi.fn() },
        },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => http.verify());

  async function open(url: string): Promise<void> {
    await harness.navigateByUrl(url, ProductList);
    await harness.fixture.whenStable();
    root = harness.routeNativeElement as HTMLElement;
  }

  const cards = (): HTMLElement[] => Array.from(root.querySelectorAll<HTMLElement>('app-product-card'));
  const cardNames = (): string[] =>
    cards().map((card) => card.querySelector('.product-card__details p, .product-card__details h2')?.textContent?.trim() ?? '');
  const url = (): string => TestBed.inject(Router).url;

  it('shows the product listing (products/get) without a keyword', async () => {
    await open('/products');

    expect(catalog.loadPage).toHaveBeenCalledWith(1, 5, null, 'ACTIVE');
    expect(search).not.toHaveBeenCalled();
    expect(cardNames()).toEqual(['Lenovo IdeaPad Slim 57', 'Wireless Mosue', 'tissuee', 'Ear Buds']);
    expect(root.querySelector('.product-card__wishlist')).not.toBeNull();
    // CHANGED: no total yet: a page shorter than LIMIT is not the last one (the API leaves rows out of a page).
    expect(root.querySelector('.catalog__count')?.textContent?.trim()).toBe('Showing 4 products on this page');
    expect(root.querySelector('.pagination__summary')?.textContent?.trim()).toBe('Showing 1–4 products');
    expect((root.querySelector('nav[aria-label="Product pages"] button[aria-label="Next page"]') as HTMLButtonElement)
      .disabled).toBe(false);
  });

  it('shows category API products with their own signed S3 images instead of the fallback image', async () => {
    const categoryProducts: Product[] = [
      { ...LISTING[0], id: '11', name: 'Electronics TV', imageKey: 'products/electronics-tv.png' },
      { ...LISTING[1], id: '12', name: 'Electronics Camera', imageKey: 'products/electronics-camera.png' },
    ];
    catalog.loadPage.mockReturnValueOnce(of({ ...listingPage, items: categoryProducts }));
    catalog.loadCategories.mockReturnValueOnce(of([{ id: '1', label: 'Electronics' }]));

    await open('/products?category=1');

    expect(catalog.loadPage).toHaveBeenCalledWith(1, 5, '1', 'ACTIVE');
    expect(cardNames()).toEqual(['Electronics TV', 'Electronics Camera']);
    expect(cards().map((card) => card.querySelector('a')?.getAttribute('href')))
      .toEqual(['/products/11', '/products/12']);
    const firstImage = http.expectOne('/api/s3/images/products/electronics-tv.png');
    const secondImage = http.expectOne('/api/s3/images/products/electronics-camera.png');
    expect(firstImage.request.method).toBe('GET');
    expect(secondImage.request.method).toBe('GET');
    firstImage.flush({
      success: true,
      imageKey: 'products/electronics-tv.png',
      imageUrl: 'https://bucket.s3.amazonaws.com/products/electronics-tv.png?signature=tv',
      expiresIn: 3600,
    });
    secondImage.flush({
      success: true,
      imageKey: 'products/electronics-camera.png',
      imageUrl: 'https://bucket.s3.amazonaws.com/products/electronics-camera.png?signature=camera',
      expiresIn: 3600,
    });
    harness.fixture.detectChanges();

    const images = cards().map((card) => card.querySelector('img')?.getAttribute('src'));
    expect(images).toEqual([
      'https://bucket.s3.amazonaws.com/products/electronics-tv.png?signature=tv',
      'https://bucket.s3.amazonaws.com/products/electronics-camera.png?signature=camera',
    ]);
    expect(images).not.toContain('./images/latest-gadgets.svg');
  });

  // CHANGED (new): products/get pages can be short without being the last one, and it sends no total.
  describe('listing pages', () => {
    const product = (id: number): Product => ({ ...LISTING[0], id: String(id), name: `Product ${id}` });
    /** A page as the catalog maps it: a short page comes with a total and "no next page" made up from its length. */
    const apiPage = (page: number, ids: number[]): PaginatedResponse<Product> => ({
      items: ids.map(product),
      page,
      pageSize: 5,
      total: (page - 1) * 5 + ids.length,
      totalPages: page,
      hasNext: false,
    });
    /** The live API with LIMIT=5: 4 products, then 1, then 2, then none. */
    const LIVE_PAGES: Record<number, number[]> = { 1: [16, 17, 18, 19], 2: [27], 3: [31, 32], 4: [] };
    const nav = (): Element | null => root.querySelector('nav[aria-label="Product pages"]');
    const next = (): HTMLButtonElement => nav()?.querySelector('button[aria-label="Next page"]') as HTMLButtonElement;
    async function clickNext(): Promise<void> {
      next().click();
      await harness.fixture.whenStable();
    }

    beforeEach(() => {
      catalog.loadPage.mockImplementation((page: number) => of(apiPage(page, LIVE_PAGES[page] ?? [])));
    });

    it('offers Next after a short page and requests each next page (LIMIT=5, its OFFSET) until one is empty', async () => {
      await open('/products');
      expect(cardNames()).toEqual(['Product 16', 'Product 17', 'Product 18', 'Product 19']);

      await clickNext();
      expect(url()).toBe('/products?page=2');
      expect(catalog.loadPage).toHaveBeenLastCalledWith(2, 5, null, 'ACTIVE');
      expect(cardNames()).toEqual(['Product 27']);
      expect(root.querySelector('.pagination__summary')?.textContent?.trim()).toBe('Showing 5–5 products');

      await clickNext();
      expect(cardNames()).toEqual(['Product 31', 'Product 32']);
      expect(root.querySelector('.pagination__summary')?.textContent?.trim()).toBe('Showing 6–7 products');
      expect(root.querySelector('.catalog__end')).toBeNull();

      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate');
      await clickNext();
      await harness.fixture.whenStable();
      // Page 4 came back empty: page 3 is the last one, and replaces page 4 in the history.
      expect(catalog.loadPage).toHaveBeenCalledWith(4, 5, null, 'ACTIVE');
      expect(url()).toBe('/products?page=3');
      expect(navigate).toHaveBeenLastCalledWith(['/products'], expect.objectContaining({ replaceUrl: true }));
      expect(cardNames()).toEqual(['Product 31', 'Product 32']);
      expect(next().disabled).toBe(true);
      expect(root.querySelector('.catalog__end')?.textContent?.trim()).toBe('No more products to show.');
      expect(root.querySelector('.pagination__summary')?.textContent?.trim()).toBe('Showing 6–7 of 7 products');
      expect(root.querySelector('.catalog__count')?.textContent?.trim()).toBe('Showing 2 products on this page of 7');

      // Another page hides the note; the total stays known.
      (nav()?.querySelector('button[aria-label="Previous page"]') as HTMLButtonElement).click();
      await harness.fixture.whenStable();
      expect(cardNames()).toEqual(['Product 27']);
      expect(root.querySelector('.catalog__end')).toBeNull();
      expect(root.querySelector('.pagination__summary')?.textContent?.trim()).toBe('Showing 5–5 of 7 products');
    });

    it('shows a product once when the API sends it again on a later page', async () => {
      catalog.loadPage.mockImplementation((page: number) =>
        of(apiPage(page, page === 1 ? [1, 2, 3, 4, 5] : page === 2 ? [5, 6] : [])),
      );
      await open('/products');
      await clickNext();

      expect(cardNames()).toEqual(['Product 6']);
      expect(root.querySelector('.pagination__summary')?.textContent?.trim()).toBe('Showing 6–6 products');
    });

    it('opens page 1 when a page typed in the URL is past the end', async () => {
      await open('/products?page=9');
      await harness.fixture.whenStable();

      expect(catalog.loadPage).toHaveBeenCalledWith(9, 5, null, 'ACTIVE');
      expect(url()).toBe('/products');
      expect(cardNames()).toEqual(['Product 16', 'Product 17', 'Product 18', 'Product 19']);
      // Page 1 is not known to be the last one: no "No more products" note.
      expect(root.querySelector('.catalog__end')).toBeNull();
    });

    it('counts the pages of another category from the start', async () => {
      await open('/products?page=3');
      // Pages 1 and 2 were not read, so the positions are unknown.
      expect(root.querySelector('.pagination__summary')?.textContent?.trim()).toBe('Page 3');
      await clickNext();
      await harness.fixture.whenStable();
      expect(url()).toBe('/products?page=3');
      expect(next().disabled).toBe(true);

      await open('/products?category=31');
      expect(catalog.loadPage).toHaveBeenLastCalledWith(1, 5, '31', 'ACTIVE');
      expect(next().disabled).toBe(false);
      expect(root.querySelector('.pagination__summary')?.textContent?.trim()).toBe('Showing 1–4 products');
    });
  });

  it('shows only the search API\'s PRODUCTS for a keyword, never the listing', async () => {
    await open('/products?q=wi');

    expect(search).toHaveBeenCalledOnce();
    // CHANGED: the keyword only (no LIMIT / OFFSET).
    expect(search).toHaveBeenCalledWith('wi');
    expect(catalog.loadPage).not.toHaveBeenCalled();
    expect(cardNames()).toEqual(['Wireless Mouse 17']);
    expect(cards()[0].querySelector('a')?.getAttribute('href')).toBe('/products/17');
    expect(cards()[0].textContent).toContain('₹2,000');
    // The search sends no variant, so the card has no heart to save it.
    expect(root.querySelector('.product-card__wishlist')).toBeNull();
    expect(root.querySelector('app-page-header')?.textContent).toContain('Search results for “wi”');
  });

  it('shows "No products found" when PRODUCTS is empty, not the whole catalogue', async () => {
    search.mockReturnValueOnce(
      of(results([], [{ module: 'ORDERS', records: [record(37, { module: 'ORDERS', title: 'ORD0020' })] }])),
    );
    await open('/products?q=Wireless');

    expect(cards().length).toBe(0);
    expect(catalog.loadPage).not.toHaveBeenCalled();
    const empty = root.querySelector('.catalog__empty');
    expect(empty?.querySelector('h2')?.textContent).toBe('No products found');
    expect(empty?.textContent).toContain('No products match “Wireless”.');
    expect(empty?.querySelector('a')?.getAttribute('href')).toBe('/products');
  });

  // CHANGED: was "with LIMIT and OFFSET". The API ignores them (page 2 repeated page 1), so the search's products are
  // paged here, with their total.
  it('pages the search\'s products itself, with their total', async () => {
    search.mockReturnValue(of(results([1, 2, 3, 4, 5, 6, 7])));
    await open('/products?q=wi');

    expect(cardNames()).toEqual([1, 2, 3, 4, 5].map((id) => `Wireless Mouse ${id}`));
    expect(root.querySelector('.catalog__count')?.textContent).toContain('Showing 5 products on this page of 7');
    (root.querySelector('nav[aria-label="Product pages"] button[aria-label="Next page"]') as HTMLButtonElement).click();
    await harness.fixture.whenStable();

    expect(url()).toBe('/products?q=wi&page=2');
    expect(search).toHaveBeenLastCalledWith('wi');
    expect(cardNames()).toEqual(['Wireless Mouse 6', 'Wireless Mouse 7']);
    // The last page: no next page, and the previous one is still reachable.
    const nav = root.querySelector('nav[aria-label="Product pages"]');
    expect((nav?.querySelector('button[aria-label="Next page"]') as HTMLButtonElement).disabled).toBe(true);
    expect((nav?.querySelector('button[aria-label="Previous page"]') as HTMLButtonElement).disabled).toBe(false);
  });

  it('clears the previous results as soon as a new search starts', async () => {
    await open('/products?q=wi');
    expect(cards().length).toBe(1);

    const pending = new Subject<SearchResults>();
    search.mockReturnValueOnce(pending);
    await open('/products?q=mouse');

    expect(cards().length).toBe(0);
    expect(root.querySelector('.catalog__state')?.textContent).toContain('Loading products…');

    pending.next(results([20]));
    await harness.fixture.whenStable();
    expect(cardNames()).toEqual(['Wireless Mouse 20']);
  });

  it('shows the listing again when the keyword is cleared', async () => {
    await open('/products?q=wi&sort=name');

    const field = root.querySelector('#catalog-search') as HTMLInputElement;
    field.value = '';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await harness.fixture.whenStable();

    expect(url()).toBe('/products?sort=name');
    expect(catalog.loadPage).toHaveBeenCalledOnce();
    expect(cards().length).toBe(4);
  });

  it('searches every category: a keyword drops the category, and the filter waits until the search is cleared', async () => {
    await open('/products?category=31');
    expect(catalog.loadPage).toHaveBeenCalledWith(1, 5, '31', 'ACTIVE');

    const field = root.querySelector('#catalog-search') as HTMLInputElement;
    field.value = 'wi';
    root.querySelector('.catalog__tools form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await harness.fixture.whenStable();

    expect(url()).toBe('/products?q=wi');
    const category = root.querySelector('.catalog__tools select') as HTMLSelectElement;
    expect(category.disabled).toBe(true);
    expect(category.value).toBe('');
    expect(root.querySelector('.catalog__tools')?.textContent).toContain('Clear the search to filter by category.');
  });

  // CHANGED (new): the search's data.PRODUCTS is the result source itself: no product listing request is made.
  describe('direct PRODUCTS results', () => {
    const otherModules: SearchModuleResults[] = [
      { module: 'CATEGORIES', records: [record(31, { module: 'CATEGORIES', title: 'Electronics', price: null })] },
      { module: 'BRANDS', records: [record(4, { module: 'BRANDS', title: 'Samsung Electronics', price: null })] },
    ];

    it('shows each PRODUCTS record as it came, without reading the product listing', async () => {
      search.mockReturnValueOnce(of(results([17, 2], otherModules)));
      await open('/products?q=samsung');

      expect(cardNames()).toEqual(['Wireless Mouse 17', 'Wireless Mouse 2']);
      expect(cards()[1].querySelector('a')?.getAttribute('href')).toBe('/products/2');
      expect(catalog.loadPage).not.toHaveBeenCalled();
      expect(catalog.loadListingPage).not.toHaveBeenCalled();
    });

    it('shows "No products found" when PRODUCTS is empty, even if a category or brand matched', async () => {
      search.mockReturnValueOnce(of(results([], otherModules)));
      await open('/products?q=electronics');

      expect(cards().length).toBe(0);
      expect(root.querySelector('.catalog__empty h2')?.textContent).toBe('No products found');
      expect(catalog.loadPage).not.toHaveBeenCalled();
      expect(catalog.loadListingPage).not.toHaveBeenCalled();
    });
  });

  it('shows a plain message for a failed search, and Try again repeats it', async () => {
    search.mockReturnValueOnce(throwError(() => new Error('Access token is required')));
    await open('/products?q=wi');

    const alert = root.querySelector('app-alert');
    expect(alert?.textContent).toContain('Search is not available right now. Please try again.');
    expect(alert?.textContent).not.toContain('Access token');
    expect(cards().length).toBe(0);

    (root.querySelector('.catalog__retry') as HTMLButtonElement).click();
    await harness.fixture.whenStable();
    expect(search).toHaveBeenCalledTimes(2);
    expect(cardNames()).toEqual(['Wireless Mouse 17']);
  });
});
