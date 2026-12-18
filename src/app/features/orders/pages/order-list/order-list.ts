import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { AuthService } from '@core/services/auth.service';
import { ProductCatalogService, ProductDetails, productDetailsImage } from '@core/services/product-catalog.service';
import { SearchRecord, SearchService, moduleRecords } from '@core/services/search.service';
import { ToastService } from '@core/services/toast.service';
import { APP_ROUTES } from '@core/constants/app-routes';
import { ProductVariant, ProductVariantService } from '@features/admin/services/product-variant.service';
import { variantImageSource } from '@features/products/components/product-variant-selector/product-variant-selector';
import { Alert } from '@shared/components/alert/alert';
import { LoadingSpinner } from '@shared/components/loading-spinner/loading-spinner';
import { OrderCard } from '@shared/components/order-card/order-card';
import { PageHeading } from '@shared/components/page-heading/page-heading';
import { Pagination } from '@shared/components/pagination/pagination';
import { SearchBox } from '@shared/components/search-box/search-box';
import { CustomerOrdersPage, OrderSummary } from '@shared/models';
import { findInPages, screenSearch, searchErrorMessage } from '@shared/utils/search-state';
import { Observable, Subscription, catchError, defer, forkJoin, map, of, switchMap, throwError } from 'rxjs';
import { OrderService } from '../../services/order.service';

const PAGE_SIZE = 5;
/** CHANGED (new): a search reads the customer's orders this many at a time to find the ones it matched. */
const SEARCH_SCAN_PAGE_SIZE = 100;

type OrderListStatus = 'idle' | 'loading' | 'success' | 'error';

/** CHANGED (new): an order card's search keys: its ORDER_ID and its order number (a search record matches either). */
function orderKeys(order: OrderSummary): string[] {
  return [`no:${order.id.trim().toUpperCase()}`, ...(order.orderId !== undefined ? [`id:${order.orderId}`] : [])];
}

/** CHANGED (new): the keys an ORDERS record of the global search matches: its RECORD_ID (ORDER_ID) and TITLE. */
function recordKeys(record: SearchRecord): string[] {
  return [`id:${record.id}`, `no:${record.title.trim().toUpperCase()}`];
}

@Component({
  selector: 'app-order-list',
  // CHANGED: SearchBox (search your orders) and NgTemplateOutlet (the order grid, for the listing and a search).
  imports: [Alert, LoadingSpinner, NgTemplateOutlet, OrderCard, PageHeading, Pagination, RouterLink, SearchBox],
  templateUrl: './order-list.html',
  styleUrl: './order-list.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OrderList {
  protected readonly routes = APP_ROUTES;
  protected readonly pageSize = PAGE_SIZE;
  protected readonly page = signal(1);
  protected readonly totalRecords = signal(0);
  private readonly _orders = signal<readonly OrderSummary[]>([]);
  protected readonly orders = this._orders.asReadonly();
  protected readonly status = signal<OrderListStatus>('idle');
  protected readonly error = signal('');

  protected readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.totalRecords() / this.pageSize)),
  );
  private readonly auth = inject(AuthService);
  private readonly orderService = inject(OrderService);
  private readonly products = inject(ProductCatalogService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  // CHANGED (new): the global search (GET search, its ORDERS).
  private readonly searchService = inject(SearchService);
  private readonly productDetails = new Map<number, ProductDetails | null>();
  // CHANGED (new): the variants of ordered products (product_variant/get), for the image of the variant ordered.
  private readonly variantService = inject(ProductVariantService);
  private readonly productVariants = new Map<number, readonly ProductVariant[]>();
  private request?: Subscription;

  // ---- CHANGED (new): search your orders ----
  protected readonly query = signal('');
  /**
   * The search text's orders: the global search's ORDERS (debounced, the latest text only), found among the signed-in
   * customer's own orders (customer_orders/get) by ORDER_ID or order number, so a card shows only the customer's
   * orders, with their products as in the listing.
   */
  protected readonly search = screenSearch(this.query, (term) =>
    this.searchService.search(term).pipe(switchMap((results) => this.findOrders(moduleRecords(results, 'ORDERS')))),
  );
  protected readonly searchError = computed(() => {
    const state = this.search.state();
    return state.status === 'error' ? searchErrorMessage(state.error, 'Your orders could not be searched.') : '';
  });
  /** The page of search results on screen (back to 1 for each new text). */
  protected readonly searchPage = linkedSignal({ source: () => this.search.state().term, computation: () => 1 });
  /** The cards shown: a page of the search's orders while a search is shown, else the listing's page. */
  protected readonly shownOrders = computed(() => {
    if (!this.search.active()) return this.orders();
    const start = (this.searchPage() - 1) * this.pageSize;
    return (this.search.results() ?? []).slice(start, start + this.pageSize);
  });
  /** The search field: once the listing loaded and the customer has orders (or a search is shown). */
  protected readonly canSearch = computed(
    () => this.status() === 'success' && (this.totalRecords() > 0 || this.search.active()),
  );

  constructor() {
    if (this.auth.customerId() === undefined) {
      const message = 'Sign in with a customer account to view your orders.';
      this.error.set(message);
      this.status.set('error');
      this.toast.showError(message);
      return;
    }

    this.loadOrders();
  }

  protected changePage(page: number): void {
    if (this.status() === 'loading' || page === this.page()) return;
    this.page.set(page);
    this.loadOrders();
  }

  protected retryLoad(): void {
    if (this.status() !== 'loading') this.loadOrders();
  }

  private loadOrders(): void {
    const customerId = this.auth.customerId();
    if (customerId === undefined) {
      const message = 'Sign in with a customer account to view your orders.';
      this.error.set(message);
      this.status.set('error');
      this.toast.showError(message);
      return;
    }

    this.request?.unsubscribe();
    this.status.set('loading');
    this.error.set('');
    const offset = (this.page() - 1) * this.pageSize;
    this.request = this.orderService
      .getCustomerOrders(customerId, this.pageSize, offset)
      .pipe(
        switchMap((result) => this.loadProductDetails(result)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (result) => {
          this._orders.set(result.orders);
          this.totalRecords.set(result.totalRecords);
          this.status.set('success');
        },
        error: (error: unknown) => {
          const message = this.orderService.customerOrdersErrorMessage(error);
          this.error.set(message);
          this.status.set('error');
          this.toast.showError(message);
        },
      });
  }

  /**
   * The signed-in customer's orders these ORDERS records name, in their order: customer_orders/get read
   * SEARCH_SCAN_PAGE_SIZE at a time until every record is found or the orders end (findInPages), each with its
   * products' names and images. No records: no request.
   */
  // CHANGED (new)
  private findOrders(records: readonly SearchRecord[]): Observable<OrderSummary[]> {
    if (!records.length) return of([]);
    const customerId = this.auth.customerId();
    if (customerId === undefined) {
      return throwError(() => new Error('Sign in with a customer account to search your orders.'));
    }
    return findInPages<OrderSummary, string>(
      records.flatMap(recordKeys),
      orderKeys,
      (page, limit) =>
        defer(() => this.orderService.getCustomerOrders(customerId, limit, (page - 1) * limit)).pipe(
          map(({ orders, totalRecords }) => ({ rows: orders, total: totalRecords })),
        ),
      { pageSize: SEARCH_SCAN_PAGE_SIZE },
    ).pipe(
      switchMap((orders) => this.loadProductDetails({ orders, totalRecords: orders.length })),
      map(({ orders }) => orders),
    );
  }

  /**
   * Adds each item's product name and image (products/get), and for an item ordered with a variant, that variant's
   * image (product_variant/get, once per product). Products and variants already read are not read again.
   */
  // CHANGED: also the variants of products ordered with one (their image is the item's image).
  private loadProductDetails(page: CustomerOrdersPage): Observable<CustomerOrdersPage> {
    const items = page.orders.flatMap((order) => order.items);
    const productIds = [...new Set(items.flatMap((item) => item.productId === undefined ? [] : [item.productId]))];
    const variantProductIds = [
      ...new Set(
        items.flatMap((item) =>
          item.productId === undefined || item.productVariantId === null || item.productVariantId === undefined
            ? []
            : [item.productId],
        ),
      ),
    ];
    const missingIds = productIds.filter((id) => !this.productDetails.has(id));
    const missingVariantIds = variantProductIds.filter((id) => !this.productVariants.has(id));
    if (!missingIds.length && !missingVariantIds.length) return of(this.attachProductDetails(page));

    let incomplete = false;
    const details$ = missingIds.length
      ? forkJoin(
          missingIds.map((id) =>
            this.products.loadProductById(id).pipe(
              catchError(() => {
                incomplete = true;
                return of(null);
              }),
            ),
          ),
        )
      : of<(ProductDetails | null)[]>([]);
    // A product whose variants could not be read still shows product-only order lines; variant lines remain image-isolated.
    const variants$ = missingVariantIds.length
      ? forkJoin(
          missingVariantIds.map((id) =>
            this.variantService.loadProductVariants(id).pipe(
              catchError(() => {
                incomplete = true;
                return of<ProductVariant[]>([]);
              }),
            ),
          ),
        )
      : of<ProductVariant[][]>([]);
    return forkJoin([details$, variants$]).pipe(
      map(([details, variantLists]) => {
        details.forEach((detail, index) => this.productDetails.set(missingIds[index], detail));
        variantLists.forEach((variants, index) => this.productVariants.set(missingVariantIds[index], variants));
        if (incomplete) {
          this.toast.showError('Some product details could not be loaded. Order totals are still available.');
        }
        return this.attachProductDetails(page);
      }),
    );
  }

  private attachProductDetails(page: CustomerOrdersPage): CustomerOrdersPage {
    return {
      ...page,
      orders: page.orders.map((order) => ({
        ...order,
        items: order.items.map((item) => {
          const details =
            item.productId === undefined ? null : this.productDetails.get(item.productId);
          // The ordered variant uses only its own image; a product-only line uses the product image.
          const variant =
            item.productId === undefined || item.productVariantId === null || item.productVariantId === undefined
              ? undefined
              : this.productVariants.get(item.productId)?.find((entry) => entry.id.trim() === String(item.productVariantId));
          const variantImage = variant ? variantImageSource(variant) : {};
          // CHANGED: an S3 key is passed as imageKey (the card shows its signed URL) instead of being turned
          // into the broken relative URL "/products/<file>". Legacy "uploads/..." paths keep their URL.
          // CHANGED: productDetailsImage, so a PRODUCT_IMAGE the backend stored as "products/<id>/images/<file>"
          // shows its products/get IMAGES URL; it became the broken URL "/products/<id>/images/<file>".
          const hasVariant = item.productVariantId !== null && item.productVariantId !== undefined;
          const productImage = hasVariant ? {} : productDetailsImage(details);
          const imageKey = hasVariant ? variantImage.imageKey ?? '' : productImage.imageKey ?? '';
          const image = imageKey ? undefined : hasVariant ? variantImage.imageUrl : productImage.imageUrl;
          return {
            ...item,
            ...(details?.PRODUCT_NAME.trim() ? { name: details.PRODUCT_NAME.trim() } : {}),
            imageKey: imageKey || undefined,
            image: image || undefined,
          };
        }),
      })),
    };
  }

}
