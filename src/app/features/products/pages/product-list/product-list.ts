import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed, toSignal, toObservable } from '@angular/core/rxjs-interop';
import { EMPTY, Observable, catchError, distinctUntilChanged, map, switchMap, tap } from 'rxjs';
import { ProductCard } from '@shared/components/product-card/product-card';
import { PageHeader } from '@shared';
import { Alert } from '@shared/components/alert/alert';
import { LoadingSpinner } from '@shared/components/loading-spinner/loading-spinner';
import { Pagination } from '@shared/components/pagination/pagination';
import { SearchBox } from '@shared/components/search-box/search-box';
import { Select } from '@shared/components/select/select';
import { APP_ROUTES } from '@core/constants/app-routes';
import { onMasterDataChange } from '@core/services/master-data-sync.service';
import { PRODUCT_FALLBACK_IMAGE, ProductLookupOption } from '@core/services/product-catalog.service';
import { ProductImageDisplayService } from '@core/services/product-image-display.service';
import { SearchRecord, SearchService, moduleRecords } from '@core/services/search.service';
import { PaginatedResponse, Product } from '@shared/models';
import { ShortPageTracker } from '@shared/utils/short-pages';
import { ProductService } from '../../services/product.service';
import { WishlistService } from '../../services/wishlist.service';

const PAGE_SIZE = 5;
// CHANGED (new): valid sort values, used to read the sort from the URL.
const SORT_OPTIONS = ['price-low', 'price-high', 'name'] as const;
/** A failed search: never the API's own text, which means nothing to a shopper. */
// CHANGED (new)
const SEARCH_ERROR = 'Search is not available right now. Please try again.';

/**
 * A PRODUCTS record of the global search as a product card's product: RECORD_ID (the product's page), TITLE,
 * SELLING_PRICE, SKU, brand and category names and IMAGE. Null without a price (a card always shows one). The search
 * sends no stock, MRP or variants: the card shows no Add to Cart here, and the product page reads them.
 */
// CHANGED (new)
function searchProduct(record: SearchRecord): Product | null {
  if (record.price === null) return null;
  return {
    id: String(record.id),
    name: record.title,
    description: 'Product description is not available.',
    price: record.price,
    currency: 'INR',
    imageUrl: record.imageUrl ?? PRODUCT_FALLBACK_IMAGE,
    category: 'uncategorized',
    inStock: true,
    ...(record.sku ? { sku: record.sku } : {}),
    ...(record.brandName ? { brandName: record.brandName } : {}),
    ...(record.categoryName ? { categoryName: record.categoryName } : {}),
    ...(record.imageKey ? { imageKey: record.imageKey } : {}),
    ...(record.imagePath ? { imagePath: record.imagePath } : {}),
  };
}

@Component({
  selector: 'app-product-list',
  imports: [Alert, LoadingSpinner, PageHeader, Pagination, ProductCard, RouterLink, SearchBox, Select],
  templateUrl: './product-list.html',
  styleUrl: './product-list.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [ProductImageDisplayService],
})
export class ProductList {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly productService = inject(ProductService);
  // CHANGED (new)
  private readonly searchService = inject(SearchService);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly wishlist = inject(WishlistService);
  protected readonly productImages = inject(ProductImageDisplayService);
  protected readonly routes = APP_ROUTES;
  protected readonly query = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  /** Sort lives in the URL (?sort=...) so refresh and back/forward keep it. */
  // CHANGED: sort now lives in the URL (?sort=...) instead of a plain signal, so refresh and back/forward keep it.
  protected readonly sortBy = computed(() => {
    const sort = this.query().get('sort') ?? '';
    return (SORT_OPTIONS as readonly string[]).includes(sort) ? sort : 'featured';
  });
  protected readonly listingStatus = signal<'idle' | 'loading' | 'success' | 'error'>('idle');
  protected readonly listingError = signal<string | null>(null);
  protected readonly pageData = signal<PaginatedResponse<Product> | null>(null);
  protected readonly categories = signal<ProductLookupOption[]>([]);
  protected readonly categoriesStatus = signal<'loading' | 'success' | 'error'>('loading');
  protected readonly categoriesError = signal<string | null>(null);
  private readonly retryCount = signal(0);
  private readonly knownTotal = signal<number | null>(null);
  /**
   * The listing's pages read so far (one category). products/get sends no total, and a page can hold fewer than LIMIT
   * products without being the last (LIMIT=5&OFFSET=0 sends 4 products while OFFSET=5 has more), so the next page is
   * offered until a page comes back empty; a product the API sends again on a later page is shown once.
   */
  // CHANGED (new): the listing used to stop at its first short page (no pagination after 4 products).
  private readonly listingPages = new ShortPageTracker<Product>();
  /** Shown once Next found no more products (until another page or list is opened). */
  // CHANGED (new)
  protected readonly reachedEnd = signal(false);
  /** The listing (category) or search of the previous request; used to discard totals that belonged to another. */
  // CHANGED: also a search (it was the category only).
  private lastRequestedScope: string | null = null;
  private readonly requestedPage = computed(() => {
    const page = Number(this.query().get('page'));
    return Number.isSafeInteger(page) && page > 0 ? page : 1;
  });
  /**
   * The search keyword (?q=, from the header search or the toolbar). With one, the page shows only the products of
   * the global search (GET search, data.PRODUCTS); without, the product listing (products/get).
   */
  // CHANGED (new)
  protected readonly searchTerm = computed(() => (this.query().get('q') ?? '').trim());
  // CHANGED: the request is the listing's page and category, or the search keyword and page (a search is not filtered
  // by category: the search API has no category filter). Sort is applied to the loaded page, so it never reloads.
  private readonly pageRequest = computed(() => ({
    page: this.requestedPage(),
    search: this.searchTerm(),
    category: this.searchTerm() ? '' : (this.query().get('category') ?? '').trim(),
    retry: this.retryCount(),
  }));
  protected readonly currentPage = computed(() => this.pageData()?.page ?? this.requestedPage());
  protected readonly totalPages = computed(
    () =>
      this.pageData()?.totalPages ??
      (this.knownTotal() === null
        ? undefined
        : Math.ceil(this.knownTotal()! / this.pageSize())),
  );
  protected readonly pageSize = computed(() => this.pageData()?.pageSize ?? PAGE_SIZE);
  protected readonly totalProducts = computed(
    () => this.pageData()?.total ?? this.knownTotal() ?? undefined,
  );
  protected readonly hasProducts = computed(() => (this.totalProducts() ?? 0) > 0);
  /**
   * The page buttons' summary. The listing's comes from what each page showed ("Showing 5–5 products"), since its
   * pages can be short; a search's (null) is computed from its total.
   */
  // CHANGED (new)
  protected readonly pageSummary = computed(() =>
    this.searchTerm() ? null : this.listingPages.summary(this.currentPage(), 'products'),
  );
  protected readonly hasNextPage = computed(() => {
    const totalPages = this.totalPages();
    return totalPages !== undefined
      ? this.currentPage() < totalPages
      : (this.pageData()?.hasNext ?? false);
  });
  protected readonly categoryOptions = computed(() => {
    return this.categories().map((category) => ({ value: category.id, label: category.label }));
  });
  // CHANGED: no filtering in the browser: a search's products come from the search API (the page used to filter the
  // listing's page by name, description and category, so a keyword could match every product's description).
  protected readonly products = computed(() => {
    return [...(this.pageData()?.items ?? [])].sort((a, b) => {
      if (this.sortBy() === 'price-low') return a.price - b.price;
      if (this.sortBy() === 'price-high') return b.price - a.price;
      if (this.sortBy() === 'name') return a.name.localeCompare(b.name);
      return 0;
    });
  });

  constructor() {
    this.loadCategories();
    // CHANGED (new): another tab added, changed or deleted a category: the filter's list is read again, quietly.
    onMasterDataChange(['categories'], () => {
      if (this.categoriesStatus() !== 'loading') this.loadCategories({ quiet: true });
    });
    // CHANGED (new): a signed-in customer's saved items fill their hearts (one wishlist/get read per session).
    this.wishlist.sync();
    // Resolve each result's own S3 key. The API's static fallback imageUrl is only for products without an image.
    effect(() => {
      const products = this.products();
      untracked(() => this.productImages.show(products));
    });
    toObservable(this.pageRequest)
      .pipe(
        distinctUntilChanged(
          (previous, current) =>
            previous.page === current.page &&
            previous.search === current.search &&
            previous.category === current.category &&
            previous.retry === current.retry,
        ),
        tap(({ search, category }) => {
          // A total remembered from another category (or a search) would show wrong pagination, so drop it.
          // CHANGED: also when the search changes.
          const scope = search ? `search:${search}` : `category:${category}`;
          if (scope !== this.lastRequestedScope) {
            this.knownTotal.set(null);
            // CHANGED (new): another list: its pages are counted from the start.
            this.listingPages.reset();
            this.reachedEnd.set(false);
            this.lastRequestedScope = scope;
          }
          // The previous products (listing or another search) are cleared before the new request starts.
          this.listingStatus.set('loading');
          this.listingError.set(null);
          this.pageData.set(null);
        }),
        switchMap(({ page, search, category }) => {
          // CHANGED: a keyword shows the search API's products only; switchMap drops the answer of an older request.
          // CHANGED: the selected category is now passed to the API (server-side filtering and pagination).
          // CHANGED: STATUS=ACTIVE, as on the Home page: inactive products are delisted.
          // CHANGED: the listing's pages go through listingPage (a short page is not the last one; null: past the end).
          const request: Observable<PaginatedResponse<Product> | null> = search
            ? this.searchPage(search, page)
            : this.listingPage(page, category);
          return request.pipe(
            tap((pageData) => {
              if (pageData === null) {
                // CHANGED (new): past the end of the listing: its last page (the page before, when it was read; else
                // page 1, e.g. a page number typed in the URL) replaces this one, so Back does not return here.
                const lastRead = this.listingPages.has(page - 1);
                this.reachedEnd.set(lastRead);
                this.goToPage(lastRead ? page - 1 : 1, true);
                return;
              }
              if (pageData.total !== undefined) this.knownTotal.set(pageData.total);
              if (
                pageData.page > 1 &&
                pageData.items.length === 0 &&
                pageData.totalPages !== undefined &&
                pageData.page > pageData.totalPages
              ) {
                this.knownTotal.set(
                  pageData.total ?? (pageData.page - 1) * pageData.pageSize,
                );
                this.goToPage(Math.max(1, pageData.totalPages));
                return;
              }
              this.pageData.set(pageData);
              this.listingStatus.set('success');
            }),
            catchError((error: unknown) => {
              // CHANGED: a failed search shows a plain message (the listing keeps the API's message).
              this.listingError.set(search ? SEARCH_ERROR : this.productService.getErrorMessage(error));
              this.listingStatus.set('error');
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();
  }

  /**
   * One page of a search: GET search?search=<keyword> (one request per keyword: SearchService keeps the answer, so
   * paging sends no new request), showing the response's data.PRODUCTS records directly (no listing request; other
   * modules are not products and are never shown), a page at a time with the total they make.
   */
  // CHANGED (new)
  // CHANGED: paged here. The API ignores LIMIT / OFFSET, so page 2 used to show page 1's products again.
  private searchPage(search: string, page: number): Observable<PaginatedResponse<Product>> {
    return this.searchService.search(search).pipe(
      map((results) => {
        const products = moduleRecords(results, 'PRODUCTS').flatMap((record) => searchProduct(record) ?? []);
        const totalPages = Math.max(1, Math.ceil(products.length / PAGE_SIZE));
        const start = (page - 1) * PAGE_SIZE;
        return {
          items: products.slice(start, start + PAGE_SIZE),
          page,
          pageSize: PAGE_SIZE,
          total: products.length,
          totalPages,
          hasNext: page < totalPages,
        };
      }),
    );
  }

  /**
   * One page of the listing: products/get with LIMIT=5 and the page's OFFSET (and the category). The API sends no
   * total and can send fewer than 5 products on a page that is not the last, so the next page is offered until a page
   * comes back empty: null, past the end. A product the API sends again on a later page is shown on its first page.
   */
  // CHANGED (new): the listing's pages used to end at the first short page (its synthesized total).
  private listingPage(page: number, category: string): Observable<PaginatedResponse<Product> | null> {
    return this.productService.loadPage(page, PAGE_SIZE, category || null, 'ACTIVE').pipe(
      map((result) => {
        const items = this.listingPages.accept(page, result.items);
        if (items === null) return null;
        const total = this.listingPages.total();
        const lastPage = this.listingPages.lastPage();
        return {
          items,
          page,
          pageSize: PAGE_SIZE,
          ...(total !== undefined ? { total } : {}),
          ...(lastPage !== null ? { totalPages: lastPage } : {}),
          hasNext: this.listingPages.hasNext(page),
        };
      }),
    );
  }

  // CHANGED: a keyword starts a search on all products, so the category is dropped (a search is not filtered by
  // category); an empty keyword shows the listing again.
  protected search(searchTerm: string): void {
    void this.router.navigate([this.routes.products], {
      queryParams: { ...this.currentQuery(), q: searchTerm || null, ...(searchTerm ? { category: null } : {}), page: null },
    });
  }

  /** The toolbar's search text was emptied (e.g. its clear button): the listing is shown again. */
  // CHANGED (new)
  protected searchTextChanged(text: string): void {
    if (!text.trim() && this.searchTerm()) this.search('');
  }

  protected setCategory(event: Event): void {
    const select = event.target;
    if (select instanceof HTMLSelectElement) {
      void this.router.navigate([this.routes.products], {
        queryParams: { ...this.currentQuery(), category: select.value || null, page: null },
      });
    }
  }

  // CHANGED: `replaceUrl` for a page past the end (Back does not return to it); a page the user opens hides the
  // "No more products" note.
  protected goToPage(page: number, replaceUrl = false): void {
    if (!replaceUrl) this.reachedEnd.set(false);
    void this.router.navigate([this.routes.products], {
      queryParams: { ...this.currentQuery(), page: page === 1 ? null : String(page) },
      replaceUrl,
    });
  }

  // CHANGED: takes the product (POST wishlist/manage with its PRODUCT_ID and default PRODUCT_VARIANT_ID; signed out:
  // Login).
  protected toggleWishlist(product: Product): void {
    this.wishlist.toggleProduct(product);
  }

  protected updateSort(event: Event): void {
    const select = event.target;
    if (select instanceof HTMLSelectElement) {
      void this.router.navigate([this.routes.products], {
        queryParams: {
          ...this.currentQuery(),
          // CHANGED: the selected sort is written to the URL (?sort=...).
          sort: select.value === 'featured' ? null : select.value,
          page: null,
        },
      });
    }
  }

  protected retryLoad(): void {
    this.retryCount.update((count) => count + 1);
  }

  protected retryCategories(): void {
    this.loadCategories();
  }

  // CHANGED: `quiet` (categories changed in another tab) keeps the filter's categories on screen while they are read
  // again; if that read fails, they stay as they were.
  // CHANGED: ends with the page's DestroyRef (takeUntilDestroyed() worked only from the constructor).
  private loadCategories({ quiet = false } = {}): void {
    if (!quiet) {
      this.categoriesStatus.set('loading');
      this.categoriesError.set(null);
    }
    this.productService.loadCategories().pipe(
      tap((categories) => {
        this.categories.set(categories);
        this.categoriesError.set(null);
        this.categoriesStatus.set('success');
      }),
      catchError((error: unknown) => {
        if (quiet && this.categoriesStatus() === 'success') return EMPTY;
        this.categoriesError.set(this.productService.getErrorMessage(error));
        this.categoriesStatus.set('error');
        return EMPTY;
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe();
  }

  private currentQuery(): Record<string, string> {
    const values: Record<string, string> = {};
    for (const key of this.query().keys) {
      const value = this.query().get(key);
      if (value) values[key] = value;
    }
    return values;
  }
}
