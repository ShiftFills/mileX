import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { APP_ROUTES } from '@core/constants/app-routes';
import { productCategoryLabel } from '@core/constants/product-categories';
import { AuthService } from '@core/services/auth.service';
import { PRODUCT_FALLBACK_IMAGE, ProductCatalogService, productMainImage } from '@core/services/product-catalog.service';
import { CartService } from '@core/services/cart.service';
import { ProductImageDisplayService, ProductImageSource } from '@core/services/product-image-display.service';
import { ToastService } from '@core/services/toast.service';
import { ProductVariant, ProductVariantService } from '@features/admin/services/product-variant.service';
import { cartImageChoice } from '@features/cart/services/cart-image-choice.service';
import { ShoppingCartService } from '@features/cart/services/shopping-cart.service';
import { Alert } from '@shared/components/alert/alert';
import { Card } from '@shared/components/card/card';
import { Filter, FilterOption } from '@shared/components/filter/filter';
import { LoadingSpinner } from '@shared/components/loading-spinner/loading-spinner';
import { PageHeading } from '@shared/components/page-heading/page-heading';
import { Pagination } from '@shared/components/pagination/pagination';
import { ProductCard } from '@shared/components/product-card/product-card';
import { Product, WishlistItem } from '@shared/models';
import { EMPTY, Observable, Subscription, catchError, finalize, forkJoin, map, of, switchMap, tap } from 'rxjs';
import {
  productIsClothing,
  variantHasSize,
  variantImageSource,
  variantOptionsLabel,
  variantText,
} from '../../components/product-variant-selector/product-variant-selector';
import { WishlistService } from '../../services/wishlist.service';

const ALL = 'all';
/** Wishlist items per wishlist/get request (LIMIT). */
const PAGE_SIZE = 5;
/** Units Move to Cart adds (as a product card's Add to Cart does). */
// CHANGED (new)
const MOVE_QUANTITY = 1;

type SavedStatus = 'idle' | 'loading' | 'success' | 'error';
type SavedAction = 'move' | 'remove';

/** One wishlist/get item (identified by PRODUCT_ID and PRODUCT_VARIANT_ID) and the product card shown for it. */
// CHANGED: a wishlist/get item (it was a move_to_cart/get row, identified by its CART_ID).
interface SavedItem {
  /**
   * `PRODUCT_ID:PRODUCT_VARIANT_ID` (`PRODUCT_ID:` for the main product): several variants of one product, and the
   * main product itself, can be saved, each its own card.
   */
  key: string;
  item: WishlistItem;
  product: Product;
  details: string[];
  /** The SELLER_ID Move to Cart sends: the saved variant's, else the product's (as on the Product View). */
  sellerId?: number;
  // CHANGED (new)
  /** The SIZE Move to Cart sends (see cartSize); absent when it is not known yet. */
  size?: number | null;
  /** Delisted (inactive product or variant): greyed out, no link to its page, cannot be moved to the cart. */
  unavailable: boolean;
}

interface SavedPage {
  page: number;
  items: SavedItem[];
  hasNext: boolean;
  total?: number;
}

/**
 * SIZE for shopping_cart/insert: the saved variant's size ID (the variant row is the colour + size saved), or null when
 * it has no size. Undefined when it cannot be told: the variant is not known, or its size has no ID.
 */
// CHANGED (new)
function cartSize(variant: ProductVariant | null): number | null | undefined {
  if (!variant) return undefined;
  if (variant.sizeId !== null) return variant.sizeId;
  return variantHasSize(variant) ? undefined : null;
}

/**
 * The card of a saved variant, as the Product View shows that variant when it is selected: its own image (when it has
 * one), its own PRICE with no struck MRP or "% OFF" (the variant API has no MRP), and its own SKU (else the product's).
 */
// CHANGED: also the variant's price and SKU (it was only its image, so the card showed the product's prices).
function withVariant(card: Product, variant: ProductVariant): Product {
  const image = variantImageSource(variant);
  const withDetails: Product = { ...card, price: variant.price };
  delete withDetails.originalPrice;
  delete withDetails.discountLabel;
  const sku = variantText(variant.sku);
  if (sku) withDetails.sku = sku;
  withDetails.imageUrl = image.imageUrl ?? PRODUCT_FALLBACK_IMAGE;
  delete withDetails.imageKey;
  delete withDetails.imagePath;
  if (image.imageKey) withDetails.imageKey = image.imageKey;
  return withDetails;
}

/**
 * True when the row's PRODUCT_IMAGE is a stored file path the card cannot show by itself: not a one-level S3 key
 * (signed by s3/images), not a full URL and not a legacy /uploads path. The backend's multipart products/insert stores
 * a product's images as "products/<id>/images/<uuid>.png": s3/images answers 404 for such a key, and as a path it
 * became the broken app-relative URL "/products/<id>/images/…", so the card showed its placeholder. products/get has
 * the file's public IMAGE_URL in IMAGES (productMainImage).
 */
// CHANGED (new)
function needsProductImage(product: Product): boolean {
  const path = product.imagePath?.trim() ?? '';
  return (
    !product.imageKey &&
    (!product.imageUrl || product.imageUrl === PRODUCT_FALLBACK_IMAGE) &&
    !!path &&
    !/^(?:https?:|blob:|data:)/i.test(path) &&
    !/^\/?uploads\//i.test(path)
  );
}

// CHANGED: productMainImage (the main image of a products/get product for a row whose PRODUCT_IMAGE is a path) moved to
// ProductCatalogService's file, so the cart rows use the same rule.

/**
 * A row card whose PRODUCT_IMAGE the card cannot show itself (needsProductImage): the product's image from products/get
 * when it was found, else the placeholder. It never keeps the path, which would only be a broken image request.
 */
// CHANGED (new)
function withProductImage(card: Product, image: ProductImageSource | null | undefined): Product {
  if (!needsProductImage(card)) return card;
  const shown: Product = { ...card };
  delete shown.imagePath;
  if (image?.imageKey) shown.imageKey = image.imageKey;
  if (image?.imageUrl) shown.imageUrl = image.imageUrl;
  return shown;
}

/**
 * The card of one wishlist item, from the wishlist/get row itself:
 * - The main product (saved without a variant, PRODUCT_VARIANT_ID null): the row's name, SKU, PRODUCT_IMAGE, stock,
 *   and prices priced like the product listing (SELLING_PRICE, then PRICE (MRP) struck through with its "% OFF" only
 *   when it is higher). No variant details.
 * - A saved variant: its name and options, image, price, SKU and stock from product_variant/get, when they could be
 *   loaded (without them, the card is shown from the row alone).
 * - Brand from BRAND_ID.
 * - Delisted (IS_ACTIVE "INACTIVE", or a variant whose STATUS is not ACTIVE): its prices greyed out, "no longer
 *   available", no link to its page, and no Move to Cart. Otherwise stock decides: zero stock is "Out of stock".
 * - A main product whose PRODUCT_IMAGE the card cannot show itself shows `productImage` (from products/get); a
 *   variant card is never given the product's image.
 */
// CHANGED: from the wishlist/get row (it combined a move_to_cart/get row with products/get and product_variant/get).
// CHANGED: the main product has no variant; a variant's card shows its own price and SKU too.
// CHANGED: `productImage`, the main product's image when its row's PRODUCT_IMAGE cannot be shown (needsProductImage).
function savedItem(
  item: WishlistItem,
  variants: readonly ProductVariant[] | undefined,
  brands: ReadonlyMap<string, string>,
  productImage: ProductImageSource | null | undefined,
): SavedItem {
  const { product } = item;
  const variant = item.variantId === null
    ? null
    : (variants?.find((option) => option.id === String(item.variantId) && option.productId === item.productId) ?? null);
  const card = variant
    ? withVariant(product, variant)
    : withProductImage(product, item.variantId === null ? productImage : undefined);
  const brand = product.brandName ?? (product.brand ? brands.get(product.brand) : undefined);
  const details = [
    ...(brand ? [`Brand: ${brand}`] : []),
    ...(variant ? [[variant.name, variantOptionsLabel(variant)].filter(Boolean).join(' · ')] : []),
    ...(card.sku ? [`SKU: ${card.sku}`] : []),
  ];
  const sellerId = variant?.sellerId ?? product.sellerId;
  // CHANGED (new): the saved variant's size ID for Move to Cart.
  // CHANGED: none for the main product (clothing then has its size chosen on its page).
  const size = item.variantId === null ? null : cartSize(variant);
  const entry = {
    key: `${item.productId}:${item.variantId ?? ''}`,
    item,
    ...(sellerId !== undefined && sellerId !== null ? { sellerId } : {}),
    ...(size !== undefined ? { size } : {}),
  };
  const variantStatus = variant?.status.trim().toUpperCase() ?? '';
  const delisted = product.isActive === false || (variantStatus !== '' && variantStatus !== 'ACTIVE');
  if (delisted) {
    return {
      ...entry,
      product: { ...card, inStock: false },
      details: [
        ...details,
        product.isActive === false ? 'This product is no longer available.' : 'This variant is no longer available.',
      ],
      unavailable: true,
    };
  }
  const inStock = variant ? variant.stock > 0 : product.inStock;
  return {
    ...entry,
    product: { ...card, inStock },
    details: inStock ? details : [...details, 'Out of stock'],
    unavailable: false,
  };
}

@Component({
  selector: 'app-wishlist',
  imports: [Alert, Card, Filter, LoadingSpinner, NgTemplateOutlet, PageHeading, Pagination, ProductCard, RouterLink],
  templateUrl: './wishlist.html',
  styleUrl: './wishlist.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Each saved product shows its own image (signed S3 URL).
  providers: [ProductImageDisplayService],
})
export class Wishlist {
  protected readonly wishlist = inject(WishlistService);
  private readonly cart = inject(CartService);
  protected readonly catalog = inject(ProductCatalogService);
  private readonly auth = inject(AuthService);
  private readonly shoppingCart = inject(ShoppingCartService);
  private readonly variantService = inject(ProductVariantService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly productImages = inject(ProductImageDisplayService);
  protected readonly routes = APP_ROUTES;

  private readonly selectedCategory = signal(ALL);
  protected readonly notice = signal('');

  // ---- The items saved on this device (WishlistService.deviceItems): a guest's wishlist, and a customer's items not
  // added to their wishlist yet ("Saved on this device") ----
  /** The brand names for the device items' cards (loadDeviceDetails). */
  // CHANGED (new)
  private readonly deviceBrands = signal<ReadonlyMap<string, string>>(new Map());
  /** Changes when loadDeviceDetails has read variant or image details (productVariants, productImageSources). */
  // CHANGED (new)
  private readonly deviceDetailsRead = signal(0);
  private deviceDetailsRequest?: Subscription;

  /**
   * Each device item as a card, built as a customer's wishlist item is (savedItem): a saved variant shows its own
   * image, price, options and SKU once its details are read; the main product its own; with its brand and stock.
   */
  // CHANGED (new): the device list showed the catalog products whose IDs were saved, without variant or details.
  protected readonly deviceSaved = computed<SavedItem[]>(() => {
    this.deviceDetailsRead();
    const brands = this.deviceBrands();
    return this.wishlist.deviceItems().map((item) =>
      savedItem(item, this.productVariants.get(item.productId), brands, this.productImageSources.get(item.productId)),
    );
  });

  // CHANGED: counts the device items (it counted the saved products).
  protected readonly filterOptions = computed<FilterOption[]>(() => {
    const items = this.wishlist.deviceItems();
    const counts = new Map<string, number>();
    for (const { product: { category } } of items) counts.set(category, (counts.get(category) ?? 0) + 1);
    return [
      { value: ALL, label: 'All', count: items.length },
      ...[...counts.keys()].sort().map((category) => ({
        value: category,
        label: productCategoryLabel(category),
        count: counts.get(category) ?? 0,
      })),
    ];
  });

  /** Falls back to "All" when the last item of the selected category is removed. */
  protected readonly activeCategory = computed(() => {
    const selected = this.selectedCategory();
    return this.filterOptions().some((option) => option.value === selected && option.count) ? selected : ALL;
  });

  /** The device items of the selected category, displayed in the responsive product grid. */
  // CHANGED: device items (it was products).
  protected readonly deviceShown = computed<SavedItem[]>(() => {
    const category = this.activeCategory();
    return this.deviceSaved().filter((entry) => category === ALL || entry.item.product.category === category);
  });

  // ---- The account's wishlist (wishlist/get): signed-in customers ----
  // CHANGED: the wishlist APIs (wishlist/get, wishlist/manage) replace the saved-for-later cart rows
  // (move_to_cart/get, move_to_cart/update, shopping_cart/delete). Products saved on this device earlier are still
  // listed below it.
  protected readonly isCustomer = computed(
    () => this.auth.user()?.userType?.trim().toUpperCase() === 'CUSTOMER',
  );
  /** A customer session without a CUSTOMER_ID: retrying cannot help, the customer has to sign in again (as in the cart). */
  protected readonly needsSignIn = computed(() => this.isCustomer() && this.auth.customerId() === undefined);
  protected readonly pageSize = PAGE_SIZE;
  protected readonly page = signal(1);
  protected readonly savedStatus = signal<SavedStatus>('idle');
  protected readonly savedError = signal('');
  protected readonly savedItems = signal<readonly SavedItem[]>([]);
  protected readonly hasNext = signal(false);
  protected readonly total = signal<number | undefined>(undefined);
  protected readonly showPagination = computed(() => this.page() > 1 || this.hasNext());
  /** The Remove / Move to Cart request in flight. One at a time, so two page refreshes never overwrite each other. */
  private readonly pending = signal<{ key: string; action: SavedAction } | null>(null);
  protected readonly busy = computed(() => this.pending() !== null);
  /** product_variant/get results by PRODUCT_ID while the page is open: paging back or refreshing requests none again. */
  // CHANGED: variants only (each wishlist/get row already carries its product's details, so no products/get).
  private readonly productVariants = new Map<number, readonly ProductVariant[]>();
  /**
   * The main image of a saved main product whose row's PRODUCT_IMAGE the card cannot show (needsProductImage), from
   * products/get by PRODUCT_ID while the page is open (null: products/get has none for it).
   */
  // CHANGED (new)
  private readonly productImageSources = new Map<number, ProductImageSource | null>();
  /** The last page there can be, learned when a page past the end came back empty. */
  private lastPage: number | null = null;
  private request?: Subscription;

  // The wishlist shows catalog products saved on this device, so it loads the catalog itself.
  constructor() {
    this.catalog.load();
    // A customer's wishlist, and the S3 image URLs of the products on screen (one request per distinct key; cached
    // URLs make none).
    if (this.isCustomer()) this.loadSaved({ moveDeviceItems: true });
    // CHANGED: the device items' images too.
    effect(() => {
      const products = [...this.savedItems(), ...this.deviceSaved()].map((item) => item.product);
      untracked(() => this.productImages.show(products));
    });
    // CHANGED (new): the device items' brands, variants and images.
    effect(() => {
      const items = this.wishlist.deviceItems();
      untracked(() => this.loadDeviceDetails(items));
    });
  }

  protected selectCategory(category: string): void {
    this.selectedCategory.set(category);
  }

  /** The heart of a device item: removes it from this device. */
  // CHANGED: the item's product and variant (it was a product ID), and a toast as for the account's items.
  protected remove(entry: SavedItem): void {
    this.wishlist.removeFromDevice(entry.item.productId, entry.item.variantId);
    this.toast.showSuccess(`${entry.product.name} was removed from your wishlist.`);
  }

  /**
   * Add to Cart on a device item (addToCart). The main product is added as before; a saved variant is added as that
   * variant, with its own seller and the price its card shows. Nothing for a delisted or out-of-stock item.
   */
  // CHANGED (new): device items can be variants now.
  protected addDeviceItemToCart(entry: SavedItem): void {
    if (entry.unavailable || !entry.product.inStock) return;
    const { variantId, product } = entry.item;
    if (variantId === null) {
      this.addToCart(product);
      return;
    }
    const variantProduct: Product = { ...entry.product, variantId };
    delete variantProduct.sellerId;
    if (entry.sellerId !== undefined) variantProduct.sellerId = entry.sellerId;
    this.addToCart(variantProduct);
  }

  // CHANGED: a guest's product goes to their cart on this device as a guest row (CartService.addGuestItem, with the
  // product's own variant, seller and price), which Proceed to Checkout moves into their cart after Login. Clothing
  // (or a product whose category is unknown, or without variant or seller details) opens its page, where its size and
  // options are chosen. A signed-in visitor's Add to Cart is unchanged.
  private addToCart(product: Product): void {
    if (this.auth.isAuthenticated()) {
      this.cart.add(product);
      this.notice.set(`${product.name} added to your cart`);
      return;
    }
    this.catalog.loadCategories().pipe(
      map((categories) => productIsClothing(product, categories)),
      catchError(() => of(productIsClothing(product, []))),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe((clothing) => {
      const { variantId, sellerId } = product;
      if (clothing !== false || variantId === undefined || sellerId === undefined) {
        if (clothing === true) this.toast.showError(`Please select a size for ${product.name}.`);
        void this.router.navigate([this.routes.products, product.id]);
        return;
      }
      const added = this.cart.addGuestItem({
        product,
        quantity: 1,
        guest: { variantId, sellerId, sizeId: null, unitPrice: product.price, addedAt: Date.now() },
      });
      if (added) this.notice.set(`${product.name} added to your cart`);
      else this.toast.showError(`${product.name} cannot be added to your cart right now.`);
    });
  }

  protected retryLoad(): void {
    this.catalog.load();
  }

  protected changePage(page: number): void {
    if (this.savedStatus() === 'loading' || this.busy() || page === this.page()) return;
    this.page.set(page);
    this.loadSaved();
  }

  /** "Sign in again" for a session without CUSTOMER_ID (returns to the wishlist), else "Try again". */
  protected retrySaved(): void {
    if (this.needsSignIn()) {
      this.auth.clearSession();
      void this.router.navigate([this.routes.login], { queryParams: { returnUrl: this.routes.wishlist } });
      return;
    }
    if (this.savedStatus() !== 'loading') this.loadSaved({ moveDeviceItems: true });
  }

  /** The card button that shows this item's request in flight (heart: Remove, Add to Cart: Move to Cart). */
  protected cardAction(item: SavedItem): 'wishlist' | 'add' | null {
    const pending = this.pending();
    if (pending?.key !== item.key) return null;
    return pending.action === 'move' ? 'add' : 'wishlist';
  }

  /**
   * Remove (the filled heart): POST wishlist/manage with the item's PRODUCT_ID, PRODUCT_VARIANT_ID (null for the main
   * product) and "REMOVE".
   */
  // CHANGED: wishlist/manage (it was DELETE shopping_cart/delete with the saved row's IDs).
  protected removeSaved(entry: SavedItem): void {
    const { productId, variantId } = entry.item;
    this.runAction(entry, 'remove', () => this.wishlist.manage(productId, variantId, 'REMOVE'));
  }

  /**
   * Move to Cart: POST shopping_cart/insert with the item's PRODUCT_ID, PRODUCT_VARIANT_ID (null for the main
   * product), its SIZE, its seller and the selling price shown on the card (one unit, with the Product View's
   * placeholder amounts: no discount or tax), then POST wishlist/manage "REMOVE", so the item leaves the wishlist only
   * once it is in the cart.
   */
  // CHANGED: shopping_cart/insert + wishlist/manage (move_to_cart/update needed a saved cart row's CART_ID, which a
  // wishlist item does not have).
  // CHANGED: with SIZE, the saved variant's size ID (moveSize).
  protected moveToCart(entry: SavedItem): void {
    if (!entry.product.inStock || entry.unavailable) return;
    const { productId, variantId } = entry.item;
    const sellerId = entry.sellerId;
    if (sellerId === undefined) {
      this.toast.showError(`${entry.product.name} cannot be moved to your cart right now. Seller details are missing.`);
      return;
    }
    const unitPrice = entry.product.price;
    let added = false;
    this.runAction(
      entry,
      'move',
      () =>
        this.moveSize(entry).pipe(
          switchMap((size) =>
            this.shoppingCart.addItem({
              PRODUCT_ID: productId,
              SELLER_ID: sellerId,
              PRODUCT_VARIANT_ID: variantId,
              SIZE: size,
              QUANTITY: MOVE_QUANTITY,
              UNIT_PRICE: unitPrice,
              DISCOUNT: 0,
              TAX: 0,
              TOTAL_AMOUNT: unitPrice * MOVE_QUANTITY,
              // CHANGED (new): the cart row shows the card's image (the saved variant's own, else the product's).
            }, cartImageChoice(entry.product)),
          ),
          tap(() => (added = true)),
          switchMap(() => this.wishlist.manage(productId, variantId, 'REMOVE')),
        ),
      (message) => {
        if (!added) return message;
        // In the cart, but still saved: the header count and the cart page show the new row.
        this.refreshCart();
        return `${entry.product.name} was added to your cart, but is still in your wishlist. ${message}`;
      },
    );
  }

  /**
   * The SIZE Move to Cart sends for `entry`. Only clothing (its category's name, from the public category list) is
   * bought by size: any other product sends none (null). Clothing sends its saved variant's size. When that variant
   * has none, its size is one of Size Management's, which the customer chooses on the product page: the move stops
   * (nothing is sent) and that page opens, so clothing never reaches the cart without a size. When the category's
   * name is unknown, the variant decides, as before.
   */
  // CHANGED (new)
  // CHANGED: by the product's category (clothing or not).
  // CHANGED: clothing without a saved size opens its product page to choose one (it said "No size is available").
  private moveSize(entry: SavedItem): Observable<number | null> {
    return this.catalog.loadCategories().pipe(
      map((categories) => productIsClothing(entry.product, categories)),
      catchError(() => of(productIsClothing(entry.product, []))),
      switchMap((clothing) =>
        clothing === false
          ? of(null)
          : this.savedVariantSize(entry).pipe(
              switchMap((size) => {
                if (!clothing || size !== null) return of(size);
                this.toast.showError(`Please select a size for ${entry.product.name}.`);
                void this.router.navigate([this.routes.products, String(entry.item.productId)]);
                return EMPTY;
              }),
            ),
      ),
    );
  }

  /**
   * The saved variant's size ID (null without a size). When the page could not tell (its product's variants were not
   * read), they are read again now (product_variant/get); a variant no longer listed has no size to send (null). A size
   * without an ID stops the move, so the item never reaches the cart without its size.
   */
  // CHANGED: split from moveSize (unchanged).
  private savedVariantSize(entry: SavedItem): Observable<number | null> {
    if (entry.size !== undefined) return of(entry.size);
    const { productId, variantId } = entry.item;
    return this.variantService.loadProductVariants(productId).pipe(
      tap((variants) => this.productVariants.set(productId, variants)),
      map((variants) => {
        const variant = variants.find((option) => option.id === String(variantId) && option.productId === productId);
        const size = variant ? cartSize(variant) : null;
        if (size === undefined) {
          throw new Error(`${entry.product.name} cannot be moved to your cart right now. Size details are missing.`);
        }
        return size;
      }),
    );
  }

  /**
   * Sends one action (one at a time: the card shows a spinner and every card's buttons are disabled). Once the API
   * reports success the card leaves the screen, then the current page is read again to fill its place. A failed
   * request keeps the card and shows the API's message (`failureMessage` can reword it). Move to Cart also reads the
   * cart again, so the header count and the cart page show the change.
   */
  private runAction(
    entry: SavedItem,
    action: SavedAction,
    send: () => Observable<void>,
    failureMessage: (message: string) => string = (message) => message,
  ): void {
    if (this.pending()) return;
    const { key } = entry;
    const name = entry.product.name;
    this.pending.set({ key, action });
    send()
      .pipe(
        tap(() => {
          this.savedItems.update((items) => items.filter((item) => item.key !== key));
          this.toast.showSuccess(
            action === 'move' ? `${name} was moved to your cart.` : `${name} was removed from your wishlist.`,
          );
          if (action === 'move') this.refreshCart();
        }),
        // The action succeeded; a failed refresh only leaves the page as it is now.
        switchMap(() => this.fetchPage(this.page()).pipe(catchError(() => of(null)))),
        finalize(() => this.pending.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (result) => {
          if (result) this.applyPage(result);
        },
        error: (error: unknown) => this.toast.showError(failureMessage(this.catalog.getErrorMessage(error))),
      });
  }

  // CHANGED: `moveDeviceItems` (when the page opens, and Try again): items saved on this device (as a guest) are added
  // to the wishlist first (WishlistService.mergeDeviceItems, shared with the move a login started), so the page lists
  // them; any that could not be added stay "Saved on this device" and are reported. Paging moves nothing.
  private loadSaved({ moveDeviceItems = false }: { moveDeviceItems?: boolean } = {}): void {
    this.request?.unsubscribe();
    if (this.needsSignIn()) {
      this.showSavedError('A valid customer ID is unavailable. Sign in again to load your wishlist.');
      return;
    }
    this.savedStatus.set('loading');
    this.savedError.set('');
    const merged$ = moveDeviceItems && this.wishlist.hasDeviceItems()
      ? this.wishlist.mergeDeviceItems().pipe(
          tap(({ failed }) => {
            if (failed.length) {
              this.toast.showError(
                failed.length === 1
                  ? 'An item saved on this device could not be added to your wishlist. It is still listed under “Saved on this device”.'
                  : `${failed.length} items saved on this device could not be added to your wishlist. They are still listed under “Saved on this device”.`,
              );
            }
          }),
          // The wishlist is still read: its own error, if any, is shown below.
          catchError(() => of(null)),
        )
      : of(null);
    this.request = merged$
      .pipe(
        switchMap(() => this.fetchPage(this.page())),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (result) => this.applyPage(result),
        error: (error: unknown) => this.showSavedError(this.catalog.getErrorMessage(error)),
      });
  }

  /**
   * Reads what the device items' cards need (loadItemDetails: brand names, the saved variants' details, a main
   * product's image its row cannot show), then builds them again. Details read before are not requested again.
   */
  // CHANGED (new)
  private loadDeviceDetails(items: readonly WishlistItem[]): void {
    this.deviceDetailsRequest?.unsubscribe();
    if (!items.length) return;
    this.deviceDetailsRequest = this.loadItemDetails(items)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((brands) => {
        this.deviceBrands.set(brands);
        this.deviceDetailsRead.update((count) => count + 1);
      });
  }

  private showSavedError(message: string): void {
    this.savedError.set(message);
    this.savedStatus.set('error');
    this.toast.showError(message);
  }

  private applyPage(result: SavedPage): void {
    if (!result.items.length && result.page > 1) {
      // Past the end (its last items were removed, or the page before ended exactly at LIMIT): show the page before.
      this.lastPage = result.page - 1;
      this.page.set(result.page - 1);
      this.loadSaved();
      return;
    }
    this.savedItems.set(result.items);
    this.hasNext.set(result.hasNext && (this.lastPage === null || result.page < this.lastPage));
    this.total.set(result.total);
    this.savedStatus.set('success');
  }

  /** One wishlist/get page (LIMIT / OFFSET) with the product card of each item. */
  // CHANGED: wishlist/get (WishlistService.loadPage) replaces move_to_cart/get.
  private fetchPage(page: number): Observable<SavedPage> {
    return this.wishlist.loadPage(PAGE_SIZE, (page - 1) * PAGE_SIZE).pipe(
      switchMap(({ items, hasNext, total }) =>
        this.loadItemDetails(items).pipe(
          map((brands) => ({
            page,
            items: items.map((item) =>
              savedItem(
                item,
                this.productVariants.get(item.productId),
                brands,
                this.productImageSources.get(item.productId),
              ),
            ),
            hasNext,
            ...(total !== undefined ? { total } : {}),
          })),
        ),
      ),
    );
  }

  /**
   * The details a wishlist/get row does not carry:
   * - the brand names (cached app-wide);
   * - for each PRODUCT_ID with a saved variant not seen yet, product_variant/get?PRODUCT_ID=<id>&VARIANT_ID=-1 (the saved
   *   variant's name, options, image, price, seller and stock). A product whose variants fail is shown from its row and
   *   requested again next time;
   * - for a main product whose row's PRODUCT_IMAGE the card cannot show (needsProductImage), not seen yet,
   *   products/get?PRODUCT_ID=<id> (ProductCatalogService.loadProductOffer, active or not) for the IMAGE_URL of that
   *   image. One that fails shows the placeholder and is requested again next time.
   * Any other main product needs nothing.
   */
  // CHANGED: no products/get per product any more (the wishlist/get row has the product's name, image and prices).
  // CHANGED: no product_variant/get for a product saved only as the main product.
  // CHANGED: renamed from loadVariantDetails; also the main product image a row cannot show (productImageSources).
  private loadItemDetails(items: readonly WishlistItem[]): Observable<ReadonlyMap<string, string>> {
    if (!items.length) return of(new Map<string, string>());
    const brands$ = this.catalog.loadAllBrands().pipe(
      map((brands) => new Map(brands.map((brand) => [`brand-${brand.id}`, brand.label] as const))),
      catchError(() => of(new Map<string, string>())),
    );
    const withVariants = items.filter((item) => item.variantId !== null).map((item) => item.productId);
    const missing = [...new Set(withVariants)].filter((id) => !this.productVariants.has(id));
    const imagePaths = new Map(
      items
        .filter((item) => item.variantId === null && needsProductImage(item.product))
        .filter((item) => !this.productImageSources.has(item.productId))
        .map((item) => [item.productId, item.product.imagePath?.trim() ?? ''] as const),
    );
    const lookups: Observable<unknown>[] = [
      ...missing.map((id) =>
        this.variantService.loadProductVariants(id).pipe(
          tap((variants) => this.productVariants.set(id, variants)),
          catchError(() => of(null)),
        ),
      ),
      ...[...imagePaths].map(([id, path]) =>
        this.catalog.loadProductOffer(id).pipe(
          tap((offer) => this.productImageSources.set(id, offer ? productMainImage(offer.product, path) : null)),
          catchError(() => of(null)),
        ),
      ),
    ];
    if (!lookups.length) return brands$;

    return forkJoin({ brands: brands$, details: forkJoin(lookups) }).pipe(map(({ brands }) => brands));
  }

  /** Reads the customer's cart again, so the header count and the cart page show the change. */
  private refreshCart(): void {
    const customerId = this.auth.customerId();
    if (customerId === undefined) return;
    this.shoppingCart
      .getCart(customerId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (items) => this.cart.mergeFetchedItems(items),
        // The wishlist action already succeeded; the cart page reads the cart again when it opens.
        error: () => undefined,
      });
  }
}
