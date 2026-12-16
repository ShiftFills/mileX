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
import { Button } from '@shared/components/button/button';
import { Card } from '@shared/components/card/card';
import { Dialog } from '@shared/components/dialog/dialog';
import { Input } from '@shared/components/input/input';
import { LoadingSpinner } from '@shared/components/loading-spinner/loading-spinner';
import { PageHeading } from '@shared/components/page-heading/page-heading';
import { Pagination } from '@shared/components/pagination/pagination';
import { Table, TableCellContext, TableColumn, TableHeaderContext } from '@shared/components/table/table';
import { eventValue } from '@shared/utils/form-events';
import { Material, MaterialManagementService, materialNameValue } from '../../services/material-management.service';

// CHANGED (new): Admin Material Management.

type LoadStatus = 'loading' | 'success' | 'error';
/** The Edit form's read of its material (GET by ID); `missing`: the API no longer has it. */
type EditLoadStatus = LoadStatus | 'missing';
type DialogMode = 'add' | 'edit';
type SortKey = 'name' | 'created';
type SortDirection = 'asc' | 'desc';

/** One table row. */
interface MaterialRow {
  id: number;
  material: Material;
  name: string;
  created: string;
}

const PAGE_SIZE = 5;
const NAME_MAX_LENGTH = 100;
const SORT_KEYS: readonly string[] = ['name', 'created'];

function isSortKey(key: string): key is SortKey {
  return SORT_KEYS.includes(key);
}

function normalizedName(value: string): string {
  return materialNameValue(value).toLowerCase();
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
 * Admin Material Management: every material (GET materials/get?MATERIAL_ID=-1, one request), searched and sorted in the browser
 * (the global search has no materials), 5 to a page. Add / Edit share one form (POST materials/insert; Edit reads the
 * material first with GET materials/get?MATERIAL_ID=<id>, then PUT materials/update); Delete asks first (DELETE
 * materials/delete). The list is read again after each change.
 */
@Component({
  selector: 'app-material-management',
  imports: [Button, Card, Dialog, Input, LoadingSpinner, PageHeading, Pagination, Table],
  templateUrl: './material-management.html',
  styleUrl: './material-management.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MaterialManagement {
  private readonly materialService = inject(MaterialManagementService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);

  protected readonly pageSize = PAGE_SIZE;

  // ---- The list ----
  protected readonly materials = signal<readonly Material[]>([]);
  protected readonly loadStatus = signal<LoadStatus>('loading');
  protected readonly loadError = signal('');
  private loadRequest?: Subscription;

  protected readonly page = signal(1);
  protected readonly query = signal('');
  /** The table's sort (null: the API's order). */
  protected readonly sort = signal<{ key: SortKey; direction: SortDirection } | null>(null);

  /** The Created column only when the API sends dates. */
  protected readonly showCreated = computed(() => this.materials().some((material) => material.createdAt));

  protected readonly rows = computed<readonly MaterialRow[]>(() =>
    this.materials().map((material) => ({
      id: material.id,
      material,
      name: material.name,
      created: displayDate(material.createdAt),
    })),
  );
  /** The rows of the search (a part of the name, or the ID), in the chosen sort order. */
  protected readonly filteredRows = computed<readonly MaterialRow[]>(() => {
    const term = normalizedName(this.query());
    const id = term.replace(/^#/, '');
    const matches = term
      ? this.rows().filter((row) => normalizedName(row.name).includes(term) || String(row.id) === id)
      : this.rows();
    const sort = this.sort();
    return sort ? [...matches].sort((a, b) => compareRows(a, b, sort.key, sort.direction)) : matches;
  });
  /** The page on screen, kept within the pages there are (e.g. after the last material of a page was deleted). */
  protected readonly currentPage = computed(() =>
    Math.min(this.page(), Math.max(1, Math.ceil(this.filteredRows().length / PAGE_SIZE))),
  );
  protected readonly visibleRows = computed(() => {
    const start = (this.currentPage() - 1) * PAGE_SIZE;
    return this.filteredRows().slice(start, start + PAGE_SIZE);
  });

  private readonly sortHeader = viewChild<TemplateRef<TableHeaderContext<MaterialRow>>>('sortHeader');
  private readonly nameCell = viewChild<TemplateRef<TableCellContext<MaterialRow>>>('nameCell');
  private readonly actionsCell = viewChild<TemplateRef<TableCellContext<MaterialRow>>>('actionsCell');

  protected readonly tableColumns = computed<readonly TableColumn<MaterialRow>[]>(() => {
    const sortHeader = this.sortHeader();
    const showCreated = this.showCreated();
    return [
      {
        key: 'name', label: 'Material Name', width: showCreated ? '60%' : '82%',
        headerTemplate: sortHeader, cellTemplate: this.nameCell(),
      },
      ...(showCreated ? [{ key: 'created', label: 'Created', width: '22%', headerTemplate: sortHeader }] : []),
      { key: 'actions', label: 'Actions', width: '18%', align: 'center', cellTemplate: this.actionsCell() },
    ];
  });

  // ---- Add / Edit dialog ----
  protected readonly dialogMode = signal<DialogMode | null>(null);
  /** The material being edited (null when adding). */
  protected readonly editing = signal<Material | null>(null);
  protected readonly editLoadStatus = signal<EditLoadStatus>('success');
  protected readonly editLoadError = signal('');
  private editRequest?: Subscription;
  protected readonly formName = signal('');
  /** Set by the first Save, so errors show once the Admin tried to save. */
  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  protected readonly saveError = signal('');
  /** Add at once; Edit once its material was read (GET by ID). */
  protected readonly formReady = computed(() => this.dialogMode() !== 'edit' || this.editLoadStatus() === 'success');

  // ---- Delete dialog ----
  protected readonly deleteTarget = signal<MaterialRow | null>(null);
  protected readonly deleting = signal(false);
  protected readonly deleteError = signal('');

  private dialogOpener: HTMLElement | null = null;
  private readonly formDialog = viewChild<ElementRef<HTMLElement>>('formDialog');
  private readonly deleteDialog = viewChild<ElementRef<HTMLElement>>('deleteDialog');

  protected readonly nameError = computed(() => {
    const value = this.formName();
    const name = normalizedName(value);
    if (!name) return 'Enter a material name.';
    if (materialNameValue(value).length > NAME_MAX_LENGTH) return `Use ${NAME_MAX_LENGTH} characters or fewer.`;
    const editingId = this.editing()?.id;
    const duplicate = this.materials().some((material) => material.id !== editingId && normalizedName(material.name) === name);
    return duplicate ? 'A material with this name already exists.' : '';
  });

  constructor() {
    this.loadMaterials();
    // CHANGED (new): another tab added, changed or deleted a material: the list is read again quietly (the table and an
    // open form keep their values meanwhile).
    onMasterDataChange(['materials'], () => this.loadMaterials({ quiet: true }));
  }

  // ---- List, search and sort ----

  protected retryLoad(): void {
    this.loadMaterials();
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

  /** Opens the form with the row's name, then reads the material (GET materials/get?MATERIAL_ID=<id>) before it can be saved. */
  protected openEdit(row: MaterialRow, opener?: EventTarget | null): void {
    this.openForm('edit', row.material, opener);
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

  protected setName(event: Event): void {
    this.formName.set(eventValue(event) ?? '');
    this.saveError.set('');
  }

  /**
   * Saves the form: POST materials/insert (Add) or PUT materials/update (Edit), one request at a time. The dialog closes, a
   * toast confirms and the list is read again only once it succeeded; a failure stays in the dialog.
   */
  protected save(): void {
    if (this.saving()) return;
    this.submitted.set(true);
    const mode = this.dialogMode();
    const editing = this.editing();
    if (!mode || !this.formReady() || this.nameError() || (mode === 'edit' && !editing)) return;

    const name = this.formName();
    this.saving.set(true);
    this.saveError.set('');
    (mode === 'edit' && editing
      ? this.materialService.updateMaterial(editing.id, name)
      : this.materialService.insertMaterial(name)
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
          // A new material is looked for from the first page; an edited one stays on its page.
          if (mode === 'add') this.page.set(1);
          this.loadMaterials({ quiet: true });
        },
        error: (error: unknown) => {
          const message = this.materialService.getErrorMessage(
            error,
            mode === 'add' ? 'The material could not be added.' : 'The material could not be updated.',
          );
          this.saveError.set(message);
          this.toast.showError(message);
        },
      });
  }

  // ---- Delete ----

  protected openDelete(row: MaterialRow, opener?: EventTarget | null): void {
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

  /** DELETE materials/delete `{ MATERIAL_ID }`; the list is read again once it succeeded. */
  protected confirmDelete(): void {
    const row = this.deleteTarget();
    if (!row || this.deleting()) return;
    this.deleting.set(true);
    this.deleteError.set('');
    this.materialService
      .deleteMaterial(row.id)
      .pipe(
        finalize(() => this.deleting.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (message) => {
          this.toast.showSuccess(message);
          // Off the list at once; the list is then read again.
          this.materials.update((list) => list.filter((material) => material.id !== row.id));
          this.deleting.set(false);
          this.closeDelete();
          this.loadMaterials({ quiet: true });
        },
        error: (error: unknown) => {
          // E.g. the backend refuses a material that product variants still use.
          const message = this.materialService.getErrorMessage(error, 'The material could not be deleted.');
          this.deleteError.set(message);
          this.toast.showError(message);
        },
      });
  }

  // ---- Helpers ----

  /**
   * Reads every material (one request; the in-flight one is dropped when another starts). `quiet` (after a change) keeps
   * the table on screen while it loads.
   */
  private loadMaterials({ quiet = false } = {}): void {
    this.loadRequest?.unsubscribe();
    if (!quiet) {
      this.loadStatus.set('loading');
      this.loadError.set('');
    }
    this.loadRequest = this.materialService
      .loadAll()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (materials) => {
          this.materials.set(materials);
          this.loadStatus.set('success');
        },
        error: (error: unknown) => {
          const message = this.materialService.getErrorMessage(error, 'Materials could not be loaded.');
          this.toast.showError(message);
          if (quiet && this.loadStatus() === 'success') return;
          this.loadError.set(message);
          this.loadStatus.set('error');
        },
      });
  }

  /** The Edit form's material as the API has it now (GET materials/get?MATERIAL_ID=<id>). */
  private loadEditing(materialId: number): void {
    this.editRequest?.unsubscribe();
    this.editLoadStatus.set('loading');
    this.editLoadError.set('');
    this.editRequest = this.materialService
      .loadMaterial(materialId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (material) => {
          if (!material) {
            // Deleted meanwhile (e.g. by another Admin): nothing to edit; the list is read again.
            this.editLoadStatus.set('missing');
            this.loadMaterials({ quiet: true });
            return;
          }
          this.editing.set(material);
          this.formName.set(material.name);
          this.editLoadStatus.set('success');
          this.focusNameField();
        },
        error: (error: unknown) => {
          this.editLoadError.set(this.materialService.getErrorMessage(error, 'The material could not be loaded.'));
          this.editLoadStatus.set('error');
        },
      });
  }

  private openForm(mode: DialogMode, material: Material | null, opener?: EventTarget | null): void {
    this.dialogOpener = opener instanceof HTMLElement ? opener : null;
    this.dialogMode.set(mode);
    this.editing.set(material);
    this.editLoadStatus.set('success');
    this.editLoadError.set('');
    this.formName.set(material?.name ?? '');
    this.submitted.set(false);
    this.saveError.set('');
    if (mode === 'add') this.focusNameField();
  }

  private focusNameField(): void {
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

/** Name: A–Z (numbers in order); Created: oldest first, rows without a date last. Ties keep the ID order. */
function compareRows(a: MaterialRow, b: MaterialRow, key: SortKey, direction: SortDirection): number {
  const factor = direction === 'asc' ? 1 : -1;
  if (key === 'name') {
    const result = a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
    return result ? result * factor : a.id - b.id;
  }
  const aTime = timeOf(a.material.createdAt);
  const bTime = timeOf(b.material.createdAt);
  if (aTime === null || bTime === null) return aTime === bTime ? a.id - b.id : aTime === null ? 1 : -1;
  return aTime !== bTime ? (aTime - bTime) * factor : a.id - b.id;
}
