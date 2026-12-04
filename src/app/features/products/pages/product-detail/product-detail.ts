import { HttpErrorResponse } from '@angular/common/http';
import { CurrencyPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { APP_ROUTES } from '@core/constants/app-routes';
import { CHECKOUT_CART_ID_PARAM } from '@core/constants/checkout';
import { STORAGE_KEYS } from '@core/constants/storage-keys';
import { AuthService } from '@core/services/auth.service';
import { CartService } from '@core/services/cart.service';
import { ProductImageDisplayService } from '@core/services/product-image-display.service';
import { StorageService } from '@core/services/storage.service';
import { ToastService } from '@core/services/toast.service';
import { ProductVariant, ProductVariantService } from '@features/admin/services/product-variant.service';
import { ShoppingCartService } from '@features/cart/services/shopping-cart.service';
import { Alert } from '@shared/components/alert/alert';
import { Badge } from '@shared/components/badge/badge';
import { Button } from '@shared/components/button/button';
import { Card } from '@shared/components/card/card';
import { Dialog } from '@shared/components/dialog/dialog';
import { Input } from '@shared/components/input/input';
import { LoadingSpinner } from '@shared/components/loading-spinner/loading-spinner';
import { ProductCard } from '@shared/components/product-card/product-card';
import { CartInsertPayload, CartItem, Product } from '@shared/models';
import { EMPTY, catchError, distinctUntilChanged, finalize, map, of, switchMap, tap } from 'rxjs';
import { ProductGallery } from '../../components/product-gallery/product-gallery';
import { ProductInfoNames, ProductInfoTabs } from '../../components/product-info-tabs/product-info-tabs';
import { ProductVariantDetails } from '../../components/product-variant-details/product-variant-details';
import { ProductVariantSelector, variantImageSource } from '../../components/product-variant-selector/product-variant-selector';
import { ProductService } from '../../services/product.service';
import { WishlistService } from '../../services/wishlist.service';

const PINCODE_PATTERN = /^[1-9]\d{5}$/;
const RELATED_COUNT = 4;
const CATEGORY_PREFIX = 'category-';

// CHANGED (new): state of the product_variant/get call (moved here from the info tabs, which no longer show variants).
type VariantLoadStatus = 'idle' | 'loading' | 'success' | 'error';

/**
 * What a customer reads when the product or its options cannot be loaded. The backend's own text (e.g. "Access token
 * is required") is never shown on this storefront page.
 */
// CHANGED (new)
const PRODUCT_LOAD_ERROR = 'This product could not be loaded. Please try again.';
const VARIANTS_LOAD_ERROR = 'Product options could not be loaded. Please try again.';
const CART_ERROR = 'The item could not be added to the cart. Please try again.';

/** A 401 / 403: the request needs a signed-in user (a guest, or a session that has just ended). */
// CHANGED (new)
function isAuthError(error: unknown): boolean {
  return error instanceof HttpErrorResponse && (error.status === 401 || error.status === 403);
}

/** DISCOUNT, TAX and TOTAL_AMOUNT sent to shopping_cart/insert. */
interface CartAmounts {
  discount: number;
  tax: number;
  total: number;
}

/** The shopping_cart/insert body for one product (the service adds CUSTOMER_ID and CREATED_BY). */
// CHANGED (new)
type CartRequest = Omit<CartInsertPayload, 'CUSTOMER_ID' | 'CREATED_BY'>;

// ---- CHANGED (new): Buy Now ----

/** Shown when Buy Now added the item but its cart row could not be read back, so checkout cannot open. */
const BUY_NOW_CHECKOUT_ERROR = 'The item is in your cart, but checkout could not be opened. Please continue from your cart.';
/** Shown when a Buy Now resumed after Login asks for an option this product no longer offers. */
const BUY_NOW_OPTION_GONE = 'The option you chose is no longer available. Please choose again.';
/** How long a guest's Buy Now waits for them to sign in. */
const BUY_NOW_RESUME_MS = 15 * 60 * 1000;

/** A guest's Buy Now, kept while they sign in (STORAGE_KEYS.buyNow), so this page can carry on to checkout. */
interface PendingBuyNow {
  productId: string;
  /** The selected variant's ID; null when none was selected (a guest's options do not load). */
  variantId: string | null;
  size: string | null;
  quantity: number;
  /** Date.now() when it was saved. */
  savedAt: number;
}

function pendingBuyNow(value: unknown): PendingBuyNow | null {
  if (typeof value !== 'object' || value === null) return null;
  const { productId, variantId, size, quantity, savedAt } = value as Record<string, unknown>;
  const optionalText = (entry: unknown): entry is string | null => entry === null || typeof entry === 'string';
  return typeof productId === 'string' && optionalText(variantId) && optionalText(size) &&
    Number.isSafeInteger(quantity) && (quantity as number) > 0 && typeof savedAt === 'number'
    ? { productId, variantId, size, quantity: quantity as number, savedAt }
    : null;
}

/**
 * The cart row a Buy Now insert made: shopping_cart/insert returns no CART_ID, so it is looked up in shopping_cart/get
 * as a row of this product and variant (not saved for later) that was not in the cart before, the newest when there
 * are several (the same rule AddressService.add uses for a new address). When the backend added to a row that was
 * already there, it is the newest such row.
 */
function buyNowRow(items: readonly CartItem[], request: CartRequest, knownCartIds: ReadonlySet<string>): CartItem | undefined {
  const rows = items.filter(({ product, apiDetails }) =>
    apiDetails !== undefined && !apiDetails.saveForLater && product.id === String(request.PRODUCT_ID) &&
    (apiDetails.variant?.id === undefined || apiDetails.variant.id === String(request.PRODUCT_VARIANT_ID)));
  const added = rows.filter((row) => !knownCartIds.has(row.apiDetails!.cartId));
  return (added.length ? added : rows).reduce<CartItem | undefined>(
    (newest, row) => (!newest || Number(row.apiDetails!.cartId) > Number(newest.apiDetails!.cartId) ? row : newest),
    undefined,
  );
}

@Component({
  selector: 'app-product-detail',
  imports: [Alert, Badge, Button, Card, CurrencyPipe, Dialog, Input, LoadingSpinner, ProductCard, ProductGallery, ProductInfoTabs, ProductVariantDetails, ProductVariantSelector, RouterLink],
  // CHANGED (new): product and variant images from S3 (signed URLs), shared with Home and All Products.
  providers: [ProductImageDisplayService],
  templateUrl: './product-detail.html',
  styleUrl: './product-detail.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProductDetail {
  protected readonly routes = APP_ROUTES;
  protected readonly id = input.required<string>();
  protected readonly quantity = signal(1);
  protected readonly addedToCart = signal(false);
  /** True while the shopping_cart/insert request is in flight; blocks duplicate clicks. */
  protected readonly adding = signal(false);
  /** True while Buy Now adds the item and reads its cart row back (its button shows the loader). */
  // CHANGED (new)
  protected readonly buyingNow = signal(false);
  protected readonly selectedColor = signal<string | null>(null);
  protected readonly selectedSize = signal<string | null>(null);
  protected readonly pincode = signal('');
  protected readonly deliveryMessage = signal<{ ok: boolean; text: string } | null>(null);
  protected readonly sizeGuideOpen = signal(false);
  protected readonly selectionError = signal('');
  protected readonly sizeChart = [
    { size: 'S', bust: '34', waist: '28' },
    { size: 'M', bust: '36', waist: '30' },
    { size: 'L', bust: '38', waist: '32' },
    { size: 'XL', bust: '40', waist: '34' },
    { size: 'XXL', bust: '42', waist: '36' },
  ];

  protected readonly wishlist = inject(WishlistService);
  protected readonly cart = inject(CartService);
  private readonly shoppingCart = inject(ShoppingCartService);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  // CHANGED (new): keeps a guest's Buy Now while they sign in.
  private readonly storage = inject(StorageService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly router = inject(Router);
  private readonly productService = inject(ProductService);
  private readonly variantService = inject(ProductVariantService);
  // CHANGED (new): each product's and variant's own image (signed S3 URL from its PRODUCT_IMAGE / VARIANT_IMAGE).
  protected readonly productImages = inject(ProductImageDisplayService);

  // CHANGED: the viewed product is loaded by its PRODUCT_ID (products/get?PRODUCT_ID=<id>). It used to be looked
  // up in the full catalog, which does not contain most products, so the page showed "Product not found".
  protected readonly productStatus = signal<'loading' | 'success' | 'error'>('loading');
  protected readonly productError = signal('');
  private readonly loadedProduct = signal<Product | null>(null);
  private readonly productRetry = signal(0);
  protected readonly product = this.loadedProduct.asReadonly();

  // CHANGED (new): product_variant/get state for the viewed product.
  protected readonly variantStatus = signal<VariantLoadStatus>('idle');
  protected readonly variantError = signal('');
  private readonly loadedVariants = signal<readonly ProductVariant[]>([]);
  private readonly variantRetry = signal(0);
  protected readonly selectedVariantId = signal<string | null>(null);
  /** Category name from the public category lookup, used when products/get sends no CATEGORY_NAME. */
  private readonly lookedUpCategory = signal('');

  /** Variants a customer can choose: only this product's (PRODUCT_ID) and only STATUS "ACTIVE". */
  // CHANGED (new)
  protected readonly variants = computed(() => {
    const productId = Number(this.id());
    return this.loadedVariants().filter(
      (variant) => variant.productId === productId && variant.status.trim().toUpperCase() === 'ACTIVE',
    );
  });
  protected readonly selectedVariant = computed(
    () => this.variants().find((variant) => variant.id === this.selectedVariantId()) ?? null,
  );

  // CHANGED (new): what the buy box shows. A selected variant supplies price and stock; otherwise the product does.
  protected readonly price = computed(() => this.selectedVariant()?.price ?? this.product()?.price ?? 0);
  protected readonly inStock = computed(() => {
    const variant = this.selectedVariant();
    return variant ? variant.stock > 0 : (this.product()?.inStock ?? false);
  });
  protected readonly stockLeft = computed(() => this.selectedVariant()?.stock ?? this.product()?.stockLeft);
  protected readonly lowStock = computed(() => {
    const left = this.stockLeft();
    return left !== undefined && left > 0 && left <= 5;
  });
  /** Add to Cart / Buy Now are off when out of stock, while adding, and while the variants load. */
  protected readonly cartBlocked = computed(
    () => !this.inStock() || this.adding() || this.variantStatus() === 'loading',
  );
  /**
   * The gallery heart is off while the variants load (no variant is selected yet, so it would save none) and while
   * its own request runs.
   */
  // CHANGED (new)
  protected readonly wishlistBlocked = computed(() => {
    const item = this.product();
    return this.variantStatus() === 'loading' || (!!item && this.wishlist.isPending(item.id));
  });
  protected readonly productNames = computed<ProductInfoNames>(() => {
    const item = this.product();
    return {
      category: item?.categoryName ?? this.lookedUpCategory(),
      subCategory: item?.subCategoryName ?? '',
      brand: item?.brandName ?? '',
    };
  });

  /** The viewed product's own image (signed S3 URL, API image URL or legacy path), or null. */
  // CHANGED (new)
  protected readonly productImage = computed(() => {
    const item = this.product();
    return item ? this.productImages.src(item) : null;
  });
  /** Each variant's own image URL (signed S3 URL or legacy /uploads URL), by variant ID. */
  // CHANGED (new)
  protected readonly variantImageUrls = computed(() => {
    const urls = new Map<string, string>();
    for (const variant of this.variants()) {
      const src = this.productImages.src(variantImageSource(variant));
      if (src) urls.set(variant.id, src);
    }
    return urls;
  });
  /** Shown by a variant card without an image of its own: the product's image (stock image if it has none). */
  // CHANGED (new)
  protected readonly variantFallbackImage = computed(() => this.productImage() ?? this.product()?.imageUrl ?? '');

  // CHANGED: the selected variant's image comes first; the gallery skips it if it fails to load.
  // CHANGED: both come from S3 when stored there; a product without any image shows the gallery placeholder
  // (it used to show the catalog's stock image).
  protected readonly images = computed(() => {
    if (!this.product()) return [];
    const productImage = this.productImage();
    const productImages = productImage ? [productImage] : [];
    const variant = this.selectedVariant();
    const variantImage = variant ? this.variantImageUrls().get(variant.id) ?? '' : '';
    return variantImage && !productImages.includes(variantImage) ? [variantImage, ...productImages] : productImages;
  });
  /** True while the product's or the selected variant's S3 URL is loading. */
  // CHANGED (new)
  protected readonly imagesLoading = computed(() => {
    const item = this.product();
    const variant = this.selectedVariant();
    return !!item && (this.productImages.loading(item) || (!!variant && this.productImages.loading(variantImageSource(variant))));
  });
  protected readonly colorName = computed(() => this.selectedColor() ?? this.product()?.colors?.[0]?.name ?? '');
  // CHANGED: limited by the selected variant's stock when there is one.
  protected readonly maxQuantity = computed(() => {
    const item = this.product();
    return Math.max(1, Math.min(this.stockLeft() ?? 10, item?.maxOrderQuantity ?? 10));
  });
  // CHANGED: no struck-through price or "% OFF" while a variant is selected (the variant API has no MRP).
  // CHANGED: the product's own "N% OFF" (discountLabel from PRICE and SELLING_PRICE), the same label the listing,
  // Home and Wishlist cards show, instead of a second copy of the formula.
  protected readonly discountLabel = computed(() =>
    this.selectedVariant() ? '' : (this.product()?.discountLabel ?? ''),
  );
  protected readonly related = computed<Product[]>(() => {
    const current = this.product();
    if (!current) return [];
    const others = this.productService.products().filter((item) => item.id !== current.id);
    const sameCategory = others.filter((item) => item.category === current.category);
    const rest = others.filter((item) => item.category !== current.category);
    return [...sameCategory, ...rest].slice(0, RELATED_COUNT);
  });

  constructor() {
    // The full catalog is still used for "You may also like" and to restore the saved cart.
    this.productService.load();
    // CHANGED (new): a signed-in customer's saved items fill their hearts (one wishlist/get read per session).
    this.wishlist.sync();
    // The same component instance is reused when navigating between products (e.g. "You may also like").
    effect(() => {
      this.id();
      untracked(() => this.resetSelection());
    });
    // CHANGED (new): the "You may also like" products' images (keys with a valid URL make no request).
    effect(() => {
      const related = this.related();
      untracked(() => this.productImages.show(related));
    });
    // CHANGED (new): a Buy Now started before signing in carries on once this product and its options are loaded.
    effect(() => {
      const item = this.product();
      if (!item || this.variantStatus() !== 'success' || !this.auth.isAuthenticated()) return;
      untracked(() => this.resumeBuyNow(item));
    });

    // CHANGED (new): loads the viewed product by its PRODUCT_ID (again for another product, or on Try again).
    toObservable(computed(() => ({ id: this.id(), retry: this.productRetry() })))
      .pipe(
        switchMap(({ id }) => {
          this.loadedProduct.set(null);
          this.productError.set('');
          const productId = Number(id);
          if (!id.trim() || !Number.isSafeInteger(productId) || productId <= 0) {
            // Not a product ID: there is nothing to load, so the page shows "Product not found".
            this.productStatus.set('success');
            return EMPTY;
          }
          this.productStatus.set('loading');
          return this.productService.loadProduct(productId).pipe(
            tap((item) => {
              this.loadedProduct.set(item);
              // CHANGED (new): the product image's signed S3 URL (cached app-wide while valid).
              if (item) this.productImages.show([item]);
              this.productStatus.set('success');
            }),
            // CHANGED: a fixed message (it showed the backend's text).
            catchError(() => {
              this.productError.set(PRODUCT_LOAD_ERROR);
              this.productStatus.set('error');
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe();

    // CHANGED (new): loads the viewed product's variants once per product (and again on Retry).
    toObservable(computed(() => ({ id: this.id(), retry: this.variantRetry() })))
      .pipe(
        switchMap(({ id }) => {
          this.loadedVariants.set([]);
          this.selectedVariantId.set(null);
          this.variantError.set('');
          this.variantStatus.set('loading');
          return this.variantService.loadProductVariants(Number(id)).pipe(
            tap((variants) => {
              this.loadedVariants.set(variants);
              // CHANGED (new): the variant images' signed S3 URLs (one request per distinct key).
              this.productImages.show(variants.map(variantImageSource));
              // Default: the first variant in stock, otherwise the first one.
              const choices = this.variants();
              this.selectedVariantId.set((choices.find((variant) => variant.stock > 0) ?? choices[0])?.id ?? null);
              this.variantStatus.set('success');
            }),
            catchError((error: unknown) => {
              // CHANGED: product_variant/get still asks for an access token (a backend change is pending), so a guest
              // gets a 401. The options are public product data, not the visitor's own, so that is no error here:
              // the page shows the product's own price and stock, with no message. Signed in, the options load.
              if (isAuthError(error)) {
                this.variantStatus.set('success');
                return EMPTY;
              }
              // CHANGED: a fixed message (it showed the backend's text).
              this.variantError.set(VARIANTS_LOAD_ERROR);
              this.variantStatus.set('error');
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe();

    // CHANGED (new): category name from the public (cached) category lookup when products/get has no CATEGORY_NAME.
    toObservable(this.product)
      .pipe(
        map((item) =>
          item && !item.categoryName && item.category.startsWith(CATEGORY_PREFIX)
            ? item.category.slice(CATEGORY_PREFIX.length)
            : null,
        ),
        distinctUntilChanged(),
        switchMap((categoryId) =>
          categoryId === null
            ? of('')
            : this.productService.loadCategories().pipe(
                map((categories) => categories.find((category) => category.id === categoryId)?.label ?? ''),
                catchError(() => of('')),
              ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((name) => this.lookedUpCategory.set(name));
  }

  // CHANGED (new): a variant chip was clicked.
  protected selectVariant(variantId: string): void {
    this.selectedVariantId.set(variantId);
    this.addedToCart.set(false);
    this.quantity.update((value) => Math.min(value, this.maxQuantity()));
  }

  // CHANGED (new): Retry after the variants call failed.
  protected retryVariants(): void {
    this.variantRetry.update((count) => count + 1);
  }

  protected selectColor(name: string): void {
    this.selectedColor.set(name);
  }

  protected selectSize(size: string): void {
    this.selectedSize.set(size);
    this.selectionError.set('');
  }

  protected changeQuantity(step: number): void {
    this.quantity.update((value) => Math.min(this.maxQuantity(), Math.max(1, value + step)));
  }

  protected updateQuantity(event: Event): void {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    const value = Number(input.value);
    if (Number.isInteger(value) && value >= 1 && value <= this.maxQuantity()) {
      this.quantity.set(value);
    } else {
      input.value = String(this.quantity());
    }
  }

  // CHANGED: sends the selected variant (if any); blocked while out of stock or while variants load.
  protected addToCart(): void {
    const item = this.product();
    if (!item || this.cartBlocked() || !this.hasValidSelection(item)) return;
    this.submitToCart(item, this.quantity(), () => this.addedToCart.set(true), this.selectedVariant());
  }

  /**
   * Buy Now orders just this item, with the selected option and quantity. place_order orders cart rows, so the item is
   * added to the cart (shopping_cart/insert, the same body as Add to Cart), its new row is read back
   * (shopping_cart/get), and checkout opens for that row only: Delivery Address, then Payment (`?cartId=`), which
   * orders it with its CART_ID and leaves the rest of the cart as it is. A guest signs in first and comes back here,
   * where it carries on (resumeBuyNow).
   */
  // CHANGED: opened the old demo checkout page (/checkout), which places no real order, after an Add to Cart.
  protected buyNow(): void {
    const item = this.product();
    if (!item || this.cartBlocked() || !this.hasValidSelection(item)) return;
    const variant = this.selectedVariant();
    const quantity = this.quantity();
    if (!this.auth.isAuthenticated()) {
      this.signInToBuyNow(item, variant, quantity);
      return;
    }
    const request = this.cartRequest(item, quantity, variant);
    const customerId = this.auth.customerId();
    if (!request || customerId === undefined) return;

    const knownCartIds = new Set(this.cart.items().flatMap(({ apiDetails }) => (apiDetails ? [apiDetails.cartId] : [])));
    let added = false;
    this.adding.set(true);
    this.buyingNow.set(true);
    this.shoppingCart
      .addItem(request.payload)
      .pipe(
        tap(() => (added = true)),
        switchMap(() => this.shoppingCart.getCart(customerId)),
        finalize(() => {
          this.adding.set(false);
          this.buyingNow.set(false);
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (items) => {
          // The header count and the checkout pages see the new row.
          this.cart.mergeFetchedItems(items);
          const row = buyNowRow(items, request.payload, knownCartIds);
          if (!row?.apiDetails) {
            this.toast.showError(BUY_NOW_CHECKOUT_ERROR);
            return;
          }
          if (row.quantity !== quantity) {
            // The backend added to a row of this option that was already in the cart: that row is what is ordered.
            this.toast.showError(`${request.itemName} was already in your cart, so this order is for a quantity of ${row.quantity}.`);
          }
          void this.router.navigate([this.routes.deliveryAddress], {
            queryParams: { [CHECKOUT_CART_ID_PARAM]: row.apiDetails.cartId },
          });
        },
        error: (error: unknown) => {
          // Added, but the cart could not be read back: the row's CART_ID is unknown, so checkout cannot open.
          if (added) {
            this.toast.showError(BUY_NOW_CHECKOUT_ERROR);
            return;
          }
          // The same messages as Add to Cart; an ended session signs in and carries on afterwards.
          if (isAuthError(error)) {
            if (this.auth.isAuthenticated()) this.toast.showError(CART_ERROR);
            else this.signInToBuyNow(item, variant, quantity);
            return;
          }
          this.toast.showError(this.errorMessage(error));
        },
      });
  }

  protected addRelatedToCart(id: string): void {
    const item = this.productService.findById(id);
    if (item) this.submitToCart(item, 1);
  }

  // CHANGED: retries the product request (and the catalog, if it failed).
  protected retryLoad(): void {
    this.productRetry.update((count) => count + 1);
    this.productService.load();
  }

  /** The gallery heart: adds (or removes) the viewed product with the variant chosen on this page. */
  // CHANGED: POST wishlist/manage with PRODUCT_ID and wishlistVariantId() as PRODUCT_VARIANT_ID.
  protected toggleWishlist(): void {
    const item = this.product();
    if (item && !this.wishlistBlocked()) this.wishlist.toggleProduct(item, this.wishlistVariantId());
  }

  /**
   * The PRODUCT_VARIANT_ID of the gallery heart (POST wishlist/manage, and whether the heart is filled): the variant
   * selected on this page, i.e. the product's only variant, or the one the customer chose when it has several (the
   * first in stock until they choose). Without any (no ACTIVE variants listed, or they could not be loaded):
   * undefined, so the wishlist uses the product's own variant from products/get.
   */
  // CHANGED: a computed signal (it was a method) so the template's heart follows the selected variant.
  protected readonly wishlistVariantId = computed(() => {
    const variants = this.variants();
    return this.selectedVariantId() ?? (variants.length === 1 ? variants[0].id : undefined);
  });

  /** A "You may also like" card's heart: that product with its default variant. */
  // CHANGED (new): split from toggleWishlist, which only handles the viewed product now.
  protected toggleRelatedWishlist(item: Product): void {
    this.wishlist.toggleProduct(item);
  }

  /** A gallery image failed to display: its S3 URL gets one fresh URL (it may have expired), then it is dropped. */
  // CHANGED (new)
  protected galleryImageFailed(src: string): void {
    const item = this.product();
    const variant = this.selectedVariant();
    if (item && src === this.productImage()) this.productImages.failed(item, src);
    else if (variant && src === this.variantImageUrls().get(variant.id)) this.productImages.failed(variantImageSource(variant), src);
  }

  protected updatePincode(event: Event): void {
    const input = event.target;
    if (input instanceof HTMLInputElement) {
      this.pincode.set(input.value.replace(/\D/g, '').slice(0, 6));
      this.deliveryMessage.set(null);
    }
  }

  protected checkDelivery(): void {
    this.deliveryMessage.set(
      PINCODE_PATTERN.test(this.pincode())
        ? { ok: true, text: `Delivery available to ${this.pincode()} in 3 - 5 days.` }
        : { ok: false, text: 'Enter a valid 6-digit pincode.' },
    );
  }

  private hasValidSelection(item: Product): boolean {
    if (item.sizes?.length && !this.selectedSize()) {
      this.selectionError.set('Please select a size.');
      return false;
    }
    return true;
  }

  /**
   * Sends the product to the customer's cart through POST shopping_cart/insert,
   * then refreshes the cart from shopping_cart/get. `onAdded` runs after a successful insert.
   * With a `variant`, its VARIANT_ID, PRICE and SELLER_ID (when present) are sent instead of the product's.
   */
  // CHANGED: optional selected variant.
  private submitToCart(
    item: Product,
    quantity: number,
    onAdded?: () => void,
    variant: ProductVariant | null = null,
  ): void {
    if (this.adding()) return;

    if (!this.auth.isAuthenticated()) {
      this.signInAndReturn();
      return;
    }
    // CHANGED: the checks and the body moved to cartRequest (shared with Buy Now); unchanged.
    const request = this.cartRequest(item, quantity, variant);
    if (!request) return;
    const { payload, itemName } = request;
    this.adding.set(true);
    this.shoppingCart
      .addItem(payload)
      .pipe(
        finalize(() => this.adding.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.toast.showSuccess(`${itemName} added to your cart.`);
          this.refreshCart();
          onAdded?.();
        },
        error: (error: unknown) => {
          // CHANGED: the session ended meanwhile (the interceptor could not renew it): Login, then back here. Still
          // signed in (the renewal could not reach the server): a plain message, never the backend's auth text.
          if (isAuthError(error)) {
            if (this.auth.isAuthenticated()) this.toast.showError(CART_ERROR);
            else this.signInAndReturn();
            return;
          }
          this.toast.showError(this.errorMessage(error));
        },
      });
  }

  /**
   * The shopping_cart/insert body for `item`: the selected `variant`'s seller, ID and price, else the product's. Null,
   * after telling the customer why, when it cannot be sent (not a customer account, seller or variant details missing).
   */
  // CHANGED (new): moved out of submitToCart (same checks, messages and body) so Buy Now sends the same body.
  private cartRequest(
    item: Product,
    quantity: number,
    variant: ProductVariant | null,
  ): { payload: CartRequest; itemName: string } | null {
    if (this.auth.customerId() === undefined) {
      this.toast.showError('Only customer accounts can add items to the cart.');
      return null;
    }
    // CHANGED: the selected variant's seller, ID and price; the product's when no variant is selected.
    const sellerId = variant?.sellerId ?? item.sellerId;
    const variantId = variant ? Number(variant.id) : item.variantId;
    const unitPrice = variant ? variant.price : item.price;
    if (sellerId === undefined) {
      this.toast.showError('This product cannot be added to the cart right now. Seller details are missing.');
      return null;
    }
    if (variantId === undefined || !Number.isSafeInteger(variantId)) {
      this.toast.showError('This product cannot be added to the cart right now. Variant details are missing.');
      return null;
    }

    const amounts = this.cartAmounts(unitPrice, quantity);
    return {
      payload: {
        PRODUCT_ID: Number(item.id),
        SELLER_ID: sellerId,
        PRODUCT_VARIANT_ID: variantId,
        QUANTITY: quantity,
        UNIT_PRICE: unitPrice,
        DISCOUNT: amounts.discount,
        TAX: amounts.tax,
        TOTAL_AMOUNT: amounts.total,
      },
      itemName: variant ? `${item.name} (${variant.name})` : item.name,
    };
  }

  /** Login, then back to this product page (Login reads returnUrl). */
  // CHANGED (new): shared by the guest check and an ended session.
  private signInAndReturn(): void {
    void this.router.navigate([this.routes.login], { queryParams: { returnUrl: this.router.url } });
  }

  /** Keeps this Buy Now (product, option, size and quantity), then Login; back here, resumeBuyNow carries on. */
  // CHANGED (new)
  private signInToBuyNow(item: Product, variant: ProductVariant | null, quantity: number): void {
    const pending: PendingBuyNow = {
      productId: item.id,
      variantId: variant?.id ?? null,
      size: this.selectedSize(),
      quantity,
      savedAt: Date.now(),
    };
    this.storage.set(STORAGE_KEYS.buyNow, pending);
    this.signInAndReturn();
  }

  /**
   * Carries on with the Buy Now a guest started on this product before signing in (signInToBuyNow): the same option
   * (when one was chosen), size and quantity (at most what can be ordered now) are selected and Buy Now runs once.
   * It is dropped when it is older than BUY_NOW_RESUME_MS, or when its option is no longer offered (with a message).
   */
  // CHANGED (new)
  private resumeBuyNow(item: Product): void {
    const pending = pendingBuyNow(this.storage.get<unknown>(STORAGE_KEYS.buyNow));
    if (!pending || pending.productId !== item.id) return;
    this.storage.remove(STORAGE_KEYS.buyNow);
    if (Date.now() - pending.savedAt > BUY_NOW_RESUME_MS) return;
    if (pending.variantId !== null) {
      if (!this.variants().some((variant) => variant.id === pending.variantId)) {
        this.toast.showError(BUY_NOW_OPTION_GONE);
        return;
      }
      this.selectVariant(pending.variantId);
    }
    if (pending.size) this.selectSize(pending.size);
    this.quantity.set(Math.min(pending.quantity, this.maxQuantity()));
    this.buyNow();
  }

  /**
   * TEMPORARY PLACEHOLDER: the discount, tax and total rules are NOT confirmed yet.
   * This is the only place that decides DISCOUNT, TAX and TOTAL_AMOUNT. It currently sends
   * 0 discount, 0 tax and unit price x quantity. Do not use these values for real orders
   * until the confirmed calculation replaces this method.
   */
  // CHANGED: takes the unit price (the selected variant's or the product's) instead of the product.
  private cartAmounts(unitPrice: number, quantity: number): CartAmounts {
    return { discount: 0, tax: 0, total: unitPrice * quantity };
  }

  /** Re-reads the customer's cart so the header count and the cart page show the new row. */
  private refreshCart(): void {
    const customerId = this.auth.customerId();
    if (customerId === undefined) return;
    this.shoppingCart
      .getCart(customerId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (items) => this.cart.mergeFetchedItems(items),
        // The item was already added; a failed refresh is picked up when the cart page opens.
        error: () => undefined,
      });
  }

  private errorMessage(error: unknown): string {
    const fallback = CART_ERROR;
    if (error instanceof HttpErrorResponse) {
      const body: unknown = error.error;
      if (typeof body === 'string' && body.trim()) {
        try {
          const parsed: unknown = JSON.parse(body);
          if (typeof parsed === 'object' && parsed !== null) {
            const record = parsed as Record<string, unknown>;
            const message = record['message'] ?? record['MESSAGE'];
            if (typeof message === 'string' && message.trim()) return message.trim();
          }
        } catch {
          return body.trim();
        }
      }
      return error.status ? `${fallback} (HTTP ${error.status})` : fallback;
    }
    return error instanceof Error && error.message ? error.message : fallback;
  }

  private resetSelection(): void {
    this.quantity.set(1);
    this.addedToCart.set(false);
    this.selectedColor.set(null);
    this.selectedSize.set(null);
    this.pincode.set('');
    this.deliveryMessage.set(null);
    this.selectionError.set('');
  }
}