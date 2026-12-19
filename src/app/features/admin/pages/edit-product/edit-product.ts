import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, booleanAttribute, computed, effect,
  inject, input, signal, untracked, viewChild,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import {
  EMPTY, Observable, Subject, catchError, concatMap, finalize, forkJoin, from, map, of, switchMap, tap, toArray,
} from 'rxjs';
import { Button } from '@shared/components/button/button';
import { Card } from '@shared/components/card/card';
import { Dialog } from '@shared/components/dialog/dialog';
import { Input } from '@shared/components/input/input';
import { Select } from '@shared/components/select/select';
import { Textarea } from '@shared/components/textarea/textarea';
import { LoadingSpinner } from '@shared/components/loading-spinner/loading-spinner';
import {
  ProductCatalogService, ProductDetails, ProductImageRecord, ProductLookupOption, ProductMediaKind,
  ProductUpdatePayload, ProductVideoRecord,
} from '@core/services/product-catalog.service';
import { ProductImageDisplayService } from '@core/services/product-image-display.service';
import { ToastService } from '@core/services/toast.service';
import { AuthService } from '@core/services/auth.service';
import { AddProduct, REQUIRED_FIELDS } from '../add-product/add-product';

const DIMENSION_FIELDS = ['weight', 'length', 'width', 'height'] as const;

/** The image shown large: the first saved image, or the new file picked to replace it. */
// CHANGED: was the Seller's single image or new pick; now the first image of the list (both logins).
interface GalleryImage {
  src: string;
  alt: string;
  /** True for a new file that replaces the first image (it is uploaded when the product is updated). */
  isNew: boolean;
}

interface ProductCodeLookupState {
  status: 'loading' | 'success' | 'error';
  options: ProductLookupOption[];
  error: string | null;
}

type ProductDetailsStatus = 'loading' | 'success' | 'notFound' | 'error';

/** A saved image or video the Admin asked to delete: shown in the confirmation until it is deleted or kept. */
// CHANGED (new)
interface MediaDeleteTarget {
  kind: ProductMediaKind;
  id: number;
  /** "Image 2" / "Video 1": its place in the list. */
  label: string;
  image?: ProductImageRecord;
  video?: ProductVideoRecord;
}

/**
 * A new file picked to replace one saved image or video. Picking sends nothing: Update Product sends it.
 */
// CHANGED (new)
interface MediaReplacement {
  /** mediaKey of the saved image or video it replaces. */
  key: string;
  kind: ProductMediaKind;
  /**
   * PRODUCT_IMAGE_ID / PRODUCT_VIDEO_ID, sent to products/images|videos/update. Null only for the PRODUCT_IMAGE that
   * has no image record (an Admin's or a Seller's): that file goes to S3 and its key is sent as PRODUCT_IMAGE with the
   * details, as a Seller's did before.
   */
  mediaId: number | null;
  file: File;
  /** Object URL of the file, for its preview (released when the file is sent, undone or dropped). */
  preview: string;
  /** A video the browser cannot play: its file name is shown instead (it is still sent). */
  previewFailed?: boolean;
  /** Why the last update could not send it; it is kept for another try. */
  error?: string;
}

/** A picked file as Update Product sends it, with its place in its list (2 for "Image 2") for the messages. */
// CHANGED (new)
interface PendingFile {
  replacement: MediaReplacement;
  position: number;
}

/** A picked file sent to products/images|videos/update (it has the record ID that route needs). */
// CHANGED (new)
interface PendingRecordFile extends PendingFile {
  mediaId: number;
}

/** One media request of Update Product: every picked replacement of a kind (products/images|videos/update). */
// CHANGED (new)
// CHANGED: replacements only (the requests that added new files, products/images|videos/insert, are gone).
interface MediaRequest {
  kind: ProductMediaKind;
  files: readonly PendingRecordFile[];
}

/** What one media request answered: ok with the API's sentence, or the reason it failed. */
// CHANGED (new)
// CHANGED: one result per request (images, videos), each covering all its files.
type MediaRequestResult = MediaRequest & { ok: boolean; message: string };

/**
 * What one product's update did: Update Product on this screen, or Update all on Edit Products (several products, each
 * updated on its own with its own PRODUCT_ID).
 */
// CHANGED (new)
export interface ProductUpdateOutcome {
  productId: number;
  name: string;
  /**
   * updated: everything sent was saved. failed: the details or some files were not saved (the reason is in `message`;
   * what was not saved stays on the form). invalid: fields to fix; nothing was sent.
   */
  status: 'updated' | 'failed' | 'invalid';
  message: string;
  /** True when files were sent (the screen stays to show them); false for a details-only update. */
  filesSent: boolean;
}

/** "2 images and 1 video" for files of these kinds (one entry per file). */
// CHANGED (new): was the body of fileCount.
function mediaCount(kinds: readonly ProductMediaKind[]): string {
  const words = (kind: ProductMediaKind) => {
    const total = kinds.filter((each) => each === kind).length;
    return total ? [`${total} ${kind}${total === 1 ? '' : 's'}`] : [];
  };
  return [...words('image'), ...words('video')].join(' and ');
}

/** "2 images and 1 video" for these picked replacements. */
// CHANGED (new)
function fileCount(files: readonly PendingFile[]): string {
  return mediaCount(files.map(({ replacement }) => replacement.kind));
}

/** "Image 2", "Images 1 and 3", "Videos 1, 2 and 4": the files of one request by their places in the list. */
// CHANGED (new)
function filePlaces(kind: ProductMediaKind, files: readonly PendingFile[]): string {
  const places = files.map(({ position }) => String(position));
  const list = places.length > 1 ? `${places.slice(0, -1).join(', ')} and ${places[places.length - 1]}` : places[0];
  return `${kind === 'image' ? 'Image' : 'Video'}${files.length > 1 ? 's' : ''} ${list}`;
}

/** Files in file-name order ("2.png" before "10.png"): the order "Replace selected" gives them to the ticked items. */
// CHANGED (new)
function byFileName(files: readonly File[]): File[] {
  return [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
}

/** The text as a sentence ending in a full stop. */
// CHANGED (new)
function sentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/** The different reasons these files failed with, each once and as a sentence ("" when none failed). */
// CHANGED (new)
function distinctReasons(files: readonly { error?: string }[]): string {
  return [...new Set(files.flatMap(({ error }) => (error ? [sentence(error)] : [])))].join(' ');
}

/**
 * Edit Product screen. Reuses the Add Product form state, validation and upload rules (inherited from AddProduct) and
 * adds prefilling and the product's saved images and videos.
 *
 * CHANGED: an Admin and a Seller login see every saved image and video. Replace picks a new file for one of them, and
 * "Replace selected" picks the files of every ticked one at once. Update Product sends the edited details
 * (products/update, JSON, no files), then all picked images in one products/images/update and all picked videos in one
 * products/videos/update (each ID with its file, in the same order). An Admin and a Seller also delete one at once
 * (products/images|videos/delete).
 *
 * CHANGED: no Add images / Add videos, and never products/images|videos/insert (the backend has no such route: a 404,
 * user's decision 2026-12-10). Edit only replaces (products/images|videos/update) and deletes saved media. Never
 * products/insert either (that would create a second product).
 */
@Component({
  selector: 'app-edit-product',
  imports: [Button, Card, Dialog, Input, LoadingSpinner, NgTemplateOutlet, RouterLink, Select, Textarea],
  templateUrl: './edit-product.html',
  styleUrls: ['../add-product/add-product.scss', './edit-product.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // CHANGED (new): the URLs of the saved images (S3 keys are signed, the others shown as they are).
  providers: [ProductImageDisplayService],
})
export class EditProduct extends AddProduct {
  protected override readonly loadDropdownLookups = true;

  /** Bound from the `:id` route param (withComponentInputBinding), or set by Edit Products for each of its products. */
  // CHANGED: optional ('' until set): Edit Products reads it from its forms while a new form's input is not set yet.
  readonly id = input<string>('');
  /**
   * Shown inside Edit Products (one of several products): no page heading, Cancel or Update Product. Edit Products
   * updates it with updateForBatch.
   */
  // CHANGED (new)
  readonly embedded = input(false, { transform: booleanAttribute });

  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly editProductCatalog = inject(ProductCatalogService);
  private readonly editToast = inject(ToastService);
  // CHANGED (new): the login type, for Delete (canDeleteMedia).
  private readonly editAuth = inject(AuthService);
  // CHANGED (new)
  protected readonly imageDisplay = inject(ProductImageDisplayService);
  private readonly selectedProductIds = new Subject<string>();
  private readonly lookupPrefill = signal<{ category: string; subcategory: string; brand: string; taxRate: string } | null>(null);
  private readonly lookupPrefillStage = signal<'category' | 'subcategory' | 'brand' | 'done'>('done');
  private readonly taxRatePrefilled = signal(false);
  private readonly selectedProductCodes = new Subject<ProductDetails | undefined>();
  protected readonly productDetailsStatus = signal<ProductDetailsStatus>('loading');
  protected readonly productDetailsError = signal<string | null>(null);
  protected readonly productCodeLookup = signal<ProductCodeLookupState>({
    status: 'loading', options: [], error: null,
  });
  protected readonly productCodeDetailError = signal<string | null>(null);

  protected readonly product = signal<ProductDetails | null>(null);

  // ---- The product's saved images and videos ----
  /** The product's own saved images (never a variant's), in the API's order; the first is the one shown large. */
  // CHANGED (new)
  protected readonly savedImages = signal<ProductImageRecord[]>([]);
  // CHANGED (new)
  protected readonly savedVideos = signal<ProductVideoRecord[]>([]);
  /** PRODUCT_IMAGE / PRODUCT_VIDEO as last read: the details update sends them back unchanged. */
  // CHANGED (new)
  private readonly storedMedia = signal<{ image: string | null; video: string | null }>({ image: null, video: null });
  /** Reading the saved images and videos again after files were replaced or one was deleted. */
  // CHANGED (new)
  protected readonly mediaRefresh = signal<'idle' | 'loading' | 'error'>('idle');
  private readonly mediaRefreshRequests = new Subject<number | null>();
  /** The keys ("image:3", "video:5") of the saved files being replaced or deleted now. */
  // CHANGED (new)
  // CHANGED: a set (one request replaces several files); it was one key.
  protected readonly busyMedia = signal<ReadonlySet<string>>(new Set());
  // CHANGED (new)
  protected readonly mediaBusy = computed(() => this.busyMedia().size > 0);
  // CHANGED (new)
  protected readonly mediaToDelete = signal<MediaDeleteTarget | null>(null);
  protected readonly mediaDeleteError = signal('');
  private readonly mediaDeleteDialog = viewChild<ElementRef<HTMLElement>>('mediaDeleteDialog');
  /** The new files picked with Replace, by the mediaKey of the saved image or video each replaces. */
  // CHANGED (new)
  private readonly replacements = signal<ReadonlyMap<string, MediaReplacement>>(new Map());
  // CHANGED (new)
  protected readonly imageReplacementCount = computed(() => this.replacementCount('image'));
  protected readonly videoReplacementCount = computed(() => this.replacementCount('video'));
  /** Picked files the last update could not send (marked "Not replaced"). */
  // CHANGED (new)
  protected readonly failedReplacementCount = computed(
    () => [...this.replacements().values()].filter((replacement) => replacement.error).length,
  );
  /** Why those files were not uploaded: each different reason once (the server's own words), for the alert. */
  // CHANGED (new): the alert said only that files were not uploaded; the reason was in a toast that goes away.
  protected readonly failedReplacementReasons = computed(() => distinctReasons([...this.replacements().values()]));
  /** While Update Product sends picked files: what the request running now sends. */
  // CHANGED (new)
  // CHANGED: the request's kind and file count.
  private readonly mediaProgress = signal<{ kind: ProductMediaKind; count: number } | null>(null);
  /** The saved images and videos ticked for "Replace selected", by mediaKey. */
  // CHANGED (new)
  private readonly selectedMedia = signal<ReadonlySet<string>>(new Set());
  // CHANGED (new)
  protected readonly selectedImageCount = computed(() => this.selectedItems('image').length);
  protected readonly selectedVideoCount = computed(() => this.selectedItems('video').length);
  /** True once a field was changed by hand: only then does an update with picked files also send the details. */
  // CHANGED (new)
  private readonly detailsEdited = signal(false);
  /** An Admin and a Seller login both delete a saved image or video (the user's requirement, 2026-12-12). */
  // CHANGED (new)
  // CHANGED: Admin and Seller, read from the login type (it followed Add Product's multipleMedia, Admin only at first).
  protected readonly canDeleteMedia = computed(() => {
    const userType = this.editAuth.user()?.userType?.trim().toUpperCase();
    return userType === 'ADMIN' || userType === 'SELLER';
  });
  /** True while a save, a delete or a refresh runs: the media actions and the update wait. */
  // CHANGED (new)
  protected readonly mediaLocked = computed(
    () => this.isSubmitting() || this.mediaBusy() || this.mediaRefresh() === 'loading',
  );
  /**
   * The product's only image is not deleted (Replace changes it): a product keeps at least one image (Edit cannot add
   * one back: the backend has no route that adds images to a saved product).
   */
  // CHANGED (new)
  protected readonly canDeleteImage = computed(() => this.savedImages().length > 1);
  /** The Update button's text: what the update waits for. */
  // CHANGED (new): was in the template.
  // CHANGED: says which files are being sent ("Uploading 3 images…"); the same labels for both logins.
  protected readonly updateLabel = computed(() => {
    if (!this.isSubmitting()) return 'Update Product';
    const progress = this.mediaProgress();
    if (progress) return `Uploading ${mediaCount(Array<ProductMediaKind>(progress.count).fill(progress.kind))}…`;
    return this.saveStage() === 'uploading' ? 'Uploading image…' : 'Updating…';
  });

  /** The image shown large: the first saved image, or the new file picked for it. */
  // CHANGED: the first image of the list for both logins (a Seller used to see their single image or new pick).
  protected readonly activeImage = computed<GalleryImage | null>(() => {
    const first = this.savedImages()[0];
    if (!first) return null;
    const replacement = this.replacementFor('image', first);
    if (replacement) return { src: replacement.preview, alt: replacement.file.name, isNew: true };
    const src = this.imageDisplay.src(first);
    return src ? { src, alt: this.product()?.PRODUCT_NAME ?? '', isNew: false } : null;
  });
  /** What the large image shows when there is no image to show: its loading or error note, or "No image". */
  // CHANGED (new)
  protected readonly galleryStatus = computed<'loading' | 'error' | 'empty'>(() => {
    const first = this.savedImages()[0];
    if (!first) return 'empty';
    return this.imageDisplay.loading(first) ? 'loading' : 'error';
  });
  /** True while the new file shown large is being uploaded (it is dimmed). */
  // CHANGED (new)
  protected readonly galleryUploading = computed(() => {
    const first = this.savedImages()[0];
    if (!first) return false;
    const replacement = this.replacementFor('image', first);
    if (!replacement) return false;
    return this.busyMedia().has(replacement.key) || (replacement.mediaId === null && this.saveStage() === 'uploading');
  });
  protected readonly dimensionFields = DIMENSION_FIELDS;

  // ---- For Edit Products (several products, each one this screen) ----
  /** The product's name once read (Edit Products' tab label). */
  // CHANGED (new)
  readonly productName = computed(() => this.product()?.PRODUCT_NAME ?? null);
  /** True when the product has something to send: a field edited by hand or a picked file (also one not sent yet). */
  // CHANGED (new)
  readonly hasChanges = computed(() => !!this.product() && (this.detailsEdited() || this.replacements().size > 0));
  /** True while this product's update runs. */
  // CHANGED (new)
  readonly updating = computed(() => this.isSubmitting());

  constructor() {
    super();
    this.selectedProductIds.pipe(
      switchMap((productId) => {
        this.productDetailsStatus.set('loading');
        this.productDetailsError.set(null);
        this.product.set(null);
        this.loadProduct(undefined);
        return this.editProductCatalog.loadProductById(productId).pipe(
          tap((details) => {
            if (!details) {
              this.productDetailsStatus.set('notFound');
              return;
            }
            this.loadProduct(details);
            this.productDetailsStatus.set('success');
          }),
          catchError((error: unknown) => {
            const message = this.editProductCatalog.getErrorMessage(error);
            this.productDetailsError.set(message);
            this.productDetailsStatus.set('error');
            this.editToast.showError(message);
            return EMPTY;
          }),
        );
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe();
    this.selectedProductCodes.pipe(
      switchMap((product) => {
        if (!product) {
          this.productCodeDetailError.set(null);
          this.productCodeLookup.set({ status: 'success', options: [], error: null });
          return EMPTY;
        }
        this.productCodeDetailError.set(null);
        this.productCodeLookup.set({ status: 'loading', options: [], error: null });
        return forkJoin({
          options: this.editProductCatalog.loadProductCodes(-1),
          productCodes: this.editProductCatalog.loadProductCodes(product.PRODUCT_ID).pipe(
            catchError((error: unknown) => {
              this.productCodeDetailError.set(this.editProductCatalog.getErrorMessage(error));
              return of([] as ProductLookupOption[]);
            }),
          ),
        }).pipe(
          tap(({ options, productCodes }) => {
          const currentCode = product.PRODUCT_CODE_SKU.trim().toLocaleLowerCase();
            const availableOptions = [...options];
            for (const productCode of productCodes) {
              if (!availableOptions.some((option) => option.id === productCode.id)) {
                availableOptions.push(productCode);
              }
            }
            const selectedFromProduct =
              productCodes.find((option) =>
                option.label.trim().toLocaleLowerCase() === currentCode,
              ) ??
              (productCodes.length === 1 ? productCodes[0] : undefined);
            const selected = (selectedFromProduct && availableOptions.find((option) => option.id === selectedFromProduct.id)) ??
              availableOptions.find((option) =>
                option.label.trim().toLocaleLowerCase() === currentCode,
              );
            this.values.update((values) => ({ ...values, sku: selected?.id ?? '' }));
            this.productCodeLookup.set({ status: 'success', options: availableOptions, error: null });
          }),
          catchError((error: unknown) => {
            const message = this.editProductCatalog.getErrorMessage(error);
            this.productCodeLookup.set({ status: 'error', options: [], error: message });
            this.editToast.showError(message);
            return EMPTY;
          }),
        );
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe();
    // CHANGED (new): the saved images and videos read again (products/get, the product's own IMAGES / VIDEOS: there is
    // no separate list API). The form's fields are not touched. switchMap keeps only the latest read.
    this.mediaRefreshRequests.pipe(
      switchMap((productId) => productId === null ? EMPTY : this.editProductCatalog.loadProductById(productId).pipe(
        tap((details) => {
          if (!details) {
            this.mediaRefresh.set('error');
            return;
          }
          this.setSavedMedia(details);
          this.mediaRefresh.set('idle');
        }),
        catchError(() => {
          this.mediaRefresh.set('error');
          return EMPTY;
        }),
      )),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe();
    // CHANGED (new): releases the picked files' previews when the screen closes.
    this.destroyRef.onDestroy(() => this.clearReplacements());
    effect(() => this.applyLookupPrefill());
    effect(() => {
      const productId = this.id();
      if (productId) untracked(() => this.selectedProductIds.next(productId));
    });
  }

  protected setVariants(event: Event): void {
    const control = event.target;
    if (control instanceof HTMLInputElement) {
      this.hasVariants.set(control.checked);
      this.saved.set(false);
    }
  }

  /**
   * The element ID of a form control or label. Inside Edit Products each product's form has its own ("p4-product-name"),
   * so a label never points at another product's field; this screen alone keeps the plain IDs.
   */
  // CHANGED (new)
  protected fieldId(id: string): string {
    return this.embedded() ? `p${this.id()}-${id}` : id;
  }

  /** A field changed by hand: the next update sends the details. */
  // CHANGED (new)
  protected override updateValue(name: string, event: Event): void {
    super.updateValue(name, event);
    this.detailsEdited.set(true);
  }

  /** An image that cannot be displayed: a new file is rejected; the saved image gets one fresh URL, then its note. */
  // CHANGED: the first image of the list for both logins.
  protected galleryImageFailed(image: GalleryImage): void {
    const first = this.savedImages()[0];
    if (!first) return;
    if (image.isNew) this.replacementPreviewFailed('image', first);
    else this.imageDisplay.failed(first, image.src);
  }

  // ---- Saved images and videos: replace (with Update Product) / delete (at once) ----

  /** Track key of a saved image or video: its ID, else its path (a PRODUCT_IMAGE / PRODUCT_VIDEO without a record). */
  // CHANGED (new)
  protected mediaKey(kind: ProductMediaKind, media: ProductImageRecord | ProductVideoRecord): string {
    return media.id !== null ? `${kind}:${media.id}` : `${kind}:path:${media.path}`;
  }

  /** The file name of a stored path ("products/14/videos/ab12.mp4" -> "ab12.mp4"). */
  // CHANGED (new)
  protected fileName(path: string): string {
    return path.split(/[\\/]/).pop() ?? path;
  }

  /** The new file picked for a saved image or video, or null when it keeps its saved file. */
  // CHANGED (new)
  protected replacementFor(kind: ProductMediaKind, media: ProductImageRecord | ProductVideoRecord): MediaReplacement | null {
    return this.replacements().get(this.mediaKey(kind, media)) ?? null;
  }

  /**
   * True when a saved image or video can get a new file: one with its own record ID (products/images|videos/update),
   * and the PRODUCT_IMAGE without an image record (products 1–9 on dev): its new file goes to S3 (s3/upload) and its
   * key to products/update as PRODUCT_IMAGE.
   */
  // CHANGED (new)
  // CHANGED: the PRODUCT_IMAGE without a record for an Admin too (it was the Seller's only; the user's choice,
  // 2026-12-10).
  protected canReplace(kind: ProductMediaKind, media: ProductImageRecord | ProductVideoRecord): boolean {
    if (media.id !== null) return true;
    return kind === 'image' && !!media.path && media.path === this.storedMedia().image;
  }

  /**
   * Replace: keeps the file just picked for one saved image or video (the same rules as a new file), shown in its
   * place with "New". Nothing is sent: Update Product uploads it. Picking again changes the file.
   */
  // CHANGED (new): was replaceSavedMedia, which sent the file at once (Admin only).
  protected pickReplacement(kind: ProductMediaKind, media: ProductImageRecord | ProductVideoRecord, event: Event): void {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    const file = input.files?.[0];
    input.value = '';
    if (!file || !this.product() || this.mediaLocked() || !this.canReplace(kind, media)) return;
    const reason = kind === 'image' ? this.productImageError(file) : this.productVideoError(file);
    if (reason) {
      this.editToast.showError(`${file.name}: ${reason}`);
      return;
    }
    this.queueReplacement(kind, media, file);
  }

  /** True when the saved image or video is ticked for "Replace selected". */
  // CHANGED (new)
  protected isSelected(kind: ProductMediaKind, media: ProductImageRecord | ProductVideoRecord): boolean {
    return this.selectedMedia().has(this.mediaKey(kind, media));
  }

  /** Ticks or unticks a saved image or video for "Replace selected". */
  // CHANGED (new)
  protected toggleSelected(kind: ProductMediaKind, media: ProductImageRecord | ProductVideoRecord, event: Event): void {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    if (this.mediaLocked() || !this.canReplace(kind, media)) {
      input.checked = this.isSelected(kind, media);
      return;
    }
    const key = this.mediaKey(kind, media);
    const checked = input.checked;
    this.selectedMedia.update((selected) => {
      const next = new Set(selected);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  /** Unticks every saved image (or video). */
  // CHANGED (new)
  protected clearSelection(kind: ProductMediaKind): void {
    this.selectedMedia.update((selected) => new Set([...selected].filter((key) => !key.startsWith(`${kind}:`))));
  }

  /**
   * Replace selected: the files picked at once for the ticked images (or videos), one each. Sorted by file name, the
   * first file goes to the first ticked item in the list, and so on; each is shown in its place with "New" and sent
   * by Update Product. The pick is refused, keeping nothing, when its number of files is not the number of ticked
   * items or a file breaks the rules. Items that are not ticked are never touched.
   */
  // CHANGED (new)
  protected pickSelectedReplacements(kind: ProductMediaKind, event: Event): void {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    const files = [...(input.files ?? [])];
    input.value = '';
    const targets = this.selectedItems(kind);
    if (!files.length || !targets.length || !this.product() || this.mediaLocked()) return;
    const noun = (count: number) => `${count} ${kind}${count === 1 ? '' : 's'}`;
    if (files.length !== targets.length) {
      this.editToast.showError(
        `Choose ${noun(targets.length)}: one new file for each selected ${kind} (you chose ${files.length}).`,
      );
      return;
    }
    const reasons = files.flatMap((file) => {
      const reason = kind === 'image' ? this.productImageError(file) : this.productVideoError(file);
      return reason ? [`${file.name}: ${reason}`] : [];
    });
    if (reasons.length) {
      this.editToast.showError(reasons.join(' '));
      return;
    }
    byFileName(files).forEach((file, index) => this.queueReplacement(kind, targets[index], file));
    this.clearSelection(kind);
  }

  /** Keeps `file` as the new file of a saved image or video (it replaces an earlier pick). */
  // CHANGED (new): moved out of pickReplacement (also used by pickSelectedReplacements).
  private queueReplacement(kind: ProductMediaKind, media: ProductImageRecord | ProductVideoRecord, file: File): void {
    // The S3 file name of a new PRODUCT_IMAGE is fixed now, so a retried update uploads it under the same name.
    if (media.id === null) this.imageFileName(file);
    const key = this.mediaKey(kind, media);
    this.dropReplacements([key]);
    this.replacements.update((replacements) => new Map(replacements).set(key, {
      key, kind, mediaId: media.id, file, preview: URL.createObjectURL(file),
    }));
    this.imageError.set('');
    this.saved.set(false);
  }

  /** The ticked saved images (or videos) that can be replaced, in the list's order. */
  // CHANGED (new)
  private selectedItems(kind: ProductMediaKind): (ProductImageRecord | ProductVideoRecord)[] {
    const selected = this.selectedMedia();
    const items: (ProductImageRecord | ProductVideoRecord)[] = kind === 'image' ? this.savedImages() : this.savedVideos();
    return items.filter((media) => selected.has(this.mediaKey(kind, media)) && this.canReplace(kind, media));
  }

  /** Undo: drops the file picked for a saved image or video, which keeps its saved file. */
  // CHANGED (new)
  protected undoReplacement(kind: ProductMediaKind, media: ProductImageRecord | ProductVideoRecord): void {
    if (this.mediaLocked()) return;
    this.dropReplacements([this.mediaKey(kind, media)]);
    this.imageError.set('');
  }

  /**
   * The browser cannot show a picked file: an image is not usable, so it is dropped with the reason; a video (e.g. a
   * MOV codec the browser lacks) shows its name instead and is still sent.
   */
  // CHANGED (new)
  protected replacementPreviewFailed(kind: ProductMediaKind, media: ProductImageRecord | ProductVideoRecord): void {
    const replacement = this.replacementFor(kind, media);
    if (!replacement) return;
    if (kind === 'video') {
      this.replacements.update((replacements) =>
        new Map(replacements).set(replacement.key, { ...replacement, previewFailed: true }));
      return;
    }
    if (this.isSubmitting()) return;
    this.dropReplacements([replacement.key]);
    this.editToast.showError(`${replacement.file.name}: This file could not be read as an image. Choose another file.`);
  }

  /** Opens the confirmation for deleting one saved image or video (nothing is sent yet). Admin and Seller. */
  // CHANGED (new)
  // CHANGED: not the product's only image (see canDeleteImage).
  protected askDeleteMedia(kind: ProductMediaKind, media: ProductImageRecord | ProductVideoRecord, index: number): void {
    if (!this.canDeleteMedia() || media.id === null || this.mediaLocked() || (kind === 'image' && !this.canDeleteImage())) {
      return;
    }
    this.mediaDeleteError.set('');
    this.mediaToDelete.set({
      kind,
      id: media.id,
      label: `${kind === 'image' ? 'Image' : 'Video'} ${index + 1}`,
      ...(kind === 'image' ? { image: media as ProductImageRecord } : { video: media as ProductVideoRecord }),
    });
    afterNextRender(() => this.mediaDeleteDialog()?.nativeElement.focus(), { injector: this.injector });
  }

  // CHANGED (new): Cancel, × and the backdrop send nothing; they wait while the delete runs.
  protected cancelDeleteMedia(): void {
    if (this.mediaBusy()) return;
    this.mediaToDelete.set(null);
    this.mediaDeleteError.set('');
  }

  /**
   * Deletes the confirmed image or video only: products/images/delete `{ PRODUCT_ID, PRODUCT_IMAGE_ID }` or
   * products/videos/delete `{ PRODUCT_ID, PRODUCT_VIDEO_ID }`. It leaves the list at once, then the list is read again.
   * A failure keeps the confirmation open with the reason.
   */
  // CHANGED (new)
  // CHANGED: the delete's own request (Replace no longer sends at once); unchanged otherwise.
  protected confirmDeleteMedia(): void {
    const target = this.mediaToDelete();
    const product = this.product();
    if (!target || !product || this.mediaBusy()) return;
    const key = `${target.kind}:${target.id}`;
    this.mediaDeleteError.set('');
    this.busyMedia.set(new Set([key]));
    this.editProductCatalog.deleteProductMedia(target.kind, product.PRODUCT_ID, target.id).pipe(
      tap((message) => {
        this.editToast.showSuccess(message);
        this.mediaToDelete.set(null);
        if (target.kind === 'image') this.savedImages.update((images) => images.filter((image) => image.id !== target.id));
        else this.savedVideos.update((videos) => videos.filter((video) => video.id !== target.id));
        this.dropReplacements([key]);
        // CHANGED (new): a deleted item is no longer ticked for "Replace selected".
        this.selectedMedia.update((selected) => new Set([...selected].filter((selectedKey) => selectedKey !== key)));
        this.refreshMedia();
      }),
      catchError((error: unknown) => {
        const message = this.mediaErrorMessage(error, `The ${target.kind} could not be deleted.`);
        this.editToast.showError(message);
        this.mediaDeleteError.set(message);
        return EMPTY;
      }),
      finalize(() => this.busyMedia.set(new Set())),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe();
  }

  /** Reads the saved images and videos again (also the Retry of a failed read). */
  // CHANGED (new)
  protected refreshMedia(): void {
    const product = this.product();
    if (!product) return;
    this.mediaRefresh.set('loading');
    this.mediaRefreshRequests.next(product.PRODUCT_ID);
  }

  /** A failed media request in words: a too large file and an HTML error page (e.g. a missing route) get their own. */
  // CHANGED (new)
  // CHANGED: an error page's own words with its status (it gave the status only), and a JSON error's message with its
  // status, so the real reply is on screen. `failed` leads the text only where nothing around it says what failed (the
  // delete confirmation); the replace messages already do.
  private mediaErrorMessage(error: unknown, failed = ''): string {
    if (error instanceof HttpErrorResponse && error.status) {
      const lead = failed ? `${failed} ` : '';
      if (error.status === 413) {
        return `${lead}The files are larger than the server accepts. Choose smaller files and try again.`;
      }
      return `${lead}The server answered ${this.serverReply(error)}.`;
    }
    return this.editProductCatalog.getErrorMessage(error);
  }

  /** `HTTP 502: “502 Bad Gateway”`: a failed request's status and the server's own words. */
  // CHANGED (new)
  private serverReply(error: HttpErrorResponse): string {
    const words = this.serverWords(error);
    return words ? `HTTP ${error.status}: “${words}”` : `HTTP ${error.status}`;
  }

  /**
   * The server's own words in a failed reply: the text of an HTML error page (Express's `<pre>Cannot PUT …</pre>`), or
   * the message of a JSON body; empty when it sent neither.
   */
  // CHANGED (new)
  private serverWords(error: HttpErrorResponse): string {
    const body = error.error;
    if (body === null || body === undefined || (typeof body === 'string' && !body.trim())) return '';
    if (typeof body === 'string' && /^\s*</.test(body)) {
      const page = /<pre>([\s\S]*?)<\/pre>/i.exec(body)?.[1] ?? /<title>([\s\S]*?)<\/title>/i.exec(body)?.[1] ?? '';
      return page.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, 200);
    }
    // Plain text is the server's words as they are; JSON is read for its message.
    if (typeof body === 'string' && !/^\s*[{[]/.test(body)) return body.replace(/\s+/g, ' ').trim().slice(0, 200);
    const message = this.editProductCatalog.getErrorMessage(error);
    return /^The request failed/.test(message) ? '' : message.slice(0, 200);
  }

  protected override fieldError(name: string): string | null {
    if (name === 'sku' && this.attemptedSave()) {
      const selectedCodeId = this.valueFor(name).trim();
      if (!selectedCodeId) return 'This field is required.';
      return this.productCodeLookup().options.some((option) => option.id === selectedCodeId)
        ? null
        : 'Please select a valid product code.';
    }
    if (!(DIMENSION_FIELDS as readonly string[]).includes(name)) return super.fieldError(name);
    if (!this.attemptedSave()) return null;
    const value = this.valueFor(name).trim();
    if (!value) return null;
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? null : 'Enter a value greater than 0.';
  }

  protected override updateCategory(event: Event): void {
    this.lookupPrefillStage.set('done');
    this.lookupPrefill.set(null);
    super.updateCategory(event);
    // CHANGED (new)
    this.detailsEdited.set(true);
  }

  protected override updateSubcategory(event: Event): void {
    this.lookupPrefillStage.set('done');
    this.lookupPrefill.set(null);
    super.updateSubcategory(event);
    // CHANGED (new)
    this.detailsEdited.set(true);
  }

  protected retryProductCodeLookup(): void {
    this.productCodeDetailError.set(null);
    const product = this.product();
    if (product) this.selectedProductCodes.next(product);
  }

  protected retryProductDetails(): void {
    this.selectedProductIds.next(this.id());
  }

  private applyLookupPrefill(): void {
    const target = this.lookupPrefill();
    if (!target) return;

    const taxLookup = this.taxRateLookup();
    if (!this.taxRatePrefilled() && taxLookup.status === 'success') {
      const match = this.findTaxRateOption(taxLookup.options, target.taxRate);
      if (match) this.values.update((values) => ({ ...values, taxRate: match.id }));
      this.taxRatePrefilled.set(true);
    }

    const stage = this.lookupPrefillStage();
    if (stage === 'category' && this.categoryLookup().status === 'success') {
      const category = this.findLookupOption(this.categoryLookup().options, target.category);
      if (!category) {
        this.lookupPrefillStage.set('done');
        return;
      }
      this.values.update((values) => ({ ...values, category: category.id, subcategory: '', brand: '' }));
      this.lookupPrefillStage.set('subcategory');
      this.loadLookup('subcategory', category.id);
      return;
    }

    if (stage === 'subcategory' && this.subcategoryLookup().status === 'success') {
      const subcategory = this.findLookupOption(this.subcategoryLookup().options, target.subcategory);
      if (!subcategory) {
        this.lookupPrefillStage.set('done');
        return;
      }
      const categoryId = this.valueFor('category');
      this.values.update((values) => ({ ...values, subcategory: subcategory.id, brand: '' }));
      this.lookupPrefillStage.set('brand');
      this.loadLookup('brand', categoryId, subcategory.id);
      return;
    }

    if (stage === 'brand' && this.brandLookup().status === 'success') {
      const brand = this.findLookupOption(this.brandLookup().options, target.brand);
      if (brand) this.values.update((values) => ({ ...values, brand: brand.id }));
      this.lookupPrefillStage.set('done');
    }
  }

  private findTaxRateOption(options: readonly ProductLookupOption[], target: string): ProductLookupOption | undefined {
    const targetValue = target.trim().replace(/%$/, '').trim();
    const targetRate = Number(targetValue);
    if (!targetValue || !Number.isFinite(targetRate)) return undefined;
    return options.find((option) => {
      const optionValue = option.label.trim().replace(/%$/, '').trim();
      const optionRate = Number(optionValue);
      return optionValue !== '' && Number.isFinite(optionRate) && optionRate === targetRate;
    });
  }

  private findLookupOption(options: readonly { id: string; label: string }[], target: string) {
    const normalizedTarget = target.trim().toLocaleLowerCase().replace(/\s+/g, ' ');
    const idSuffix = /(?:category|subcategory|brand)[-_](\d+)$/i.exec(normalizedTarget)?.[1];
    return options.find((option) =>
      option.label.trim().toLocaleLowerCase().replace(/\s+/g, ' ') === normalizedTarget ||
      option.id === target.trim() ||
      (idSuffix !== undefined && option.id === idSuffix) ||
      option.label.replace(/%$/, '').trim() === target.replace(/%$/, '').trim(),
    );
  }

  /**
   * Update Product, for an Admin and a Seller login. It sends only what changed, in this order, and never
   * products/insert (that would create a second product):
   * 1. The details: PUT products/update (JSON, no files) when a field was changed, when no file was picked, or when a
   *    new file was picked for the PRODUCT_IMAGE that has no image record (uploaded to S3 first; its key is the new
   *    PRODUCT_IMAGE). Every form field, the stored PRODUCT_IMAGE / PRODUCT_VIDEO otherwise as last read, CREATED_BY
   *    (added by the service) and SELLER_ID only for a Seller login (their own; an Admin's request has none).
   * 2. Every picked image in ONE PUT products/images/update: PRODUCT_ID, the PRODUCT_IMAGE_IDS JSON array, then each
   *    file under `images`, in the same order (the list's).
   * 3. Every picked video in ONE PUT products/videos/update, the same way (PRODUCT_VIDEO_IDS JSON array, `videos`).
   * When a request fails, its files are kept (marked) for another try and the other request still goes. A failed
   * details update sends no file. When every request succeeded, the success message shows (a toast, which stays on the
   * next screen) and All Products opens, for both logins. When one failed, the screen stays with its error.
   */
  // CHANGED: All Products opens after every successful update (it stayed on this screen when files had been sent).
  // CHANGED: one update for both logins (an Admin's used to send the details only, a Seller's their single image and
  // video); the picked files are sent here (an Admin's Replace used to send its file at once).
  // CHANGED: one request for all the images and one for all the videos (there was one request per file).
  // CHANGED: the requests moved to runUpdate (shared with Edit Products); this keeps the messages and the listing.
  protected override saveProduct(): void {
    // Inside Edit Products, Enter in a field sends nothing: Update all sends every edited product.
    if (this.embedded()) return;
    this.runUpdate()?.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((outcome) => {
      if (outcome.status === 'invalid') return;
      if (outcome.status === 'failed') {
        this.editToast.showError(outcome.message);
        return;
      }
      this.editToast.showSuccess(outcome.message);
      void this.router.navigateByUrl('/admin/products/all');
    });
  }

  /**
   * Update all on Edit Products: this product's update (the same requests as Update Product, with this product's own
   * PRODUCT_ID), answering with its outcome instead of a message or opening the listing.
   */
  // CHANGED (new)
  updateForBatch(): Observable<ProductUpdateOutcome> {
    const product = this.product();
    return this.runUpdate() ?? of<ProductUpdateOutcome>({
      productId: product?.PRODUCT_ID ?? Number(this.id()),
      name: product?.PRODUCT_NAME ?? '',
      status: 'failed',
      message: product ? 'This product is busy. Try again in a moment.' : 'This product is not loaded.',
      filesSent: false,
    });
  }

  /**
   * The update (see saveProduct), answering with what it did; null when it cannot start (busy or not loaded). With
   * fields to fix it sends nothing and answers "invalid".
   */
  // CHANGED (new): was the body of saveProduct.
  private runUpdate(): Observable<ProductUpdateOutcome> | null {
    if (this.isSubmitting() || this.mediaLocked()) return null;
    const product = this.product();
    if (!product) return null;
    // The product's name in the messages: the one sent, once its details are saved.
    let name = product.PRODUCT_NAME;
    const outcome = (status: ProductUpdateOutcome['status'], message: string, filesSent: boolean): ProductUpdateOutcome => ({
      productId: product.PRODUCT_ID, name, status, message, filesSent,
    });
    const { mainImage, files } = this.pendingFiles();
    const sendDetails = this.detailsEdited() || !!mainImage || !files.length;
    if (sendDetails) {
      this.attemptedSave.set(true);
      const fields = [
        ...REQUIRED_FIELDS,
        'discount',
        ...DIMENSION_FIELDS,
      ];
      if (fields.some((field) => this.fieldError(field) !== null)) {
        return of(outcome('invalid', 'Some fields need to be corrected.', false));
      }
    }

    this.isSubmitting.set(true);
    this.imageError.set('');
    const sentName = this.valueFor('productName').trim();
    const details: Observable<string | null> = sendDetails ? this.sendDetails(product, mainImage) : of(null);
    return details.pipe(
      switchMap((detailsMessage) => {
        if (detailsMessage !== null) {
          this.detailsEdited.set(false);
          if (mainImage) this.dropReplacements([mainImage.replacement.key]);
          // A saved new name is the product's name from now on (its tab in Edit Products, the messages).
          if (sentName && sentName !== product.PRODUCT_NAME) {
            name = sentName;
            this.product.update((current) => (current ? { ...current, PRODUCT_NAME: sentName } : current));
          }
        }
        return this.sendFiles(product.PRODUCT_ID, files).pipe(
          map((results) => this.finishUpdate(detailsMessage, results, outcome)),
        );
      }),
      catchError((error: unknown) => of(outcome('failed', this.editProductCatalog.getErrorMessage(error), false))),
      finalize(() => {
        this.isSubmitting.set(false);
        this.saveStage.set('idle');
        this.mediaProgress.set(null);
        this.busyMedia.set(new Set());
      }),
    );
  }

  /**
   * PUT products/update: the form's fields, the stored PRODUCT_VIDEO and PRODUCT_IMAGE (or the S3 key of the new file
   * picked for a PRODUCT_IMAGE without an image record, either login), and the Seller login's own SELLER_ID (none for
   * an Admin).
   */
  // CHANGED (new): the two logins' details updates, now one.
  private sendDetails(product: ProductDetails, mainImage?: PendingFile): Observable<string> {
    const stored = this.storedMedia();
    const payload: Omit<ProductUpdatePayload, 'CREATED_BY' | 'SELLER_ID'> = {
      PRODUCT_ID: product.PRODUCT_ID,
      ...this.createProductPayload({ videoPath: stored.video }),
      MINIMUM_ORDER_QUANTITY: this.valueFor('minimumOrderQuantity').trim()
        ? Number(this.valueFor('minimumOrderQuantity'))
        : null,
      MAXIMUM_ORDER_QUANTITY: this.valueFor('maximumOrderQuantity').trim()
        ? Number(this.valueFor('maximumOrderQuantity'))
        : null,
      PRODUCT_IMAGE: stored.image,
    };
    return this.sellerOnboarding.getSellerIdIfSeller().pipe(
      switchMap((sellerId) => {
        const image: Observable<string | null> = mainImage
          ? this.uploadProductImage(mainImage.replacement.file)
          : of(stored.image);
        return image.pipe(
          switchMap((imagePath) => {
            this.saveStage.set('saving');
            return this.editProductCatalog.updateProduct({
              ...payload,
              PRODUCT_IMAGE: imagePath,
              ...(sellerId !== undefined ? { SELLER_ID: sellerId } : {}),
            });
          }),
        );
      }),
    );
  }

  /**
   * Sends, in this order and each only when it has files: the picked images in one products/images/update (each ID
   * with its file, in the list's order), then the picked videos in one products/videos/update. Answers with each
   * request's result; a failed request does not stop the other.
   */
  // CHANGED (new)
  // CHANGED: one request per kind (it was one per file).
  // CHANGED: replacements only: no products/images|videos/insert (the backend has no such route).
  private sendFiles(productId: number, files: readonly PendingRecordFile[]): Observable<MediaRequestResult[]> {
    const requests = (['image', 'video'] as const).flatMap((kind): MediaRequest[] => {
      const replace = files.filter(({ replacement }) => replacement.kind === kind);
      return replace.length ? [{ kind, files: replace }] : [];
    });
    if (!requests.length) return of([]);
    return from(requests).pipe(
      concatMap((request) => {
        this.mediaProgress.set({ kind: request.kind, count: request.files.length });
        this.busyMedia.set(new Set(request.files.map(({ replacement }) => replacement.key)));
        return this.editProductCatalog.replaceProductMedia(
          request.kind, productId, request.files.map(({ mediaId, replacement }) => ({ mediaId, file: replacement.file })),
        ).pipe(
          map((message): MediaRequestResult => ({ ...request, ok: true, message })),
          catchError((error: unknown) => of<MediaRequestResult>({
            // CHANGED: the server's reply alone (the message around it says the files were not replaced).
            ...request, ok: false, message: this.mediaErrorMessage(error),
          })),
        );
      }),
      toArray(),
    );
  }

  /**
   * After the update: with no file sent, the success message (Update Product then opens the listing, as before).
   * Otherwise the sent files leave the list of picks, the ones whose request failed stay marked with its reason, and the
   * product's images and videos are read again (so the new files show where the screen stays: after a failure, and in
   * Edit Products; a successful Update Product opens the listing).
   */
  // CHANGED (new)
  // CHANGED: results per request (all images, all videos).
  // CHANGED: answers with the outcome; saveProduct shows it (Edit Products sums up every product's).
  private finishUpdate(
    detailsMessage: string | null,
    results: readonly MediaRequestResult[],
    outcome: (status: ProductUpdateOutcome['status'], message: string, filesSent: boolean) => ProductUpdateOutcome,
  ): ProductUpdateOutcome {
    if (!results.length) {
      this.saved.set(true);
      return outcome('updated', detailsMessage ?? 'Product updated successfully.', false);
    }
    const replaced = results.flatMap((result) => (result.ok ? result.files : []));
    const failed = results.filter((result) => !result.ok);
    this.dropReplacements(replaced.map(({ replacement }) => replacement.key));
    this.replacements.update((replacements) => {
      const next = new Map(replacements);
      for (const result of failed) {
        for (const { replacement } of result.files) {
          const current = next.get(replacement.key);
          if (current) next.set(replacement.key, { ...current, error: result.message });
        }
      }
      return next;
    });
    this.refreshMedia();

    const details = detailsMessage !== null ? `${sentence(detailsMessage)} ` : '';
    const done = replaced.length ? `${fileCount(replaced)} replaced` : '';
    if (!failed.length) {
      this.saved.set(true);
      return outcome(
        'updated',
        details
          ? `${details}${done}.`
          : results.length === 1 ? results[0].message : `${fileCount(replaced)} were replaced successfully.`,
        true,
      );
    }
    const notReplaced = `${fileCount(failed.flatMap((result) => result.files))} could not be replaced`;
    const reasons = failed.map((result) => `${filePlaces(result.kind, result.files)}: ${sentence(result.message)}`).join(' ');
    return outcome(
      'failed',
      `${details}${done ? `${done}. ` : ''}${notReplaced}. ${reasons} Update the product again to retry.`,
      true,
    );
  }

  /** The picked files in the lists' order (images, then videos), each with its place for the messages. */
  // CHANGED (new)
  private pendingFiles(): { mainImage?: PendingFile; files: PendingRecordFile[] } {
    const replacements = this.replacements();
    const pending = [
      ...this.savedImages().map((media, index) => ({ media, kind: 'image' as const, position: index + 1 })),
      ...this.savedVideos().map((media, index) => ({ media, kind: 'video' as const, position: index + 1 })),
    ].flatMap(({ media, kind, position }): PendingFile[] => {
      const replacement = replacements.get(this.mediaKey(kind, media));
      return replacement ? [{ replacement, position }] : [];
    });
    return {
      mainImage: pending.find(({ replacement }) => replacement.mediaId === null),
      files: pending.flatMap(({ replacement, position }) =>
        replacement.mediaId === null ? [] : [{ replacement, position, mediaId: replacement.mediaId }]),
    };
  }

  // CHANGED (new)
  private replacementCount(kind: ProductMediaKind): number {
    return [...this.replacements().values()].filter((replacement) => replacement.kind === kind).length;
  }

  /** Drops these picked files, releasing their previews. */
  // CHANGED (new)
  private dropReplacements(keys: readonly string[]): void {
    const replacements = this.replacements();
    const dropped = keys.filter((key) => replacements.has(key));
    if (!dropped.length) return;
    const next = new Map(replacements);
    for (const key of dropped) {
      URL.revokeObjectURL(next.get(key)!.preview);
      next.delete(key);
    }
    this.replacements.set(next);
  }

  // CHANGED (new)
  private clearReplacements(): void {
    this.dropReplacements([...this.replacements().keys()]);
  }

  protected override cancel(): void {
    void this.router.navigateByUrl('/admin/products/all');
  }

  private loadProduct(product: ProductDetails | null | undefined): void {
    // CHANGED: drops the files picked (and the items ticked) for the previous product.
    this.clearReplacements();
    this.selectedMedia.set(new Set());
    this.attemptedSave.set(false);
    this.saved.set(false);
    // CHANGED (new)
    this.detailsEdited.set(false);
    this.imageError.set('');
    this.videoError.set('');
    // CHANGED (new): the open confirmation and pending list read belong to the previous product.
    this.mediaToDelete.set(null);
    this.mediaDeleteError.set('');
    this.mediaRefresh.set('idle');
    this.mediaRefreshRequests.next(null);
    if (!product) {
      this.selectedProductCodes.next(undefined);
      this.values.set({});
      this.setSavedMedia(null);
      this.lookupPrefill.set(null);
      return;
    }
    this.values.set({
      productName: product.PRODUCT_NAME,
      sku: product.PRODUCT_CODE_SKU,
      category: '',
      subcategory: '',
      brand: '',
      description: product.PRODUCT_DESCRIPTION,
      hsnCode: product.HSN_CODE,
      taxRate: product.TAX_RATE,
      sellingPrice: product.SELLING_PRICE,
      mrp: product.PRICE,
      discount: product.DISCOUNT,
      stockQuantity: product.STOCK_QUANTITY,
      minimumOrderQuantity: product.MINIMUM_ORDER_QUANTITY,
      maximumOrderQuantity: product.MAXIMUM_ORDER_QUANTITY,
      weight: product.WEIGHT,
      length: product.LENGTH,
      width: product.WIDTH,
      height: product.HEIGHT,
    });
    this.lookupPrefill.set({
      category: product.CATEGORY_ID,
      subcategory: product.SUB_CATEGORY_ID,
      brand: product.BRAND_ID,
      taxRate: product.TAX_RATE,
    });
    this.lookupPrefillStage.set('category');
    this.taxRatePrefilled.set(false);
    this.hasVariants.set(product.HAS_VARIANTS ?? false);
    // CHANGED: every saved image and video (with its ID), for an Admin and a Seller login.
    this.setSavedMedia(product);
    this.selectedProductCodes.next(product);
    this.product.set(product);
  }

  /**
   * The saved images and videos and the stored PRODUCT_IMAGE / PRODUCT_VIDEO, from a products/get read. A picked file
   * whose image or video is no longer listed is dropped.
   */
  // CHANGED (new)
  // CHANGED: drops the picks of images and videos that are gone.
  private setSavedMedia(product: ProductDetails | null): void {
    const images = product?.IMAGE_RECORDS ?? [];
    const videos = product?.VIDEO_RECORDS ?? [];
    this.savedImages.set(images);
    this.savedVideos.set(videos);
    this.storedMedia.set({ image: product?.PRODUCT_IMAGE ?? null, video: product?.PRODUCT_VIDEO ?? null });
    this.imageDisplay.show(images);
    const listed = new Set([
      ...images.map((image) => this.mediaKey('image', image)),
      ...videos.map((video) => this.mediaKey('video', video)),
    ]);
    this.dropReplacements([...this.replacements().keys()].filter((key) => !listed.has(key)));
    // CHANGED (new): the ticks of images and videos that are gone.
    this.selectedMedia.update((selected) => new Set([...selected].filter((key) => listed.has(key))));
  }
}
