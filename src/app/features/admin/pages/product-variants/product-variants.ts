import {
  ChangeDetectionStrategy, Component, DestroyRef, HostListener, computed, inject, linkedSignal, signal,
} from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import {
  EMPTY, Observable, Subject, catchError, distinctUntilChanged, expand, finalize, map, mergeMap, of,
  switchMap, tap, toArray,
} from 'rxjs';
import { AuthService } from '@core/services/auth.service';
import { ProductCatalogService } from '@core/services/product-catalog.service';
import { ProductImageDisplayService, ProductImageSource } from '@core/services/product-image-display.service';
import { SearchRecord, SearchService, moduleRecords } from '@core/services/search.service';
import { ToastService } from '@core/services/toast.service';
import { variantImageSource } from '@features/products/components/product-variant-selector/product-variant-selector';
import { SellerOnboardingService } from '@features/seller/services/seller-onboarding.service';
import { Button } from '@shared/components/button/button';
import { Dialog } from '@shared/components/dialog/dialog';
import { Input } from '@shared/components/input/input';
import { Pagination } from '@shared/components/pagination/pagination';
import { SearchableSelect, SearchableSelectOption } from '@shared/components/searchable-select/searchable-select';
import { Select } from '@shared/components/select/select';
import { LoadingSpinner } from '@shared/components/loading-spinner/loading-spinner';
import { PaginatedResponse, Product } from '@shared/models';
import { eventValue } from '@shared/utils/form-events';
import { applySearchFromUrl, loadEach, screenSearch, searchErrorMessage } from '@shared/utils/search-state';
import {
  ProductVariantLookup,
  ProductVariantLookupOption,
  ProductVariant,
  ProductVariantInsertPayload,
  ProductVariantInsertResult,
  ProductVariantPage,
  ProductVariantService,
  ProductVariantUpdatePayload,
  VariantImage,
  VariantVideo,
} from '../../services/product-variant.service';

const PAGE_SIZE = 5;
// CHANGED (new): a Seller's listing page size (LIMIT=10); the Admin listing keeps PAGE_SIZE (LIMIT=5).
const SELLER_PAGE_SIZE = 10;
const PRODUCT_PAGE_SIZE = 100;
const MAX_VARIANT_IMAGE_SIZE = 5 * 1024 * 1024;
// CHANGED (new): the image types the variant image upload accepts.
const VARIANT_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
// CHANGED (new): images picked for one save (the Add Product limit).
const MAX_VARIANT_IMAGES = 10;
const MAX_VARIANT_VIDEOS = 5;
const MAX_VARIANT_VIDEO_SIZE = 20 * 1024 * 1024;
const VARIANT_VIDEO_TYPES = ['video/mp4', 'video/quicktime'];
const VARIANT_SELLER_ID = 1;
const VARIANT_SELLER_NAME = 'Arun Kumar';
const VARIANT_UPDATE_SELLER_ID = 1;

type VariantLookupState = {
  status: 'idle' | 'loading' | 'success' | 'error';
  options: ProductVariantLookupOption[];
  error: string | null;
};

/** An image picked for upload: its file and preview (an object URL; null when the browser cannot make one). */
// CHANGED (new)
interface PickedVariantImage {
  id: number;
  file: File;
  preview: string | null;
}

interface PickedVariantVideo { id: number; file: File; }

interface PendingVariantImageReplacement {
  imageId: number;
  file: File;
  preview: string | null;
}

/** A new file queued for one existing video (its VARIANT_VIDEO_ID); nothing is sent until Update Variant is submitted. */
interface PendingVariantVideoReplacement {
  videoId: number;
  file: File;
  preview: string | null;
}

/** An Add Variant insert: the API's answer, and why its images / videos were not uploaded after it (null = uploaded). */
// CHANGED (new): the videos' reason too (a variant without a size gets its videos after the insert).
interface SizeLessInsertOutcome {
  result: ProductVariantInsertResult;
  imageUploadError: string | null;
  videoUploadError: string | null;
}

/** The Edit dialog's images of the variant (product_variant/images/get). */
// CHANGED (new)
type SavedImagesState = {
  status: 'idle' | 'loading' | 'success' | 'error';
  images: VariantImage[];
  error: string | null;
};

const EMPTY_LOOKUP_STATE: VariantLookupState = { status: 'idle', options: [], error: null };
const EMPTY_SAVED_IMAGES: SavedImagesState = { status: 'idle', images: [], error: null };
const VARIANT_LOOKUP_NAMES: readonly ProductVariantLookup[] = ['colours', 'sizes', 'materials'];
const EMPTY_VARIANT_DIMENSION_VALUES = new Set(['—', '-', '_']);

function emptyForm() {
  return {
    productId: '', name: '', sku: '', barcode: '', size: '', sizeId: null as number | null,
    // CHANGED (new): Add Variant's sizes (sizes/get SIZE_IDs); one variant record is created per size.
    sizeIds: [] as number[],
    color: '', colorId: null as number | null, material: '', materialId: null as number | null,
    weight: '', price: '', stock: '', status: 'ACTIVE',
  };
}

function optionalVariantDimension(value: string): string {
  const normalized = value.trim();
  return EMPTY_VARIANT_DIMENSION_VALUES.has(normalized) ? '' : normalized;
}

function hasVariantDimensionSelection(value: string, id: number | null): boolean {
  const rawValue = value.trim();
  return rawValue ? optionalVariantDimension(rawValue) !== '' : id !== null;
}

/** The reason a file cannot be a variant image (PNG, JPG or WEBP, not empty, at most 5 MB), or null. */
// CHANGED (new): the single-image checks, now per picked file.
function variantImageFileError(file: File): string | null {
  if (!VARIANT_IMAGE_TYPES.includes(file.type)) return 'Choose a PNG, JPG, or WEBP image.';
  if (file.size === 0) return 'The selected image is empty. Choose another file.';
  if (file.size > MAX_VARIANT_IMAGE_SIZE) return 'The image must be 5 MB or smaller.';
  return null;
}

/** The reason a file cannot be a variant video (MP4 or MOV, not empty, at most 20 MB), or null. */
function variantVideoFileError(file: File): string | null {
  if (!VARIANT_VIDEO_TYPES.includes(file.type)) return 'Choose an MP4 or MOV video.';
  if (file.size === 0) return 'The selected video is empty. Choose another file.';
  if (file.size > MAX_VARIANT_VIDEO_SIZE) return 'The video must be 20 MB or smaller.';
  return null;
}

/** The variant's PRODUCT_ID and VARIANT_ID as positive whole numbers, or null when either is missing. */
// CHANGED (new)
function variantKeys(variant: ProductVariant): { productId: number; variantId: number } | null {
  const variantId = Number(variant.id);
  const productId = variant.productId;
  return Number.isSafeInteger(variantId) && variantId > 0 &&
    productId !== null && Number.isSafeInteger(productId) && productId > 0
    ? { productId, variantId }
    : null;
}

/** The text as a sentence (a full stop added when it has no closing mark). */
function sentence(text: string): string {
  const trimmed = text.trim();
  return !trimmed || /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function countLabel(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

@Component({
  selector: 'app-product-variants',
  // CHANGED: SearchableSelect for the Add Variant product dropdown.
  imports: [DecimalPipe, FormsModule, Button, Dialog, Input, LoadingSpinner, Pagination, SearchableSelect, Select],
  // CHANGED (new): variant images from S3 (signed URLs), shared with All Products and the Home page.
  providers: [ProductImageDisplayService],
  templateUrl: './product-variants.html',
  styleUrl: './product-variants.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProductVariants {
  private readonly variantService = inject(ProductVariantService);
  // CHANGED (new): the global search (GET search, its VARIANTS).
  private readonly searchService = inject(SearchService);
  private readonly productCatalog = inject(ProductCatalogService);
  private readonly sellerOnboarding = inject(SellerOnboardingService);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  // CHANGED: shows the variants' images (signed S3 URLs, legacy /uploads paths, or the image API's URLs). Images are
  // no longer uploaded to S3 by this page: they go to product_variant/images/* with the variant's IDs.
  protected readonly variantImages = inject(ProductImageDisplayService);
  // CHANGED (new): a Seller lists only their own variants; Admins (and any other role) keep the full listing.
  private readonly isSeller = computed(
    () => this.auth.user()?.userType?.trim().toUpperCase() === 'SELLER',
  );
  protected readonly variants = signal<ProductVariant[]>([]);
  protected readonly products = signal<Product[]>([]);
  protected readonly productsStatus = signal<'idle' | 'loading' | 'success' | 'error'>('idle');
  protected readonly productsError = signal<string | null>(null);
  // CHANGED (new): Add Variant product dropdown. Its list scrolls inside the dialog (a native <select> list
  // is drawn by the browser and runs off the screen with many products) and can be searched.
  protected readonly productOptions = computed<SearchableSelectOption[]>(() =>
    this.products().map((product) => ({ label: product.name, value: product.id })),
  );
  protected readonly productPlaceholder = computed(() => {
    if (this.productsStatus() === 'loading') return 'Loading products…';
    if (this.productsStatus() === 'success' && !this.products().length) return 'No products available';
    return 'Select product';
  });
  protected readonly loadStatus = signal<'loading' | 'success' | 'error'>('loading');
  protected readonly loadError = signal<string | null>(null);
  protected readonly page = signal(1);
  // CHANGED: depends on the role (Admin 5, Seller 10 per page).
  protected readonly pageSize = computed(() => (this.isSeller() ? SELLER_PAGE_SIZE : PAGE_SIZE));
  private readonly retryCount = signal(0);
  private readonly totalVariants = signal<number | null>(null);
  private readonly hasNextPage = signal(false);
  private activePage: number | null = null;
  protected readonly totalCount = computed(() => this.totalVariants());
  protected readonly totalPages = computed(() => {
    const total = this.totalVariants();
    return total === null ? undefined : Math.ceil(total / this.pageSize());
  });
  protected readonly canGoNext = computed(() =>
    this.totalPages() === undefined ? this.hasNextPage() : this.page() < this.totalPages()!,
  );
  private readonly pageRequest = computed(() => ({ page: this.page(), retry: this.retryCount() }));

  // ---- CHANGED (new): search (the global search's VARIANTS) ----
  protected readonly query = signal('');
  /**
   * The search text's variants: the global search's VARIANTS (debounced, the latest text only). Their records carry
   * the variant's ID, name, SKU and PRODUCT_ID, not its colour, material, stock or price, so each product's variants
   * are read as the Variants dialog reads them (product_variant/get by PRODUCT_ID) and the found VARIANT_IDs kept
   * (a Seller's own only, as in their listing). Every column and action stays.
   */
  protected readonly search = screenSearch(this.query, (term) =>
    this.searchService.search(term).pipe(
      switchMap((results) => this.searchVariants(moduleRecords(results, 'VARIANTS'))),
      tap((variants) => this.showVariantImages(variants)),
    ),
  );
  protected readonly searchError = computed(() => {
    const state = this.search.state();
    return state.status === 'error' ? searchErrorMessage(state.error, 'Variants could not be searched.') : '';
  });
  /** The page of search results on screen (back to 1 for each new text). */
  protected readonly searchPage = linkedSignal({ source: () => this.search.state().term, computation: () => 1 });
  /** The rows shown: a page of the search's variants while a search is shown, else the listing's page. */
  protected readonly shownVariants = computed(() => {
    if (!this.search.active()) return this.variants();
    const start = (this.searchPage() - 1) * this.pageSize();
    return (this.search.results() ?? []).slice(start, start + this.pageSize());
  });
  protected readonly dialog = signal<'add' | 'edit' | 'delete' | null>(null);
  protected readonly selected = signal<ProductVariant | null>(null);
  protected readonly menu = signal<string | null>(null);
  protected readonly menuPosition = signal<{ top: number; right: number } | null>(null);
  protected readonly form = signal(emptyForm());
  protected readonly error = signal(false);
  protected readonly imageError = signal('');
  // ---- CHANGED (new): several images per variant (product_variant/images/*) ----
  /** Images picked for this dialog; Add includes them in insert, while Edit uploads after the update. */
  protected readonly pickedImages = signal<PickedVariantImage[]>([]);
  private nextPickedImageId = 1;
  protected readonly pickedVideos = signal<PickedVariantVideo[]>([]);
  protected readonly videoError = signal('');
  private nextPickedVideoId = 1;
  protected readonly videoTypes = VARIANT_VIDEO_TYPES.join(',');
  protected readonly maxVideos = MAX_VARIANT_VIDEOS;
  protected readonly maxImages = MAX_VARIANT_IMAGES;
  protected readonly imageTypes = VARIANT_IMAGE_TYPES.join(',');
  /** The Edit dialog's uploaded images of the selected variant. */
  protected readonly savedImages = signal<SavedImagesState>(EMPTY_SAVED_IMAGES);
  /** Existing image replacements are previews only until Update Variant is submitted. */
  protected readonly imageReplacements = signal<ReadonlyMap<number, PendingVariantImageReplacement>>(new Map());
  protected readonly savedVideos = signal<VariantVideo[]>([]);
  /** Existing video replacements (by VARIANT_VIDEO_ID) are previews only until Update Variant is submitted. */
  protected readonly videoReplacements = signal<ReadonlyMap<number, PendingVariantVideoReplacement>>(new Map());
  private readonly savedImagesFor = new Subject<ProductVariant | null>();
  /** VARIANT_IMAGE_ID of the image being replaced or deleted (one at a time). */
  protected readonly busyImageId = signal<number | null>(null);
  /** The uploaded image whose Delete waits for confirmation. */
  protected readonly imageToDelete = signal<VariantImage | null>(null);
  /**
   * The table thumbnail of a listed variant without a VARIANT_IMAGE: its first image from product_variant/images/get
   * ('loading' while asked, null when it has none). New variants keep their images there, not in VARIANT_IMAGE.
   */
  private readonly listImages = signal<ReadonlyMap<string, VariantImage | null | 'loading'>>(new Map());
  private readonly listImageRequests = new Subject<ProductVariant>();
  protected readonly submitLabel = computed(() => {
    if (!this.isSubmitting()) return this.dialog() === 'add' ? 'Save Variant' : 'Update Variant';
    return 'Saving…';
  });
  protected readonly isSubmitting = signal(false);
  protected readonly variantLookups = signal<Record<ProductVariantLookup, VariantLookupState>>({
    colours: { ...EMPTY_LOOKUP_STATE },
    sizes: { ...EMPTY_LOOKUP_STATE },
    materials: { ...EMPTY_LOOKUP_STATE },
  });

  constructor() {
    // CHANGED (new): a `?q=` search (the Admin header search) fills the search field.
    applySearchFromUrl((text) => this.query.set(text));
    toObservable(this.pageRequest)
      .pipe(
        distinctUntilChanged((previous, current) =>
          previous.page === current.page && previous.retry === current.retry,
        ),
        switchMap(({ page }) => {
          if (this.activePage !== page) {
            this.activePage = page;
            this.variants.set([]);
            this.totalVariants.set(null);
            this.hasNextPage.set(false);
          }
          this.loadStatus.set('loading');
          this.loadError.set(null);
          // CHANGED: the request depends on the role (see loadVariantPage); the response handling is shared.
          return this.loadVariantPage(page).pipe(
            tap((result) => {
              this.variants.set(result.items);
              // CHANGED: one URL request per distinct S3 image key on the page, and the first image of each
              // variant that has no VARIANT_IMAGE.
              this.showVariantImages(result.items);
              this.totalVariants.set(result.total ?? null);
              this.hasNextPage.set(result.hasNext);
              this.loadStatus.set('success');
            }),
            catchError((error: unknown) => {
              this.loadError.set(this.variantService.getErrorMessage(error));
              this.loadStatus.set('error');
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe();
    // CHANGED (new): the first image of listed variants without a VARIANT_IMAGE (several at a time).
    this.listImageRequests
      .pipe(
        mergeMap((variant) => {
          const keys = variantKeys(variant);
          if (!keys) {
            this.setListImage(variant.id, null);
            return EMPTY;
          }
          return this.variantService.loadVariantImages(keys.productId, keys.variantId).pipe(
            map((images) => images[0] ?? null),
            catchError(() => of(null)),
            tap((image) => this.setListImage(variant.id, image)),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe();
    // CHANGED (new): the Edit dialog's images of the selected variant (the latest request only).
    this.savedImagesFor
      .pipe(
        switchMap((variant) => {
          if (!variant) return EMPTY;
          const keys = variantKeys(variant);
          if (!keys) {
            this.savedImages.set({
              status: 'error', images: [], error: 'The selected variant does not include a valid product ID.',
            });
            return EMPTY;
          }
          // A refresh keeps the images on screen until the new list arrives.
          this.savedImages.update((state) => ({ status: 'loading', images: state.images, error: null }));
          return this.variantService.loadVariantImages(keys.productId, keys.variantId).pipe(
            tap((images) => {
              this.savedImages.set({ status: 'success', images, error: null });
              this.variantImages.show(images);
              this.setListImage(variant.id, images[0] ?? null);
            }),
            catchError((error: unknown) => {
              this.savedImages.set({ status: 'error', images: [], error: this.variantService.getErrorMessage(error) });
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe();
    // CHANGED: releases the previews' object URLs when the page closes.
    this.destroyRef.onDestroy(() => {
      this.clearPickedImages(); this.clearPickedVideos(); this.clearImageReplacements(); this.clearVideoReplacements();
    });
  }

  /**
   * Shows these variants' images: their VARIANT_IMAGE (signed S3 URL or legacy /uploads URL), else, for a variant
   * without one, its first image from product_variant/images/get (asked once per variant).
   */
  // CHANGED (new)
  private showVariantImages(variants: readonly ProductVariant[]): void {
    this.variantImages.show(variants.flatMap((variant) => [variantImageSource(variant), ...(variant.images ?? [])]));
    const known = this.listImages();
    const missing = variants.filter((variant) =>
      !variant.imagePath.trim() && variant.images === undefined && !known.has(variant.id),
    );
    if (!missing.length) return;
    this.listImages.update((images) => {
      const next = new Map(images);
      for (const variant of missing) next.set(variant.id, 'loading');
      return next;
    });
    for (const variant of missing) this.listImageRequests.next(variant);
  }

  // CHANGED (new)
  private setListImage(variantId: string, image: VariantImage | null): void {
    this.listImages.update((images) => new Map(images).set(variantId, image));
    if (image) this.variantImages.show([image]);
  }

  /** Drops a variant's known first image, so the next listing asks for it again (its images changed). */
  // CHANGED (new)
  private forgetListImage(variantId: string): void {
    this.listImages.update((images) => {
      const next = new Map(images);
      next.delete(variantId);
      return next;
    });
  }

  /** The image a variant shows in the table and dialogs: its VARIANT_IMAGE, else its first uploaded image. */
  // CHANGED (new)
  private listImageSource(variant: ProductVariant): ProductImageSource {
    const own = variantImageSource(variant);
    if (own.imageKey || own.imageUrl) return own;
    const first = this.listImages().get(variant.id);
    return first && first !== 'loading' ? first : {};
  }

  /** The variant's image (signed S3 URL, legacy /uploads URL or the image API's URL), or null for the placeholder. */
  // CHANGED: falls back to the variant's first uploaded image.
  protected variantImage(variant: ProductVariant): string | null {
    return this.variantImages.src(this.listImageSource(variant));
  }

  // CHANGED: also while the first uploaded image is asked for.
  protected variantImageLoading(variant: ProductVariant): boolean {
    const own = variantImageSource(variant);
    if (own.imageKey || own.imageUrl) return this.variantImages.loading(own);
    const first = this.listImages().get(variant.id);
    return first === 'loading' || (!!first && this.variantImages.loading(first));
  }

  // CHANGED (new): one fresh URL for an S3 image that fails to display, then the placeholder.
  protected variantImageFailed(variant: ProductVariant, src: string): void {
    this.variantImages.failed(this.listImageSource(variant), src);
  }

  /**
   * Admin: `product_variant/get?LIMIT=5&OFFSET=…` (unchanged).
   * Seller: `product_variant/get?PRODUCT_ID=-1&VARIANT_ID=-1&SELLER_ID=<own SELLER_ID>&LIMIT=10&OFFSET=…`.
   * The SELLER_ID comes from the signed-in session (the access token's SELLER_ID claim); when the token has
   * none it is resolved from the seller's record (cached per session). Without a SELLER_ID no request is
   * sent, so a Seller never gets the unfiltered listing. Rows of another seller are never shown.
   */
  // CHANGED (new): role-based Variant listing request.
  private loadVariantPage(page: number): Observable<ProductVariantPage> {
    if (!this.isSeller()) return this.variantService.loadPage(page, PAGE_SIZE);

    return this.currentSellerId().pipe(
      switchMap((sellerId) =>
        this.variantService.loadPage(page, SELLER_PAGE_SIZE, sellerId).pipe(
          map((result) => ({
            ...result,
            items: result.items.filter((variant) => variant.sellerId === null || variant.sellerId === sellerId),
          })),
        ),
      ),
    );
  }

  /**
   * The variants of these search records, in their order: one product_variant/get per product (PRODUCT_ID), keeping
   * the records' VARIANT_IDs; a Seller keeps only their own (or unassigned) variants, as their listing does. A record
   * without a PRODUCT_ID cannot be read, so it is left out. No records: no request.
   */
  // CHANGED (new)
  private searchVariants(records: readonly SearchRecord[]): Observable<ProductVariant[]> {
    const productIds = [...new Set(records.flatMap((record) => (record.productId ? [record.productId] : [])))];
    if (!productIds.length) return of([]);
    const sellerId$: Observable<number | null> = this.isSeller() ? this.currentSellerId() : of(null);
    return sellerId$.pipe(
      switchMap((sellerId) =>
        loadEach(productIds, (productId) => this.variantService.loadProductVariants(productId)).pipe(
          map((lists) => {
            const byId = new Map(
              lists
                .flat()
                .filter((variant) => sellerId === null || variant.sellerId === null || variant.sellerId === sellerId)
                .map((variant) => [variant.id, variant] as const),
            );
            return records.flatMap((record) => byId.get(String(record.id)) ?? []);
          }),
        ),
      ),
    );
  }

  // CHANGED (new)
  protected setQuery(event: Event): void {
    this.query.set(eventValue(event) ?? '');
  }

  /** The pagination: a page of the search's variants while a search is shown, else a listing page. */
  // CHANGED (new)
  protected changePage(page: number): void {
    if (this.search.active()) this.searchPage.set(page);
    else this.setPage(page);
  }

  /** A variant was added, changed or deleted: a search on screen is sent again (its kept answer is out of date). */
  // CHANGED (new)
  private refreshSearch(): void {
    this.searchService.clearCache();
    this.search.retry();
  }

  /**
   * The signed-in Seller's SELLER_ID: the access token's SELLER_ID claim, else the seller's record
   * (cached per session). Errors when the user has no seller account.
   */
  // CHANGED (new): shared by the Seller's variant listing and Add Variant product dropdown.
  private currentSellerId(): Observable<number> {
    const sessionSellerId = this.auth.sellerId();
    return sessionSellerId !== undefined ? of(sessionSellerId) : this.sellerOnboarding.getCurrentSellerId();
  }

  /**
   * Products for the Add Variant dropdown, every page of PRODUCT_PAGE_SIZE.
   * Admin: `products/get?PRODUCT_ID=-1&LIMIT=100&OFFSET=…` (unchanged).
   * Seller: the All Products listing request with the seller's SELLER_ID and STATUS=ACTIVE
   * (`products/get?PRODUCT_ID=-1&CATEGORY_ID=-1&BRAND_ID=-1&SELLER_ID=<own>&STATUS=ACTIVE&LIMIT=100&OFFSET=…`),
   * so only the seller's own active products can be picked. The API returns a row per product variant, so each
   * product is listed once.
   */
  // CHANGED (new): role-based product source for the Add Variant dropdown.
  // CHANGED: the Seller's dropdown sends STATUS=ACTIVE and never lists an inactive product.
  private loadDropdownProducts(): Observable<Product[]> {
    if (!this.isSeller()) return this.allProductPages((page) => this.productCatalog.loadPage(page, PRODUCT_PAGE_SIZE));

    return this.currentSellerId().pipe(
      switchMap((sellerId) =>
        this.allProductPages((page) =>
          this.productCatalog.loadListingPage({ sellerId, status: 'ACTIVE' }, page, PRODUCT_PAGE_SIZE),
        ).pipe(
          map((products) =>
            products.filter(
              (product, index) =>
                (product.sellerId === undefined || product.sellerId === sellerId) &&
                product.isActive !== false &&
                products.findIndex((other) => other.id === product.id) === index,
            ),
          ),
        ),
      ),
    );
  }

  /** Requests page 1, then each next page while the API reports one, and returns all their products. */
  private allProductPages(loadPage: (page: number) => Observable<PaginatedResponse<Product>>): Observable<Product[]> {
    return loadPage(1).pipe(
      expand((result, index) => (result.hasNext ? loadPage(index + 2) : EMPTY)),
      map((result) => result.items),
      toArray(),
      map((pages) => pages.flat()),
    );
  }

  protected retryLoad(): void {
    this.retryCount.update((count) => count + 1);
  }

  protected toggleMenu(id: string, event: MouseEvent): void {
    event.stopPropagation();
    if (this.menu() === id) {
      this.menu.set(null);
      this.menuPosition.set(null);
      return;
    }

    const button = event.currentTarget;
    if (!(button instanceof HTMLElement)) return;
    const bounds = button.getBoundingClientRect();
    const menuHeight = 76;
    const top = window.innerHeight - bounds.bottom >= menuHeight + 8
      ? bounds.bottom + 4
      : Math.max(8, bounds.top - menuHeight - 4);
    this.menuPosition.set({
      top,
      right: Math.max(8, window.innerWidth - bounds.right),
    });
    this.menu.set(id);
  }

  @HostListener('document:click', ['$event'])
  protected closeMenuOutside(event: MouseEvent): void {
    const target = event.target;
    if (target instanceof Element && target.closest('.action-cell')) return;
    this.menu.set(null);
    this.menuPosition.set(null);
  }

  protected retryProducts(): void {
    this.loadProducts();
  }

  private loadProducts(): void {
    if (this.productsStatus() === 'loading') return;
    this.productsStatus.set('loading');
    this.productsError.set(null);
    // CHANGED: the product source depends on the role (see loadDropdownProducts); the states below are shared.
    this.loadDropdownProducts().pipe(
      tap((products) => {
        this.products.set(products);
        this.productsStatus.set('success');
      }),
      catchError((error: unknown) => {
        const message = this.productCatalog.getErrorMessage(error);
        this.productsError.set(message);
        this.productsStatus.set('error');
        this.toast.showError(message);
        return EMPTY;
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe();
  }

  private loadVariantLookups(): void {
    for (const lookup of VARIANT_LOOKUP_NAMES) {
      if (this.variantLookups()[lookup].status === 'loading' || this.variantLookups()[lookup].status === 'success') {
        continue;
      }
      this.variantLookups.update((states) => ({
        ...states,
        [lookup]: { ...states[lookup], status: 'loading', error: null },
      }));
      this.variantService
        .loadLookup(lookup)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (options) =>
            this.variantLookups.update((states) => ({
              ...states,
              [lookup]: { status: 'success', options, error: null },
            })),
          error: (error: unknown) =>
            this.variantLookups.update((states) => ({
              ...states,
              [lookup]: {
                status: 'error',
                options: [],
                error: this.variantService.getErrorMessage(error),
              },
            })),
        });
    }
  }

  protected retryVariantLookup(lookup: ProductVariantLookup): void {
    this.variantLookups.update((states) => ({
      ...states,
      [lookup]: { ...EMPTY_LOOKUP_STATE },
    }));
    this.loadVariantLookups();
  }

  // CHANGED: a value that is an option's ID is that option, not an extra one. product_variant/get sends SIZE / COLOR /
  // MATERIAL as IDs (e.g. SIZE 2 for "S"), which the Edit dropdowns used to show as a raw "2".
  protected hasLookupValue(lookup: ProductVariantLookup, value: string): boolean {
    return !!value && !this.variantLookups()[lookup].options.some((option) => option.name === value || option.id === value);
  }

  private lookupId(lookup: ProductVariantLookup, value: string): number | null {
    const option = this.variantLookups()[lookup].options.find(
      (entry) => entry.id === value || entry.name === value,
    );
    const id = Number(option?.id);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  }

  // CHANGED: Edit only (Add Variant picks several sizes, see toggleSize).
  protected sizeDropdownValue(): string {
    const size = this.form().size;
    return this.variantLookups().sizes.options.find((option) => option.name === size)?.id ?? size;
  }

  // CHANGED: Edit only (Add Variant picks several sizes, see toggleSize).
  protected setSizeField(event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLSelectElement)) return;
    const value = target.value;
    const size = this.variantLookups().sizes.options.find((option) => option.id === value)?.name ?? value;
    this.form.update((form) => ({
      ...form,
      size,
      sizeId: this.lookupId('sizes', value),
    }));
  }

  /** True when Add Variant has this size (a sizes/get SIZE_ID) selected. */
  // CHANGED (new)
  protected sizeSelected(optionId: string): boolean {
    return this.form().sizeIds.includes(Number(optionId));
  }

  /** Adds or removes a size of Add Variant: the insert sends them all in SIZE, one variant record per size. */
  // CHANGED (new)
  protected toggleSize(optionId: string): void {
    const sizeId = Number(optionId);
    if (!Number.isSafeInteger(sizeId) || sizeId <= 0 || this.isSubmitting()) return;
    this.form.update((form) => ({
      ...form,
      sizeIds: form.sizeIds.includes(sizeId)
        ? form.sizeIds.filter((id) => id !== sizeId)
        : [...form.sizeIds, sizeId],
    }));
  }

  /** The selected sizes in the size list's order (each once). */
  // CHANGED (new)
  private orderedSizeIds(sizeIds: readonly number[]): number[] {
    const valid = [...new Set(sizeIds)].filter((id) => Number.isSafeInteger(id) && id > 0);
    const listed = this.variantLookups().sizes.options.map((option) => Number(option.id));
    return [...listed.filter((id) => valid.includes(id)), ...valid.filter((id) => !listed.includes(id))];
  }

  protected colorDropdownValue(): string {
    if (this.dialog() === 'add') {
      const colorId = this.form().colorId;
      return colorId === null ? '' : String(colorId);
    }
    const color = this.form().color;
    return this.variantLookups().colours.options.find((option) => option.name === color)?.id ?? color;
  }

  protected setColorField(event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLSelectElement)) return;
    const value = target.value;
    const option = this.variantLookups().colours.options.find((entry) => entry.id === value);
    if (this.dialog() === 'add') {
      const colorId = Number(value);
      this.form.update((form) => ({
        ...form,
        color: option?.name ?? '',
        colorId: value && Number.isSafeInteger(colorId) && colorId > 0 ? colorId : null,
      }));
      return;
    }
    this.form.update((form) => ({
      ...form,
      color: option?.name ?? value,
      colorId: this.lookupId('colours', value),
    }));
  }

  protected materialDropdownValue(): string {
    if (this.dialog() === 'add') {
      const materialId = this.form().materialId;
      return materialId === null ? '' : String(materialId);
    }
    const material = this.form().material;
    return this.variantLookups().materials.options.find((option) => option.name === material)?.id ?? material;
  }

  protected setMaterialField(event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLSelectElement)) return;
    const value = target.value;
    const option = this.variantLookups().materials.options.find((entry) => entry.id === value);
    if (this.dialog() === 'add') {
      const materialId = Number(value);
      this.form.update((form) => ({
        ...form,
        material: option?.name ?? '',
        materialId: value && Number.isSafeInteger(materialId) && materialId > 0 ? materialId : null,
      }));
      return;
    }
    this.form.update((form) => ({
      ...form,
      material: option?.name ?? value,
      materialId: this.lookupId('materials', value),
    }));
  }

  protected openAdd(): void {
    this.selected.set(null);
    this.form.set(emptyForm());
    this.resetImageState();
    this.dialog.set('add');
    if (this.productsStatus() !== 'success') this.loadProducts();
    this.loadVariantLookups();
  }
  // Get supplies media lists; the legacy image endpoint is retained as a fallback for older Get responses.
  protected openEdit(row: ProductVariant): void {
    this.selected.set(row);
    this.form.set({ ...emptyForm(), name: row.name, sku: row.sku, barcode: row.barcode, size: row.size, color: row.color, material: row.material, weight: row.weight, price: String(row.price), stock: String(row.stock), status: row.status });
    this.resetImageState();
    if (row.images !== undefined) this.savedImages.set({ status: 'success', images: row.images, error: null });
    else this.savedImages.set({ status: 'loading', images: [], error: null });
    this.savedVideos.set(row.videos ?? []);
    this.dialog.set('edit');
    this.menu.set(null);
    this.menuPosition.set(null);
    this.loadVariantLookups();
    if (row.images === undefined) this.savedImagesFor.next(row);
  }
  protected openDelete(row: ProductVariant): void {
    this.selected.set(row);
    this.dialog.set('delete');
    this.menu.set(null);
    this.menuPosition.set(null);
  }
  // CHANGED: not while an image is replaced or deleted; clears the picked images and the Edit dialog's images.
  protected close(): void {
    if (this.isSubmitting() || this.busyImageId() !== null) return;
    this.dialog.set(null);
    this.resetImageState();
  }

  // CHANGED (new)
  private resetImageState(): void {
    this.error.set(false);
    this.imageError.set('');
    this.videoError.set('');
    this.clearPickedImages();
    this.clearPickedVideos();
    this.savedImagesFor.next(null);
    this.savedImages.set(EMPTY_SAVED_IMAGES);
    this.savedVideos.set([]);
    this.clearImageReplacements();
    this.clearVideoReplacements();
    this.imageToDelete.set(null);
  }

  protected setField(key: keyof ReturnType<typeof this.form>, event: Event): void {
    const target = event.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement) this.form.update((v) => ({ ...v, [key]: target.value }));
  }
  // CHANGED (new): the searchable product dropdown emits the product ID itself (not a change event).
  protected setProductId(productId: string): void {
    this.form.update((v) => ({ ...v, productId }));
  }

  /**
   * Adds the picked files (one pick may hold several) to the images to upload, each with its preview. A file that is
   * not a PNG, JPG or WEBP image, is empty, is over 5 MB, is already picked or is past the limit is left out, and
   * its name and reason are shown.
   */
  // CHANGED: several images (it used to keep one).
  protected onImagesChange(event: Event): void {
    const input = event.target instanceof HTMLInputElement ? event.target : null;
    const files = Array.from(input?.files ?? []);
    if (input) input.value = '';
    if (!files.length || this.isSubmitting()) return;
    const picked = [...this.pickedImages()];
    const errors: string[] = [];
    for (const file of files) {
      const reason = variantImageFileError(file) ??
        (picked.some(({ file: other }) =>
          other.name === file.name && other.size === file.size && other.lastModified === file.lastModified)
          ? 'This file is already selected.'
          : picked.length >= MAX_VARIANT_IMAGES ? `You can add up to ${MAX_VARIANT_IMAGES} images at a time.` : null);
      if (reason) {
        errors.push(`${file.name}: ${reason}`);
        continue;
      }
      const preview = typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null;
      picked.push({ id: this.nextPickedImageId++, file, preview });
    }
    this.pickedImages.set(picked);
    this.imageError.set(errors.join(' '));
  }

  /** Removes one picked image before it is uploaded. */
  // CHANGED (new)
  protected removePickedImage(id: number): void {
    if (this.isSubmitting()) return;
    const image = this.pickedImages().find((entry) => entry.id === id);
    if (!image) return;
    if (image.preview) URL.revokeObjectURL(image.preview);
    this.pickedImages.update((images) => images.filter((entry) => entry.id !== id));
    this.imageError.set('');
  }

  /** The browser could not show a picked file, so it is not a usable image: it is removed, with the reason. */
  // CHANGED: per picked image (was the single image).
  protected pickedImagePreviewFailed(id: number): void {
    const image = this.pickedImages().find((entry) => entry.id === id);
    if (!image || this.isSubmitting()) return;
    this.removePickedImage(id);
    this.imageError.set(`${image.file.name}: This file could not be read as an image. Choose another file.`);
  }

  // CHANGED (new)
  private clearPickedImages(): void {
    for (const image of this.pickedImages()) if (image.preview) URL.revokeObjectURL(image.preview);
    this.pickedImages.set([]);
  }

  /** Keep each dialog's video selection isolated; only supported, nonempty files up to 20 MB are accepted. */
  protected onVideosChange(event: Event): void {
    const input = event.target instanceof HTMLInputElement ? event.target : null;
    const files = Array.from(input?.files ?? []);
    if (input) input.value = '';
    if (!files.length || this.isSubmitting()) return;
    const picked = [...this.pickedVideos()];
    const errors: string[] = [];
    for (const file of files) {
      const reason = !VARIANT_VIDEO_TYPES.includes(file.type) ? 'Choose an MP4 or MOV video.'
        : file.size === 0 ? 'The selected video is empty. Choose another file.'
        : file.size > MAX_VARIANT_VIDEO_SIZE ? 'The video must be 20 MB or smaller.'
        : picked.some(({ file: other }) => other.name === file.name && other.size === file.size && other.lastModified === file.lastModified)
          ? 'This file is already selected.'
        : picked.length >= MAX_VARIANT_VIDEOS ? `You can add up to ${MAX_VARIANT_VIDEOS} videos.` : null;
      if (reason) { errors.push(`${file.name}: ${reason}`); continue; }
      picked.push({ id: this.nextPickedVideoId++, file });
    }
    this.pickedVideos.set(picked);
    this.videoError.set(errors.join(' '));
  }

  protected removePickedVideo(id: number): void {
    if (this.isSubmitting()) return;
    this.pickedVideos.update((videos) => videos.filter((video) => video.id !== id));
    this.videoError.set('');
  }

  private clearPickedVideos(): void { this.pickedVideos.set([]); }

  private clearImageReplacements(imageIds?: readonly number[]): void {
    const current = this.imageReplacements();
    const targets = imageIds ? new Set(imageIds) : new Set(current.keys());
    const next = new Map(current);
    for (const imageId of targets) {
      const replacement = next.get(imageId);
      if (!replacement) continue;
      if (replacement.preview) URL.revokeObjectURL(replacement.preview);
      next.delete(imageId);
    }
    this.imageReplacements.set(next);
  }

  /** Drops queued video replacements (all, or the given VARIANT_VIDEO_IDs) and releases their preview object URLs. */
  private clearVideoReplacements(videoIds?: readonly number[]): void {
    const current = this.videoReplacements();
    const targets = videoIds ? new Set(videoIds) : new Set(current.keys());
    const next = new Map(current);
    for (const videoId of targets) {
      const replacement = next.get(videoId);
      if (!replacement) continue;
      if (replacement.preview) URL.revokeObjectURL(replacement.preview);
      next.delete(videoId);
    }
    this.videoReplacements.set(next);
  }

  protected save(): void {
    if (this.isSubmitting()) return;
    const v = this.form();
    const files = this.pickedImages().map((image) => image.file);
    if (this.dialog() === 'add') {
      const productId = Number(v.productId);
      const weight = v.weight.trim() ? Number(v.weight) : null;
      const price = Number(v.price);
      const stock = Number(v.stock);
      const selectedProduct = this.products().find((product) => product.id === v.productId);
      const sizeIds = this.orderedSizeIds(v.sizeIds);
      if (
        !Number.isSafeInteger(productId) || productId <= 0 ||
        !v.name.trim() ||
        (v.colorId !== null && (!Number.isSafeInteger(v.colorId) || v.colorId <= 0)) ||
        (v.materialId !== null && (!Number.isSafeInteger(v.materialId) || v.materialId <= 0)) ||
        !Number.isFinite(price) || price < 0 ||
        !Number.isSafeInteger(stock) || stock < 0 ||
        (weight !== null && (!Number.isFinite(weight) || weight < 0)) ||
        !files.length
      ) {
        this.error.set(true);
        return;
      }
      if (!selectedProduct) {
        this.error.set(true);
        return;
      }
      // The insert keys each repeated media part to the matching selected SIZE ID.
      const payload: ProductVariantInsertPayload = {
        VARIANT_NAME: v.name.trim(),
        BARCODE: v.barcode.trim() || null,
        ...(sizeIds.length ? { SIZE: sizeIds } : {}),
        ...(v.colorId !== null && hasVariantDimensionSelection(v.color, v.colorId) ? { COLOR: v.colorId } : {}),
        ...(v.materialId !== null && hasVariantDimensionSelection(v.material, v.materialId) ? { MATERIAL: v.materialId } : {}),
        WEIGHT: weight,
        PRICE: price,
        STOCK_QUANTITY: stock,
        PRODUCT_ID: productId,
        // CHANGED: SELLER_ID and SELLER_NAME are added for a Seller login only (addVariantSeller).
      };
      // CHANGED: videos no longer need a size. Without one they are added to the new variant after the insert
      // (insertSizeLessVariant), as its images are.
      const videos = this.pickedVideos().map((video) => video.file);

      this.error.set(false);
      this.imageError.set('');
      this.isSubmitting.set(true);
      const insert$: Observable<SizeLessInsertOutcome> = sizeIds.length
        ? this.addVariantSeller().pipe(
          switchMap((seller) => this.variantService.insertVariant({ ...payload, ...seller }, files, videos)),
          map((result) => ({ result, imageUploadError: null, videoUploadError: null })),
        )
        : this.insertSizeLessVariant(payload, files, videos);
      insert$.pipe(
        tap(({ result, imageUploadError, videoUploadError }) => {
          const expectedCount = sizeIds.length || 1;
          // CHANGED: the videos' failure too (a variant without a size gets them after the insert).
          const notUploaded = [
            ...(videoUploadError ? [{ kind: 'videos', reason: videoUploadError }] : []),
            ...(imageUploadError ? [{ kind: 'images', reason: imageUploadError }] : []),
          ];
          if (notUploaded.length) {
            const reasons = notUploaded.length === 1
              ? sentence(notUploaded[0].reason)
              : notUploaded.map(({ kind, reason }) => `${kind === 'videos' ? 'Videos' : 'Images'}: ${sentence(reason)}`).join(' ');
            this.toast.showError(
              `${sentence(result.message)} The variant was added, but its ${notUploaded.map(({ kind }) => kind).join(' and ')} ` +
                `could not be uploaded. ${reasons}`,
            );
          } else if (result.variantIds.length && result.variantIds.length !== expectedCount) {
            this.toast.showError(`${sentence(result.message)} The API returned ${result.variantIds.length} of ${expectedCount} created variant IDs.`);
          } else {
            const uploaded = [countLabel(files.length, 'image'), ...(videos.length ? [countLabel(videos.length, 'video')] : [])];
            const mediaMessage = sizeIds.length ? '' : ` ${uploaded.join(' and ')} uploaded.`;
            this.toast.showSuccess(`${sentence(result.message)}${mediaMessage}`);
          }
          this.dialog.set(null);
          this.clearPickedImages();
          this.clearPickedVideos();
          if (this.page() === 1) this.retryLoad();
          else this.page.set(1);
          // CHANGED (new)
          this.refreshSearch();
        }),
        catchError((error: unknown) => {
          this.toast.showError(this.variantService.getErrorMessage(error));
          return EMPTY;
        }),
        finalize(() => this.isSubmitting.set(false)),
        takeUntilDestroyed(this.destroyRef),
      ).subscribe();
      return;
    }

    const selected = this.selected();
    const variantId = Number(selected?.id);
    const productId = selected?.productId;
    const sellerId = selected?.sellerId ?? VARIANT_UPDATE_SELLER_ID;
    // Some product_variant/get responses omit SELLER_NAME. Keep the same established fallback used for inserts so
    // that a missing display-only field does not block updates to an otherwise valid variant.
    const sellerName = selected?.sellerName?.trim() || VARIANT_SELLER_NAME;
    const weight = v.weight.trim() ? Number(v.weight) : null;
    const price = Number(v.price);
    const stock = Number(v.stock);
    const size = optionalVariantDimension(v.size);
    const color = optionalVariantDimension(v.color);
    const material = optionalVariantDimension(v.material);
    const sizeId = size ? v.sizeId ?? this.lookupId('sizes', size) : null;
    const colorId = color ? v.colorId ?? this.lookupId('colours', color) : null;
    const materialId = material ? v.materialId ?? this.lookupId('materials', material) : null;
    const replacements = [...this.imageReplacements().values()];
    const videoReplacements = [...this.videoReplacements().values()];
    // CHANGED: no longer needs a VARIANT_IMAGE (new variants have their images in product_variant/images/*).
    if (
      !selected ||
      !Number.isSafeInteger(variantId) || variantId <= 0 ||
      productId === null || productId === undefined || !Number.isSafeInteger(productId) || productId <= 0 ||
      !Number.isSafeInteger(sellerId) || sellerId <= 0 ||
      !v.name.trim() || !v.status.trim() ||
      !Number.isFinite(price) || price < 0 ||
      !Number.isSafeInteger(stock) || stock < 0 ||
      (weight !== null && (!Number.isFinite(weight) || weight < 0))
    ) {
      this.error.set(true);
      if (selected && (productId === null || productId === undefined || productId <= 0)) {
        this.toast.showError('The selected variant does not include a valid product ID.');
      }
      return;
    }
    // Update Variant only replaces existing media (no adding): image and video replacements both go through
    // product_variant/update (see VariantMediaReplacements in the service).
    const payload: Omit<ProductVariantUpdatePayload, 'UPDATED_BY'> = {
      VARIANT_ID: variantId,
      PRODUCT_ID: productId,
      VARIANT_NAME: v.name.trim(),
      BARCODE: v.barcode.trim() || null,
      ...(size ? { SIZE: sizeId ?? size } : {}),
      ...(color ? { COLOR: colorId ?? color } : {}),
      ...(material ? { MATERIAL: materialId ?? material } : {}),
      WEIGHT: weight,
      PRICE: price,
      STOCK_QUANTITY: stock,
      VARIANT_IMAGE: selected.imagePath.trim() || null,
      SELLER_ID: sellerId,
      SELLER_NAME: sellerName,
      STATUS: v.status.trim(),
    };

    this.error.set(false);
    this.imageError.set('');
    this.videoError.set('');
    this.isSubmitting.set(true);
    // Image and video replacements are sent together in ONE product_variant/update (its request also carries the
    // variant's details), so a failure changes nothing and every queued replacement stays in the dialog. Without
    // replacements the details are sent only when they changed, as before.
    const imageIds = replacements.map(({ imageId, file }) => ({ id: imageId, file }));
    const videoIds = videoReplacements.map(({ videoId, file }) => ({ id: videoId, file }));
    const saveDetails: Observable<string> = imageIds.length || videoIds.length
      ? this.sellerOnboarding.getSellerIdForCurrentUser(payload.SELLER_ID).pipe(
        switchMap((resolvedSellerId) => this.variantService.replaceVariantMedia(
          { ...payload, SELLER_ID: resolvedSellerId },
          { images: imageIds, videos: videoIds },
        )),
        map((result) => result.message),
      )
      : this.variantDetailsChanged(selected, v)
        ? this.sellerOnboarding.getSellerIdForCurrentUser(payload.SELLER_ID).pipe(
          switchMap((resolvedSellerId) => this.variantService.updateVariant({ ...payload, SELLER_ID: resolvedSellerId })),
        )
        : of('');
    saveDetails.pipe(
      tap((message) => {
        this.clearImageReplacements();
        this.clearVideoReplacements();
        if (imageIds.length) this.forgetListImage(selected.id);
        if (this.page() === 1) this.retryLoad();
        else this.page.set(1);
        // CHANGED (new)
        this.refreshSearch();
        const changed = [
          imageIds.length ? countLabel(imageIds.length, 'image') + ' replaced' : '',
          videoIds.length ? countLabel(videoIds.length, 'video') + ' replaced' : '',
        ]
          .filter(Boolean).join(' and ');
        const successMessage = message || 'Variant updated successfully.';
        this.toast.showSuccess(changed ? `${sentence(successMessage)} ${changed}.` : successMessage);
        this.dialog.set(null);
        this.resetImageState();
      }),
      catchError((error: unknown) => {
        this.toast.showError(this.variantService.getErrorMessage(error));
        return EMPTY;
      }),
      finalize(() => this.isSubmitting.set(false)),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe();
  }

  /**
   * The seller fields of an Add Variant request. A Seller login: its own SELLER_ID (from its seller record, as before)
   * and SELLER_NAME. An Admin login: none, so its request leaves both fields out (never null, empty or a placeholder
   * ID such as 1).
   */
  // CHANGED (new): an Admin's insert sent SELLER_ID 1 and SELLER_NAME "Arun Kumar".
  private addVariantSeller(): Observable<Pick<ProductVariantInsertPayload, 'SELLER_ID' | 'SELLER_NAME'>> {
    if (!this.isSeller()) return of({});
    return this.sellerOnboarding.getSellerIdForCurrentUser(VARIANT_SELLER_ID).pipe(
      map((sellerId) => ({ SELLER_ID: sellerId, SELLER_NAME: VARIANT_SELLER_NAME })),
    );
  }

  /**
   * Creates a single variant without SIZE, then adds its media to the new VARIANT_ID: the videos first, through
   * product_variant/update's `new_videos` (addVariantVideos), then the images through the established image route.
   * The videos go first because that update carries the variant's fields, VARIANT_IMAGE (still none) included, so it
   * can never clear an image the image upload set. A failed upload of one kind does not stop the other.
   */
  // CHANGED: also the videos (they needed a size before).
  private insertSizeLessVariant(
    payload: ProductVariantInsertPayload,
    files: readonly File[],
    videos: readonly File[] = [],
  ): Observable<SizeLessInsertOutcome> {
    return this.variantService.loadProductVariants(payload.PRODUCT_ID).pipe(
      map((variants) => new Set(variants.map((variant) => variant.id))),
      catchError(() => of(null as ReadonlySet<string> | null)),
      switchMap((before) => this.addVariantSeller().pipe(
        switchMap((seller) => this.variantService.insertVariant({ ...payload, ...seller }).pipe(
          switchMap((result) => {
            const variantIds$ = result.variantIds.length === 1
              ? of(result.variantIds)
              : this.variantService.findCreatedVariantIds(payload.PRODUCT_ID, before, payload.VARIANT_NAME, []);
            return variantIds$.pipe(
              switchMap((variantIds) => {
                const variantId = variantIds[0];
                if (!variantId) {
                  const unknownId = (kind: string) => `The new variant ID was not returned, so its ${kind} could not be associated.`;
                  return of<SizeLessInsertOutcome>({
                    result,
                    imageUploadError: unknownId('images'),
                    videoUploadError: videos.length ? unknownId('videos') : null,
                  });
                }
                const uploadError = (error: unknown) => of(this.variantService.getErrorMessage(error));
                const videoUpload$ = videos.length
                  ? this.variantService.addVariantVideos({
                    VARIANT_ID: variantId,
                    PRODUCT_ID: payload.PRODUCT_ID,
                    VARIANT_NAME: payload.VARIANT_NAME,
                    BARCODE: payload.BARCODE,
                    ...(payload.COLOR !== undefined ? { COLOR: payload.COLOR } : {}),
                    ...(payload.MATERIAL !== undefined ? { MATERIAL: payload.MATERIAL } : {}),
                    WEIGHT: payload.WEIGHT,
                    PRICE: payload.PRICE,
                    STOCK_QUANTITY: payload.STOCK_QUANTITY,
                    VARIANT_IMAGE: null,
                    // As in the insert: a Seller's SELLER_ID and SELLER_NAME, none for an Admin.
                    ...seller,
                    // A new variant is active (Add Variant has no status field).
                    STATUS: 'ACTIVE',
                  }, videos).pipe(map(() => null), catchError(uploadError))
                  : of(null);
                return videoUpload$.pipe(
                  switchMap((videoUploadError) => this.variantService.insertVariantImages(payload.PRODUCT_ID, variantId, files).pipe(
                    map(() => null),
                    catchError(uploadError),
                    map((imageUploadError): SizeLessInsertOutcome => ({ result, imageUploadError, videoUploadError })),
                  )),
                );
              }),
            );
          }),
        )),
      )),
    );
  }

  private variantDetailsChanged(
    selected: ProductVariant,
    values: ReturnType<typeof this.form>,
  ): boolean {
    return values.name.trim() !== selected.name ||
      (values.barcode.trim() || '') !== selected.barcode ||
      optionalVariantDimension(values.size) !== optionalVariantDimension(selected.size) ||
      optionalVariantDimension(values.color) !== optionalVariantDimension(selected.color) ||
      optionalVariantDimension(values.material) !== optionalVariantDimension(selected.material) ||
      values.weight.trim() !== selected.weight.trim() ||
      Number(values.price) !== selected.price ||
      Number(values.stock) !== selected.stock ||
      values.status.trim() !== selected.status;
  }

  // ---- CHANGED (new): the Edit dialog's uploaded images: retry, replace, delete ----

  protected retrySavedImages(): void {
    const variant = this.selected();
    if (variant) this.savedImagesFor.next(variant);
  }

  /** True while the variant is saved or another image is replaced or deleted. */
  protected imageActionsLocked(): boolean {
    return this.isSubmitting() || this.busyImageId() !== null;
  }

  /** Queues an image replacement and previews it locally. The image API runs only from Update Variant submit. */
  protected replaceSavedImage(image: VariantImage, event: Event): void {
    const input = event.target instanceof HTMLInputElement ? event.target : null;
    const file = input?.files?.[0] ?? null;
    if (input) input.value = '';
    const variant = this.selected();
    if (!file || image.id === null || !variant || this.imageActionsLocked()) return;
    const reason = variantImageFileError(file);
    if (reason) {
      this.toast.showError(`${file.name}: ${reason}`);
      return;
    }
    const current = this.imageReplacements().get(image.id);
    if (current?.preview) URL.revokeObjectURL(current.preview);
    let preview: string | null = null;
    try { preview = URL.createObjectURL(file); } catch { /* Keep the file queued even if preview creation fails. */ }
    this.imageReplacements.update((replacements) => new Map(replacements).set(image.id!, {
      imageId: image.id!, file, preview,
    }));
  }

  protected imageReplacement(image: VariantImage): PendingVariantImageReplacement | null {
    return image.id === null ? null : this.imageReplacements().get(image.id) ?? null;
  }

  /** Queues a video replacement and previews it locally. The API runs only from Update Variant submit. */
  protected replaceSavedVideo(video: VariantVideo, event: Event): void {
    const input = event.target instanceof HTMLInputElement ? event.target : null;
    const file = input?.files?.[0] ?? null;
    if (input) input.value = '';
    const videoId = video.id;
    if (!file || videoId === null || !this.selected() || this.imageActionsLocked()) return;
    const reason = variantVideoFileError(file);
    if (reason) {
      this.toast.showError(`${file.name}: ${reason}`);
      return;
    }
    const current = this.videoReplacements().get(videoId);
    if (current?.preview) URL.revokeObjectURL(current.preview);
    let preview: string | null = null;
    try { preview = URL.createObjectURL(file); } catch { /* Keep the file queued even if preview creation fails. */ }
    this.videoReplacements.update((replacements) => new Map(replacements).set(videoId, { videoId, file, preview }));
  }

  protected videoReplacement(video: VariantVideo): PendingVariantVideoReplacement | null {
    return video.id === null ? null : this.videoReplacements().get(video.id) ?? null;
  }

  protected undoVideoReplacement(video: VariantVideo): void {
    if (video.id !== null && !this.isSubmitting()) this.clearVideoReplacements([video.id]);
  }

  protected undoImageReplacement(image: VariantImage): void {
    if (image.id !== null && !this.isSubmitting()) this.clearImageReplacements([image.id]);
  }

  protected replacementPreviewFailed(image: VariantImage): void {
    const replacement = this.imageReplacement(image);
    if (!replacement || this.isSubmitting()) return;
    this.clearImageReplacements([replacement.imageId]);
    this.toast.showError(`${replacement.file.name}: This file could not be read as an image. Choose another file.`);
  }

  /** Asks to confirm deleting one uploaded image (not the variant). */
  protected askDeleteImage(image: VariantImage): void {
    if (image.id === null || this.imageActionsLocked()) return;
    this.imageToDelete.set(image);
  }

  protected cancelDeleteImage(): void {
    if (this.busyImageId() !== null) return;
    this.imageToDelete.set(null);
  }

  /** Deletes the confirmed image (product_variant/images/delete), then reloads the images. */
  protected confirmDeleteImage(): void {
    const image = this.imageToDelete();
    const variant = this.selected();
    const keys = variant ? variantKeys(variant) : null;
    if (!image || image.id === null || !variant || !keys || this.imageActionsLocked()) return;
    const imageId = image.id;
    this.busyImageId.set(imageId);
    this.variantService.deleteVariantImage(keys.productId, keys.variantId, imageId).pipe(
      tap((message) => {
        this.toast.showSuccess(message);
        this.imageToDelete.set(null);
        this.savedImages.update((state) => ({ ...state, images: state.images.filter((entry) => entry.id !== imageId) }));
        this.savedImagesFor.next(variant);
      }),
      catchError((error: unknown) => {
        this.toast.showError(this.variantService.getErrorMessage(error));
        return EMPTY;
      }),
      finalize(() => this.busyImageId.set(null)),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe();
  }

  protected confirmDelete(): void {
    if (this.isSubmitting()) return;
    const selected = this.selected();
    const variantId = Number(selected?.id);
    const productId = selected?.productId;
    if (!selected || !Number.isSafeInteger(variantId) || variantId <= 0) {
      this.toast.showError('The selected variant does not include a valid variant ID.');
      return;
    }
    if (productId === null || productId === undefined || !Number.isSafeInteger(productId) || productId <= 0) {
      this.toast.showError('The selected variant does not include a valid product ID.');
      return;
    }

    this.isSubmitting.set(true);
    this.variantService.deleteVariant({ PRODUCT_ID: productId, VARIANT_ID: variantId }).pipe(
      tap((message) => {
        this.toast.showSuccess(message);
        this.variants.update((variants) => variants.filter((variant) => variant.id !== selected.id));
        this.totalVariants.update((total) => total === null ? null : Math.max(0, total - 1));
        this.selected.set(null);
        this.dialog.set(null);
        if (this.page() > 1 && this.variants().length === 0) {
          this.page.update((page) => page - 1);
        } else {
          this.retryLoad();
        }
        // CHANGED (new)
        this.refreshSearch();
      }),
      catchError((error: unknown) => {
        this.toast.showError(this.variantService.getErrorMessage(error));
        return EMPTY;
      }),
      finalize(() => this.isSubmitting.set(false)),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe();
  }
  protected setPage(n: number): void {
    const lastPage = this.totalPages();
    if (Number.isSafeInteger(n) && n >= 1 && (lastPage === undefined || n <= lastPage)) this.page.set(n);
  }
}
