import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, input,
  signal, untracked, viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { EMPTY, Observable, Subject, catchError, finalize, forkJoin, of, switchMap, tap } from 'rxjs';
import { Button } from '@shared/components/button/button';
import { Card } from '@shared/components/card/card';
import { Dialog } from '@shared/components/dialog/dialog';
import { FileUpload } from '@shared/components/file-upload/file-upload';
import { Input } from '@shared/components/input/input';
import { Select } from '@shared/components/select/select';
import { Textarea } from '@shared/components/textarea/textarea';
import { LoadingSpinner } from '@shared/components/loading-spinner/loading-spinner';
import {
  ProductCatalogService, ProductDetails, ProductImageRecord, ProductLookupOption, ProductMediaFile, ProductMediaKind,
  ProductUpdatePayload, ProductVideoRecord,
} from '@core/services/product-catalog.service';
import { ProductImageDisplayService } from '@core/services/product-image-display.service';
import { isS3ImageKey } from '@core/services/s3-image.service';
import { ToastService } from '@core/services/toast.service';
import { AddProduct, REQUIRED_FIELDS } from '../add-product/add-product';

const DIMENSION_FIELDS = ['weight', 'length', 'width', 'height'] as const;

// CHANGED: one image (the product's saved image or a new pick that replaces it); was a gallery of up to 5.
interface GalleryImage {
  id: number;
  src: string;
  alt: string;
  /** Present only for a newly selected image (uploaded when the product is updated). */
  file?: File;
}

/** The product's saved image (PRODUCT_IMAGE) and the URL it is shown with. */
// CHANGED (new): an S3 key gets its URL from the S3 API, so it starts as 'loading'.
interface SavedImage {
  path: string;
  src: string | null;
  status: 'loading' | 'ready' | 'error';
}

const NEW_IMAGE_ID = 2;
const SAVED_IMAGE_ID = 1;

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
 * Edit Product screen. Reuses the Add Product form state, validation and
 * upload rules (inherited from AddProduct) and adds prefilling, an image
 * gallery and video replace/remove behaviour.
 *
 * CHANGED: an Admin login edits the product's several images and videos: each saved one is replaced or deleted on its
 * own (products/images|videos/update and /delete, at once). The details go to products/update (JSON, no files).
 * New media cannot be added to a saved product: the backend has no route for it (products/images/insert is a 404),
 * and products/insert would create a second product. A Seller login keeps the single image and video.
 */
@Component({
  selector: 'app-edit-product',
  imports: [Button, Card, Dialog, FileUpload, Input, LoadingSpinner, RouterLink, Select, Textarea],
  templateUrl: './edit-product.html',
  styleUrls: ['../add-product/add-product.scss', './edit-product.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // CHANGED (new): the URLs of the Admin's saved images (S3 keys are signed, the others shown as they are).
  providers: [ProductImageDisplayService],
})
export class EditProduct extends AddProduct {
  protected override readonly loadDropdownLookups = true;

  /** Bound from the `:id` route param (withComponentInputBinding). */
  readonly id = input.required<string>();

  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly editProductCatalog = inject(ProductCatalogService);
  private readonly editToast = inject(ToastService);
  // CHANGED (new)
  protected readonly imageDisplay = inject(ProductImageDisplayService);
  private readonly selectedProductIds = new Subject<string>();
  // CHANGED (new): S3 key of the loaded product's image, or null to stop loading a previous one.
  private readonly savedImageKeys = new Subject<string | null>();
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
  // CHANGED (new)
  protected readonly savedImage = signal<SavedImage | null>(null);
  private readonly savedImageRemoved = signal(false);
  /** True when the update will send an image: a new pick, or the saved image the user kept. */
  protected readonly hasProductImage = computed(
    () => !!this.selectedImage() || (!!this.savedImage() && !this.savedImageRemoved()),
  );

  // ---- Admin: the product's saved images and videos ----
  /** The product's own saved images (never a variant's), in the API's order; the first is the one shown large. */
  // CHANGED (new)
  protected readonly savedImages = signal<ProductImageRecord[]>([]);
  // CHANGED (new)
  protected readonly savedVideos = signal<ProductVideoRecord[]>([]);
  /** PRODUCT_IMAGE / PRODUCT_VIDEO as last read: the Admin's update sends them back unchanged. */
  // CHANGED (new)
  private readonly storedMedia = signal<{ image: string | null; video: string | null }>({ image: null, video: null });
  /** Reading the saved images and videos again after one was replaced or deleted. */
  // CHANGED (new)
  protected readonly mediaRefresh = signal<'idle' | 'loading' | 'error'>('idle');
  private readonly mediaRefreshRequests = new Subject<number | null>();
  /** "image:3" / "video:5" while that saved file is being replaced or deleted. */
  // CHANGED (new)
  protected readonly busyMedia = signal<string | null>(null);
  // CHANGED (new)
  protected readonly mediaToDelete = signal<MediaDeleteTarget | null>(null);
  protected readonly mediaDeleteError = signal('');
  private readonly mediaDeleteDialog = viewChild<ElementRef<HTMLElement>>('mediaDeleteDialog');
  /** True while a save, a replace / delete or a refresh runs: the media actions and the update wait. */
  // CHANGED (new)
  protected readonly mediaLocked = computed(
    () => this.isSubmitting() || this.busyMedia() !== null || this.mediaRefresh() === 'loading',
  );
  /**
   * The product's only image is not deleted (Replace changes it): no route adds an image to a saved product, so a
   * product left without one could not get another here.
   */
  // CHANGED (new)
  protected readonly canDeleteImage = computed(() => this.savedImages().length > 1);
  /** The Update button's text: what the update waits for. */
  // CHANGED (new): was in the template (the Seller's labels are unchanged).
  protected readonly updateLabel = computed(() => {
    if (!this.isSubmitting()) return 'Update Product';
    return !this.multipleMedia() && this.saveStage() === 'uploading' ? 'Uploading image…' : 'Updating…';
  });

  /** The image shown: the new pick's preview, otherwise the saved image once its URL is known. */
  // CHANGED: derived from the selected file and the saved image (was a list the screen added to).
  // CHANGED: an Admin sees the first saved image.
  protected readonly gallery = computed<GalleryImage[]>(() => {
    if (this.multipleMedia()) return this.adminGallery();
    const file = this.selectedImage();
    const preview = this.imagePreview();
    if (file && preview) return [{ id: NEW_IMAGE_ID, src: preview, alt: file.name, file }];
    const saved = this.savedImage();
    if (!saved?.src || this.savedImageRemoved()) return [];
    return [{ id: SAVED_IMAGE_ID, src: saved.src, alt: this.product()?.PRODUCT_NAME ?? '' }];
  });
  protected readonly activeImage = computed(() => this.gallery()[0] ?? null);
  /** What the large image shows when there is no image to show: its loading or error note, or "No image". */
  // CHANGED (new): the Seller's conditions moved here from the template, unchanged.
  protected readonly galleryStatus = computed<'loading' | 'error' | 'empty'>(() => {
    if (this.multipleMedia()) {
      const first = this.savedImages()[0];
      if (!first) return 'empty';
      return this.imageDisplay.loading(first) ? 'loading' : 'error';
    }
    if (!this.hasProductImage()) return 'empty';
    const status = this.savedImage()?.status;
    return status === 'loading' ? 'loading' : status === 'error' ? 'error' : 'empty';
  });
  /** True while the Seller's new image shown large is being uploaded (it is dimmed). */
  // CHANGED (new)
  protected readonly galleryUploading = computed(() => !this.multipleMedia() && this.saveStage() === 'uploading');
  protected readonly videoRemoved = signal(false);
  protected readonly existingVideoUrl = signal<string | null>(null);
  protected readonly hasVideo = computed(() => !!this.productVideo() || (!!this.existingVideoUrl() && !this.videoRemoved()));
  protected readonly videoLabel = computed(() => this.productVideo()?.name ?? this.product()?.PRODUCT_VIDEO ?? 'Current product video');
  protected readonly dimensionFields = DIMENSION_FIELDS;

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
    // CHANGED (new): the saved image's URL from the S3 API (cached by S3ImageService). switchMap drops the
    // result for a product the screen no longer shows.
    this.savedImageKeys.pipe(
      switchMap((imageKey) => !imageKey ? EMPTY : this.s3Images.imageUrl(imageKey).pipe(
        tap((src) => this.updateSavedImage(imageKey, { src, status: 'ready' })),
        catchError(() => {
          this.updateSavedImage(imageKey, { src: null, status: 'error' });
          return EMPTY;
        }),
      )),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe();
    // CHANGED (new): the Admin's saved images and videos read again (products/get, the product's own IMAGES / VIDEOS:
    // there is no separate list API). The form's fields are not touched. switchMap keeps only the latest read.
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
    effect(() => this.applyLookupPrefill());
    effect(() => {
      const productId = this.id();
      untracked(() => this.selectedProductIds.next(productId));
    });
  }

  protected setVariants(event: Event): void {
    const control = event.target;
    if (control instanceof HTMLInputElement) {
      this.hasVariants.set(control.checked);
      this.saved.set(false);
    }
  }

  // CHANGED: one file; a new pick replaces the shown image (validation and preview come from AddProduct).
  protected onImagesPicked(event: Event): void {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    const file = input.files?.[0];
    input.value = '';
    if (file) this.addProductImage(file);
  }

  /** Discards a new pick (the saved image shows again), or removes the saved image. */
  // CHANGED: no argument; there is only one image.
  protected removeImage(): void {
    if (this.isSubmitting()) return;
    if (this.selectedImage()) this.clearProductImage();
    else this.savedImageRemoved.set(true);
    this.imageError.set('');
    this.saved.set(false);
  }

  /** An image that cannot be displayed: the new pick is rejected; the saved image is kept but marked unavailable. */
  // CHANGED (new)
  // CHANGED: an Admin's saved image gets one fresh URL (ProductImageDisplayService).
  protected galleryImageFailed(image: GalleryImage): void {
    if (this.multipleMedia()) {
      const first = this.savedImages()[0];
      if (first) this.imageDisplay.failed(first, image.src);
      return;
    }
    if (image.file) {
      this.previewFailed();
      return;
    }
    const saved = this.savedImage();
    if (saved) this.updateSavedImage(saved.path, { src: null, status: 'error' });
  }

  private updateSavedImage(path: string, changes: Pick<SavedImage, 'src' | 'status'>): void {
    this.savedImage.update((image) => image?.path === path ? { ...image, ...changes } : image);
  }

  protected onVideoPicked(event: Event): void {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.setProductVideo(file);
    if (!this.videoError()) this.videoRemoved.set(false);
  }

  protected removeVideo(): void {
    this.productVideo.set(null);
    this.videoError.set('');
    this.videoRemoved.set(true);
    this.saved.set(false);
  }

  protected override setProductVideo(file: File): void {
    super.setProductVideo(file);
    if (this.productVideo() === file) this.videoRemoved.set(false);
  }

  // ---- Admin: replace / delete one saved image or video ----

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

  /**
   * Replaces one saved image or video with the file just picked (the same rules as a new file): products/images/update
   * or products/videos/update with its PRODUCT_IMAGE_ID / PRODUCT_VIDEO_ID, at once. Then the list is read again. The
   * product's other files, its details and its variants' images are not sent.
   */
  // CHANGED (new)
  protected replaceSavedMedia(kind: ProductMediaKind, media: ProductImageRecord | ProductVideoRecord, event: Event): void {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    const file = input.files?.[0];
    input.value = '';
    const product = this.product();
    if (!file || !product || media.id === null || this.mediaLocked()) return;
    const reason = kind === 'image' ? this.productImageError(file) : this.productVideoError(file);
    if (reason) {
      this.editToast.showError(`${file.name}: ${reason}`);
      return;
    }
    this.runMediaAction(kind, media.id, 'replaced',
      this.editProductCatalog.replaceProductMedia(kind, product.PRODUCT_ID, media.id, file));
  }

  /** Opens the confirmation for deleting one saved image or video (nothing is sent yet). */
  // CHANGED (new)
  // CHANGED: not the product's only image (see canDeleteImage).
  protected askDeleteMedia(kind: ProductMediaKind, media: ProductImageRecord | ProductVideoRecord, index: number): void {
    if (media.id === null || this.mediaLocked() || (kind === 'image' && !this.canDeleteImage())) return;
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
    if (this.busyMedia()) return;
    this.mediaToDelete.set(null);
    this.mediaDeleteError.set('');
  }

  /**
   * Deletes the confirmed image or video only: products/images/delete `{ PRODUCT_ID, PRODUCT_IMAGE_ID }` or
   * products/videos/delete `{ PRODUCT_ID, PRODUCT_VIDEO_ID }`. It leaves the list at once, then the list is read again.
   * A failure keeps the confirmation open with the reason.
   */
  // CHANGED (new)
  protected confirmDeleteMedia(): void {
    const target = this.mediaToDelete();
    const product = this.product();
    if (!target || !product || this.busyMedia()) return;
    this.mediaDeleteError.set('');
    this.runMediaAction(target.kind, target.id, 'deleted',
      this.editProductCatalog.deleteProductMedia(target.kind, product.PRODUCT_ID, target.id), () => {
        this.mediaToDelete.set(null);
        if (target.kind === 'image') this.savedImages.update((images) => images.filter((image) => image.id !== target.id));
        else this.savedVideos.update((videos) => videos.filter((video) => video.id !== target.id));
      });
  }

  /** Reads the saved images and videos again (also the Retry of a failed read). */
  // CHANGED (new)
  protected refreshMedia(): void {
    const product = this.product();
    if (!product) return;
    this.mediaRefresh.set('loading');
    this.mediaRefreshRequests.next(product.PRODUCT_ID);
  }

  private runMediaAction(
    kind: ProductMediaKind,
    id: number,
    action: 'replaced' | 'deleted',
    request: Observable<string>,
    done?: () => void,
  ): void {
    this.busyMedia.set(`${kind}:${id}`);
    request.pipe(
      tap((message) => {
        this.editToast.showSuccess(message);
        done?.();
        this.refreshMedia();
      }),
      catchError((error: unknown) => {
        const message = this.mediaErrorMessage(error, `The ${kind} could not be ${action}.`);
        this.editToast.showError(message);
        if (this.mediaToDelete()) this.mediaDeleteError.set(message);
        return EMPTY;
      }),
      finalize(() => this.busyMedia.set(null)),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe();
  }

  /** A failed media request in words: a too large file and an HTML error page (e.g. a missing route) get their own. */
  // CHANGED (new)
  private mediaErrorMessage(error: unknown, failed: string): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 413) {
        return `${failed} The files are larger than the server accepts. Choose smaller files and try again.`;
      }
      if (typeof error.error === 'string' && /^\s*</.test(error.error)) return `${failed} (HTTP ${error.status})`;
    }
    return this.editProductCatalog.getErrorMessage(error);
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
    if (!value) {
      return name === 'weight' || name === 'length' ? 'This field is required.' : null;
    }
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? null : 'Enter a value greater than 0.';
  }

  protected override updateCategory(event: Event): void {
    this.lookupPrefillStage.set('done');
    this.lookupPrefill.set(null);
    super.updateCategory(event);
  }

  protected override updateSubcategory(event: Event): void {
    this.lookupPrefillStage.set('done');
    this.lookupPrefill.set(null);
    super.updateSubcategory(event);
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

  protected override saveProduct(): void {
    if (this.isSubmitting()) return;
    // CHANGED (new): an Admin's update is the details only (see updateAdminProduct).
    if (this.multipleMedia()) {
      this.updateAdminProduct();
      return;
    }
    this.attemptedSave.set(true);
    const fields = [...REQUIRED_FIELDS, 'discount', ...DIMENSION_FIELDS];
    if (fields.some((field) => this.fieldError(field) !== null) || !this.hasProductImage()) return;
    const product = this.product();
    if (!product) return;

    // CHANGED: a new image is uploaded to S3 and its key is sent; otherwise the saved PRODUCT_IMAGE is kept
    // exactly as stored. (A new image used to be sent as a made-up "uploads/products/<file name>" path.)
    const newImage = this.selectedImage();
    const savedImagePath = this.savedImageRemoved() ? null : this.savedImage()?.path ?? null;
    if (!newImage && !savedImagePath) {
      this.imageError.set('Please select a product image.');
      return;
    }

    const newVideo = this.productVideo();
    const videoName = newVideo?.name.split(/[\\/]/).pop() ?? newVideo?.name;
    const videoPath = videoName
      ? `uploads/videos/${videoName}`
      : this.videoRemoved()
        ? null
        : product.PRODUCT_VIDEO;
    const payload: Omit<ProductUpdatePayload, 'CREATED_BY' | 'SELLER_ID'> = {
      PRODUCT_ID: product.PRODUCT_ID,
      ...this.createProductPayload({ imagePath: savedImagePath ?? '', videoPath }),
    };

    this.isSubmitting.set(true);
    // CHANGED: a Seller sends their own SELLER_ID; an Admin's request has no SELLER_ID (it used to send 1).
    this.sellerOnboarding.getSellerIdIfSeller().pipe(
      switchMap((sellerId) =>
        (newImage ? this.uploadProductImage(newImage) : of(payload.PRODUCT_IMAGE)).pipe(
          switchMap((imagePath) => {
            this.saveStage.set('saving');
            return this.editProductCatalog.updateProduct({
              ...payload,
              PRODUCT_IMAGE: imagePath,
              ...(sellerId !== undefined ? { SELLER_ID: sellerId } : {}),
            });
          }),
        ),
      ),
      tap((message) => {
        this.saved.set(true);
        this.editToast.showSuccess(message);
        void this.router.navigateByUrl('/admin/products/all');
      }),
      catchError((error: unknown) => {
        this.editToast.showError(this.editProductCatalog.getErrorMessage(error));
        return EMPTY;
      }),
      finalize(() => {
        this.isSubmitting.set(false);
        this.saveStage.set('idle');
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe();
  }

  /**
   * The Admin's update: PUT products/update only (JSON, no files): PRODUCT_ID, every form field, the stored
   * PRODUCT_IMAGE / PRODUCT_VIDEO unchanged, CREATED_BY (the logged-in user, added by the service) and no SELLER_ID.
   * Never products/insert (that creates a product). Images and videos are changed on their own (Replace / Delete).
   * Then the listing opens again (it reads the products again).
   */
  // CHANGED (new)
  // CHANGED: the details only. It used to upload new images and videos after it (products/images|videos/insert,
  // which dev does not have).
  private updateAdminProduct(): void {
    if (this.mediaLocked()) return;
    this.attemptedSave.set(true);
    const fields = [...REQUIRED_FIELDS, 'discount', ...DIMENSION_FIELDS];
    if (fields.some((field) => this.fieldError(field) !== null)) return;
    const product = this.product();
    if (!product) return;
    const stored = this.storedMedia();
    const payload: Omit<ProductUpdatePayload, 'CREATED_BY' | 'SELLER_ID'> = {
      PRODUCT_ID: product.PRODUCT_ID,
      ...this.createProductPayload({ videoPath: stored.video }),
      PRODUCT_IMAGE: stored.image,
    };

    this.isSubmitting.set(true);
    this.saveStage.set('saving');
    this.editProductCatalog.updateProduct(payload).pipe(
      tap((message) => {
        this.saved.set(true);
        this.editToast.showSuccess(message);
        void this.router.navigateByUrl('/admin/products/all');
      }),
      catchError((error: unknown) => {
        this.editToast.showError(this.editProductCatalog.getErrorMessage(error));
        return EMPTY;
      }),
      finalize(() => {
        this.isSubmitting.set(false);
        this.saveStage.set('idle');
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe();
  }

  protected override cancel(): void {
    void this.router.navigateByUrl('/admin/products/all');
  }

  private loadProduct(product: ProductDetails | null | undefined): void {
    // CHANGED: also releases a new pick's preview and resets the saved image.
    this.clearProductImage();
    this.savedImageRemoved.set(false);
    this.productVideo.set(null);
    this.videoRemoved.set(false);
    this.existingVideoUrl.set(null);
    this.attemptedSave.set(false);
    this.saved.set(false);
    this.imageError.set('');
    this.videoError.set('');
    // CHANGED (new): the Admin's open confirmation and pending list read belong to the previous product.
    this.mediaToDelete.set(null);
    this.mediaDeleteError.set('');
    this.mediaRefresh.set('idle');
    this.mediaRefreshRequests.next(null);
    if (!product) {
      this.selectedProductCodes.next(undefined);
      this.values.set({});
      this.setSavedImage(null);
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
    // CHANGED: an Admin sees every saved image and video (with its ID); a Seller the one image and video as before.
    if (this.multipleMedia()) {
      this.setSavedImage(null);
      this.setSavedMedia(product);
    } else {
      // CHANGED: a product added with several images and videos is shown from its IMAGES / VIDEOS URLs.
      this.setSavedImage(product.PRODUCT_IMAGE, product.IMAGES);
      this.existingVideoUrl.set(this.savedVideoUrl(product.PRODUCT_VIDEO, product.VIDEOS));
      this.setSavedMedia(null);
    }
    this.selectedProductCodes.next(product);
    this.product.set(product);
  }

  /** The Admin's saved images and videos and the stored PRODUCT_IMAGE / PRODUCT_VIDEO, from a products/get read. */
  // CHANGED (new)
  private setSavedMedia(product: ProductDetails | null): void {
    this.savedImages.set(product?.IMAGE_RECORDS ?? []);
    this.savedVideos.set(product?.VIDEO_RECORDS ?? []);
    this.storedMedia.set({ image: product?.PRODUCT_IMAGE ?? null, video: product?.PRODUCT_VIDEO ?? null });
    this.imageDisplay.show(this.savedImages());
  }

  /**
   * An S3 key is shown once the S3 API returns its URL. Any other saved path is shown with its IMAGES URL when the
   * product has one for it, else as before. A product without a PRODUCT_IMAGE but with IMAGES (added with several
   * images) shows its first image, and that image's path is what the update keeps.
   */
  // CHANGED (new)
  // CHANGED: `images` (products/get IMAGES).
  private setSavedImage(path: string | null, images: readonly ProductMediaFile[] = []): void {
    const value = path?.trim() ?? '';
    const isS3Key = isS3ImageKey(value);
    const first = images[0];
    const stored = images.find((image) => image.path === value);
    this.savedImage.set(!value
      ? first ? { path: first.path, src: first.url, status: 'ready' } : null
      : isS3Key
        ? { path: value, src: null, status: 'loading' }
        : { path: value, src: stored?.url ?? this.mediaUrl(value), status: 'ready' });
    this.savedImageKeys.next(isS3Key ? value : null);
  }

  /** The saved video's URL: its VIDEOS URL when the product has one for it (or has no PRODUCT_VIDEO), else its path. */
  // CHANGED (new)
  private savedVideoUrl(path: string | null, videos: readonly ProductMediaFile[] = []): string | null {
    const value = path?.trim() ?? '';
    if (!value) return videos[0]?.url ?? null;
    return videos.find((video) => video.path === value)?.url ?? this.mediaUrl(value);
  }

  private mediaUrl(path: string | null): string | null {
    const value = path?.trim();
    if (!value) return null;
    if (/^(?:https?:|blob:|data:)/i.test(value)) return value;
    return `/${value.replace(/^\/+/, '')}`;
  }

  /** The Admin's first saved image (shown large); nothing while it loads or when it failed. */
  // CHANGED (new)
  private adminGallery(): GalleryImage[] {
    const first = this.savedImages()[0];
    const src = first ? this.imageDisplay.src(first) : null;
    return src ? [{ id: SAVED_IMAGE_ID, src, alt: this.product()?.PRODUCT_NAME ?? '' }] : [];
  }
}
