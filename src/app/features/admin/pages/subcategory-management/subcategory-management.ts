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
import { Select } from '@shared/components/select/select';
import { Table, TableCellContext, TableColumn } from '@shared/components/table/table';
import { eventValue } from '@shared/utils/form-events';
import { Category, CategoryManagementService } from '../../services/category-management.service';
import {
  Subcategory,
  SubcategoryFormValue,
  SubcategoryManagementService,
  SubcategoryStatus,
} from '../../services/subcategory-management.service';

// CHANGED (new): Admin Subcategory Management.

type LoadStatus = 'loading' | 'success' | 'error';
type DialogMode = 'add' | 'edit';
/** The Status filter's <select> values: all (the default, STATUS=-1), ACTIVE or INACTIVE. */
type StatusFilterValue = 'ACTIVE' | 'INACTIVE' | 'all';

/** One table row: a subcategory with its category named. */
interface SubcategoryRow {
  id: number;
  subcategory: Subcategory;
  name: string;
  categoryLabel: string;
  status: SubcategoryStatus;
  created: string;
}

/** The Add / Edit form as typed (the category is its <select> value: '' for none chosen). */
interface SubcategoryForm {
  name: string;
  categoryId: string;
  status: SubcategoryStatus;
}

const PAGE_SIZE = 5;
const NAME_MAX_LENGTH = 100;
const EMPTY_FORM: SubcategoryForm = { name: '', categoryId: '', status: 'Active' };

function normalizedName(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** A <select> value as a positive ID, or null for '' (none chosen / all). */
function selectedId(value: string): number | null {
  const id = Number(value);
  return value && Number.isSafeInteger(id) && id > 0 ? id : null;
}

function displayDate(value: string | null): string {
  if (!value) return '—';
  const time = Date.parse(value);
  return Number.isFinite(time) ? formatDate(time, 'dd MMM yyyy', 'en-US') : value;
}

/**
 * Admin Subcategory Management: every subcategory of the category and status filters (GET adminsubcat, filtered by the
 * API; every status, STATUS=-1, by default), 10 to a page. Add / Edit share one form (POST sub_category/insert, PUT sub_category/update)
 * whose Category list is the Category Listing API (admincat, through CategoryManagementService); Delete asks first
 * (DELETE sub_category/delete). The list is read again after each change.
 */
@Component({
  selector: 'app-subcategory-management',
  imports: [Badge, Button, Card, Dialog, Input, LoadingSpinner, PageHeading, Pagination, Select, Table],
  templateUrl: './subcategory-management.html',
  styleUrl: './subcategory-management.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SubcategoryManagement {
  private readonly subcategoryService = inject(SubcategoryManagementService);
  private readonly categoryService = inject(CategoryManagementService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);

  protected readonly pageSize = PAGE_SIZE;
  protected readonly nameMaxLength = NAME_MAX_LENGTH;

  // ---- Categories (the form's Category list, the filter, and the table's category names) ----
  protected readonly categories = signal<readonly Category[]>([]);
  protected readonly categoryStatus = signal<LoadStatus>('loading');
  protected readonly categoryError = signal('');
  /** The categories by name; an inactive one says so. */
   /** The active categories by name. */
  protected readonly categoryOptions = computed(() =>
    this.categories()
      .filter((category) => category.status === 'Active')
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
      .map((category) => ({ id: String(category.id), label: category.name })),
  );

  // ---- The list (every subcategory of the filters) ----
  protected readonly subcategories = signal<readonly Subcategory[]>([]);
  protected readonly loadStatus = signal<LoadStatus>('loading');
  protected readonly loadError = signal('');
  private loadRequest?: Subscription;

  protected readonly page = signal(1);
  /** Filters the API applies: the <select> values. */
  protected readonly categoryFilter = signal('');
  // CHANGED: every status (STATUS=-1) by default (it was Active).
  protected readonly statusFilter = signal<StatusFilterValue>('all');
  protected readonly hasActiveFilters = computed(() => this.categoryFilter() !== '' || this.statusFilter() !== 'all');

  protected readonly rows = computed<readonly SubcategoryRow[]>(() => {
    const names = new Map(this.categories().map((category) => [category.id, category.name] as const));
    return this.subcategories().map((subcategory) => ({
      id: subcategory.id,
      subcategory,
      name: subcategory.name,
      categoryLabel:
        subcategory.categoryName ??
        (subcategory.categoryId === null ? '—' : names.get(subcategory.categoryId) ?? `Category #${subcategory.categoryId}`),
      status: subcategory.status,
      created: displayDate(subcategory.createdAt),
    }));
  });
  /** The page on screen, kept within the pages there are (e.g. after the last subcategory of a page was deleted). */
  protected readonly currentPage = computed(() =>
    Math.min(this.page(), Math.max(1, Math.ceil(this.rows().length / PAGE_SIZE))),
  );
  protected readonly visibleRows = computed(() => {
    const start = (this.currentPage() - 1) * PAGE_SIZE;
    return this.rows().slice(start, start + PAGE_SIZE);
  });

  private readonly nameCell = viewChild<TemplateRef<TableCellContext<SubcategoryRow>>>('nameCell');
  private readonly statusCell = viewChild<TemplateRef<TableCellContext<SubcategoryRow>>>('statusCell');
  private readonly actionsCell = viewChild<TemplateRef<TableCellContext<SubcategoryRow>>>('actionsCell');

  protected readonly tableColumns = computed<readonly TableColumn<SubcategoryRow>[]>(() => [
    { key: 'name', label: 'Subcategory Name', width: '32%', cellTemplate: this.nameCell() },
    { key: 'categoryLabel', label: 'Category', width: '26%' },
    { key: 'status', label: 'Status', width: '14%', cellTemplate: this.statusCell() },
    { key: 'created', label: 'Created', width: '16%' },
    { key: 'actions', label: 'Actions', width: '12%', align: 'center', cellTemplate: this.actionsCell() },
  ]);

  // ---- Add / Edit dialog ----
  protected readonly dialogMode = signal<DialogMode | null>(null);
  /** The subcategory being edited (null when adding). */
  protected readonly editing = signal<Subcategory | null>(null);
  protected readonly form = signal<SubcategoryForm>(EMPTY_FORM);
  /** Set by the first Save, so errors show once the Admin tried to save. */
  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  protected readonly saveError = signal('');

  // ---- Delete dialog ----
  protected readonly deleteTarget = signal<SubcategoryRow | null>(null);
  protected readonly deleting = signal(false);
  protected readonly deleteError = signal('');

  private dialogOpener: HTMLElement | null = null;
  private readonly formDialog = viewChild<ElementRef<HTMLElement>>('formDialog');
  private readonly deleteDialog = viewChild<ElementRef<HTMLElement>>('deleteDialog');

  /** The form's categories; an edited subcategory's category missing from the list is added, so the form shows it. */
  protected readonly formCategoryOptions = computed(() => {
    const options = this.categoryOptions();
    const editing = this.editing();
    if (!editing?.categoryId || options.some((option) => option.id === String(editing.categoryId))) return options;
    return [
      ...options,
      { id: String(editing.categoryId), label: editing.categoryName ?? `Category #${editing.categoryId}` },
    ];
  });

  protected readonly nameError = computed(() => {
    const form = this.form();
    const name = normalizedName(form.name);
    if (!name) return 'Enter a subcategory name.';
    if (form.name.trim().length > NAME_MAX_LENGTH) return `Use ${NAME_MAX_LENGTH} characters or fewer.`;
    const categoryId = selectedId(form.categoryId);
    const editingId = this.editing()?.id;
    const duplicate = this.subcategories().some(
      (subcategory) =>
        subcategory.id !== editingId && subcategory.categoryId === categoryId && normalizedName(subcategory.name) === name,
    );
    return categoryId !== null && duplicate ? 'This category already has a subcategory with this name.' : '';
  });
  protected readonly categoryFieldError = computed(() => (this.form().categoryId ? '' : 'Choose a category.'));
  protected readonly formValid = computed(() => !this.nameError() && !this.categoryFieldError());

  constructor() {
    this.loadCategories();
    this.loadSubcategories();
    // CHANGED (new): another tab added, changed or deleted a category or subcategory: the lists are read again quietly
    // (the table, filters and an open form keep their values meanwhile). A category change also reads the table again,
    // whose rows name their category.
    onMasterDataChange(['categories', 'subcategories'], (changed) => {
      if (changed.has('categories')) this.loadCategories({ quiet: true });
      this.loadSubcategories({ quiet: true });
    });
  }

  // ---- Lookups and list ----

  protected retryCategories(): void {
    this.loadCategories();
  }

  protected retryLoad(): void {
    this.loadSubcategories();
  }

  protected setCategoryFilter(event: Event): void {
    const value = eventValue(event) ?? '';
    if (value === this.categoryFilter()) return;
    this.categoryFilter.set(value);
    this.page.set(1);
    this.loadSubcategories();
  }

  protected setStatusFilter(event: Event): void {
    const value = eventValue(event);
    const status: StatusFilterValue = value === 'ACTIVE' ? 'ACTIVE' : value === 'INACTIVE' ? 'INACTIVE' : 'all';
    if (status === this.statusFilter()) return;
    this.statusFilter.set(status);
    this.page.set(1);
    this.loadSubcategories();
  }

  /** Back to every category and every status (the list's start). */
  protected clearFilters(): void {
    this.categoryFilter.set('');
    this.statusFilter.set('all');
    this.page.set(1);
    this.loadSubcategories();
  }

  // ---- Add / Edit ----

  protected openAdd(opener?: EventTarget | null): void {
    this.openForm('add', null, opener);
  }

  protected openEdit(row: SubcategoryRow, opener?: EventTarget | null): void {
    this.openForm('edit', row.subcategory, opener);
  }

  protected closeForm(): void {
    if (this.saving()) return;
    this.dialogMode.set(null);
    this.editing.set(null);
    this.restoreFocus();
  }

  protected setField(field: keyof SubcategoryForm, event: Event): void {
    const value = eventValue(event) ?? '';
    this.form.update((form) => ({
      ...form,
      [field]: field === 'status' ? (value === 'Inactive' ? 'Inactive' : 'Active') : value,
    }));
    this.saveError.set('');
  }

  /**
   * Saves the form: POST sub_category/insert (Add) or PUT sub_category/update (Edit), one request at a time. The dialog
   * closes, a toast confirms and the list is read again only once it succeeded; a failure stays in the dialog.
   */
  protected save(): void {
    if (this.saving()) return;
    this.submitted.set(true);
    const mode = this.dialogMode();
    const editing = this.editing();
    const categoryId = selectedId(this.form().categoryId);
    if (!this.formValid() || !mode || categoryId === null || (mode === 'edit' && !editing)) return;

    const form = this.form();
    const value: SubcategoryFormValue = { name: form.name, categoryId, status: form.status };
    this.saving.set(true);
    this.saveError.set('');
    (mode === 'edit' && editing
      ? this.subcategoryService.updateSubcategory(editing.id, value)
      : this.subcategoryService.insertSubcategory(value)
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
          // A new subcategory is looked for from the first page; an edited one stays on its page.
          if (mode === 'add') this.page.set(1);
          this.loadSubcategories({ quiet: true });
        },
        error: (error: unknown) => {
          const message = this.subcategoryService.getErrorMessage(
            error,
            mode === 'add' ? 'The subcategory could not be added.' : 'The subcategory could not be updated.',
          );
          this.saveError.set(message);
          this.toast.showError(message);
        },
      });
  }

  // ---- Delete ----

  protected openDelete(row: SubcategoryRow, opener?: EventTarget | null): void {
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

  /** DELETE sub_category/delete `{ SUB_CATEGORY_ID, CATEGORY_ID }`; the list is read again once it succeeded. */
  protected confirmDelete(): void {
    const row = this.deleteTarget();
    if (!row || this.deleting()) return;
    this.deleting.set(true);
    this.deleteError.set('');
    this.subcategoryService
      .deleteSubcategory(row.subcategory)
      .pipe(
        finalize(() => this.deleting.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (message) => {
          this.toast.showSuccess(message);
          // Off the list at once; the list is then read again.
          this.subcategories.update((list) => list.filter((subcategory) => subcategory.id !== row.id));
          this.deleting.set(false);
          this.closeDelete();
          this.loadSubcategories({ quiet: true });
        },
        error: (error: unknown) => {
          // E.g. the backend refuses a subcategory that brands or products still use.
          const message = this.subcategoryService.getErrorMessage(error, 'The subcategory could not be deleted.');
          this.deleteError.set(message);
          this.toast.showError(message);
        },
      });
  }

  // ---- Helpers ----

  /**
   * Reads every subcategory of the filters (one request; the in-flight one is dropped when another starts). `quiet`
   * (after a change) keeps the table on screen while it loads.
   */
  private loadSubcategories({ quiet = false } = {}): void {
    this.loadRequest?.unsubscribe();
    if (!quiet) {
      this.loadStatus.set('loading');
      this.loadError.set('');
    }
    const status = this.statusFilter();
    this.loadRequest = this.subcategoryService
      .loadAll({
        categoryId: selectedId(this.categoryFilter()),
        status: status === 'all' ? null : status,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (subcategories) => {
          this.subcategories.set(subcategories);
          this.loadStatus.set('success');
        },
        error: (error: unknown) => {
          const message = this.subcategoryService.getErrorMessage(error, 'Subcategories could not be loaded.');
          this.toast.showError(message);
          if (quiet && this.loadStatus() === 'success') return;
          this.loadError.set(message);
          this.loadStatus.set('error');
        },
      });
  }

  /**
   * The categories (the Category Listing API, admincat): the form's Category list and the filter. `quiet` (master
   * data changed in another tab) keeps the options on screen while they are read again; if that read fails, they stay.
   */
  // CHANGED: `quiet`.
  private loadCategories({ quiet = false } = {}): void {
    if (!quiet) {
      this.categoryStatus.set('loading');
      this.categoryError.set('');
    }
    this.categoryService
      .loadAll('ACTIVE')

      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (categories) => {
          this.categories.set(categories);
          this.categoryError.set('');
          this.categoryStatus.set('success');
        },
        error: (error: unknown) => {
          if (quiet && this.categoryStatus() === 'success') return;
          this.categories.set([]);
          this.categoryError.set(this.categoryService.getErrorMessage(error, 'Categories could not be loaded.'));
          this.categoryStatus.set('error');
        },
      });
  }

  private openForm(mode: DialogMode, subcategory: Subcategory | null, opener?: EventTarget | null): void {
    this.dialogOpener = opener instanceof HTMLElement ? opener : null;
    this.dialogMode.set(mode);
    this.editing.set(subcategory);
    this.form.set(
      subcategory
        ? {
            name: subcategory.name,
            categoryId: subcategory.categoryId === null ? '' : String(subcategory.categoryId),
            status: subcategory.status,
          }
        // A new subcategory starts in the category the list is filtered by.
        : { ...EMPTY_FORM, categoryId: this.categoryFilter() },
    );
    this.submitted.set(false);
    this.saveError.set('');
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
