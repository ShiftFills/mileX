import {
  ChangeDetectionStrategy, Component, DestroyRef, HostListener, computed, inject, linkedSignal, signal,
} from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import {
  EMPTY, Observable, Subject, catchError, concatMap, distinctUntilChanged, expand, finalize, from, map, mergeMap, of,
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
  ProductVariantInsertResult,
  ProductVariantLookup,
  ProductVariantLookupOption,
  ProductVariant,
  ProductVariantInsertPayload,
  ProductVariantPage,
  ProductVariantService,
  ProductVariantUpdatePayload,
  VariantImage,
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

/** The Edit dialog's images of the variant (product_variant/images/get). */
// CHANGED (new)
type SavedImagesState = {
  status: 'idle' | 'loading' | 'success' | 'error';
  images: VariantImage[];
  error: string | null;
};

/** How the picked images reached the variant records: `expected` records, `uploaded` of them got them. */
// CHANGED (new)
interface ImageUploadOutcome {
  expected: number;
  uploaded: number;
  errors: string[];
}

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
  /** Images picked in the Add / Edit dialog, uploaded on save once the variant's VARIANT_ID is known. */
  protected readonly pickedImages = signal<PickedVariantImage[]>([]);
  private nextPickedImageId = 1;
  protected readonly maxImages = MAX_VARIANT_IMAGES;
  protected readonly imageTypes = VARIANT_IMAGE_TYPES.join(',');
  protected readonly uploadingImages = signal(false);
  /** Variant records whose images are uploaded so far, of all (Add with several sizes uploads to each). */
  private readonly uploadProgress = signal<{ done: number; total: number } | null>(null);
  /** The Edit dialog's uploaded images of the selected variant. */
  protected readonly savedImages = signal<SavedImagesState>(EMPTY_SAVED_IMAGES);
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
    if (!this.uploadingImages()) return 'Saving…';
    const progress = this.uploadProgress();
    return progress && progress.total > 1
      ? `Uploading images (${Math.min(progress.done + 1, progress.total)} of ${progress.total})…`
      : 'Uploading images…';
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
    this.destroyRef.onDestroy(() => this.clearPickedImages());
  }

  /**
   * Shows these variants' images: their VARIANT_IMAGE (signed S3 URL or legacy /uploads URL), else, for a variant
   * without one, its first image from product_variant/images/get (asked once per variant).
   */
  // CHANGED (new)
  private showVariantImages(variants: readonly ProductVariant[]): void {
    this.variantImages.show(variants.map(variantImageSource));
    const known = this.listImages();
    const missing = variants.filter((variant) => !variant.imagePath.trim() && !known.has(variant.id));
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
  // CHANGED: also loads the variant's uploaded images (product_variant/images/get).
  protected openEdit(row: ProductVariant): void {
    this.selected.set(row);
    this.form.set({ ...emptyForm(), name: row.name, sku: row.sku, barcode: row.barcode, size: row.size, color: row.color, material: row.material, weight: row.weight, price: String(row.price), stock: String(row.stock), status: row.status });
    this.resetImageState();
    this.savedImages.set({ status: 'loading', images: [], error: null });
    this.dialog.set('edit');
    this.menu.set(null);
    this.menuPosition.set(null);
    this.loadVariantLookups();
    this.savedImagesFor.next(row);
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
    this.clearPickedImages();
    this.savedImagesFor.next(null);
    this.savedImages.set(EMPTY_SAVED_IMAGES);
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

  /**
   * Uploads the picked images to each of these variant records (product_variant/images/insert, one request per
   * VARIANT_ID, one after another), so every record owns its own copy. `expected` is the number of records the save
   * meant to reach; a record whose ID was not found counts as not uploaded. Never fails: errors are collected.
   */
  // CHANGED (new)
  private uploadPickedImages(
    productId: number,
    variantIds: readonly number[],
    files: readonly File[],
    expected: number,
  ): Observable<ImageUploadOutcome> {
    if (!variantIds.length) return of({ expected, uploaded: 0, errors: [] });
    this.uploadingImages.set(true);
    this.uploadProgress.set({ done: 0, total: variantIds.length });
    return from(variantIds).pipe(
      concatMap((variantId) =>
        this.variantService.insertVariantImages(productId, variantId, files).pipe(
          map(() => null as string | null),
          catchError((error: unknown) => of(this.variantService.getErrorMessage(error))),
          tap(() => this.uploadProgress.update((progress) => progress && { ...progress, done: progress.done + 1 })),
        ),
      ),
      toArray(),
      map((results) => ({
        expected,
        uploaded: results.filter((result) => result === null).length,
        errors: results.filter((result): result is string => result !== null),
      })),
      finalize(() => {
        this.uploadingImages.set(false);
        this.uploadProgress.set(null);
      }),
    );
  }

  /** The product's VARIANT_IDs before an insert (null when they cannot be read; the insert still goes ahead). */
  // CHANGED (new)
  private existingVariantIds(productId: number): Observable<ReadonlySet<string> | null> {
    return this.variantService.loadProductVariants(productId).pipe(
      map((variants): ReadonlySet<string> | null => new Set(variants.map((variant) => variant.id))),
      catchError(() => of(null)),
    );
  }

  /**
   * The VARIANT_IDs an insert created: the ones its answer reports when there is one per expected record, else the
   * ones read back from the product's variants (findCreatedVariantIds). Never fails ([] when none can be found).
   */
  // CHANGED (new)
  private createdVariantIds(
    result: ProductVariantInsertResult,
    productId: number,
    before: ReadonlySet<string> | null,
    variantName: string,
    sizeIds: readonly number[],
  ): Observable<number[]> {
    if (result.variantIds.length === (sizeIds.length || 1)) return of(result.variantIds);
    return this.variantService
      .findCreatedVariantIds(productId, before, variantName, sizeIds)
      .pipe(catchError(() => of([] as number[])));
  }

  /** One toast for an added variant: its images reached every record, or which part did not. */
  // CHANGED (new)
  private reportAddOutcome(message: string, upload: ImageUploadOutcome, imageCount: number): void {
    const images = countLabel(imageCount, 'image');
    if (upload.uploaded === upload.expected) {
      this.toast.showSuccess(
        upload.expected > 1
          ? `${sentence(message)} ${images} uploaded to each of its ${upload.expected} sizes.`
          : `${sentence(message)} ${images} uploaded.`,
      );
      return;
    }
    const missing = upload.expected - upload.uploaded;
    const scope = upload.expected > 1 ? ` for ${missing} of its ${upload.expected} sizes` : '';
    const reason = upload.errors[0] ?? 'The new variant record could not be found.';
    this.toast.showError(
      `${sentence(message)} Its images could not be uploaded${scope}. ${sentence(reason)} Add them from the variant's Edit.`,
    );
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

      // CHANGED: the API spec's body: SIZE (every selected SIZE_ID; one variant record per size), COLOR and MATERIAL
      // IDs, VARIANT_IMAGE null. The images are uploaded after the insert, to each created VARIANT_ID.
      const payload: Omit<ProductVariantInsertPayload, 'CREATED_BY'> = {
        VARIANT_NAME: v.name.trim(),
        BARCODE: v.barcode.trim() || null,
        ...(sizeIds.length ? { SIZE: sizeIds } : {}),
        ...(v.colorId !== null && hasVariantDimensionSelection(v.color, v.colorId) ? { COLOR: v.colorId } : {}),
        ...(v.materialId !== null && hasVariantDimensionSelection(v.material, v.materialId) ? { MATERIAL: v.materialId } : {}),
        WEIGHT: weight,
        PRICE: price,
        STOCK_QUANTITY: stock,
        VARIANT_IMAGE: null,
        PRODUCT_ID: productId,
        SELLER_ID: VARIANT_SELLER_ID,
        SELLER_NAME: VARIANT_SELLER_NAME,
      };
      const expected = sizeIds.length || 1;

      this.error.set(false);
      this.imageError.set('');
      this.isSubmitting.set(true);
      this.sellerOnboarding.getSellerIdForCurrentUser(payload.SELLER_ID).pipe(
        // CHANGED: the product's variants are read first, so the records this insert creates can be told apart.
        switchMap((sellerId) =>
          this.existingVariantIds(productId).pipe(
            switchMap((before) =>
              this.variantService.insertVariant({ ...payload, SELLER_ID: sellerId }).pipe(
                // From here the variant exists: nothing below may fail the save (a retry would add it twice).
                switchMap((result) =>
                  this.createdVariantIds(result, productId, before, payload.VARIANT_NAME, sizeIds).pipe(
                    switchMap((variantIds) => this.uploadPickedImages(productId, variantIds, files, expected)),
                    map((upload) => ({ message: result.message, upload })),
                  ),
                ),
              ),
            ),
          ),
        ),
        tap(({ message, upload }) => {
          this.reportAddOutcome(message, upload, files.length);
          this.dialog.set(null);
          this.clearPickedImages();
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
    const sellerName = selected?.sellerName?.trim();
    const weight = v.weight.trim() ? Number(v.weight) : null;
    const price = Number(v.price);
    const stock = Number(v.stock);
    const size = optionalVariantDimension(v.size);
    const color = optionalVariantDimension(v.color);
    const material = optionalVariantDimension(v.material);
    const sizeId = size ? v.sizeId ?? this.lookupId('sizes', size) : null;
    const colorId = color ? v.colorId ?? this.lookupId('colours', color) : null;
    const materialId = material ? v.materialId ?? this.lookupId('materials', material) : null;
    // CHANGED: no longer needs a VARIANT_IMAGE (new variants have their images in product_variant/images/*).
    if (
      !selected ||
      !Number.isSafeInteger(variantId) || variantId <= 0 ||
      productId === null || productId === undefined || !Number.isSafeInteger(productId) || productId <= 0 ||
      !sellerName ||
      !v.name.trim() || !v.status.trim() ||
      !Number.isFinite(price) || price < 0 ||
      !Number.isSafeInteger(stock) || stock < 0 ||
      (weight !== null && (!Number.isFinite(weight) || weight < 0))
    ) {
      this.error.set(true);
      if (selected && (productId === null || productId === undefined || productId <= 0)) {
        this.toast.showError('The selected variant does not include a valid product ID.');
      } else if (selected && !sellerName) {
        this.toast.showError('The selected variant does not include a seller name.');
      }
      return;
    }
    // CHANGED: the API spec's body: SIZE / COLOR / MATERIAL carry the lookup ID (the text when no option matches, as
    // before), VARIANT_IMAGE keeps the saved single image (null when none), UPDATED_BY is added by the service.
    // New images are not sent here: they go to product_variant/images/insert after the update.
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
      SELLER_ID: VARIANT_UPDATE_SELLER_ID,
      SELLER_NAME: sellerName,
      STATUS: v.status.trim(),
    };

    this.error.set(false);
    this.imageError.set('');
    this.isSubmitting.set(true);
    this.sellerOnboarding.getSellerIdForCurrentUser(payload.SELLER_ID).pipe(
      switchMap((sellerId) => this.variantService.updateVariant({ ...payload, SELLER_ID: sellerId })),
      // CHANGED (new): then the picked images, to this variant.
      switchMap((message) =>
        files.length
          ? this.uploadPickedImages(productId, [variantId], files, 1).pipe(map((upload) => ({ message, upload })))
          : of({ message, upload: null }),
      ),
      tap(({ message, upload }) => {
        if (upload) this.forgetListImage(selected.id);
        if (this.page() === 1) this.retryLoad();
        else this.page.set(1);
        // CHANGED (new)
        this.refreshSearch();
        if (upload && upload.uploaded < upload.expected) {
          // The details are saved; the dialog stays open with the picked images, so Update Variant tries again.
          this.toast.showError(
            `${sentence(message)} The new images could not be uploaded. ${sentence(upload.errors[0] ?? '')} Try again.`,
          );
          this.imageError.set('The new images were not uploaded. Update Variant tries again.');
          this.savedImagesFor.next(selected);
          return;
        }
        this.toast.showSuccess(files.length ? `${sentence(message)} ${countLabel(files.length, 'image')} uploaded.` : message);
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

  // ---- CHANGED (new): the Edit dialog's uploaded images: retry, replace, delete ----

  protected retrySavedImages(): void {
    const variant = this.selected();
    if (variant) this.savedImagesFor.next(variant);
  }

  /** True while the variant is saved or another image is replaced or deleted. */
  protected imageActionsLocked(): boolean {
    return this.isSubmitting() || this.busyImageId() !== null;
  }

  /** Replaces one uploaded image with the picked file (product_variant/images/update), then reloads the images. */
  protected replaceSavedImage(image: VariantImage, event: Event): void {
    const input = event.target instanceof HTMLInputElement ? event.target : null;
    const file = input?.files?.[0] ?? null;
    if (input) input.value = '';
    const variant = this.selected();
    const keys = variant ? variantKeys(variant) : null;
    if (!file || image.id === null || !variant || !keys || this.imageActionsLocked()) return;
    const reason = variantImageFileError(file);
    if (reason) {
      this.toast.showError(`${file.name}: ${reason}`);
      return;
    }
    this.busyImageId.set(image.id);
    this.variantService.updateVariantImage(keys.productId, keys.variantId, image.id, file).pipe(
      tap((message) => {
        this.toast.showSuccess(message);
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
