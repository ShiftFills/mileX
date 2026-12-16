import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  TemplateRef,
  afterNextRender,
  computed,
  inject,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import {
  EMPTY, Observable, catchError, defer, distinctUntilChanged, filter, finalize, forkJoin, map, of, shareReplay, switchMap,
  tap,
} from 'rxjs';
import { S3ImageService } from '@core/services/s3-image.service';
import { SearchService, moduleRecordIds } from '@core/services/search.service';
import { LoadingSpinner } from '@shared/components/loading-spinner/loading-spinner';
import { Badge, BadgeTone } from '@shared/components/badge/badge';
import { Button } from '@shared/components/button/button';
import { Card } from '@shared/components/card/card';
import { Checkbox } from '@shared/components/checkbox/checkbox';
import {
  DateRangeFilter,
  DateRangeOption,
} from '@shared/components/date-range-filter/date-range-filter';
import { Dialog } from '@shared/components/dialog/dialog';
import { ExportButton } from '@shared/components/export-button/export-button';
import { Input } from '@shared/components/input/input';
import { PageHeading } from '@shared/components/page-heading/page-heading';
import { Pagination } from '@shared/components/pagination/pagination';
import {
  SearchableSelect,
  SearchableSelectOption,
} from '@shared/components/searchable-select/searchable-select';
import { Select } from '@shared/components/select/select';
import { StatCard, StatCardIcon, StatCardTone } from '@shared/components/stat-card/stat-card';
import {
  Table,
  TableCellContext,
  TableColumn,
  TableHeaderContext,
} from '@shared/components/table/table';
import { Textarea } from '@shared/components/textarea/textarea';
import { ToastService } from '@core/services/toast.service';
import { DocumentPreview } from '@features/seller/components/document-preview/document-preview';
import {
  SellerLookupOption,
  SellerOnboardingService,
} from '@features/seller/services/seller-onboarding.service';
import { eventValue } from '@shared/utils/form-events';
import { saveFile } from '@shared/utils/file-download';
import { applySearchFromUrl, findInPages, screenSearch, searchErrorMessage } from '@shared/utils/search-state';
import {
  REQUIRED_SELLER_DOCUMENT_TYPES,
  SellerExportQuery,
  SellerSummary,
  DateFilterOption,
  SellerVerificationDetails,
  SellerVerificationRecord,
  SellerVerificationService,
  SellerVerificationStatus,
  StatusOption,
} from '../../services/seller-verification.service';

type SellerRow = SellerVerificationRecord;
type SellerDocument = SellerRow['documents'][number];

// CHANGED (new): Seller Details dialog helpers.
/** One label/value pair in a Seller Details section. */
interface DetailField {
  label: string;
  value: string;
}

/** Names for the lookup IDs a seller record may carry instead of names. */
interface LookupNames {
  state: string;
  country: string;
  accountType: string;
}

const NO_LOOKUP_NAMES: LookupNames = { state: '', country: '', accountType: '' };
const LOOKUP_ID = /^\d+$/;

/** The fields that have a value (empty values and the '—' placeholder are not shown). */
function visibleFields(fields: readonly (readonly [string, string | undefined])[]): DetailField[] {
  return fields
    .map(([label, value]) => ({ label, value: value?.trim() ?? '' }))
    .filter((field) => field.value !== '' && field.value !== '—');
}

/** The value itself when it is a name, else the name of the option with that ID ('' when unknown). */
function lookupName(value: string, options: readonly SellerLookupOption[]): string {
  if (!LOOKUP_ID.test(value)) return value;
  return options.find((option) => option.id === value)?.name ?? '';
}

/** A status sent as text (e.g. DOCUMENT_STATUS), shown with the tone of the matching verification status. */
function statusDisplay(raw: string): { label: string; tone: BadgeTone } {
  const value = raw.trim().toUpperCase();
  const tone: BadgeTone =
    ['APPROVED', 'ACCEPTED', 'VERIFIED', 'ACTIVE'].includes(value) ? 'success'
      : value === 'REJECTED' ? 'danger'
        : value === 'PENDING' ? 'warning'
          : 'neutral';
  const label = value.charAt(0) + value.slice(1).toLowerCase().replace(/_/g, ' ');
  return { label, tone };
}

/** The account number with all but its last four digits hidden. */
function maskAccountNumber(accountNumber: string): string {
  const visible = accountNumber.slice(-4);
  return `${'•'.repeat(Math.max(4, Math.min(accountNumber.length - 4, 8)))}${accountNumber.length > 4 ? visible : ''}`;
}

interface SellerStat {
  key: keyof SellerSummary;
  label: string;
  value: string;
  trend: string;
  trendDirection: 'up' | 'down';
  trendTone: 'positive' | 'negative';
  icon: StatCardIcon;
  iconImage?: string;
  tone: StatCardTone;
}

const PAGE_SIZE = 5;
/** CHANGED (new): the export's DAYS when no date range is selected (the date filters could not be loaded). */
const EXPORT_DEFAULT_DAYS = 7;
/** CHANGED (new): the browser could not save the exported file (as in Order Management and Return Request). */
const EXPORT_SAVE_ERROR = 'The exported file could not be downloaded. Please try again.';
const STATUS_TONES: Record<SellerVerificationStatus, BadgeTone> = {
  Pending: 'warning',
  Approved: 'success',
  Rejected: 'danger',
};

function formatCount(count: number | null | undefined): string {
  return count === null || count === undefined ? '—' : count.toLocaleString('en-IN');
}

const STATS: readonly SellerStat[] = [
  {
    key: 'total',
    label: 'Total Sellers',
    value: '—',
    trend: '',
    trendDirection: 'up',
    trendTone: 'positive',
    icon: 'sellers',
    tone: 'indigo',
  },
  {
    key: 'pending',
    label: 'Pending Verification',
    value: '—',
    trend: '',
    trendDirection: 'up',
    trendTone: 'positive',
    icon: 'pending',
    iconImage: './images/returnRequest-Pending.svg',
    tone: 'amber',
  },
  {
    key: 'approved',
    label: 'Approved Sellers',
    value: '—',
    trend: '',
    trendDirection: 'up',
    trendTone: 'positive',
    icon: 'approved',
    tone: 'green',
  },
  {
    key: 'rejected',
    label: 'Rejected Sellers',
    value: '—',
    trend: '',
    trendDirection: 'down',
    trendTone: 'negative',
    icon: 'rejected',
    tone: 'red',
  },
];

@Component({
  selector: 'app-admin-seller-verification',
  imports: [
    Badge,
    Button,
    Card,
    Checkbox,
    DateRangeFilter,
    Dialog,
    DocumentPreview,
    ExportButton,
    Input,
    LoadingSpinner,
    PageHeading,
    Pagination,
    SearchableSelect,
    Select,
    StatCard,
    Table,
    Textarea,
  ],
  templateUrl: './seller-verification.html',
  styleUrl: './seller-verification.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SellerVerification {
  private readonly verificationService = inject(SellerVerificationService);
  // CHANGED (new): the global search (GET search, its SELLERS).
  private readonly searchService = inject(SearchService);
  private readonly sellerOnboardingService = inject(SellerOnboardingService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  // CHANGED (new): saves the exported file.
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  // CHANGED (new): signed URLs of S3 documents opened in the preview, by key (null when the URL could not be
  // loaded; no entry while loading). Kept apart from previewDocument, which a decision replaces.
  private readonly s3Images = inject(S3ImageService);
  private readonly documentUrls = signal<ReadonlyMap<string, string | null>>(new Map());
  protected readonly pageSize = PAGE_SIZE;

  private readonly summary = signal<SellerSummary | null>(null);
  protected readonly summaryStatus = signal<'loading' | 'success' | 'error'>('loading');
  private readonly summaryRetry = signal(0);
  protected readonly stats = computed<readonly SellerStat[]>(() => {
    const summary = this.summary();
    return STATS.map((stat) => ({ ...stat, value: formatCount(summary?.[stat.key]) }));
  });
  protected readonly statusOptions = signal<readonly StatusOption[]>([]);
  protected readonly statusOptionsStatus = signal<'loading' | 'success' | 'error'>('loading');
  private readonly statusRetry = signal(0);
  protected readonly businessTypes = signal<readonly SellerLookupOption[]>([]);
  protected readonly businessTypesStatus = signal<'loading' | 'success' | 'error'>('loading');
  protected readonly businessTypesError = signal('');
  private readonly businessTypesRetry = signal(0);
  protected readonly businessTypeOptions = computed<readonly SearchableSelectOption[]>(() =>
    [
      { label: 'All Business Types', value: '-1' },
      ...this.businessTypes().map((option) => ({ label: option.name, value: option.id })),
    ],
  );

  protected readonly sellers = signal<SellerRow[]>([]);
  protected readonly loadStatus = signal<'loading' | 'success' | 'error'>('loading');
  protected readonly loadError = signal('');
  private readonly retryCount = signal(0);
  private readonly totalSellers = signal<number | undefined>(undefined);
  private readonly hasNextPage = signal(false);
  protected readonly query = signal('');
  protected readonly status = signal('PENDING');
  protected readonly businessType = signal('-1');
  /** Selected DATE_FILTER_ID (as a string, because <select> values are strings). */
  protected readonly range = signal('');
  private readonly dateFilters = signal<readonly DateFilterOption[]>([]);
  private readonly dateFilterStatus = signal<'loading' | 'success' | 'error'>('loading');
  /** Options for the shared dropdown: label = FILTER_NAME, value = DATE_FILTER_ID. */
  protected readonly dateRangeOptions = computed<readonly DateRangeOption[]>(() =>
    this.dateFilters().map((filter) => ({ label: filter.label, value: String(filter.id) })),
  );
  /** DAYS for the selected DATE_FILTER_ID; this is what the seller API receives. */
  private readonly days = computed(
    () => this.dateFilters().find((filter) => String(filter.id) === this.range())?.days,
  );
  private readonly documentVerificationStatus = computed(() => {
    const selected = this.statusOptions().find(
      (option) => String(option.id) === this.status(),
    );
    return selected?.label.trim().toUpperCase() ?? this.status().trim().toUpperCase();
  });
  protected readonly page = signal(1);
  protected readonly selectedIds = signal<ReadonlySet<number>>(new Set());

  // ---- Export (CHANGED (new)) ----
  /** True while seller_verification/export runs: one export at a time. */
  protected readonly exporting = signal(false);
  /** Export waits for the date range and the statuses, so it sends what the table shows. */
  protected readonly exportReady = computed(
    () => this.dateFilterStatus() !== 'loading' && this.statusOptionsStatus() !== 'loading',
  );
  /** The seller of the one ticked row (the screen has no seller filter), or null when none or several are ticked. */
  private readonly tickedSellerId = computed(() => {
    const selected = this.selectedIds();
    if (selected.size !== 1) return null;
    const [id] = selected;
    return this.filteredRows().find((row) => row.id === id)?.sellerId ?? null;
  });
  /**
   * The filters an export sends: the ones the table shows now. The selected business type (-1: all), the one ticked
   * seller (-1: every seller), the verification status (PENDING by default) and the selected range's DAYS
   * (EXPORT_DEFAULT_DAYS when none is selected).
   */
  private readonly exportQuery = computed<SellerExportQuery>(() => {
    const businessTypeId = Number(this.businessType());
    return {
      BUSINESS_TYPE_ID: Number.isSafeInteger(businessTypeId) && businessTypeId > 0 ? businessTypeId : -1,
      SELLER_ID: this.tickedSellerId() ?? -1,
      DOCUMENT_VERIFICATION_STATUS: this.documentVerificationStatus() || 'PENDING',
      DAYS: this.days() ?? EXPORT_DEFAULT_DAYS,
    };
  });

  protected readonly activeSellerId = signal<number | null>(null);
  protected readonly previewDocument = signal<SellerDocument | null>(null);
  protected readonly detailStatus = signal<'idle' | 'loading' | 'success' | 'empty' | 'error'>(
    'idle',
  );
  protected readonly detailError = signal('');
  private readonly detailRetry = signal(0);
  private readonly detailRecord = signal<SellerVerificationRecord | null>(null);
  private readonly refreshListingAfterDetailFor = signal<number | null>(null);
  /**
   * The rejection remarks of the confirmation popup, for a seller or a document: shown and required for Reject only,
   * and reset whenever the popup opens or closes.
   */
  // CHANGED: one field for both rejections (was documentRemarks, for documents only). The Seller Details Remarks box
  // (`remarks`, shown with Approve and never sent) was removed; a seller rejection sends these as REJECTION_REASON.
  protected readonly rejectionRemarks = signal('');
  protected readonly rejectionRemarksError = signal('');
  // CHANGED: a decision waiting for confirmation opens the confirmation popup (documentRejectionOpen, the inline
  // rejection remarks, was removed: the remarks are entered in the popup).
  protected readonly pendingDecision = signal<'approve' | 'deny' | null>(null);
  protected readonly decisionScope = signal<'seller' | 'document' | null>(null);
  protected readonly isSubmitting = signal(false);
  protected readonly actionNotice = signal('');
  // CHANGED (new): the confirmation popup, and the button that opened it (it gets the focus back on Cancel).
  private readonly decisionDialog = viewChild<ElementRef<HTMLElement>>('decisionDialog');
  private readonly injector = inject(Injector);
  private decisionOpener: HTMLElement | null = null;
  /** The confirmation popup's question. */
  // CHANGED (new)
  protected readonly decisionMessage = computed(() => {
    const decision = this.pendingDecision();
    if (this.decisionScope() === 'document') {
      return decision === 'approve'
        ? 'Approve this document?'
        : 'Reject this document? Enter the reason for the rejection.';
    }
    return decision === 'approve'
      ? 'Approve this seller?'
      : 'Reject this seller? Enter the reason for the rejection.';
  });

  protected readonly totalCount = computed(() => this.totalSellers());
  // CHANGED: the seller is looked for in the rows shown (a search's too). A seller whose row left the refreshed
  // listing (after a document decision) is still reloaded from its open record, as the dialog stays open.
  private readonly detailRequest = computed(() => {
    const activeId = this.activeSellerId();
    const selected = this.filteredRows().find((seller) => seller.id === activeId);
    const record = this.detailRecord();
    const sellerId =
      selected?.sellerId ?? (activeId !== null && record?.id === activeId ? record.sellerId : undefined);
    return sellerId !== undefined
      ? {
          sellerId,
          retry: this.detailRetry(),
        }
      : null;
  });
  private readonly pageRequest = computed(() => ({
    page: this.page(),
    retry: this.retryCount(),
    days: this.days(),
    businessTypeId: Number(this.businessType()),
    documentVerificationStatus: this.documentVerificationStatus(),
    ready:
      this.dateFilterStatus() !== 'loading' &&
      this.statusOptionsStatus() !== 'loading' &&
      this.businessTypesStatus() !== 'loading',
  }));
  private readonly summaryRequest = computed(() => ({
    days: this.days(),
    retry: this.summaryRetry(),
    ready: this.dateFilterStatus() !== 'loading',
  }));

  constructor() {
    // CHANGED (new): a `?q=` search (the Admin header search) fills the search field.
    applySearchFromUrl((text) => this.applyQuery(text));
    toObservable(this.summaryRequest)
      .pipe(
        filter((request) => request.ready),
        distinctUntilChanged(
          (previous, current) =>
            previous.days === current.days && previous.retry === current.retry,
        ),
        switchMap(({ days }) => {
          this.summary.set(null);
          if (days === undefined) {
            this.summaryStatus.set('error');
            return EMPTY;
          }

          this.summaryStatus.set('loading');
          return this.verificationService.getSummary(days).pipe(
            tap((summary) => {
              this.summary.set(summary);
              this.summaryStatus.set('success');
            }),
            catchError((error: unknown) => {
              this.summary.set(null);
              this.summaryStatus.set('error');
              this.toast.showError(this.verificationService.getSummaryErrorMessage(error));
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe();

    toObservable(this.statusRetry)
      .pipe(
        switchMap(() => {
          this.statusOptionsStatus.set('loading');
          return this.verificationService.getStatuses().pipe(
            tap((options) => {
              this.statusOptions.set(options);
              if (this.status() === 'PENDING') {
                const pending = options.find(
                  (option) => option.label.trim().toUpperCase() === 'PENDING',
                );
                if (pending) this.status.set(String(pending.id));
              }
              this.statusOptionsStatus.set('success');
            }),
            catchError((error: unknown) => {
              this.statusOptions.set([]);
              this.statusOptionsStatus.set('error');
              this.toast.showError(this.verificationService.getStatusErrorMessage(error));
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe();

    toObservable(this.businessTypesRetry)
      .pipe(
        switchMap(() => {
          this.businessTypesStatus.set('loading');
          this.businessTypesError.set('');
          return this.sellerOnboardingService.getBusinessTypes().pipe(
            tap((options) => {
              this.businessTypes.set(options);
              this.businessTypesStatus.set('success');
            }),
            catchError((error: unknown) => {
              const message = this.sellerOnboardingService.getErrorMessage(error);
              this.businessTypes.set([]);
              this.businessTypesError.set(message);
              this.businessTypesStatus.set('error');
              this.toast.showError(message);
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe();

    this.verificationService
      .getDateFilters()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (options) => {
          this.dateFilters.set(options);
          // Default to the 30 Days option when the API provides it, otherwise the first option.
          const selected = options.find((option) => option.days === 30) ?? options[0];
          this.range.set(selected ? String(selected.id) : '');
          this.dateFilterStatus.set('success');
        },
        error: (error: unknown) => {
          this.dateFilters.set([]);
          this.range.set('');
          this.dateFilterStatus.set('error');
          this.toast.showError(this.verificationService.getDateFilterErrorMessage(error));
        },
      });

    toObservable(this.detailRequest)
      .pipe(
        distinctUntilChanged(
          (previous, current) =>
            previous?.sellerId === current?.sellerId &&
            previous?.retry === current?.retry,
        ),
        switchMap((request) => {
          this.detailError.set('');
          if (!request) {
            if (!this.detailRecord()) this.detailStatus.set('idle');
            return EMPTY;
          }
          if (this.detailRecord()?.sellerId !== request.sellerId) this.detailRecord.set(null);
          this.detailStatus.set('loading');
          return this.verificationService.getSellerDetails(request.sellerId).pipe(
            tap((seller) => {
              this.detailRecord.set(seller);
              this.detailStatus.set(seller ? 'success' : 'empty');
              if (this.refreshListingAfterDetailFor() === request.sellerId) {
                this.refreshListingAfterDetailFor.set(null);
                this.isSubmitting.set(false);
                this.retryCount.update((count) => count + 1);
                this.refreshSummary();
              }
            }),
            catchError((error: unknown) => {
              this.detailError.set(this.verificationService.getErrorMessage(error));
              this.detailStatus.set('error');
              if (this.refreshListingAfterDetailFor() === request.sellerId) {
                this.refreshListingAfterDetailFor.set(null);
                this.isSubmitting.set(false);
                this.retryCount.update((count) => count + 1);
                this.refreshSummary();
              }
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe();

    // CHANGED (new): names for the loaded seller's state, country and account type (see resolveLookupNames).
    toObservable(this.detailRecord)
      .pipe(
        map((record) => record?.details),
        distinctUntilChanged(
          (previous, current) =>
            previous?.state === current?.state &&
            previous?.country === current?.country &&
            previous?.accountType === current?.accountType,
        ),
        switchMap((details) => (details ? this.resolveLookupNames(details) : of(NO_LOOKUP_NAMES))),
        takeUntilDestroyed(),
      )
      .subscribe((names) => this.lookupNames.set(names));

    toObservable(this.pageRequest)
      .pipe(
        filter((request) => request.ready),
        distinctUntilChanged(
          (previous, current) =>
            previous.page === current.page &&
            previous.retry === current.retry &&
            previous.days === current.days &&
            previous.businessTypeId === current.businessTypeId &&
            previous.documentVerificationStatus === current.documentVerificationStatus,
        ),
        switchMap(({ page, days, businessTypeId, documentVerificationStatus }) => {
          this.loadStatus.set('loading');
          this.loadError.set('');
          return defer(() =>
            this.verificationService.getSellers(
              page,
              PAGE_SIZE,
              days,
              businessTypeId,
              documentVerificationStatus,
            ),
          ).pipe(
            tap((result) => {
              this.sellers.set(result.items);
              this.totalSellers.set(result.total);
              this.hasNextPage.set(result.hasNext);
              this.loadStatus.set('success');
            }),
            catchError((error: unknown) => {
              const message = this.verificationService.getErrorMessage(error);
              this.loadError.set(message);
              this.loadStatus.set('error');
              this.toast.showError(message);
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe();
  }

  protected retryLoad(): void {
    this.retryCount.update((count) => count + 1);
  }

  protected retryStatuses(): void {
    this.statusRetry.update((count) => count + 1);
  }

  protected retryBusinessTypes(): void {
    this.businessTypesRetry.update((count) => count + 1);
  }

  protected businessTypePlaceholder(): string {
    if (this.businessTypesStatus() === 'loading') return 'Loading business types…';
    if (this.businessTypesStatus() === 'error') return 'Business types unavailable';
    return this.businessTypes().length ? 'All Business Type' : 'No business types available';
  }

  protected refreshSummary(): void {
    this.summaryRetry.update((count) => count + 1);
  }

  protected setRange(value: string): void {
    if (value === this.range()) return;
    this.range.set(value);
    this.page.set(1);
  }

  private readonly selectAllHeader =
    viewChild<TemplateRef<TableHeaderContext<SellerRow>>>('selectAllHeader');
  private readonly selectRowCell =
    viewChild<TemplateRef<TableCellContext<SellerRow>>>('selectRowCell');
  private readonly actionCell = viewChild<TemplateRef<TableCellContext<SellerRow>>>('actionCell');
  private readonly documentNameCell =
    viewChild<TemplateRef<TableCellContext<SellerDocument>>>('documentNameCell');
  private readonly documentStatusCell =
    viewChild<TemplateRef<TableCellContext<SellerDocument>>>('documentStatusCell');
  private readonly documentActionCell =
    viewChild<TemplateRef<TableCellContext<SellerDocument>>>('documentActionCell');

  protected readonly tableColumns = computed<readonly TableColumn<SellerRow>[]>(() => [
    {
      key: 'selection',
      label: '',
      width: '6%',
      selection: true,
      headerTemplate: this.selectAllHeader(),
      cellTemplate: this.selectRowCell(),
    },
    { key: 'sellerName', label: 'Seller Name', width: '16%', emphasized: true },
    { key: 'businessName', label: 'Business Name', width: '20%', emphasized: true },
    { key: 'email', label: 'Email', width: '22%' },
    { key: 'mobile', label: 'Mobile No', width: '18%' },
    {
      key: 'actions',
      label: 'Action',
      width: '18%',
      align: 'center',
      cellTemplate: this.actionCell(),
    },
  ]);

  protected readonly documentColumns = computed<readonly TableColumn<SellerDocument>[]>(() => [
    {
      key: 'name',
      label: 'Document Name',
      width: '38%',
      emphasized: true,
      cellTemplate: this.documentNameCell(),
    },
    { key: 'fileName', label: 'File Name', width: '28%' },
    { key: 'status', label: 'Status', width: '18%', cellTemplate: this.documentStatusCell() },
    {
      key: 'actions',
      label: 'Action',
      width: '16%',
      align: 'center',
      cellTemplate: this.documentActionCell(),
    },
  ]);

  /**
   * The search text's sellers: the global search's SELLERS (debounced, the latest text only), found by their
   * SELLER_ID in the seller list under the date, business type and verification status filters (the list cannot be read
   * by one seller's ID with them), so every column and action stays. Searched again when a filter changes or the list
   * is read again (after a decision).
   */
  // CHANGED (new): replaces the search of the page on screen in the browser.
  protected readonly search = screenSearch(
    this.query,
    (term) => {
      const days = this.days();
      const businessTypeId = Number(this.businessType());
      const status = this.documentVerificationStatus();
      return this.searchService.search(term).pipe(
        switchMap((results) =>
          findInPages(
            moduleRecordIds(results, 'SELLERS'),
            (seller: SellerRow) => seller.sellerId,
            (page, limit) =>
              defer(() => this.verificationService.getSellers(page, limit, days, businessTypeId, status)).pipe(
                map(({ items, total }) => ({ rows: items, total })),
              ),
          ),
        ),
      );
    },
    {
      refreshOn: computed(
        () => `${this.days()}:${this.businessType()}:${this.documentVerificationStatus()}:${this.retryCount()}`,
      ),
    },
  );
  // CHANGED (new)
  protected readonly searchError = computed(() => {
    const state = this.search.state();
    return state.status === 'error' ? searchErrorMessage(state.error, 'Sellers could not be searched.') : '';
  });
  /** The page of search results on screen (back to 1 for each new text). */
  // CHANGED (new)
  protected readonly searchPage = linkedSignal({ source: () => this.search.state().term, computation: () => 1 });

  // CHANGED: the search's sellers while a search is shown, else the page's (no search in the browser).
  protected readonly filteredRows = computed<readonly SellerRow[]>(() =>
    this.search.active() ? (this.search.results() ?? []) : this.sellers(),
  );

  // CHANGED: a page of the search's sellers while a search is shown (the listing's page is one API page).
  protected readonly visibleRows = computed(() => {
    const rows = this.filteredRows();
    if (!this.search.active()) return rows;
    const start = (this.searchPage() - 1) * PAGE_SIZE;
    return rows.slice(start, start + PAGE_SIZE);
  });

  /** The pagination: a page of the search's sellers while a search is shown, else a listing page. */
  // CHANGED (new)
  protected changePage(page: number): void {
    if (this.search.active()) this.searchPage.set(page);
    else this.page.set(page);
  }

  protected readonly allVisibleSelected = computed(() => {
    const rows = this.visibleRows();
    return rows.length > 0 && rows.every((row) => this.selectedIds().has(row.id));
  });

  // CHANGED: the seller is looked for in the rows shown (a search's too).
  protected readonly activeSeller = computed(() => {
    const selected = this.filteredRows().find((seller) => seller.id === this.activeSellerId()) ?? null;
    const details = this.detailRecord();
    return details?.id === this.activeSellerId() ? details : selected;
  });

  // CHANGED (new): Seller Details dialog sections. Only fields with a value are shown.
  /** Names for state, country and account type when the record has only their IDs. */
  private readonly lookupNames = signal<LookupNames>(NO_LOOKUP_NAMES);
  /** Bank Details: the account number is masked until the Admin reveals it. */
  protected readonly accountNumberVisible = signal(false);
  private readonly countries$ = defer(() => this.sellerOnboardingService.getCountries()).pipe(
    shareReplay({ bufferSize: 1, refCount: false }),
  );
  private readonly accountTypes$ = defer(() => this.sellerOnboardingService.getBankAccountTypes()).pipe(
    shareReplay({ bufferSize: 1, refCount: false }),
  );
  private readonly statesByCountry = new Map<string, Observable<SellerLookupOption[]>>();

  protected readonly businessDetails = computed<DetailField[]>(() => {
    const seller = this.activeSeller();
    if (!seller) return [];
    const details = seller.details;
    // The business type list is already loaded for the page's Business Type filter.
    const businessType = details?.businessType ?? seller.businessType;
    return visibleFields([
      ['Business Name', seller.businessName],
      ['Seller Name', seller.sellerName],
      ['Business Type', lookupName(businessType, this.businessTypes())],
      ['Email', seller.email],
      ['Mobile Number', seller.mobile],
      ['Business Address', details?.businessAddress],
      ['City', details?.city],
      ['State', this.lookupNames().state],
      ['Country', this.lookupNames().country],
      ['Pincode', details?.pincode],
      ['GST Number', seller.gstNumber],
      ['PAN Number', seller.panNumber],
      ['Business Registration Number', details?.registrationNumber],
    ]);
  });

  protected readonly contactDetails = computed<DetailField[]>(() => {
    const details = this.activeSeller()?.details;
    return visibleFields([
      ['Contact Person Name', details?.contactPersonName],
      ['Contact Person Mobile', details?.contactPersonMobile],
      ['Contact Person Email', details?.contactPersonEmail],
    ]);
  });

  protected readonly bankDetails = computed<DetailField[]>(() => {
    const details = this.activeSeller()?.details;
    return visibleFields([
      ['Account Holder Name', details?.accountHolderName],
      ['Bank Name', details?.bankName],
      ['Branch Name', details?.branchName],
      ['Account Number', details?.accountNumber],
      ['IFSC Code', details?.ifscCode],
      ['Account Type', this.lookupNames().accountType],
    ]);
  });

  /** The Account Number as shown: masked unless revealed. */
  protected readonly displayedAccountNumber = computed(() => {
    const accountNumber = this.activeSeller()?.details?.accountNumber ?? '';
    return this.accountNumberVisible() ? accountNumber : maskAccountNumber(accountNumber);
  });

  /** Documents listed in the dialog: every required document, and optional ones only when submitted. */
  protected readonly visibleDocuments = computed(
    // CHANGED: an S3 document (storageKey) counts as submitted too.
    () => this.activeSeller()?.documents.filter(
      (document) => document.required !== false || !!document.url || !!document.storageKey,
    ) ?? [],
  );

  /** Overall Verification Status: Document Status, remarks and rejection reason only when the API sends them. */
  protected readonly overallStatus = computed(() => {
    const seller = this.activeSeller();
    if (!seller) return null;
    const remarks = seller.remarks.trim();
    const rejectionReason = seller.details?.rejectionReason ?? '';
    const documentStatus = seller.details?.documentStatus ?? '';
    return {
      documentStatus: documentStatus ? statusDisplay(documentStatus) : null,
      remarks,
      // Not repeated when it is the same text as the verification remarks.
      rejectionReason: rejectionReason && rejectionReason !== remarks ? rejectionReason : '',
    };
  });

  protected toggleAccountNumber(): void {
    this.accountNumberVisible.update((visible) => !visible);
  }

  /**
   * Names for a record's state, country and account type. The record's own text is used when it has names;
   * only an ID is looked up (countries and account types once per page, states once per country). A lookup
   * that fails leaves that field hidden and is tried again for the next seller.
   */
  private resolveLookupNames(details: SellerVerificationDetails): Observable<LookupNames> {
    const needsCountries = LOOKUP_ID.test(details.country) || LOOKUP_ID.test(details.state);
    const countries$ = needsCountries ? this.countries$.pipe(catchError(() => of([]))) : of([]);
    const accountTypes$ = LOOKUP_ID.test(details.accountType)
      ? this.accountTypes$.pipe(catchError(() => of([])))
      : of([]);
    return forkJoin([countries$, accountTypes$]).pipe(
      switchMap(([countries, accountTypes]) => {
        const countryId = LOOKUP_ID.test(details.country)
          ? details.country
          : (countries.find((option) => option.name.toLowerCase() === details.country.toLowerCase())?.id ?? '');
        const states$ = LOOKUP_ID.test(details.state) && countryId
          ? this.statesFor(countryId).pipe(catchError(() => of([])))
          : of([]);
        return states$.pipe(
          map((states) => ({
            state: lookupName(details.state, states),
            country: lookupName(details.country, countries),
            accountType: lookupName(details.accountType, accountTypes),
          })),
        );
      }),
    );
  }

  private statesFor(countryId: string): Observable<SellerLookupOption[]> {
    let states = this.statesByCountry.get(countryId);
    if (!states) {
      states = this.sellerOnboardingService.getStates(countryId).pipe(
        catchError((error: unknown) => {
          this.statesByCountry.delete(countryId);
          throw error;
        }),
        shareReplay({ bufferSize: 1, refCount: false }),
      );
      this.statesByCountry.set(countryId, states);
    }
    return states;
  }
  protected readonly rejectedMandatoryDocuments = computed(
    () =>
      this.activeSeller()?.documents.filter(
        (document) => document.required === true && document.status === 'Rejected',
      ) ?? [],
  );
  protected readonly approvedSellerVerificationWarning = computed(() => {
    const seller = this.activeSeller();
    const rejectedDocuments = this.rejectedMandatoryDocuments();
    if (seller?.status !== 'Approved' || rejectedDocuments.length === 0) return null;
    const documentNames = rejectedDocuments.map((document) => document.name).join(', ');
    return `This seller is marked Approved, but mandatory documents have been rejected: ${documentNames}. The backend seller status has not changed; this verification needs attention.`;
  });
  protected readonly sellerApprovalDisabledReason = computed(() => {
    const seller = this.activeSeller();
    const state = this.sellerDecisionState();
    if (!seller || seller.status !== 'Pending') {
      return null;
    }
    if (state !== 'pending-documents' && state !== 'rejected-document') return null;
    if (this.rejectedMandatoryDocuments().length > 0) {
      return 'Seller approval is blocked while any mandatory document is rejected. The affected document must be resubmitted and reviewed again.';
    }
    return 'Seller approval is blocked until every mandatory document has been reviewed and approved.';
  });
  protected readonly canRejectSeller = computed(() => {
    const seller = this.activeSeller();
    return (
      this.detailStatus() === 'success' &&
      seller?.status === 'Pending' &&
      seller.documentVerificationStatus !== 'Approved'
    );
  });
  protected readonly canApproveSeller = computed(() => {
    const seller = this.activeSeller();
    return (
      this.detailStatus() === 'success' &&
      seller?.status === 'Pending' &&
      this.sellerDecisionState() === 'approved-documents'
    );
  });
  protected readonly sellerDecisionState = computed(() => {
    const seller = this.activeSeller();
    if (!seller || this.detailStatus() !== 'success') return 'unavailable';
    if (seller.status !== 'Pending') return 'already-decided';

    const requiredDocuments = seller.documents.filter((document) => document.required === true);
    if (requiredDocuments.length < REQUIRED_SELLER_DOCUMENT_TYPES.length) {
      return 'pending-documents';
    }
    if (requiredDocuments.some((document) => !document.status || document.status === 'Pending')) {
      return 'pending-documents';
    }
    if (requiredDocuments.some((document) => document.status === 'Rejected')) {
      return 'rejected-document';
    }
    return requiredDocuments.every((document) => document.status === 'Approved')
      ? 'approved-documents'
      : 'pending-documents';
  });

  protected statusTone(status: SellerVerificationStatus): BadgeTone {
    return STATUS_TONES[status];
  }

  protected setQuery(event: Event): void {
    this.applyQuery(eventValue(event) ?? '');
  }

  // CHANGED (new): shared by the field and `?q=` (the Admin header search opens this screen with it).
  private applyQuery(text: string): void {
    this.query.set(text);
    this.page.set(1);
  }

  protected setFilter(filter: 'status', event: Event): void {
    this[filter].set(eventValue(event) ?? '');
    this.page.set(1);
  }

  protected setBusinessType(value: string): void {
    this.businessType.set(value || '-1');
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

  protected openDetails(seller: SellerRow): void {
    this.activeSellerId.set(seller.id);
    // CHANGED (new): the account number starts masked for every seller.
    this.accountNumberVisible.set(false);
    this.pendingDecision.set(null);
    this.decisionScope.set(null);
    this.actionNotice.set('');
    this.clearRejectionRemarks();
  }

  protected closeDetails(): void {
    this.activeSellerId.set(null);
    this.accountNumberVisible.set(false);
    this.detailRecord.set(null);
    this.refreshListingAfterDetailFor.set(null);
    this.detailStatus.set('idle');
    this.detailError.set('');
    this.pendingDecision.set(null);
    this.decisionScope.set(null);
    this.actionNotice.set('');
    this.clearRejectionRemarks();
  }

  protected retryDetails(): void {
    this.detailRetry.update((count) => count + 1);
  }

  protected editSeller(seller: SellerVerificationRecord): void {
    this.closeDetails();
    void this.router.navigate(['/sell'], {
      queryParams: {
        sellerId: seller.sellerId,
        ...(seller.documentId !== undefined ? { documentId: seller.documentId } : {}),
        ...(seller.bankDetailId !== undefined ? { bankDetailId: seller.bankDetailId } : {}),
      },
    });
  }

  // CHANGED: the popup's rejection remarks (seller or document); setRemarks went with the Seller Details box.
  protected setRejectionRemarks(event: Event): void {
    this.rejectionRemarks.set(eventValue(event) ?? '');
    this.rejectionRemarksError.set('');
  }

  // CHANGED (new)
  private clearRejectionRemarks(): void {
    this.rejectionRemarks.set('');
    this.rejectionRemarksError.set('');
  }

  /** The URL to show a document with: its ready URL, or the signed URL of its S3 key once loaded ('' until then). */
  // CHANGED (new)
  protected documentSrc(doc: SellerDocument): string {
    return doc.url || (doc.storageKey ? this.documentUrls().get(doc.storageKey) ?? '' : '');
  }

  // CHANGED (new)
  protected documentSrcFailed(doc: SellerDocument): boolean {
    return !!doc.storageKey && !doc.url && this.documentUrls().get(doc.storageKey) === null;
  }

  /** Loads the signed URL of an S3 document (reused while valid; a failed or expired one is fetched again). */
  // CHANGED (new)
  private loadDocumentUrl(key: string): void {
    const known = this.documentUrls();
    if (known.get(key) && this.s3Images.hasFreshUrl(key)) return;
    if (known.has(key)) {
      this.documentUrls.update((urls) => {
        const next = new Map(urls);
        next.delete(key);
        return next;
      });
    }
    this.s3Images.imageUrl(key).pipe(
      catchError(() => of(null)),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe((url) => this.documentUrls.update((urls) => new Map(urls).set(key, url)));
  }

  // CHANGED: an S3 document (storageKey) can be viewed too; its signed URL is loaded when it is opened.
  protected viewDocument(doc: SellerDocument): void {
    if (doc.storageKey && !doc.url) this.loadDocumentUrl(doc.storageKey);
    if (doc.url || doc.storageKey) {
      this.clearRejectionRemarks();
      this.pendingDecision.set(null);
      this.decisionScope.set(null);
      this.actionNotice.set('');
      this.previewDocument.set(doc);
    }
  }

  protected closeDocumentPreview(): void {
    this.previewDocument.set(null);
    if (this.decisionScope() === 'document') {
      this.clearRejectionRemarks();
      this.pendingDecision.set(null);
      this.decisionScope.set(null);
      this.actionNotice.set('');
    }
  }

  // CHANGED: Approve / Reject open the confirmation popup (it was shown inside Seller Details).
  protected approve(): void {
    if (!this.canApproveSeller() || this.isSubmitting()) return;
    this.openDecision('seller', 'approve');
  }

  protected reject(): void {
    if (!this.canRejectSeller() || this.isSubmitting()) return;
    this.openDecision('seller', 'deny');
  }

  /**
   * Opens the confirmation popup of a seller or document decision; only its Confirm calls the API. It starts with empty
   * remarks (no earlier rejection's reason is carried over). The focus moves into the popup (to the remarks of a
   * rejection, which it needs) and back to the opening button on Cancel.
   */
  // CHANGED (new)
  private openDecision(scope: 'seller' | 'document', decision: 'approve' | 'deny'): void {
    const opener = this.document.activeElement;
    this.decisionOpener = opener instanceof HTMLElement && opener !== this.document.body ? opener : null;
    this.clearRejectionRemarks();
    this.actionNotice.set('');
    this.decisionScope.set(scope);
    this.pendingDecision.set(decision);
    afterNextRender(
      () => {
        const dialog = this.decisionDialog()?.nativeElement;
        (dialog?.querySelector<HTMLElement>('textarea') ?? dialog)?.focus();
      },
      { injector: this.injector },
    );
  }

  private ensureDocumentDecisionAllowed(decision: 'approve' | 'deny' | null): boolean {
    const document = this.previewDocument();
    const allowed =
      decision === 'approve'
        ? document?.status === 'Pending' || document?.status === 'Rejected'
        : decision === 'deny'
          ? document?.status === 'Pending' || document?.status === 'Approved'
          : false;
    if (!allowed) {
      this.actionNotice.set(
        decision === 'approve'
          ? 'Only pending or rejected documents can be approved.'
          : 'Only pending or approved documents can be rejected.',
      );
    }
    return allowed;
  }

  protected approveDocument(): void {
    if (this.isSubmitting() || !this.ensureDocumentDecisionAllowed('approve')) return;
    this.openDecision('document', 'approve');
  }

  // CHANGED: opens the rejection popup, where the required remarks are entered (they used to open inside the preview,
  // with "Continue to Reject" before an inline confirmation). The remarks are checked on Confirm.
  protected rejectDocument(): void {
    if (this.isSubmitting() || !this.ensureDocumentDecisionAllowed('deny')) return;
    this.openDecision('document', 'deny');
  }

  private ensurePendingDocumentReview(): boolean {
    const document = this.previewDocument();
    if (document?.status === 'Pending') return true;

    const message = 'Only pending documents can be reviewed. Refresh the seller details and try again.';
    this.actionNotice.set(message);
    this.toast.showError(message);
    return false;
  }

  /**
   * The popup's Cancel, × , Esc and backdrop: closes it without any request, and drops the rejection remarks.
   * Ignored while the request runs, so its outcome is shown.
   */
  // CHANGED: closes the popup; focus returns to the button that opened it.
  protected cancelDecision(): void {
    if (this.isSubmitting()) return;
    this.clearRejectionRemarks();
    this.pendingDecision.set(null);
    this.decisionScope.set(null);
    this.actionNotice.set('');
    const opener = this.decisionOpener;
    this.decisionOpener = null;
    // After the render that enables the opener again (it is disabled while a decision is open).
    afterNextRender(() => {
      if (opener?.isConnected) opener.focus();
    }, { injector: this.injector });
  }

  protected confirmDecision(): void {
    const decision = this.pendingDecision();
    if (!decision) return;
    if (this.decisionScope() === 'document') {
      this.submitDocumentDecision(decision);
      return;
    }
    this.submitSellerDecision(decision);
  }

  private submitSellerDecision(decision: 'approve' | 'deny'): void {
    if (this.isSubmitting()) return;
    const seller = this.activeSeller();
    const state = this.sellerDecisionState();
    if (!seller) {
      this.actionNotice.set('The selected seller is no longer available.');
      return;
    }
    if (
      (decision === 'approve' && state !== 'approved-documents') ||
      (decision === 'deny' && state !== 'approved-documents' && state !== 'rejected-document')
    ) {
      this.pendingDecision.set(null);
      this.decisionScope.set(null);
      return;
    }

    // CHANGED (new): a seller rejection needs its remarks (sent as REJECTION_REASON); an approval has none.
    const rejectionReason = this.rejectionRemarks().trim();
    if (decision === 'deny' && !rejectionReason) {
      this.rejectionRemarksError.set('Add remarks explaining why this seller is being rejected.');
      return;
    }

    const action = decision === 'approve' ? 'approval' : 'rejection';
    this.isSubmitting.set(true);
    this.verificationService
      .updateSellerDecision(
        decision === 'approve'
          ? { SELLER_ID: seller.sellerId, DECISION: 'APPROVED' }
          : { SELLER_ID: seller.sellerId, DECISION: 'REJECTED', REJECTION_REASON: rejectionReason },
      )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        // CHANGED: the Seller Details dialog closes once the approval / rejection API has succeeded; the listing and
        // summary refresh. A failed request (below) keeps the dialog and its confirmation open for a retry.
        next: (message) => {
          this.isSubmitting.set(false);
          this.toast.showSuccess(message);
          this.closeDetails();
          this.retryCount.update((count) => count + 1);
          this.refreshSummary();
        },
        error: (error: unknown) => {
          this.isSubmitting.set(false);
          const message = this.verificationService.getActionErrorMessage(error, action, 'Seller');
          this.actionNotice.set(message);
          this.toast.showError(message);
        },
      });
  }

  private submitDocumentDecision(decision: 'approve' | 'deny'): void {
    if (this.isSubmitting() || !this.ensureDocumentDecisionAllowed(decision)) return;
    const document = this.previewDocument();
    const seller = this.activeSeller();
    if (!document || !seller) {
      this.actionNotice.set('The selected document is no longer available.');
      return;
    }
    const documentId = document.documentId ?? seller.documentId;
    if (!document.proofType || !documentId) {
      this.actionNotice.set('The selected document is missing its API document ID or proof type.');
      this.toast.showError(this.actionNotice());
      return;
    }
    if (decision === 'deny' && !this.rejectionRemarks().trim()) {
      this.rejectionRemarksError.set('Add remarks explaining why this document is being rejected.');
      return;
    }

    const action = decision === 'approve' ? 'approval' : 'rejection';
    const request =
      decision === 'approve'
        ? this.verificationService.approveDocument({
            DOCUMENT_ID: documentId,
            PROOF_TYPE: document.proofType,
          })
        : this.verificationService.rejectDocument({
            DOCUMENT_ID: documentId,
            PROOF_TYPE: document.proofType,
            REJECTION_REASON: this.rejectionRemarks().trim(),
          });

    this.isSubmitting.set(true);
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      // CHANGED: closes the document dialog only (with its rejection remarks); the Seller Details dialog stays open and
      // reloads the seller, so the document's new status and the seller actions show. The listing and summary
      // refresh after that reload (refreshListingAfterDetailFor).
      next: (message) => {
        this.isSubmitting.set(false);
        this.toast.showSuccess(message);
        this.closeDocumentPreview();
        this.refreshListingAfterDetailFor.set(seller.sellerId);
        this.detailRetry.update((retry) => retry + 1);
      },
      error: (error: unknown) => {
        this.isSubmitting.set(false);
        const message = this.verificationService.getActionErrorMessage(error, action);
        this.actionNotice.set(message);
        this.toast.showError(message);
      },
    });
  }

  /**
   * Export: GET seller_verification/export with the filters the table shows now (exportQuery), then saves the file the
   * API sends under its name. One export at a time; a failed request or download is a toast.
   */
  // CHANGED: from the export API (it was a CSV of the sellers on screen, built in the browser).
  protected exportSellers(): void {
    if (this.exporting() || !this.exportReady()) return;
    this.exporting.set(true);
    this.verificationService
      .exportSellers(this.exportQuery())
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
        error: (error: unknown) => this.toast.showError(this.verificationService.getExportErrorMessage(error)),
      });
  }
}
