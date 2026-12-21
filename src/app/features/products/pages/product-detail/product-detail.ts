import { HttpErrorResponse } from '@angular/common/http';
import { CurrencyPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, linkedSignal, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { APP_ROUTES } from '@core/constants/app-routes';
import { CHECKOUT_CART_ID_PARAM } from '@core/constants/checkout';
import { STORAGE_KEYS } from '@core/constants/storage-keys';
import { AuthService } from '@core/services/auth.service';
import { CartLine, CartService } from '@core/services/cart.service';
import { ProductImageDisplayService, ProductImageSource } from '@core/services/product-image-display.service';
import { StorageService } from '@core/services/storage.service';
import { ToastService } from '@core/services/toast.service';
import { ProductVariant, ProductVariantService, VariantImage } from '@features/admin/services/product-variant.service';
import { Size, SizeManagementService } from '@features/admin/services/size-management.service';
import { CartImageChoice, cartImageChoice, withCartImage } from '@features/cart/services/cart-image-choice.service';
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
import { EMPTY, Subject, catchError, distinctUntilChanged, finalize, forkJoin, map, mergeMap, of, switchMap, take, tap } from 'rxjs';
import { ProductGallery } from '../../components/product-gallery/product-gallery';
import { ProductInfoNames, ProductInfoTabs } from '../../components/product-info-tabs/product-info-tabs';
import { ProductVariantDetails } from '../../components/product-variant-details/product-variant-details';
import {
  ProductVariantSelector,
  SizeOption,
  VariantChoice,
  isClothingCategory,
  needsSizeName,
  productIsClothing,
  sameExceptSize,
  variantHasSize,
  variantImageSource,
  variantOptionValue,
  withSizeNames,
  withoutSize,
} from '../../components/product-variant-selector/product-variant-selector';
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
/** Shown under the sizes when Add to Cart / Buy Now is pressed before a size is chosen. */
// CHANGED (new)
const SIZE_REQUIRED = 'Please select a size.';
/** Shown under Size when Add to Cart / Buy Now is pressed for clothing that has no size to choose. */
// CHANGED (new)
const SIZE_UNAVAILABLE = 'No sizes are available for this product right now, so it cannot be added to the cart.';
/** Shown under Size when the size list (sizes/get) could not be read for a signed-in customer. */
// CHANGED (new)
const SIZES_LOAD_ERROR = 'Sizes could not be loaded. Please try again later.';
/** Shown under Size to a guest whom sizes/get refuses (it needs an access token): the size is chosen after Login. */
// CHANGED (new)
const SIZES_AFTER_LOGIN = 'Sign in to choose your size.';
const NO_SIZES = 'No sizes available right now.';

/**
 * The size list (Admin → Size Management, sizes/get) for the viewed product: 'login' when it refused a guest (it needs
 * an access token), 'error' when it failed otherwise.
 */
// CHANGED (new)
type SizeListStatus = 'loading' | 'success' | 'login' | 'error';

interface SizeList {
  /** The product and variants load it was read for (sizeListKey). */
  key: string;
  status: Exclude<SizeListStatus, 'loading'>;
  /** The active sizes, in the API's order (empty unless status is 'success'). */
  sizes: readonly Size[];
}

/** A 401 / 403: the request needs a signed-in user (a guest, or a session that has just ended). */
// CHANGED (new)
function isAuthError(error: unknown): boolean {
  return error instanceof HttpErrorResponse && (error.status === 401 || error.status === 403);
}

/** One variant's product_variant/images/get answer: its images once read ([] when it had none or failed). */
// CHANGED (new)
interface VariantGallery {
  status: 'loading' | 'done';
  images: readonly VariantImage[];
}

/** Keys a variant's images by product and variant, so another product's answer is never shown. */
// CHANGED (new)
function variantGalleryKey(productId: string, variantId: string): string {
  return `${productId}:${variantId}`;
}

/** True when the source has an image (S3 key, path or URL) to show. */
// CHANGED (new)
function hasImage(source: ProductImageSource): boolean {
  return !!(source.imageKey || source.imagePath || source.imageUrl);
}

/** What an image is stored as (S3 key, else path, else URL): the same file twice has the same reference. */
// CHANGED (new)
function imageRef(source: ProductImageSource): string {
  return source.imageKey ?? source.imagePath ?? source.imageUrl ?? '';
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

/**
 * What an Add to Cart sends and does next: the selected variant and the size chosen from the size list; `openCart`
 * opens the cart once it is added, `onAdded` runs otherwise.
 */
// CHANGED (new): submitToCart's options, shared with addToGuestCart.
// CHANGED: with `image`.
interface CartAddOptions {
  variant?: ProductVariant | null;
  size?: SizeOption | null;
  onAdded?: () => void;
  openCart?: boolean;
  /**
   * The image of what is added (the product's own, or the selected variant's): the cart row shows it. Null: the row's
   * usual image (its variant's, else the product's).
   */
  // CHANGED: the selection's image (selectionImage); it was the image in the big image area.
  image?: CartImageChoice | null;
}

// ---- CHANGED (new): Buy Now ----

/** Shown when Buy Now added the item but its cart row could not be read back, so checkout cannot open. */
const BUY_NOW_CHECKOUT_ERROR = 'The item is in your cart, but checkout could not be opened. Please continue from your cart.';
/** Shown when a Buy Now resumed after Login asks for an option this product no longer offers. */
const BUY_NOW_OPTION_GONE = 'The option you chose is no longer available. Please choose again.';
/** How long a guest's Buy Now (or Add to Cart) waits for them to sign in. */
const BUY_NOW_RESUME_MS = 15 * 60 * 1000;

/** The button a guest pressed before signing in. */
// CHANGED (new): Add to Cart is carried on after Login too (it was Buy Now only).
type PendingAction = 'addToCart' | 'buyNow';

/**
 * A guest's Buy Now or Add to Cart, kept while they sign in (STORAGE_KEYS.buyNow), so this page can carry on with the
 * same option, size and quantity.
 */
// CHANGED: with the action (renamed from PendingBuyNow); a value saved without one is a Buy Now.
interface PendingCartAction {
  action: PendingAction;
  productId: string;
  /**
   * The selected variant's ID (one colour and size); null for the main product (no variant selected, or the options
   * did not load).
   */
  variantId: string | null;
  size: string | null;
  /** The SIZE_ID chosen from the size list (a variant saved without a size); null when none was. */
  // CHANGED (new)
  sizeId: number | null;
  quantity: number;
  /** Date.now() when it was saved. */
  savedAt: number;
}

function pendingCartAction(value: unknown): PendingCartAction | null {
  if (typeof value !== 'object' || value === null) return null;
  // CHANGED: with sizeId (none in a value saved before it existed).
  // CHANGED: an `image` saved with it is ignored: the cart image follows the restored selection (selectionImage).
  const { action = 'buyNow', productId, variantId, size, sizeId = null, quantity, savedAt } = value as Record<string, unknown>;
  const optionalText = (entry: unknown): entry is string | null => entry === null || typeof entry === 'string';
  const validSizeId = sizeId === null || (Number.isSafeInteger(sizeId) && (sizeId as number) > 0);
  return (action === 'addToCart' || action === 'buyNow') && typeof productId === 'string' &&
    optionalText(variantId) && optionalText(size) && validSizeId &&
    Number.isSafeInteger(quantity) && (quantity as number) > 0 && typeof savedAt === 'number'
    ? { action, productId, variantId, size, sizeId: sizeId as number | null, quantity: quantity as number, savedAt }
    : null;
}

/**
 * The cart row a Buy Now insert made: shopping_cart/insert returns no CART_ID, so it is looked up in shopping_cart/get
 * as a row of this product and variant (not saved for later) that was not in the cart before, the newest when there
 * are several (the same rule AddressService.add uses for a new address). When the backend added to a row that was
 * already there, it is the newest such row.
 */
// CHANGED: the main product (PRODUCT_VARIANT_ID null) is a row without a variant, never a variant's row.
function buyNowRow(items: readonly CartItem[], request: CartRequest, knownCartIds: ReadonlySet<string>): CartItem | undefined {
  const variantId = request.PRODUCT_VARIANT_ID;
  const rows = items.filter(({ product, apiDetails }) =>
    apiDetails !== undefined && !apiDetails.saveForLater && product.id === String(request.PRODUCT_ID) &&
    (apiDetails.variant?.id === undefined || (variantId !== null && apiDetails.variant.id === String(variantId))));
  const added = rows.filter((row) => !knownCartIds.has(row.apiDetails!.cartId));
  return (added.length ? added : rows).reduce<CartItem | undefined>(
    (newest, row) => (!newest || Number(row.apiDetails!.cartId) > Number(newest.apiDetails!.cartId) ? row : newest),
    undefined,
  );
}

/**
 * The item as the cart messages name it: the product, with its variant and a size chosen from the size list
 * ("Shirt (Charcoal, Size M)").
 */
// CHANGED (new): moved out of cartLine (unchanged), shared with the "already in your cart" message.
function cartItemName(item: Product, variant: ProductVariant | null, size: SizeOption | null): string {
  const variantSized = !!variant && variantHasSize(variant);
  const options = [variant?.name, !variantSized && size ? `Size ${size.name}` : ''].filter(Boolean).join(', ');
  return options ? `${item.name} (${options})` : item.name;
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
  // CHANGED (new): the active sizes of Admin → Size Management, for clothing.
  private readonly sizeService = inject(SizeManagementService);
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
  // CHANGED: with the category ID it was looked up for, so the page knows when this product's lookup is done.
  private readonly lookedUpCategory = signal<{ id: string; name: string } | null>(null);
  /**
   * True when product_variant/get refused a guest (401): the options are unknown until Login, where the size is asked
   * for (resumeCartAction), so a clothing product is not shown as having no sizes.
   */
  // CHANGED (new)
  private readonly optionsNeedLogin = signal(false);

  /** The CATEGORY_ID ("2" for category-2) whose name is looked up; null when products/get sent the name. */
  // CHANGED (new)
  private readonly categoryLookupId = computed(() => {
    const item = this.product();
    return item && !item.categoryName?.trim() && item.category.startsWith(CATEGORY_PREFIX)
      ? item.category.slice(CATEGORY_PREFIX.length)
      : null;
  });
  /** The product's category name: CATEGORY_NAME, else the category list's name for its CATEGORY_ID ('' until known). */
  // CHANGED (new)
  private readonly categoryName = computed(() => {
    const item = this.product();
    const lookedUp = this.lookedUpCategory();
    return item?.categoryName?.trim() || (lookedUp && lookedUp.id === this.categoryLookupId() ? lookedUp.name : '');
  });
  /** True while this product's category name is being looked up: Add to Cart / Buy Now wait for it. */
  // CHANGED (new)
  private readonly categoryPending = computed(() => {
    const id = this.categoryLookupId();
    return id !== null && this.lookedUpCategory()?.id !== id;
  });
  /**
   * Whether the product is clothing, from its category's name ("Fashion"): only clothing shows sizes and needs one.
   * Null when the category's name is unknown (the lookup failed): then the variants decide, as before (a product whose
   * variants have sizes needs one).
   */
  // CHANGED (new)
  protected readonly clothing = computed<boolean | null>(() => {
    const name = this.categoryName();
    return name ? isClothingCategory(name) : null;
  });

  /** This product's (PRODUCT_ID) variants with STATUS "ACTIVE", as product_variant/get sent them. */
  // CHANGED (new): split from variants.
  private readonly activeVariants = computed(() => {
    const productId = Number(this.id());
    return this.loadedVariants().filter(
      (variant) => variant.productId === productId && variant.status.trim().toUpperCase() === 'ACTIVE',
    );
  });

  // ---- CHANGED (new): the size list (Admin → Size Management, sizes/get) ----

  /** The size list read for this page (see sizeListKey). */
  private readonly sizeList = signal<SizeList | null>(null);
  /**
   * Which product's size list is needed ("<PRODUCT_ID>:<retry>"), once its options and category are known; null when
   * none is. Clothing reads it (its sizes, and only active ones); a product whose category is unknown reads it only
   * when a variant sends its size as an ID alone (for the size's name). Other products never read it.
   */
  private readonly sizeListKey = computed(() => {
    if (!this.product() || this.variantStatus() !== 'success' || this.optionsNeedLogin() || this.categoryPending()) {
      return null;
    }
    const clothing = this.clothing();
    if (clothing === false || (clothing === null && !this.activeVariants().some(needsSizeName))) return null;
    return `${this.id()}:${this.variantRetry()}`;
  });
  /** This product's size list once it has answered (null while it loads, and when none is needed). */
  private readonly sizeListState = computed(() => {
    const key = this.sizeListKey();
    const list = this.sizeList();
    return key !== null && list?.key === key ? list : null;
  });
  /** 'none' when the product needs no size list. */
  protected readonly sizeListStatus = computed<SizeListStatus | 'none'>(() =>
    this.sizeListKey() === null ? 'none' : (this.sizeListState()?.status ?? 'loading'),
  );
  /** True while the size list loads: the options wait for it (Loading variants…), and so do Add to Cart / Buy Now. */
  protected readonly sizesPending = computed(() => this.sizeListStatus() === 'loading');
  /** The active sizes once the size list answered; null when it was not read or could not be. */
  private readonly activeSizes = computed(() => {
    const list = this.sizeListState();
    return list?.status === 'success' ? list.sizes : null;
  });

  /** Variants a customer can choose: only this product's (PRODUCT_ID) and only STATUS "ACTIVE". */
  // CHANGED (new)
  // CHANGED: a product that is not clothing has no sizes: its variants' sizes are not shown, asked for or sent.
  // CHANGED: with the size list, a size sent as an ID alone is named from it, and a variant whose size is not an
  // active size there (deleted or inactive in Size Management) is not offered. Without it, the variant's own name.
  protected readonly variants = computed(() => {
    const active = this.activeVariants();
    if (this.clothing() === false) return active.map(withoutSize);
    const sizes = this.activeSizes();
    if (!sizes) return withSizeNames(active, new Map());
    const names = new Map(sizes.map((size) => [size.id, size.name]));
    return withSizeNames(
      active.filter((variant) => variant.sizeId === null || names.has(variant.sizeId)),
      names,
    );
  });
  /**
   * The variant the customer selected; null for the main product. The page opens on the main product (its image,
   * price, stock and details); a variant is selected only by the customer: its card, or a colour / size / material.
   * The compact selector control returns to the main product.
   */
  // CHANGED: gallery thumbnails no longer change the selected product; the selector control returns to the main
  // product.
  // CHANGED: no variant is selected by default any more (it was the first in stock), so the main product's price and
  // details show, and Add to Cart / Buy Now send PRODUCT_VARIANT_ID null until the customer selects a variant.
  protected readonly selectedVariant = computed(
    () => this.variants().find((variant) => variant.id === this.selectedVariantId()) ?? null,
  );
  protected readonly variantVideos = computed(() =>
    (this.selectedVariant()?.videos ?? []).filter((video) => !!video.url),
  );
  /**
   * Whether the customer chose the selected variant's size. Variants with a size (SIZE_NAME, e.g. clothing) are one per
   * colour and size, so the page first shows a colour (its image and price) and the customer picks the size.
   */
  // CHANGED (new)
  private readonly sizeChosen = signal(false);
  // CHANGED: variantPicked is gone: a selected variant is always the customer's pick (there is no default one).
  /**
   * A size the customer has not chosen yet: Add to Cart and Buy Now wait for it. That is the selected colour's size,
   * or, for the main product of a product sold by size variants (one per size; only clothing keeps its variants'
   * sizes, see variants), a size: choosing one selects that variant.
   */
  // CHANGED (new)
  // CHANGED: and the main product's size, for a product sold by size variants.
  protected readonly sizeNeeded = computed(() => {
    const variant = this.selectedVariant();
    if (variant) return variantHasSize(variant) && !this.sizeChosen();
    return !this.optionsNeedLogin() && this.variantStatus() === 'success' && this.variants().some(variantHasSize);
  });
  /**
   * Clothing whose selected colour has no size to choose (its variants were saved without one, or it has no variants):
   * the Size section says so, and Add to Cart / Buy Now stay off. Not while a guest's options are unknown
   * (optionsNeedLogin): the size is asked for after Login.
   */
  // CHANGED (new)
  // CHANGED: such a colour now offers the size list's sizes (listSizing); this is clothing with nothing to choose:
  // an empty size list, or variants whose sizes are all no longer active.
  // CHANGED: the main product has nothing to choose when its variants' sizes are all no longer active (it used to be
  // "no variant selected", which only happened then).
  protected readonly sizeUnavailable = computed(() => {
    if (this.clothing() !== true || this.optionsNeedLogin() || this.variantStatus() !== 'success') return false;
    if (this.listSizing()) return this.sizeListStatus() === 'success' && this.sizeOptions().length === 0;
    return !this.selectedVariant() && !this.variants().some(variantHasSize);
  });

  // ---- CHANGED (new): a size from the size list ----

  /**
   * Clothing whose selected colour has no sizes of its own (its variants were saved without a size, like the dev
   * shirt "Charcoal S"), or that has no variants: its sizes are the size list's active sizes, and the size chosen
   * (chosenSizeId) goes to the cart as SIZE with the selected variant.
   */
  // CHANGED: the main product (no variant selected) too, unless its variants have sizes of their own (then a size is
  // chosen by selecting its variant). Its size goes to the cart as SIZE without a variant.
  protected readonly listSizing = computed(() => {
    if (this.clothing() !== true || this.optionsNeedLogin() || this.variantStatus() !== 'success') return false;
    const variant = this.selectedVariant();
    return variant ? !variantHasSize(variant) : !this.activeVariants().some(variantHasSize);
  });
  /** The size buttons from the size list (none unless listSizing). */
  protected readonly sizeOptions = computed<readonly SizeOption[]>(() =>
    this.listSizing() ? (this.activeSizes() ?? []).map(({ id, name }) => ({ id, name })) : [],
  );
  /** The SIZE_ID the customer chose from sizeOptions; none until they choose (no default). */
  protected readonly chosenSizeId = signal<number | null>(null);
  /** The size chosen from sizeOptions (null when none is, or it is no longer listed). */
  private readonly chosenListSize = computed(
    () => this.sizeOptions().find((size) => size.id === this.chosenSizeId()) ?? null,
  );
  /** A size list size has to be chosen before Add to Cart / Buy Now. */
  protected readonly listSizeNeeded = computed(
    () => this.listSizing() && this.sizeOptions().length > 0 && !this.chosenListSize(),
  );
  /** The size list could not be read for a signed-in customer: no size can be chosen. */
  protected readonly sizeListFailed = computed(() => this.listSizing() && this.sizeListStatus() === 'error');
  /** What Size says when it has no buttons. */
  protected readonly sizeNote = computed(() => {
    if (!this.listSizing()) return NO_SIZES;
    const status = this.sizeListStatus();
    return status === 'login' ? SIZES_AFTER_LOGIN : status === 'error' ? SIZES_LOAD_ERROR : NO_SIZES;
  });
  /**
   * Add to Cart / Buy Now look disabled (and say why when pressed): a size to choose, or none that can be. A guest whom
   * the size list refused is not stopped: they sign in, and choose the size after Login.
   */
  protected readonly sizeMissing = computed(
    () => this.sizeNeeded() || this.listSizeNeeded() || this.sizeUnavailable() || this.sizeListFailed(),
  );
  /** The variant the customer chose (with its size): its details are shown and it is what goes to the cart. */
  // CHANGED (new)
  protected readonly chosenVariant = computed(() => (this.sizeNeeded() ? null : this.selectedVariant()));
  /** The variant picker (its sizes are brought into view when Add to Cart / Buy Now is pressed without a size). */
  // CHANGED (new)
  private readonly variantSelector = viewChild(ProductVariantSelector);
  // CHANGED: the gallery's viewChild is gone: the cart image follows the selection (selectionImage), and the gallery
  // shows the selection's image (galleryImage).

  // CHANGED (new): what the buy box shows. A selected variant supplies price and stock; otherwise the product does.
  // CHANGED: the main product (no variant selected) shows its own SELLING_PRICE, MRP and "% OFF".
  protected readonly price = computed(() => this.selectedVariant()?.price ?? this.product()?.price ?? 0);
  // CHANGED: before a size is chosen, in stock when any size of the selected colour is.
  // CHANGED: the main product's own stock; when it is sold by size variants, before one is chosen, any size's.
  protected readonly inStock = computed(() => {
    const variant = this.selectedVariant();
    if (this.sizeNeeded()) {
      return this.variants().some((other) => sameExceptSize(other, variant) && other.stock > 0);
    }
    return variant ? variant.stock > 0 : (this.product()?.inStock ?? false);
  });
  // CHANGED: no units left (nor "Only N left") before a size is chosen: they are the chosen size's.
  protected readonly stockLeft = computed(() =>
    this.sizeNeeded() ? undefined : (this.selectedVariant()?.stock ?? this.product()?.stockLeft),
  );
  protected readonly lowStock = computed(() => {
    const left = this.stockLeft();
    return left !== undefined && left > 0 && left <= 5;
  });
  /** Add to Cart / Buy Now are off when out of stock, while adding, and while the variants load. */
  // CHANGED: also while the category is looked up (it decides whether a size is needed), and for clothing whose
  // variants could not be loaded (no size can be chosen; the page offers Try again).
  // CHANGED: and while the size list loads.
  protected readonly cartBlocked = computed(
    () =>
      !this.inStock() || this.adding() || this.variantStatus() === 'loading' || this.categoryPending() ||
      this.sizesPending() || (this.clothing() === true && this.variantStatus() === 'error'),
  );
  /**
   * The cart line of what Add to Cart / Buy Now would add now: this product, the selected variant (none: the main
   * product) and the size sent with it (cartLine's SIZE). Null until that is settled: the options still loading, or a
   * size to choose first.
   */
  // CHANGED (new)
  private readonly selectionLine = computed<CartLine | null>(() => {
    const item = this.product();
    if (!item || this.optionsLoading() || this.sizeMissing()) return null;
    const variant = this.selectedVariant();
    const variantSized = !!variant && variantHasSize(variant);
    const size = this.chosenListSize();
    return {
      productId: item.id,
      variantId: variant?.id ?? null,
      sizeId: variantSized ? variant.sizeId : (size?.id ?? null),
      sizeName: (variantSized ? variantOptionValue(variant, 'size') : size?.name) || null,
      sizeOfVariant: variantSized,
    };
  });
  /**
   * The selection is in the cart already (this customer's or this guest's own rows, as CartService keeps them): Go to
   * Cart shows instead of Add to Cart, and nothing is added again. Follows the cart and the selection as they change,
   * and after a reload (the customer's cart is read once per session; a guest's is kept on this device).
   */
  // CHANGED (new)
  protected readonly inCart = computed(() => {
    const line = this.selectionLine();
    return line !== null && this.cart.hasLine(line);
  });
  /** The options are still loading: the variants, then the category and size list they depend on. */
  // CHANGED (new)
  protected readonly optionsLoading = computed(
    () =>
      this.variantStatus() === 'loading' ||
      (this.variantStatus() === 'success' && (this.categoryPending() || this.sizesPending())),
  );
  /** The gallery heart is off while the variants load and while its own request runs. */
  // CHANGED (new)
  protected readonly wishlistBlocked = computed(() => {
    const item = this.product();
    return this.variantStatus() === 'loading' || (!!item && this.wishlist.isPending(item.id));
  });
  protected readonly productNames = computed<ProductInfoNames>(() => {
    const item = this.product();
    return {
      // CHANGED: categoryName (the same name, now with the ID it was looked up for).
      category: this.categoryName(),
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
  // CHANGED: galleryVariant is gone: the gallery shows the selected variant's image (there is no default variant).
  // CHANGED: the selected variant's image comes first; the gallery skips it if it fails to load.
  // CHANGED: both come from S3 when stored there; a product without any image shows the gallery placeholder
  // (it used to show the catalog's stock image).
  // CHANGED: the variant's image only once the customer picked the variant (galleryVariant); the page opens on the
  // product's own image. A picked variant without an image shows the product's image.
  // CHANGED: the product's own image, then every variant's image, from the start (thumbnails), in a fixed order;
  // the image shown is galleryImage. Equal lists count as unchanged, so an unrelated S3 URL arriving (e.g. a related
  // product's) does not move the gallery off the image the customer is looking at.
  // CHANGED: all the product's own images first (PRODUCT_IMAGE, then its other products/get IMAGES:
  // productImageUrls), then every variant's image. Nothing is shown while the product's own image loads, so the big
  // image never opens on another one.
  // CHANGED: only the selection's own images (shownSources): the main product's (PRODUCT_IMAGE and its IMAGES) or the
  // selected variant's (VARIANT_IMAGE and its product_variant/images/get images), never both and never another
  // variant's. The user reported the main product's gallery listing every variant's image (iPhone 17 showed variant
  // 8's logo and variant 2's purple phone). A selection without an image shows the placeholder. Nothing is shown while
  // the selection's first image loads, so the big image never opens on another one.
  protected readonly images = computed(
    () => {
      const sources = this.shownSources();
      const first = sources.find(hasImage);
      if (first && this.productImages.loading(first)) return [];
      const urls = sources.map((source) => this.productImages.src(source));
      return [...new Set(urls.filter((image): image is string => !!image))];
    },
    { equal: (a, b) => a.length === b.length && a.every((image, index) => image === b[index]) },
  );
  // CHANGED: productImageUrls is gone: images reads the selection's sources (shownSources).
  /**
   * Where each of the product's own gallery images comes from: the product itself (PRODUCT_IMAGE), then its
   * products/get IMAGES that are not PRODUCT_IMAGE again (the backend records the first uploaded file as both).
   */
  // CHANGED (new)
  private readonly gallerySources = computed<ProductImageSource[]>(() => {
    const item = this.product();
    if (!item) return [];
    const ownPath = item.imageKey ?? item.imagePath;
    // Keep the product gallery independent of variant loading. Some product sources expose gallery media as the
    // normalized `images` URL list rather than `galleryImages`; include those product-owned URLs as well.
    const gallery: ProductImageSource[] = item.galleryImages ?? (item.images ?? []).map((imageUrl) => ({ imageUrl }));
    const others = gallery.filter((image) => !ownPath || (image.imageKey ?? image.imagePath) !== ownPath);
    return [item, ...others];
  });
  /**
   * Each selected variant's product_variant/images/get answer, by variantGalleryKey. Read once per variant the customer
   * selects (and again when the product is opened again); a failed read counts as no images.
   */
  // CHANGED (new): a variant's own images, kept apart from the product's (gallerySources).
  private readonly variantGalleries = signal<ReadonlyMap<string, VariantGallery>>(new Map());
  private readonly variantGalleryRequests = new Subject<{ key: string; productId: number; variantId: number }>();
  /**
   * Where each of the selected variant's gallery images comes from: its own VARIANT_IMAGE, then its
   * product_variant/images/get images that are not VARIANT_IMAGE again. Empty for the main product.
   */
  // CHANGED (new)
  private readonly variantGallerySources = computed<ProductImageSource[]>(() => {
    const variant = this.selectedVariant();
    if (!variant) return [];
    const own = variantImageSource(variant);
    const ownRef = imageRef(own);
    const listedImages = variant.images ?? this.variantGalleries().get(variantGalleryKey(this.id(), variant.id))?.images ?? [];
    const others = listedImages.filter(
      (image) => !ownRef || imageRef(image) !== ownRef,
    );
    return [own, ...others];
  });
  /** The images of what is selected: the selected variant's own, else the main product's own. */
  // CHANGED (new)
  private readonly shownSources = computed(() =>
    this.selectedVariant() ? this.variantGallerySources() : this.gallerySources(),
  );
  /**
   * The image the gallery shows: the one the customer moved to (pickImage), else '' (the first of images). Back to
   * the first whenever the selection changes (another variant, or the main product) and for another product.
   */
  // CHANGED (new)
  // CHANGED: the selected variant (galleryVariant is gone).
  // CHANGED: else the product image the customer picked (pickedImage).
  // CHANGED: was the selected variant's image, else pickedImage: the gallery now lists only the selection's images,
  // so the image the customer moved to is enough, and a thumbnail no longer changes the selection.
  protected readonly galleryImage = linkedSignal<string | null, string>({
    source: this.selectedVariantId,
    computation: () => '',
  });
  /** True while one of the selection's images, or the selected variant's image list, is loading. */
  // CHANGED (new)
  // CHANGED: the selected variant's (galleryVariant is gone).
  // CHANGED: any of the product's own gallery images (gallerySources).
  // CHANGED: the selection's (shownSources), and the selected variant's product_variant/images/get.
  protected readonly imagesLoading = computed(() => {
    const variant = this.selectedVariant();
    return this.shownSources().some((source) => this.productImages.loading(source)) ||
      (!!variant && variant.images === undefined && this.variantGalleries().get(variantGalleryKey(this.id(), variant.id))?.status !== 'done');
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
    // CHANGED (new): the selected variant's own images (product_variant/images/get), read once per variant.
    effect(() => {
      const variant = this.selectedVariant();
      const productId = this.id();
      if (variant && variant.images === undefined) untracked(() => this.loadVariantGallery(productId, variant.id));
    });
    this.variantGalleryRequests
      .pipe(
        mergeMap(({ key, productId, variantId }) =>
          this.variantService.loadVariantImages(productId, variantId).pipe(
            // A variant whose images cannot be read shows its VARIANT_IMAGE alone (or the placeholder).
            catchError(() => of<VariantImage[]>([])),
            tap((images) => {
              this.productImages.show(images);
              this.variantGalleries.update((galleries) => new Map(galleries).set(key, { status: 'done', images }));
            }),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe();
    // CHANGED (new): a Buy Now started before signing in carries on once this product and its options are loaded.
    // CHANGED: an Add to Cart too.
    // CHANGED: and once its category is known (it decides whether a size is needed).
    // CHANGED: and its size list.
    effect(() => {
      const item = this.product();
      if (
        !item || this.variantStatus() !== 'success' || this.categoryPending() || this.sizesPending() ||
        !this.auth.isAuthenticated()
      ) {
        return;
      }
      untracked(() => this.resumeCartAction(item));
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
              // CHANGED: and its other gallery images' (products/get IMAGES).
              if (item) this.productImages.show([item, ...(item.galleryImages ?? [])]);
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
          this.variantGalleries.set(new Map()); // CHANGED (new): read again for this visit
          this.selectedVariantId.set(null);
          // CHANGED (new): a product with sizes waits for the customer's size (the default variant only sets the colour).
          this.sizeChosen.set(false);
          this.chosenSizeId.set(null); // CHANGED (new)
          this.optionsNeedLogin.set(false); // CHANGED (new)
          this.variantError.set('');
          this.variantStatus.set('loading');
          return this.variantService.loadProductVariants(Number(id)).pipe(
            // CHANGED: sizes sent only as an ID are named from the size list (sizeListKey), read once the options are in.
            tap((variants) => {
              this.loadedVariants.set(variants);
              // CHANGED (new): the variant images' signed S3 URLs (one request per distinct key).
              this.productImages.show(variants.flatMap((variant) => [
                variantImageSource(variant), ...(variant.images ?? []),
              ]));
              // CHANGED: no variant is selected by default (it was the first in stock): the main product shows until
              // the customer selects one.
              this.variantStatus.set('success');
            }),
            catchError((error: unknown) => {
              // CHANGED: product_variant/get asked a guest for an access token (a 401) until the backend made it public
              // (seen 2026-12-05), and may again. The options are public product data, not the visitor's own, so that
              // is no error here: the page shows the product's own price and stock, with no message, and the size is
              // asked for after Login (resumeCartAction). With the options, a guest chooses the size before Login.
              if (isAuthError(error)) {
                this.optionsNeedLogin.set(true); // CHANGED (new)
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
    // CHANGED: kept with its category ID (categoryLookupId); a failed lookup gives '' (the category stays unknown).
    toObservable(this.categoryLookupId)
      .pipe(
        distinctUntilChanged(),
        switchMap((categoryId) =>
          categoryId === null
            ? of(null)
            : this.productService.loadCategories().pipe(
                map((categories) => categories.find((category) => category.id === categoryId)?.label ?? ''),
                catchError(() => of('')),
                map((name) => ({ id: categoryId, name })),
              ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((lookedUp) => this.lookedUpCategory.set(lookedUp));

    // CHANGED (new): the active sizes of Admin → Size Management (sizes/get), read fresh for each product that needs
    // them (sizeListKey), so a size added or removed there shows on the next product opened. sizes/get needs an access
    // token: a guest it refuses chooses the size after Login ('login'); any other failure is 'error'.
    toObservable(this.sizeListKey)
      .pipe(
        distinctUntilChanged(),
        switchMap((key) =>
          key === null
            ? EMPTY
            : this.sizeService.loadActiveSizes().pipe(
                map((sizes): SizeList => ({ key, status: 'success', sizes })),
                catchError((error: unknown) =>
                  of<SizeList>({
                    key,
                    status: isAuthError(error) && !this.auth.isAuthenticated() ? 'login' : 'error',
                    sizes: [],
                  }),
                ),
              ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((list) => {
        this.sizeList.set(list);
        // CHANGED: a variant whose size is no longer active is not offered, so it is no longer selected (the main
        // product is). It used to select another variant by default.
        this.dropUnofferedVariant();
      });
  }

  /** The selected variant is no longer offered (e.g. its size is no longer active): the main product is selected. */
  // CHANGED: was selectDefaultVariant, which selected the first variant in stock when none was selected.
  private dropUnofferedVariant(): void {
    const id = this.selectedVariantId();
    if (id !== null && !this.variants().some((variant) => variant.id === id)) this.selectMainProduct();
  }

  // CHANGED (new): a variant chip was clicked.
  // CHANGED: with whether its size was chosen (a new colour without the chosen size clears it); clears the message.
  // CHANGED: another variant clears the size chosen from the size list.
  // CHANGED: the gallery shows the selected variant's image (galleryImage).
  protected selectVariant(choice: VariantChoice): void {
    if (choice.id !== this.selectedVariantId()) this.chosenSizeId.set(null);
    this.selectedVariantId.set(choice.id);
    this.sizeChosen.set(choice.sizeChosen);
    this.selectionError.set('');
    this.addedToCart.set(false);
    this.quantity.update((value) => Math.min(value, this.maxQuantity()));
  }

  /**
   * The main product is selected (no variant): its own image, price, stock and details show, and Add to Cart / Buy Now
   * send PRODUCT_VARIANT_ID null. A size chosen from the size list is cleared, as for another variant.
   */
  // CHANGED (new): the main image's thumbnail (pickImage).
  // CHANGED: the main product reset button; the gallery goes back to the product's images.
  protected selectMainProduct(): void {
    if (this.selectedVariantId() === null) return;
    this.selectedVariantId.set(null);
    this.sizeChosen.set(false);
    this.chosenSizeId.set(null);
    this.selectionError.set('');
    this.addedToCart.set(false);
    this.quantity.update((value) => Math.min(value, this.maxQuantity()));
  }

  /**
   * Reads a variant's own images (product_variant/images/get) unless they are read or being read for this visit.
   */
  // CHANGED (new)
  private loadVariantGallery(productId: string, variantId: string): void {
    const variant = this.variants().find((item) => item.id === variantId);
    if (variant?.images !== undefined) return;
    const key = variantGalleryKey(productId, variantId);
    if (this.variantGalleries().has(key)) return;
    this.variantGalleries.update((galleries) => new Map(galleries).set(key, { status: 'loading', images: [] }));
    this.variantGalleryRequests.next({ key, productId: Number(productId), variantId: Number(variantId) });
  }

  /**
   * The customer moved the gallery to an image (a thumbnail or an arrow). The gallery lists only the selection's own
   * images, so this only changes the image shown; the main product reset control and variant cards change the selection.
   */
  // CHANGED (new): the user asked that a variant's thumbnail selects it, so the image, price, details and cart agree.
  // CHANGED: any of the product's own images (it has several now) selects the main product and stays shown.
  // CHANGED: no longer selects anything: the thumbnails are the selection's own images (the main product's, or the
  // selected variant's), so the large image and the thumbnails always belong to the same selection.
  protected pickImage(url: string): void {
    this.galleryImage.set(url);
  }

  /**
   * The image a cart row shows for what is added: only the selected variant's image for a variant, or the product's
   * image when the main product is selected. Never the signed URL (it expires). Null when the selected item has none.
   */
  // CHANGED: was shownImageChoice (the gallery's big image); the gallery now always shows the selection's image, and
  // the cart takes the selection's own image: the main product's for the main product, the variant's for a variant.
  private selectionImage(): CartImageChoice | null {
    const item = this.product();
    if (!item) return null;
    const variant = this.selectedVariant();
    return variant ? cartImageChoice(variantImageSource(variant)) : cartImageChoice(item);
  }

  /** A size from the size list was chosen (its SIZE_ID). */
  // CHANGED (new)
  protected selectListedSize(sizeId: number): void {
    this.chosenSizeId.set(sizeId);
    this.selectionError.set('');
    this.addedToCart.set(false);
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
  // CHANGED: a variant with a size (chosen by the customer) opens the cart once shopping_cart/insert succeeds;
  // any other product stays here with "Added to cart", as before.
  // CHANGED: a size chosen from the size list is sent and kept the same way (and opens the cart too).
  // CHANGED: a guest is no longer sent to Login: their item goes to their cart on this device (addToGuestCart, through
  // submitToCart), with the same size checks; Login is asked for at Proceed to Checkout. Clothing whose sizes a guest
  // cannot read (the backend refused its options or the size list) is not added: its size is chosen after signing in.
  // CHANGED: with the image of what is added (selectionImage; it was the image in the big image area).
  // CHANGED: the main product (no variant selected) is added without a variant, at its own price.
  // CHANGED: never a line the cart has already (its button is Go to Cart then): a customer's cart is known first
  // (afterCartRead), and a line found in it is not sent again.
  protected addToCart(cartKnown = false): void {
    const item = this.product();
    if (!item || this.cartBlocked() || !this.hasValidSelection(item)) return;
    if (!cartKnown && this.auth.isAuthenticated() && !this.cart.customerCartLoaded()) {
      this.afterCartRead(() => this.addToCart(true));
      return;
    }
    const variant = this.selectedVariant();
    const size = this.chosenListSize();
    if (this.inCart()) {
      this.toast.showSuccess(`${cartItemName(item, variant, size)} is already in your cart.`);
      return;
    }
    const image = this.selectionImage();
    if (!this.auth.isAuthenticated() && this.clothing() === true && (this.optionsNeedLogin() || this.sizeListStatus() === 'login')) {
      this.toast.showError(SIZES_AFTER_LOGIN);
      return;
    }
    if ((variant && variantHasSize(variant)) || size) {
      this.submitToCart(item, this.quantity(), { variant, size, openCart: true, image });
    } else {
      this.submitToCart(item, this.quantity(), { variant, image, onAdded: () => this.addedToCart.set(true) });
    }
  }

  /**
   * Buy Now orders just this item, with the selected option and quantity. place_order orders cart rows, so the item is
   * added to the cart (shopping_cart/insert, the same body as Add to Cart), its new row is read back
   * (shopping_cart/get), and checkout opens for that row only: Delivery Address, then Payment (`?cartId=`), which
   * orders it with its CART_ID and leaves the rest of the cart as it is. A guest signs in first and comes back here,
   * where it carries on (resumeCartAction).
   */
  // CHANGED: opened the old demo checkout page (/checkout), which places no real order, after an Add to Cart.
  // CHANGED: with the image of what is added, as Add to Cart.
  // CHANGED: the main product (no variant selected) is ordered without a variant, as Add to Cart.
  // CHANGED: a line the customer's cart has already is not added again: that row is ordered (its quantity, said when
  // it is not the one chosen here). The cart is known first (afterCartRead).
  protected buyNow(cartKnown = false): void {
    const item = this.product();
    if (!item || this.cartBlocked() || !this.hasValidSelection(item)) return;
    const variant = this.selectedVariant();
    // CHANGED (new): a size chosen from the size list.
    const size = this.chosenListSize();
    const quantity = this.quantity();
    if (!this.auth.isAuthenticated()) {
      this.signInToContinue('buyNow', item, variant, quantity, size);
      return;
    }
    if (!cartKnown && !this.cart.customerCartLoaded()) {
      this.afterCartRead(() => this.buyNow(true), true);
      return;
    }
    const image = this.selectionImage();
    const request = this.cartRequest(item, quantity, variant, size);
    const customerId = this.auth.customerId();
    if (!request || customerId === undefined) return;
    const line = this.selectionLine();
    const inCartRow = line ? this.cart.customerRowOf(line) : undefined;
    if (inCartRow) {
      this.openRowCheckout(inCartRow, quantity, request.itemName);
      return;
    }

    const knownCartIds = new Set(this.cart.items().flatMap(({ apiDetails }) => (apiDetails ? [apiDetails.cartId] : [])));
    let added = false;
    this.adding.set(true);
    this.buyingNow.set(true);
    this.shoppingCart
      .addItem(request.payload, image)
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
          // The backend added to a row of this option that was already in the cart: that row is what is ordered.
          // CHANGED: shared with a line found in the cart before (openRowCheckout); same message.
          this.openRowCheckout(row, quantity, request.itemName);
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
            else this.signInToContinue('buyNow', item, variant, quantity, size);
            return;
          }
          this.toast.showError(this.errorMessage(error));
        },
      });
  }

  /** Go to Cart (shown instead of Add to Cart when the selection is in the cart already). */
  // CHANGED (new)
  protected goToCart(): void {
    void this.router.navigate([this.routes.cart]);
  }

  /**
   * Buy Now's checkout of one cart row: Delivery Address for that CART_ID only. When the row's quantity is not the one
   * chosen here (it was in the cart already), the order is for the row's quantity, and the customer is told so.
   */
  // CHANGED (new): moved out of buyNow (same message and navigation), shared with a line found in the cart.
  private openRowCheckout(row: CartItem, quantity: number, itemName: string): void {
    if (!row.apiDetails) return;
    if (row.quantity !== quantity) {
      this.toast.showError(`${itemName} was already in your cart, so this order is for a quantity of ${row.quantity}.`);
    }
    void this.router.navigate([this.routes.deliveryAddress], {
      queryParams: { [CHECKOUT_CART_ID_PARAM]: row.apiDetails.cartId },
    });
  }

  /**
   * Runs `then` once the signed-in customer's cart is known, so Add to Cart / Buy Now can tell whether the selection is
   * in it already. It is the read CartService starts with the session (loadCustomerCart; one shared shopping_cart/get
   * while it runs, never a second one); this waits only when a button is pressed before that read is in. Both buttons
   * are off meanwhile (Buy Now's shows its loader). A failed read does not stop them: they carry on as before.
   */
  // CHANGED (new)
  private afterCartRead(then: () => void, forBuyNow = false): void {
    if (this.adding()) return;
    this.adding.set(true);
    this.buyingNow.set(forBuyNow);
    this.cart
      .loadCustomerCart()
      .pipe(
        map(() => undefined),
        catchError(() => of(undefined)),
        take(1),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => {
        this.adding.set(false);
        this.buyingNow.set(false);
        then();
      });
  }

  /**
   * A "You may also like" card's Add to Cart. Its card has no size choice, so its variants are read first
   * (product_variant/get): a product with sizes opens its own page, where the customer (or guest) chooses one; any
   * other product is added as before (a guest signs in first). When its variants cannot be read, nothing is added (the
   * Add to Cart message; a guest whom product_variant/get refuses signs in).
   */
  // CHANGED: it added every product straight away (a product with sizes went in with no size chosen).
  // CHANGED: a guest's sizes are checked before Login too (product_variant/get is public), so a guest is never sent to
  // Login for a product whose size is not chosen yet.
  // CHANGED: clothing (its category's name) always opens its page; any other product is added without a size. When the
  // category's name is unknown, the variants decide, as before.
  // CHANGED: a guest's product goes to their cart on this device (submitToCart); when product_variant/get refuses a
  // guest, its page opens (its options decide there) instead of Login.
  protected addRelatedToCart(id: string): void {
    const item = this.productService.findById(id);
    if (!item || this.adding()) return;
    const productId = Number(item.id);
    this.adding.set(true);
    forkJoin({
      variants: this.variantService.loadProductVariants(productId),
      clothing: this.productService.loadCategories().pipe(
        map((categories) => productIsClothing(item, categories)),
        catchError(() => of(productIsClothing(item, []))),
      ),
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ variants, clothing }) => {
          this.adding.set(false);
          const needsSize =
            clothing ??
            variants.some(
              (variant) =>
                variant.productId === productId && variant.status.trim().toUpperCase() === 'ACTIVE' && variantHasSize(variant),
            );
          if (needsSize) this.chooseSizeOnProductPage(item);
          else this.submitToCart(item, 1);
        },
        error: (error: unknown) => {
          this.adding.set(false);
          if (isAuthError(error) && !this.auth.isAuthenticated()) void this.router.navigate([this.routes.products, item.id]);
          else this.toast.showError(CART_ERROR);
        },
      });
  }

  /** Opens `item`'s own page, where its size (and the rest of its options) is chosen before it is added. */
  // CHANGED (new)
  private chooseSizeOnProductPage(item: Product): void {
    this.toast.showError(`Please select a size for ${item.name}.`);
    void this.router.navigate([this.routes.products, item.id]);
  }

  // CHANGED: retries the product request (and the catalog, if it failed).
  protected retryLoad(): void {
    this.productRetry.update((count) => count + 1);
    this.productService.load();
  }

  /**
   * The gallery heart: adds (or removes) the variant selected on this page, else the main product (PRODUCT_VARIANT_ID
   * null).
   */
  // CHANGED: POST wishlist/manage with PRODUCT_ID and wishlistVariantId() as PRODUCT_VARIANT_ID.
  protected toggleWishlist(): void {
    const item = this.product();
    if (item && !this.wishlistBlocked()) this.wishlist.toggleProduct(item, this.wishlistVariantId());
  }

  /**
   * The PRODUCT_VARIANT_ID of the gallery heart (POST wishlist/manage, and whether the heart is filled): the variant
   * the customer selected on this page (its card, a colour / size / material, or its gallery thumbnail), else null:
   * the main product, which the page shows until a variant is selected.
   */
  // CHANGED: a computed signal (it was a method) so the template's heart follows the selected variant.
  // CHANGED: null for the main product. It was the first variant in stock (else the first) when none was selected,
  // so the wishlist showed a variant the customer never chose.
  protected readonly wishlistVariantId = computed(() => this.selectedVariant()?.id ?? null);

  /** A "You may also like" card's heart: that product (the main product: a card selects no variant). */
  // CHANGED (new): split from toggleWishlist, which only handles the viewed product now.
  protected toggleRelatedWishlist(item: Product): void {
    this.wishlist.toggleProduct(item);
  }

  /** A gallery image failed to display: its S3 URL gets one fresh URL (it may have expired), then it is dropped. */
  // CHANGED (new)
  // CHANGED: any of the product's own images (gallerySources), or any variant's (each is a thumbnail).
  // CHANGED: the selection's images (shownSources), or the main product's.
  protected galleryImageFailed(src: string): void {
    const source = [...this.shownSources(), ...this.gallerySources()]
      .find((option) => this.productImages.src(option) === src);
    if (source) this.productImages.failed(source, src);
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

  // CHANGED: also a size from the variants (sizeNeeded), checked first; the message shows under the sizes, which are
  // brought into view with the first available one focused.
  // CHANGED: clothing without a size to choose is never added (the message shows under Size).
  // CHANGED: a size from the size list is required the same way. A guest whom the size list refused passes: they
  // sign in and choose the size after Login (resumeCartAction asks for it).
  private hasValidSelection(item: Product): boolean {
    if (this.sizeUnavailable()) {
      this.selectionError.set(SIZE_UNAVAILABLE);
      this.variantSelector()?.focusSizes();
      return false;
    }
    if (this.sizeListFailed()) {
      this.selectionError.set(SIZES_LOAD_ERROR);
      return false;
    }
    if (this.sizeNeeded() || this.listSizeNeeded()) {
      this.selectionError.set(SIZE_REQUIRED);
      this.variantSelector()?.focusSizes();
      return false;
    }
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
   * With `openCart`, a successful insert opens the cart instead (it reads shopping_cart/get itself); a failed one
   * stays here with its message.
   */
  // CHANGED: optional selected variant.
  // CHANGED: options object (was onAdded, variant), with openCart.
  // CHANGED: and the size chosen from the size list (`size`), sent as SIZE.
  // CHANGED: a guest's item goes to their cart on this device (addToGuestCart) instead of Login.
  // CHANGED: the row keeps the image in the big image area (options.image).
  private submitToCart(item: Product, quantity: number, options: CartAddOptions = {}): void {
    if (this.adding()) return;
    const { variant = null, size = null, onAdded, openCart = false, image = null } = options;

    if (!this.auth.isAuthenticated()) {
      this.addToGuestCart(item, quantity, options);
      return;
    }
    // CHANGED: the checks and the body moved to cartRequest (shared with Buy Now); unchanged.
    const request = this.cartRequest(item, quantity, variant, size);
    if (!request) return;
    const { payload, itemName } = request;
    this.adding.set(true);
    this.shoppingCart
      .addItem(payload, image)
      .pipe(
        finalize(() => this.adding.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.toast.showSuccess(`${itemName} added to your cart.`);
          if (openCart) {
            void this.router.navigate([this.routes.cart]);
            return;
          }
          this.refreshCart();
          onAdded?.();
        },
        error: (error: unknown) => {
          // CHANGED: the session ended meanwhile (the interceptor could not renew it): Login, then back here. Still
          // signed in (the renewal could not reach the server): a plain message, never the backend's auth text.
          // CHANGED: the item (with its option, size and quantity) goes to the guest's cart on this device instead,
          // as for any guest (it was Login, then added).
          if (isAuthError(error)) {
            if (this.auth.isAuthenticated()) this.toast.showError(CART_ERROR);
            else this.addToGuestCart(item, quantity, options);
            return;
          }
          this.toast.showError(this.errorMessage(error));
        },
      });
  }

  /**
   * The shopping_cart/insert body for `item`: the selected `variant`'s seller, ID and price, else the main product's
   * seller and price (no variant). Null, after telling the customer why, when it cannot be sent (not a customer
   * account, variant or size details missing).
   */
  // CHANGED (new): moved out of submitToCart (same checks, messages and body) so Buy Now sends the same body.
  // CHANGED: with the size chosen from the size list (`size`) for a variant saved without a size.
  private cartRequest(
    item: Product,
    quantity: number,
    variant: ProductVariant | null,
    size: SizeOption | null = null,
  ): { payload: CartRequest; itemName: string } | null {
    if (this.auth.customerId() === undefined) {
      this.toast.showError('Only customer accounts can add items to the cart.');
      return null;
    }
    return this.cartLine(item, quantity, variant, size);
  }

  /**
   * The cart row for `item` (what shopping_cart/insert needs but the customer): the selected `variant`'s seller, ID and
   * price, else the main product's seller and price (no variant), and the size. Null, after telling the visitor why,
   * when variant or size details are missing. A guest's row (addToGuestCart) is checked the same way as a customer's.
   */
  // CHANGED (new): split from cartRequest (its checks and body, without the customer account check).
  // CHANGED: the main product (no `variant`) sends PRODUCT_VARIANT_ID null (it sent products/get's VARIANT_ID, which
  // the API does not send, so it could not be added), and SELLER_ID only when it has one (a product the Admin created
  // has none): nothing is made up.
  private cartLine(
    item: Product,
    quantity: number,
    variant: ProductVariant | null,
    size: SizeOption | null,
  ): { payload: CartRequest; itemName: string } | null {
    // CHANGED: the selected variant's seller, ID and price; the product's when no variant is selected.
    // CHANGED: no seller (neither the variant nor the product has one) is no longer an error: SELLER_ID is left out.
    const sellerId = variant?.sellerId ?? item.sellerId;
    const variantId = variant ? Number(variant.id) : null;
    const unitPrice = variant ? variant.price : item.price;
    if (variantId !== null && (!Number.isSafeInteger(variantId) || variantId <= 0)) {
      this.toast.showError('This product cannot be added to the cart right now. Variant details are missing.');
      return null;
    }
    // CHANGED (new): SIZE is the chosen variant's size ID (each variant row is one colour + size); null for a product
    // without sizes. A size the customer chose must have its ID, or the row would be saved without it.
    // CHANGED: a variant saved without a size sends the SIZE_ID chosen from the size list (sizes/get), if any.
    const variantSized = !!variant && variantHasSize(variant);
    const sizeId = variantSized ? variant.sizeId : (size?.id ?? null);
    if (variantSized && sizeId === null) {
      this.toast.showError('This product cannot be added to the cart right now. Size details are missing.');
      return null;
    }
    const amounts = this.cartAmounts(unitPrice, quantity);
    return {
      payload: {
        PRODUCT_ID: Number(item.id),
        // CHANGED: SELLER_ID only when there is one; PRODUCT_VARIANT_ID null for the main product (see above).
        ...(sellerId !== undefined ? { SELLER_ID: sellerId } : {}),
        PRODUCT_VARIANT_ID: variantId,
        SIZE: sizeId,
        QUANTITY: quantity,
        UNIT_PRICE: unitPrice,
        DISCOUNT: amounts.discount,
        TAX: amounts.tax,
        TOTAL_AMOUNT: amounts.total,
      },
      // CHANGED: with the size list size ("Shirt (Charcoal, Size M)").
      // CHANGED: cartItemName (the same name).
      itemName: cartItemName(item, variant, size),
    };
  }

  /**
   * A guest's Add to Cart: the item, with its variant, size, quantity and price, goes to their cart on this device
   * (CartService.addGuestItem; the same product, variant and size adds to its quantity). No Login and no request:
   * Proceed to Checkout signs them in and moves it into their own cart. `openCart` / `onAdded` as in submitToCart.
   */
  // CHANGED (new)
  // CHANGED: the row shows the image of what is added (`image`) when there is one.
  // CHANGED: the main product's row has no variant (variantId null), and no seller when the product has none.
  private addToGuestCart(
    item: Product,
    quantity: number,
    { variant = null, size = null, onAdded, openCart = false, image: addedImage = null }: CartAddOptions,
  ): void {
    const line = this.cartLine(item, quantity, variant, size);
    if (!line) return;
    const { payload, itemName } = line;
    const variantSized = !!variant && variantHasSize(variant);
    const sizeName = variantSized ? variantOptionValue(variant, 'size') : (size?.name ?? '');
    const color = variant ? variantOptionValue(variant, 'colour') : '';
    const material = variant ? variantOptionValue(variant, 'material') : '';
    // The cart row shows the variant's image, price and stock (the product's when no variant is selected).
    // CHANGED: the image of what is added when there is one (the product's own or the variant's).
    const image = variant ? variantImageSource(variant) : {};
    const base: Product = {
      ...item,
      price: payload.UNIT_PRICE,
      ...(variant
        ? { originalPrice: undefined, discountLabel: undefined, stockLeft: variant.stock, inStock: variant.stock > 0 }
        : {}),
    };
    const product: Product = addedImage
      ? withCartImage(base, addedImage)
      : image.imageKey
        ? { ...base, imageKey: image.imageKey }
        : image.imageUrl
          ? { ...base, imageKey: undefined, imagePath: undefined, imageUrl: image.imageUrl }
          : base;
    const added = this.cart.addGuestItem({
      product,
      quantity,
      guest: {
        variantId: payload.PRODUCT_VARIANT_ID,
        sellerId: payload.SELLER_ID ?? null,
        sizeId: payload.SIZE,
        unitPrice: payload.UNIT_PRICE,
        variant: {
          ...(payload.PRODUCT_VARIANT_ID !== null ? { id: String(payload.PRODUCT_VARIANT_ID) } : {}),
          ...(variant?.name ? { name: variant.name } : {}),
          ...(color ? { color } : {}),
          ...(sizeName ? { size: sizeName } : {}),
          ...(payload.SIZE !== null ? { sizeId: payload.SIZE } : {}),
          ...(material ? { material } : {}),
        },
        addedAt: Date.now(),
      },
    });
    if (!added) {
      this.toast.showError(`Your cart already has as many of ${itemName} as can be ordered.`);
      return;
    }
    this.toast.showSuccess(`${itemName} added to your cart.`);
    if (openCart) {
      void this.router.navigate([this.routes.cart]);
      return;
    }
    onAdded?.();
  }

  /** Login, then back to this product page (Login reads returnUrl). */
  // CHANGED (new): shared by the guest check and an ended session.
  private signInAndReturn(): void {
    void this.router.navigate([this.routes.login], { queryParams: { returnUrl: this.router.url } });
  }

  /**
   * Keeps this Buy Now or Add to Cart (product, option with its size, and quantity), then Login; back here,
   * resumeCartAction carries on.
   */
  // CHANGED (new)
  // CHANGED: Add to Cart too (renamed from signInToBuyNow).
  // CHANGED: with the size chosen from the size list.
  // CHANGED: no image any more: the cart image follows the selection restored after Login (selectionImage).
  private signInToContinue(
    action: PendingAction,
    item: Product,
    variant: ProductVariant | null,
    quantity: number,
    size: SizeOption | null = null,
  ): void {
    const pending: PendingCartAction = {
      action,
      productId: item.id,
      variantId: variant?.id ?? null,
      size: this.selectedSize(),
      sizeId: size?.id ?? null,
      quantity,
      savedAt: Date.now(),
    };
    this.storage.setSession(STORAGE_KEYS.buyNow, pending);
    this.signInAndReturn();
  }

  /**
   * Carries on with the Buy Now or Add to Cart a guest started on this product before signing in (signInToContinue):
   * the same option (when one was chosen), size and quantity (at most what can be ordered now) are selected and the
   * button runs once (with its usual checks: no option chosen before Login means the size is asked for now).
   * It is dropped when it is older than BUY_NOW_RESUME_MS, or when its option is no longer offered (with a message).
   */
  // CHANGED (new)
  // CHANGED: Add to Cart too (renamed from resumeBuyNow).
  // CHANGED: no variant (variantId null) is the main product, which the page selects when it opens.
  private resumeCartAction(item: Product): void {
    const pending = pendingCartAction(this.storage.getSession<unknown>(STORAGE_KEYS.buyNow));
    if (!pending || pending.productId !== item.id) return;
    this.storage.removeSession(STORAGE_KEYS.buyNow);
    if (Date.now() - pending.savedAt > BUY_NOW_RESUME_MS) return;
    if (pending.variantId !== null) {
      if (!this.variants().some((variant) => variant.id === pending.variantId)) {
        this.toast.showError(BUY_NOW_OPTION_GONE);
        return;
      }
      // CHANGED: Buy Now was pressed with this variant, so its size (when it has one) was chosen.
      this.selectVariant({ id: pending.variantId, sizeChosen: true });
    }
    // CHANGED (new): the size chosen from the size list, unless it is no longer an active size. None chosen (the size
    // list refused the guest) means the size is asked for now.
    if (pending.sizeId !== null && this.listSizing() && this.sizeListStatus() === 'success') {
      if (!this.sizeOptions().some((size) => size.id === pending.sizeId)) {
        this.toast.showError(BUY_NOW_OPTION_GONE);
        return;
      }
      this.selectListedSize(pending.sizeId);
    }
    if (pending.size) this.selectSize(pending.size);
    this.quantity.set(Math.min(pending.quantity, this.maxQuantity()));
    // CHANGED: the image follows the restored selection (it was passed from the saved action).
    if (pending.action === 'addToCart') this.addToCart();
    else this.buyNow();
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
    this.galleryImage.set(''); // CHANGED (new)
    this.quantity.set(1);
    this.addedToCart.set(false);
    this.selectedColor.set(null);
    this.selectedSize.set(null);
    this.pincode.set('');
    this.deliveryMessage.set(null);
    this.selectionError.set('');
  }
}
