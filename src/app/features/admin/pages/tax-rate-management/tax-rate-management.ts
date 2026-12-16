import { formatDate } from '@angular/common';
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
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription, finalize } from 'rxjs';
import { onMasterDataChange } from '@core/services/master-data-sync.service';
import { ToastService } from '@core/services/toast.service';
import { Badge } from '@shared/components/badge/badge';
import { Button } from '@shared/components/button/button';
import { Card } from '@shared/components/card/card';
import { Dialog } from '@shared/components/dialog/dialog';
import { Input } from '@shared/components/input/input';
import { LoadingSpinner } from '@shared/components/loading-spinner/loading-spinner';
import { PageHeading } from '@shared/components/page-heading/page-heading';
import { Pagination } from '@shared/components/pagination/pagination';
import { Table, TableCellContext, TableColumn, TableHeaderContext } from '@shared/components/table/table';
import { eventValue } from '@shared/utils/form-events';
import {
  MAX_TAX_PERCENTAGE,
  TAX_PERCENTAGE_DECIMALS,
  TaxRate,
  TaxRateManagementService,
  formatTaxPercentage,
  sameTaxPercentage,
  taxPercentageValue,
} from '../../services/tax-rate-management.service';

// CHANGED (new): Admin Tax Rate Management (the Colour / Size / Business Type Management screen for tax rates).

type LoadStatus = 'loading' | 'success' | 'error';
/** The Edit form's read of its tax rate (GET by ID); `missing`: the API no longer has it. */
type EditLoadStatus = LoadStatus | 'missing';
type DialogMode = 'add' | 'edit';
type SortKey = 'id' | 'percentage' | 'created';
type SortDirection = 'asc' | 'desc';

/** One table row. */
interface TaxRateRow {
  id: number;
  taxRate: TaxRate;
  /** The percentage as shown, e.g. "18%". */
  label: string;
  created: string;
}

const PAGE_SIZE = 5;
const SORT_KEYS: readonly string[] = ['id', 'percentage', 'created'];
/** A plain number as typed: "18", "12.5", ".5", "-3" (a sign is accepted so a negative gets the range message). */
const NUMBER_PATTERN = /^[+-]?(\d+\.?\d*|\.\d+)$/;

function isSortKey(key: string): key is SortKey {
  return SORT_KEYS.includes(key);
}

/** Typed text without spaces or a trailing "%": " 18 % " → "18". */
function percentageText(value: string): string {
  return value.trim().replace(/\s*%$/, '');
}

/** A percentage as the form shows it for editing: 18 → "18", 12.5 → "12.5". */
function formValue(percentage: number): string {
  return String(Number(percentage.toFixed(TAX_PERCENTAGE_DECIMALS)));
}

function timeOf(value: string | null): number | null {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? time : null;
}

function displayDate(value: string | null): string {
  if (!value) return '—';
  const time = timeOf(value);
  return time === null ? value : formatDate(time, 'dd MMM yyyy', 'en-US');
}

/**
 * Admin Tax Rate Management: every tax rate (GET tax_rate/get?TAX_RATE_ID=-1, one request), searched and sorted in the
 * browser (lowest percentage first by default), 5 to a page. Add / Edit share one form (POST tax_rate/insert; Edit reads
 * the tax rate first with GET ?TAX_RATE_ID=<id>, then PUT tax_rate/update); Delete asks first (DELETE tax_rate/delete).
 * The list is read again after each change.
 */
@Component({
  selector: 'app-tax-rate-management',
  imports: [Badge, Button, Card, Dialog, Input, LoadingSpinner, PageHeading, Pagination, Table],
  templateUrl: './tax-rate-management.html',
  styleUrl: './tax-rate-management.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TaxRateManagement {
  private readonly taxRateService = inject(TaxRateManagementService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);

  protected readonly pageSize = PAGE_SIZE;
  protected readonly maxPercentage = MAX_TAX_PERCENTAGE;
  protected readonly percentageDecimals = TAX_PERCENTAGE_DECIMALS;
  protected readonly formatPercentage = formatTaxPercentage;

  // ---- The list ----
  protected readonly taxRates = signal<readonly TaxRate[]>([]);
  protected readonly loadStatus = signal<LoadStatus>('loading');
  protected readonly loadError = signal('');
  private loadRequest?: Subscription;

  protected readonly page = signal(1);
  protected readonly query = signal('');
  /** The table's sort: the lowest percentage first until the Admin picks another (null: the API's order). */
  protected readonly sort = signal<{ key: SortKey; direction: SortDirection } | null>({
    key: 'percentage',
    direction: 'asc',
  });

  /** The Created column only when the API sends dates. */
  protected readonly showCreated = computed(() => this.taxRates().some((taxRate) => taxRate.createdAt));

  protected readonly rows = computed<readonly TaxRateRow[]>(() =>
    this.taxRates().map((taxRate) => ({
      id: taxRate.id,
      taxRate,
      label: formatTaxPercentage(taxRate.percentage),
      created: displayDate(taxRate.createdAt),
    })),
  );
  /**
   * The rows of the search, in the chosen sort order. "#3" finds ID 3; a number finds that ID and the percentages that
   * start with it ("1" finds 12% and 18%; "18.00" finds 18%).
   */
  protected readonly filteredRows = computed<readonly TaxRateRow[]>(() => {
    const term = percentageText(this.query());
    let matches = this.rows();
    if (term.startsWith('#')) {
      const id = term.slice(1).trim();
      matches = matches.filter((row) => String(row.id) === id);
    } else if (term) {
      const number = NUMBER_PATTERN.test(term) ? Number(term) : null;
      matches = matches.filter(
        (row) =>
          String(row.id) === term ||
          formValue(row.taxRate.percentage).startsWith(term) ||
          (number !== null && sameTaxPercentage(row.taxRate.percentage, number)),
      );
    }
    const sort = this.sort();
    return sort ? [...matches].sort((a, b) => compareRows(a, b, sort.key, sort.direction)) : matches;
  });
  /** The page on screen, kept within the pages there are (e.g. after the last tax rate of a page was deleted). */
  protected readonly currentPage = computed(() =>
    Math.min(this.page(), Math.max(1, Math.ceil(this.filteredRows().length / PAGE_SIZE))),
  );
  protected readonly visibleRows = computed(() => {
    const start = (this.currentPage() - 1) * PAGE_SIZE;
    return this.filteredRows().slice(start, start + PAGE_SIZE);
  });

  private readonly sortHeader = viewChild<TemplateRef<TableHeaderContext<TaxRateRow>>>('sortHeader');
  private readonly idCell = viewChild<TemplateRef<TableCellContext<TaxRateRow>>>('idCell');
  private readonly percentageCell = viewChild<TemplateRef<TableCellContext<TaxRateRow>>>('percentageCell');
  private readonly actionsCell = viewChild<TemplateRef<TableCellContext<TaxRateRow>>>('actionsCell');

  protected readonly tableColumns = computed<readonly TableColumn<TaxRateRow>[]>(() => {
    const sortHeader = this.sortHeader();
    const showCreated = this.showCreated();
    return [
      {
        key: 'id', label: 'Tax Rate ID', width: showCreated ? '24%' : '32%',
        headerTemplate: sortHeader, cellTemplate: this.idCell(),
      },
      {
        key: 'percentage', label: 'Tax Percentage', width: showCreated ? '34%' : '48%',
        headerTemplate: sortHeader, cellTemplate: this.percentageCell(),
      },
      ...(showCreated ? [{ key: 'created', label: 'Created', width: '24%', headerTemplate: sortHeader }] : []),
      { key: 'actions', label: 'Actions', width: '18%', align: 'center', cellTemplate: this.actionsCell() },
    ];
  });

  // ---- Add / Edit dialog ----
  protected readonly dialogMode = signal<DialogMode | null>(null);
  /** The tax rate being edited (null when adding). */
  protected readonly editing = signal<TaxRate | null>(null);
  protected readonly editLoadStatus = signal<EditLoadStatus>('success');
  protected readonly editLoadError = signal('');
  private editRequest?: Subscription;
  /** The percentage as typed (the field's text). */
  protected readonly formPercentage = signal('');
  /** Set by the first Save, so errors show once the Admin tried to save. */
  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  protected readonly saveError = signal('');
  /** Add at once; Edit once its tax rate was read (GET by ID). */
  protected readonly formReady = computed(() => this.dialogMode() !== 'edit' || this.editLoadStatus() === 'success');

  // ---- Delete dialog ----
  protected readonly deleteTarget = signal<TaxRateRow | null>(null);
  protected readonly deleting = signal(false);
  protected readonly deleteError = signal('');

  private dialogOpener: HTMLElement | null = null;
  private readonly formDialog = viewChild<ElementRef<HTMLElement>>('formDialog');
  private readonly deleteDialog = viewChild<ElementRef<HTMLElement>>('deleteDialog');

  /** The typed percentage as a number to save; null while it is not valid. */
  private readonly percentage = computed(() => {
    const text = percentageText(this.formPercentage());
    return NUMBER_PATTERN.test(text) ? taxPercentageValue(Number(text)) : null;
  });

  protected readonly percentageError = computed(() => {
    const text = percentageText(this.formPercentage());
    if (!text) return 'Enter a tax percentage.';
    if (!NUMBER_PATTERN.test(text)) return 'Enter a valid percentage, e.g. 18 or 12.5.';
    const value = Number(text);
    if (value < 0 || value > MAX_TAX_PERCENTAGE) return `Enter a percentage from 0 to ${MAX_TAX_PERCENTAGE}.`;
    const percentage = this.percentage();
    if (percentage === null) return `Use up to ${TAX_PERCENTAGE_DECIMALS} decimal places.`;
    const editingId = this.editing()?.id;
    const duplicate = this.taxRates().some(
      (taxRate) => taxRate.id !== editingId && sameTaxPercentage(taxRate.percentage, percentage),
    );
    return duplicate ? `A tax rate of ${formatTaxPercentage(percentage)} already exists.` : '';
  });

  constructor() {
    this.loadTaxRates();
    // CHANGED (new): another tab added, changed or deleted a tax rate: the list is read again quietly (the table and an
    // open form keep their values meanwhile).
    onMasterDataChange(['taxRates'], () => this.loadTaxRates({ quiet: true }));
  }

  // ---- List, search and sort ----

  protected retryLoad(): void {
    this.loadTaxRates();
  }

  protected setQuery(event: Event): void {
    this.query.set(eventValue(event) ?? '');
    this.page.set(1);
  }

  /** A sortable header: ascending first, then descending. */
  protected toggleSort(key: string): void {
    if (!isSortKey(key)) return;
    const current = this.sort();
    this.sort.set({ key, direction: current?.key === key && current.direction === 'asc' ? 'desc' : 'asc' });
    this.page.set(1);
  }

  protected sortDirection(key: string): SortDirection | null {
    const sort = this.sort();
    return sort?.key === key ? sort.direction : null;
  }

  // ---- Add / Edit ----

  protected openAdd(opener?: EventTarget | null): void {
    this.openForm('add', null, opener);
  }

  /** Opens the form with the row's percentage, then reads the tax rate (GET ?TAX_RATE_ID=<id>) before it can be saved. */
  protected openEdit(row: TaxRateRow, opener?: EventTarget | null): void {
    this.openForm('edit', row.taxRate, opener);
    this.loadEditing(row.id);
  }

  protected retryEditLoad(): void {
    const editing = this.editing();
    if (editing) this.loadEditing(editing.id);
  }

  protected closeForm(): void {
    if (this.saving()) return;
    this.editRequest?.unsubscribe();
    this.dialogMode.set(null);
    this.editing.set(null);
    this.restoreFocus();
  }

  protected setPercentage(event: Event): void {
    this.formPercentage.set(eventValue(event) ?? '');
    this.saveError.set('');
  }

  /**
   * Saves the form: POST tax_rate/insert (Add) or PUT tax_rate/update (Edit), one request at a time. The dialog closes,
   * a toast confirms and the list is read again only once it succeeded; a failure stays in the dialog.
   */
  protected save(): void {
    if (this.saving()) return;
    this.submitted.set(true);
    const mode = this.dialogMode();
    const editing = this.editing();
    const percentage = this.percentage();
    if (!mode || !this.formReady() || this.percentageError() || percentage === null || (mode === 'edit' && !editing)) {
      return;
    }

    this.saving.set(true);
    this.saveError.set('');
    (mode === 'edit' && editing
      ? this.taxRateService.updateTaxRate(editing.id, percentage)
      : this.taxRateService.insertTaxRate(percentage)
    )
      .pipe(
        finalize(() => this.saving.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (message) => {
          this.toast.showSuccess(message);
          this.saving.set(false);
          this.closeForm();
          // A new tax rate is looked for from the first page; an edited one stays on its page.
          if (mode === 'add') this.page.set(1);
          this.loadTaxRates({ quiet: true });
        },
        error: (error: unknown) => {
          const message = this.taxRateService.getErrorMessage(
            error,
            mode === 'add' ? 'The tax rate could not be added.' : 'The tax rate could not be updated.',
          );
          this.saveError.set(message);
          this.toast.showError(message);
        },
      });
  }

  // ---- Delete ----

  protected openDelete(row: TaxRateRow, opener?: EventTarget | null): void {
    this.dialogOpener = opener instanceof HTMLElement ? opener : null;
    this.deleteError.set('');
    this.deleteTarget.set(row);
    afterNextRender(() => this.deleteDialog()?.nativeElement.focus(), { injector: this.injector });
  }

  protected closeDelete(): void {
    if (this.deleting()) return;
    this.deleteTarget.set(null);
    this.deleteError.set('');
    this.restoreFocus();
  }

  /** DELETE tax_rate/delete `{ TAX_RATE_ID }`; the list is read again once it succeeded. */
  protected confirmDelete(): void {
    const row = this.deleteTarget();
    if (!row || this.deleting()) return;
    this.deleting.set(true);
    this.deleteError.set('');
    this.taxRateService
      .deleteTaxRate(row.id)
      .pipe(
        finalize(() => this.deleting.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (message) => {
          this.toast.showSuccess(message);
          // Off the list at once; the list is then read again.
          this.taxRates.update((list) => list.filter((taxRate) => taxRate.id !== row.id));
          this.deleting.set(false);
          this.closeDelete();
          this.loadTaxRates({ quiet: true });
        },
        error: (error: unknown) => {
          // E.g. the backend refuses a tax rate that products still use.
          const message = this.taxRateService.getErrorMessage(error, 'The tax rate could not be deleted.');
          this.deleteError.set(message);
          this.toast.showError(message);
        },
      });
  }

  // ---- Helpers ----

  /**
   * Reads every tax rate (one request; the in-flight one is dropped when another starts). `quiet` (after a change)
   * keeps the table on screen while it loads.
   */
  private loadTaxRates({ quiet = false } = {}): void {
    this.loadRequest?.unsubscribe();
    if (!quiet) {
      this.loadStatus.set('loading');
      this.loadError.set('');
    }
    this.loadRequest = this.taxRateService
      .loadAll()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (taxRates) => {
          this.taxRates.set(taxRates);
          this.loadStatus.set('success');
        },
        error: (error: unknown) => {
          const message = this.taxRateService.getErrorMessage(error, 'Tax rates could not be loaded.');
          this.toast.showError(message);
          if (quiet && this.loadStatus() === 'success') return;
          this.loadError.set(message);
          this.loadStatus.set('error');
        },
      });
  }

  /** The Edit form's tax rate as the API has it now (GET ?TAX_RATE_ID=<id>). */
  private loadEditing(taxRateId: number): void {
    this.editRequest?.unsubscribe();
    this.editLoadStatus.set('loading');
    this.editLoadError.set('');
    this.editRequest = this.taxRateService
      .loadTaxRate(taxRateId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (taxRate) => {
          if (!taxRate) {
            // Deleted meanwhile (e.g. by another Admin): nothing to edit; the list is read again.
            this.editLoadStatus.set('missing');
            this.loadTaxRates({ quiet: true });
            return;
          }
          this.editing.set(taxRate);
          this.formPercentage.set(formValue(taxRate.percentage));
          this.editLoadStatus.set('success');
          this.focusPercentageField();
        },
        error: (error: unknown) => {
          this.editLoadError.set(this.taxRateService.getErrorMessage(error, 'The tax rate could not be loaded.'));
          this.editLoadStatus.set('error');
        },
      });
  }

  private openForm(mode: DialogMode, taxRate: TaxRate | null, opener?: EventTarget | null): void {
    this.dialogOpener = opener instanceof HTMLElement ? opener : null;
    this.dialogMode.set(mode);
    this.editing.set(taxRate);
    this.editLoadStatus.set('success');
    this.editLoadError.set('');
    this.formPercentage.set(taxRate ? formValue(taxRate.percentage) : '');
    this.submitted.set(false);
    this.saveError.set('');
    if (mode === 'add') this.focusPercentageField();
  }

  private focusPercentageField(): void {
    afterNextRender(() => this.formDialog()?.nativeElement.querySelector<HTMLElement>('input')?.focus(), {
      injector: this.injector,
    });
  }

  private restoreFocus(): void {
    const opener = this.dialogOpener;
    this.dialogOpener = null;
    if (opener?.isConnected) opener.focus();
  }
}

/** ID and percentage: lowest first; Created: oldest first, rows without a date last. Ties keep the ID order. */
function compareRows(a: TaxRateRow, b: TaxRateRow, key: SortKey, direction: SortDirection): number {
  const factor = direction === 'asc' ? 1 : -1;
  if (key === 'id') return (a.id - b.id) * factor;
  if (key === 'percentage') {
    const difference = a.taxRate.percentage - b.taxRate.percentage;
    return difference ? difference * factor : a.id - b.id;
  }
  const aTime = timeOf(a.taxRate.createdAt);
  const bTime = timeOf(b.taxRate.createdAt);
  if (aTime === null || bTime === null) return aTime === bTime ? a.id - b.id : aTime === null ? 1 : -1;
  return aTime !== bTime ? (aTime - bTime) * factor : a.id - b.id;
}
