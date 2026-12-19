import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Observable, ReplaySubject, catchError, map, shareReplay, tap, throwError } from 'rxjs';
import { PaginatedResponse, Product, ProductGalleryImage, ProductVariantOption } from '@shared/models';
import { productImageUrl } from '@shared/utils/product-image-url';
import { API_ENDPOINTS } from '../constants/api-endpoints';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';
import { MasterDataSyncService } from './master-data-sync.service';
import { isS3ImageKey } from './s3-image.service';

export type ProductCatalogStatus = 'idle' | 'loading' | 'success' | 'error';

/** Stock image a product gets when products/get sends no image URL (IMAGE_URL). */
// CHANGED: exported, so the All Products table can show its own "no image" placeholder instead.
export const PRODUCT_FALLBACK_IMAGE = './images/latest-gadgets.svg';
const MAX_CACHED_PRODUCT_PAGES = 20;

export interface ProductLookupOption {
  id: string;
  label: string;
  /**
   * Categories only: CATEGORY_IMAGE when it is an S3 key ("categories/<file name>"), or else as `imagePath` (another
   * stored path). Shown with ProductImageDisplayService; absent when the API sends no image.
   */
  // CHANGED (new): the Home category section shows each category's own image.
  imageKey?: string;
  imagePath?: string;
}

// CHANGED (new): API STATUS values for the All Products status filter.
// CHANGED: -1, every status in the Admin listing ("All" tab, `STATUS=-1`); a Seller's "All" sends no STATUS (AllProducts).
export type ProductListingStatus = 'ACTIVE' | 'INACTIVE' | -1;
/** STATUS sent by the storefront's products/get calls: inactive products are delisted. */
// CHANGED (new)
const ACTIVE_STATUS: ProductListingStatus = 'ACTIVE';

/**
 * Product listing filters (Admin, Seller and the Home storefront). An omitted category or brand is
 * sent as -1 (all); an omitted status is not sent (all statuses). `sellerId` is a positive ID for a
 * Seller login, -1 for every seller (Home page), or omitted to send no SELLER_ID (Admin).
 */
// CHANGED (new): server-side filters for loadListingPage.
// CHANGED: sellerId also accepts -1 (all sellers) for the Home page request.
export interface ProductListingFilters {
  categoryId?: number;
  brandId?: number;
  status?: ProductListingStatus;
  sellerId?: number;
}

/**
 * How a listing read uses the kept pages. `fresh`: always ask the API (the answer then replaces the kept one), for a
 * screen whose every tab, filter or page change must show the API's current data (Admin / Seller All Products).
 * Without it, a page already read for the same request is reused (Home, Products).
 */
// CHANGED (new)
export interface ProductListingReadOptions {
  fresh?: boolean;
}

export interface ProductInsertPayload {
  PRODUCT_NAME: string;
  CATEGORY_ID: number;
  SUB_CATEGORY_ID: number;
  BRAND_ID: number;
  PRODUCT_IMAGE: string;
  PRODUCT_VIDEO: string | null;
  PRODUCT_DESCRIPTION: string;
  HSN_CODE: string;
  TAX_RATE: number;
  SELLING_PRICE: number;
  PRICE: number;
  DISCOUNT: number;
  STOCK_QUANTITY: number;
  MINIMUM_ORDER_QUANTITY: number;
  MAXIMUM_ORDER_QUANTITY: number;
  WEIGHT: number | null;
  LENGTH: number | null;
  WIDTH: number | null;
  HEIGHT: number | null;
  /** Only for a Seller login (their own SELLER_ID); an Admin's request has no SELLER_ID property at all. */
  // CHANGED: optional (Admin used to send a placeholder SELLER_ID of 1).
  SELLER_ID?: number;
  CREATED_BY: number;
}

// CHANGED: PRODUCT_IMAGE may be null (an Admin's update sends the stored PRODUCT_IMAGE as is, and a product can have none).
export interface ProductUpdatePayload extends Omit<ProductInsertPayload, 'PRODUCT_IMAGE' | 'MINIMUM_ORDER_QUANTITY' | 'MAXIMUM_ORDER_QUANTITY'> {
  PRODUCT_ID: number;
  PRODUCT_IMAGE: string | null;
  MINIMUM_ORDER_QUANTITY: number | null;
  MAXIMUM_ORDER_QUANTITY: number | null;
}

/**
 * The text fields of Admin Add Product's multipart products/insert. There are no PRODUCT_IMAGE / PRODUCT_VIDEO paths
 * (the image and video files themselves are sent: the backend uploads them to S3, records them and sets both) and no
 * SELLER_ID (an Admin's product has none).
 */
// CHANGED (new)
export type ProductFormFields = Omit<ProductInsertPayload, 'PRODUCT_IMAGE' | 'PRODUCT_VIDEO' | 'SELLER_ID' | 'CREATED_BY'>;

/** The text fields of the multipart products/insert, in the order they are appended (CREATED_BY follows them). */
// CHANGED (new)
const PRODUCT_FORM_FIELDS: readonly (keyof ProductFormFields)[] = [
  'PRODUCT_NAME', 'CATEGORY_ID', 'SUB_CATEGORY_ID', 'BRAND_ID', 'PRODUCT_DESCRIPTION', 'HSN_CODE', 'TAX_RATE',
  'SELLING_PRICE', 'PRICE', 'DISCOUNT', 'STOCK_QUANTITY', 'MINIMUM_ORDER_QUANTITY', 'MAXIMUM_ORDER_QUANTITY',
  'WEIGHT', 'LENGTH', 'WIDTH', 'HEIGHT',
];
/**
 * Multipart keys of the product's files, as in the working Postman request: every image is appended under the same
 * `images` key and every video under the same `videos` key.
 */
// CHANGED (new)
const PRODUCT_IMAGES_FIELD = 'images';

/** products/get uses this nested storage path for a media record; the matching IMAGE_URL is its display URL. */
function isProductImageStoragePath(path: string): boolean {
  return /^products\/[^/]+\/images\/[^/]+$/i.test(path);
}
const PRODUCT_VIDEOS_FIELD = 'videos';

/** A stored product image or video: its path (IMAGE_PATH / VIDEO_PATH) and the URL it is shown with. */
// CHANGED (new)
export interface ProductMediaFile {
  path: string;
  url: string;
}

/**
 * One of a product's own stored images as Admin Edit Product lists it (products/get IMAGES, plus a PRODUCT_IMAGE that
 * no IMAGES entry holds), shown like any product image (see ProductImageDisplayService).
 */
// CHANGED (new)
export interface ProductImageRecord extends ProductGalleryImage {
  /**
   * PRODUCT_IMAGE_ID, which products/images/update and /delete need. Null for a PRODUCT_IMAGE saved before the
   * IMAGES records existed: it is shown, but cannot be replaced or deleted on its own.
   */
  id: number | null;
  /** IMAGE_PATH (or the PRODUCT_IMAGE path); '' when the API sent none. */
  path: string;
}

/** One of a product's own stored videos as Admin Edit Product lists it (products/get VIDEOS, plus PRODUCT_VIDEO). */
// CHANGED (new)
export interface ProductVideoRecord {
  /** PRODUCT_VIDEO_ID, which products/videos/update and /delete need; null for a PRODUCT_VIDEO without a record. */
  id: number | null;
  /** VIDEO_PATH (or the PRODUCT_VIDEO path); '' when the API sent none. */
  path: string;
  /** The URL it plays from (VIDEO_URL, or a legacy "uploads/..." path), or null when there is none. */
  url: string | null;
}

/** What a product's image or video write sends and is about: the media kind and its multipart file key. */
// CHANGED (new)
export type ProductMediaKind = 'image' | 'video';

/** One stored image or video (its PRODUCT_IMAGE_ID / PRODUCT_VIDEO_ID) and the new file that replaces it. */
// CHANGED (new)
export interface ProductMediaReplacement {
  mediaId: number;
  file: File;
}

/**
 * The answer to a multipart products/insert: the success toast's text, the new product's ID and SKU, and the image
 * and video records the API stored, each with its URL.
 */
// CHANGED (new)
export interface ProductInsertResult {
  message: string;
  productId?: number;
  sku?: string;
  images: ProductMediaFile[];
  videos: ProductMediaFile[];
}

/**
 * products/delete's body: the product's own PRODUCT_ID, CATEGORY_ID, SUB_CATEGORY_ID and BRAND_ID, as its products/get
 * row carries them. deleteProduct takes them as optional and sends nothing unless every one is a positive ID.
 */
// CHANGED (new)
export interface ProductDeletePayload {
  PRODUCT_ID: number;
  CATEGORY_ID: number;
  SUB_CATEGORY_ID: number;
  BRAND_ID: number;
}

/** What each products/delete ID is called in the message when a product does not have it. */
// CHANGED (new)
const PRODUCT_DELETE_ID_NAMES: Readonly<Record<keyof ProductDeletePayload, string>> = {
  PRODUCT_ID: 'product',
  CATEGORY_ID: 'category',
  SUB_CATEGORY_ID: 'subcategory',
  BRAND_ID: 'brand',
};

export interface ProductDetails {
  PRODUCT_ID: number;
  PRODUCT_NAME: string;
  CATEGORY_ID: string;
  SUB_CATEGORY_ID: string;
  BRAND_ID: string;
  PRODUCT_CODE_SKU: string;
  PRODUCT_IMAGE: string | null;
  PRODUCT_VIDEO: string | null;
  PRODUCT_DESCRIPTION: string;
  HSN_CODE: string;
  TAX_RATE: string;
  SELLING_PRICE: string;
  PRICE: string;
  DISCOUNT: string;
  STOCK_QUANTITY: string;
  MINIMUM_ORDER_QUANTITY: string;
  MAXIMUM_ORDER_QUANTITY: string;
  WEIGHT: string;
  LENGTH: string;
  WIDTH: string;
  HEIGHT: string;
  HAS_VARIANTS?: boolean;
  /**
   * The product's stored images and videos (products/get IMAGES / VIDEOS, each with its URL), present only when the
   * API sends at least one. Products added with several images and videos have them here.
   */
  // CHANGED (new)
  IMAGES?: ProductMediaFile[];
  VIDEOS?: ProductMediaFile[];
  /**
   * Admin Edit Product's lists: every stored image and video with its PRODUCT_IMAGE_ID / PRODUCT_VIDEO_ID (an entry
   * without a URL is kept, so it can still be replaced or deleted), and a PRODUCT_IMAGE / PRODUCT_VIDEO that no record
   * holds first, without an ID. Only the product's own media: a variant's images are never here.
   */
  // CHANGED (new)
  IMAGE_RECORDS?: ProductImageRecord[];
  VIDEO_RECORDS?: ProductVideoRecord[];
}

interface ProductLookupDefinition {
  path: string;
  idParameter?: string;
  idField: string;
  idAliases?: readonly string[];
  labelField: string;
  labelAliases?: readonly string[];
  labelSuffix?: string;
  isActive?: (record: Record<string, unknown>) => boolean;
  /** Fields that may hold the option's image, checked in this order (categories: CATEGORY_IMAGE). */
  // CHANGED (new)
  imageAliases?: readonly string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function numericValue(value: unknown): number | undefined {
  if (typeof value !== 'number' && typeof value !== 'string') return undefined;
  if (typeof value === 'string' && !value.trim()) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function productActiveStatus(value: unknown): boolean | undefined {
  if (value === true || value === 1) return true;
  if (value === false || value === 0) return false;
  if (typeof value !== 'string') return undefined;

  switch (value.trim().toUpperCase()) {
    case '1':
    case 'TRUE':
    case 'ACTIVE':
      return true;
    case '0':
    case 'FALSE':
    case 'INACTIVE':
      return false;
    default:
      return undefined;
  }
}

/** A price as a product card shows it: SELLING_PRICE, plus PRICE (MRP) and its "% OFF" when MRP is higher.
 * DISCOUNT is also present in the API response as an amount; the badge percentage comes from the two displayed
 * prices so the badge stays consistent with the actual sale price, including when DISCOUNT is zero or stale.
 */
// CHANGED (new)
export interface ListingPrice {
  price: number;
  originalPrice?: number;
  discountLabel?: string;
}

/** One entry of a products/get record's VARIANTS, with its listing prices. */
// CHANGED (new)
export interface VariantListingPrice extends ListingPrice {
  variantId: string;
}

/**
 * products/get?PRODUCT_ID=<id> as the wishlist needs it: the product whether it is active or not (`isActive`
 * tells), and the listing prices of its VARIANTS (SELLING_PRICE, PRICE).
 */
// CHANGED (new)
export interface ProductOffer {
  product: Product;
  variantPrices: readonly VariantListingPrice[];
}

/**
 * The whole-number "N% OFF" of a price below its MRP: round((PRICE − SELLING_PRICE) ÷ PRICE × 100).
 * Multiplying before dividing keeps whole-rupee prices exact (no floating-point drift at a .5 boundary).
 */
// CHANGED: was discountLabel (same formula); returns the number so listingPrice can skip a 0% badge.
function discountPercent(price: number, originalPrice: number): number {
  return Math.round(((originalPrice - price) * 100) / originalPrice);
}

/**
 * The product listing's prices of a products/get record (a product, or one of its VARIANTS): SELLING_PRICE (else
 * PRICE) is the price; PRICE (MRP) is struck through with its "N% OFF" only when it is higher. Null without a price.
 * A markdown that rounds to 0% (under 0.5% of MRP) is treated as no offer, so no "0% OFF" badge is shown.
 */
// CHANGED (new): the rule mapProduct always applied, shared with the wishlist's variant prices.
// CHANGED: no MRP or badge when the discount rounds to 0%.
function listingPrice(record: Record<string, unknown>): ListingPrice | null {
  const price = numericValue(record['SELLING_PRICE']) ?? numericValue(record['PRICE']);
  if (price === undefined || price < 0) return null;
  const mrp = numericValue(record['PRICE']);
  const percent = mrp !== undefined && mrp > price ? discountPercent(price, mrp) : 0;
  return mrp !== undefined && percent > 0
    ? { price, originalPrice: mrp, discountLabel: `${percent}% OFF` }
    : { price };
}

/**
 * One products/get record as a storefront product (null when it has no PRODUCT_ID, name or price).
 * Exported for wishlist/get, whose rows carry the same product fields.
 */
// CHANGED: exported (the wishlist rows are mapped with the same rules); unchanged otherwise.
export function mapProduct(value: unknown): Product | null {
  if (!isRecord(value)) return null;

  const rawId = value['PRODUCT_ID'];
  const name = typeof value['PRODUCT_NAME'] === 'string' ? value['PRODUCT_NAME'].trim() : '';
  // CHANGED: prices from listingPrice (same rule as before).
  const pricing = listingPrice(value);
  if (
    (typeof rawId !== 'string' && typeof rawId !== 'number') ||
    !String(rawId).trim() ||
    !name ||
    pricing === null
  ) {
    return null;
  }

  const stock = numericValue(value['STOCK_QUANTITY']);
  // CHANGED (new): VARIANTS (ID, selling price, stock), so a wishlist heart has a VARIANT_ID to send.
  const rawVariants = value['VARIANTS'] ?? value['variants'];
  const variantOptions = Array.isArray(rawVariants)
    ? rawVariants.flatMap((variant): ProductVariantOption[] => {
        if (!isRecord(variant)) return [];
        const id = productFieldText(variant['VARIANT_ID']).trim();
        const price = listingPrice(variant)?.price;
        const variantStock = numericValue(variant['STOCK_QUANTITY']);
        return id && price !== undefined ? [{ id, price, inStock: variantStock !== undefined && variantStock > 0 }] : [];
      })
    : undefined;
  const maxOrderQuantity = numericValue(value['MAXIMUM_ORDER_QUANTITY']);
  const variantId = numericValue(value['VARIANT_ID']);
  const sellerId = numericValue(value['SELLER_ID']);
  const taxRate = numericValue(value['TAX_RATE']);
  const discount = numericValue(value['DISCOUNT']);
  const categoryId = value['CATEGORY_ID'];
  const brandId = value['BRAND_ID'];
  const isActive = productActiveStatus(value['IS_ACTIVE']);
  const category =
    typeof categoryId === 'string' || typeof categoryId === 'number'
      ? `category-${categoryId}`
      : 'uncategorized';
  const brand =
    typeof brandId === 'string' || typeof brandId === 'number'
      ? `brand-${brandId}`
      : undefined;
  // CHANGED: without an IMAGE_URL, the URLs of the product's IMAGES (a product added with several images); its
  // PRODUCT_IMAGE, when it is an S3 key, is still shown first (imageKey below).
  const galleryFiles = productMediaFiles(value['IMAGES'] ?? value['images'], 'IMAGE_PATH', 'IMAGE_URL');
  const galleryUrls = galleryFiles
    .map((image) => image.url);
  const images = typeof value['IMAGE_URL'] === 'string' && value['IMAGE_URL'].trim()
    ? [value['IMAGE_URL'].trim()]
    : galleryUrls.length ? galleryUrls : undefined;
  // CHANGED (new): the product's own IMAGES for the Product View's gallery (never a variant's image).
  const galleryImages = productGalleryImages(value['IMAGES'] ?? value['images']);
  // CHANGED (new): optional display names.
  // CHANGED: products/get sends CATEGORY_NAME and BRAND_NAME on the product and on each of its VARIANTS; without the
  // product's own, the first variant that has one gives it (the variants share the product's category and brand).
  const variantRecords = Array.isArray(rawVariants) ? rawVariants.filter(isRecord) : [];
  const displayName = (key: string): string =>
    productFieldText(value[key]).trim() ||
    variantRecords.map((variant) => productFieldText(variant[key]).trim()).find(Boolean) ||
    '';
  const categoryName = displayName('CATEGORY_NAME');
  const subCategoryName = productFieldText(value['SUB_CATEGORY_NAME']).trim();
  const brandName = displayName('BRAND_NAME');
  // CHANGED (new): an S3 image key from PRODUCT_IMAGE; legacy "uploads/..." paths are not included.
  const productImage = productFieldText(value['PRODUCT_IMAGE']).trim();
  const imageKey = isS3ImageKey(productImage) && !isProductImageStoragePath(productImage) ? productImage : '';
  const matchingProductImageUrl = isProductImageStoragePath(productImage)
    ? galleryFiles.find((image) => image.path === productImage)?.url
    : undefined;
  // CHANGED (new): the numeric IDs (Admin All Products deletes a product by them).
  const categoryIdNumber = positiveIdValue(categoryId);
  const subCategoryIdNumber = positiveIdValue(value['SUB_CATEGORY_ID']);
  const brandIdNumber = positiveIdValue(brandId);
  return {
    id: String(rawId),
    name,
    description:
      typeof value['PRODUCT_DESCRIPTION'] === 'string' && value['PRODUCT_DESCRIPTION'].trim()
        ? value['PRODUCT_DESCRIPTION'].trim()
        : 'Product description is not available.',
    price: pricing.price,
    currency: 'INR',
    imageUrl: matchingProductImageUrl ?? images?.[0] ?? PRODUCT_FALLBACK_IMAGE,
    ...(typeof value['PRODUCT_CODE_SKU'] === 'string'
      ? { sku: value['PRODUCT_CODE_SKU'].trim() }
      : {}),
    ...((typeof value['PRODUCT_CODE_ID'] === 'string' || typeof value['PRODUCT_CODE_ID'] === 'number') &&
      String(value['PRODUCT_CODE_ID']).trim()
      ? { productCodeId: String(value['PRODUCT_CODE_ID']).trim() }
      : {}),
    ...(brand ? { brand } : {}),
    ...(isActive !== undefined ? { isActive } : {}),
    ...(images ? { images } : {}),
    category,
    inStock: stock !== undefined && stock > 0,
    ...(stock !== undefined ? { stockLeft: stock } : {}),
    ...(maxOrderQuantity !== undefined && maxOrderQuantity > 0
      ? { maxOrderQuantity }
      : {}),
    ...(variantId !== undefined ? { variantId } : {}),
    ...(variantOptions ? { variantOptions } : {}),
    ...(sellerId !== undefined && sellerId > 0 ? { sellerId } : {}),
    ...(taxRate !== undefined ? { taxRate } : {}),
    ...(discount !== undefined ? { discount } : {}),
    ...(pricing.originalPrice !== undefined
      ? { originalPrice: pricing.originalPrice, discountLabel: pricing.discountLabel }
      : {}),
    ...(categoryName ? { categoryName } : {}),
    ...(subCategoryName ? { subCategoryName } : {}),
    ...(brandName ? { brandName } : {}),
    ...(imageKey ? { imageKey } : {}),
    // CHANGED (new)
    ...(productImage && !imageKey ? { imagePath: productImage } : {}),
    // CHANGED (new)
    ...(galleryImages.length ? { galleryImages } : {}),
    // CHANGED (new)
    ...(categoryIdNumber !== undefined ? { categoryId: categoryIdNumber } : {}),
    ...(subCategoryIdNumber !== undefined ? { subCategoryId: subCategoryIdNumber } : {}),
    ...(brandIdNumber !== undefined ? { brandId: brandIdNumber } : {}),
  };
}

/** A positive whole-number ID (a number or numeric text), else undefined. */
// CHANGED (new)
function positiveIdValue(value: unknown): number | undefined {
  const id = numericValue(value);
  return id !== undefined && Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

function productFieldText(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

/**
 * The entries of an images / videos list (products/get IMAGES / VIDEOS, or a multipart insert's answer) that can be
 * shown: `{ IMAGE_PATH, IMAGE_URL }` (or VIDEO_…) with an http(s) URL, or a bare URL. Anything else is skipped: a
 * stored path alone has no URL to show it with.
 */
// CHANGED (new)
function productMediaFiles(value: unknown, pathField: string, urlField: string): ProductMediaFile[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry): ProductMediaFile[] => {
    const url = (isRecord(entry) ? productFieldText(entry[urlField]) : productFieldText(entry)).trim();
    if (!/^https?:\/\//i.test(url)) return [];
    return [{ path: isRecord(entry) ? productFieldText(entry[pathField]).trim() : '', url }];
  });
}

/**
 * A products/get record's IMAGES (`[{ PRODUCT_IMAGE_ID, IMAGE_PATH, IMAGE_URL }]`, the product's own images; a
 * variant's image is never one of them), each as its image is shown, in the API's order:
 * - an IMAGE_PATH that is an S3 key ("<folder>/<file name>") by its signed URL, like PRODUCT_IMAGE;
 * - otherwise by its http(s) IMAGE_URL (the backend's own keys, "products/<id>/images/<file>", have one folder too
 *   many to be signed);
 * - otherwise a legacy "uploads/..." IMAGE_PATH through the /uploads route.
 * An entry with none of these has nothing to show and is skipped, as is a repeated one.
 */
// CHANGED (new)
function productGalleryImages(value: unknown): ProductGalleryImage[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap((entry): ProductGalleryImage[] => {
    const path = isRecord(entry) ? productFieldText(entry['IMAGE_PATH']).trim() : '';
    const url = (isRecord(entry) ? productFieldText(entry['IMAGE_URL']) : productFieldText(entry)).trim();
    const image: ProductGalleryImage | null = isProductImageStoragePath(path)
      ? /^https?:\/\//i.test(url) ? { imageUrl: url, imagePath: path } : null
      : isS3ImageKey(path)
        ? { imageKey: path }
      : /^https?:\/\//i.test(url)
        ? { imageUrl: url, ...(path ? { imagePath: path } : {}) }
        : /^\/?uploads\//i.test(path) ? { imagePath: path } : null;
    const id = image && (image.imageKey ?? image.imageUrl ?? image.imagePath ?? '');
    if (!image || !id || seen.has(id)) return [];
    seen.add(id);
    return [image];
  });
}

/**
 * True for a stored image path a screen can show by itself: an S3 key ("<folder>/<file name>", signed by s3/images),
 * a full URL, or a legacy "uploads/..." path (served through /uploads). False for an empty value and for the
 * backend's own "products/<id>/images/<file>" paths: s3/images answers 404 for them, and as a path they become a
 * broken app-relative URL. Their public URL is the products/get IMAGES entry's IMAGE_URL (productMainImage).
 */
// CHANGED (new): the cart rows' PRODUCT_IMAGE (shopping_cart/get) is read by this rule.
export function isDisplayableImagePath(path: string | null | undefined): boolean {
  const value = path?.trim() ?? '';
  return !!value && !isProductImageStoragePath(value) &&
    (isS3ImageKey(value) || /^(?:https?:|blob:|data:)/i.test(value) || /^\/?uploads\//i.test(value));
}

/**
 * The main image of a products/get product whose PRODUCT_IMAGE is `path`: the IMAGES entry stored under that path (its
 * S3 key or IMAGE_URL), else the image the product listing shows for it. Null when it has none.
 */
// CHANGED: moved here from the Wishlist screen, so the cart shows the same image for such a product; an empty `path`
// (a row without PRODUCT_IMAGE) matches no IMAGES entry.
export function productMainImage(product: Product, path: string): { imageKey?: string; imageUrl?: string } | null {
  const stored = path
    ? product.galleryImages?.find((image) => image.imagePath === path && (image.imageKey || image.imageUrl))
    : undefined;
  if (stored?.imageKey) return { imageKey: stored.imageKey };
  if (stored?.imageUrl) return { imageUrl: stored.imageUrl };
  if (product.imageKey) return { imageKey: product.imageKey };
  return product.imageUrl && product.imageUrl !== PRODUCT_FALLBACK_IMAGE ? { imageUrl: product.imageUrl } : null;
}

/**
 * The main image of a product read with loadProductById (products/get?PRODUCT_ID=<id>), by the same rule as
 * productMainImage, for ProductImageDisplayService:
 * - an S3 key in PRODUCT_IMAGE ("<folder>/<file name>") as `imageKey`: shown by its signed s3/images URL;
 * - a full URL or a legacy "uploads/..." path as its `imageUrl`;
 * - the backend's own "products/<id>/images/<file>" path (s3/images answers 404 for it, and as a path it is a broken
 *   app-relative URL): the IMAGE_URL of the product's IMAGES entry stored under that path;
 * - otherwise (no PRODUCT_IMAGE, or a path no IMAGES entry holds) the product's first IMAGES URL, the image the
 *   product listing shows; nothing ({}) when it has none, so the screen never shows a broken image.
 */
// CHANGED (new): Customer Orders and Order Details turned such a PRODUCT_IMAGE into "/products/<id>/images/<file>" on
// the app's own host, a broken image (e.g. "samsung s23", product 1, on orders ORD0004 and ORD0005).
export function productDetailsImage(product: ProductDetails | null | undefined): { imageKey?: string; imageUrl?: string } {
  if (!product) return {};
  const path = product.PRODUCT_IMAGE?.trim() ?? '';
  if (isProductImageStoragePath(path)) {
    const images = product.IMAGES ?? [];
    const url = (images.find((image) => image.path === path)?.url) ?? images[0]?.url;
    return url ? { imageUrl: url } : {};
  }
  if (isS3ImageKey(path)) return { imageKey: path };
  if (isDisplayableImagePath(path)) {
    const url = productImageUrl(path);
    return url ? { imageUrl: url } : {};
  }
  const images = product.IMAGES ?? [];
  const url = (path ? images.find((image) => image.path === path)?.url : undefined) ?? images[0]?.url;
  return url ? { imageUrl: url } : {};
}

/** The first of `fields` the record has a non-empty text or number in, trimmed ('' when none). */
// CHANGED (new)
function firstFieldText(record: Record<string, unknown>, fields: readonly string[]): string {
  for (const field of fields) {
    const text = productFieldText(record[field]).trim();
    if (text) return text;
  }
  return '';
}

/** How a stored image path / URL is shown: an S3 key signed, else its http(s) URL, else a legacy "uploads/" path. */
// CHANGED (new): the rule productGalleryImages applies to each IMAGES entry.
function productImageSource(path: string, url: string): ProductGalleryImage {
  if (isProductImageStoragePath(path)) {
    return /^https?:\/\//i.test(url) ? { imageUrl: url, imagePath: path } : {};
  }
  if (isS3ImageKey(path)) return { imageKey: path };
  if (/^https?:\/\//i.test(url)) return { imageUrl: url, ...(path ? { imagePath: path } : {}) };
  return /^\/?uploads\//i.test(path) ? { imagePath: path } : {};
}

/**
 * Admin Edit Product's image list (see ProductImageRecord): the IMAGES entries in the API's order, each with its
 * PRODUCT_IMAGE_ID (IMAGE_ID / ID accepted), and first the product's PRODUCT_IMAGE when no entry holds that path (an
 * image saved before the IMAGES records existed, e.g. products 1–9 on dev). An entry with an ID but nothing to show is
 * kept (it can still be replaced or deleted); a repeated ID or image is skipped.
 */
// CHANGED (new)
function productImageRecords(value: unknown, productImage: string): ProductImageRecord[] {
  const seen = new Set<string>();
  const records = (Array.isArray(value) ? value : []).flatMap((entry): ProductImageRecord[] => {
    if (!isRecord(entry)) return [];
    const id = positiveIdValue(entry['PRODUCT_IMAGE_ID'] ?? entry['IMAGE_ID'] ?? entry['ID']) ?? null;
    const path = firstFieldText(entry, ['IMAGE_PATH', 'PRODUCT_IMAGE']);
    const source = productImageSource(path, firstFieldText(entry, ['IMAGE_URL', 'URL']));
    const key = id !== null ? `id:${id}` : source.imageKey ?? source.imageUrl ?? source.imagePath ?? '';
    if (!key || seen.has(key)) return [];
    seen.add(key);
    return [{ id, path, ...source }];
  });
  const main = productImage.trim();
  if (!main || records.some((record) => record.path === main)) return records;
  const source = productImageSource(main, /^https?:\/\//i.test(main) ? main : '');
  return source.imageKey || source.imageUrl || source.imagePath ? [{ id: null, path: main, ...source }, ...records] : records;
}

/** A stored video's URL: its http(s) URL, else a legacy "uploads/..." path through the /uploads route, else null. */
// CHANGED (new)
function productVideoUrl(path: string, url: string): string | null {
  if (/^https?:\/\//i.test(url)) return url;
  if (/^https?:\/\//i.test(path)) return path;
  return /^\/?uploads\//i.test(path) ? productImageUrl(path) ?? null : null;
}

/** Admin Edit Product's video list, built like productImageRecords from VIDEOS (PRODUCT_VIDEO_ID) and PRODUCT_VIDEO. */
// CHANGED (new): the VIDEOS entry fields are assumed like IMAGES' (no dev product had a video on 2026-12-09).
function productVideoRecords(value: unknown, productVideo: string): ProductVideoRecord[] {
  const seen = new Set<string>();
  const records = (Array.isArray(value) ? value : []).flatMap((entry): ProductVideoRecord[] => {
    if (!isRecord(entry)) return [];
    const id = positiveIdValue(entry['PRODUCT_VIDEO_ID'] ?? entry['VIDEO_ID'] ?? entry['ID']) ?? null;
    const path = firstFieldText(entry, ['VIDEO_PATH', 'PRODUCT_VIDEO']);
    const url = productVideoUrl(path, firstFieldText(entry, ['VIDEO_URL', 'URL']));
    const key = id !== null ? `id:${id}` : url ?? '';
    if (!key || seen.has(key)) return [];
    seen.add(key);
    return [{ id, path, url }];
  });
  const main = productVideo.trim();
  if (!main || records.some((record) => record.path === main)) return records;
  const url = productVideoUrl(main, '');
  return url ? [{ id: null, path: main, url }, ...records] : records;
}

function mapProductDetailsResponse(response: unknown, requestedId: number): ProductDetails | null {
  if (!isRecord(response)) throw new Error('The product details API returned an invalid response.');
  const status = response['status'] ?? response['STATUS'];
  const success = response['success'] ?? response['SUCCESS'];
  const successfulStatus = status === undefined || status === true || status === 1 ||
    (typeof status === 'string' && ['SUCCESS', 'OK', '200', '201', 'TRUE', '1'].includes(status.trim().toUpperCase()));
  const successfulFlag = success === undefined || success === true || success === 1 ||
    (typeof success === 'string' && ['TRUE', '1', 'SUCCESS'].includes(success.trim().toUpperCase()));
  if (!successfulStatus || !successfulFlag) {
    const message = response['message'] ?? response['MESSAGE'];
    throw new Error(typeof message === 'string' && message.trim() ? message.trim() : 'The product could not be loaded.');
  }

  const rawData = response['data'] ?? response['DATA'];
  if (!Array.isArray(rawData) && !isRecord(rawData)) {
    throw new Error('The product details API returned an invalid product.');
  }
  const rows = Array.isArray(rawData) ? rawData : [rawData];
  const record = rows.find((row) => isRecord(row) && Number(row['PRODUCT_ID']) === requestedId);
  if (!record) return null;
  if (!isRecord(record)) throw new Error('The product details API returned an invalid product.');

  const productId = numericValue(record['PRODUCT_ID']);
  if (productId === undefined || !Number.isSafeInteger(productId) || productId <= 0) {
    throw new Error('The product details API returned an invalid product ID.');
  }
  const rawHasVariants = record['HAS_VARIANTS'] ?? record['HAS_VARIANT'];
  const hasVariants = rawHasVariants === true || rawHasVariants === 1 ||
    (typeof rawHasVariants === 'string' && ['TRUE', '1', 'YES'].includes(rawHasVariants.trim().toUpperCase()));
  // CHANGED (new)
  const images = productMediaFiles(record['IMAGES'] ?? record['images'], 'IMAGE_PATH', 'IMAGE_URL');
  const videos = productMediaFiles(record['VIDEOS'] ?? record['videos'], 'VIDEO_PATH', 'VIDEO_URL');
  return {
    PRODUCT_ID: productId,
    PRODUCT_NAME: productFieldText(record['PRODUCT_NAME']),
    CATEGORY_ID: productFieldText(record['CATEGORY_ID']),
    SUB_CATEGORY_ID: productFieldText(record['SUB_CATEGORY_ID']),
    BRAND_ID: productFieldText(record['BRAND_ID']),
    PRODUCT_CODE_SKU: productFieldText(record['PRODUCT_CODE_SKU']),
    PRODUCT_IMAGE: productFieldText(record['PRODUCT_IMAGE']) || null,
    PRODUCT_VIDEO: productFieldText(record['PRODUCT_VIDEO']) || null,
    PRODUCT_DESCRIPTION: productFieldText(record['PRODUCT_DESCRIPTION']),
    HSN_CODE: productFieldText(record['HSN_CODE']),
    TAX_RATE: productFieldText(record['TAX_RATE']),
    SELLING_PRICE: productFieldText(record['SELLING_PRICE']),
    PRICE: productFieldText(record['PRICE']),
    DISCOUNT: productFieldText(record['DISCOUNT']),
    STOCK_QUANTITY: productFieldText(record['STOCK_QUANTITY']),
    MINIMUM_ORDER_QUANTITY: productFieldText(record['MINIMUM_ORDER_QUANTITY']),
    MAXIMUM_ORDER_QUANTITY: productFieldText(record['MAXIMUM_ORDER_QUANTITY']),
    WEIGHT: productFieldText(record['WEIGHT']),
    LENGTH: productFieldText(record['LENGTH']),
    WIDTH: productFieldText(record['WIDTH']),
    HEIGHT: productFieldText(record['HEIGHT']),
    ...(rawHasVariants !== undefined && rawHasVariants !== null ? { HAS_VARIANTS: hasVariants } : {}),
    // CHANGED (new)
    ...(images.length ? { IMAGES: images } : {}),
    ...(videos.length ? { VIDEOS: videos } : {}),
    // CHANGED (new)
    IMAGE_RECORDS: productImageRecords(record['IMAGES'] ?? record['images'], productFieldText(record['PRODUCT_IMAGE'])),
    VIDEO_RECORDS: productVideoRecords(record['VIDEOS'] ?? record['videos'], productFieldText(record['PRODUCT_VIDEO'])),
  };
}

// CHANGED: accepts `status: "SUCCESS"` OR `success: true` (it used to require a text `status`),
// which fixed "The products API returned an invalid response." on the Home page.
// CHANGED: the envelope checks are in productRecords (unchanged), shared with mapProductOfferResponse.
function mapProductsResponse(response: unknown): Product[] {
  const activeEntries = productRecords(response).filter((entry) => {
    if (!isRecord(entry)) return true;
    return productActiveStatus(entry['IS_ACTIVE']) !== false;
  });
  const products = activeEntries.map(mapProduct);
  if (products.some((product) => product === null)) {
    throw new Error('The products API returned a product with missing or invalid required fields.');
  }

  return products.filter((product): product is Product => product !== null);
}

/**
 * The requested product of products/get?PRODUCT_ID=<id>, active or not, with the listing prices of its VARIANTS
 * (entries without a VARIANT_ID or a price are left out). Null when the API returns no row for that ID.
 */
// CHANGED (new)
function mapProductOfferResponse(response: unknown, requestedId: number): ProductOffer | null {
  const record = productRecords(response).find((row) => isRecord(row) && Number(row['PRODUCT_ID']) === requestedId);
  if (!isRecord(record)) return null;
  const product = mapProduct(record);
  if (!product) {
    throw new Error('The products API returned a product with missing or invalid required fields.');
  }
  const variants = record['VARIANTS'] ?? record['variants'];
  return {
    product,
    variantPrices: (Array.isArray(variants) ? variants : []).flatMap((variant): VariantListingPrice[] => {
      if (!isRecord(variant)) return [];
      const variantId = productFieldText(variant['VARIANT_ID']).trim();
      const pricing = listingPrice(variant);
      return variantId && pricing ? [{ variantId, ...pricing }] : [];
    }),
  };
}

/** Checks the products/get envelope (`status` / `success`) and returns its `data` rows. */
// CHANGED: moved out of mapProductsResponse (same checks and messages).
function productRecords(response: unknown): unknown[] {
  if (!isRecord(response)) {
    throw new Error('The products API returned an invalid response.');
  }

  // The backend reports success either as `status: "SUCCESS"` or as `success: true`,
  // so accept both (same tolerance as the paginated and lookup mappers below).
  const status = response['status'] ?? response['STATUS'];
  const success = response['success'] ?? response['SUCCESS'];
  if (status === undefined && success === undefined) {
    throw new Error('The products API returned an invalid response.');
  }
  const successfulStatus =
    status === undefined ||
    status === true ||
    status === 1 ||
    (typeof status === 'string' && ['SUCCESS', 'OK', '200', '201', 'TRUE', '1'].includes(status.trim().toUpperCase()));
  const successfulFlag =
    success === undefined ||
    success === true ||
    success === 1 ||
    (typeof success === 'string' && ['TRUE', '1', 'SUCCESS'].includes(success.trim().toUpperCase()));
  if (!successfulStatus || !successfulFlag) {
    const message = response['message'] ?? response['MESSAGE'];
    throw new Error(
      typeof message === 'string' && message.trim() ? message.trim() : 'The products API could not load products.',
    );
  }

  const data = response['data'] ?? response['DATA'];
  if (!Array.isArray(data)) throw new Error('The products API returned an invalid product list.');
  return data;
}

function isProductInsertFailureMessage(message: string): boolean {
  return /\b(?:failure|failed|error|not inserted|could not|unable|invalid|duplicate|already exists)\b/i.test(message);
}

function isProductInsertSuccessMessage(message: string): boolean {
  return /^(?:SUCCESS|OK|200|201)\b/i.test(message) ||
    /\b(?:product )?(?:inserted|added) successfully\b/i.test(message);
}

// CHANGED (new): the success toast's text when the API sends no sentence of its own.
const PRODUCT_ADDED_MESSAGE = 'Product added successfully.';

/**
 * The message for the success toast: the API's own sentence, or PRODUCT_ADDED_MESSAGE when it sent none or only a
 * bare status ("SUCCESS", "OK", "200", "201"), which would otherwise be shown to the user as is. Same rule as the
 * Admin master-data services (e.g. "Category added successfully.").
 */
// CHANGED (new)
function productAddedMessage(message: string | undefined): string {
  return message && !/^(?:SUCCESS|OK|200|201)\.?$/i.test(message) ? message : PRODUCT_ADDED_MESSAGE;
}

function productInsertMessage(response: unknown): string {
  if (typeof response === 'string') {
    const message = response.trim();
    if (message.startsWith('{') || message.startsWith('[') || message.startsWith('"')) {
      try {
        const parsed: unknown = JSON.parse(message);
        if (typeof parsed !== 'string' || parsed !== message) return productInsertMessage(parsed);
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        // A non-JSON text response is valid for this endpoint.
      }
    }
    if (isProductInsertFailureMessage(message)) throw new Error(message);
    // CHANGED: a bare status ("SUCCESS", "201"…) becomes PRODUCT_ADDED_MESSAGE.
    if (isProductInsertSuccessMessage(message)) return productAddedMessage(message);
    throw new Error(message || 'The product API returned an empty response.');
  }
  if (!isRecord(response)) {
    throw new Error('The product API returned an invalid response.');
  }

  const status = response['status'] ?? response['STATUS'];
  // CHANGED (new): a boolean (or 1 / 0) status, as in `{ status: true, message: "Product inserted successfully" }`.
  const statusFlag = status === true || status === 1 ? true : status === false || status === 0 ? false : undefined;
  const normalizedStatus = statusFlag === undefined && (typeof status === 'string' || typeof status === 'number')
    ? String(status).trim().toUpperCase()
    : undefined;
  const messageValue = response['message'] ?? response['MESSAGE'] ?? response['error'] ?? response['ERROR'];
  const message = typeof messageValue === 'string' && messageValue.trim()
    ? messageValue.trim()
    : undefined;
  const errors = response['errors'] ?? response['ERRORS'];
  const validationMessages = Array.isArray(errors)
    ? errors.filter((entry): entry is string => typeof entry === 'string' && !!entry.trim())
    : isRecord(errors)
      ? Object.values(errors).flatMap((entry) => Array.isArray(entry) ? entry : [entry])
          .filter((entry): entry is string => typeof entry === 'string' && !!entry.trim())
      : [];
  const successFlag = response['success'] ?? response['SUCCESS'];
  const hasSuccessFlag = successFlag === true || successFlag === 1 ||
    (typeof successFlag === 'string' && ['TRUE', '1', 'SUCCESS'].includes(successFlag.trim().toUpperCase()));
  const hasSuccessfulStatus = statusFlag === true || (normalizedStatus !== undefined &&
    ['SUCCESS', 'OK', '200', '201'].includes(normalizedStatus));
  if (
    statusFlag === false ||
    (normalizedStatus !== undefined && !['SUCCESS', 'OK', '200', '201'].includes(normalizedStatus)) ||
    (successFlag !== undefined && !hasSuccessFlag) ||
    response['error'] === true || response['ERROR'] === true || validationMessages.length > 0 ||
    (message !== undefined && isProductInsertFailureMessage(message))
  ) {
    throw new Error(validationMessages.join(' ') || message || 'The product could not be added.');
  }
  if (hasSuccessfulStatus || hasSuccessFlag || (message !== undefined && isProductInsertSuccessMessage(message))) {
    // CHANGED: also when MESSAGE is only a bare status (was shown as is).
    return productAddedMessage(message);
  }
  throw new Error(message || 'The product API returned an unrecognized response.');
}

/**
 * A multipart products/insert's answer, `{ status: true, message, data: { PRODUCT_ID, PRODUCT_CODE_SKU, images:
 * [{ IMAGE_PATH, IMAGE_URL }], videos: [{ VIDEO_PATH, VIDEO_URL }] } }` (IMAGES / VIDEOS accepted too): the message
 * follows productInsertMessage's rules (a failed status, `errors` or a failure sentence is an error). A success without
 * `data` still succeeds, with no image or video records to show.
 */
// CHANGED (new)
function productInsertResult(response: unknown): ProductInsertResult {
  let body = response;
  if (typeof response === 'string' && response.trim().startsWith('{')) {
    try {
      body = JSON.parse(response);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  const message = productInsertMessage(body);
  const data = isRecord(body) ? body['data'] ?? body['DATA'] : undefined;
  if (!isRecord(data)) return { message, images: [], videos: [] };
  const productId = positiveIdValue(data['PRODUCT_ID']);
  const sku = productFieldText(data['PRODUCT_CODE_SKU']).trim();
  return {
    message,
    ...(productId !== undefined ? { productId } : {}),
    ...(sku ? { sku } : {}),
    images: productMediaFiles(data['images'] ?? data['IMAGES'], 'IMAGE_PATH', 'IMAGE_URL'),
    videos: productMediaFiles(data['videos'] ?? data['VIDEOS'], 'VIDEO_PATH', 'VIDEO_URL'),
  };
}

function productUpdateMessage(response: unknown): string {
  if (typeof response === 'string') {
    const message = response.trim();
    if (message.startsWith('{') || message.startsWith('[') || message.startsWith('"')) {
      try {
        const parsed: unknown = JSON.parse(message);
        if (typeof parsed !== 'string' || parsed !== message) return productUpdateMessage(parsed);
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        // A non-JSON text response is valid for this endpoint.
      }
    }
    if (isProductInsertFailureMessage(message)) throw new Error(message);
    if (/^(?:SUCCESS|OK|200|201)\b/i.test(message) || /\b(?:product )?(?:updated|modified)(?: successfully)?\b/i.test(message)) {
      return message;
    }
    throw new Error(message || 'The product API returned an empty response.');
  }
  if (!isRecord(response)) {
    if (response === true || response === 1) return 'Product updated successfully.';
    throw new Error('The product API returned an invalid response.');
  }

  const status = response['status'] ?? response['STATUS'];
  const normalizedStatus = typeof status === 'string' || typeof status === 'number'
    ? String(status).trim().toUpperCase()
    : undefined;
  const messageValue = response['message'] ?? response['MESSAGE'] ?? response['error'] ?? response['ERROR'];
  const message = typeof messageValue === 'string' && messageValue.trim()
    ? messageValue.trim()
    : undefined;
  const errors = response['errors'] ?? response['ERRORS'];
  const validationMessages = Array.isArray(errors)
    ? errors.filter((entry): entry is string => typeof entry === 'string' && !!entry.trim())
    : isRecord(errors)
      ? Object.values(errors).flatMap((entry) => Array.isArray(entry) ? entry : [entry])
          .filter((entry): entry is string => typeof entry === 'string' && !!entry.trim())
      : [];
  const successFlag = response['success'] ?? response['SUCCESS'];
  const hasSuccessFlag = successFlag === true || successFlag === 1 ||
    (typeof successFlag === 'string' && ['TRUE', '1', 'SUCCESS'].includes(successFlag.trim().toUpperCase()));
  const hasSuccessfulStatus = status === true || status === 1 ||
    (normalizedStatus !== undefined && ['SUCCESS', 'OK', '200', '201'].includes(normalizedStatus));
  const hasFailureStatus = status === false || status === 0 ||
    (normalizedStatus !== undefined && !['SUCCESS', 'OK', '200', '201'].includes(normalizedStatus));
  if (
    hasFailureStatus || (successFlag !== undefined && !hasSuccessFlag) ||
    response['error'] === true || response['ERROR'] === true || validationMessages.length > 0 ||
    (message !== undefined && isProductInsertFailureMessage(message))
  ) {
    throw new Error(validationMessages.join(' ') || message || 'The product could not be updated.');
  }
  if (hasSuccessfulStatus || hasSuccessFlag ||
    (message !== undefined && /\b(?:product )?(?:updated|modified)(?: successfully)?\b/i.test(message))) {
    return message ?? 'Product updated successfully.';
  }
  throw new Error(message || 'The product API returned an unrecognized response.');
}

// CHANGED (new): the success toast's text when products/delete sends no sentence of its own.
const PRODUCT_DELETED_MESSAGE = 'Product deleted successfully.';

/** A products/delete sentence that reports a failure (the insert's failure words, "not found", "cannot"…). */
// CHANGED (new)
function isProductDeleteFailureMessage(message: string): boolean {
  return isProductInsertFailureMessage(message) || /\b(?:not (?:found|deleted)|cannot|can't)\b/i.test(message);
}

/** A status or success flag that reports success: true, 1, 200, 201, or "SUCCESS" / "OK" / "TRUE"… as text. */
// CHANGED (new)
function isSuccessValue(value: unknown): boolean {
  return value === true ||
    ((typeof value === 'number' || typeof value === 'string') &&
      ['SUCCESS', 'OK', '200', '201', 'TRUE', '1'].includes(String(value).trim().toUpperCase()));
}

/**
 * products/delete's answer as the success toast's text: the API's message, or PRODUCT_DELETED_MESSAGE when it sends an
 * empty body, no message or only a bare status ("SUCCESS", "OK", "200"). A failed `status` / `success`, `error: true`,
 * validation `errors` or a failure sentence is an error carrying the API's own message. JSON or plain text, like the
 * insert and update answers.
 */
// CHANGED (new)
function productDeleteMessage(response: unknown): string {
  if (response === null || response === undefined || response === true || response === 1) return PRODUCT_DELETED_MESSAGE;
  if (typeof response === 'string') {
    const body = response.trim();
    if (!body) return PRODUCT_DELETED_MESSAGE;
    if (body.startsWith('{') || body.startsWith('"')) {
      let parsed: unknown = body;
      try {
        parsed = JSON.parse(body);
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        // Not JSON: read as text below.
      }
      if (parsed !== body) return productDeleteMessage(parsed);
    }
    if (isProductDeleteFailureMessage(body)) throw new Error(body);
    if (/^(?:SUCCESS|OK|200|201|TRUE)\.?$/i.test(body)) return PRODUCT_DELETED_MESSAGE;
    if (/\b(?:deleted|removed)\b/i.test(body)) return body;
    throw new Error(body);
  }
  if (!isRecord(response)) throw new Error('The product API returned an invalid response.');

  const status = response['status'] ?? response['STATUS'];
  const success = response['success'] ?? response['SUCCESS'];
  const messageValue = response['message'] ?? response['MESSAGE'] ?? response['error'] ?? response['ERROR'];
  const message = typeof messageValue === 'string' && messageValue.trim() ? messageValue.trim() : undefined;
  const errors = response['errors'] ?? response['ERRORS'];
  const validationMessages = (Array.isArray(errors) ? errors : isRecord(errors) ? Object.values(errors).flat() : [])
    .filter((entry): entry is string => typeof entry === 'string' && !!entry.trim());
  if (
    (status !== undefined && !isSuccessValue(status)) ||
    (success !== undefined && !isSuccessValue(success)) ||
    response['error'] === true || response['ERROR'] === true || validationMessages.length > 0 ||
    (message !== undefined && isProductDeleteFailureMessage(message))
  ) {
    throw new Error(validationMessages.join(' ') || message || 'The product could not be deleted.');
  }
  if (status === undefined && success === undefined && !(message && /\b(?:deleted|removed)\b/i.test(message))) {
    throw new Error(message || 'The product API returned an unrecognized response.');
  }
  return message && !/^(?:SUCCESS|OK|200|201)\.?$/i.test(message) ? message : PRODUCT_DELETED_MESSAGE;
}

/** What a product image / video write is called in its messages. */
// CHANGED (new)
interface ProductMediaTexts {
  /** Shown when the API sends no sentence of its own, e.g. "The product image was replaced successfully." */
  succeeded: string;
  /** Used when it fails without one, e.g. "The product image could not be replaced." */
  failed: string;
}

// CHANGED (new)
// CHANGED: `count`, for one request that replaces several images or videos ("The product images were replaced…").
function productMediaTexts(kind: ProductMediaKind, action: 'replaced' | 'deleted', count = 1): ProductMediaTexts {
  const subject = count === 1 ? `The product ${kind}` : `The product ${kind}s`;
  return {
    succeeded: `${subject} ${count === 1 ? 'was' : 'were'} ${action} successfully.`,
    failed: `${subject} could not be ${action}.`,
  };
}

/**
 * The answer of products/images|videos/update and /delete as the success toast's text: the API's sentence, or
 * `texts.succeeded` when it sends none or only a bare status. A failed `status` / `success`, `error: true`, validation
 * `errors` or a failure sentence is an error with the API's message. JSON or plain text, like products/delete.
 */
// CHANGED (new): the answers of these routes were never seen (no dev writes); the usual envelope is assumed.
function productMediaMessage(response: unknown, texts: ProductMediaTexts): string {
  if (response === null || response === undefined || response === true || response === 1) return texts.succeeded;
  if (typeof response === 'string') {
    const body = response.trim();
    if (!body) return texts.succeeded;
    if (body.startsWith('{') || body.startsWith('"')) {
      let parsed: unknown = body;
      try {
        parsed = JSON.parse(body);
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        // Not JSON: read as text below.
      }
      if (parsed !== body) return productMediaMessage(parsed, texts);
    }
    if (/^\s*</.test(body) || isProductDeleteFailureMessage(body)) throw new Error(/^\s*</.test(body) ? texts.failed : body);
    return /^(?:SUCCESS|OK|200|201|TRUE)\.?$/i.test(body) ? texts.succeeded : body;
  }
  if (!isRecord(response)) throw new Error(texts.failed);

  const status = response['status'] ?? response['STATUS'];
  const success = response['success'] ?? response['SUCCESS'];
  const messageValue = response['message'] ?? response['MESSAGE'] ?? response['error'] ?? response['ERROR'];
  const message = typeof messageValue === 'string' && messageValue.trim() ? messageValue.trim() : undefined;
  const errors = response['errors'] ?? response['ERRORS'];
  const validationMessages = (Array.isArray(errors) ? errors : isRecord(errors) ? Object.values(errors).flat() : [])
    .filter((entry): entry is string => typeof entry === 'string' && !!entry.trim());
  if (
    (status !== undefined && !isSuccessValue(status)) ||
    (success !== undefined && !isSuccessValue(success)) ||
    response['error'] === true || response['ERROR'] === true || validationMessages.length > 0 ||
    (message !== undefined && isProductDeleteFailureMessage(message))
  ) {
    throw new Error(validationMessages.join(' ') || message || texts.failed);
  }
  if (status === undefined && success === undefined && !message) throw new Error(texts.failed);
  return message && !/^(?:SUCCESS|OK|200|201)\.?$/i.test(message) ? message : texts.succeeded;
}

/** The reason a product media write cannot be sent (an ID, by its name, that is not a positive whole number), or null. */
// CHANGED (new)
function invalidMediaIds(ids: Readonly<Record<string, number>>): string | null {
  const invalid = Object.entries(ids).find(([, value]) => !Number.isSafeInteger(value) || value <= 0);
  return invalid ? `${invalid[0]} must be a positive whole number.` : null;
}

function findNumber(
  sources: readonly Record<string, unknown>[],
  keys: readonly string[],
): number | undefined {
  for (const source of sources) {
    for (const key of keys) {
      const value = numericValue(source[key] ?? source[key.toUpperCase()]);
      if (value !== undefined) return value;
    }
  }
  return undefined;
}

function mapProductPageResponse(
  response: unknown,
  requestedPage: number,
  requestedPageSize: number,
): PaginatedResponse<Product> {
  if (!isRecord(response)) {
    throw new Error('The products API returned an invalid paginated response.');
  }

  const responseStatus = response['status'] ?? response['STATUS'];
  if (
    responseStatus !== undefined &&
    responseStatus !== true &&
    !(typeof responseStatus === 'string' && ['SUCCESS', 'OK', '200', '201'].includes(responseStatus.trim().toUpperCase()))
  ) {
    const message = typeof response['message'] === 'string' ? response['message'] : '';
    throw new Error(message || 'The products API could not load products.');
  }

  const data = response['data'];
  const dataRecord = isRecord(data) ? data : undefined;
  const entries = Array.isArray(data)
    ? data
    : Array.isArray(response['items'])
      ? response['items']
      : dataRecord && Array.isArray(dataRecord['items'])
        ? dataRecord['items']
        : dataRecord && Array.isArray(dataRecord['products'])
          ? dataRecord['products']
          : null;
  if (!entries) throw new Error('The products API returned an invalid product list.');

  const products = entries.map(mapProduct);
  if (products.some((product) => product === null)) {
    throw new Error('The products API returned a product with missing or invalid required fields.');
  }

  const metadataSources = [
    isRecord(dataRecord?.['pagination']) ? dataRecord['pagination'] : undefined,
    isRecord(dataRecord?.['meta']) ? dataRecord['meta'] : undefined,
    isRecord(response['pagination']) ? response['pagination'] : undefined,
    isRecord(response['meta']) ? response['meta'] : undefined,
    isRecord(response['metadata']) ? response['metadata'] : undefined,
    dataRecord,
    response,
  ].filter((source): source is Record<string, unknown> => source !== undefined);
  const reportedTotal = findNumber(metadataSources, [
    'total',
    'totalRecords',
    'total_records',
    'totalCount',
    'total_count',
    'totalItems',
    'total_items',
    'totalRecord',
    'total_record',
    'recordsTotal',
  ]);
  const pageSize =
    findNumber(metadataSources, ['pageSize', 'page_size', 'perPage', 'per_page', 'limit', 'LIMIT']) ??
    requestedPageSize;
  const page =
    findNumber(metadataSources, ['page', 'currentPage', 'current_page', 'pageNumber', 'page_number']) ??
    requestedPage;
  const totalPages =
    findNumber(metadataSources, ['totalPages', 'total_pages', 'pages']) ??
    (reportedTotal !== undefined && pageSize > 0
      ? Math.ceil(reportedTotal / pageSize)
      : products.length < requestedPageSize
        ? Math.ceil((offsetForPage(requestedPage, requestedPageSize) + products.length) / pageSize)
        : undefined);
  const total =
    reportedTotal ??
    (products.length < requestedPageSize
      ? offsetForPage(requestedPage, requestedPageSize) + products.length
      : undefined);

  if (
    (total !== undefined && (!Number.isInteger(total) || total < 0)) ||
    !Number.isInteger(page) ||
    page < 1 ||
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    (totalPages !== undefined &&
      (!Number.isInteger(totalPages) || totalPages < 0))
  ) {
    throw new Error('The products API returned invalid or missing pagination metadata.');
  }

  return {
    items: products.filter((product): product is Product => product !== null),
    ...(total !== undefined ? { total } : {}),
    page,
    pageSize,
    totalPages,
    hasNext: totalPages !== undefined ? page < totalPages : products.length === requestedPageSize,
  };
}

function offsetForPage(page: number, pageSize: number): number {
  return (page - 1) * pageSize;
}

// CHANGED (new): page/page-size checks shared by loadPage and loadListingPage (messages unchanged).
function invalidPaging(page: number, pageSize: number): RangeError | null {
  if (!Number.isSafeInteger(page) || page < 1) {
    return new RangeError('Page must be a positive safe integer.');
  }
  if (!Number.isSafeInteger(pageSize) || pageSize < 1) {
    return new RangeError('Page size must be a positive safe integer.');
  }
  return null;
}

// CHANGED (new): optional category/brand/seller ID check shared by loadPage and loadListingPage.
function invalidOptionalId(id: number | undefined, subject: string): RangeError | null {
  return id === undefined || (Number.isSafeInteger(id) && id > 0)
    ? null
    : new RangeError(`${subject} ID must be a positive safe integer.`);
}

function lookupEntries(response: unknown, resource: string): readonly unknown[] {
  if (!isRecord(response)) {
    throw new Error(`The ${resource} API returned an invalid response.`);
  }
  const status = response['status'] ?? response['STATUS'];
  const message = response['message'] ?? response['MESSAGE'];
  if (
    status !== undefined &&
    status !== true &&
    (typeof status !== 'string' ||
      !['SUCCESS', 'OK', '200', '201'].includes(status.trim().toUpperCase()))
  ) {
    throw new Error(
      typeof message === 'string' && message.trim()
        ? message.trim()
        : `The ${resource} could not be loaded.`,
    );
  }

  const data = response['data'] ?? response['DATA'];
  if (!Array.isArray(data)) {
    throw new Error(`The ${resource} API returned an invalid list.`);
  }
  return data;
}

/**
 * A lookup row's image as ProductImageDisplayService reads it: `imageKey` for an S3 key (only the key is stored; its
 * signed URL is fetched when shown), `imagePath` for any other stored value, nothing when the row has no image.
 */
// CHANGED (new)
function lookupImage(
  record: Record<string, unknown>,
  aliases: readonly string[],
): Pick<ProductLookupOption, 'imageKey' | 'imagePath'> {
  const value = aliases.map((field) => record[field]).find((candidate) => typeof candidate === 'string' && candidate.trim());
  const image = typeof value === 'string' ? value.trim() : '';
  if (!image) return {};
  return isS3ImageKey(image) ? { imageKey: image } : { imagePath: image };
}

/** True when a category row names a parent category (PARENT_CATEGORY_ID is a positive ID). */
// CHANGED (new)
function hasParentCategory(record: Record<string, unknown>): boolean {
  const parentId = numericValue(record['PARENT_CATEGORY_ID'] ?? record['PARENT_ID']);
  return parentId !== undefined && Number.isSafeInteger(parentId) && parentId > 0;
}

function mapLookupOptions(
  response: unknown,
  resource: string,
  definition: ProductLookupDefinition,
): ProductLookupOption[] {
  return lookupEntries(response, resource)
    .filter((entry) => {
      if (!isRecord(entry) || !definition.isActive) return true;
      return definition.isActive(entry);
    })
    .map((entry) => {
      if (!isRecord(entry)) {
        throw new Error(`The ${resource} API returned an invalid option.`);
      }
      const rawId = definition.idAliases?.map((field) => entry[field]).find((value) => value !== undefined && value !== null)
        ?? entry[definition.idField];
      const rawLabel = definition.labelAliases?.map((field) => entry[field]).find((value) => value !== undefined && value !== null)
        ?? entry[definition.labelField];
      const id = numericValue(rawId);
      if (
        id === undefined ||
        !Number.isSafeInteger(id) ||
        id <= 0 ||
        (typeof rawLabel !== 'string' && typeof rawLabel !== 'number') ||
        !String(rawLabel).trim()
      ) {
        throw new Error(`The ${resource} API returned an option with missing or invalid fields.`);
      }
      const label = String(rawLabel).trim();
      const formattedLabel = definition.labelSuffix
        ? `${Number(label)}${definition.labelSuffix}`
        : label;
      if (definition.labelSuffix && !Number.isFinite(Number(label))) {
        throw new Error(`The ${resource} API returned an option with an invalid percentage.`);
      }
      return {
        id: String(id),
        label: formattedLabel,
        ...(definition.imageAliases ? lookupImage(entry, definition.imageAliases) : {}),
      };
    });
}

const PRODUCT_LOOKUP_DEFINITIONS: Readonly<
  Record<'categories' | 'subCategories' | 'brands' | 'taxRates' | 'productCodes', ProductLookupDefinition>
> = {
  // CHANGED: now uses the public all_category/get endpoint and sends no CATEGORY_ID=-1.
  categories: {
    // `all_category/get` is public and returns every category, so no ID parameter is sent.
    path: API_ENDPOINTS.productLookups.categories,
    idField: 'CATEGORY_ID',
    idAliases: ['CATEGORY_ID', 'ID'],
    labelField: 'CATEGORY_NAME',
    labelAliases: ['CATEGORY_NAME', 'NAME', 'CATEGORY'],
    // CHANGED (new): the category lists (menus, filters, the product forms' Category) are top-level categories;
    // subcategories come from sub_category/get. all_category/get sends no PARENT_CATEGORY_ID today, so every row
    // is kept; should it send one, a row with a parent (a subcategory made in Category Management) is left out.
    isActive: (record) => !hasParentCategory(record),
    // CHANGED (new): CATEGORY_IMAGE, as Category Management saves it (same fields Category Management reads).
    imageAliases: ['CATEGORY_IMAGE', 'IMAGE', 'IMAGE_URL'],
  },
  subCategories: {
    path: API_ENDPOINTS.productLookups.subCategories,
    idParameter: 'SUB_CATEGORY_ID',
    idField: 'SUB_CATEGORY_ID',
    labelField: 'SUB_CATEGORY_NAME',
  },
  brands: {
    path: API_ENDPOINTS.productLookups.brands,
    idParameter: 'BRAND_ID',
    idField: 'BRAND_ID',
    labelField: 'BRAND_NAME',
  },
  taxRates: {
    path: API_ENDPOINTS.productLookups.taxRates,
    idParameter: 'TAX_RATE_ID',
    idField: 'TAX_RATE_ID',
    labelField: 'TAX_PERCENTAGE',
    labelSuffix: '%',
  },
  productCodes: {
    path: API_ENDPOINTS.productLookups.productCodes,
    idField: 'PRODUCT_CODE_ID',
    idAliases: ['PRODUCT_CODE_ID', 'PRODUCT_CODE_MASTER_ID', 'CODE_ID', 'ID', 'PRODUCT_ID'],
    labelField: 'PRODUCT_CODE',
    labelAliases: [
      'PRODUCT_CODE', 'PRODUCT_CODE_NAME', 'PRODUCT_CODE_VALUE', 'PRODUCT_CODE_SKU',
      'PRODUCT_SKU', 'CODE', 'CODE_NAME', 'CODE_VALUE', 'SKU',
    ],
  },
};

@Injectable({ providedIn: 'root' })
export class ProductCatalogService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly _products = signal<readonly Product[]>([]);
  private readonly _status = signal<ProductCatalogStatus>('idle');
  private readonly _error = signal<string | null>(null);
  private readonly productsLoaded = new ReplaySubject<readonly Product[]>(1);
  private readonly pageRequests = new Map<string, Observable<PaginatedResponse<Product>>>();
  private readonly lookupRequests = new Map<string, Observable<ProductLookupOption[]>>();

  readonly products = this._products.asReadonly();
  readonly status = this._status.asReadonly();
  readonly error = this._error.asReadonly();
  readonly productsLoaded$ = this.productsLoaded.asObservable();

  constructor() {
    // CHANGED (new): another tab changed master data: the cached lists go, as after a change made in this tab, so the
    // next read (and the screens on show, through onMasterDataChange) gets the new ones. Nothing is posted back.
    inject(MasterDataSyncService).stale$.pipe(takeUntilDestroyed()).subscribe((kind) => {
      if (kind === 'categories' || kind === 'subcategories') this.invalidateCategoryLookups();
      else if (kind === 'brands') this.invalidateBrandLookups();
      else if (kind === 'taxRates') this.invalidateTaxRateLookups();
    });
  }

  /**
   * The storefront catalog (cart, checkout, wishlist, "You may also like"): `products/get?STATUS=ACTIVE`, active
   * products only. Inactive rows are also dropped here, should the API send any.
   */
  // CHANGED: sends STATUS=ACTIVE (inactive products are delisted). Only storefront pages call load().
  load(): void {
    if (this._status() === 'loading' || this._status() === 'success') return;

    this._status.set('loading');
    this._error.set(null);
    this.api
      .get<unknown>(API_ENDPOINTS.products.get, { STATUS: ACTIVE_STATUS })
      .pipe(map(mapProductsResponse))
      .subscribe({
        next: (products) => {
          this._products.set(products);
          this._status.set('success');
          this.productsLoaded.next(products);
        },
        error: (error: unknown) => {
          this._status.set('error');
          this._error.set(this.getErrorMessage(error));
        },
      });
  }

  insertProduct(payload: Omit<ProductInsertPayload, 'CREATED_BY'>): Observable<string> {
    const createdBy = this.auth.userId();
    if (createdBy === undefined) {
      return throwError(() => new Error('A valid authenticated user ID is required to create a product.'));
    }
    return this.api
      .postText(API_ENDPOINTS.products.insert, { ...payload, CREATED_BY: createdBy })
      .pipe(map(productInsertMessage));
  }

  /**
   * Admin Add Product: POST products/insert as multipart/form-data, like the working Postman request. The browser sets
   * the Content-Type with its own boundary (none is set here). The body holds every product field as text (an empty
   * optional field, i.e. a blank dimension, is left out), CREATED_BY (the logged-in user's USER_ID), then each image
   * file under the same `images` key and each video file under the same `videos` key. The backend uploads the files to
   * S3, records them and sets PRODUCT_IMAGE / PRODUCT_VIDEO, so nothing is uploaded to S3 before. There is no
   * SELLER_ID: this is the Admin's request (a Seller's product is created by insertProduct). Resolves to the API's
   * answer with the stored image and video records; the cached product pages are dropped, so listings ask again.
   */
  // CHANGED (new)
  insertProductWithMedia(
    fields: ProductFormFields,
    images: readonly File[],
    videos: readonly File[] = [],
  ): Observable<ProductInsertResult> {
    const createdBy = this.auth.userId();
    if (createdBy === undefined) {
      return throwError(() => new Error('A valid authenticated user ID is required to create a product.'));
    }
    if (!images.length) return throwError(() => new RangeError('At least one product image is required.'));
    const body = new FormData();
    for (const name of PRODUCT_FORM_FIELDS) {
      const value = fields[name];
      if (value !== null && value !== undefined) body.append(name, String(value));
    }
    body.append('CREATED_BY', String(createdBy));
    for (const image of images) body.append(PRODUCT_IMAGES_FIELD, image, image.name);
    for (const video of videos) body.append(PRODUCT_VIDEOS_FIELD, video, video.name);
    return this.api.post<unknown>(API_ENDPOINTS.products.insert, body).pipe(
      map(productInsertResult),
      tap(() => this.invalidatePageCache()),
    );
  }

  updateProduct(payload: Omit<ProductUpdatePayload, 'CREATED_BY'>): Observable<string> {
    if (!Number.isSafeInteger(payload.PRODUCT_ID) || payload.PRODUCT_ID <= 0) {
      return throwError(() => new RangeError('Product ID must be a positive safe integer.'));
    }
    const createdBy = this.auth.userId();
    if (createdBy === undefined) {
      return throwError(() => new Error('A valid authenticated user ID is required to update a product.'));
    }
    return this.api
      .putText(API_ENDPOINTS.products.update, { ...payload, CREATED_BY: createdBy })
      .pipe(
        map(productUpdateMessage),
        tap(() => this.invalidatePageCache()),
      );
  }

  /**
   * Admin All Products' Delete: DELETE products/delete `{ PRODUCT_ID, CATEGORY_ID, SUB_CATEGORY_ID, BRAND_ID }`, the
   * product's own IDs. No ID is guessed: when one is missing or not a positive whole number, nothing is sent and the
   * error names it. Resolves to the success toast's text; the cached product pages are dropped, so the listing (and a
   * search's product reads) ask the API again.
   */
  // CHANGED (new)
  deleteProduct(ids: Partial<ProductDeletePayload>): Observable<string> {
    const names = Object.keys(PRODUCT_DELETE_ID_NAMES) as (keyof ProductDeletePayload)[];
    const missing = names.find((name) => positiveIdValue(ids[name]) === undefined);
    if (missing) {
      return throwError(() => new RangeError(
        `This product has no valid ${PRODUCT_DELETE_ID_NAMES[missing]} ID, so it cannot be deleted.`,
      ));
    }
    const payload: ProductDeletePayload = {
      PRODUCT_ID: ids.PRODUCT_ID!,
      CATEGORY_ID: ids.CATEGORY_ID!,
      SUB_CATEGORY_ID: ids.SUB_CATEGORY_ID!,
      BRAND_ID: ids.BRAND_ID!,
    };
    // CHANGED: DELETE with the JSON body (was POST), as the 2026-12-09 spec says.
    return this.api
      .deleteText(API_ENDPOINTS.products.delete, payload)
      .pipe(
        map(productDeleteMessage),
        tap(() => this.invalidatePageCache()),
      );
  }

  /**
   * Replaces stored images (or videos) of a product in ONE request: PUT products/images/update (products/videos/update)
   * as multipart/form-data with PRODUCT_ID once, then the IDs of the replaced items, then each new file under the
   * repeated `images` (`videos`) key, in the same order: the Nth file replaces the Nth ID (the user's choice,
   * 2026-12-10). The IDs go as ONE field holding a JSON array ("[10,12]"): `PRODUCT_IMAGE_IDS` for images (the user
   * confirmed the backend reads it, 2026-12-10) and `PRODUCT_VIDEO_IDS` for videos (dev rejects a repeated
   * PRODUCT_VIDEO_ID with "PRODUCT_VIDEO_IDS must be a valid JSON array", 2026-12-12). The text fields come before the
   * files. Nothing is sent without a file, with an invalid ID, or with the same ID twice.
   */
  // CHANGED (new)
  // CHANGED: several replacements in one request (it took one ID and one file).
  // CHANGED: images send PRODUCT_IMAGE_IDS (a JSON array) instead of a repeated PRODUCT_IMAGE_ID.
  // CHANGED: videos send PRODUCT_VIDEO_IDS (a JSON array) instead of a repeated PRODUCT_VIDEO_ID.
  replaceProductMedia(
    kind: ProductMediaKind,
    productId: number,
    replacements: readonly ProductMediaReplacement[],
  ): Observable<string> {
    if (!replacements.length) return throwError(() => new RangeError(`Choose at least one new ${kind} file.`));
    const invalid = invalidMediaIds({ 'Product ID': productId }) ??
      replacements.map(({ mediaId }) => invalidMediaIds({ [`The ${kind}'s ID`]: mediaId })).find((reason) => reason);
    if (invalid) return throwError(() => new RangeError(invalid));
    const ids = replacements.map(({ mediaId }) => mediaId);
    if (new Set(ids).size !== ids.length) {
      return throwError(() => new RangeError(`The same ${kind} cannot be replaced twice in one request.`));
    }
    const body = new FormData();
    body.append('PRODUCT_ID', String(productId));
    body.append(kind === 'image' ? 'PRODUCT_IMAGE_IDS' : 'PRODUCT_VIDEO_IDS', JSON.stringify(ids));
    for (const { file } of replacements) {
      body.append(kind === 'image' ? PRODUCT_IMAGES_FIELD : PRODUCT_VIDEOS_FIELD, file, file.name);
    }
    return this.api.put<unknown>(this.mediaEndpoints(kind).update, body).pipe(
      map((response) => productMediaMessage(response, productMediaTexts(kind, 'replaced', replacements.length))),
      tap(() => this.invalidatePageCache()),
    );
  }

  /**
   * Deletes one stored image or video of a product, never the product or its other media: DELETE products/images/delete
   * `{ PRODUCT_ID, PRODUCT_IMAGE_ID }` or products/videos/delete `{ PRODUCT_ID, PRODUCT_VIDEO_ID }` (JSON body).
   */
  // CHANGED (new)
  deleteProductMedia(kind: ProductMediaKind, productId: number, mediaId: number): Observable<string> {
    const invalid = invalidMediaIds({ 'Product ID': productId, [`The ${kind}'s ID`]: mediaId });
    if (invalid) return throwError(() => new RangeError(invalid));
    const body = kind === 'image'
      ? { PRODUCT_ID: productId, PRODUCT_IMAGE_ID: mediaId }
      : { PRODUCT_ID: productId, PRODUCT_VIDEO_ID: mediaId };
    return this.api.deleteText(this.mediaEndpoints(kind).delete, body).pipe(
      map((response) => productMediaMessage(response, productMediaTexts(kind, 'deleted'))),
      tap(() => this.invalidatePageCache()),
    );
  }

  // CHANGED (new)
  private mediaEndpoints(kind: ProductMediaKind) {
    return kind === 'image' ? API_ENDPOINTS.products.images : API_ENDPOINTS.products.videos;
  }

  loadProductById(productId: string | number): Observable<ProductDetails | null> {
    const id = Number(productId);
    if (!String(productId).trim() || !Number.isSafeInteger(id) || id <= 0) {
      return throwError(() => new RangeError('Product ID must be a positive safe integer.'));
    }
    return this.api.get<unknown>(API_ENDPOINTS.products.get, { PRODUCT_ID: id }).pipe(
      map((response) => mapProductDetailsResponse(response, id)),
    );
  }

  /**
   * One storefront product for the Product View: `products/get?PRODUCT_ID=<id>&STATUS=ACTIVE`, mapped like the
   * catalog. The API returns a row per product variant, all carrying the product's own fields, so the first row is
   * the product. Null when the API has no active product with that ID (inactive rows are dropped, as in the catalog).
   * (loadProductById is the Edit Product form's version: raw text fields, and inactive products included.)
   */
  // CHANGED (new): the Product View used to find its product in the full catalog (load()), but products/get
  // without parameters returns only the backend's first page (or fails), so most products were "not found".
  // CHANGED: sends STATUS=ACTIVE (inactive products are delisted).
  loadProduct(productId: string | number): Observable<Product | null> {
    const id = Number(productId);
    if (!String(productId).trim() || !Number.isSafeInteger(id) || id <= 0) {
      return throwError(() => new RangeError('Product ID must be a positive safe integer.'));
    }
    return this.api.get<unknown>(API_ENDPOINTS.products.get, { PRODUCT_ID: id, STATUS: ACTIVE_STATUS }).pipe(
      map((response) => mapProductsResponse(response).find((product) => product.id === String(id)) ?? null),
    );
  }

  /**
   * One product, active or not: `products/get?PRODUCT_ID=<id>` like loadProduct, but an inactive product is
   * returned too (with `isActive: false`), so the cart can mark a delisted row. Comes with the listing prices of its
   * VARIANTS. Null when the API returns no row for that ID.
   */
  // CHANGED: the cart's delisted check only (the Wishlist screen now reads its products from wishlist/get).
  // CHANGED (new)
  loadProductOffer(productId: string | number): Observable<ProductOffer | null> {
    const id = Number(productId);
    if (!String(productId).trim() || !Number.isSafeInteger(id) || id <= 0) {
      return throwError(() => new RangeError('Product ID must be a positive safe integer.'));
    }
    return this.api.get<unknown>(API_ENDPOINTS.products.get, { PRODUCT_ID: id }).pipe(
      map((response) => mapProductOfferResponse(response, id)),
    );
  }

  loadCategories(): Observable<ProductLookupOption[]> {
    return this.loadLookup('categories');
  }

  loadSubCategories(categoryId: string | number): Observable<ProductLookupOption[]> {
    if (!String(categoryId).trim() || !Number.isSafeInteger(Number(categoryId)) || Number(categoryId) <= 0) {
      return throwError(() => new RangeError('Category ID must be a positive safe integer.'));
    }
    return this.loadLookup('subCategories', { CATEGORY_ID: Number(categoryId) });
  }

  loadAllBrands(): Observable<ProductLookupOption[]> {
    return this.loadLookup('brands');
  }

  loadBrands(categoryId: string | number, subCategoryId: string | number): Observable<ProductLookupOption[]> {
    const category = Number(categoryId);
    const subCategory = Number(subCategoryId);
    if (
      !String(categoryId).trim() || !Number.isSafeInteger(category) || category <= 0 ||
      !String(subCategoryId).trim() || !Number.isSafeInteger(subCategory) || subCategory <= 0
    ) {
      return throwError(() => new RangeError('Category and subcategory IDs must be positive safe integers.'));
    }
    return this.loadLookup('brands', { CATEGORY_ID: category, SUB_CATEGORY_ID: subCategory });
  }

  loadTaxRates(): Observable<ProductLookupOption[]> {
    return this.loadLookup('taxRates');
  }

  loadProductCodes(productId: string | number): Observable<ProductLookupOption[]> {
    const id = Number(productId);
    if (!String(productId).trim() || !Number.isSafeInteger(id) || (id !== -1 && id <= 0)) {
      return throwError(() => new RangeError('Product ID must be -1 or a positive safe integer.'));
    }
    return this.loadLookup('productCodes', { PRODUCT_ID: id });
  }

  /**
   * Loads one page of products. When `categoryId` is given, the backend filters by CATEGORY_ID
   * (server-side), so pagination metadata describes that category only. Omit it (or pass
   * null/empty) for "All categories". `status` is sent as STATUS (the storefront listing sends ACTIVE);
   * omitted, every status is returned (the Admin Product Variants page).
   */
  // CHANGED: optional `status` (default: none sent, so the Admin call is unchanged).
  loadPage(
    page: number,
    pageSize: number,
    categoryId?: string | number | null,
    status?: ProductListingStatus,
  ): Observable<PaginatedResponse<Product>> {
    const pagingError = invalidPaging(page, pageSize);
    if (pagingError) return throwError(() => pagingError);

    // CHANGED: loadPage() takes an optional categoryId; it is validated here and sent to the API as CATEGORY_ID.
    const hasCategory = categoryId !== undefined && categoryId !== null && String(categoryId).trim() !== '';
    const category = hasCategory ? Number(categoryId) : undefined;
    const categoryError = invalidOptionalId(category, 'Category');
    if (categoryError) return throwError(() => categoryError);

    return this.requestProductPage({
      PRODUCT_ID: -1,
      // CHANGED: server-side category filtering. CATEGORY_ID is sent only when a category is selected.
      ...(category !== undefined ? { CATEGORY_ID: category } : {}),
      ...(status !== undefined ? { STATUS: status } : {}),
    }, page, pageSize);
  }

  /**
   * Product listing (Admin, Seller and the Home page): one page of
   * `products/get?PRODUCT_ID=-1&CATEGORY_ID=…&BRAND_ID=…[&SELLER_ID=…][&STATUS=…]&LIMIT=…&OFFSET=…`.
   * Category, brand and status are filtered by the API, so the pagination metadata describes the
   * filtered list. SELLER_ID is sent only when `filters.sellerId` is set (Seller login, or -1 for
   * every seller on the Home page).
   */
  // CHANGED (new): replaces loadSellerPage. Admin and Seller share this request and differ only by SELLER_ID.
  // CHANGED: `options.fresh` asks the API even when this page was read before (ProductListingReadOptions).
  loadListingPage(
    filters: ProductListingFilters,
    page: number,
    pageSize: number,
    options: ProductListingReadOptions = {},
  ): Observable<PaginatedResponse<Product>> {
    const error =
      invalidPaging(page, pageSize) ??
      invalidOptionalId(filters.categoryId, 'Category') ??
      invalidOptionalId(filters.brandId, 'Brand') ??
      // CHANGED: -1 (all sellers) is allowed for the Home page; any other seller ID must be positive.
      (filters.sellerId === -1 ? null : invalidOptionalId(filters.sellerId, 'Seller'));
    if (error) return throwError(() => error);

    return this.requestProductPage({
      PRODUCT_ID: -1,
      CATEGORY_ID: filters.categoryId ?? -1,
      BRAND_ID: filters.brandId ?? -1,
      ...(filters.sellerId !== undefined ? { SELLER_ID: filters.sellerId } : {}),
      ...(filters.status !== undefined ? { STATUS: filters.status } : {}),
    }, page, pageSize, options.fresh === true);
  }

  /**
   * One product as loadListingPage lists it: the same request with its PRODUCT_ID instead of -1
   * (`products/get?PRODUCT_ID=<id>&CATEGORY_ID=…&BRAND_ID=…[&SELLER_ID=…][&STATUS=…]&LIMIT=1&OFFSET=0`), so the filters
   * (and a Seller's SELLER_ID) still apply. Null when that product is not in them. Used for the global search's
   * PRODUCTS on All Products, whose records do not carry the stock, status or IDs a row needs.
   */
  // CHANGED (new)
  // CHANGED: `options.fresh`, as for loadListingPage.
  loadListingProduct(
    productId: number,
    filters: ProductListingFilters,
    options: ProductListingReadOptions = {},
  ): Observable<Product | null> {
    if (!Number.isSafeInteger(productId) || productId <= 0) {
      return throwError(() => new RangeError('Product ID must be a positive safe integer.'));
    }
    const error =
      invalidOptionalId(filters.categoryId, 'Category') ??
      invalidOptionalId(filters.brandId, 'Brand') ??
      (filters.sellerId === -1 ? null : invalidOptionalId(filters.sellerId, 'Seller'));
    if (error) return throwError(() => error);

    return this.requestProductPage({
      PRODUCT_ID: productId,
      CATEGORY_ID: filters.categoryId ?? -1,
      BRAND_ID: filters.brandId ?? -1,
      ...(filters.sellerId !== undefined ? { SELLER_ID: filters.sellerId } : {}),
      ...(filters.status !== undefined ? { STATUS: filters.status } : {}),
    }, 1, 1, options.fresh === true).pipe(
      map((page) => page.items.find((product) => product.id === String(productId)) ?? null),
    );
  }

  // CHANGED: shared page request + cache for loadPage and loadListingPage. The cache key is built from
  // the request params, so different filters, sellers and storefront pages never share a cached page.
  // CHANGED: `fresh` skips a kept page and sends the request; its answer is kept in its place.
  private requestProductPage(
    scopeParams: Record<string, string | number>,
    page: number,
    pageSize: number,
    fresh = false,
  ): Observable<PaginatedResponse<Product>> {
    const offset = offsetForPage(page, pageSize);
    if (!Number.isSafeInteger(offset)) {
      return throwError(() => new RangeError('The requested page offset is outside the supported range.'));
    }
    const scope = Object.entries(scopeParams).map(([key, value]) => `${key}=${value}`).join('&');
    const cacheKey = `${scope}:${pageSize}:${offset}`;
    const cachedRequest = fresh ? undefined : this.pageRequests.get(cacheKey);
    if (cachedRequest) {
      // Map preserves insertion order, so reinserting marks this page as recently used.
      this.pageRequests.delete(cacheKey);
      this.pageRequests.set(cacheKey, cachedRequest);
      return cachedRequest;
    }

    let request: Observable<PaginatedResponse<Product>>;
    request = this.api
      .get<unknown>(API_ENDPOINTS.products.get, {
        ...scopeParams,
        LIMIT: pageSize,
        OFFSET: offset,
      })
      .pipe(
        map((response) => mapProductPageResponse(response, page, pageSize)),
        catchError((error: unknown) => {
          // Do not let an older evicted request remove a newer request for this key.
          if (this.pageRequests.get(cacheKey) === request) this.pageRequests.delete(cacheKey);
          return throwError(() => error);
        }),
        shareReplay({ bufferSize: 1, refCount: true }),
      );
    // CHANGED: a fresh read replaces the kept page, as the most recently used one.
    this.pageRequests.delete(cacheKey);
    this.pageRequests.set(cacheKey, request);
    while (this.pageRequests.size > MAX_CACHED_PRODUCT_PAGES) {
      const oldestKey = this.pageRequests.keys().next().value;
      if (oldestKey === undefined) break;
      this.pageRequests.delete(oldestKey);
    }
    return request;
  }

  /** Clears cached pages after a successful product mutation or when fresh data is required. */
  invalidatePageCache(): void {
    this.pageRequests.clear();
  }

  /**
   * Call after a category was added, changed or deleted (Admin Category Management). The cached category list
   * (all_category/get), the subcategory lists (sub_category/get) and the product pages (whose rows carry category
   * names) are dropped, so every screen that needs them next (Add/Edit Product, All Products, Home, Product Listing,
   * Header Menu, Product View) reads them again. Brands, tax rates and product codes stay cached.
   */
  // CHANGED (new)
  invalidateCategoryLookups(): void {
    for (const key of [...this.lookupRequests.keys()]) {
      if (key.startsWith('categories:') || key.startsWith('subCategories:')) this.lookupRequests.delete(key);
    }
    this.invalidatePageCache();
  }

  /**
   * Call after a brand was added, changed or deleted (Admin Brand Management). The cached brand lists
   * (brand_management/get: every brand, and per category and subcategory) and the product pages (whose rows carry
   * brand names) are dropped, so Add/Edit Product, All Products and the Wishlist read them again when they next need
   * them. Categories, subcategories, tax rates and product codes stay cached.
   */
  // CHANGED (new)
  invalidateBrandLookups(): void {
    for (const key of [...this.lookupRequests.keys()]) {
      if (key.startsWith('brands:')) this.lookupRequests.delete(key);
    }
    this.invalidatePageCache();
  }

  /**
   * Call after a tax rate was added, changed or deleted (Admin Tax Rate Management). The cached tax rate list
   * (tax_rate/get) is dropped, so Add/Edit Product read it again when they next need it. Product pages stay cached:
   * a product keeps its TAX_RATE as a percentage, not a tax rate ID.
   */
  // CHANGED (new)
  invalidateTaxRateLookups(): void {
    for (const key of [...this.lookupRequests.keys()]) {
      if (key.startsWith('taxRates:')) this.lookupRequests.delete(key);
    }
  }

  findById(id: string): Product | undefined {
    return this._products().find((product) => product.id === id);
  }

  getErrorMessage(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      const body = error.error;
      if (isRecord(body)) {
        const errors = body['errors'] ?? body['ERRORS'];
        const validationMessages = Array.isArray(errors)
          ? errors.filter((entry): entry is string => typeof entry === 'string' && !!entry.trim())
          : isRecord(errors)
            ? Object.values(errors).flatMap((entry) => Array.isArray(entry) ? entry : [entry])
                .filter((entry): entry is string => typeof entry === 'string' && !!entry.trim())
            : [];
        if (validationMessages.length) return validationMessages.join(' ');
        const message = body['message'] ?? body['MESSAGE'] ?? body['error'] ?? body['ERROR'];
        if (typeof message === 'string' && message.trim()) return message.trim();
      } else if (typeof body === 'string' && body.trim()) {
        const text = body.trim();
        if (text.startsWith('{')) {
          try {
            const parsed: unknown = JSON.parse(text);
            if (isRecord(parsed)) {
              const message = parsed['message'] ?? parsed['MESSAGE'] ?? parsed['error'] ?? parsed['ERROR'];
              if (typeof message === 'string' && message.trim()) return message.trim();
              const errors = parsed['errors'] ?? parsed['ERRORS'];
              if (Array.isArray(errors)) {
                const messages = errors.filter((entry): entry is string => typeof entry === 'string' && !!entry.trim());
                if (messages.length) return messages.join(' ');
              }
            }
          } catch {
            // Keep the raw server text below if the body is not JSON.
          }
        }
        return text;
      }
      return error.status
        ? `The request failed (HTTP ${error.status}).`
        : 'The request failed. Check your connection and try again.';
    }
    return error instanceof Error ? error.message : 'Products could not be loaded. Please try again.';
  }

  private loadLookup(
    key: keyof typeof PRODUCT_LOOKUP_DEFINITIONS,
    extraParams: Record<string, string | number> = {},
  ): Observable<ProductLookupOption[]> {
    const cacheKey = `${key}:${JSON.stringify(extraParams)}`;
    const cached = this.lookupRequests.get(cacheKey);
    if (cached) return cached;

    const definition = PRODUCT_LOOKUP_DEFINITIONS[key];
    let request: Observable<ProductLookupOption[]>;
    request = this.api
      .get<unknown>(definition.path, {
        ...(definition.idParameter ? { [definition.idParameter]: -1 } : {}),
        ...extraParams,
      })
      .pipe(
        map((response) => mapLookupOptions(response, key, definition)),
        catchError((error: unknown) => {
          if (this.lookupRequests.get(cacheKey) === request) this.lookupRequests.delete(cacheKey);
          return throwError(() => error);
        }),
        shareReplay({ bufferSize: 1, refCount: false }),
      );
    this.lookupRequests.set(cacheKey, request);
    return request;
  }
}
