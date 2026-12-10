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
import { Subscription, finalize } from 'rxjs';
import {
  BANNER_TYPES,
  Banner,
  BannerFormValue,
  BannerPage,
  BannerService,
  BannerStatus,
  BannerStatusFilter,
  BannerType,
  bannerHasImage,
  bannerLinkTarget,
  bannerTypeLabel,
  isBannerType,
} from '@core/services/banner.service';
import { ProductImageDisplayService } from '@core/services/product-image-display.service';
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

// CHANGED (new): Admin Banner Management (the Home screen banners).

type LoadStatus = 'loading' | 'success' | 'error';
type DialogMode = 'add' | 'edit';
type StatusFilter = 'all' | 'active' | 'inactive';

/** One table row. */
interface BannerRow {
  id: number;
  banner: Banner;
  title: string;
  hasButton: boolean;
  statusLabel: string;
  /** "Hero Slider" / "Promo Card" from the banner's own BANNER_TYPE (see bannerTypeLabel). */
  // CHANGED (new)
  typeLabel: string;
}

/** The Add / Edit form as typed (display order and status are the field values). */
interface BannerForm {
  title: string;
  subtitle: string;
  description: string;
  buttonText: string;
  buttonUrl: string;
  displayOrder: string;
  status: '1' | '0';
  /** BANNER_TYPE; '' only for a banner saved without one (or with another value), until a type is chosen. */
  // CHANGED (new)
  type: BannerType | '';
}

const PAGE_SIZE = 5;
const TITLE_MAX_LENGTH = 100;
const SUBTITLE_MAX_LENGTH = 150;
const DESCRIPTION_MAX_LENGTH = 500;
const BUTTON_TEXT_MAX_LENGTH = 40;
const BUTTON_URL_MAX_LENGTH = 500;
const DISPLAY_ORDER_MAX = 9999;
/** The size limit of every image upload in the app (product, variant, category and brand images too). */
const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
/** Width scale for the preview's 12rem maximum height at the default 16px root size. */
const BANNER_PREVIEW_MAX_HEIGHT_PX = 192;
// CHANGED: SVG and .jpeg are accepted too (was PNG, JPG and WEBP by MIME type only). A file is told by its extension;
// it is sent with the type of that extension, so an SVG goes as image/svg+xml, never converted.
const IMAGE_FORMATS: Readonly<Record<string, string>> = {
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};
/** The file picker's filter: the extensions (for systems with no type for .svg) and the types. */
const IMAGE_ACCEPT = [
  ...Object.keys(IMAGE_FORMATS).map((extension) => `.${extension}`),
  ...new Set(Object.values(IMAGE_FORMATS)),
].join(',');
const IMAGE_FORMATS_TEXT = 'SVG, PNG, JPG, JPEG or WEBP';
const STATUS_FILTERS: Readonly<Record<StatusFilter, BannerStatusFilter>> = { all: -1, active: 1, inactive: 0 };
const EMPTY_PAGE: BannerPage = { banners: [], total: 0, unpaged: false };
// CHANGED: a new banner starts as a Hero Slider (the Home carousel's kind, as every banner was before BANNER_TYPE).
const EMPTY_FORM: BannerForm = {
  title: '', subtitle: '', description: '', buttonText: '', buttonUrl: '', displayOrder: '1', status: '1',
  type: 'hero_slider',
};

function statusLabel(status: BannerStatus | null): string {
  return status === 1 ? 'Active' : status === 0 ? 'Inactive' : '—';
}

function lengthError(value: string, max: number): string {
  return value.trim().length > max ? `Use ${max} characters or fewer.` : '';
}

/**
 * The image file to upload, or why it cannot be: an SVG, PNG, JPG, JPEG or WEBP file (by extension) of 5 MB or less.
 * A file whose type the browser left empty or reported differently (e.g. an .svg on some systems) is sent with the type
 * of its extension: the same bytes, so the preview can show an SVG and the API reads the right type.
 */
// CHANGED (new)
function bannerImageFile(file: File): { file: File } | { error: string } {
  const extension = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? '';
  const type = IMAGE_FORMATS[extension];
  if (!type) return { error: `This file type is not supported. Choose an ${IMAGE_FORMATS_TEXT} image.` };
  if (file.size === 0) return { error: 'The selected image is empty. Choose another file.' };
  if (file.size > MAX_IMAGE_SIZE) return { error: 'The banner image must be 5 MB or smaller.' };
  return { file: file.type === type ? file : new File([file], file.name, { type, lastModified: file.lastModified }) };
}

/**
 * Admin Banner Management: the banners of the Home screen carousel. The listing is read a page at a time (GET
 * banner/get?BANNER_ID=-1&STATUS=…&LIMIT=5&OFFSET=…), filtered by status by the API; an API that does not page (more
 * rows than LIMIT) is paged here. Add / Edit share one form sent as multipart/form-data (POST banner/insert, PUT
 * banner/update) with the image file: required to add, sent on update only when it is replaced. Delete asks first
 * (DELETE banner/delete). The listing is read again after each change.
 */
@Component({
  selector: 'app-banner-management',
  imports: [Badge, Button, Card, Dialog, Input, LoadingSpinner, PageHeading, Pagination, Select, Table, Textarea],
  templateUrl: './banner-management.html',
  styleUrl: './banner-management.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // The banners' images (an S3 key's signed URL, a URL or an /uploads path), as on the other image screens.
  providers: [ProductImageDisplayService],
})
export class BannerManagement {
  private readonly bannerService = inject(BannerService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  protected readonly images = inject(ProductImageDisplayService);

  protected readonly pageSize = PAGE_SIZE;
  protected readonly descriptionMaxLength = DESCRIPTION_MAX_LENGTH;
  protected readonly imageAccept = IMAGE_ACCEPT;
  protected readonly imageFormatsText = IMAGE_FORMATS_TEXT;
  protected readonly hasImage = bannerHasImage;
  // CHANGED (new): the Banner type options (Hero Slider, Promo Card).
  protected readonly bannerTypes = BANNER_TYPES;

  // ---- The listing (one banner/get page) ----
  protected readonly listing = signal<BannerPage>(EMPTY_PAGE);
  protected readonly loadStatus = signal<LoadStatus>('loading');
  protected readonly loadError = signal('');
  private loadRequest?: Subscription;
  protected readonly page = signal(1);
  protected readonly statusFilter = signal<StatusFilter>('all');
  /** The total worked out when a page past the end came back empty (the page before it was the last, full one). */
  private readonly totalHint = signal<number | null>(null);

  /** The page on screen, within the pages there are when the API does not page (e.g. after a delete). */
  protected readonly currentPage = computed(() => {
    const listing = this.listing();
    return listing.unpaged
      ? Math.min(this.page(), Math.max(1, Math.ceil(listing.banners.length / PAGE_SIZE)))
      : this.page();
  });
  protected readonly pageBanners = computed(() => {
    const listing = this.listing();
    if (!listing.unpaged) return listing.banners;
    const start = (this.currentPage() - 1) * PAGE_SIZE;
    return listing.banners.slice(start, start + PAGE_SIZE);
  });
  /** Every banner of the filter, when known (the API reported it, or a last page gave it). */
  protected readonly total = computed<number | undefined>(() => this.listing().total ?? this.totalHint() ?? undefined);
  /** A full page with no known total may have a next page. */
  protected readonly hasNext = computed<boolean | undefined>(() => (this.total() === undefined ? true : undefined));
  protected readonly rows = computed<readonly BannerRow[]>(() =>
    this.pageBanners().map((banner) => ({
      id: banner.id,
      banner,
      title: banner.title || `Banner #${banner.id}`,
      hasButton: !!(banner.buttonText || banner.buttonUrl),
      statusLabel: statusLabel(banner.status),
      typeLabel: bannerTypeLabel(banner.type),
    })),
  );
  protected readonly emptyMessage = computed(() => {
    const filter = this.statusFilter();
    return filter === 'all' ? 'No banners on this page.' : `No ${filter} banners.`;
  });

  private readonly imageCell = viewChild<TemplateRef<TableCellContext<BannerRow>>>('imageCell');
  private readonly bannerCell = viewChild<TemplateRef<TableCellContext<BannerRow>>>('bannerCell');
  private readonly buttonCell = viewChild<TemplateRef<TableCellContext<BannerRow>>>('buttonCell');
  // CHANGED (new)
  private readonly typeCell = viewChild<TemplateRef<TableCellContext<BannerRow>>>('typeCell');
  private readonly orderCell = viewChild<TemplateRef<TableCellContext<BannerRow>>>('orderCell');
  private readonly statusCell = viewChild<TemplateRef<TableCellContext<BannerRow>>>('statusCell');
  private readonly actionsCell = viewChild<TemplateRef<TableCellContext<BannerRow>>>('actionsCell');

  // CHANGED: a Type column (each banner's own BANNER_TYPE); the other columns are a little narrower.
  protected readonly tableColumns = computed<readonly TableColumn<BannerRow>[]>(() => [
    { key: 'image', label: 'Image', width: '14%', cellTemplate: this.imageCell() },
    { key: 'banner', label: 'Banner', width: '27%', cellTemplate: this.bannerCell() },
    { key: 'button', label: 'Button', width: '17%', cellTemplate: this.buttonCell() },
    { key: 'type', label: 'Type', width: '12%', cellTemplate: this.typeCell() },
    { key: 'displayOrder', label: 'Order', width: '8%', align: 'center', cellTemplate: this.orderCell() },
    { key: 'status', label: 'Status', width: '10%', cellTemplate: this.statusCell() },
    { key: 'actions', label: 'Actions', width: '12%', align: 'center', cellTemplate: this.actionsCell() },
  ]);

  // ---- Add / Edit dialog ----
  protected readonly dialogMode = signal<DialogMode | null>(null);
  /** The banner being edited (null when adding). */
  protected readonly editing = signal<Banner | null>(null);
  protected readonly form = signal<BannerForm>(EMPTY_FORM);
  /** Set by the first Save, so errors show once the Admin tried to save. */
  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  protected readonly saveError = signal('');
  /** The new image file (Add: required; Edit: replaces the current image). */
  protected readonly selectedImage = signal<File | null>(null);
  protected readonly imagePreview = signal<string | null>(null);
  protected readonly previewAspectRatio = signal<string | null>(null);
  protected readonly previewWidth = signal<string | null>(null);
  protected readonly imageError = signal('');

  // ---- Delete dialog ----
  protected readonly deleteTarget = signal<BannerRow | null>(null);
  protected readonly deleting = signal(false);
  protected readonly deleteError = signal('');

  private dialogOpener: HTMLElement | null = null;
  private readonly formDialog = viewChild<ElementRef<HTMLElement>>('formDialog');
  private readonly deleteDialog = viewChild<ElementRef<HTMLElement>>('deleteDialog');

  // ---- Validation ----
  protected readonly titleError = computed(() => {
    const title = this.form().title.trim();
    return title ? lengthError(title, TITLE_MAX_LENGTH) : 'Enter a banner title.';
  });
  protected readonly subtitleError = computed(() => lengthError(this.form().subtitle, SUBTITLE_MAX_LENGTH));
  protected readonly descriptionError = computed(() => lengthError(this.form().description, DESCRIPTION_MAX_LENGTH));
  /** The button needs both its text and its link, or neither. */
  protected readonly buttonTextError = computed(() => {
    const { buttonText, buttonUrl } = this.form();
    if (!buttonText.trim() && buttonUrl.trim()) return 'Enter the button text, or clear the button link.';
    return lengthError(buttonText, BUTTON_TEXT_MAX_LENGTH);
  });
  protected readonly buttonUrlError = computed(() => {
    const { buttonText, buttonUrl } = this.form();
    const url = buttonUrl.trim();
    if (!url) return buttonText.trim() ? 'Enter where the button goes, e.g. /products.' : '';
    if (url.length > BUTTON_URL_MAX_LENGTH) return `Use ${BUTTON_URL_MAX_LENGTH} characters or fewer.`;
    return bannerLinkTarget(url) ? '' : 'Use an in-app path such as /products, or a full https:// link (no spaces).';
  });
  protected readonly displayOrderError = computed(() => {
    const value = this.form().displayOrder.trim();
    if (!value) return 'Enter a display order.';
    const order = Number(value);
    return /^\d+$/.test(value) && order >= 1 && order <= DISPLAY_ORDER_MAX
      ? ''
      : `Enter a whole number from 1 to ${DISPLAY_ORDER_MAX}.`;
  });
  protected readonly imageRequiredError = computed(() =>
    this.dialogMode() === 'add' && !this.selectedImage() ? 'Choose a banner image.' : '',
  );
  /** A type is required: a banner opened without one (saved before BANNER_TYPE) gets one before it is saved. */
  // CHANGED (new)
  protected readonly typeError = computed(() => (this.form().type ? '' : 'Choose a banner type.'));
  protected readonly formValid = computed(
    () =>
      !this.typeError() &&
      !this.titleError() &&
      !this.subtitleError() &&
      !this.descriptionError() &&
      !this.buttonTextError() &&
      !this.buttonUrlError() &&
      !this.displayOrderError() &&
      !this.imageRequiredError(),
  );
  /** Edit: the banner's current image, shown until a new one is chosen. */
  protected readonly currentImage = computed(() => {
    const editing = this.editing();
    return editing && bannerHasImage(editing) ? editing : null;
  });

  constructor() {
    this.loadBanners();
    // The image URLs of the banners on screen (one request per distinct S3 key; cached URLs make none).
    effect(() => {
      const banners = this.listing().banners;
      untracked(() => this.images.show(banners));
    });
    this.destroyRef.onDestroy(() => this.setSelectedImage(null));
  }

  // ---- Listing ----

  protected retryLoad(): void {
    this.loadBanners({ keepTotal: true });
  }

  protected setPage(page: number): void {
    this.page.set(page);
    // An API that does not page sent every banner already.
    if (!this.listing().unpaged) this.loadBanners({ keepTotal: true });
  }

  /** The STATUS filter (sent to the API): the listing is read again from the first page. */
  protected setStatusFilter(event: Event): void {
    const value = eventValue(event);
    const filter: StatusFilter = value === 'active' || value === 'inactive' ? value : 'all';
    if (filter === this.statusFilter()) return;
    this.statusFilter.set(filter);
    this.page.set(1);
    this.loadBanners();
  }

  // ---- Add / Edit ----

  protected openAdd(opener?: EventTarget | null): void {
    this.openForm('add', null, opener);
  }

  protected openEdit(row: BannerRow, opener?: EventTarget | null): void {
    this.openForm('edit', row.banner, opener);
  }

  protected closeForm(): void {
    if (this.saving()) return;
    this.dialogMode.set(null);
    this.editing.set(null);
    this.setSelectedImage(null);
    this.restoreFocus();
  }

  protected setField(field: keyof BannerForm, event: Event): void {
    const value = eventValue(event) ?? '';
    // CHANGED: the type is one of the API's types, or none.
    this.form.update((form) => ({
      ...form,
      [field]: field === 'status' ? (value === '0' ? '0' : '1') : field === 'type' ? (isBannerType(value) ? value : '') : value,
    }));
    this.saveError.set('');
  }

  /** An SVG, PNG, JPG, JPEG or WEBP image up to 5 MB; the preview shows it at once. A rejected file changes nothing. */
  // CHANGED: SVG and .jpeg accepted (see bannerImageFile).
  protected onImageChange(event: Event): void {
    const target = event.target;
    const file = target instanceof HTMLInputElement ? (target.files?.[0] ?? null) : null;
    if (target instanceof HTMLInputElement) target.value = '';
    this.imageError.set('');
    if (!file) return;
    const result = bannerImageFile(file);
    if ('error' in result) {
      this.imageError.set(result.error);
      return;
    }
    this.setSelectedImage(result.file);
    this.saveError.set('');
  }

  /** The browser could not show the selected file (e.g. a damaged image, or an .svg that is not SVG): not usable. */
  protected previewFailed(): void {
    this.setSelectedImage(null);
    this.imageError.set(`This file could not be read as an image. Choose another ${IMAGE_FORMATS_TEXT} file.`);
  }

  /** Fits the upload box to the actual image proportions, including the current image in Edit. */
  protected previewLoaded(event: Event): void {
    const image = event.target;
    if (!(image instanceof HTMLImageElement) || !image.naturalWidth || !image.naturalHeight) return;
    this.previewAspectRatio.set(`${image.naturalWidth} / ${image.naturalHeight}`);
    const widthAtMaxHeight = Math.round(BANNER_PREVIEW_MAX_HEIGHT_PX * image.naturalWidth / image.naturalHeight);
    this.previewWidth.set(`min(100%, ${widthAtMaxHeight}px)`);
  }

  /** Drops the newly chosen image (Edit: the current image stays). */
  protected clearSelectedImage(): void {
    this.setSelectedImage(null);
    this.imageError.set('');
  }

  /**
   * Saves the form: POST banner/insert (Add, with the image) or PUT banner/update (Edit, with the image only when it
   * is replaced), one request at a time. The dialog closes, a toast confirms and the listing is read again only once
   * it succeeded; a failure stays in the dialog.
   */
  protected save(): void {
    if (this.saving()) return;
    this.submitted.set(true);
    const mode = this.dialogMode();
    const editing = this.editing();
    const form = this.form();
    if (!mode || !this.formValid() || !form.type || (mode === 'edit' && !editing)) return;

    const value: BannerFormValue = {
      title: form.title,
      subtitle: form.subtitle,
      description: form.description,
      buttonText: form.buttonText,
      buttonUrl: form.buttonUrl,
      displayOrder: Number(form.displayOrder.trim()),
      status: form.status === '0' ? 0 : 1,
      // CHANGED (new)
      type: form.type,
    };
    const image = this.selectedImage();
    this.saving.set(true);
    this.saveError.set('');
    (mode === 'edit' && editing
      ? this.bannerService.updateBanner(editing.id, value, image)
      : this.bannerService.insertBanner(value, image)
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
          // A new banner is looked for from the first page; an edited one stays on its page.
          if (mode === 'add') this.page.set(1);
          this.loadBanners({ quiet: true });
        },
        error: (error: unknown) => {
          const message = this.bannerService.getErrorMessage(
            error,
            mode === 'add' ? 'The banner could not be added.' : 'The banner could not be updated.',
          );
          this.saveError.set(message);
          this.toast.showError(message);
        },
      });
  }

  // ---- Delete ----

  protected openDelete(row: BannerRow, opener?: EventTarget | null): void {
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

  /** DELETE banner/delete `{ BANNER_ID }`; the listing is read again once it succeeded. */
  protected confirmDelete(): void {
    const row = this.deleteTarget();
    if (!row || this.deleting()) return;
    this.deleting.set(true);
    this.deleteError.set('');
    this.bannerService
      .deleteBanner(row.id)
      .pipe(
        finalize(() => this.deleting.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (message) => {
          this.toast.showSuccess(message);
          // Off the listing at once; the page is then read again.
          this.listing.update((listing) => ({
            ...listing,
            banners: listing.banners.filter((banner) => banner.id !== row.id),
            total: listing.total === null ? null : Math.max(0, listing.total - 1),
          }));
          this.deleting.set(false);
          this.closeDelete();
          this.loadBanners({ quiet: true });
        },
        error: (error: unknown) => {
          const message = this.bannerService.getErrorMessage(error, 'The banner could not be deleted.');
          this.deleteError.set(message);
          this.toast.showError(message);
        },
      });
  }

  // ---- Helpers ----

  /**
   * Reads the page on screen (the in-flight request is dropped when another starts). `quiet` (after a change) keeps
   * the table on screen while it loads; `keepTotal` keeps a total worked out earlier (same filter, no change since). An
   * empty page past the first steps back a page: the one before it was the last.
   */
  private loadBanners({ quiet = false, keepTotal = false } = {}): void {
    this.loadRequest?.unsubscribe();
    if (!keepTotal) this.totalHint.set(null);
    if (!quiet) {
      this.loadStatus.set('loading');
      this.loadError.set('');
    }
    const page = this.page();
    // An API that does not page is read from the start (it sends every banner).
    const offset = this.listing().unpaged ? 0 : (page - 1) * PAGE_SIZE;
    this.loadRequest = this.bannerService
      .loadPage({ status: STATUS_FILTERS[this.statusFilter()], limit: PAGE_SIZE, offset })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          if (!result.unpaged && !result.banners.length && page > 1) {
            this.totalHint.set((page - 1) * PAGE_SIZE);
            this.page.set(page - 1);
            this.loadBanners({ quiet: true, keepTotal: true });
            return;
          }
          this.listing.set(result);
          this.loadStatus.set('success');
        },
        error: (error: unknown) => {
          const message = this.bannerService.getErrorMessage(error, 'Banners could not be loaded.');
          this.toast.showError(message);
          if (quiet && this.loadStatus() === 'success') return;
          this.loadError.set(message);
          this.loadStatus.set('error');
        },
      });
  }

  /** An empty form whose display order goes after the banners known so far (the Admin can change it). */
  private newBannerForm(): BannerForm {
    const orders = this.listing().banners.map((banner) => banner.displayOrder ?? 0);
    const next = Math.min(DISPLAY_ORDER_MAX, Math.max(0, this.total() ?? 0, ...orders) + 1);
    return { ...EMPTY_FORM, displayOrder: String(next) };
  }

  private openForm(mode: DialogMode, banner: Banner | null, opener?: EventTarget | null): void {
    this.dialogOpener = opener instanceof HTMLElement ? opener : null;
    this.dialogMode.set(mode);
    this.editing.set(banner);
    this.form.set(
      banner
        ? {
            title: banner.title,
            subtitle: banner.subtitle,
            description: banner.description,
            buttonText: banner.buttonText,
            buttonUrl: banner.buttonUrl,
            displayOrder: banner.displayOrder === null ? '' : String(banner.displayOrder),
            status: banner.status === 0 ? '0' : '1',
            // CHANGED (new): the banner's saved type; none ('') when it has none the form offers.
            type: isBannerType(banner.type) ? banner.type : '',
          }
        : this.newBannerForm(),
    );
    this.submitted.set(false);
    this.saveError.set('');
    this.imageError.set('');
    this.setSelectedImage(null);
    afterNextRender(() => this.formDialog()?.nativeElement.querySelector<HTMLElement>('input')?.focus(), {
      injector: this.injector,
    });
  }

  /** Keeps the preview object URL in step with the selected file. */
  private setSelectedImage(file: File | null): void {
    const previous = this.imagePreview();
    if (previous) URL.revokeObjectURL(previous);
    this.imagePreview.set(file && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null);
    this.previewAspectRatio.set(null);
    this.previewWidth.set(null);
    this.selectedImage.set(file);
  }

  private restoreFocus(): void {
    const opener = this.dialogOpener;
    this.dialogOpener = null;
    if (opener?.isConnected) opener.focus();
  }
}
