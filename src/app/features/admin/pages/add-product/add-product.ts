import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, WritableSignal, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { EMPTY, Observable, Subscription, catchError, finalize, of, switchMap, tap, throwError } from 'rxjs';
import { APP_ROUTES } from '@core/constants/app-routes';
import { AuthService } from '@core/services/auth.service';
import { MasterDataKind, onMasterDataChange } from '@core/services/master-data-sync.service';
import { Button } from '@shared/components/button/button';
import { Card } from '@shared/components/card/card';
import { FileUpload } from '@shared/components/file-upload/file-upload';
import { Input } from '@shared/components/input/input';
import { Select } from '@shared/components/select/select';
import { Textarea } from '@shared/components/textarea/textarea';
import {
  ProductCatalogService, ProductFormFields, ProductInsertPayload, ProductInsertResult, ProductLookupOption,
  ProductMediaKind,
} from '@core/services/product-catalog.service';
import { PRODUCT_IMAGE_FOLDER, S3FileUpload, S3ImageService } from '@core/services/s3-image.service';
import { ToastService } from '@core/services/toast.service';
import { SellerOnboardingService } from '@features/seller/services/seller-onboarding.service';

export const REQUIRED_FIELDS = [
  'productName', 'sku', 'category', 'subcategory', 'brand', 'description', 'hsnCode', 'taxRate',
  'sellingPrice', 'mrp', 'stockQuantity', 'minimumOrderQuantity', 'maximumOrderQuantity',
] as const;
const ADD_PRODUCT_REQUIRED_FIELDS = REQUIRED_FIELDS.filter((field) => field !== 'sku');
// CHANGED: PRODUCT_SELLER_ID (1, sent by an Admin) removed; only a Seller's request has a SELLER_ID.
// CHANGED (new): product image rules (the types and size limit are unchanged).
export const PRODUCT_IMAGE_TYPES = 'image/png,image/jpeg,image/webp';
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
// CHANGED (new): the product video rules (the same types and size limit setProductVideo checks).
export const PRODUCT_VIDEO_TYPES = 'video/mp4,video/quicktime';
const MAX_VIDEO_BYTES = 20 * 1024 * 1024;
/** Most images and videos one product takes on the Admin Add Product screen. */
// CHANGED (new)
export const MAX_PRODUCT_IMAGES = 10;
export const MAX_PRODUCT_VIDEOS = 5;

/** An image or video picked on the Admin Add Product screen: the file and the object URL it is previewed with. */
// CHANGED (new)
export interface ProductMediaSelection {
  id: number;
  file: File;
  preview: string;
  sizeLabel: string;
  /** A video the browser cannot play: its file name is shown instead of a preview. */
  previewFailed?: boolean;
}

type ProductLookupName = 'category' | 'brand' | 'taxRate' | 'subcategory';
type ProductLookupStatus = 'loading' | 'success' | 'error';
/** Which request a save is waiting for (the button label follows it). */
// CHANGED (new)
export type ProductSaveStage = 'idle' | 'uploading' | 'saving';

// CHANGED (new): "245 KB" / "1.2 MB" for the selected image.
function fileSizeLabel(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface ProductLookupState {
  status: ProductLookupStatus;
  options: ProductLookupOption[];
  error: string | null;
}

@Component({
  selector: 'app-add-product',
  imports: [Button, Card, FileUpload, Input, Select, Textarea],
  templateUrl: './add-product.html',
  styleUrl: './add-product.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AddProduct implements OnInit {
  private readonly productCatalog = inject(ProductCatalogService);
  protected readonly sellerOnboarding = inject(SellerOnboardingService);
  // CHANGED (new): uploads the product image to S3 before the product is saved.
  protected readonly s3Images = inject(S3ImageService);
  private readonly toast = inject(ToastService);
  private readonly addProductRouter = inject(Router);
  private readonly dropdownDestroyRef = inject(DestroyRef);
  // CHANGED (new): tells an Admin login (several images and videos, sent as files) from a Seller login.
  private readonly addProductAuth = inject(AuthService);
  private subcategoryRequest?: Subscription;
  private brandRequest?: Subscription;
  /**
   * The image uploads of this form ("products/<unique file name>"): the name is fixed when the image is selected,
   * and retrying a failed save does not upload the same file again.
   */
  // CHANGED: the shared S3FileUpload (this form used to keep its own file names and last upload).
  private readonly imageUpload = new S3FileUpload(this.s3Images, PRODUCT_IMAGE_FOLDER);
  protected readonly loadDropdownLookups: boolean = true;
  protected readonly values = signal<Record<string, string>>({});
  protected readonly attemptedSave = signal(false);
  protected readonly saved = signal(false);
  protected readonly isSubmitting = signal(false);
  // CHANGED (new)
  protected readonly saveStage = signal<ProductSaveStage>('idle');
  protected readonly hasVariants = signal(false);
  // CHANGED: holds at most one image (the products API stores a single PRODUCT_IMAGE); a new pick replaces it.
  protected readonly productImages = signal<File[]>([]);
  // CHANGED (new): object URL of the selected image, shown before it is uploaded.
  protected readonly imagePreview = signal<string | null>(null);
  protected readonly selectedImage = computed(() => this.productImages()[0] ?? null);
  protected readonly selectedImageSize = computed(() => {
    const image = this.selectedImage();
    return image ? fileSizeLabel(image.size) : '';
  });
  protected readonly imageTypes = PRODUCT_IMAGE_TYPES;
  protected readonly productVideo = signal<File | null>(null);
  protected readonly imageError = signal('');
  protected readonly videoError = signal('');
  /**
   * An Admin login adds several images and videos, sent as files with the product (multipart products/insert, as in
   * the working Postman request; the backend uploads them to S3 and records them), with no SELLER_ID. A Seller login
   * keeps the single image uploaded to S3 first and the JSON insert with its SELLER_ID.
   */
  // CHANGED (new)
  protected readonly multipleMedia = computed(
    () => this.addProductAuth.user()
  );
  // CHANGED (new): the Admin's picked images and videos, in the order they were added (and are sent).
  protected readonly mediaImages = signal<ProductMediaSelection[]>([]);
  protected readonly mediaVideos = signal<ProductMediaSelection[]>([]);
  /**
   * The Admin's last added product as products/insert answered: its SKU and the image and video records the backend
   * stored (with their URLs), shown under the form.
   */
  // CHANGED (new)
  protected readonly insertResult = signal<ProductInsertResult | null>(null);
  protected readonly videoTypes = PRODUCT_VIDEO_TYPES;
  protected readonly maxImages = MAX_PRODUCT_IMAGES;
  protected readonly maxVideos = MAX_PRODUCT_VIDEOS;
  /** "3 images and 2 videos", for the upload status. */
  // CHANGED (new)
  protected readonly mediaSummary = computed(() => {
    const count = (total: number, noun: string) => `${total} ${noun}${total === 1 ? '' : 's'}`;
    const videos = this.mediaVideos().length;
    return count(this.mediaImages().length, 'image') + (videos ? ` and ${count(videos, 'video')}` : '');
  });
  /** The Save button's text: what the save is waiting for. */
  // CHANGED (new): the Seller's labels are unchanged; the Admin's one request sends the files and saves the product.
  protected readonly saveLabel = computed(() => {
    if (!this.isSubmitting()) return 'Save Product';
    if (this.saveStage() !== 'uploading') return 'Saving…';
    return this.multipleMedia() ? 'Uploading media…' : 'Uploading image…';
  });
  private nextMediaId = 1;
  /** Kinds whose file picker is adding its files now: their rejections are listed together. */
  private readonly openPicks = new Set<ProductMediaKind>();
  protected readonly categoryLookup = signal<ProductLookupState>({
    status: 'loading',
    options: [],
    error: null,
  });
  protected readonly brandLookup = signal<ProductLookupState>({
    status: 'success',
    options: [],
    error: null,
  });
  protected readonly taxRateLookup = signal<ProductLookupState>({
    status: 'loading',
    options: [],
    error: null,
  });
  protected readonly subcategoryLookup = signal<ProductLookupState>({
    status: 'success', options: [], error: null,
  });

  // Retained for the existing Edit Product screen, which reuses this component's validation.
  protected readonly categories = ['Electronics', 'Fashion', 'Home & Living', 'Beauty & Personal Care'];
  protected readonly subCategories = ['Mobile Phones', 'Laptops', 'Accessories', 'Wearables', 'Audio'];
  protected readonly brands = ['MileX', 'Samsung', 'Apple', 'Other'];
  protected readonly taxRates = ['0%', '5%', '12%', '18%', '28%'];

  constructor() {
    // CHANGED (new): releases the previews' object URLs when the screen closes.
    this.dropdownDestroyRef.onDestroy(() => {
      this.setImagePreview(null);
      this.clearMedia();
    });
    // CHANGED (new): another tab added, changed or deleted a category, subcategory, brand or tax rate.
    onMasterDataChange(['categories', 'subcategories', 'brands', 'taxRates'], (changed) => this.refreshLookups(changed));
  }

  /**
   * Master data changed in another tab: the form's lists it touches are read again quietly (the options on screen stay
   * usable meanwhile, and the values chosen stay): the categories, the chosen category's subcategories, the chosen
   * subcategory's brands, the tax rates. A list not shown yet is read when it is needed, as before.
   */
  // CHANGED (new)
  private refreshLookups(changed: ReadonlySet<MasterDataKind>): void {
    if (!this.loadDropdownLookups) return;
    const categoryId = this.valueFor('category');
    const subcategoryId = this.valueFor('subcategory');
    const quiet = { quiet: true };
    if (changed.has('categories')) this.loadLookup('category', undefined, undefined, quiet);
    if (categoryId && (changed.has('categories') || changed.has('subcategories'))) {
      this.loadLookup('subcategory', categoryId, undefined, quiet);
    }
    if (categoryId && subcategoryId && changed.has('brands')) this.loadLookup('brand', categoryId, subcategoryId, quiet);
    if (changed.has('taxRates')) this.loadLookup('taxRate', undefined, undefined, quiet);
  }

  ngOnInit(): void {
    if (!this.loadDropdownLookups) return;
    this.loadLookup('category');
    this.loadLookup('taxRate');
  }

  protected valueFor(name: string): string {
    return this.values()[name] ?? '';
  }

  protected updateValue(name: string, event: Event): void {
    const control = event.target;
    if (!(control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement)) return;
    this.values.update((values) => ({ ...values, [name]: control.value }));
    this.saved.set(false);
  }

  protected updateSubcategory(event: Event): void {
    const control = event.target;
    if (!(control instanceof HTMLSelectElement)) return;
    const subcategoryId = control.value;
    this.brandRequest?.unsubscribe();
    this.brandRequest = undefined;
    this.values.update((values) => ({ ...values, subcategory: subcategoryId, brand: '' }));
    this.saved.set(false);
    const categoryId = this.valueFor('category');
    this.brandLookup.set({
      status: categoryId && subcategoryId ? 'loading' : 'success', options: [], error: null,
    });
    if (categoryId && subcategoryId) this.loadLookup('brand', categoryId, subcategoryId);
  }

  protected updateCategory(event: Event): void {
    const control = event.target;
    if (!(control instanceof HTMLSelectElement)) return;
    const categoryId = control.value;
    this.subcategoryRequest?.unsubscribe();
    this.subcategoryRequest = undefined;
    this.brandRequest?.unsubscribe();
    this.brandRequest = undefined;
    this.values.update((values) => ({ ...values, category: categoryId, subcategory: '', brand: '' }));
    this.saved.set(false);
    this.subcategoryLookup.set({
      status: categoryId ? 'loading' : 'success', options: [], error: null,
    });
    this.brandLookup.set({ status: 'success', options: [], error: null });
    if (categoryId) this.loadLookup('subcategory', categoryId);
  }

  protected fieldError(name: string): string | null {
    if (!this.attemptedSave()) return null;
    const value = this.valueFor(name).trim();
    const requiredFields: readonly string[] = this.loadDropdownLookups
      ? ADD_PRODUCT_REQUIRED_FIELDS
      : REQUIRED_FIELDS;
    const required = requiredFields.includes(name);
    if (!value) return required ? 'This field is required.' : null;

    const number = Number(value);
    const validNumber = Number.isFinite(number);

    switch (name) {
      case 'category':
        return this.loadDropdownLookups
          ? this.validLookupId(this.categoryLookup().options, value)
          : null;
      case 'brand':
        return this.loadDropdownLookups
          ? this.validLookupId(this.brandLookup().options, value)
          : null;
      case 'subcategory':
        return this.loadDropdownLookups
          ? this.validLookupId(this.subcategoryLookup().options, value)
          : null;
      case 'hsnCode':
        return /^(?:\d{4}|\d{6}|\d{8})$/.test(value)
          ? null
          : 'Enter a valid 4, 6, or 8 digit HSN code.';
      case 'taxRate':
        return this.loadDropdownLookups
          ? this.taxRateLookup().options.some((option) => option.id === value)
            ? null
            : 'Please select a valid tax rate.'
          : this.taxRates.includes(value) ? null : 'Please select a valid tax rate.';
      case 'sellingPrice':
        if (!validNumber || number <= 0) return 'Enter a valid selling price greater than 0.';
        return this.isValidPositiveNumber(this.valueFor('mrp')) && number > Number(this.valueFor('mrp'))
          ? 'Selling price cannot exceed MRP.'
          : null;
      case 'mrp':
        if (!validNumber || number <= 0) return 'Enter a valid MRP greater than 0.';
        return this.isValidPositiveNumber(this.valueFor('sellingPrice')) && number < Number(this.valueFor('sellingPrice'))
          ? 'MRP must be greater than or equal to the selling price.'
          : null;
      case 'discount':
        return validNumber && number >= 0
          ? null
          : 'Enter a valid discount amount of 0 or more.';
      case 'weight':
      case 'length':
      case 'width':
      case 'height':
        return value && (!validNumber || number < 0)
          ? 'Enter a valid dimension of 0 or more.'
          : null;
      case 'stockQuantity':
        return validNumber && Number.isInteger(number) && number >= 0
          ? null
          : 'Enter a whole stock quantity of 0 or more.';
      case 'minimumOrderQuantity':
        return validNumber && Number.isInteger(number) && number >= 1
          ? null
          : 'Enter a whole minimum order quantity of at least 1.';
      case 'maximumOrderQuantity': {
        if (!validNumber || !Number.isInteger(number) || number < 1) {
          return 'Enter a whole maximum order quantity of at least 1.';
        }
        const minimum = Number(this.valueFor('minimumOrderQuantity'));
        return Number.isInteger(minimum) && minimum > 0 && number < minimum
          ? 'Maximum order quantity must be at least the minimum order quantity.'
          : null;
      }
      default:
        return null;
    }
  }

  private isValidPositiveNumber(value: string): boolean {
    const number = Number(value);
    return value.trim() !== '' && Number.isFinite(number) && number > 0;
  }

  protected selectedFileName(file: File | null): string {
    return file?.name ?? '';
  }

  protected lookupDisabled(state: ProductLookupState): boolean {
    return state.status !== 'success' || state.options.length === 0;
  }

  protected retryLookup(name: ProductLookupName): void {
    if (name === 'subcategory') {
      const categoryId = this.valueFor('category');
      if (categoryId) this.loadLookup(name, categoryId);
      return;
    }
    if (name === 'brand') {
      const categoryId = this.valueFor('category');
      const subcategoryId = this.valueFor('subcategory');
      if (categoryId && subcategoryId) this.loadLookup(name, categoryId, subcategoryId);
      return;
    }
    this.loadLookup(name);
  }

  private validLookupId(options: readonly ProductLookupOption[], id: string): string | null {
    return options.some((option) => option.id === id)
      ? null
      : 'Please select a valid option.';
  }

  // CHANGED: `quiet` (master data changed in another tab) keeps the list on screen and usable while it is read again;
  // if that read fails, a list on screen stays as it was (no toast).
  protected loadLookup(
    name: ProductLookupName,
    categoryId?: string,
    subcategoryId?: string,
    { quiet = false }: { quiet?: boolean } = {},
  ): void {
    if (name === 'subcategory') this.subcategoryRequest?.unsubscribe();
    if (name === 'brand') this.brandRequest?.unsubscribe();
    const state = this.lookupStateFor(name);
    if (!quiet) state.set({ ...state(), status: 'loading', error: null });
    const request = this.lookupRequest(name, categoryId, subcategoryId);
    const subscription = request
      .pipe(
        catchError((error: unknown) => {
          if (quiet && state().status === 'success') return EMPTY;
          const message = this.productCatalog.getErrorMessage(error);
          state.set({ status: 'error', options: [], error: message });
          if (!quiet) this.showErrorWhileSignedIn(message);
          return EMPTY;
        }),
        takeUntilDestroyed(this.dropdownDestroyRef),
      )
      .subscribe((options) => state.set({ status: 'success', options, error: null }));
    if (name === 'subcategory') this.subcategoryRequest = subscription;
    if (name === 'brand') this.brandRequest = subscription;
  }

  private lookupStateFor(name: ProductLookupName) {
    switch (name) {
      case 'category': return this.categoryLookup;
      case 'brand': return this.brandLookup;
      case 'taxRate': return this.taxRateLookup;
      case 'subcategory': return this.subcategoryLookup;
    }
  }

  private lookupRequest(name: ProductLookupName, categoryId?: string, subcategoryId?: string): Observable<ProductLookupOption[]> {
    switch (name) {
      case 'category': return this.productCatalog.loadCategories();
      case 'brand': return this.productCatalog.loadBrands(categoryId ?? '', subcategoryId ?? '');
      case 'taxRate': return this.productCatalog.loadTaxRates();
      case 'subcategory': return this.productCatalog.loadSubCategories(categoryId ?? '');
    }
  }

  // CHANGED: one image that replaces the previous pick (was: up to 5, of which only the first was ever saved),
  // with an empty-file check and a preview.
  protected addProductImage(file: File): void {
    if (this.isSubmitting()) return;
    const error = this.productImageError(file);
    if (error) {
      this.imageError.set(error);
      return;
    }
    this.imageError.set('');
    // CHANGED (new): the image's own S3 file name is fixed now, so every upload attempt of it uses the same name.
    this.imageFileName(file);
    this.setImagePreview(URL.createObjectURL(file));
    this.productImages.set([file]);
    this.saved.set(false);
  }

  /** The unique S3 file name of a selected image (generated once per selected file). */
  // CHANGED (new)
  protected imageFileName(file: File): string {
    return this.imageUpload.fileName(file);
  }

  /** The reason a file cannot be the product image, or null when it can. */
  // CHANGED (new): the type and size checks moved here from addProductImage, plus an empty-file check.
  // The size message now speaks of one image ("Each image…" before).
  protected productImageError(file: File): string | null {
    if (!PRODUCT_IMAGE_TYPES.split(',').includes(file.type)) return 'Choose a PNG, JPG, or WEBP image.';
    if (file.size === 0) return 'The selected image is empty. Choose another file.';
    if (file.size > MAX_IMAGE_BYTES) return 'The image must be 5 MB or smaller.';
    return null;
  }

  // CHANGED (new)
  protected removeProductImage(): void {
    if (this.isSubmitting()) return;
    this.clearProductImage();
    this.imageError.set('');
    this.saved.set(false);
  }

  /** The browser could not show the selected file, so it is not a usable image. */
  // CHANGED (new)
  protected previewFailed(): void {
    this.clearProductImage();
    this.imageError.set('This file could not be read as an image. Choose another file.');
  }

  protected clearProductImage(): void {
    this.setImagePreview(null);
    this.productImages.set([]);
  }

  /**
   * S3 key of the image, "products/<its unique file name>": uploads it with that file name and folder (the key is
   * returned once the upload confirms it), or reuses the key when this same file was already uploaded by an
   * earlier attempt (for example when the upload worked but saving the product failed). The file name is the one
   * generated when the image was selected, so the upload and PRODUCT_IMAGE always name the same file.
   */
  // CHANGED: sends the file name generated at selection and the product image folder.
  protected uploadProductImage(file: File): Observable<string> {
    const uploadedKey = this.imageUpload.uploadedKey(file);
    if (uploadedKey) return of(uploadedKey);
    this.saveStage.set('uploading');
    return this.imageUpload.upload(file).pipe(
      catchError((error: unknown) => {
        const message = this.s3Images.uploadErrorMessage(error);
        this.imageError.set(message);
        return throwError(() => new Error(message));
      }),
    );
  }

  private setImagePreview(url: string | null): void {
    const previous = this.imagePreview();
    if (previous) URL.revokeObjectURL(previous);
    this.imagePreview.set(url);
  }

  protected setProductVideo(file: File): void {
    if (!['video/mp4', 'video/quicktime'].includes(file.type)) {
      this.videoError.set('Choose an MP4 or MOV video.');
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      this.videoError.set('The video must be 20 MB or smaller.');
      return;
    }
    this.videoError.set('');
    this.productVideo.set(file);
    this.saved.set(false);
  }

  /** Adds an image the Admin picked (one call per file of a multiple pick), after the image rules allow it. */
  // CHANGED (new)
  protected addMediaImage(file: File): void {
    this.addMedia('image', file);
  }

  /** Adds a video the Admin picked (one call per file of a multiple pick), after the video rules allow it. */
  // CHANGED (new)
  protected addMediaVideo(file: File): void {
    this.addMedia('video', file);
  }

  // CHANGED (new)
  protected removeMediaImage(id: number): void {
    this.removeMedia('image', id);
  }

  // CHANGED (new)
  protected removeMediaVideo(id: number): void {
    this.removeMedia('video', id);
  }

  /** The browser could not show a picked image, so it is not a usable image: it is dropped, with the reason. */
  // CHANGED (new)
  protected mediaImagePreviewFailed(id: number): void {
    const image = this.mediaImages().find((item) => item.id === id);
    if (!image || this.isSubmitting()) return;
    this.removeMedia('image', id);
    this.imageError.set(`${image.file.name}: This file could not be read as an image. Choose another file.`);
  }

  /** The browser cannot play a picked video (e.g. a MOV codec it lacks): its name is shown instead; it is still sent. */
  // CHANGED (new)
  protected mediaVideoPreviewFailed(id: number): void {
    this.mediaVideos.update((videos) => videos.map((video) => video.id === id ? { ...video, previewFailed: true } : video));
  }

  /** The reason a file cannot be a product video, or null when it can (MP4 or MOV, not empty, at most 20 MB). */
  // CHANGED (new)
  protected productVideoError(file: File): string | null {
    if (!PRODUCT_VIDEO_TYPES.split(',').includes(file.type)) return 'Choose an MP4 or MOV video.';
    if (file.size === 0) return 'The selected video is empty. Choose another file.';
    if (file.size > MAX_VIDEO_BYTES) return 'The video must be 20 MB or smaller.';
    return null;
  }

  private addMedia(kind: ProductMediaKind, file: File): void {
    if (this.isSubmitting()) return;
    const list = this.mediaList(kind);
    const error = this.mediaError(kind);
    // The files of one pick arrive one after another: the first clears the previous pick's message.
    if (!this.openPicks.has(kind)) {
      this.openPicks.add(kind);
      error.set('');
      queueMicrotask(() => this.openPicks.delete(kind));
    }
    const max = kind === 'image' ? MAX_PRODUCT_IMAGES : MAX_PRODUCT_VIDEOS;
    const reason = (kind === 'image' ? this.productImageError(file) : this.productVideoError(file)) ??
      (list().some(({ file: picked }) => picked.name === file.name && picked.size === file.size && picked.lastModified === file.lastModified)
        ? 'This file is already selected.'
        : list().length >= max ? `You can add up to ${max} ${kind}s.` : null);
    if (reason) {
      error.update((message) => `${message ? `${message} ` : ''}${file.name}: ${reason}`);
      return;
    }
    list.update((items) => [
      ...items,
      { id: this.nextMediaId++, file, preview: URL.createObjectURL(file), sizeLabel: fileSizeLabel(file.size) },
    ]);
    this.saved.set(false);
  }

  private removeMedia(kind: ProductMediaKind, id: number): void {
    if (this.isSubmitting()) return;
    const list = this.mediaList(kind);
    const item = list().find((media) => media.id === id);
    if (!item) return;
    URL.revokeObjectURL(item.preview);
    list.update((items) => items.filter((media) => media.id !== id));
    this.mediaError(kind).set('');
    this.saved.set(false);
  }

  /** Drops the picked images and videos, releasing their previews. */
  private clearMedia(): void {
    for (const list of [this.mediaImages, this.mediaVideos]) {
      for (const item of list()) URL.revokeObjectURL(item.preview);
      list.set([]);
    }
  }

  private mediaList(kind: ProductMediaKind): WritableSignal<ProductMediaSelection[]> {
    return kind === 'image' ? this.mediaImages : this.mediaVideos;
  }

  private mediaError(kind: ProductMediaKind): WritableSignal<string> {
    return kind === 'image' ? this.imageError : this.videoError;
  }

  protected saveProduct(): void {
    if (this.isSubmitting()) return;
    // CHANGED (new): an Admin's product is sent with its image and video files (multipart).
    if (this.multipleMedia()) {
      this.saveProductWithMedia();
      return;
    }
    this.attemptedSave.set(true);
    const validationFields = [...ADD_PRODUCT_REQUIRED_FIELDS, 'discount'];
    const image = this.selectedImage();
    if (validationFields.some((field) => this.fieldError(field) !== null) || !image) return;
    const payload = this.createProductPayload();
    this.isSubmitting.set(true);
    // CHANGED: a Seller sends their own SELLER_ID; an Admin's request has no SELLER_ID (it used to send 1).
    this.sellerOnboarding.getSellerIdIfSeller().pipe(
      // CHANGED: the image is uploaded to S3 first; the product is created only with the returned key.
      switchMap((sellerId) =>
        this.uploadProductImage(image).pipe(
          switchMap((imageKey) => {
            this.saveStage.set('saving');
            return this.productCatalog.insertProduct({
              ...payload,
              PRODUCT_IMAGE: imageKey,
              ...(sellerId !== undefined ? { SELLER_ID: sellerId } : {}),
            });
          }),
        ),
      ),
      tap((message) => {
        this.cancel();
        this.saved.set(true);
        this.toast.showSuccess(message);
        // CHANGED: an added product opens All Products (it used to stay on Add Product); a failure stays here.
        void this.addProductRouter.navigateByUrl(APP_ROUTES.allProducts);
      }),
      catchError((error: unknown) => {
        this.showErrorWhileSignedIn(this.productCatalog.getErrorMessage(error));
        return EMPTY;
      }),
      finalize(() => {
        this.isSubmitting.set(false);
        this.saveStage.set('idle');
      }),
      takeUntilDestroyed(this.dropdownDestroyRef),
    ).subscribe();
  }

  /**
   * The Admin's save: one multipart products/insert with every product field as text and the picked images and videos
   * as files (`images` / `videos`), exactly like the working Postman request: no S3 upload first (the backend uploads
   * the files and records them) and no SELLER_ID. Once the product is added, the form is cleared and the stored images
   * and videos are shown from the URLs the API returned. A failed save keeps everything for a retry.
   */
  // CHANGED (new)
  private saveProductWithMedia(): void {
    this.attemptedSave.set(true);
    const validationFields = [...ADD_PRODUCT_REQUIRED_FIELDS, 'discount'];
    const images = this.mediaImages().map((image) => image.file);
    if (validationFields.some((field) => this.fieldError(field) !== null) || !images.length) return;
    const videos = this.mediaVideos().map((video) => video.file);
    this.isSubmitting.set(true);
    // One request sends the files and saves the product; the app's fetch-based HttpClient reports no upload progress.
    this.saveStage.set('uploading');
    this.productCatalog.insertProductWithMedia(this.productFormFields(), images, videos).pipe(
      tap((result) => {
        this.cancel();
        this.saved.set(true);
        this.insertResult.set(result);
        this.toast.showSuccess(result.message);
        // CHANGED: an added product opens All Products (it used to stay on Add Product); a failure stays here.
        void this.addProductRouter.navigateByUrl(APP_ROUTES.allProducts);
      }),
      catchError((error: unknown) => {
        this.showErrorWhileSignedIn(this.mediaSaveErrorMessage(error));
        return EMPTY;
      }),
      finalize(() => {
        this.isSubmitting.set(false);
        this.saveStage.set('idle');
      }),
      takeUntilDestroyed(this.dropdownDestroyRef),
    ).subscribe();
  }

  /** The text fields of the Admin's multipart insert: the form's product fields without the image and video paths. */
  // CHANGED (new)
  private productFormFields(): ProductFormFields {
    const { PRODUCT_IMAGE, PRODUCT_VIDEO, ...fields } = this.createProductPayload();
    return fields;
  }

  private showErrorWhileSignedIn(message: string): void {
    if (this.addProductAuth.user()) this.toast.showError(message);
  }

  /** A failed multipart save in words: a too large body and an HTML error page get a sentence of their own. */
  // CHANGED (new)
  private mediaSaveErrorMessage(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 413) {
        return 'The images and videos are larger than the server accepts. Remove some files or choose smaller ones, then try again.';
      }
      if (typeof error.error === 'string' && /^\s*</.test(error.error)) {
        return `The product could not be added. (HTTP ${error.status})`;
      }
    }
    return this.productCatalog.getErrorMessage(error);
  }

  // CHANGED: no SELLER_ID here; saveProduct adds it for a Seller login only.
  protected createProductPayload(
    media: { imagePath?: string; videoPath?: string | null } = {},
  ): Omit<ProductInsertPayload, 'CREATED_BY' | 'SELLER_ID'> {
    const values = this.values();
    const taxRateLabel = this.taxRateLookup().options.find((option) => option.id === values['taxRate'])?.label ?? '';
    const numeric = (name: string): number => Number(values[name]);
    const optionalNumeric = (name: string): number | null =>
      values[name]?.trim() ? Number(values[name]) : null;
    const videoName = this.productVideo()?.name.split(/[\\/]/).pop();

    return {
      PRODUCT_NAME: values['productName'].trim(),
      CATEGORY_ID: numeric('category'),
      SUB_CATEGORY_ID: numeric('subcategory'),
      BRAND_ID: numeric('brand'),
      // CHANGED: the S3 key returned by s3/upload (or the product's saved image). It used to be made up from
      // the local file name ("uploads/products/<name>"), a file that was never uploaded anywhere.
      PRODUCT_IMAGE: media.imagePath ?? '',
      // The S3 API accepts images only, so the video keeps its existing path format.
      PRODUCT_VIDEO: media.videoPath !== undefined
        ? media.videoPath
        : videoName ? `uploads/videos/${videoName}` : null,
      PRODUCT_DESCRIPTION: values['description'].trim(),
      HSN_CODE: values['hsnCode'].trim(),
      TAX_RATE: Number(taxRateLabel.replace('%', '').trim()),
      SELLING_PRICE: numeric('sellingPrice'),
      PRICE: numeric('mrp'),
      DISCOUNT: optionalNumeric('discount') ?? 0,
      STOCK_QUANTITY: numeric('stockQuantity'),
      MINIMUM_ORDER_QUANTITY: numeric('minimumOrderQuantity'),
      MAXIMUM_ORDER_QUANTITY: numeric('maximumOrderQuantity'),
      WEIGHT: optionalNumeric('weight'),
      LENGTH: optionalNumeric('length'),
      WIDTH: optionalNumeric('width'),
      HEIGHT: optionalNumeric('height'),
    };
  }

  protected cancel(): void {
    this.values.set({});
    // CHANGED: also releases the preview (uploads are remembered per selected file, so none carries over).
    this.clearProductImage();
    this.productVideo.set(null);
    // CHANGED (new): the Admin's picked images and videos, and the last added product's media.
    this.clearMedia();
    this.insertResult.set(null);
    this.imageError.set('');
    this.videoError.set('');
    this.hasVariants.set(false);
    this.attemptedSave.set(false);
    this.saved.set(false);
  }
}
