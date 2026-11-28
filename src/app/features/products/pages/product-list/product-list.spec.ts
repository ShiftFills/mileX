import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Subject, of, throwError } from 'rxjs';
import { SearchModuleResults, SearchRecord, SearchResultsPage, SearchService } from '@core/services/search.service';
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
  imageUrl: '/images/latest-gadgets.svg',
  category: 'category-31',
  inStock: true,
}));

const listingPage: PaginatedResponse<Product> = { items: LISTING, page: 1, pageSize: 5, total: 4, totalPages: 1, hasNext: false };

const record = (id: number, overrides: Partial<SearchRecord> = {}): SearchRecord => ({
  module: 'PRODUCTS', id, title: `Wireless Mouse ${id}`, sku: `SKU00${id}`, brandName: 'Samsung Electronics',
  categoryName: 'Electronics', price: 2000, imageKey: 'products/14ac1a21acacf9786ada0200a3a79a8a.png', ...overrides,
});

/** A search answer with these PRODUCTS RECORD_IDs, then any other modules. */
const results = (ids: number[], others: SearchModuleResults[] = []): SearchResultsPage => ({
  modules: [
    ...(ids.length ? [{ module: 'PRODUCTS', records: ids.map((id) => record(id)), hasMore: ids.length >= 6 }] : []),
    ...others,
  ],
  nextOffset: 6,
});

describe('ProductList', () => {
  let harness: RouterTestingHarness;
  let root: HTMLElement;
  let catalog: {
    loadPage: ReturnType<typeof vi.fn>;
    loadCategories: ReturnType<typeof vi.fn>;
    getErrorMessage: ReturnType<typeof vi.fn>;
  };
  let search: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    catalog = {
      loadPage: vi.fn(() => of(listingPage)),
      loadCategories: vi.fn(() => of([{ id: '31', label: 'Electronics' }])),
      getErrorMessage: vi.fn(() => 'Products could not be loaded.'),
    };
    search = vi.fn(() => of(results([17])));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'products', component: ProductList }, { path: 'products/:id', children: [] }]),
        { provide: ProductService, useValue: catalog },
        { provide: SearchService, useValue: { search } },
        {
          provide: WishlistService,
          useValue: { sync: vi.fn(), has: vi.fn(() => false), isPending: vi.fn(() => false), toggleProduct: vi.fn() },
        },
      ],
    });
    harness = await RouterTestingHarness.create();
  });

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
    expect(root.querySelector('.catalog__count')?.textContent).toContain('Showing 4 products on this page of 4');
  });

  it('shows only the search API\'s PRODUCTS for a keyword, never the listing', async () => {
    await open('/products?q=wi');

    expect(search).toHaveBeenCalledOnce();
    // One record more than a page: it tells whether there is a next page.
    expect(search).toHaveBeenCalledWith('wi', 6, 0);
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
      of(results([], [{ module: 'ORDERS', records: [record(37, { module: 'ORDERS', title: 'ORD0020' })], hasMore: false }])),
    );
    await open('/products?q=Wireless');

    expect(cards().length).toBe(0);
    expect(catalog.loadPage).not.toHaveBeenCalled();
    const empty = root.querySelector('.catalog__empty');
    expect(empty?.querySelector('h2')?.textContent).toBe('No products found');
    expect(empty?.textContent).toContain('No products match “Wireless”.');
    expect(empty?.querySelector('a')?.getAttribute('href')).toBe('/products');
  });

  it('pages a search with LIMIT and OFFSET', async () => {
    search.mockReturnValueOnce(of(results([1, 2, 3, 4, 5, 6]))).mockReturnValueOnce(of(results([6, 7])));
    await open('/products?q=wi');

    expect(cardNames()).toEqual([1, 2, 3, 4, 5].map((id) => `Wireless Mouse ${id}`));
    (root.querySelector('nav[aria-label="Product pages"] button[aria-label="Next page"]') as HTMLButtonElement).click();
    await harness.fixture.whenStable();

    expect(url()).toBe('/products?q=wi&page=2');
    expect(search).toHaveBeenLastCalledWith('wi', 6, 5);
    expect(cardNames()).toEqual(['Wireless Mouse 6', 'Wireless Mouse 7']);
    // The last page: no next page, and the previous one is still reachable.
    const nav = root.querySelector('nav[aria-label="Product pages"]');
    expect((nav?.querySelector('button[aria-label="Next page"]') as HTMLButtonElement).disabled).toBe(true);
    expect((nav?.querySelector('button[aria-label="Previous page"]') as HTMLButtonElement).disabled).toBe(false);
  });

  it('clears the previous results as soon as a new search starts', async () => {
    await open('/products?q=wi');
    expect(cards().length).toBe(1);

    const pending = new Subject<SearchResultsPage>();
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
