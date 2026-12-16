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
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Observable, Subscription, catchError, finalize, map, of, switchMap, throwError } from 'rxjs';
import { MasterDataKind, onMasterDataChange } from '@core/services/master-data-sync.service';
import { ProductCatalogService, ProductLookupOption } from '@core/services/product-catalog.service';
import { ProductImageDisplayService } from '@core/services/product-image-display.service';
import { BRAND_LOGO_FOLDER, S3FileUpload, S3ImageService } from '@core/services/s3-image.service';
import { SearchService, moduleRecordIds } from '@core/services/search.service';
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
import { Textarea } from '@shared/components/textarea/textarea';
import { eventValue } from '@shared/utils/form-events';
import { applySearchFromUrl, screenSearch, searchErrorMessage } from '@shared/utils/search-state';
import { Brand, BrandFormValue, BrandManagementService, BrandStatus } from '../../services/brand-management.service';
import { Subcategory, SubcategoryManagementService } from '../../services/subcategory-management.service';

// CHANGED (new): Admin Brand Management.

type LoadStatus = 'loading' | 'success' | 'error';
type StatusFilter = 'all' | BrandStatus;
type DialogMode = 'add' | 'edit';

/** A category list (all_category/get through ProductCatalogService). */
interface LookupState {
  status: LoadStatus;
  options: readonly ProductLookupOption[];
  error: string;
}

/** One subcategory of a category, and whether it is active (STATUS "ACTIVE", or "YES" as older ones have it). */
// CHANGED (new)
interface SubcategoryOption extends ProductLookupOption {
  active: boolean;
}

/** A category's subcategory list (adminsubcat, as Subcategory Management reads it). */
// CHANGED (new): its own type, with each subcategory's status (it was a LookupState from sub_category/get).
interface SubcategoryLookupState {
  status: LoadStatus;
  options: readonly SubcategoryOption[];
  error: string;
}

/** One table row: a brand with its category and subcategory named. */
interface BrandRow {
  id: number;
  brand: Brand;
  name: string;
  description: string;
  categoryLabel: string;
  subCategoryLabel: string;
  status: BrandStatus;
  statusLabel: string;
}

/** The Add / Edit form as typed (category and subcategory are the <select> values: '' for none chosen). */
interface BrandForm {
  name: string;
  categoryId: string;
  subCategoryId: string;
  description: string;
  status: BrandStatus;
}

const PAGE_SIZE = 10;
const NAME_MAX_LENGTH = 100;
const DESCRIPTION_MAX_LENGTH = 500;
const MAX_LOGO_SIZE = 5 * 1024 * 1024;
const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const EMPTY_FORM: BrandForm = { name: '', categoryId: '', subCategoryId: '', description: '', status: 'ACTIVE' };
const IDLE_LOOKUP: SubcategoryLookupState = { status: 'success', options: [], error: '' };

/** A category's subcategories as options (its own only, should the API also send another category's). */
// CHANGED (new)
function subcategoryOptions(subcategories: readonly Subcategory[], categoryId: number): SubcategoryOption[] {
  return subcategories
    .filter((subcategory) => subcategory.categoryId === null || subcategory.categoryId === categoryId)
    .map((subcategory) => ({ id: String(subcategory.id), label: subcategory.name, active: subcategory.status === 'Active' }));
}

function statusLabel(status: BrandStatus): string {
  return status === 'ACTIVE' ? 'Active' : 'Inactive';
}

function displayDate(value: string | null): string {
  if (!value) return '—';
  const time = Date.parse(value);
  return Number.isFinite(time) ? formatDate(time, 'dd MMM yyyy', 'en-US') : value;
}

/** A <select> value as a positive ID, or null for '' (none chosen / all). */
function selectedId(value: string): number | null {
  const id = Number(value);
  return value && Number.isSafeInteger(id) && id > 0 ? id : null;
}

function labelFor(options: readonly ProductLookupOption[], id: number | null): string | undefined {
  return id === null ? undefined : options.find((option) => option.id === String(id))?.label;
}

/**
 * Admin Brand Management: every brand of the category, subcategory and status filters (GET adminbrand, filtered by the
 * API), 10 to a page. Add / Edit share one form (brand_management/insert, update) with the logo uploaded to S3 first;
 * View shows a brand's details; Delete asks first (brand_management/delete). The category list is the one the
 * product forms use (ProductCatalogService: all_category/get).
 *
 * CHANGED: a category's subcategories are the ones Subcategory Management lists (adminsubcat, every status, with
 * STATUS "YES" / "NO" as active / inactive), read again each time the category is chosen or the form opens. They were
 * the product forms' cached sub_category/get list, read once per screen, which did not list subcategories that
 * adminsubcat has (e.g. a STATUS "YES" subcategory), nor ones added while the screen was open.
 *
 * CHANGED: the listing is adminbrand, the whole filtered list paged here (it was one brand_management/get page at a
 * time with LIMIT / OFFSET), and the status is an API filter (it refined the page on screen).
 * CHANGED: the search is the global search (GET search?search=…): the table shows only its BRANDS, from the list (every
 * brand of the filters), so every column and action stays.
 */
@Component({
  selector: 'app-brand-management',
  imports: [Badge, Button, Card, Dialog, Input, LoadingSpinner, PageHeading, Pagination, Select, Table, Textarea],
  templateUrl: './brand-management.html',
  styleUrl: './brand-management.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Each brand's own logo (signed S3 URL), as on the product and category screens.
  providers: [ProductImageDisplayService],
})
export class BrandManagement {
  private readonly brandService = inject(BrandManagementService);
  // CHANGED (new): the subcategory lists (adminsubcat).
  private readonly subcategoryService = inject(SubcategoryManagementService);
  // CHANGED (new): the global search (GET search, its BRANDS).
  private readonly searchService = inject(SearchService);
  private readonly catalog = inject(ProductCatalogService);
  private readonly s3Images = inject(S3ImageService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  protected readonly productImages = inject(ProductImageDisplayService);
  private readonly logoUpload = new S3FileUpload(this.s3Images, BRAND_LOGO_FOLDER);

  protected readonly pageSize = PAGE_SIZE;
  protected readonly nameMaxLength = NAME_MAX_LENGTH;
  protected readonly descriptionMaxLength = DESCRIPTION_MAX_LENGTH;
  protected readonly statusLabel = statusLabel;
  protected readonly displayDate = displayDate;

  // ---- Lookups ----
  protected readonly categoryLookup = signal<LookupState>({ status: 'loading', options: [], error: '' });
  /** Subcategory lists by category ID, shared by the filter, the form and the table's subcategory names. */
  private readonly subcategoryLookups = signal<ReadonlyMap<number, SubcategoryLookupState>>(new Map());
  /** The subcategory list requests in flight, by category ID (one at a time per category). */
  private readonly subcategoryRequests = new Map<number, Subscription>();

  // ---- The list (every brand of the filters) ----
  // CHANGED: the whole filtered list (adminbrand), paged here; it was one LIMIT / OFFSET page with its total_records.
  protected readonly brands = signal<readonly Brand[]>([]);
  protected readonly loadStatus = signal<LoadStatus>('loading');
  protected readonly loadError = signal('');
  private loadRequest?: Subscription;

  protected readonly page = signal(1);
  /** Filters the API applies: the <select> values ('' / 'all' for all). */
  // CHANGED: the status is one of them (it refined the page on screen).
  protected readonly categoryFilter = signal('');
  protected readonly subCategoryFilter = signal('');
  protected readonly statusFilter = signal<StatusFilter>('all');
  protected readonly query = signal('');

  protected readonly filterSubcategories = computed(() => this.subcategoriesFor(selectedId(this.categoryFilter())));
  /** The filter lists every subcategory of the category, an inactive one marked so (its brands can be listed). */
  // CHANGED (new)
  protected readonly filterSubcategoryOptions = computed<readonly ProductLookupOption[]>(() =>
    this.filterSubcategories().options.map((option) =>
      option.active ? option : { id: option.id, label: `${option.label} (inactive)` },
    ),
  );
  // CHANGED: also the status.
  protected readonly hasServerFilters = computed(
    () => this.categoryFilter() !== '' || this.subCategoryFilter() !== '' || this.statusFilter() !== 'all',
  );
  protected readonly hasActiveFilters = computed(() => this.hasServerFilters() || this.query().trim() !== '');

  /**
   * The search text's brands: the BRAND_IDs of the global search's BRANDS (debounced, the latest text only). The list
   * holds every brand of the filters, so the matches are shown from it with all their columns and actions.
   */
  // CHANGED (new): replaces the search of the page on screen in the browser.
  // CHANGED: matched against the list (each match used to be read again with brand_management/get).
  protected readonly search = screenSearch(this.query, (term) =>
    this.searchService.search(term).pipe(map((results) => new Set(moduleRecordIds(results, 'BRANDS')))),
  );
  // CHANGED (new)
  protected readonly searchError = computed(() => {
    const state = this.search.state();
    return state.status === 'error' ? searchErrorMessage(state.error, 'Brands could not be searched.') : '';
  });

  // CHANGED: the rows of the list, in its order.
  protected readonly rows = computed<readonly BrandRow[]>(() => this.brands().map((brand) => this.toRow(brand)));
  /** The rows shown: the search's brands while a search is shown (none until it answered), else every brand. */
  // CHANGED: the status is filtered by the API; no search in the browser.
  protected readonly filteredRows = computed(() => {
    if (!this.search.active()) return this.rows();
    const matches = this.search.results();
    return matches ? this.rows().filter((row) => matches.has(row.id)) : [];
  });
  /** The page on screen, kept within the pages there are (e.g. after the last brand of a page was deleted). */
  // CHANGED (new)
  protected readonly currentPage = computed(() =>
    Math.min(this.page(), Math.max(1, Math.ceil(this.filteredRows().length / PAGE_SIZE))),
  );
  // CHANGED: a page of the rows shown.
  protected readonly visibleRows = computed(() => {
    const start = (this.currentPage() - 1) * PAGE_SIZE;
    return this.filteredRows().slice(start, start + PAGE_SIZE);
  });

  private readonly logoCell = viewChild<TemplateRef<TableCellContext<BrandRow>>>('logoCell');
  private readonly nameCell = viewChild<TemplateRef<TableCellContext<BrandRow>>>('nameCell');
  private readonly descriptionCell = viewChild<TemplateRef<TableCellContext<BrandRow>>>('descriptionCell');
  private readonly statusCell = viewChild<TemplateRef<TableCellContext<BrandRow>>>('statusCell');
  private readonly actionsCell = viewChild<TemplateRef<TableCellContext<BrandRow>>>('actionsCell');

  protected readonly tableColumns = computed<readonly TableColumn<BrandRow>[]>(() => [
    { key: 'logo', label: 'Logo', width: '7%', cellTemplate: this.logoCell() },
    { key: 'name', label: 'Brand Name', width: '19%', cellTemplate: this.nameCell() },
    { key: 'description', label: 'Description', width: '24%', cellTemplate: this.descriptionCell() },
    { key: 'categoryLabel', label: 'Category', width: '14%' },
    { key: 'subCategoryLabel', label: 'Subcategory', width: '14%' },
    { key: 'status', label: 'Status', width: '9%', cellTemplate: this.statusCell() },
    { key: 'actions', label: 'Actions', width: '13%', align: 'center', cellTemplate: this.actionsCell() },
  ]);

  // ---- View dialog ----
  protected readonly viewTarget = signal<BrandRow | null>(null);
  private readonly viewDialog = viewChild<ElementRef<HTMLElement>>('viewDialog');

  // ---- Add / Edit dialog ----
  protected readonly dialogMode = signal<DialogMode | null>(null);
  /** The brand being edited (null when adding). */
  protected readonly editing = signal<Brand | null>(null);
  protected readonly form = signal<BrandForm>(EMPTY_FORM);
  /** Set by the first Save, so errors show once the Admin tried to save. */
  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  protected readonly uploadingLogo = signal(false);
  protected readonly saveError = signal('');
  protected readonly selectedLogo = signal<File | null>(null);
  protected readonly logoPreview = signal<string | null>(null);
  protected readonly logoError = signal('');
  /** Edit: the brand's current logo is to be removed (BRAND_LOGO null). */
  protected readonly removeCurrentLogo = signal(false);

  // ---- Delete dialog ----
  protected readonly deleteTarget = signal<BrandRow | null>(null);
  protected readonly deleting = signal(false);
  protected readonly deleteError = signal('');

  private dialogOpener: HTMLElement | null = null;
  private readonly formDialog = viewChild<ElementRef<HTMLElement>>('formDialog');
  private readonly deleteDialog = viewChild<ElementRef<HTMLElement>>('deleteDialog');

  protected readonly formSubcategories = computed(() => this.subcategoriesFor(selectedId(this.form().categoryId)));

  /** The form's categories; an edited brand's category missing from the list is added, so the form shows it. */
  protected readonly formCategoryOptions = computed<readonly ProductLookupOption[]>(() => {
    const options = this.categoryLookup().options;
    const editing = this.editing();
    if (!editing?.categoryId || options.some((option) => option.id === String(editing.categoryId))) return options;
    return [...options, { id: String(editing.categoryId), label: editing.categoryName ?? `Category #${editing.categoryId}` }];
  });

  /**
   * The chosen category's active subcategories; the edited brand's own subcategory is kept should the list not have it
   * (or have it as inactive).
   */
  // CHANGED: active subcategories only (a new brand goes under an active one); the brand's own is kept as it was.
  protected readonly formSubcategoryOptions = computed<readonly ProductLookupOption[]>(() => {
    const all = this.formSubcategories().options;
    const options: ProductLookupOption[] = all.filter((option) => option.active);
    const editing = this.editing();
    if (
      !editing?.subCategoryId ||
      String(editing.categoryId) !== this.form().categoryId ||
      options.some((option) => option.id === String(editing.subCategoryId))
    ) {
      return options;
    }
    const own = all.find((option) => option.id === String(editing.subCategoryId));
    return [
      ...options,
      {
        id: String(editing.subCategoryId),
        label: own
          ? `${own.label} (inactive)`
          : (editing.subCategoryName ?? `Subcategory #${editing.subCategoryId}`),
      },
    ];
  });

  protected readonly nameError = computed(() => {
    const name = this.form().name.trim();
    if (!name) return 'Enter a brand name.';
    return name.length > NAME_MAX_LENGTH ? `Use ${NAME_MAX_LENGTH} characters or fewer.` : '';
  });
  protected readonly categoryError = computed(() => (this.form().categoryId ? '' : 'Choose a category.'));
  // CHANGED: names Subcategory Management (where subcategories are added), and a category with inactive ones only.
  protected readonly subCategoryError = computed(() => {
    if (!this.form().categoryId || this.form().subCategoryId) return '';
    const lookup = this.formSubcategories();
    if (lookup.status !== 'success' || this.formSubcategoryOptions().length) return 'Choose a subcategory.';
    return lookup.options.length
      ? 'This category has no active subcategories. Activate one in Subcategory Management first.'
      : 'This category has no subcategories. Add one in Subcategory Management first.';
  });
  protected readonly descriptionError = computed(() =>
    this.form().description.trim().length > DESCRIPTION_MAX_LENGTH
      ? `Use ${DESCRIPTION_MAX_LENGTH} characters or fewer.`
      : '',
  );
  protected readonly formValid = computed(
    () => !this.nameError() && !this.categoryError() && !this.subCategoryError() && !this.descriptionError(),
  );
  /** The logo the form shows: the new file's preview, else the current logo (unless it is being removed). */
  protected readonly currentLogoSource = computed(() => {
    const editing = this.editing();
    return editing?.logo && !this.removeCurrentLogo() ? editing : null;
  });

  constructor() {
    // CHANGED (new): a `?q=` search (the Admin header search) fills the search field.
    applySearchFromUrl((text) => this.applyQuery(text));
    this.loadCategories();
    this.loadBrands();
    // CHANGED (new): another tab added, changed or deleted a category, subcategory or brand.
    onMasterDataChange(['categories', 'subcategories', 'brands'], (changed) => this.refreshMasterData(changed));
    // The S3 logo URLs of the brands on screen (one request per distinct key; cached URLs make none).
    effect(() => {
      const brands = this.brands();
      untracked(() => this.productImages.show(brands));
    });
    this.destroyRef.onDestroy(() => this.setSelectedLogo(null));
  }

  // ---- Lookups ----

  /** The subcategory list of a category (an empty, settled list for none). */
  protected subcategoriesFor(categoryId: number | null): SubcategoryLookupState {
    return categoryId === null ? IDLE_LOOKUP : (this.subcategoryLookups().get(categoryId) ?? { ...IDLE_LOOKUP, status: 'loading' });
  }

  protected retryCategories(): void {
    this.loadCategories();
  }

  protected retrySubcategories(categoryValue: string): void {
    const categoryId = selectedId(categoryValue);
    if (categoryId !== null) this.loadSubcategories(categoryId, { refresh: true });
  }

  // ---- List ----

  protected retryLoad(): void {
    this.loadBrands();
  }

  // CHANGED: a page of the list on screen (no request).
  protected setPage(page: number): void {
    this.page.set(page);
  }

  protected setCategoryFilter(event: Event): void {
    const value = eventValue(event) ?? '';
    this.categoryFilter.set(value);
    this.subCategoryFilter.set('');
    const categoryId = selectedId(value);
    // CHANGED: read again each time the category is chosen (a subcategory may have been added meanwhile).
    if (categoryId !== null) this.loadSubcategories(categoryId, { refresh: true });
    this.page.set(1);
    this.loadBrands();
  }

  protected setSubCategoryFilter(event: Event): void {
    this.subCategoryFilter.set(eventValue(event) ?? '');
    this.page.set(1);
    this.loadBrands();
  }

  protected setQuery(event: Event): void {
    this.applyQuery(eventValue(event) ?? '');
  }

  // CHANGED (new): shared by the field and `?q=` (the Admin header search opens this screen with it).
  private applyQuery(text: string): void {
    this.query.set(text);
    this.page.set(1);
  }

  // CHANGED: the status is an API filter (STATUS), so the list is read again from page 1.
  protected setStatusFilter(event: Event): void {
    const value = eventValue(event);
    const status: StatusFilter = value === 'ACTIVE' || value === 'INACTIVE' ? value : 'all';
    if (status === this.statusFilter()) return;
    this.statusFilter.set(status);
    this.page.set(1);
    this.loadBrands();
  }

  protected clearFilters(): void {
    const reload = this.hasServerFilters();
    this.categoryFilter.set('');
    this.subCategoryFilter.set('');
    this.query.set('');
    this.statusFilter.set('all');
    this.page.set(1);
    if (reload) this.loadBrands();
  }

  // ---- View ----

  protected openView(row: BrandRow, opener?: EventTarget | null): void {
    this.dialogOpener = opener instanceof HTMLElement ? opener : null;
    this.viewTarget.set(row);
    afterNextRender(() => this.viewDialog()?.nativeElement.focus(), { injector: this.injector });
  }

  protected closeView(): void {
    this.viewTarget.set(null);
    this.restoreFocus();
  }

  /** View → Edit: the form opens in place of the details, and focus later returns to the row's View button. */
  protected editFromView(row: BrandRow): void {
    const opener = this.dialogOpener;
    this.viewTarget.set(null);
    this.openForm('edit', row.brand, opener);
  }

  // ---- Add / Edit ----

  /** Add starts in the category and subcategory the list is filtered by, if any. */
  protected openAdd(opener?: EventTarget | null): void {
    this.openForm('add', null, opener);
  }

  protected openEdit(row: BrandRow, opener?: EventTarget | null): void {
    this.openForm('edit', row.brand, opener);
  }

  protected closeForm(): void {
    if (this.saving()) return;
    this.dialogMode.set(null);
    this.editing.set(null);
    this.setSelectedLogo(null);
    this.restoreFocus();
  }

  protected setField(field: keyof BrandForm, event: Event): void {
    const value = eventValue(event) ?? '';
    if (field === 'categoryId') {
      // Another category has other subcategories.
      this.form.update((form) => ({ ...form, categoryId: value, subCategoryId: '' }));
      const categoryId = selectedId(value);
      // CHANGED: read again each time the category is chosen.
      if (categoryId !== null) this.loadSubcategories(categoryId, { refresh: true });
    } else {
      this.form.update((form) => ({
        ...form,
        [field]: field === 'status' ? (value === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE') : value,
      }));
    }
    this.saveError.set('');
  }

  /** Only PNG, JPG or WEBP up to 5 MB (what the S3 API accepts); its unique S3 file name is fixed now. */
  protected onLogoChange(event: Event): void {
    const target = event.target;
    const file = target instanceof HTMLInputElement ? (target.files?.[0] ?? null) : null;
    if (target instanceof HTMLInputElement) target.value = '';
    this.logoError.set('');
    if (!file) return;
    if (!LOGO_TYPES.includes(file.type)) {
      this.logoError.set('Choose a PNG, JPG or WEBP image.');
      return;
    }
    if (file.size === 0) {
      this.logoError.set('The selected image is empty. Choose another file.');
      return;
    }
    if (file.size > MAX_LOGO_SIZE) {
      this.logoError.set('The logo must be 5 MB or smaller.');
      return;
    }
    this.logoUpload.fileName(file);
    this.setSelectedLogo(file);
    this.saveError.set('');
  }

  /** The browser could not show the selected file, so it is not a usable image. */
  protected previewFailed(): void {
    this.setSelectedLogo(null);
    this.logoError.set('This file could not be read as an image. Choose another file.');
  }

  /** Removes the new logo, or else the brand's current one. */
  protected removeLogo(): void {
    if (this.selectedLogo()) this.setSelectedLogo(null);
    else this.removeCurrentLogo.set(true);
    this.logoError.set('');
  }

  /**
   * Saves the form: uploads a new logo first (S3, "brands/<file>"), then POST insert (Add) or PUT update (Edit).
   * One request at a time; the dialog closes, a toast confirms and the list is read again only once it succeeded.
   */
  protected save(): void {
    if (this.saving()) return;
    this.submitted.set(true);
    if (!this.formValid()) return;
    const mode = this.dialogMode();
    const editing = this.editing();
    if (!mode || (mode === 'edit' && !editing)) return;
    const form = this.form();
    const categoryId = selectedId(form.categoryId);
    const subCategoryId = selectedId(form.subCategoryId);
    if (categoryId === null || subCategoryId === null) return;

    const file = this.selectedLogo();
    const keptLogo = editing && !this.removeCurrentLogo() ? editing.logo : null;
    const logo$: Observable<string | null> = file ? this.uploadLogo(file) : of(keptLogo);
    this.saving.set(true);
    this.saveError.set('');
    logo$
      .pipe(
        switchMap((logo) => {
          const value: BrandFormValue = {
            name: form.name.trim().replace(/\s+/g, ' '),
            description: form.description,
            logo,
            status: form.status,
            categoryId,
            subCategoryId,
          };
          return mode === 'edit' && editing
            ? this.brandService.updateBrand(editing.id, value)
            : this.brandService.insertBrand(value);
        }),
        finalize(() => this.saving.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (message) => {
          this.toast.showSuccess(message);
          this.saving.set(false);
          this.closeForm();
          // A new brand is looked for from the first page; an edited one stays on its page.
          if (mode === 'add') this.page.set(1);
          this.loadBrands({ quiet: true });
          this.refreshSearch();
        },
        error: (error: unknown) => {
          const message = this.brandService.getErrorMessage(
            error,
            mode === 'add' ? 'The brand could not be added.' : 'The brand could not be updated.',
          );
          this.saveError.set(message);
          this.toast.showError(message);
        },
      });
  }

  // ---- Delete ----

  protected openDelete(row: BrandRow, opener?: EventTarget | null): void {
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

  /** DELETE brand_management/delete `{ BRAND_ID, CATEGORY_ID, SUB_CATEGORY_ID }`. */
  protected confirmDelete(): void {
    const row = this.deleteTarget();
    if (!row || this.deleting()) return;
    this.deleting.set(true);
    this.deleteError.set('');
    this.brandService
      .deleteBrand(row.brand)
      .pipe(
        finalize(() => this.deleting.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (message) => {
          this.toast.showSuccess(message);
          // Off the list at once; the page is then read again.
          this.brands.update((brands) => brands.filter((brand) => brand.id !== row.id));
          this.deleting.set(false);
          this.closeDelete();
          this.loadBrands({ quiet: true });
          this.refreshSearch();
        },
        error: (error: unknown) => {
          // E.g. the backend refuses a brand that products still use.
          const message = this.brandService.getErrorMessage(error, 'The brand could not be deleted.');
          this.deleteError.set(message);
          this.toast.showError(message);
        },
      });
  }

  // ---- Helpers ----

  /** A brand as a table row, with its category and subcategory named. */
  // CHANGED (new): moved out of `rows`, so the search's brands get the same rows.
  private toRow(brand: Brand): BrandRow {
    const categories = this.categoryLookup().options;
    const subcategories = this.subcategoriesFor(brand.categoryId);
    return {
      id: brand.id,
      brand,
      name: brand.name,
      description: brand.description || '—',
      categoryLabel:
        brand.categoryName ??
        labelFor(categories, brand.categoryId) ??
        (brand.categoryId === null ? '—' : `Category #${brand.categoryId}`),
      subCategoryLabel:
        brand.subCategoryName ??
        labelFor(subcategories.options, brand.subCategoryId) ??
        (brand.subCategoryId === null ? '—' : subcategories.status === 'loading' ? '…' : `Subcategory #${brand.subCategoryId}`),
      status: brand.status,
      statusLabel: statusLabel(brand.status),
    };
  }

  /** Subcategory names the API did not send come from each category's subcategory list. */
  // CHANGED (new): moved out of loadBrands (unchanged), also for the search's brands.
  private loadSubcategoryNames(brands: readonly Brand[]): void {
    const categoryIds = new Set(
      brands.flatMap((brand) => (brand.subCategoryName === null && brand.categoryId !== null ? [brand.categoryId] : [])),
    );
    for (const categoryId of categoryIds) this.loadSubcategories(categoryId);
  }

  /** A brand was added, changed or deleted: a search on screen is sent again (its kept answer is out of date). */
  // CHANGED (new)
  private refreshSearch(): void {
    this.searchService.clearCache();
    this.search.retry();
  }

  /**
   * Reads every brand of the filters (GET adminbrand?BRAND_ID=-1&CATEGORY_ID=…&SUB_CATEGORY_ID=…&STATUS=…, -1 for a
   * filter left at "all"), one request; the in-flight one is dropped when another starts. `quiet` (after a change) keeps
   * the table on screen while it loads.
   */
  // CHANGED: the whole filtered list from adminbrand, with the status (it read one brand_management/get page; a page
  // left empty stepped back). The page on screen stays within the list (currentPage).
  private loadBrands({ quiet = false } = {}): void {
    this.loadRequest?.unsubscribe();
    if (!quiet) {
      this.loadStatus.set('loading');
      this.loadError.set('');
    }
    const status = this.statusFilter();
    this.loadRequest = this.brandService
      .loadAll({
        categoryId: selectedId(this.categoryFilter()),
        subCategoryId: selectedId(this.subCategoryFilter()),
        status: status === 'all' ? null : status,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (brands) => {
          this.brands.set(brands);
          this.loadStatus.set('success');
          this.loadSubcategoryNames(brands);
        },
        error: (error: unknown) => {
          const message = this.brandService.getErrorMessage(error, 'Brands could not be loaded.');
          this.toast.showError(message);
          if (quiet && this.loadStatus() === 'success') return;
          this.loadError.set(message);
          this.loadStatus.set('error');
        },
      });
  }

  // CHANGED: `quiet` (master data changed in another tab) keeps the options on screen while they are read again; if
  // that read fails, they stay as they were.
  private loadCategories({ quiet = false } = {}): void {
    if (!quiet) this.categoryLookup.set({ status: 'loading', options: [], error: '' });
    this.catalog
      .loadCategories()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (options) => this.categoryLookup.set({ status: 'success', options, error: '' }),
        error: (error: unknown) => {
          if (quiet && this.categoryLookup().status === 'success') return;
          this.categoryLookup.set({ status: 'error', options: [], error: this.catalog.getErrorMessage(error) });
        },
      });
  }

  /**
   * Master data changed in another tab: what this screen shows of it is read again quietly (the table, the filters and
   * an open form keep their values and options meanwhile). Categories: the category list. Categories or subcategories:
   * every subcategory list already read. Any of them: the brands (their rows name the category and subcategory), and a
   * search on screen.
   */
  // CHANGED (new)
  private refreshMasterData(changed: ReadonlySet<MasterDataKind>): void {
    if (changed.has('categories')) this.loadCategories({ quiet: true });
    if (changed.has('categories') || changed.has('subcategories')) {
      for (const categoryId of this.subcategoryLookups().keys()) this.loadSubcategories(categoryId, { refresh: true });
    }
    this.loadBrands({ quiet: true });
    this.refreshSearch();
  }

  /**
   * Loads a category's subcategories: GET adminsubcat?CATEGORY_ID=<id>&SUB_CATEGORY_ID=-1&STATUS=-1 (every status), as
   * Subcategory Management lists them. Without `refresh` a list already read is kept (the table's names); with it the
   * list is read again, its current options staying on screen meanwhile. One request per category at a time.
   */
  // CHANGED: adminsubcat through SubcategoryManagementService (it was the product forms' cached sub_category/get,
  // which did not list every subcategory adminsubcat has); `refresh` reads a list again (it was read once per screen).
  private loadSubcategories(categoryId: number, { refresh = false } = {}): void {
    if (this.subcategoryRequests.has(categoryId)) return;
    const current = this.subcategoryLookups().get(categoryId);
    if (current && current.status !== 'error' && !refresh) return;
    const set = (state: SubcategoryLookupState): void =>
      this.subcategoryLookups.update((lookups) => new Map(lookups).set(categoryId, state));
    const shown = current?.status === 'success' ? current : null;
    if (!shown) set({ status: 'loading', options: [], error: '' });
    const request = this.subcategoryService
      .loadAll({ categoryId })
      .pipe(
        finalize(() => this.subcategoryRequests.delete(categoryId)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (subcategories) =>
          set({ status: 'success', options: subcategoryOptions(subcategories, categoryId), error: '' }),
        // A list on screen stays as it was; a list not read yet shows why it failed (with Retry).
        error: (error: unknown) => {
          if (!shown) {
            set({
              status: 'error',
              options: [],
              error: this.subcategoryService.getErrorMessage(error, 'Subcategories could not be loaded.'),
            });
          }
        },
      });
    if (!request.closed) this.subcategoryRequests.set(categoryId, request);
  }

  private openForm(mode: DialogMode, brand: Brand | null, opener?: EventTarget | null): void {
    this.dialogOpener = opener instanceof HTMLElement ? opener : null;
    this.dialogMode.set(mode);
    this.editing.set(brand);
    const form: BrandForm = brand
      ? {
          name: brand.name,
          categoryId: brand.categoryId === null ? '' : String(brand.categoryId),
          subCategoryId: brand.subCategoryId === null ? '' : String(brand.subCategoryId),
          description: brand.description,
          status: brand.status,
        }
      : { ...EMPTY_FORM, categoryId: this.categoryFilter(), subCategoryId: this.subCategoryFilter() };
    this.form.set(form);
    const categoryId = selectedId(form.categoryId);
    // CHANGED: read again each time the form opens.
    if (categoryId !== null) this.loadSubcategories(categoryId, { refresh: true });
    this.submitted.set(false);
    this.saveError.set('');
    this.logoError.set('');
    this.removeCurrentLogo.set(false);
    this.setSelectedLogo(null);
    afterNextRender(() => this.formDialog()?.nativeElement.querySelector<HTMLElement>('input')?.focus(), {
      injector: this.injector,
    });
  }

  /** The new logo's S3 key ("brands/<its unique file name>"); a retry after a failed save reuses it. */
  private uploadLogo(file: File): Observable<string> {
    if (this.logoUpload.uploadedKey(file)) return this.logoUpload.upload(file);
    this.uploadingLogo.set(true);
    return this.logoUpload.upload(file).pipe(
      // Shown as the save error; the same file can be saved again (it is uploaded once it works).
      catchError((error: unknown) => throwError(() => new Error(this.s3Images.uploadErrorMessage(error, 'The brand logo')))),
      finalize(() => this.uploadingLogo.set(false)),
    );
  }

  /** Keeps the preview object URL in step with the selected file. */
  private setSelectedLogo(file: File | null): void {
    const previous = this.logoPreview();
    if (previous) URL.revokeObjectURL(previous);
    this.logoPreview.set(file && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null);
    this.selectedLogo.set(file);
  }

  private restoreFocus(): void {
    const opener = this.dialogOpener;
    this.dialogOpener = null;
    if (opener?.isConnected) opener.focus();
  }
}
