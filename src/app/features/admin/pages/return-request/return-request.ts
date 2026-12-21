import { DOCUMENT, formatCurrency, formatDate as formatLocaleDate } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  LOCALE_ID,
  TemplateRef,
  afterNextRender,
  computed,
  inject,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { EMPTY, Observable, Subscription, catchError, defer, distinctUntilChanged, finalize, map, switchMap, tap } from 'rxjs';
import { AuthService } from '@core/services/auth.service';
import { SearchService, moduleRecordIds } from '@core/services/search.service';
import { ToastService } from '@core/services/toast.service';
import { OrderService, ReturnRequestCounts, isReturnType, shippingStatusLabel } from '@features/orders/services/order.service';
import { DateFilterOption, SellerVerificationService } from '@features/admin/services/seller-verification.service';
import { SellerOnboardingService } from '@features/seller/services/seller-onboarding.service';
import { Badge, BadgeTone } from '@shared/components/badge/badge';
import { Button } from '@shared/components/button/button';
import { Card } from '@shared/components/card/card';
import { DateRangeFilter, DateRangeOption } from '@shared/components/date-range-filter/date-range-filter';
import { Dialog } from '@shared/components/dialog/dialog';
import { ExportButton } from '@shared/components/export-button/export-button';
import { Input } from '@shared/components/input/input';
import { LoadingSpinner } from '@shared/components/loading-spinner/loading-spinner';
import { PageHeading } from '@shared/components/page-heading/page-heading';
import { Pagination } from '@shared/components/pagination/pagination';
import { SearchableSelect, SearchableSelectOption } from '@shared/components/searchable-select/searchable-select';
import { Select } from '@shared/components/select/select';
import { StatCard, StatCardIcon, StatCardTone } from '@shared/components/stat-card/stat-card';
import { Table, TableCellContext, TableColumn, TableHeaderContext } from '@shared/components/table/table';
import {
  ReturnDecision,
  ReturnReasonOption,
  ReturnRequestRow,
  ReturnRequestsPage,
  ShipmentItem,
  ShipmentTracking,
  StatusOption,
} from '@shared/models';
import { saveFile } from '@shared/utils/file-download';
import { eventValue } from '@shared/utils/form-events';
import { applySearchFromUrl, findInPages, screenSearch, searchErrorMessage } from '@shared/utils/search-state';

type LoadStatus = 'loading' | 'success' | 'error';
// CHANGED (new): the columns the table sorts by (the requests of the page on screen, as search does).
// CHANGED: not by Return ID (that column is removed).
type SortKey = 'orderNumber' | 'status' | 'createdAt';
type SortDirection = 'asc' | 'desc';

interface ReturnStat {
  label: string;
  value: string;
  trend: string;
  trendDirection: 'up' | 'down';
  trendTone: 'positive' | 'negative';
  icon: StatCardIcon;
  iconImage?: string;
  tone: StatCardTone;
}

/** One label / value line of the details dialog ('—' when the APIs do not have it). */
// CHANGED (new)
interface DetailField {
  label: string;
  value: string;
}

/** The order's tracking details (GET tracking), read when a request's details open. */
// CHANGED (new)
interface TrackingState {
  status: 'idle' | 'loading' | 'success' | 'error';
  shipment: ShipmentTracking | null;
}

// CHANGED: 5 requests per page (it was 10).
const PAGE_SIZE = 5;
/** CHANGED (new): the update the actions dialog is sending: Approve, Reject, or Save Status (ACTION null). */
type PendingAction = ReturnDecision | 'STATUS';
const ALL_FILTER = -1;
/** Same display format as the refund screen's dates (e.g. "16 Nov 2026"). */
const DATE_FORMAT = 'dd MMM y';
const STATUS_TONES: Record<string, BadgeTone> = {
  PENDING: 'warning',
  'IN TRANSIT': 'info',
  APPROVED: 'success',
  REJECTED: 'danger',
};
const SORT_KEYS: readonly string[] = ['orderNumber', 'status', 'createdAt'];
/** CHANGED (new): the browser could not save the exported file (as in Order Management). */
const EXPORT_SAVE_ERROR = 'The exported file could not be downloaded. Please try again.';
/**
 * CHANGED (new): a search reads the filtered list this many requests at a time to find the RETURN_IDs it matched
 * (return_request/get cannot read a request by its ID), stopping once every one is found or the list ends, and after
 * SEARCH_SCAN_MAX_PAGES pages at most.
 */
const SEARCH_SCAN_PAGE_SIZE = 100;
const SEARCH_SCAN_MAX_PAGES = 20;

const STATS: readonly ReturnStat[] = [
  { label: 'Total Requests', value: '—', trend: '', trendDirection: 'up', trendTone: 'positive', icon: 'returns', iconImage: './images/totalRequest.svg', tone: 'indigo' },
  { label: 'Pending', value: '—', trend: '', trendDirection: 'up', trendTone: 'positive', icon: 'pending', iconImage: './images/returnRequest-Pending.svg', tone: 'amber' },
  { label: 'Approved', value: '—', trend: '', trendDirection: 'up', trendTone: 'positive', icon: 'approved', tone: 'green' },
  { label: 'In Transit', value: '—', trend: '', trendDirection: 'down', trendTone: 'positive', icon: 'transit', tone: 'cyan' },
  { label: 'Rejected', value: '—', trend: '', trendDirection: 'down', trendTone: 'negative', icon: 'rejected', tone: 'red' },
];

function normalizedStatus(status: string | null): string {
  return (status ?? '').trim().toUpperCase().replace(/_/g, ' ');
}

function isSortKey(key: string): key is SortKey {
  return SORT_KEYS.includes(key);
}

/** "PENDING" / "in_transit" -> "Pending" / "In Transit". */
function titleCase(value: string): string {
  return value.toLowerCase().replace(/\b\w/g, (character) => character.toUpperCase());
}

/**
 * Return Request (Admin and Seller). The listing reads return_request/get (Admin: every seller's requests with the
 * day / status / reason filters; Seller: their own, by SELLER_ID), sorted on the page on screen.
 *
 * CHANGED: the search is the global search (GET search?search=…): the table shows only its RETURNS, every matching
 * request of the filters (not only the page on screen), found by RETURN_ID in the filtered list (findReturnRequests).
 *
 * CHANGED: a request's order number opens its details dialog (read only), which shows the return's own fields and,
 * from the order's tracking (GET tracking, the API the customer's Cancel / Return Item uses), the returned product's
 * SKU, price, seller and shipment. The return type (Refund / Replace) is named from the shipping statuses
 * (RETURN/REFUND, RETURN/REPLACE).
 *
 * CHANGED: each row's three-dot action opens the actions dialog: a required Return Status (the shipping statuses,
 * shipping_status/get) and Approve, Reject and Save Status, each sending PUT return_request/update `{ RETURN_ID,
 * RETURN_STATUS, ACTION }` with the row's RETURN_ID, the SHIPPING_STATUS_ID picked and ACTION APPROVED, REJECTED or null
 * (the status only). A request the listing reports as Approved (Rejected) cannot be approved (rejected) again.
 */
@Component({
  selector: 'app-admin-return-request',
  // CHANGED: no Checkbox (the row selection column is removed).
  imports: [
    Badge, Button, Card, DateRangeFilter, Dialog, ExportButton, Input, LoadingSpinner, PageHeading, Pagination,
    SearchableSelect, Select, StatCard, Table,
  ],
  templateUrl: './return-request.html',
  styleUrl: './return-request.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReturnRequest {
  private readonly orderService = inject(OrderService);
  private readonly sellerOnboarding = inject(SellerOnboardingService);
  private readonly dateFilterService = inject(SellerVerificationService);
  // CHANGED (new): the global search (GET search, its RETURNS).
  private readonly searchService = inject(SearchService);
  private readonly toast = inject(ToastService);
  private readonly locale = inject(LOCALE_ID);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  // CHANGED (new): saves the Admin export's file.
  private readonly document = inject(DOCUMENT);
  // CHANGED (new): Sellers list only their own return requests (SELLER_ID + paging). That API has no
  // day/status/reason filters, so those controls are hidden for Sellers; Admins are unchanged.
  protected readonly isSeller = inject(AuthService).user()?.userType?.trim().toUpperCase() === 'SELLER';
  protected readonly pageSize = PAGE_SIZE;
  protected readonly rangeOptions = signal<readonly DateRangeOption[]>([]);
  protected readonly dateFilterLoadStatus = signal<LoadStatus>('loading');
  protected readonly dateFilterLoadError = signal('');
  private readonly dateFilterRetry = signal(0);
  private readonly returnCounts = signal<ReturnRequestCounts | null>(null);
  protected readonly countLoadStatus = signal<LoadStatus>('loading');
  protected readonly countLoadError = signal('');
  protected readonly stats = computed(() => {
    const counts = this.returnCounts();
    const values = counts
      ? [counts.totalRequests, counts.pending, counts.approved, counts.inTransit, counts.rejected]
      : null;
    return STATS.map((stat, index) => ({ ...stat, value: values ? String(values[index]) : '—' }));
  });

  protected readonly tableRows = signal<readonly ReturnRequestRow[]>([]);
  protected readonly totalRecords = signal(0);
  protected readonly requestLoadStatus = signal<LoadStatus>('loading');
  protected readonly requestLoadError = signal('');
  private readonly listingRetry = signal(0);
  /** CHANGED (new): an Admin export request is running (one at a time). */
  protected readonly exporting = signal(false);
  /** The next listing read keeps the table on screen (after a status update). */
  private quietListing = false;

  protected readonly statusOptions = signal<readonly StatusOption[]>([]);
  protected readonly statusLoadStatus = signal<LoadStatus>('loading');
  protected readonly statusLoadError = signal('');
  private readonly statusRetry = signal(0);
  protected readonly reasons = signal<readonly ReturnReasonOption[]>([]);
  protected readonly reasonLoadStatus = signal<LoadStatus>('loading');
  protected readonly reasonLoadError = signal('');
  private readonly reasonRetry = signal(0);
  /**
   * CHANGED: the shipping statuses (shipping_status/get): the actions dialog's Return Status options (it was
   * return_status), and the names of the return types (RETURN/REFUND, RETURN/REPLACE) of RETURN_OPTION.
   */
  private readonly shippingStatuses = signal<readonly StatusOption[]>([]);
  protected readonly shippingStatusLoadStatus = signal<LoadStatus>('loading');
  private readonly shippingStatusRetry = signal(0);
  private readonly returnTypes = computed(() => this.shippingStatuses().filter(isReturnType));

  protected readonly query = signal('');
  protected readonly statusId = signal(ALL_FILTER);
  protected readonly reasonId = signal(ALL_FILTER);
  protected readonly range = signal('');
  protected readonly page = signal(1);
  /** CHANGED (new): the table's sort (null: the API's order). */
  protected readonly sort = signal<{ key: SortKey; direction: SortDirection } | null>(null);
  protected readonly statusValue = computed(() => {
    return String(this.statusId());
  });
  private readonly pageRequest = computed(() => ({
    days: Number(this.range()),
    dateFiltersReady: this.isSeller || this.dateFilterLoadStatus() === 'success',
    statusId: this.statusId(),
    reasonId: this.reasonId(),
    page: this.page(),
    retry: this.listingRetry(),
  }));

  private readonly sortHeader = viewChild<TemplateRef<TableHeaderContext<ReturnRequestRow>>>('sortHeader');
  private readonly orderNoCell = viewChild<TemplateRef<TableCellContext<ReturnRequestRow>>>('orderNoCell');
  private readonly productCell = viewChild<TemplateRef<TableCellContext<ReturnRequestRow>>>('productCell');
  private readonly sellerCell = viewChild<TemplateRef<TableCellContext<ReturnRequestRow>>>('sellerCell');
  private readonly returnTypeCell = viewChild<TemplateRef<TableCellContext<ReturnRequestRow>>>('returnTypeCell');
  private readonly reasonCell = viewChild<TemplateRef<TableCellContext<ReturnRequestRow>>>('reasonCell');
  private readonly imagesCell = viewChild<TemplateRef<TableCellContext<ReturnRequestRow>>>('imagesCell');
  private readonly addressCell = viewChild<TemplateRef<TableCellContext<ReturnRequestRow>>>('addressCell');
  private readonly statusCell = viewChild<TemplateRef<TableCellContext<ReturnRequestRow>>>('statusCell');
  private readonly dateCell = viewChild<TemplateRef<TableCellContext<ReturnRequestRow>>>('dateCell');
  private readonly actionCell = viewChild<TemplateRef<TableCellContext<ReturnRequestRow>>>('actionCell');

  // The widths add up to 100% and fit each header at the table's minimum width (return-request.scss).
  protected readonly tableColumns = computed<readonly TableColumn<ReturnRequestRow>[]>(() => {
    const sortHeader = this.sortHeader();
    return [
      { key: 'orderNumber', label: 'Order No', width: '8%', headerTemplate: sortHeader, cellTemplate: this.orderNoCell() },
      { key: 'productName', label: 'Product', width: '13%', emphasized: true, cellTemplate: this.productCell() },
      { key: 'seller', label: 'Seller', width: '7%', cellTemplate: this.sellerCell() },
      { key: 'quantity', label: 'Quantity', width: '5%', align: 'center' },
      { key: 'returnType', label: 'Return Type', width: '9%', cellTemplate: this.returnTypeCell() },
      { key: 'reason', label: 'Return Reason', width: '12%', emphasized: true, cellTemplate: this.reasonCell() },
      { key: 'images', label: 'Return Images', width: '10%', cellTemplate: this.imagesCell() },
      { key: 'address', label: 'Pickup Address', width: '12%', cellTemplate: this.addressCell() },
      { key: 'status', label: 'Return Status', width: '9%', align: 'center', headerTemplate: sortHeader, cellTemplate: this.statusCell() },
      { key: 'createdAt', label: 'Requested On', width: '9%', headerTemplate: sortHeader, cellTemplate: this.dateCell() },
      { key: 'actions', label: 'Actions', width: '6%', align: 'center', overflowVisible: true, cellTemplate: this.actionCell() },
    ];
  });

  /**
   * The search text's requests: the global search's RETURNS (debounced, the latest text only), found by their
   * RETURN_ID in the filtered list (Admin: the day / status / reason filters; Seller: their own requests), so every
   * column and action stays. Searched again when a filter changes.
   */
  // CHANGED (new): replaces the search of the page on screen in the browser.
  protected readonly search = screenSearch(
    this.query,
    (term) => {
      const days = Number(this.range());
      if (!this.isSeller && this.dateFilterLoadStatus() !== 'success') return EMPTY;
      const statusId = this.statusId();
      const reasonId = this.reasonId();
      return this.searchService.search(term).pipe(
        switchMap((results) => this.findReturnRequests(moduleRecordIds(results, 'RETURNS'), days, statusId, reasonId)),
      );
    },
    { refreshOn: computed(() => `${this.range()}:${this.statusId()}:${this.reasonId()}:${this.dateFilterLoadStatus()}`) },
  );
  // CHANGED (new)
  protected readonly searchError = computed(() => {
    const state = this.search.state();
    return state.status === 'error' ? searchErrorMessage(state.error, 'Return requests could not be searched.') : '';
  });
  /** The search's requests (an approval or rejection made here shows on them at once, until the next search). */
  // CHANGED (new)
  private readonly searchRows = linkedSignal<readonly ReturnRequestRow[]>(() => this.search.results() ?? []);
  /** The page of search results on screen (back to 1 for each new text). */
  // CHANGED (new)
  protected readonly searchPage = linkedSignal({ source: () => this.search.state().term, computation: () => 1 });

  // CHANGED: the search's requests while a search is shown, else the page's (no search in the browser).
  protected readonly filteredRows = computed(() => (this.search.active() ? this.searchRows() : this.tableRows()));

  /** The requests shown in the chosen sort order (the API's order without one); a page of them while searching. */
  // CHANGED: sorted.
  // CHANGED: a page of the search's requests while a search is shown (the listing's page is one API page).
  protected readonly visibleRows = computed(() => {
    const rows = this.filteredRows();
    const sort = this.sort();
    const sorted = sort ? [...rows].sort((a, b) => this.compareRows(a, b, sort.key, sort.direction)) : rows;
    if (!this.search.active()) return sorted;
    const start = (this.searchPage() - 1) * PAGE_SIZE;
    return sorted.slice(start, start + PAGE_SIZE);
  });

  // ---- Details and status update (CHANGED (new)) ----

  private readonly activeReturnId = signal<number | null>(null);
  /** The request as it was when opened (or last updated), should a reload leave it off the page on screen. */
  private readonly activeSnapshot = signal<ReturnRequestRow | null>(null);
  /** The request whose details dialog is open, as the latest listing read has it. */
  // CHANGED: or the latest search (the rows shown).
  protected readonly activeRequest = computed(() => {
    const id = this.activeReturnId();
    if (id === null) return null;
    return this.filteredRows().find((row) => row.returnId === id) ?? this.activeSnapshot();
  });
  protected readonly tracking = signal<TrackingState>({ status: 'idle', shipment: null });
  private trackingRequest?: Subscription;
  /**
   * The returned product's tracking row: the same PRODUCT_ID, and the same PRODUCT_VARIANT_ID when both are known.
   * Null when the tracking has no such product (no other product's details are shown).
   */
  protected readonly trackedItem = computed<ShipmentItem | null>(() => {
    const request = this.activeRequest();
    const shipment = this.tracking().shipment;
    if (!request || !shipment || request.productId === null) return null;
    return (
      shipment.items.find(
        (item) =>
          item.productId === request.productId &&
          (request.variantId === null || item.variantId === undefined || item.variantId === request.variantId),
      ) ?? null
    );
  });

  protected readonly returnFields = computed<readonly DetailField[]>(() => {
    const request = this.activeRequest();
    if (!request) return [];
    return [
      { label: 'Return ID', value: `#${request.returnId}` },
      { label: 'Requested On', value: this.formatDate(request.createdAt) },
      { label: 'Return Type', value: this.returnTypeLabel(request) ?? '—' },
      { label: 'Return Reason', value: this.reasonLabel(request) ?? '—' },
      { label: 'Additional Details', value: request.description ?? '—' },
    ];
  });
  protected readonly productFields = computed<readonly DetailField[]>(() => {
    const request = this.activeRequest();
    if (!request) return [];
    const item = this.trackedItem();
    const variantId = request.variantId ?? item?.variantId ?? null;
    const sellerId = request.sellerId ?? item?.sellerId ?? null;
    return [
      { label: 'Order Number', value: request.orderNumber ?? '—' },
      { label: 'Product', value: request.productName ?? (request.productId !== null ? `Product #${request.productId}` : '—') },
      { label: 'SKU', value: item?.sku || '—' },
      { label: 'Variant', value: variantId !== null ? `#${variantId}` : '—' },
      { label: 'Quantity', value: String(request.quantity ?? item?.quantity ?? '—') },
      { label: 'Unit Price', value: item?.price != null ? formatCurrency(item.price, this.locale, '₹', 'INR', '1.2-2') : '—' },
      { label: 'Seller', value: request.sellerName ?? (sellerId !== null ? `Seller #${sellerId}` : '—') },
    ];
  });
  protected readonly pickupFields = computed<readonly DetailField[]>(() => {
    const request = this.activeRequest();
    if (!request) return [];
    // The delivery address stands in only when it is the pickup address (same ID).
    const item = this.trackedItem();
    const shipment = this.tracking().shipment;
    const delivery =
      shipment && item && request.pickupAddressId !== null && item.deliveryAddressId === request.pickupAddressId
        ? shipment.address
        : null;
    return [
      { label: 'Pickup Address', value: request.address ?? (delivery?.lines.join(', ') || '—') },
      { label: 'Customer', value: request.customerName ?? (delivery?.name || '—') },
      { label: 'Mobile', value: request.customerMobile ?? (delivery?.phone || '—') },
    ];
  });
  /** The order's shipment, only once the returned product is found in its tracking. */
  protected readonly shipmentFields = computed<readonly DetailField[]>(() => {
    const shipment = this.tracking().shipment;
    if (!shipment || !this.trackedItem()) return [];
    return [
      { label: 'Order Status', value: shipment.orderStatus ? titleCase(shipment.orderStatus) : '—' },
      { label: 'Shipping Status', value: shipment.shippingStatus ? shippingStatusLabel(shipment.shippingStatus) : '—' },
      { label: 'Carrier', value: shipment.carrier.name || '—' },
      { label: 'Tracking Number', value: shipment.carrier.trackingNo || '—' },
      { label: 'Shipment Number', value: shipment.shipmentNumber || '—' },
    ];
  });

  private dialogOpener: HTMLElement | null = null;
  private readonly detailsDialog = viewChild<ElementRef<HTMLElement>>('detailsDialog');
  protected readonly imagePreview = signal<string | null>(null);
  private imagePreviewOpener: HTMLElement | null = null;
  private readonly imagePreviewDialog = viewChild<ElementRef<HTMLElement>>('imagePreviewDialog');

  // ---- CHANGED (new): the actions dialog (the row's three-dot action; it replaces View / Review and the details
  // dialog's review) ----

  private readonly actionReturnId = signal<number | null>(null);
  /** The request as it was when the dialog opened, should a reload leave it off the page on screen. */
  private readonly actionSnapshot = signal<ReturnRequestRow | null>(null);
  /** The request whose actions dialog is open, as the latest listing read has it. */
  // CHANGED: or the latest search (the rows shown).
  protected readonly actionRequest = computed(() => {
    const id = this.actionReturnId();
    if (id === null) return null;
    return this.filteredRows().find((row) => row.returnId === id) ?? this.actionSnapshot();
  });
  /** The Return Status options: every shipping status, by SHIPPING_STATUS_ID. */
  protected readonly actionStatusOptions = computed<SearchableSelectOption[]>(() =>
    this.shippingStatuses().map((option) => ({ value: String(option.id), label: shippingStatusLabel(option.label) })),
  );
  /** The Return Status picked (a SHIPPING_STATUS_ID of the list), null until one is. */
  private readonly actionStatusChoice = signal<number | null>(null);
  protected readonly actionStatusValue = computed(() => {
    const statusId = this.actionStatusChoice();
    return statusId !== null && this.shippingStatuses().some((option) => option.id === statusId) ? String(statusId) : '';
  });
  /** "Select a return status…" after an action without one. */
  protected readonly actionStatusError = signal(false);
  /** Why the last update failed ('' when it did not). */
  protected readonly actionError = signal('');
  /** The update being sent: one at a time, and the dialog stays open meanwhile. */
  protected readonly pendingAction = signal<PendingAction | null>(null);
  /**
   * The request's status as the listing reports it (RETURN_STATUS_NAME, else its status ID's name in All Status):
   * an Approved request is not approved again, a Rejected one not rejected again. By name, not by a fixed status ID.
   */
  protected readonly actionRequestStatus = computed(() => {
    const request = this.actionRequest();
    return request ? this.normalizedRequestStatus(request.status) : '';
  });
  protected readonly isApproved = computed(() => this.actionRequestStatus() === 'APPROVED');
  protected readonly isRejected = computed(() => this.actionRequestStatus() === 'REJECTED');
  protected readonly isPending = computed(() => this.actionRequestStatus() === 'PENDING');
  protected readonly saveStatusDisabled = computed(() => this.isPending() || this.pendingAction() !== null);
  private actionsOpener: HTMLElement | null = null;
  private readonly actionsDialog = viewChild<ElementRef<HTMLElement>>('actionsDialog');

  constructor() {
    // CHANGED (new): a `?q=` search (the Admin header search) fills the search field.
    applySearchFromUrl((text) => this.applyQuery(text));
    this.loadReturnCounts();
    if (!this.isSeller) {
      toObservable(this.dateFilterRetry)
        .pipe(
          switchMap(() => {
            this.dateFilterLoadStatus.set('loading');
            this.dateFilterLoadError.set('');
            return defer(() => this.dateFilterService.getDateFilters()).pipe(
              tap((filters) => this.applyDateFilters(filters)),
              catchError((error: unknown) => {
                this.rangeOptions.set([]);
                this.dateFilterLoadStatus.set('error');
                this.dateFilterLoadError.set(this.dateFilterService.getDateFilterErrorMessage(error));
                this.toast.showError(this.dateFilterLoadError());
                return EMPTY;
              }),
            );
          }),
          takeUntilDestroyed(this.destroyRef),
        )
        .subscribe();
    } else {
      this.range.set('30');
      this.dateFilterLoadStatus.set('success');
    }
    toObservable(this.statusRetry)
      .pipe(
        switchMap(() => {
          this.statusLoadStatus.set('loading');
          this.statusLoadError.set('');
          return defer(() => this.orderService.getOrderStatuses(10, 0)).pipe(
            tap((options) => {
              this.statusOptions.set(options);
              this.statusLoadStatus.set('success');
            }),
            catchError((error: unknown) => {
              this.statusOptions.set([]);
              this.statusLoadStatus.set('error');
              this.statusLoadError.set(this.errorMessage(error, 'Return statuses could not be loaded.'));
              this.toast.showError(this.statusLoadError());
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();

    // CHANGED: return reasons only feed the reason filter, which Sellers do not have.
    if (!this.isSeller) {
      toObservable(this.reasonRetry)
        .pipe(
          switchMap(() => {
            this.reasonLoadStatus.set('loading');
            this.reasonLoadError.set('');
            return defer(() => this.orderService.getReturnReasons()).pipe(
              tap((reasons) => {
                this.reasons.set(reasons);
                this.reasonLoadStatus.set('success');
              }),
              catchError((error: unknown) => {
                this.reasons.set([]);
                this.reasonLoadStatus.set('error');
                this.reasonLoadError.set(this.errorMessage(error, 'Return reasons could not be loaded.'));
                this.toast.showError(this.reasonLoadError());
                return EMPTY;
              }),
            );
          }),
          takeUntilDestroyed(),
        )
        .subscribe();
    }

    // CHANGED: the shipping statuses (shipping_status/get?SHIPPING_STATUS_ID=-1): the actions dialog's Return Status
    // options, and the requests' return type names (without them a type shows by its ID). Retried from the dialog.
    toObservable(this.shippingStatusRetry)
      .pipe(
        switchMap(() => {
          this.shippingStatusLoadStatus.set('loading');
          return defer(() => this.orderService.getShippingStatuses()).pipe(
            tap((statuses) => {
              this.shippingStatuses.set(statuses);
              this.shippingStatusLoadStatus.set('success');
            }),
            catchError(() => {
              this.shippingStatusLoadStatus.set('error');
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe();

    toObservable(this.pageRequest)
      .pipe(
        distinctUntilChanged(
          (previous, current) =>
            previous.days === current.days &&
            previous.dateFiltersReady === current.dateFiltersReady &&
            previous.statusId === current.statusId &&
            previous.reasonId === current.reasonId &&
            previous.page === current.page &&
            previous.retry === current.retry,
        ),
        switchMap(({ days, dateFiltersReady, statusId, reasonId, page }) => {
          if (!dateFiltersReady) return EMPTY;
          // CHANGED: a quiet read (after a status update) keeps the table on screen while it loads.
          const quiet = this.quietListing;
          this.quietListing = false;
          if (!quiet) {
            this.requestLoadStatus.set('loading');
            this.requestLoadError.set('');
          }
          // CHANGED: the request now depends on the role; the response handling below is shared.
          return defer(() => this.loadReturnRequests(days, statusId, reasonId, page)).pipe(
            tap((result) => {
              this.tableRows.set(result.requests);
              this.totalRecords.set(result.totalRecords);
              this.requestLoadStatus.set('success');
            }),
            catchError((error: unknown) => {
              const message = this.errorMessage(error, 'Return requests could not be loaded.');
              this.toast.showError(message);
              if (quiet && this.requestLoadStatus() === 'success') return EMPTY;
              this.tableRows.set([]);
              this.totalRecords.set(0);
              this.requestLoadError.set(message);
              this.requestLoadStatus.set('error');
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe();

    this.destroyRef.onDestroy(() => this.trackingRequest?.unsubscribe());
  }

  protected statusTone(status: string | null): BadgeTone {
    return STATUS_TONES[this.normalizedRequestStatus(status)] ?? 'neutral';
  }

  protected statusLabel(status: string | null): string {
    const value = this.normalizedRequestStatus(status);
    return value ? titleCase(value) : '—';
  }

  /** The return type the customer chose (RETURN_OPTION), e.g. "Return/Refund"; null when the API sends none. */
  // CHANGED (new)
  protected returnTypeLabel(row: ReturnRequestRow): string | null {
    if (row.returnOptionName) return shippingStatusLabel(row.returnOptionName);
    if (row.returnOptionId === null) return null;
    const type = this.returnTypes().find((candidate) => candidate.id === row.returnOptionId);
    return type ? shippingStatusLabel(type.label) : `Option #${row.returnOptionId}`;
  }

  // CHANGED (new)
  protected returnTypeTone(row: ReturnRequestRow): BadgeTone {
    const label = (this.returnTypeLabel(row) ?? '').toUpperCase();
    return label.includes('REFUND') ? 'info' : label.includes('REPLACE') ? 'purple' : 'neutral';
  }

  /** RETURN_REASON, else the reason of its ID in the reason list. */
  // CHANGED (new)
  protected reasonLabel(row: ReturnRequestRow): string | null {
    return row.reason ?? this.reasons().find((reason) => reason.REASON_ID === row.reasonId)?.REASON ?? null;
  }

  // CHANGED (new)
  protected sellerLabel(row: ReturnRequestRow): string | null {
    return row.sellerName ?? (row.sellerId !== null ? `Seller #${row.sellerId}` : null);
  }

  protected formatDate(value: string | null): string {
    if (!value) return '—';
    if (Number.isNaN(Date.parse(value))) return value;
    try {
      return formatLocaleDate(value, DATE_FORMAT, this.locale);
    } catch {
      return value;
    }
  }

  protected setQuery(event: Event): void {
    this.applyQuery(eventValue(event) ?? '');
  }

  // CHANGED (new): shared by the field and `?q=` (the Admin header search opens this screen with it).
  private applyQuery(value: string): void {
    if (value === this.query()) return;
    this.query.set(value);
    this.page.set(1);
  }

  protected setRange(value: string): void {
    const option = this.rangeOptions().find((candidate) => candidate.value === value);
    if (!option || option.value === this.range()) return;
    this.range.set(option.value);
    this.page.set(1);
  }

  protected retryDateFilters(): void {
    this.dateFilterRetry.update((retry) => retry + 1);
  }

  private applyDateFilters(filters: readonly DateFilterOption[]): void {
    const options = filters.map((filter) => ({ label: filter.label, value: String(filter.days) }));
    this.rangeOptions.set(options);
    const selected = filters.find((filter) => String(filter.days) === this.range()) ??
      filters.find((filter) => filter.days === 30) ?? filters[0];
    this.range.set(selected ? String(selected.days) : '');
    if (!selected) {
      this.dateFilterLoadStatus.set('error');
      this.dateFilterLoadError.set('The date filter API returned no date ranges.');
      return;
    }
    this.dateFilterLoadStatus.set('success');
  }

  protected setFilter(filter: 'status' | 'reason', event: Event): void {
    const rawValue = eventValue(event);
    const value = rawValue === undefined ? NaN : Number(rawValue);
    if (!Number.isSafeInteger(value) || (value !== ALL_FILTER && value <= 0)) return;

    if (filter === 'status') {
      if (value === this.statusId()) return;
      this.statusId.set(value);
    } else {
      if (value === this.reasonId()) return;
      this.reasonId.set(value);
    }
    this.page.set(1);
  }

  /** Sorts by a column: ascending first, then descending. */
  // CHANGED (new)
  protected toggleSort(key: string): void {
    if (!isSortKey(key)) return;
    const current = this.sort();
    this.sort.set({ key, direction: current?.key === key && current.direction === 'asc' ? 'desc' : 'asc' });
  }

  // CHANGED (new)
  protected sortDirection(key: string): SortDirection | null {
    const sort = this.sort();
    return sort?.key === key ? sort.direction : null;
  }

  protected retryRequests(): void {
    this.listingRetry.update((retry) => retry + 1);
  }

  protected retryCounts(): void {
    this.loadReturnCounts();
  }

  /**
   * The summary cards: GET return_count/count for Admin and Seller alike, with no seller parameter. The backend reads
   * the logged-in seller from the access token, so a Seller gets only their own requests' counts.
   */
  // CHANGED: Sellers load the counts too (they were skipped, leaving the cards on '—'); still no SELLER_ID is sent.
  private loadReturnCounts(): void {
    this.countLoadStatus.set('loading');
    this.countLoadError.set('');
    defer(() => this.orderService.getReturnRequestCounts())
      .pipe(
        tap((counts) => {
          this.returnCounts.set(counts);
          this.countLoadStatus.set('success');
        }),
        catchError((error: unknown) => {
          this.countLoadStatus.set('error');
          this.countLoadError.set(this.errorMessage(error, 'Return request counts could not be loaded.'));
          return EMPTY;
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();
  }

  protected retryStatuses(): void {
    this.statusRetry.update((retry) => retry + 1);
  }

  protected retryReasons(): void {
    this.reasonRetry.update((retry) => retry + 1);
  }

  // CHANGED: retries the shipping statuses (the actions dialog's Return Status options).
  protected retryShippingStatuses(): void {
    this.shippingStatusRetry.update((retry) => retry + 1);
  }

  // CHANGED: a page of the search's requests while a search is shown, else a listing page.
  protected setPage(page: number): void {
    if (this.search.active()) this.searchPage.set(page);
    else this.page.set(page);
  }

  // ---- Details (CHANGED: read only; the status is updated from the actions dialog) ----

  /** Opens a request's details and reads its order's tracking (for the product's SKU, price, seller and shipment). */
  protected openDetails(row: ReturnRequestRow, opener?: EventTarget | null): void {
    this.dialogOpener = opener instanceof HTMLElement ? opener : null;
    this.activeReturnId.set(row.returnId);
    this.activeSnapshot.set(row);
    this.loadTracking(row.orderNumber);
    afterNextRender(() => this.detailsDialog()?.nativeElement.focus(), { injector: this.injector });
  }

  protected closeDetails(): void {
    this.activeReturnId.set(null);
    this.activeSnapshot.set(null);
    this.trackingRequest?.unsubscribe();
    this.tracking.set({ status: 'idle', shipment: null });
    const opener = this.dialogOpener;
    this.dialogOpener = null;
    if (opener?.isConnected) opener.focus();
  }

  protected retryTracking(): void {
    this.loadTracking(this.activeRequest()?.orderNumber ?? null);
  }

  protected openImagePreview(image: string, opener?: EventTarget | null): void {
    this.imagePreviewOpener = opener instanceof HTMLElement ? opener : null;
    this.imagePreview.set(image);
    afterNextRender(() => this.imagePreviewDialog()?.nativeElement.focus(), { injector: this.injector });
  }

  protected closeImagePreview(): void {
    this.imagePreview.set(null);
    const opener = this.imagePreviewOpener;
    this.imagePreviewOpener = null;
    if (opener?.isConnected) opener.focus();
  }

  // ---- Actions dialog (CHANGED (new)) ----

  /** The row's three-dot action: the actions dialog, with no Return Status picked yet. */
  protected openActions(row: ReturnRequestRow, opener?: EventTarget | null): void {
    this.actionsOpener = opener instanceof HTMLElement ? opener : null;
    this.actionReturnId.set(row.returnId);
    this.actionSnapshot.set(row);
    this.actionStatusChoice.set(null);
    this.actionStatusError.set(false);
    this.actionError.set('');
    if (this.shippingStatusLoadStatus() === 'error') this.retryShippingStatuses();
    afterNextRender(() => this.actionsDialog()?.nativeElement.focus(), { injector: this.injector });
  }

  /** Cancel / close (not while an update is being sent). */
  protected closeActions(): void {
    if (this.pendingAction()) return;
    this.actionReturnId.set(null);
    this.actionSnapshot.set(null);
    this.actionStatusChoice.set(null);
    this.actionStatusError.set(false);
    this.actionError.set('');
    const opener = this.actionsOpener;
    this.actionsOpener = null;
    if (opener?.isConnected) opener.focus();
  }

  protected setActionStatus(value: string): void {
    const statusId = Number(value);
    const valid = !!value && Number.isSafeInteger(statusId) && statusId > 0;
    this.actionStatusChoice.set(valid ? statusId : null);
    if (valid) this.actionStatusError.set(false);
    this.actionError.set('');
  }

  /**
   * Approve (APPROVED), Reject (REJECTED) or Save Status (null): PUT return_request/update `{ RETURN_ID, RETURN_STATUS,
   * ACTION }` with the row's RETURN_ID and the Return Status picked (required; nothing is sent without one), one update
   * at a time. An Approved (Rejected) request is not approved (rejected) again. On success: a toast, the dialog closes,
   * and the table is read again (with the status the backend set); an approval or rejection shows on the row at once.
   * On failure the dialog stays open with the reason.
   */
  protected submitAction(action: ReturnDecision | null): void {
    const request = this.actionRequest();
    if (!request || this.pendingAction()) return;
    if (action === null ? this.saveStatusDisabled() : !this.isPending()) return;
    const statusId = this.actionStatusValue() ? this.actionStatusChoice() : null;
    if (statusId === null) {
      this.actionStatusError.set(true);
      return;
    }

    this.actionStatusError.set(false);
    this.actionError.set('');
    this.pendingAction.set(action ?? 'STATUS');
    defer(() =>
      this.orderService.reviewReturnRequest({ RETURN_ID: request.returnId, RETURN_STATUS: statusId, ACTION: action }),
    )
      .pipe(
        finalize(() => this.pendingAction.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (message) => {
          // An approval or rejection shows at once (so it cannot be sent again); the listing read below brings the
          // status the backend set.
          if (action) {
            const decided = (rows: readonly ReturnRequestRow[]): readonly ReturnRequestRow[] =>
              rows.map((row) => (row.returnId === request.returnId ? { ...row, status: action, statusId: null } : row));
            this.tableRows.update(decided);
            // CHANGED (new): the row may be a search result.
            this.searchRows.update(decided);
          }
          this.toast.showSuccess(message);
          this.pendingAction.set(null);
          this.closeActions();
          this.quietListing = true;
          this.listingRetry.update((retry) => retry + 1);
          this.loadReturnCounts();
          // CHANGED (new): a search shown reads its requests again (with the status the backend set).
          this.search.retry();
        },
        error: (error: unknown) => {
          const message = this.orderService.returnReviewErrorMessage(error, action);
          this.actionError.set(message);
          this.toast.showError(message);
        },
      });
  }

  /**
   * Admin: every seller's requests with the day/status/reason filters.
   * Seller: only the logged-in seller's requests; SELLER_ID is resolved from their seller record.
   */
  // CHANGED (new): picks the Admin or Seller return request API for the current page.
  // CHANGED: any LIMIT / OFFSET (the search reads larger pages, see findReturnRequests); the listing's are unchanged.
  private loadReturnRequests(
    days: number,
    statusId: number,
    reasonId: number,
    page: number,
    limit = PAGE_SIZE,
  ): Observable<ReturnRequestsPage> {
    const offset = (page - 1) * limit;
    if (!this.isSeller) {
      return this.orderService.getReturnRequests({
        DAYS: days,
        RETURN_STATUS: statusId,
        RETURN_REASON: reasonId,
        LIMIT: limit,
        OFFSET: offset,
      });
    }
    return this.sellerOnboarding.getCurrentSellerId().pipe(
      switchMap((sellerId) =>
        this.orderService.getSellerReturnRequests({ SELLER_ID: sellerId, LIMIT: limit, OFFSET: offset }),
      ),
    );
  }

  /**
   * The requests with these RETURN_IDs (the global search's RETURNS), in that order, as the filtered list has them:
   * return_request/get under the same filters, SEARCH_SCAN_PAGE_SIZE at a time, until every ID is found, the list ends
   * or SEARCH_SCAN_MAX_PAGES were read (findInPages). A request outside the filters is not found. No IDs: no request.
   */
  // CHANGED (new): return_request/get cannot read one request by its ID.
  private findReturnRequests(
    ids: readonly number[],
    days: number,
    statusId: number,
    reasonId: number,
  ): Observable<ReturnRequestRow[]> {
    return findInPages(
      ids,
      (row) => row.returnId,
      (page, limit) =>
        this.loadReturnRequests(days, statusId, reasonId, page, limit).pipe(
          map(({ requests, totalRecords }) => ({ rows: requests, total: totalRecords })),
        ),
      { pageSize: SEARCH_SCAN_PAGE_SIZE, maxPages: SEARCH_SCAN_MAX_PAGES },
    );
  }

  /** The order's tracking (GET tracking); a failure only leaves the shipment details out. */
  // CHANGED (new)
  private loadTracking(orderNumber: string | null): void {
    this.trackingRequest?.unsubscribe();
    if (!orderNumber) {
      this.tracking.set({ status: 'error', shipment: null });
      return;
    }
    this.tracking.set({ status: 'loading', shipment: null });
    this.trackingRequest = defer(() => this.orderService.getShipmentTracking(orderNumber))
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (shipment) => this.tracking.set({ status: 'success', shipment }),
        error: () => this.tracking.set({ status: 'error', shipment: null }),
      });
  }

  private normalizedRequestStatus(status: string | null): string {
    const value = status?.trim() ?? '';
    const option = this.statusOptions().find((item) => String(item.id) === value);
    return normalizedStatus(option?.label ?? status);
  }

  /** Rows without a value go last in both directions. */
  private compareRows(a: ReturnRequestRow, b: ReturnRequestRow, key: SortKey, direction: SortDirection): number {
    const value = (row: ReturnRequestRow): string | number | null => {
      switch (key) {
        case 'orderNumber': return row.orderNumber;
        case 'status': return row.status ? this.statusLabel(row.status) : null;
        case 'createdAt': {
          const time = row.createdAt ? Date.parse(row.createdAt) : NaN;
          return Number.isFinite(time) ? time : null;
        }
      }
    };
    const first = value(a);
    const second = value(b);
    if (first === null || second === null) return first === second ? 0 : first === null ? 1 : -1;
    const order =
      typeof first === 'number' && typeof second === 'number'
        ? first - second
        : String(first).localeCompare(String(second), undefined, { numeric: true, sensitivity: 'base' });
    return direction === 'asc' ? order : -order;
  }

  /**
   * Export. Admin: GET return_request/export with the filters the table shows now (date range, return status and
   * return reason; DAYS=30&RETURN_STATUS=-1&RETURN_REASON=-1 until they are changed), then saves the file the API sends
   * under its name. One export at a time; a failed request or download is a toast. The file holds every request of
   * those filters, not only this page or the search (the API has no parameter for them).
   * Seller: unchanged, the CSV of the requests shown (exportVisibleRequests).
   */
  // CHANGED: the Admin export calls the export API (it was the CSV of the page on screen, as the Seller's still is).
  protected exportRequests(): void {
    if (this.isSeller) {
      this.exportVisibleRequests();
      return;
    }
    if (this.dateFilterLoadStatus() !== 'success') return;
    if (this.exporting()) return;
    this.exporting.set(true);
    this.orderService
      .exportReturnRequests({
        DAYS: Number(this.range()),
        RETURN_STATUS: this.statusId(),
        RETURN_REASON: this.reasonId(),
      })
      .pipe(
        finalize(() => this.exporting.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: ({ file, fileName }) => {
          try {
            saveFile(file, fileName, this.document);
          } catch {
            this.toast.showError(EXPORT_SAVE_ERROR);
          }
        },
        error: (error: unknown) => this.toast.showError(this.orderService.returnExportErrorMessage(error)),
      });
  }

  // CHANGED: exports the requests shown (searched and sorted); there is no row selection any more.
  // CHANGED: the Seller's export only (the Admin's calls the export API, exportRequests).
  private exportVisibleRequests(): void {
    const rows = this.visibleRows();
    // CHANGED: with the Return ID, Return Type, Seller and Requested On.
    const header = [
      'Return ID', 'Order No', 'Product', 'Variant', 'Quantity', 'Seller', 'Return Type', 'Return Reason',
      'Pickup Address', 'Return Status', 'Requested On',
    ];
    const lines = rows.map((row) =>
      [
        row.returnId,
        row.orderNumber ?? '—',
        row.productName ?? '—',
        row.variantId !== null ? `#${row.variantId}` : '—',
        row.quantity ?? '—',
        this.sellerLabel(row) ?? '—',
        this.returnTypeLabel(row) ?? '—',
        this.reasonLabel(row) ?? '—',
        row.address ?? '—',
        this.statusLabel(row.status),
        this.formatDate(row.createdAt),
      ]
        .map((value) => `"${String(value).replace(/"/g, '""')}"`)
        .join(','),
    );
    const url = URL.createObjectURL(new Blob([[header.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'return-requests.csv';
    link.click();
    URL.revokeObjectURL(url);
  }

  private errorMessage(error: unknown, fallback: string): string {
    if (error instanceof HttpErrorResponse) {
      const body: unknown = error.error;
      if (typeof body === 'string' && body.trim()) return body.trim();
      if (typeof body === 'object' && body !== null && !Array.isArray(body)) {
        const message = (body as Record<string, unknown>)['message'] ?? (body as Record<string, unknown>)['MESSAGE'];
        if (typeof message === 'string' && message.trim()) return message.trim();
      }
      return error.status ? `${fallback} (HTTP ${error.status}).` : fallback;
    }
    return error instanceof Error && error.message.trim() ? error.message : fallback;
  }
}
