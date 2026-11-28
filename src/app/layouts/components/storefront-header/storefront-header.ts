import { formatCurrency } from '@angular/common';
import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, LOCALE_ID, computed, inject, signal, viewChild,
} from '@angular/core';
import { Params, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import {
  EMPTY, Observable, Subject, catchError, debounceTime, defer, distinctUntilChanged, filter, map, merge, share,
  switchMap, takeUntil, tap,
} from 'rxjs';
import { APP_ROUTES, SELLER_LOGIN_QUERY } from '@core/constants/app-routes';
import { AuthService } from '@core/services/auth.service';
import { CartService } from '@core/services/cart.service';
import { ProductCatalogService, ProductLookupOption } from '@core/services/product-catalog.service';
import { ProductImageDisplayService } from '@core/services/product-image-display.service';
import { MIN_SEARCH_LENGTH, SEARCH_PAGE_SIZE, SearchRecord, SearchService } from '@core/services/search.service';
import {
  SearchBox, SearchSuggestion, SearchSuggestionGroup, SearchSuggestions,
} from '@shared/components/search-box/search-box';
import { ClickOutside } from '@shared/directives/click-outside';

// ---- Global search (CHANGED (new)) ----
/** Typing pauses this long before the search API is called. */
const SEARCH_DEBOUNCE_MS = 300;
/** A failed search: never the API's own text (e.g. "Access token is required"), which means nothing to a shopper. */
const SEARCH_ERROR = 'Search is not available right now. Please try again.';

/** Where a search record opens: router commands and query parameters. */
interface SearchLink {
  commands: readonly (string | number)[];
  queryParams?: Params;
}

/**
 * The global search modules the storefront shows, as dropdown sections in this order: each section's heading and the
 * page a record opens (null: the record cannot be opened, so it is not listed). Records of other modules (orders,
 * sellers, brands…) are not shown here; a module is added with one entry.
 */
const SEARCH_MODULES: Readonly<Record<string, { label: string; link: (record: SearchRecord) => SearchLink | null }>> = {
  // RECORD_ID is the product's ID: its product page.
  PRODUCTS: { label: 'Products', link: (record) => ({ commands: [APP_ROUTES.products, record.id] }) },
  // A variant opens its product's page, when the record names the product (PRODUCT_ID).
  VARIANTS: {
    label: 'Product variants',
    link: (record) => (record.productId ? { commands: [APP_ROUTES.products, record.productId] } : null),
  },
  // RECORD_ID is the category's ID: the product list of that category (as the header's category links).
  CATEGORIES: {
    label: 'Categories',
    link: (record) => ({ commands: [APP_ROUTES.products], queryParams: { category: String(record.id) } }),
  },
};

/** The storefront view of a module, if it shows that module. */
function searchModule(module: string): (typeof SEARCH_MODULES)[string] | undefined {
  return Object.hasOwn(SEARCH_MODULES, module) ? SEARCH_MODULES[module] : undefined;
}

/** A record's key in the dropdown: its module and RECORD_ID (IDs repeat across modules). */
function searchRecordKey(record: SearchRecord): string {
  return `${record.module}:${record.id}`;
}

/** The search the dropdown shows: its text, the latest request's status, the records found so far and the next OFFSET. */
interface HeaderSearchState {
  term: string;
  status: SearchSuggestions['status'];
  records: readonly SearchRecord[];
  nextOffset: number;
  hasMore: boolean;
}

const IDLE_SEARCH: HeaderSearchState = { term: '', status: 'idle', records: [], nextOffset: 0, hasMore: false };

interface AccountLink {
  label: string;
  route: string;
  /** SVG path data on a 24x24 grid (stroke icon). */
  icon: string;
}

@Component({
  selector: 'app-storefront-header',
  imports: [ClickOutside, RouterLink, RouterLinkActive, SearchBox],
  templateUrl: './storefront-header.html',
  styleUrl: './storefront-header.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // CHANGED (new): the search results' product images (signed S3 URLs).
  providers: [ProductImageDisplayService],
})
export class StorefrontHeader {
  protected readonly auth = inject(AuthService);
  protected readonly cart = inject(CartService);
  private readonly productCatalog = inject(ProductCatalogService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly router = inject(Router);
  // CHANGED (new)
  private readonly searchService = inject(SearchService);
  private readonly productImages = inject(ProductImageDisplayService);
  private readonly locale = inject(LOCALE_ID);
  protected readonly routes = APP_ROUTES;
  protected readonly sellerLoginQuery = SELLER_LOGIN_QUERY;
  protected readonly categories = signal<ProductLookupOption[]>([]);
  protected readonly categoriesStatus = signal<'loading' | 'success' | 'error'>('loading');
  protected readonly categoriesError = signal<string | null>(null);
  protected readonly accountLinks: readonly AccountLink[] = [
    { label: 'My Orders', route: APP_ROUTES.orders, icon: 'M3 4h18v4H3zM5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4' },
    { label: 'My Addresses', route: APP_ROUTES.deliveryAddress, icon: 'M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11ZM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z' },
    { label: 'Offers / Discounts', route: APP_ROUTES.offers, icon: 'M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4ZM7.5 7.5h.01' },
    { label: 'My Account', route: APP_ROUTES.account, icon: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21a8 8 0 0 1 16 0' },
    { label: 'Help & Support', route: APP_ROUTES.support, icon: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17h.01' },
  ];
  /**
   * My Orders and Track Order open the customer order history (/orders, customer login only): shown to customers
   * and to visitors (who sign in first), never to an Admin or Seller account.
   */
  // CHANGED (new)
  protected readonly showCustomerOrders = computed(
    () => !this.auth.isAuthenticated() || this.auth.user()?.userType?.trim().toUpperCase() === 'CUSTOMER',
  );
  /** The account menu's links; My Orders only for customers. */
  // CHANGED (new)
  protected readonly visibleAccountLinks = computed(() =>
    this.accountLinks.filter((link) => link.route !== APP_ROUTES.orders || this.showCustomerOrders()),
  );
  protected readonly logoutIcon = 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9';
  protected readonly userName = computed(() => {
    const user = this.auth.user();
    return user ? `${user.firstName} ${user.lastName}`.trim() : '';
  });
  protected readonly searchTerm = signal('');
  /**
   * Search suggestions are for guests and customers (this storefront's shoppers). An Admin or Seller looking at the
   * storefront keeps the plain search (Enter opens the product list), so their own search is not affected.
   */
  // CHANGED (new)
  protected readonly searchSuggestionsEnabled = this.showCustomerOrders;
  private readonly searchState = signal<HeaderSearchState>(IDLE_SEARCH);
  /** "Show more results" and "Try again": a page of the current text (see watchSearch). */
  private readonly searchPages = new Subject<{ term: string; offset: number }>();
  /**
   * The search box's dropdown: a section per module of SEARCH_MODULES that found records (in that order), each record
   * with its image, title, brand · category, SKU and selling price.
   */
  // CHANGED (new)
  protected readonly searchSuggestions = computed<SearchSuggestions>(() => {
    const state = this.searchState();
    const groups = Object.entries(SEARCH_MODULES).flatMap(([module, view]): SearchSuggestionGroup[] => {
      const items = state.records
        .filter((record) => record.module === module && view.link(record) !== null)
        .map((record) => this.searchSuggestion(record));
      return items.length ? [{ id: module, label: view.label, items }] : [];
    });
    return {
      term: state.term,
      status: state.status,
      groups,
      hasMore: state.hasMore,
      ...(state.status === 'error' ? { error: SEARCH_ERROR } : {}),
    };
  });
  protected readonly supportMenuOpen = signal(false);
  protected readonly accountMenuOpen = signal(false);
  protected readonly moreMenuOpen = signal(false);
  protected readonly mobileCategoriesOpen = signal(false);
  protected readonly categoryPopupPosition = signal({ left: 8, top: 0, maxHeight: 0 });
  protected readonly moreMenuPosition = signal({ left: 0, top: 0 });
  private readonly moreTrigger = viewChild.required<ElementRef<HTMLButtonElement>>('moreTrigger');

  constructor() {
    this.loadCategories();
    // CHANGED (new)
    this.watchSearch();
  }

  /**
   * The global search, as an RxJS stream of the typed text:
   * - debounceTime: waits until typing pauses; distinctUntilChanged: the same text is not searched twice in a row.
   * - filter: empty, whitespace-only or too short text (and an Admin / Seller session) sends no request; it clears the
   *   dropdown instead, and cancels a search still in flight (takeUntil).
   * - switchMap: a new text (or "Show more" / "Try again") cancels the request in flight, so an old answer never
   *   replaces a newer one. A new text starts with no results (the old text's are cleared).
   * - catchError (per request): a failed search shows its message and the stream keeps working.
   * - takeUntilDestroyed: everything stops with the header.
   */
  // CHANGED (new)
  private watchSearch(): void {
    const terms$ = toObservable(this.searchTerm).pipe(
      map((term) => term.trim()),
      debounceTime(SEARCH_DEBOUNCE_MS),
      distinctUntilChanged(),
      share(),
    );
    const cleared$ = terms$.pipe(filter((term) => !this.canSearch(term)));

    cleared$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.searchState.set(IDLE_SEARCH));

    merge(
      terms$.pipe(
        filter((term) => this.canSearch(term)),
        map((term) => ({ term, offset: 0 })),
      ),
      this.searchPages,
    )
      .pipe(
        switchMap((request) => this.loadSearchPage(request).pipe(takeUntil(cleared$))),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();
  }

  // CHANGED (new)
  private canSearch(term: string): boolean {
    return term.length >= MIN_SEARCH_LENGTH && this.searchSuggestionsEnabled();
  }

  /**
   * One page of a search: OFFSET 0 starts the text with no results; a later page keeps the records shown while it
   * loads and adds its new ones. "Show more" is offered while a shown module returned a full page.
   */
  // CHANGED (new)
  private loadSearchPage({ term, offset }: { term: string; offset: number }): Observable<unknown> {
    return defer(() => {
      this.searchState.update((state) =>
        offset === 0 ? { ...IDLE_SEARCH, term, status: 'loading' } : { ...state, status: 'loading' },
      );
      return this.searchService.search(term, SEARCH_PAGE_SIZE, offset);
    }).pipe(
      tap((page) => {
        const shownModules = page.modules.filter(({ module }) => searchModule(module) !== undefined);
        const added = shownModules.flatMap(({ records }) => records);
        this.searchState.update((state) => {
          const known = new Set(state.records.map(searchRecordKey));
          return {
            term,
            status: 'success',
            records: [...state.records, ...added.filter((record) => !known.has(searchRecordKey(record)))],
            nextOffset: page.nextOffset,
            hasMore: shownModules.some((module) => module.hasMore),
          };
        });
        this.productImages.show(added);
      }),
      catchError(() => {
        this.searchState.update((state) => ({ ...state, status: 'error' }));
        return EMPTY;
      }),
    );
  }

  /** A record as a dropdown row: image, title, brand · category, SKU and selling price. */
  // CHANGED (new)
  private searchSuggestion(record: SearchRecord): SearchSuggestion {
    const detail = [record.brandName, record.categoryName].filter(Boolean).join(' · ');
    return {
      id: searchRecordKey(record),
      label: record.title,
      ...(detail ? { detail } : {}),
      ...(record.sku ? { caption: `SKU: ${record.sku}` } : {}),
      ...(record.price !== null ? { meta: formatCurrency(record.price, this.locale, '₹', 'INR', '1.0-0') } : {}),
      imageSrc: this.productImages.src(record),
    };
  }

  protected retryCategories(): void {
    this.loadCategories();
  }

  private loadCategories(): void {
    this.categoriesStatus.set('loading');
    this.categoriesError.set(null);
    this.productCatalog.loadCategories().pipe(
      tap((categories) => {
        this.categories.set(categories);
        this.categoriesStatus.set('success');
      }),
      catchError((error: unknown) => {
        this.categoriesError.set(this.productCatalog.getErrorMessage(error));
        this.categoriesStatus.set('error');
        return EMPTY;
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe();
  }

  protected toggleAccountMenu(): void {
    this.accountMenuOpen.update((isOpen) => !isOpen);
  }

  protected closeAccountMenu(): void {
    this.accountMenuOpen.set(false);
  }

  protected logout(): void {
    this.auth.clearSession();
    this.closeAccountMenu();
    void this.router.navigateByUrl(this.routes.home);
  }

  protected toggleSupportMenu(): void {
    this.supportMenuOpen.update((isOpen) => !isOpen);
  }

  protected closeSupportMenu(): void {
    this.supportMenuOpen.set(false);
  }

  protected toggleMoreMenu(): void {
    if (!this.moreMenuOpen()) {
      const { left, bottom } = this.moreTrigger().nativeElement.getBoundingClientRect();
      const menuWidth = 11 * 16;
      this.moreMenuPosition.set({
        left: Math.min(left, Math.max(8, window.innerWidth - menuWidth - 8)),
        top: bottom + 4,
      });
    }
    this.moreMenuOpen.update((isOpen) => !isOpen);
  }

  protected closeMoreMenu(): void {
    this.moreMenuOpen.set(false);
  }

  protected toggleMobileCategories(event: MouseEvent): void {
    if (this.mobileCategoriesOpen()) {
      this.closeMobileCategories();
      return;
    }

    const trigger = event.currentTarget;
    if (trigger instanceof HTMLElement) {
      // Measure the visible header control that opened this popup.
      const bounds = trigger.getBoundingClientRect();
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;
      const popupWidth = Math.min(19 * 16, viewportWidth - (viewportWidth <= 575.98 ? 3 * 16 : 0));
      const left = Math.min(Math.max(8, bounds.left), Math.max(8, viewportWidth - popupWidth - 8));
      const top = bounds.bottom;
      const maxHeight = Math.max(0, Math.min(viewportHeight * 0.7, viewportHeight - top - 8));
      this.categoryPopupPosition.set({ left, top, maxHeight });
    }

    this.mobileCategoriesOpen.set(true);
  }

  protected closeMobileCategories(): void {
    this.mobileCategoriesOpen.set(false);
  }

  protected search(searchTerm: string): void {
    void this.router.navigate([this.routes.products], {
      queryParams: { q: searchTerm || null },
    });
  }

  /**
   * The search text changed (typing feeds the suggestions). Emptied while the Products page shows a search (?q=): that
   * page shows its product listing again.
   */
  // CHANGED (new)
  protected updateSearchText(text: string): void {
    this.searchTerm.set(text);
    if (text.trim()) return;
    const url = this.router.parseUrl(this.router.url);
    const path = url.root.children['primary']?.segments.map((segment) => segment.path).join('/');
    if (`/${path}` === this.routes.products && url.queryParams['q']) {
      void this.router.navigate([this.routes.products], {
        queryParams: { q: null, page: null },
        queryParamsHandling: 'merge',
      });
    }
  }

  /** A search result was chosen: the page of its module (a product's: /products/<RECORD_ID>). */
  // CHANGED (new)
  protected openSearchResult(suggestion: SearchSuggestion): void {
    const record = this.searchState().records.find((candidate) => searchRecordKey(candidate) === suggestion.id);
    const link = record ? searchModule(record.module)?.link(record) : null;
    if (link) void this.router.navigate([...link.commands], link.queryParams ? { queryParams: link.queryParams } : {});
  }

  // CHANGED (new)
  protected loadMoreSearchResults(): void {
    const state = this.searchState();
    if (state.status === 'success' && state.hasMore) this.searchPages.next({ term: state.term, offset: state.nextOffset });
  }

  /** "Try again": the request that failed (the first page, or the page "Show more" asked for). */
  // CHANGED (new)
  protected retrySearch(): void {
    const state = this.searchState();
    if (state.status === 'error') this.searchPages.next({ term: state.term, offset: state.nextOffset });
  }
}