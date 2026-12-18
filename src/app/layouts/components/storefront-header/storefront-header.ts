import { formatCurrency } from '@angular/common';
import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, LOCALE_ID, computed, inject, signal, viewChild,
} from '@angular/core';
import { Params, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { EMPTY, Subject, catchError, map, tap } from 'rxjs';
import { APP_ROUTES, SELLER_LOGIN_QUERY } from '@core/constants/app-routes';
import { AuthService } from '@core/services/auth.service';
import { CartService } from '@core/services/cart.service';
import { onMasterDataChange } from '@core/services/master-data-sync.service';
import { ProductCatalogService, ProductLookupOption } from '@core/services/product-catalog.service';
import { ProductImageDisplayService } from '@core/services/product-image-display.service';
import { MIN_SEARCH_LENGTH, SearchRecord, SearchResults, SearchService } from '@core/services/search.service';
import {
  SearchBox, SearchSuggestion, SearchSuggestionGroup, SearchSuggestions,
} from '@shared/components/search-box/search-box';
import { ClickOutside } from '@shared/directives/click-outside';
// CHANGED (new): the search stream shared with the listing screens (debounce, cancelling, error state).
import { IDLE_SEARCH, SearchState, searchState } from '@shared/utils/search-state';
import { BrandLogoDisplay } from '../../services/brand-logo-display.service';

// ---- Global search (CHANGED (new)) ----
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

/** The records of the modules the storefront shows (SEARCH_MODULES), in the API's order. */
// CHANGED (new)
function shownRecords({ modules }: SearchResults): SearchRecord[] {
  return modules.filter(({ module }) => searchModule(module) !== undefined).flatMap(({ records }) => records);
}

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
  // CHANGED: and the brand logo's, when the active logo only has an S3 key.
  // CHANGED: the brand logo through BrandLogoDisplay, shared with the footer.
  // BrandLogoDisplay uses ProductImageDisplayService to resolve the active logo's S3 fallback image.
  providers: [ProductImageDisplayService, BrandLogoDisplay],
})
export class StorefrontHeader {
  protected readonly auth = inject(AuthService);
  protected readonly cart = inject(CartService);
  private readonly productCatalog = inject(ProductCatalogService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly router = inject(Router);
  // CHANGED (new)
  private readonly searchService = inject(SearchService);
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
  /** The search of the typed text (see watchSearch): the shown modules' records once it succeeded. */
  // CHANGED: the shared SearchState (it held the records of the pages loaded so far and the next OFFSET).
  private readonly suggestionSearch = signal<SearchState<readonly SearchRecord[]>>(IDLE_SEARCH);
  /** "Try again": the failed search of the current text again (see watchSearch). */
  // CHANGED: it also carried "Show more results" pages, which the API does not have.
  private readonly searchRetries = new Subject<void>();
  /** The records the dropdown shows (none while a search loads or failed: a new text starts empty). */
  // CHANGED (new)
  private readonly searchRecords = computed<readonly SearchRecord[]>(() => {
    const state = this.suggestionSearch();
    return state.status === 'success' ? state.results : [];
  });
  /**
   * The search box's dropdown: a section per module of SEARCH_MODULES that found records (in that order), each record
   * with its image, title, brand · category, SKU and selling price.
   */
  // CHANGED (new)
  // CHANGED: never "Show more results": one search answers every record of the text.
  protected readonly searchSuggestions = computed<SearchSuggestions>(() => {
    const state = this.suggestionSearch();
    const records = this.searchRecords();
    const groups = Object.entries(SEARCH_MODULES).flatMap(([module, view]): SearchSuggestionGroup[] => {
      const items = records
        .filter((record) => record.module === module && view.link(record) !== null)
        .map((record) => this.searchSuggestion(record));
      return items.length ? [{ id: module, label: view.label, items }] : [];
    });
    return {
      term: state.term,
      status: state.status,
      groups,
      hasMore: false,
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

  // ---- Brand logo (CHANGED (new)) ----
  /**
   * The active logo uploaded in Logo Management (`brandLogo.src()`); null shows the default MileX logo. Loads it once
   * per session and falls back to its S3 key, then the default logo, when its image does not display.
   */
  // CHANGED: moved to BrandLogoDisplay (the footer shows the same logo); the behaviour is unchanged.
  protected readonly brandLogo = inject(BrandLogoDisplay);

  constructor() {
    this.loadCategories();
    // CHANGED (new)
    this.watchSearch();
    // CHANGED (new): another tab added, changed or deleted a category: the menu's list is read again, quietly.
    onMasterDataChange(['categories'], () => {
      if (this.categoriesStatus() !== 'loading') this.loadCategories({ quiet: true });
    });
  }

  /**
   * The global search, as the shared RxJS search stream of the typed text (searchState):
   * - map: too short text (and an Admin / Seller session) counts as empty, so it sends no request and closes the
   *   dropdown, cancelling a search still in flight;
   * - debounceTime / distinctUntilChanged: one request once typing pauses, never for the same text twice in a row;
   * - switchMap: a new text (or "Try again") cancels the request in flight, so an old answer never replaces a newer
   *   one. A new text starts with no results (the old text's are cleared);
   * - catchError (per request): a failed search shows its message and the stream keeps working;
   * - takeUntilDestroyed: everything stops with the header.
   */
  // CHANGED (new)
  // CHANGED: the shared searchState stream; no "Show more" pages (the API answers every record at once).
  private watchSearch(): void {
    toObservable(this.searchTerm)
      .pipe(
        map((term) => (this.canSearch(term.trim()) ? term : '')),
        searchState(
          (term) =>
            this.searchService.search(term).pipe(
              map(shownRecords),
            ),
          { refresh: this.searchRetries },
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((state) => this.suggestionSearch.set(state));
  }

  // CHANGED (new)
  private canSearch(term: string): boolean {
    return term.length >= MIN_SEARCH_LENGTH && this.searchSuggestionsEnabled();
  }

  /** Product and variant suggestions show only their name; other search modules keep their available details. */
  // CHANGED (new)
  private searchSuggestion(record: SearchRecord): SearchSuggestion {
    const nameOnly = record.module === 'PRODUCTS' || record.module === 'VARIANTS';
    const detail = [record.brandName, record.categoryName].filter(Boolean).join(' · ');
    return {
      id: searchRecordKey(record),
      label: record.title,
      ...(!nameOnly && detail ? { detail } : {}),
      ...(!nameOnly && record.sku ? { caption: `SKU: ${record.sku}` } : {}),
      ...(!nameOnly && record.price !== null ? { meta: formatCurrency(record.price, this.locale, '₹', 'INR', '1.0-0') } : {}),
      ...(nameOnly ? { showImage: false } : { imageSrc: null }),
    };
  }

  protected retryCategories(): void {
    this.loadCategories();
  }

  // CHANGED: `quiet` (categories changed in another tab) keeps the menu's categories on screen while they are read
  // again; if that read fails, they stay as they were.
  private loadCategories({ quiet = false } = {}): void {
    if (!quiet) {
      this.categoriesStatus.set('loading');
      this.categoriesError.set(null);
    }
    this.productCatalog.loadCategories().pipe(
      tap((categories) => {
        this.categories.set(categories);
        this.categoriesError.set(null);
        this.categoriesStatus.set('success');
      }),
      catchError((error: unknown) => {
        if (quiet && this.categoriesStatus() === 'success') return EMPTY;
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
    // CHANGED: logout (was clearSession): also ends the login's refresh cookie and its "Remember me", in every tab.
    this.auth.logout();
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
    const record = this.searchRecords().find((candidate) => searchRecordKey(candidate) === suggestion.id);
    const link = record ? searchModule(record.module)?.link(record) : null;
    if (link) void this.router.navigate([...link.commands], link.queryParams ? { queryParams: link.queryParams } : {});
  }

  /** "Try again": the failed search of the current text. */
  // CHANGED (new)
  // CHANGED: no "Show more results" (loadMoreSearchResults is removed: the API has no further pages).
  protected retrySearch(): void {
    if (this.suggestionSearch().status === 'error') this.searchRetries.next();
  }
}
