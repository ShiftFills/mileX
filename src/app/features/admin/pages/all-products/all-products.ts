import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, TemplateRef, WritableSignal, afterNextRender,
  computed, inject, linkedSignal, signal, viewChild,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import {
  EMPTY, Observable, Subject, catchError, defer, distinctUntilChanged, finalize, fromEvent, map, merge, of, shareReplay,
  switchMap, tap, throwError,
} from 'rxjs';
import { Badge } from '@shared/components/badge/badge';
import { Button } from '@shared/components/button/button';
import { Card } from '@shared/components/card/card';
import { Checkbox } from '@shared/components/checkbox/checkbox';
import { Dialog } from '@shared/components/dialog/dialog';
import { Input } from '@shared/components/input/input';
import { LoadingSpinner } from '@shared/components/loading-spinner/loading-spinner';
import { Pagination } from '@shared/components/pagination/pagination';
import { Select } from '@shared/components/select/select';
import { Table, TableCellContext, TableColumn, TableHeaderContext } from '@shared/components/table/table';
import { ClickOutside } from '@shared/directives/click-outside';
import { AuthService } from '@core/services/auth.service';
import { onMasterDataChange } from '@core/services/master-data-sync.service';
import {
  ProductCatalogService,
  ProductListingFilters,
  ProductListingReadOptions,
  ProductListingStatus,
  ProductLookupOption,
} from '@core/services/product-catalog.service';
import { ProductImageDisplayService, ProductImageSource } from '@core/services/product-image-display.service';
import { SearchService, moduleRecordIds } from '@core/services/search.service';
import { ToastService } from '@core/services/toast.service';
import { SellerOnboardingService } from '@features/seller/services/seller-onboarding.service';
import { applySearchFromUrl, loadEach, screenSearch, searchErrorMessage } from '@shared/utils/search-state';
import {
  VARIANT_OPTIONS,
  variantImageSource,
  variantImageUrl,
  variantOptionValue,
  variantText,
} from '@features/products/components/product-variant-selector/product-variant-selector';
import { PaginatedResponse, Product } from '@shared/models';
import { AdminProductRow } from '../../data/admin-products';
import { ProductVariant, ProductVariantService } from '../../services/product-variant.service';
// CHANGED (new): Edit selected.
import {
  EDIT_PRODUCTS_IDS_PARAM, EditProductsNavigationState, MAX_PRODUCTS_PER_EDIT,
} from '../edit-products/edit-products.model';

interface ProductEditForm {
  name: string;
  sku: string;
  category: string;
  brand: string;
  price: string;
  stock: string;
  status: AdminProductRow['status'];
}

const DEFAULT_PAGE_SIZE = 5;
const PAGE_SIZES = [5, 10, 20] as const;
/** Room (px) a row menu needs above its ⋮ button; with less it opens below the button. */
// CHANGED (new)
const ACTION_MENU_ROOM = 96;

/** A row's image fields as ProductImageDisplayService reads them (`image` is the catalog's imageUrl). */
// CHANGED (new)
function imageSource(row: AdminProductRow): ProductImageSource {
  return { imageKey: row.imageKey, imagePath: row.imagePath, imageUrl: row.image };
}

type ProductStatusTab = 'All' | 'Active' | 'Inactive';

// CHANGED (new): the status tab sent to the API as STATUS (null: no STATUS is sent).
// CHANGED: one map per login. The Admin listing API takes `STATUS=ACTIVE`, `STATUS=INACTIVE` and, for All,
// `STATUS=-1`; a Seller's listing is unchanged (ACTIVE / INACTIVE, All sends no STATUS).
const ADMIN_LISTING_STATUS: Readonly<Record<ProductStatusTab, ProductListingStatus | null>> = {
  All: -1,
  Active: 'ACTIVE',
  Inactive: 'INACTIVE',
};
const SELLER_LISTING_STATUS: Readonly<Record<ProductStatusTab, ProductListingStatus | null>> = {
  All: null,
  Active: 'ACTIVE',
  Inactive: 'INACTIVE',
};
/**
 * A products/get read that goes to the API even when the page was read before (see loadProductPage): after a switch
 * of tab, filter or page size the listing shows the API's current data (a product activated, deactivated or edited
 * meanwhile), never a page kept from an earlier visit to that tab.
 */
// CHANGED (new): switching back to a tab showed the page read earlier, with no API call.
const FRESH_READ: ProductListingReadOptions = { fresh: true };

// CHANGED (new): everything one products/get request depends on.
interface ProductPageRequest {
  page: number;
  pageSize: number;
  category: string;
  brand: string;
  status: ProductStatusTab;
  retry: number;
}

interface ProductFilterLookup {
  status: 'loading' | 'success' | 'error';
  options: ProductLookupOption[];
  error: string | null;
}

// CHANGED (new): the Variants dialog for one product row.
interface VariantDialogState {
  product: AdminProductRow;
  status: 'loading' | 'success' | 'error';
  variants: readonly ProductVariant[];
  error: string | null;
}

/** One variant as the Variants dialog shows it (no seller, creator or other internal IDs). */
interface VariantRow {
  id: string;
  name: string;
  sku: string;
  options: { label: string; value: string }[];
  price: string;
  stock: number;
  status: AdminProductRow['status'];
  image: string;
  // CHANGED (new): the variant's S3 key or legacy URL, shown through ProductImageDisplayService.
  imageSource: ProductImageSource;
}

/** Prices as the product table shows them, e.g. "₹6,000". */
// CHANGED (new): shared by the product rows and the Variants dialog (same format as before).
function formatPrice(price: number): string {
  return `₹${price.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

// CHANGED (new): the variant STATUS shown with the same labels and badge tones as the product status.
function variantStatus(status: string): AdminProductRow['status'] {
  const value = status.trim().toUpperCase();
  return value === 'ACTIVE' ? 'Active' : value === 'INACTIVE' ? 'Inactive' : 'Unknown';
}

function mapVariantRow(variant: ProductVariant): VariantRow {
  return {
    id: variant.id,
    name: variant.name,
    sku: variantText(variant.sku) || '—',
    // Size, colour and material only when the variant has them.
    options: VARIANT_OPTIONS.map(({ key, label }) => ({ label, value: variantOptionValue(variant, key) }))
      .filter((option) => option.value),
    price: formatPrice(variant.price),
    stock: variant.stock,
    status: variantStatus(variant.status),
    image: variantImageUrl(variant),
    imageSource: variantImageSource(variant),
  };
}

function mapAdminProduct(product: Product): AdminProductRow {
  const id = Number(product.id);
  if (!Number.isSafeInteger(id)) {
    throw new Error(`The products API returned an invalid product ID: ${product.id}`);
  }

  return {
    id,
    name: product.name,
    sku: product.sku || '—',
    ...(product.productCodeId ? { productCodeId: product.productCodeId } : {}),
    // CHANGED: the names (CATEGORY_NAME, BRAND_NAME; on the product, else its VARIANTS), '—' without one. It showed
    // product.category / product.brand, which are built from the IDs ("category-1", "brand-1").
    category: product.categoryName || '—',
    brand: product.brandName || '—',
    price: formatPrice(product.price),
    stock: product.stockLeft ?? null,
    status:
      product.isActive === undefined
        ? 'Unknown'
        : product.isActive
          ? 'Active'
          : 'Inactive',
    image: product.imageUrl,
    ...(product.imageKey ? { imageKey: product.imageKey } : {}),
    ...(product.imagePath ? { imagePath: product.imagePath } : {}),
    // CHANGED (new): the IDs products/delete identifies the product by.
    ...(product.categoryId !== undefined ? { categoryId: product.categoryId } : {}),
    ...(product.subCategoryId !== undefined ? { subCategoryId: product.subCategoryId } : {}),
    ...(product.brandId !== undefined ? { brandId: product.brandId } : {}),
  };
}

@Component({
  selector: 'app-admin-all-products',
  imports: [Badge, Button, Card, Checkbox, ClickOutside, Dialog, Input, LoadingSpinner, Pagination, Select, Table],
  // CHANGED (new): image state for this screen.
  providers: [ProductImageDisplayService],
  templateUrl: './all-products.html',
  styleUrl: './all-products.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AllProducts {
  private readonly router = inject(Router);
  private readonly catalog = inject(ProductCatalogService);
  // CHANGED (new): the global search (GET search, its PRODUCTS).
  private readonly searchService = inject(SearchService);
  private readonly auth = inject(AuthService);
  private readonly sellerOnboarding = inject(SellerOnboardingService);
  private readonly variantService = inject(ProductVariantService);
  // CHANGED (new): the Delete's success and error messages.
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  // CHANGED: the product images (S3 signed URLs, legacy paths, placeholder, expiry and refresh) are handled by
  // ProductImageDisplayService, shared with the Home page.
  private readonly productImages = inject(ProductImageDisplayService);
  // CHANGED (new): Sellers list only their own products; Admins keep the full catalog (PRODUCT_ID=-1).
  private readonly isSeller = computed(
    () => this.auth.user()?.userType?.trim().toUpperCase() === 'SELLER',
  );
  // CHANGED (new): Delete is an Admin action; a Seller's listing has no Delete.
  // CHANGED: an Admin and a Seller both get Delete in the row menu (the user's requirement, 2026-12-12). Only those two
  // logins reach this screen (roleMatchGuard), so every row menu has it; the popup and products/delete are unchanged.
  protected readonly canDeleteProducts = computed(() => true);
  /** The product whose Delete was clicked (the confirmation popup is open while set). */
  // CHANGED (new)
  protected readonly deleteTarget = signal<AdminProductRow | null>(null);
  /** products/delete is in flight: the popup's Delete shows a spinner and nothing else can be sent or closed. */
  // CHANGED (new)
  protected readonly deleting = signal(false);
  protected readonly deleteError = signal('');
  private readonly deleteDialog = viewChild<ElementRef<HTMLElement>>('deleteDialog');
  /** The next page read keeps the table on screen (the refresh after a delete). */
  // CHANGED (new)
  private quietRefresh = false;
  protected readonly products = signal<AdminProductRow[]>([]);
  protected readonly loadStatus = signal<'loading' | 'success' | 'error'>('loading');
  protected readonly loadError = signal<string | null>(null);
  protected readonly query = signal('');
  protected readonly category = signal('');
  protected readonly brand = signal('');
  // CHANGED: Admins and Sellers both start on the Active tab, so the first request sends STATUS=ACTIVE (a Seller used
  // to start on "All", with no STATUS). The tabs and the status filter still switch freely (Admin All: STATUS=-1).
  protected readonly statusTab = signal<ProductStatusTab>('Active');
  protected readonly page = signal(1);
  protected readonly pageSize = signal(DEFAULT_PAGE_SIZE);
  protected readonly paginationNotice = signal<string | null>(null);
  private readonly retryCount = signal(0);
  /** The listing (page size, filters, status, retry) the pages below belong to, and the pages read for it. */
  // CHANGED (new): see loadProductPage.
  private currentListing: string | null = null;
  private readonly pagesReadSinceSwitch = new Set<number>();
  private readonly pageData = signal<{
    total?: number;
    totalPages?: number;
    page: number;
    pageSize: number;
    hasNext: boolean;
  } | null>(null);
  private readonly knownTotal = signal<number | null>(null);
  protected readonly pageSizes = PAGE_SIZES;
  protected readonly selectedIds = signal<ReadonlySet<number>>(new Set());
  protected readonly openActionMenuId = signal<number | null>(null);
  /** Where the open row menu is drawn (screen coordinates); null keeps the menu's own CSS position. */
  // CHANGED (new)
  protected readonly actionMenuPosition = signal<{ top: number; right: number; above: boolean } | null>(null);
  protected readonly editingProduct = signal<AdminProductRow | null>(null);
  protected readonly editForm = signal<ProductEditForm | null>(null);
  protected readonly editError = signal('');
  // CHANGED (new): Variants dialog. One product_variant/get request per product, kept for this page visit,
  // so reopening a product (or reopening it while its request is still running) makes no new call.
  protected readonly variantDialog = signal<VariantDialogState | null>(null);
  protected readonly variantRows = computed(() => (this.variantDialog()?.variants ?? []).map(mapVariantRow));
  private readonly variantRequests = new Map<number, Observable<readonly ProductVariant[]>>();
  private readonly openVariantsFor = new Subject<AdminProductRow>();
  protected readonly categoryLookup = signal<ProductFilterLookup>({
    status: 'loading', options: [], error: null,
  });
  protected readonly brandLookup = signal<ProductFilterLookup>({
    status: 'loading', options: [], error: null,
  });
  private readonly selectAllHeader = viewChild<TemplateRef<TableHeaderContext<AdminProductRow>>>('selectAllHeader');
  private readonly selectRowCell = viewChild<TemplateRef<TableCellContext<AdminProductRow>>>('selectRowCell');
  private readonly imageCell = viewChild<TemplateRef<TableCellContext<AdminProductRow>>>('imageCell');
  private readonly statusCell = viewChild<TemplateRef<TableCellContext<AdminProductRow>>>('statusCell');
  private readonly actionCell = viewChild<TemplateRef<TableCellContext<AdminProductRow>>>('actionCell');
  protected readonly tableColumns = computed<readonly TableColumn<AdminProductRow>[]>(() => [
    {
      key: 'selection', label: '', width: '4%', tabletWidth: '5%', selection: true, hideOnSmall: true,
      headerTemplate: this.selectAllHeader(), cellTemplate: this.selectRowCell(),
    },
    {
      key: 'image', label: 'Image', width: '8%', tabletWidth: '10%', hideOnSmall: true,
      cellTemplate: this.imageCell(),
    },
    { key: 'name', label: 'Product Name', width: '16%', tabletWidth: '30%', mobileWidth: '40%', emphasized: true },
    { key: 'sku', label: 'SKU / Product Code', width: '17%', optional: true },
    { key: 'category', label: 'Category', width: '11%', optional: true },
    { key: 'brand', label: 'Brand', width: '8%', optional: true },
    { key: 'price', label: 'Price', width: '8%', tabletWidth: '13%', mobileWidth: '20%', bold: true },
    { key: 'stock', label: 'Stock', width: '6%', tabletWidth: '10%', mobileWidth: '15%' },
    {
      key: 'status', label: 'Status', width: '8%', tabletWidth: '12%', mobileWidth: '25%',
      cellTemplate: this.statusCell(),
    },
    {
      key: 'actions', label: 'Action', width: '8%', tabletWidth: '20%', hideOnSmall: true,
      overflowVisible: true,
      cellTemplate: this.actionCell(),
    },
  ]);
  protected readonly allVisibleSelected = computed(() => {
    const rows = this.visibleRows();
    return rows.length > 0 && rows.every((row) => this.selectedIds().has(row.id));
  });
  protected readonly totalProducts = computed(
    () => this.pageData()?.total ?? this.knownTotal() ?? undefined,
  );
  protected readonly totalPages = computed(
    () =>
      this.pageData()?.totalPages ??
      (this.knownTotal() === null
        ? undefined
        : Math.ceil(this.knownTotal()! / this.pageSize())),
  );
  protected readonly hasNextPage = computed(() => {
    const totalPages = this.totalPages();
    return totalPages !== undefined
      ? this.page() < totalPages
      : (this.pageData()?.hasNext ?? false);
  });
  protected readonly effectivePageSize = computed(
    () => this.pageData()?.pageSize ?? this.pageSize(),
  );
  protected readonly pageRequest = computed<ProductPageRequest>(() => ({
    page: this.page(),
    pageSize: this.pageSize(),
    // CHANGED: category, brand and status are API filters, so changing one requests a new page.
    category: this.category(),
    brand: this.brand(),
    status: this.statusTab(),
    retry: this.retryCount(),
  }));
  protected readonly activeOnPage = computed(
    () => this.products().filter((product) => product.status === 'Active').length,
  );
  protected readonly inactiveOnPage = computed(
    () => this.products().filter((product) => product.status === 'Inactive').length,
  );
  /**
   * The search text's products: the global search's PRODUCTS (debounced, the latest text only), each read as the
   * listing reads it (products/get with its PRODUCT_ID and the category, brand and status filters; a Seller's with
   * SELLER_ID), so a row has every column and action. A product outside the filters is left out. Searched again when a
   * filter changes.
   */
  // CHANGED (new): replaces the search of the loaded page in the browser.
  protected readonly search = screenSearch(
    this.query,
    (term) => {
      const filters = this.listingFilters(this.category(), this.brand(), this.statusTab());
      const filters$ = this.isSeller()
        ? this.sellerOnboarding.getCurrentSellerId().pipe(map((sellerId) => ({ ...filters, sellerId })))
        : of(filters);
      return this.searchService.search(term).pipe(
        switchMap((results) =>
          filters$.pipe(
            switchMap((scope) =>
              // CHANGED: always from the API (FRESH_READ), like the listing.
              loadEach(moduleRecordIds(results, 'PRODUCTS'), (id) => this.catalog.loadListingProduct(id, scope, FRESH_READ)),
            ),
          ),
        ),
        map((products) => products.map(mapAdminProduct)),
        tap((rows) => this.productImages.show(rows)),
      );
    },
    { refreshOn: computed(() => `${this.category()}:${this.brand()}:${this.statusTab()}`) },
  );
  // CHANGED (new)
  protected readonly searchError = computed(() => {
    const state = this.search.state();
    return state.status === 'error' ? searchErrorMessage(state.error, 'Products could not be searched.') : '';
  });
  /** The search's rows (an edit made here updates them until the next search). */
  // CHANGED (new)
  private readonly searchRows = linkedSignal<AdminProductRow[]>(() => this.search.results() ?? []);
  /** The page of search results on screen (back to 1 for each new text). */
  // CHANGED (new)
  protected readonly searchPage = linkedSignal({ source: () => this.search.state().term, computation: () => 1 });
  // CHANGED: the search's products while a search is shown, else the loaded page (no search in the browser).
  protected readonly filteredRows = computed(() => (this.search.active() ? this.searchRows() : this.products()));
  // CHANGED: a page of the search's products while a search is shown (the listing's page is one API page).
  protected readonly visibleRows = computed(() => {
    const rows = this.filteredRows();
    if (!this.search.active()) return rows;
    const start = (this.searchPage() - 1) * this.pageSize();
    return rows.slice(start, start + this.pageSize());
  });
  /** The table's empty state: the search's text, else the selected status (the filters are applied by the API). */
  // CHANGED (new): was "No API products match these filters on this page." for every status.
  protected readonly emptyMessage = computed(() => {
    if (this.search.active()) return `No products found for “${this.search.state().term}”.`;
    const status = this.statusTab();
    return status === 'All'
      ? 'No products match these filters.'
      : `No ${status.toLowerCase()} products match these filters.`;
  });
  // CHANGED (new): the footer's range while a search is shown.
  protected readonly searchRangeStart = computed(() =>
    this.filteredRows().length ? (this.searchPage() - 1) * this.pageSize() + 1 : 0,
  );
  protected readonly searchRangeEnd = computed(() =>
    Math.min(this.searchPage() * this.pageSize(), this.filteredRows().length),
  );

  protected statusTone(status: AdminProductRow['status']): 'success' | 'warning' | 'neutral' {
    if (status === 'Active') return 'success';
    if (status === 'Inactive') return 'warning';
    return 'neutral';
  }

  /**
   * The selected tab shows the API total for its filter. With "All" selected, Active and Inactive show
   * their count on the loaded page; otherwise their totals are unknown, so no count is shown.
   */
  // CHANGED (new): the status filter is server-side, so the "on page" counts only make sense under "All".
  protected tabCount(tab: ProductStatusTab): string | null {
    if (tab === this.statusTab()) return String(this.totalProducts() ?? 'total unavailable');
    if (this.statusTab() !== 'All') return null;
    return `${tab === 'Active' ? this.activeOnPage() : this.inactiveOnPage()} on page`;
  }

  constructor() {
    // CHANGED (new): a `?q=` search (the Admin header search) fills the search field.
    applySearchFromUrl((text) => this.applyQuery(text));
    this.loadCategoryLookup();
    this.loadBrandLookup();
    // CHANGED (new): another tab added, changed or deleted a category or brand: the filter's options are read again.
    onMasterDataChange(['categories', 'brands'], (changed) => {
      if (changed.has('categories')) this.loadCategoryLookup({ quiet: true });
      if (changed.has('brands')) this.loadBrandLookup({ quiet: true });
    });
    toObservable(this.pageRequest)
      .pipe(
        // CHANGED: compares every request field (page, page size, filters, retry).
        distinctUntilChanged((previous, current) =>
          (Object.keys(current) as (keyof ProductPageRequest)[]).every((key) => previous[key] === current[key]),
        ),
        tap(() => {
          // CHANGED (new): the refresh after a delete keeps the rows on screen (the deleted one is already gone) until
          // the page arrives; every other read shows the loading state as before.
          if (this.quietRefresh) {
            this.quietRefresh = false;
            return;
          }
          this.loadStatus.set('loading');
          this.loadError.set(null);
          this.products.set([]);
          this.pageData.set(null);
        }),
        // CHANGED: the request now depends on the role and the filters; the response handling below is shared.
        switchMap((request) =>
          defer(() => this.loadProductPage(request)).pipe(
            map((response) => ({
              products: response.items.map(mapAdminProduct),
              response,
            })),
            tap(({ products, response }) => {
              const totalPages =
                response.totalPages ??
                (this.knownTotal() === null
                  ? undefined
                  : Math.ceil(this.knownTotal()! / response.pageSize));
              if (response.total !== undefined) this.knownTotal.set(response.total);
              const lastPageForEmptyResponse = Math.max(
                1,
                response.totalPages ??
                  Math.ceil(
                    (response.total ?? (response.page - 1) * response.pageSize) /
                      response.pageSize,
                  ),
              );
              if (
                response.page > 1 &&
                response.items.length === 0 &&
                response.page > lastPageForEmptyResponse
              ) {
                const total = response.total ?? (response.page - 1) * response.pageSize;
                this.knownTotal.set(total);
                this.paginationNotice.set(
                  `Page ${response.page} has no products. Showing page ${lastPageForEmptyResponse}, the last available page.`,
                );
                this.page.set(lastPageForEmptyResponse);
                return;
              }
              this.products.set(products);
              // CHANGED (new): each distinct image key on the page is requested once.
              this.productImages.show(products);
              this.pageData.set({
                ...(response.total !== undefined ? { total: response.total } : {}),
                ...(totalPages !== undefined ? { totalPages } : {}),
                page: response.page,
                pageSize: response.pageSize,
                hasNext: response.hasNext,
              });
              this.loadStatus.set('success');
            }),
            catchError((error: unknown) => {
              this.loadError.set(this.catalog.getErrorMessage(error));
              this.loadStatus.set('error');
              return EMPTY;
            }),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe();

    // CHANGED (new): an open row menu is fixed to the screen, so it closes when anything scrolls or the window resizes
    // (instead of staying behind while its row moves).
    merge(fromEvent(window, 'scroll', { capture: true }), fromEvent(window, 'resize'))
      .pipe(takeUntilDestroyed())
      .subscribe(() => {
        if (this.openActionMenuId() !== null) this.openActionMenuId.set(null);
      });

    // CHANGED (new): loads the variants of the product whose Variant button was clicked. switchMap only stops
    // listening to a previous product; its request still finishes and stays cached (see productVariants).
    this.openVariantsFor
      .pipe(
        switchMap((product) =>
          this.productVariants(product.id).pipe(
            tap((variants) => {
              this.updateVariantDialog(product.id, { status: 'success', variants, error: null });
              // CHANGED (new): the URLs of the variants' S3 images (one request per distinct key).
              this.productImages.show(variants.map(variantImageSource));
            }),
            catchError((error: unknown) => {
              this.updateVariantDialog(product.id, {
                status: 'error',
                variants: [],
                error: this.variantService.getErrorMessage(error),
              });
              return EMPTY;
            }),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe();
  }

  /**
   * The variants of one product: `product_variant/get?PRODUCT_ID=<row PRODUCT_ID>&VARIANT_ID=-1&LIMIT=10&OFFSET=…`
   * through the existing ProductVariantService.loadProductVariants. Rows of another product are dropped.
   * A failed request is forgotten, so "Try again" calls the API again.
   */
  // CHANGED (new): one cached request per product for this page visit.
  private productVariants(productId: number): Observable<readonly ProductVariant[]> {
    const cached = this.variantRequests.get(productId);
    if (cached) return cached;

    const request: Observable<readonly ProductVariant[]> = this.variantService.loadProductVariants(productId).pipe(
      map((variants) => variants.filter((variant) => variant.productId === null || variant.productId === productId)),
      catchError((error: unknown) => {
        if (this.variantRequests.get(productId) === request) this.variantRequests.delete(productId);
        return throwError(() => error);
      }),
      shareReplay({ bufferSize: 1, refCount: false }),
    );
    this.variantRequests.set(productId, request);
    return request;
  }

  /** Applies a result only while the dialog still shows that product. */
  private updateVariantDialog(productId: number, state: Omit<VariantDialogState, 'product'>): void {
    this.variantDialog.update((dialog) => dialog?.product.id === productId ? { ...dialog, ...state } : dialog);
  }

  /**
   * Admin: every product (`PRODUCT_ID=-1`) matching the category, brand and status filters.
   * Seller: the same request plus SELLER_ID, which is resolved from the logged-in seller's record.
   */
  // CHANGED: both roles use loadListingPage with the selected filters; only a Seller adds SELLER_ID.
  // CHANGED: a page not yet read since the last switch of tab, filter or page size (or Try again / a delete) is asked
  // of the API (FRESH_READ); going back to a page read since then (Previous, a page number) reuses its answer, as before.
  private loadProductPage(request: ProductPageRequest): Observable<PaginatedResponse<Product>> {
    const { page, pageSize, category, brand, status, retry } = request;
    const listing = JSON.stringify([pageSize, category, brand, status, retry]);
    if (listing !== this.currentListing) {
      this.currentListing = listing;
      this.pagesReadSinceSwitch.clear();
    }
    const options = this.pagesReadSinceSwitch.has(page) ? {} : FRESH_READ;
    const filters = this.listingFilters(category, brand, status);
    const read = this.isSeller()
      ? this.sellerOnboarding.getCurrentSellerId().pipe(
          switchMap((sellerId) => this.catalog.loadListingPage({ ...filters, sellerId }, page, pageSize, options)),
        )
      : this.catalog.loadListingPage(filters, page, pageSize, options);
    return read.pipe(tap(() => this.pagesReadSinceSwitch.add(page)));
  }

  /**
   * The category, brand and status selects as API filters ("All" / none chosen sends nothing). The status is the
   * login's own value (Admin All: -1; see ADMIN_LISTING_STATUS), for the listing and the search alike.
   */
  // CHANGED (new): moved out of loadProductPage (unchanged), shared with the search.
  // CHANGED: the status value depends on the login (ADMIN_LISTING_STATUS / SELLER_LISTING_STATUS).
  private listingFilters(category: string, brand: string, status: ProductStatusTab): ProductListingFilters {
    const apiStatus = (this.isSeller() ? SELLER_LISTING_STATUS : ADMIN_LISTING_STATUS)[status];
    return {
      ...(category ? { categoryId: Number(category) } : {}),
      ...(brand ? { brandId: Number(brand) } : {}),
      ...(apiStatus !== null ? { status: apiStatus } : {}),
    };
  }

  protected retryCategoryLookup(): void {
    this.loadCategoryLookup();
  }

  protected retryBrandLookup(): void {
    this.loadBrandLookup();
  }

  protected lookupDisabled(lookup: ProductFilterLookup): boolean {
    return lookup.status !== 'success' || lookup.options.length === 0;
  }

  // CHANGED: `quiet` (master data changed in another tab) keeps the filter's options on screen while they are read
  // again; if that read fails, they stay as they were.
  private loadCategoryLookup({ quiet = false } = {}): void {
    if (!quiet) this.categoryLookup.set({ status: 'loading', options: [], error: null });
    this.catalog.loadCategories().pipe(
      tap((options) => this.categoryLookup.set({ status: 'success', options, error: null })),
      catchError((error: unknown) => {
        if (quiet && this.categoryLookup().status === 'success') return EMPTY;
        this.categoryLookup.set({
          status: 'error',
          options: [],
          error: this.catalog.getErrorMessage(error),
        });
        return EMPTY;
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe();
  }

  // CHANGED: `quiet`, as for loadCategoryLookup.
  private loadBrandLookup({ quiet = false } = {}): void {
    if (!quiet) this.brandLookup.set({ status: 'loading', options: [], error: null });
    this.catalog.loadAllBrands().pipe(
      tap((options) => this.brandLookup.set({ status: 'success', options, error: null })),
      catchError((error: unknown) => {
        if (quiet && this.brandLookup().status === 'success') return EMPTY;
        this.brandLookup.set({
          status: 'error',
          options: [],
          error: this.catalog.getErrorMessage(error),
        });
        return EMPTY;
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe();
  }

  protected setQuery(event: Event): void {
    const input = event.target;
    if (input instanceof HTMLInputElement) this.applyQuery(input.value);
  }

  // CHANGED (new): shared by the field and `?q=` (the Admin header search opens this screen with it).
  private applyQuery(text: string): void {
    this.query.set(text);
    this.paginationNotice.set(null);
    this.page.set(1);
  }

  protected setCategory(event: Event): void {
    const select = event.target;
    if (select instanceof HTMLSelectElement) this.changeFilter(this.category, select.value);
  }

  protected setBrand(event: Event): void {
    const select = event.target;
    if (select instanceof HTMLSelectElement) this.changeFilter(this.brand, select.value);
  }

  protected setStatus(status: ProductStatusTab): void {
    this.changeFilter(this.statusTab, status);
  }

  protected statusChange(event: Event): void {
    const select = event.target;
    if (select instanceof HTMLSelectElement && ['All', 'Active', 'Inactive'].includes(select.value)) {
      this.setStatus(select.value as ProductStatusTab);
    }
  }

  // CHANGED (new): a new category/brand/status is a different API result set, so the remembered total
  // no longer applies; the listing restarts at page 1 (as before).
  private changeFilter<T>(filter: WritableSignal<T>, value: T): void {
    if (filter() !== value) this.knownTotal.set(null);
    filter.set(value);
    this.paginationNotice.set(null);
    this.page.set(1);
  }

  protected toggleSelected(id: number, checked: boolean): void {
    this.selectedIds.update((selected) => {
      const next = new Set(selected);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  protected toggleAllVisible(checked: boolean): void {
    this.selectedIds.update((selected) => {
      const next = new Set(selected);
      for (const row of this.visibleRows()) {
        if (checked) next.add(row.id);
        else next.delete(row.id);
      }
      return next;
    });
  }

  protected setPage(page: number): void {
    if (page >= 1 && (this.totalPages() === undefined || page <= this.totalPages()!)) {
      this.paginationNotice.set(null);
      this.page.set(page);
    }
  }

  protected rangeStart(): number {
    if (this.totalProducts() === 0) return 0;
    return (this.page() - 1) * this.effectivePageSize() + 1;
  }

  protected rangeEnd(): number {
    const end = this.page() * this.effectivePageSize();
    const total = this.totalProducts();
    return total === undefined ? end : Math.min(end, total);
  }

  protected setPageSize(event: Event): void {
    const select = event.target;
    if (!(select instanceof HTMLSelectElement)) return;
    const pageSize = Number(select.value);
    if (PAGE_SIZES.some((size) => size === pageSize)) {
      this.pageSize.set(pageSize);
      this.paginationNotice.set(null);
      this.page.set(1);
    }
  }

  protected retryLoad(): void {
    this.retryCount.update((retry) => retry + 1);
  }

  protected addProduct(): void {
    void this.router.navigateByUrl('/admin/products/new');
  }

  protected editProduct(product: AdminProductRow): void {
    this.openActionMenuId.set(null);
    void this.router.navigate(['/admin/products', product.id, 'edit']);
  }

  /**
   * Edit selected: opens Edit Products with the ticked products (their IDs in the URL, their names for the tabs), at
   * most MAX_PRODUCTS_PER_EDIT at once. Each product is then updated with its own requests.
   */
  // CHANGED (new)
  protected editSelected(): void {
    const ids = [...this.selectedIds()];
    if (!ids.length) return;
    if (ids.length > MAX_PRODUCTS_PER_EDIT) {
      this.toast.showError(
        `Select up to ${MAX_PRODUCTS_PER_EDIT} products to edit at once (${ids.length} are selected).`,
      );
      return;
    }
    const rows = [...this.products(), ...this.searchRows()];
    const productNames: Record<string, string> = {};
    for (const id of ids) {
      const name = rows.find((row) => row.id === id)?.name;
      if (name) productNames[String(id)] = name;
    }
    const state: EditProductsNavigationState = { productNames };
    void this.router.navigate(['/admin/products/edit'], {
      queryParams: { [EDIT_PRODUCTS_IDS_PARAM]: ids.join(',') },
      state,
    });
  }

  /** The Variants management page ("Manage Variants" in the Variants dialog). */
  // CHANGED: no longer called by the row's Variant button, which now opens the Variants dialog.
  protected variants(): void {
    void this.router.navigateByUrl('/admin/products/variants');
  }

  /** Variant button: shows the variants of this row's product (its PRODUCT_ID) in a dialog. */
  // CHANGED (new)
  protected openVariants(product: AdminProductRow): void {
    this.openActionMenuId.set(null);
    this.variantDialog.set({ product, status: 'loading', variants: [], error: null });
    this.openVariantsFor.next(product);
  }

  protected retryVariants(): void {
    const dialog = this.variantDialog();
    if (!dialog) return;
    this.variantDialog.set({ ...dialog, status: 'loading', variants: [], error: null });
    this.openVariantsFor.next(dialog.product);
  }

  protected closeVariants(): void {
    this.variantDialog.set(null);
  }

  /** Delete in a row's menu: opens the confirmation popup. Nothing is sent until the Admin or Seller confirms. */
  // CHANGED (new)
  protected openDelete(product: AdminProductRow): void {
    this.openActionMenuId.set(null);
    if (!this.canDeleteProducts() || this.deleting()) return;
    this.deleteError.set('');
    this.deleteTarget.set(product);
    // Focus moves into the popup, so Escape closes it and screen readers announce it.
    afterNextRender(() => this.deleteDialog()?.nativeElement.focus(), { injector: this.injector });
  }

  /** Cancel, × or the backdrop: closes the popup without deleting (ignored while the delete is being sent). */
  // CHANGED (new)
  protected closeDelete(): void {
    if (this.deleting()) return;
    this.deleteTarget.set(null);
    this.deleteError.set('');
  }

  /**
   * The popup's Delete: DELETE products/delete with this row's own PRODUCT_ID, CATEGORY_ID, SUB_CATEGORY_ID and BRAND_ID,
   * one request at a time. On success a toast confirms, the row leaves the table at once and the page (and a search on
   * screen) is read again. On failure the popup stays open with the reason (also as a toast), to try again or cancel.
   */
  // CHANGED (new)
  protected confirmDelete(): void {
    const product = this.deleteTarget();
    if (!product || this.deleting()) return;
    this.deleting.set(true);
    this.deleteError.set('');
    this.catalog
      .deleteProduct({
        PRODUCT_ID: product.id,
        CATEGORY_ID: product.categoryId,
        SUB_CATEGORY_ID: product.subCategoryId,
        BRAND_ID: product.brandId,
      })
      .pipe(
        finalize(() => this.deleting.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (message) => {
          this.toast.showSuccess(message);
          this.deleting.set(false);
          this.closeDelete();
          this.removeRow(product.id);
          this.refreshAfterDelete();
        },
        error: (error: unknown) => {
          const message = this.deleteErrorMessage(error);
          this.deleteError.set(message);
          this.toast.showError(message);
        },
      });
  }

  /** Takes a deleted product off the page, the search results and the selection, and out of the known total. */
  // CHANGED (new)
  private removeRow(productId: number): void {
    const without = (rows: AdminProductRow[]): AdminProductRow[] => rows.filter((row) => row.id !== productId);
    this.products.update(without);
    this.searchRows.update(without);
    this.selectedIds.update((selected) => {
      if (!selected.has(productId)) return selected;
      const next = new Set(selected);
      next.delete(productId);
      return next;
    });
    this.knownTotal.update((total) => (total === null ? null : Math.max(0, total - 1)));
    this.pageData.update((data) =>
      data?.total === undefined ? data : { ...data, total: Math.max(0, data.total - 1) },
    );
  }

  /**
   * After a delete: a search on screen is sent again (its kept answer still lists the product), and the page is read
   * again with the table kept on screen. The last product of a later page goes back to the page before it.
   */
  // CHANGED (new)
  private refreshAfterDelete(): void {
    this.searchService.clearCache();
    this.search.retry();
    this.paginationNotice.set(null);
    if (this.page() > 1 && this.products().length === 0) {
      this.page.update((page) => page - 1);
      return;
    }
    this.quietRefresh = true;
    this.retryCount.update((retry) => retry + 1);
  }

  /** The reason a delete failed; an HTML error page (e.g. "Cannot DELETE") becomes a short message with its HTTP status. */
  // CHANGED (new)
  private deleteErrorMessage(error: unknown): string {
    const message = this.catalog.getErrorMessage(error);
    if (!/<[a-z!/]/i.test(message)) return message;
    const status = error instanceof HttpErrorResponse && error.status ? ` (HTTP ${error.status})` : '';
    return `The product could not be deleted.${status}`;
  }

  /**
   * The row's own image (signed S3 URL, API image URL or legacy /uploads path), or null for the "no image"
   * placeholder: see ProductImageDisplayService.
   */
  // CHANGED: delegates to the shared ProductImageDisplayService (the logic used to live here).
  protected productImage(product: AdminProductRow): string | null {
    return this.productImages.src(imageSource(product));
  }

  // CHANGED (new)
  protected productImageLoading(product: AdminProductRow): boolean {
    return this.productImages.loading(imageSource(product));
  }

  /** The browser could not display an image: one fresh S3 URL, else the placeholder. */
  // CHANGED: delegates to the shared ProductImageDisplayService.
  protected productImageFailed(product: AdminProductRow, src: string): void {
    this.productImages.failed(imageSource(product), src);
  }

  /**
   * A variant's own image (signed S3 URL or legacy /uploads URL); otherwise, and while it loads or after it
   * failed, the product's image.
   */
  // CHANGED (new): replaces the failed-variant-ID list; S3 variant images get one fresh URL before falling back.
  protected variantImage(variant: VariantRow, product: AdminProductRow): string {
    return this.productImages.src(variant.imageSource) ?? this.productImage(product) ?? product.image;
  }

  // CHANGED: takes the failed URL (was the variant ID).
  protected variantImageFailed(variant: VariantRow, src: string): void {
    this.productImages.failed(variant.imageSource, src);
  }

  /**
   * Opens or closes a row's ⋮ menu. With the click, the menu is fixed to the screen next to its ⋮ button (above it as
   * before, or below when there is no room), so the table's scroll box cannot cut off Edit or Delete.
   */
  // CHANGED: takes the click to place the menu (the menu now holds Delete too, which the table used to clip).
  protected toggleActionMenu(productId: number, event?: Event): void {
    if (this.openActionMenuId() === productId) {
      this.openActionMenuId.set(null);
      return;
    }
    const trigger = event?.currentTarget;
    if (trigger instanceof HTMLElement) {
      const bounds = trigger.getBoundingClientRect();
      const above = bounds.top >= ACTION_MENU_ROOM;
      this.actionMenuPosition.set({
        top: above ? bounds.top - 3 : bounds.bottom + 3,
        right: Math.max(8, document.documentElement.clientWidth - bounds.right),
        above,
      });
    } else {
      this.actionMenuPosition.set(null);
    }
    this.openActionMenuId.set(productId);
  }

  protected closeActionMenu(productId: number): void {
    if (this.openActionMenuId() === productId) this.openActionMenuId.set(null);
  }

  protected openEdit(product: AdminProductRow): void {
    this.editingProduct.set(product);
    this.editForm.set({
      name: product.name,
      sku: product.sku,
      category: product.category,
      brand: product.brand,
      price: product.price.replace(/[^\d.]/g, ''),
      stock: String(product.stock),
      status: product.status,
    });
    this.editError.set('');
    this.openActionMenuId.set(null);
  }

  protected setEditField(key: keyof ProductEditForm, event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
    this.editForm.update((form) => form ? { ...form, [key]: target.value } : form);
    this.editError.set('');
  }

  protected saveEdit(): void {
    const selected = this.editingProduct();
    const form = this.editForm();
    if (!selected || !form) return;

    const price = Number(form.price);
    const stock = Number(form.stock);
    if (
      !form.name.trim() || !form.sku.trim() || !form.category || !form.brand ||
      !Number.isFinite(price) || price <= 0 ||
      !Number.isInteger(stock) || stock < 0
    ) {
      this.editError.set('Enter a name, SKU, category, brand, valid price, and whole stock quantity of 0 or more.');
      return;
    }

    const edited = (row: AdminProductRow): AdminProductRow => row.id === selected.id ? {
      ...row,
      name: form.name.trim(),
      sku: form.sku.trim(),
      category: form.category,
      brand: form.brand,
      price: `₹${price.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`,
      stock,
      status: form.status,
    } : row;
    this.products.update((rows) => rows.map(edited));
    // CHANGED (new): the row may be a search result.
    this.searchRows.update((rows) => rows.map(edited));
    this.closeEdit();
  }

  protected closeEdit(): void {
    this.editingProduct.set(null);
    this.editForm.set(null);
    this.editError.set('');
  }
}
