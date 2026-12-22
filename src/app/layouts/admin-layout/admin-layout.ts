import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { Router, RouterLink, RouterOutlet } from '@angular/router';
import { Subject, map } from 'rxjs';
import { APP_ROUTES } from '@core/constants/app-routes';
import { AuthService } from '@core/services/auth.service';
import { ProductImageDisplayService } from '@core/services/product-image-display.service';
import {
  MIN_SEARCH_LENGTH, SearchModule, SearchRecord, SearchResults, SearchService, moduleRecords,
} from '@core/services/search.service';
import {
  SearchBox, SearchSuggestion, SearchSuggestionGroup, SearchSuggestions,
} from '@shared/components/search-box/search-box';
import { ClickOutside } from '@shared/directives/click-outside';
import { IDLE_SEARCH, SEARCH_QUERY_PARAM, SearchState, searchState } from '@shared/utils/search-state';
import { Sidebar, SidebarLink } from '../components/sidebar/sidebar';
import { BrandLogoDisplay } from '../services/brand-logo-display.service';

// ---- CHANGED (new): the header's global search ----

/** A module the header search lists: its dropdown heading and the screen its records open (with `?q=`). */
interface HeaderSearchTarget {
  module: SearchModule;
  label: string;
  path: string;
}

/**
 * The modules each role can open, in dropdown order. A Seller only has the screens roleMatchGuard lets them open
 * (products, variants, orders, returns). CUSTOMERS, REFUNDS and SHIPMENTS have no screen in this area, so
 * they are not listed. Any other session (e.g. a customer on Checkout, which uses this layout) searches products in the store.
 */
const ADMIN_TARGETS: readonly HeaderSearchTarget[] = [
  { module: 'PRODUCTS', label: 'Products', path: '/admin/products/all' },
  { module: 'VARIANTS', label: 'Product variants', path: '/admin/products/variants' },
  { module: 'ORDERS', label: 'Orders', path: '/admin/orders' },
  { module: 'RETURNS', label: 'Return requests', path: '/admin/returns' },
  { module: 'CATEGORIES', label: 'Categories', path: '/admin/categories' },
  { module: 'BRANDS', label: 'Brands', path: '/admin/brands' },
  { module: 'SELLERS', label: 'Sellers', path: '/admin/sellers' },
];
// CHANGED: no SELLERS: Seller Verification is Admin only.
const SELLER_MODULES: readonly SearchModule[] = ['PRODUCTS', 'VARIANTS', 'ORDERS', 'RETURNS'];
const STORE_TARGETS: readonly HeaderSearchTarget[] = [
  { module: 'PRODUCTS', label: 'Products', path: APP_ROUTES.products },
];

/** One dropdown record and the screen it opens. */
interface HeaderSearchResult {
  target: HeaderSearchTarget;
  record: SearchRecord;
}

function resultKey({ record }: HeaderSearchResult): string {
  return `${record.module}:${record.id}`;
}

@Component({
  selector: 'app-admin-layout',
  // CHANGED: ClickOutside closes the toolbar account menu (same pattern as the storefront header).
  // CHANGED: SearchBox, the header's global search.
  imports: [ClickOutside, RouterLink, RouterOutlet, SearchBox, Sidebar],
  templateUrl: './admin-layout.html',
  styleUrl: './admin-layout.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // CHANGED (new): the toolbar logo, as the store header shows it (BrandLogoDisplay signs an S3 key through
  // ProductImageDisplayService). Every page that shows images provides its own ProductImageDisplayService.
  providers: [ProductImageDisplayService, BrandLogoDisplay],
})
export class AdminLayout {
  // CHANGED (new): AuthService is injected so the sidebar menu can depend on the user's role.
  private readonly auth = inject(AuthService);
  /**
   * The logo from Logo Management (the newest active logo), for Admin and Seller logins alike; null keeps the toolbar's
   * own "milex" badge (no active logo, not loaded yet, logo/get failed, or its image cannot be displayed).
   */
  // CHANGED (new): the user's request; shared with the store header, footer and the Seller Center toolbar.
  protected readonly brandLogo = inject(BrandLogoDisplay);
  private readonly router = inject(Router);
  // CHANGED (new)
  private readonly searchService = inject(SearchService);
  private readonly destroyRef = inject(DestroyRef);

  // CHANGED (new): toolbar account details come from the signed-in user (was hard-coded "Sujan Saha / Admin").
  protected readonly isAuthenticated = this.auth.isAuthenticated;
  protected readonly displayName = computed(() => {
    const user = this.auth.user();
    if (!user) return '';
    return (
      user.userName?.trim() ||
      `${user.firstName} ${user.lastName}`.trim() ||
      user.email.trim() ||
      this.roleLabel()
    );
  });
  /** USER_TYPE as a label, e.g. ADMIN → "Admin", SELLER → "Seller". */
  protected readonly roleLabel = computed(() =>
    (this.auth.userType() ?? '')
      .toLowerCase()
      .replace(/\b\w/g, (character) => character.toUpperCase()),
  );
  /** Up to two initials, e.g. "Sujan Saha" → "SS", "sujan.saha@milex.in" → "SS", "admin" → "A". */
  protected readonly initials = computed(() => {
    const words = this.displayName().split('@')[0].split(/[\s._-]+/).filter(Boolean);
    const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words;
    return letters.map((word) => word.charAt(0)).join('').toUpperCase();
  });
  protected readonly accountMenuOpen = signal(false);
  protected readonly logoutIcon = 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9';

  private readonly productLinks: SidebarLink = {
    label: 'Products',
    path: '/admin/products',
    icon: 'products',
    children: [
      { label: 'All Products', path: '/admin/products/all' },
      { label: 'Add Product', path: '/admin/products/new' },
      { label: 'Variants', path: '/admin/products/variants' },
    ],
  };

  // CHANGED (new): shared by the Admin and Seller menus.
  private readonly orderManagementLink: SidebarLink = {
    label: 'Order Management',
    path: '/admin/orders',
    icon: 'orders',
  };

  // CHANGED (new): shared by the Admin and Seller menus.
  private readonly returnRequestLink: SidebarLink = {
    label: 'Return Request',
    path: '/admin/returns',
    icon: 'returns',
  };

  private readonly adminLinks: SidebarLink[] = [
    { label: 'Dashboard', path: '/admin/dashboard', icon: 'dashboard' },
    this.productLinks,
    // CHANGED (new): Admin only (not in the Seller menu).
    { label: 'Categories', path: '/admin/categories', icon: 'categories' },
    // CHANGED (new): Admin only (not in the Seller menu).
    { label: 'Subcategories', path: '/admin/subcategories', icon: 'categories' },
    // CHANGED (new): Admin only (not in the Seller menu).
    { label: 'Brands', path: '/admin/brands', icon: 'brands' },
    // CHANGED (new): Admin only (not in the Seller menu).
    { label: 'Colours', path: '/admin/colours', icon: 'colours' },
    // CHANGED (new): Admin only (not in the Seller menu).
    { label: 'Materials', path: '/admin/materials', icon: 'materials' },
    // CHANGED (new): Admin only (not in the Seller menu).
    { label: 'Sizes', path: '/admin/sizes', icon: 'sizes' },
    // CHANGED (new): Admin only (not in the Seller menu). The tax rates the product forms list.
    { label: 'Tax Rates', path: '/admin/tax-rates', icon: 'tax-rates' },
    // CHANGED (new): Admin only (not in the Seller menu).
    { label: 'Business Types', path: '/admin/business-types', icon: 'business-types' },
    // CHANGED (new): Admin only (not in the Seller menu). The Home screen banners.
    { label: 'Banners', path: '/admin/banners', icon: 'banners' },
    { label: 'Offers & Discounts', path: '/admin/offers', icon: 'offers' },
    { label: 'Logo Management', path: '/admin/logos', icon: 'logos' },
    // { label: 'Shopping Cart', path: '/cart', icon: 'cart' },/
    this.orderManagementLink,
    this.returnRequestLink,
    // CHANGED: Admin only (not in the Seller menu).
    { label: 'Seller Verification', path: '/admin/sellers', icon: 'sellers' },
    // CHANGED (new): Admin only (not in the Seller menu). The customers' support requests.
    { label: 'Help & Support', path: '/admin/support', icon: 'support' },
    // CHANGED: My Orders is removed: it is a customer screen (/orders, customer login only). Admins manage
    // orders in Order Management.
  ];

  // CHANGED: Sellers may use product management, order management and return requests in this area (see
  // roleMatchGuard), so only those menus are shown to them, in the same order as the Admin menu; every other entry
  // (Seller Verification included) would just bounce them back out. Admins keep the full menu.
  private readonly sellerLinks: SidebarLink[] = [
    this.productLinks,
    this.orderManagementLink,
    this.returnRequestLink,
  ];

  protected readonly links: SidebarLink[] =
    this.auth.user()?.userType?.trim().toUpperCase() === 'SELLER'
      ? this.sellerLinks
      : this.adminLinks;

  // ---- CHANGED (new): the header's global search (GET search) ----

  /** The modules this session can open, in dropdown order. */
  private readonly searchTargets = computed<readonly HeaderSearchTarget[]>(() => {
    const role = this.auth.userType()?.trim().toUpperCase();
    if (role === 'ADMIN') return ADMIN_TARGETS;
    if (role === 'SELLER') return ADMIN_TARGETS.filter((target) => SELLER_MODULES.includes(target.module));
    return STORE_TARGETS;
  });
  protected readonly searchPlaceholder = computed(() => {
    const role = this.auth.userType()?.trim().toUpperCase();
    if (role === 'ADMIN') return 'Search products, orders, returns, sellers...';
    // CHANGED: no "sellers" (Seller Verification is Admin only).
    if (role === 'SELLER') return 'Search products, variants, orders, returns...';
    return 'Search products...';
  });
  protected readonly searchTerm = signal('');
  private readonly searchRetries = new Subject<void>();
  private readonly headerSearch = signal<SearchState<readonly HeaderSearchResult[]>>(IDLE_SEARCH);
  private readonly searchResults = computed(() => {
    const state = this.headerSearch();
    return state.status === 'success' ? state.results : [];
  });
  /** The dropdown: a section per module with records, each record opening its screen. */
  protected readonly searchSuggestions = computed<SearchSuggestions>(() => {
    const state = this.headerSearch();
    const groups = this.searchTargets().flatMap((target): SearchSuggestionGroup[] => {
      const items = this.searchResults()
        .filter((result) => result.target === target)
        .map((result) => this.suggestion(result));
      return items.length ? [{ id: target.module, label: target.label, items }] : [];
    });
    return {
      term: state.term,
      status: state.status,
      groups,
      hasMore: false,
      ...(state.status === 'error' ? { error: 'Search is not available right now.' } : {}),
    };
  });

  constructor() {
    // The shared search stream (debounce, distinct text, switchMap cancelling the older request, per-request errors);
    // text shorter than MIN_SEARCH_LENGTH sends no request. Ends with the layout (takeUntilDestroyed).
    toObservable(this.searchTerm)
      .pipe(
        map((term) => (term.trim().length >= MIN_SEARCH_LENGTH ? term : '')),
        searchState((term) => this.searchService.search(term).pipe(
          map((results) => this.headerResults(results)),
        ), { refresh: this.searchRetries }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((state) => this.headerSearch.set(state));
  }

  /** A record chosen in the dropdown: its screen, searching its title (that screen shows the matching records). */
  protected openSearchResult(suggestion: SearchSuggestion): void {
    const result = this.searchResults().find((candidate) => resultKey(candidate) === suggestion.id);
    if (result) this.openTarget(result.target, result.record.title);
  }

  /** Enter: the first module with results (else the first this session can open), searching the typed text. */
  protected submitSearch(text: string): void {
    const term = text.trim();
    if (!term) return;
    const target = this.searchResults()[0]?.target ?? this.searchTargets()[0];
    if (target) this.openTarget(target, term);
  }

  protected retrySearch(): void {
    if (this.headerSearch().status === 'error') this.searchRetries.next();
  }

  private openTarget(target: HeaderSearchTarget, text: string): void {
    this.searchTerm.set('');
    void this.router.navigate([target.path], { queryParams: { [SEARCH_QUERY_PARAM]: text } });
  }

  /** The records of the modules this session can open, in dropdown order. */
  private headerResults(results: SearchResults): HeaderSearchResult[] {
    return this.searchTargets().flatMap((target) =>
      moduleRecords(results, target.module).map((record) => ({ target, record })),
    );
  }

  private suggestion(result: HeaderSearchResult): SearchSuggestion {
    const { record } = result;
    const nameOnly = record.module === 'PRODUCTS' || record.module === 'VARIANTS';
    const detail = [record.brandName, record.categoryName].filter(Boolean).join(' · ');
    return {
      id: resultKey(result),
      label: record.title,
      ...(!nameOnly && detail ? { detail } : {}),
      ...(!nameOnly && record.sku ? { caption: `SKU: ${record.sku}` } : {}),
      ...(nameOnly ? { showImage: false } : { imageSrc: null }),
    };
  }

  protected toggleAccountMenu(): void {
    this.accountMenuOpen.update((isOpen) => !isOpen);
  }

  protected closeAccountMenu(): void {
    this.accountMenuOpen.set(false);
  }

  // CHANGED (new): Logout clears the session (user, token and per-user data) and opens the login screen.
  protected logout(): void {
    this.closeAccountMenu();
    // CHANGED: logout (was clearSession): also ends the login's refresh cookie and its "Remember me", in every tab.
    this.auth.logout();
    void this.router.navigateByUrl(APP_ROUTES.login);
  }
}
