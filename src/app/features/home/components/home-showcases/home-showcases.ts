import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { EMPTY, catchError, forkJoin, map, of, switchMap, tap } from 'rxjs';
import { ProductCard } from '@shared/components/product-card/product-card';
import { APP_ROUTES } from '@core/constants/app-routes';
import {
  ProductCatalogService,
  ProductListingFilters,
  ProductLookupOption,
} from '@core/services/product-catalog.service';
import { ProductImageDisplayService } from '@core/services/product-image-display.service';
import { Alert } from '@shared/components/alert/alert';
import { LoadingSpinner } from '@shared/components/loading-spinner/loading-spinner';
import { Pagination } from '@shared/components/pagination/pagination';
import { Product } from '@shared/models';
import { ShortPageTracker } from '@shared/utils/short-pages';

/**
 * Home page products: active products of every category, brand and seller, i.e.
 * `products/get?PRODUCT_ID=-1&CATEGORY_ID=-1&BRAND_ID=-1&SELLER_ID=-1&STATUS=ACTIVE&LIMIT=10&OFFSET=…`.
 * Omitted category and brand are sent as -1 by loadListingPage. Category shelves send the same
 * request with their own CATEGORY_ID.
 */
// CHANGED (new): replaces the unfiltered products/get request (productService.load()) on the Home page.
const HOME_PRODUCT_FILTERS: ProductListingFilters = { sellerId: -1, status: 'ACTIVE' };
/** Best Deals for You: products per page (LIMIT). Page 1 is OFFSET=0, page 2 OFFSET=10, page 3 OFFSET=20, … */
// CHANGED: a page size: Best Deals for You is paged by the API (it was the only page loaded).
const HOME_PAGE_SIZE = 10;

/** Up to `limit` products. STATUS=ACTIVE is filtered by the API; an inactive row is still never shown. */
// CHANGED (new): shared by the Home products and the category shelves.
function activeProducts(items: readonly Product[], limit: number): Product[] {
  return items.filter((product) => product.isActive !== false).slice(0, limit);
}

/** How many category shelves the home page shows. */
// CHANGED (new): shelf constants. Shelves are now built per category from the API instead of grouping one unfiltered product list.
const SHELF_COUNT = 2;
/** How many products each shelf shows. */
const SHELF_PRODUCTS = 8;
/** Categories are checked in order; empty ones are skipped, so look at a few more than SHELF_COUNT. */
const SHELF_CANDIDATES = 4;

/**
 * The shelves' artwork: the design's static images, not from the API. `home` is the living-room photo (the styles
 * mirror, zoom and tint it as in the design), `electronics` the design's own SVG.
 */
// CHANGED (new): replaces the "Section - HeroPromoBanner.svg" background, which the browser dropped (spaces in an
// unquoted CSS url()), so the shelves showed no image.
const SHELF_ART = {
  home: './images/home-outdoor.jpg',
  electronics: './images/consumer-electronics.svg',
} as const;
type ShelfArt = keyof typeof SHELF_ART;
/** Category names that get the electronics artwork. */
const ELECTRONICS_CATEGORY = /electronic|gadget|mobile|phone|laptop|computer|camera|audio/i;

interface CategoryShelf {
  title: string;
  // CHANGED: the shelf's artwork (it was an image URL).
  art: ShelfArt;
  category: string;
  categoryId: string;
  products: Product[];
}

/**
 * One artwork per shelf, as in the design: the electronics one goes to the first electronics category (with none, to
 * the second shelf, its place in the design), the home one to the other shelf.
 */
// CHANGED (new)
function withArt(shelves: readonly Omit<CategoryShelf, 'art'>[]): CategoryShelf[] {
  const match = shelves.findIndex((shelf) => ELECTRONICS_CATEGORY.test(shelf.title));
  const electronicsAt = match >= 0 ? match : 1;
  return shelves.map((shelf, index) => ({ ...shelf, art: index === electronicsAt ? 'electronics' : 'home' }));
}

@Component({
  selector: 'app-home-showcases',
  imports: [Alert, LoadingSpinner, Pagination, ProductCard, RouterLink],
  // CHANGED (new): each product's own S3 image, handled like the All Products table.
  providers: [ProductImageDisplayService],
  templateUrl: './home-showcases.html',
  styleUrl: './home-showcases.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HomeShowcases {
  protected readonly routes = APP_ROUTES;
  protected readonly shelfArt = SHELF_ART;
  readonly categories = input<readonly ProductLookupOption[]>([]);
  // CHANGED: no wishlist heart on the Home page cards, so WishlistService is no longer used here.
  // CHANGED (new): the image of each product card and shelf item (signed S3 URL from its PRODUCT_IMAGE).
  protected readonly productImages = inject(ProductImageDisplayService);
  private readonly productService = inject(ProductCatalogService);
  // CHANGED: Home keeps its own request state. The shared catalog (load/status/error/products) is still
  // used by cart, checkout and wishlist, so it is no longer touched here.
  /** The first page's request: until it succeeds, the whole section shows its loading or error state. */
  protected readonly catalogStatus = signal<'loading' | 'success' | 'error'>('loading');
  protected readonly catalogError = signal<string | null>(null);

  // ---- CHANGED (new): Best Deals for You, paged by the API (LIMIT=10, OFFSET=(page - 1) × 10) ----
  protected readonly pageSize = HOME_PAGE_SIZE;
  /** The page asked for. Each page is one request (cached: going back to a page sends none). */
  protected readonly page = signal(1);
  private readonly pageRetry = signal(0);
  protected readonly pageStatus = signal<'loading' | 'success' | 'error'>('loading');
  protected readonly pageError = signal<string | null>(null);
  /**
   * The pages read so far. products/get sends no total, and a page can hold fewer than LIMIT products without being
   * the last (the API leaves some rows out of a page), so only an empty page ends the list; a product the API sends
   * again on a later page is shown once.
   */
  private readonly pages = new ShortPageTracker<Product>();
  /** Shown once Next found no more products (until another page is opened). */
  protected readonly reachedEnd = signal(false);

  /** The Home page products of the current page, in API order. */
  protected readonly bestDeals = signal<readonly Product[]>([]);
  /** The first page's products: Recommended Items, and the empty state when there are none. */
  // CHANGED: page 1 (Best Deals for You moves through the pages; Recommended Items stays).
  protected readonly firstPageProducts = signal<readonly Product[]>([]);
  protected readonly recommended = computed(() =>
    [...this.firstPageProducts()].sort((a, b) => a.price - b.price),
  );
  protected readonly hasNext = computed(() => this.pages.hasNext(this.page()));
  /** Hidden only when there is nothing to page: page 1 is known to be the last. */
  protected readonly showPagination = computed(() => !(this.page() === 1 && this.pages.lastPage() === 1));
  protected readonly lastKnownPage = computed(() => this.pages.lastPage() ?? undefined);
  /** "Showing 6–7 of 7 products": positions from what each page showed (a page can hold fewer than 10). */
  protected readonly pageSummary = computed(() =>
    this.pageStatus() === 'success' ? this.pages.summary(this.page(), 'products') : `Page ${this.page()}`,
  );

  /**
   * Category shelves. Each shelf asks the API for that category's own products (CATEGORY_ID),
   * so a category appears here whenever it has products, regardless of what the unfiltered
   * product list happens to contain.
   */
  protected readonly shelves = signal<readonly CategoryShelf[]>([]);

  constructor() {
    // CHANGED: the page's request (LIMIT=10 and its OFFSET) each time a page is opened, or Try again.
    toObservable(computed(() => ({ page: this.page(), retry: this.pageRetry() })))
      .pipe(
        // switchMap: only the latest page's answer is shown.
        switchMap(({ page }) => {
          this.pageStatus.set('loading');
          this.pageError.set(null);
          if (this.catalogStatus() !== 'success') {
            this.catalogStatus.set('loading');
            this.catalogError.set(null);
          }
          // Pages are cached, so revisiting a page (or Home) costs no extra call.
          return this.productService.loadListingPage(HOME_PRODUCT_FILTERS, page, HOME_PAGE_SIZE).pipe(
            tap((result) => this.showPage(page, result.items)),
            catchError((error: unknown) => {
              const message = this.productService.getErrorMessage(error);
              this.pageError.set(message);
              this.pageStatus.set('error');
              if (this.catalogStatus() !== 'success') {
                this.catalogError.set(message);
                this.catalogStatus.set('error');
              }
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe();
    // CHANGED: the wishlist sync (shopping_cart/get for the hearts) is removed with the Home page hearts.

    // CHANGED: each shelf sends the Home products request (HOME_PRODUCT_FILTERS) with its own CATEGORY_ID
    // instead of loadPage(1, 8, categoryId); empty categories are skipped.
    toObservable(this.categories)
      .pipe(
        switchMap((categories) => {
          const candidates = categories.slice(0, SHELF_CANDIDATES);
          if (!candidates.length) return of<CategoryShelf[]>([]);
          return forkJoin(
            candidates.map((category) =>
              // Page requests are cached per category, so revisiting the home page costs no extra calls.
              this.productService
                .loadListingPage({ ...HOME_PRODUCT_FILTERS, categoryId: Number(category.id) }, 1, SHELF_PRODUCTS)
                .pipe(
                  map(
                    (page): Omit<CategoryShelf, 'art'> => ({
                      title: category.label,
                      category: `category-${category.id}`,
                      categoryId: category.id,
                      products: activeProducts(page.items, SHELF_PRODUCTS),
                    }),
                  ),
                  // One failing category must not hide the others.
                  catchError(() => of(null)),
                ),
            ),
          ).pipe(
            // CHANGED: then each shelf gets its artwork.
            map((shelves) =>
              withArt(
                shelves
                  .filter((shelf): shelf is Omit<CategoryShelf, 'art'> => shelf !== null && shelf.products.length > 0)
                  .slice(0, SHELF_COUNT),
              ),
            ),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe((shelves) => this.shelves.set(shelves));

    // CHANGED: the images of the products on screen (the current page, Recommended Items and the shelves), again
    // whenever another page is opened. One URL request per distinct image key (keys already loaded make none).
    effect(() => {
      const visible = [...this.bestDeals(), ...this.recommended(), ...this.shelves().flatMap((shelf) => shelf.products)];
      untracked(() => this.productImages.show(visible));
    });
  }

  /** Try again: the current page's request (the first page's, or a later page's in Best Deals for You). */
  // CHANGED: the page request (it reloaded the one Home request).
  protected retryLoad(): void {
    this.pageRetry.update((retry) => retry + 1);
  }

  /** Opens a page of Best Deals for You: its request (LIMIT=10, OFFSET=(page - 1) × 10). One page at a time. */
  // CHANGED (new)
  protected goToPage(page: number): void {
    const last = this.pages.lastPage();
    if (this.pageStatus() === 'loading' || page === this.page() || page < 1 || (last !== null && page > last)) return;
    this.reachedEnd.set(false);
    this.page.set(page);
  }

  /**
   * Shows a page's products: active ones not already listed on an earlier page. An empty page after page 1 is past the
   * end: the page before is the last one, and it is shown again (cached, no request) with "No more products".
   */
  // CHANGED (new)
  private showPage(page: number, items: readonly Product[]): void {
    const shown = this.pages.accept(page, items.slice(0, HOME_PAGE_SIZE), (product) => product.isActive !== false);
    if (shown === null) {
      // Pages are opened one after another, so the page before was read: shown again from the cache.
      this.reachedEnd.set(true);
      this.page.set(page - 1);
      return;
    }
    this.bestDeals.set(shown);
    if (page === 1) this.firstPageProducts.set(shown);
    this.pageStatus.set('success');
    this.catalogStatus.set('success');
  }
}
