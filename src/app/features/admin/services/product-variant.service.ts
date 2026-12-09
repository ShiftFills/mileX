import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { EMPTY, Observable, defer, expand, map, reduce, shareReplay, throwError } from 'rxjs';
import { API_ENDPOINTS } from '@core/constants/api-endpoints';
import { ApiService } from '@core/services/api.service';
import { AuthService } from '@core/services/auth.service';
import type { ProductImageSource } from '@core/services/product-image-display.service';
import { isS3ImageKey } from '@core/services/s3-image.service';

export interface ProductVariant {
  id: string;
  productId: number | null;
  name: string;
  imageUrl: string;
  sku: string;
  barcode: string;
  color: string;
  material: string;
  size: string;
  weight: string;
  stock: number;
  price: number;
  imagePath: string;
  sellerId: number | null;
  sellerName: string | null;
  createdBy: number | null;
  status: string;
  // CHANGED (new): display names from SIZE_NAME / COLOUR_NAME / MATERIAL_NAME ('' when the API sends null).
  // size/color/material above are unchanged (they read SIZE / COLOR / MATERIAL).
  sizeName: string;
  colorName: string;
  materialName: string;
  // CHANGED (new): the size's lookup ID (SIZE_ID of sizes/get), sent to shopping_cart/insert as SIZE; null when unknown.
  sizeId: number | null;
}

export interface ProductVariantPage {
  items: ProductVariant[];
  total?: number;
  hasNext: boolean;
}

// CHANGED: the insert body of the API spec. SIZE is a list of SIZE_IDs (one variant record per size); COLOR and
// MATERIAL are IDs. (The old SIZE_ID / COLOUR_ID / MATERIAL_ID keys were not stored: every variant the form created
// on dev has SIZE, COLOR and MATERIAL null.) VARIANT_IMAGE is null: the images are added afterwards through
// product_variant/images/insert, per created VARIANT_ID.
export interface ProductVariantInsertPayload {
  VARIANT_NAME: string;
  BARCODE: string | null;
  SIZE?: number[];
  COLOR?: number;
  MATERIAL?: number;
  WEIGHT: number | null;
  PRICE: number;
  STOCK_QUANTITY: number;
  VARIANT_IMAGE: null;
  PRODUCT_ID: number;
  SELLER_ID: number;
  SELLER_NAME: string;
  CREATED_BY: number;
}

// CHANGED: the update body of the API spec. SIZE / COLOR / MATERIAL carry the lookup ID (the text is sent only for a
// value no lookup option matches, as before); UPDATED_BY replaces CREATED_BY. VARIANT_IMAGE keeps the variant's
// saved single image (null when it has none): images are never sent here, they have their own API.
export interface ProductVariantUpdatePayload {
  VARIANT_ID: number;
  VARIANT_NAME: string;
  BARCODE: string | null;
  SIZE?: number | string;
  COLOR?: number | string;
  MATERIAL?: number | string;
  WEIGHT: number | null;
  PRICE: number;
  STOCK_QUANTITY: number;
  VARIANT_IMAGE: string | null;
  PRODUCT_ID: number;
  SELLER_ID: number;
  SELLER_NAME: string;
  STATUS: string;
  UPDATED_BY: number;
}

/**
 * product_variant/insert's answer: its message, and the VARIANT_IDs it reports having created (empty when it reports
 * none; the caller then finds them, see findCreatedVariantIds).
 */
// CHANGED (new)
export interface ProductVariantInsertResult {
  message: string;
  variantIds: number[];
}

/**
 * One image of a variant (product_variant/images/get), shown like a product image (ProductImageDisplayService):
 * `imageKey` for an IMAGE_PATH that is an S3 key, else its http(s) `imageUrl`, else a legacy `imagePath`.
 * Variant-level only: never one of the product's own images.
 */
// CHANGED (new)
export interface VariantImage extends ProductImageSource {
  /** VARIANT_IMAGE_ID, needed to replace or delete the image; null when the API sent none. */
  id: number | null;
}

export interface ProductVariantDeletePayload {
  PRODUCT_ID: number;
  VARIANT_ID: number;
}

export interface ProductVariantLookupOption {
  id: string;
  name: string;
}

export type ProductVariantLookup = 'colours' | 'sizes' | 'materials';

interface ProductVariantLookupDefinition {
  path: string;
  idParameter: string;
  idFields: readonly string[];
  nameFields: readonly string[];
}

// CHANGED (new): page size and safety limit for loadProductVariants (storefront Product View).
const PRODUCT_VARIANT_PAGE_SIZE = 10;
const MAX_PRODUCT_VARIANT_PAGES = 20;

const PRODUCT_VARIANT_LOOKUPS: Record<ProductVariantLookup, ProductVariantLookupDefinition> = {
  colours: {
    path: API_ENDPOINTS.variantLookups.colours,
    idParameter: 'COLOUR_ID',
    idFields: ['COLOUR_ID', 'COLOR_ID', 'ID'],
    nameFields: ['COLOUR_NAME', 'COLOR_NAME', 'COLOUR', 'COLOR', 'NAME'],
  },
  sizes: {
    path: API_ENDPOINTS.variantLookups.sizes,
    idParameter: 'SIZE_ID',
    idFields: ['SIZE_ID', 'ID'],
    nameFields: ['SIZE_NAME', 'SIZE', 'NAME'],
  },
  materials: {
    path: API_ENDPOINTS.variantLookups.materials,
    idParameter: 'MATERIAL_ID',
    idFields: ['MATERIAL_ID', 'ID'],
    nameFields: ['MATERIAL_NAME', 'MATERIAL', 'NAME'],
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function mapVariantLookup(
  response: unknown,
  lookup: ProductVariantLookup,
  definition: ProductVariantLookupDefinition,
): ProductVariantLookupOption[] {
  if (!isRecord(response)) {
    throw new Error(`The ${lookup} API returned an invalid response.`);
  }
  const status = response['status'] ?? response['STATUS'];
  const message = response['message'] ?? response['MESSAGE'];
  if (
    status !== undefined &&
    status !== true &&
    !(
      typeof status === 'string' &&
      ['SUCCESS', 'OK', '200'].includes(status.trim().toUpperCase())
    )
  ) {
    throw new Error(
      typeof message === 'string' && message.trim()
        ? message.trim()
        : `The ${lookup} API could not load its options.`,
    );
  }
  const data = response['data'] ?? response['DATA'];
  if (!Array.isArray(data)) {
    throw new Error(`The ${lookup} API returned an invalid option list.`);
  }
  return data.map((entry) => {
    if (!isRecord(entry)) {
      throw new Error(`The ${lookup} API returned an invalid option.`);
    }
    const rawId = definition.idFields.map((field) => entry[field]).find((value) => value != null);
    const rawName = definition.nameFields
      .map((field) => entry[field])
      .find((value) => value !== undefined && value !== null);
    const id = typeof rawId === 'string' || typeof rawId === 'number' ? String(rawId).trim() : '';
    const name =
      typeof rawName === 'string' || typeof rawName === 'number' ? String(rawName).trim() : '';
    if (!id || !name) {
      throw new Error(`The ${lookup} API returned an option with missing ID or name.`);
    }
    return { id, name };
  });
}

function firstValue(record: Record<string, unknown>, keys: readonly string[]): unknown {
  for (const key of keys) {
    const value = record[key] ?? record[key.toUpperCase()];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function textValue(
  record: Record<string, unknown>,
  keys: readonly string[],
  fallback = '—',
): string {
  const value = firstValue(record, keys);
  return typeof value === 'string' || typeof value === 'number'
    ? String(value).trim() || fallback
    : fallback;
}

function optionalTextValue(record: Record<string, unknown>, keys: readonly string[]): string {
  const value = firstValue(record, keys);
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function numericValue(record: Record<string, unknown>, keys: readonly string[]): number | undefined {
  const value = firstValue(record, keys);
  if (value === undefined) return undefined;
  const number = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(number)) {
    throw new Error(`The product variants API returned an invalid ${keys[0]} value.`);
  }
  return number;
}

// CHANGED (new): reads the size ID the cart needs.
/**
 * The variant's size ID: SIZE_ID, else SIZE (or VARIANT_SIZE) when it is a whole number. product_variant/get sends
 * the sizes/get SIZE_ID in SIZE (e.g. SIZE 2, SIZE_NAME "M"); a size sent only as text ("M") has no ID (null).
 */
function sizeIdValue(record: Record<string, unknown>): number | null {
  for (const key of ['SIZE_ID', 'VARIANT_SIZE_ID', 'SIZE', 'VARIANT_SIZE']) {
    const value = firstValue(record, [key]);
    const id =
      typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : NaN;
    if (Number.isSafeInteger(id) && id > 0) return id;
  }
  return null;
}

function metadataNumber(
  sources: readonly Record<string, unknown>[],
  keys: readonly string[],
): number | undefined {
  for (const source of sources) {
    const value = numericValue(source, keys);
    if (value !== undefined) return value;
  }
  return undefined;
}

function mapVariant(value: unknown): ProductVariant {
  if (!isRecord(value)) throw new Error('The product variants API returned an invalid variant.');

  const rawId = firstValue(value, ['VARIANT_ID', 'PRODUCT_VARIANT_ID', 'ID']);
  const name = textValue(value, ['VARIANT_NAME', 'PRODUCT_VARIANT_NAME', 'NAME'], '');
  if (
    (typeof rawId !== 'string' && typeof rawId !== 'number') ||
    !String(rawId).trim() ||
    !name
  ) {
    throw new Error('The product variants API returned a variant with missing required fields.');
  }

  return {
    id: String(rawId),
    productId: numericValue(value, ['PRODUCT_ID']) ?? null,
    name,
    imageUrl: textValue(value, ['VARIANT_IMAGE_URL', 'VARIANT_IMAGE', 'IMAGE_URL'], './images/latest-gadgets.svg'),
    imagePath: textValue(value, ['VARIANT_IMAGE', 'VARIANT_IMAGE_URL', 'IMAGE_URL'], ''),
    sku: textValue(value, ['VARIANT_SKU', 'PRODUCT_CODE_SKU', 'SKU']),
    barcode: optionalTextValue(value, ['VARIANT_BARCODE', 'BARCODE', 'BAR_CODE']),
    color: optionalTextValue(value, ['VARIANT_COLOR', 'COLOR', 'COLOUR']),
    material: optionalTextValue(value, ['VARIANT_MATERIAL', 'MATERIAL']),
    size: optionalTextValue(value, ['VARIANT_SIZE', 'SIZE']),
    weight: textValue(value, ['VARIANT_WEIGHT', 'WEIGHT', 'WEIGHT_KG'], ''),
    stock: numericValue(value, ['VARIANT_STOCK', 'STOCK_QUANTITY', 'AVAILABLE_STOCK', 'QUANTITY']) ?? 0,
    price: numericValue(value, ['SELLING_PRICE', 'VARIANT_SELLING_PRICE', 'VARIANT_PRICE', 'PRICE']) ?? 0,
    sellerId: numericValue(value, ['SELLER_ID']) ?? null,
    sellerName: textValue(value, ['SELLER_NAME'], ''),
    createdBy: numericValue(value, ['CREATED_BY']) ?? null,
    status: textValue(value, ['STATUS'], ''),
    // CHANGED (new): the display names the API sends next to SIZE / COLOR / MATERIAL.
    sizeName: optionalTextValue(value, ['SIZE_NAME']),
    colorName: optionalTextValue(value, ['COLOUR_NAME', 'COLOR_NAME']),
    materialName: optionalTextValue(value, ['MATERIAL_NAME']),
    // CHANGED (new): the size ID shopping_cart/insert sends as SIZE.
    sizeId: sizeIdValue(value),
  };
}

function mapVariantPage(response: unknown, limit: number, offset: number): ProductVariantPage {
  if (!isRecord(response) && !Array.isArray(response)) {
    throw new Error('The product variants API returned an invalid response.');
  }
  if (
    isRecord(response) &&
    response['status'] !== undefined &&
    (typeof response['status'] !== 'string' || response['status'].toUpperCase() !== 'SUCCESS')
  ) {
    const message = typeof response['message'] === 'string' ? response['message'] : '';
    throw new Error(message || 'The product variants API could not load variants.');
  }

  const data = isRecord(response) ? response['data'] : response;
  const dataRecord = isRecord(data) ? data : undefined;
  const entries = Array.isArray(data)
    ? data
    : Array.isArray(dataRecord?.['items'])
      ? dataRecord['items']
      : Array.isArray(dataRecord?.['variants'])
        ? dataRecord['variants']
        : isRecord(response) && Array.isArray(response['items'])
          ? response['items']
          : null;
  if (!entries) throw new Error('The product variants API returned an invalid variant list.');

  const items = entries.map(mapVariant);
  const metadata = [
    isRecord(dataRecord?.['pagination']) ? dataRecord['pagination'] : undefined,
    isRecord(dataRecord?.['meta']) ? dataRecord['meta'] : undefined,
    isRecord(response) && isRecord(response['pagination']) ? response['pagination'] : undefined,
    isRecord(response) && isRecord(response['meta']) ? response['meta'] : undefined,
    dataRecord,
    isRecord(response) ? response : undefined,
  ].filter((source): source is Record<string, unknown> => source !== undefined);
  const total = metadataNumber(metadata, [
    'total',
    'totalRecords',
    'total_records',
    'totalCount',
    'total_count',
    'totalItems',
    'total_items',
  ]);
  const totalPages = metadataNumber(metadata, ['totalPages', 'total_pages', 'pages']);
  const currentPage =
    metadataNumber(metadata, ['page', 'currentPage', 'current_page', 'pageNumber', 'page_number']) ??
    Math.floor(offset / limit) + 1;
  if (
    (total !== undefined && (!Number.isSafeInteger(total) || total < 0)) ||
    (totalPages !== undefined && (!Number.isSafeInteger(totalPages) || totalPages < 0)) ||
    !Number.isSafeInteger(currentPage) ||
    currentPage < 1
  ) {
    throw new Error('The product variants API returned invalid pagination metadata.');
  }

  return {
    items,
    ...(total !== undefined ? { total } : {}),
    hasNext:
      total !== undefined
        ? offset + items.length < total
        : totalPages !== undefined
          ? currentPage < totalPages
          : items.length === limit,
  };
}

/** A positive whole-number ID (number or digit string), else undefined. */
function positiveId(value: unknown): number | undefined {
  const id = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : NaN;
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

const INSERTED_ID_KEYS = ['VARIANT_ID', 'PRODUCT_VARIANT_ID'] as const;
const INSERTED_ID_LIST_KEYS = ['VARIANT_IDS', 'variantIds', 'VARIANTS', 'variants', 'insertedIds'] as const;

/**
 * The VARIANT_IDs an insert answer reports: a VARIANT_ID on `data` (or the answer), on each record of a `data` list,
 * or in a VARIANT_IDS / variants list. The answer seen so far (`data: { SUCCES }`) reports none. A MySQL `insertId`
 * is not read: for several sizes it names the first new row only.
 */
// CHANGED (new)
function insertedVariantIds(response: Record<string, unknown>): number[] {
  const collect = (value: unknown, depth: number): unknown[] => {
    if (depth > 3) return [];
    if (Array.isArray(value)) {
      return value.flatMap((entry) => (isRecord(entry) || Array.isArray(entry) ? collect(entry, depth + 1) : [entry]));
    }
    if (!isRecord(value)) return [];
    return [
      ...INSERTED_ID_KEYS.flatMap((key) => (value[key] === undefined || value[key] === null ? [] : [value[key]])),
      ...INSERTED_ID_LIST_KEYS.flatMap((key) => (value[key] === undefined ? [] : collect(value[key], depth + 1))),
    ];
  };
  const data = response['data'] ?? response['DATA'];
  const found = [...collect(data, 0), ...INSERTED_ID_KEYS.flatMap((key) => (response[key] == null ? [] : [response[key]]))];
  return [...new Set(found.flatMap((value) => positiveId(value) ?? []))];
}

function mapVariantInsertResponse(response: unknown): ProductVariantInsertResult {
  if (!isRecord(response)) {
    throw new Error('The product variant API returned an invalid response.');
  }

  const status = response['status'] ?? response['STATUS'];
  const message = response['message'] ?? response['MESSAGE'];
  const data = response['data'] ?? response['DATA'];
  const successValue = isRecord(data) ? data['SUCCES'] ?? data['SUCCESS'] : undefined;
  const statusIsSuccess =
    (typeof status === 'string' || typeof status === 'number') &&
    ['SUCCESS', 'OK', '200', '201'].includes(String(status).trim().toUpperCase());
  const dataIsFailure =
    successValue !== undefined &&
    (typeof successValue !== 'string' ||
      !['SUCCESS', 'SUCCES'].includes(successValue.trim().toUpperCase()));
  if (!statusIsSuccess || dataIsFailure || response['success'] === false || response['SUCCESS'] === false) {
    throw new Error(
      typeof message === 'string' && message.trim()
        ? message.trim()
        : 'The product variant could not be added.',
    );
  }

  return {
    message: typeof message === 'string' && message.trim() ? message.trim() : 'Product variant added successfully.',
    variantIds: insertedVariantIds(response),
  };
}

// CHANGED: takes its texts (the variant's update / delete keep theirs; the image calls name the image).
function mapVariantMutationResponse(
  response: unknown,
  texts: { invalid: string; failed: string; succeeded: string },
): string {
  if (!isRecord(response)) {
    throw new Error(texts.invalid);
  }
  const status = response['status'] ?? response['STATUS'];
  const message = response['message'] ?? response['MESSAGE'];
  const data = response['data'] ?? response['DATA'];
  const successValue = isRecord(data) ? data['SUCCES'] ?? data['SUCCESS'] : undefined;
  const normalizedStatus =
    typeof status === 'string' || typeof status === 'number'
      ? String(status).trim().toUpperCase()
      : '';
  const statusSucceeded =
    status === true ||
    status === 1 ||
    ['SUCCESS', 'OK', '200', '201', 'TRUE', '1'].includes(normalizedStatus);
  const successSucceeded =
    response['success'] === true ||
    response['SUCCESS'] === true ||
    response['success'] === 1 ||
    response['SUCCESS'] === 1 ||
    (typeof successValue === 'string' &&
      ['SUCCESS', 'SUCCES', 'TRUE', '1'].includes(successValue.trim().toUpperCase()));
  if (
    (!statusSucceeded && !successSucceeded) ||
    response['success'] === false ||
    response['SUCCESS'] === false ||
    (typeof status === 'string' && ['FAILURE', 'FAILED', 'ERROR'].includes(normalizedStatus))
  ) {
    throw new Error(typeof message === 'string' && message.trim() ? message.trim() : texts.failed);
  }
  return typeof message === 'string' && message.trim() ? message.trim() : texts.succeeded;
}

/** The texts of the variant's own update / delete answers (unchanged). */
function variantMutationTexts(action: 'updated' | 'deleted') {
  return {
    invalid: `The product variant API returned an invalid ${action} response.`,
    failed: `The product variant could not be ${action}.`,
    succeeded: `Product variant ${action} successfully.`,
  };
}

/** The texts of a variant image answer. */
// CHANGED (new)
function variantImageTexts(action: 'uploaded' | 'replaced' | 'deleted', subject: string) {
  return {
    invalid: 'The variant images API returned an invalid response.',
    failed: `${subject} could not be ${action}.`,
    succeeded: `${subject} ${subject.endsWith('images') ? 'were' : 'was'} ${action} successfully.`,
  };
}

/**
 * One product_variant/images/get entry as it is shown (see VariantImage), or null when it has neither an ID nor an
 * image to show. An entry with an ID but no usable image is kept (shown as a placeholder), so it can still be deleted.
 */
// CHANGED (new): the entry fields are not confirmed yet (no dev variant had images); the product IMAGES names
// (IMAGE_PATH / IMAGE_URL) are read first, then VARIANT_IMAGE / VARIANT_IMAGE_URL.
function mapVariantImage(entry: unknown): VariantImage | null {
  if (!isRecord(entry)) return null;
  const id = positiveId(firstValue(entry, ['VARIANT_IMAGE_ID', 'IMAGE_ID', 'ID'])) ?? null;
  const path = optionalTextValue(entry, ['IMAGE_PATH', 'VARIANT_IMAGE_PATH', 'VARIANT_IMAGE']);
  const url = optionalTextValue(entry, ['IMAGE_URL', 'VARIANT_IMAGE_URL', 'URL']);
  const source: ProductImageSource = isS3ImageKey(path)
    ? { imageKey: path }
    : /^https?:\/\//i.test(url)
      ? { imageUrl: url, ...(path ? { imagePath: path } : {}) }
      : /^\/?uploads\//i.test(path) ? { imagePath: path } : {};
  if (id === null && !source.imageKey && !source.imageUrl && !source.imagePath) return null;
  return { id, ...source };
}

/** product_variant/images/get -> the variant's images in the API's order ([] for `data: []` or none). */
// CHANGED (new)
function mapVariantImagesResponse(response: unknown): VariantImage[] {
  if (!isRecord(response)) throw new Error('The variant images API returned an invalid response.');
  const status = response['status'] ?? response['STATUS'];
  const message = response['message'] ?? response['MESSAGE'];
  if (
    (status !== undefined &&
      status !== true &&
      !(typeof status === 'string' && ['SUCCESS', 'OK', '200'].includes(status.trim().toUpperCase()))) ||
    response['success'] === false
  ) {
    throw new Error(
      typeof message === 'string' && message.trim() ? message.trim() : 'The variant images could not be loaded.',
    );
  }
  const data = response['data'] ?? response['DATA'];
  if (data === undefined || data === null) return [];
  if (!Array.isArray(data)) throw new Error('The variant images API returned an invalid image list.');
  const seen = new Set<string>();
  return data.flatMap((entry) => {
    const image = mapVariantImage(entry);
    const key = image && (image.id !== null ? `id:${image.id}` : image.imageKey ?? image.imageUrl ?? image.imagePath ?? '');
    if (!image || !key || seen.has(key)) return [];
    seen.add(key);
    return [image];
  });
}

/** Checks a product / variant / image ID before a request is sent. */
// CHANGED (new)
function assertPositiveId(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError(`${name} must be a positive safe integer.`);
}

@Injectable({ providedIn: 'root' })
export class ProductVariantService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly lookupRequests = new Map<ProductVariantLookup, Observable<ProductVariantLookupOption[]>>();
  loadLookup(lookup: ProductVariantLookup): Observable<ProductVariantLookupOption[]> {
    const cached = this.lookupRequests.get(lookup);
    if (cached) return cached;

    const definition = PRODUCT_VARIANT_LOOKUPS[lookup];
    const request = this.api
      .get<unknown>(definition.path, {
        [definition.idParameter]: -1,
        LIMIT: 10,
        OFFSET: 0,
      })
      .pipe(
        map((response) => mapVariantLookup(response, lookup, definition)),
        shareReplay({ bufferSize: 1, refCount: false }),
      );
    this.lookupRequests.set(lookup, request);
    return request;
  }

  /**
   * Drops a cached lookup list, so the next loadLookup asks the API again. Called after Admin Colour / Material / Size
   * Management added, changed or deleted a colour / material / size, so the variant form's lists show the change.
   */
  // CHANGED (new)
  invalidateLookup(lookup: ProductVariantLookup): void {
    this.lookupRequests.delete(lookup);
  }

  /**
   * One page of the Variant listing.
   * Admin (no `sellerId`): `product_variant/get?LIMIT=…&OFFSET=…`.
   * Seller: `product_variant/get?PRODUCT_ID=-1&VARIANT_ID=-1&SELLER_ID=<sellerId>&LIMIT=…&OFFSET=…`
   * (every product and variant of that seller only).
   */
  // CHANGED: optional sellerId for the Seller listing; the Admin request is unchanged.
  loadPage(page: number, limit: number, sellerId?: number): Observable<ProductVariantPage> {
    if (!Number.isSafeInteger(page) || page < 1) {
      throw new RangeError('Page must be a positive safe integer.');
    }


    if (!Number.isSafeInteger(limit) || limit < 1) {
      throw new RangeError('Page size must be a positive safe integer.');
    }
    const offset = (page - 1) * limit;
    if (!Number.isSafeInteger(offset)) {
      throw new RangeError('The requested page offset is outside the supported range.');
    }
    if (sellerId !== undefined && (!Number.isSafeInteger(sellerId) || sellerId <= 0)) {
      return throwError(() => new RangeError('Seller ID must be a positive safe integer.'));
    }

    return this.api
      .get<unknown>(API_ENDPOINTS.productVariants.get, {
        ...(sellerId !== undefined ? { PRODUCT_ID: -1, VARIANT_ID: -1, SELLER_ID: sellerId } : {}),
        LIMIT: limit,
        OFFSET: offset,
      })
      .pipe(map((response) => mapVariantPage(response, limit, offset)));
  }

  /**
   * Storefront Product View: every variant of one product
   * (`product_variant/get?PRODUCT_ID=<id>&VARIANT_ID=-1&LIMIT=10&OFFSET=…`).
   * Pages of 10 are requested until the API reports no next page, a page brings no new variant,
   * or MAX_PRODUCT_VARIANT_PAGES is reached. Variants are returned as mapped (all statuses);
   * the caller decides which ones to show.
   */
  // CHANGED (new): product-specific variant list for the Product View page.
  loadProductVariants(productId: number): Observable<ProductVariant[]> {
    if (!Number.isSafeInteger(productId) || productId <= 0) {
      return throwError(() => new RangeError('Product ID must be a positive safe integer.'));
    }

    return defer(() => {
      // Per subscription: guards against an API that ignores OFFSET and repeats the same rows.
      const seenIds = new Set<string>();
      const loadVariantPage = (pageIndex: number) => {
        const offset = pageIndex * PRODUCT_VARIANT_PAGE_SIZE;
        return this.api
          .get<unknown>(API_ENDPOINTS.productVariants.get, {
            PRODUCT_ID: productId,
            VARIANT_ID: -1,
            LIMIT: PRODUCT_VARIANT_PAGE_SIZE,
            OFFSET: offset,
          })
          .pipe(
            map((response) => {
              const page = mapVariantPage(response, PRODUCT_VARIANT_PAGE_SIZE, offset);
              const added = page.items.filter((variant) => !seenIds.has(variant.id));
              for (const variant of added) seenIds.add(variant.id);
              return { pageIndex, hasNext: page.hasNext, added };
            }),
          );
      };

      return loadVariantPage(0).pipe(
        expand(({ pageIndex, hasNext, added }) =>
          hasNext && added.length > 0 && pageIndex + 1 < MAX_PRODUCT_VARIANT_PAGES
            ? loadVariantPage(pageIndex + 1)
            : EMPTY,
        ),
        reduce((variants, { added }) => [...variants, ...added], [] as ProductVariant[]),
      );
    });
  }

  /**
   * POST product_variant/insert (JSON). With several SIZE IDs the backend creates one variant record per size.
   * Resolves to the API's message and the VARIANT_IDs it reports (see insertedVariantIds; none so far).
   */
  // CHANGED: resolves to the message and the created VARIANT_IDs (was the message only).
  insertVariant(payload: Omit<ProductVariantInsertPayload, 'CREATED_BY'>): Observable<ProductVariantInsertResult> {
    const createdBy = this.auth.userId();
    if (createdBy === undefined) {
      return throwError(() => new Error('A valid authenticated user ID is required to create a variant.'));
    }
    return this.api
      .post<unknown>(API_ENDPOINTS.productVariants.insert, { ...payload, CREATED_BY: createdBy })
      .pipe(map(mapVariantInsertResponse));
  }

  /**
   * The VARIANT_IDs one insert created, read back from the product's variants: one per requested size (the newest row
   * of that size), or one size-less row when no size was sent. `before` holds the product's VARIANT_IDs read just
   * before the insert; rows in it are never picked, so an older variant never receives the new images. A row with
   * the inserted VARIANT_NAME is preferred. Without `before` (that read failed) only rows with the name are picked.
   * A size with no new row is left out, so the result can be shorter than the sizes asked for.
   */
  // CHANGED (new): the insert answer reports no VARIANT_ID, and one ID never stands for several sizes.
  findCreatedVariantIds(
    productId: number,
    before: ReadonlySet<string> | null,
    variantName: string,
    sizeIds: readonly number[],
  ): Observable<number[]> {
    const name = variantName.trim().toLowerCase();
    return this.loadProductVariants(productId).pipe(
      map((variants) => {
        const created = variants.filter((variant) => !before?.has(variant.id) && positiveId(variant.id) !== undefined);
        const named = created.filter((variant) => variant.name.trim().toLowerCase() === name);
        const pool = named.length || !before ? named : created;
        const wanted: (number | null)[] = sizeIds.length ? [...new Set(sizeIds)] : [null];
        return wanted.flatMap((sizeId) => {
          const ids = pool.filter((variant) => variant.sizeId === sizeId).map((variant) => Number(variant.id));
          return ids.length ? [Math.max(...ids)] : [];
        });
      }),
    );
  }

  // CHANGED: sends UPDATED_BY (the logged-in user) as the API spec asks, instead of CREATED_BY; errors are returned
  // as an error notification (they used to be thrown).
  updateVariant(payload: Omit<ProductVariantUpdatePayload, 'UPDATED_BY'>): Observable<string> {
    try {
      assertPositiveId(payload.VARIANT_ID, 'Variant ID');
      assertPositiveId(payload.PRODUCT_ID, 'Product ID');
    } catch (error) {
      return throwError(() => error);
    }
    const updatedBy = this.auth.userId();
    if (updatedBy === undefined) {
      return throwError(() => new Error('A valid authenticated user ID is required to update a variant.'));
    }
    return this.api
      .put<unknown>(API_ENDPOINTS.productVariants.update, { ...payload, UPDATED_BY: updatedBy })
      .pipe(map((response) => mapVariantMutationResponse(response, variantMutationTexts('updated'))));
  }

  /** GET product_variant/images/get: the images of one variant (only that variant's, never the product's). */
  // CHANGED (new)
  loadVariantImages(productId: number, variantId: number): Observable<VariantImage[]> {
    try {
      assertPositiveId(productId, 'Product ID');
      assertPositiveId(variantId, 'Variant ID');
    } catch (error) {
      return throwError(() => error);
    }
    return this.api
      .get<unknown>(API_ENDPOINTS.productVariants.images.get, { PRODUCT_ID: productId, VARIANT_ID: variantId })
      .pipe(map(mapVariantImagesResponse));
  }

  /**
   * POST product_variant/images/insert as multipart/form-data: PRODUCT_ID, VARIANT_ID, then every file under the same
   * `images` key. The browser sets the multipart Content-Type. Call it once the variant exists (its VARIANT_ID).
   */
  // CHANGED (new)
  insertVariantImages(productId: number, variantId: number, files: readonly File[]): Observable<string> {
    try {
      assertPositiveId(productId, 'Product ID');
      assertPositiveId(variantId, 'Variant ID');
    } catch (error) {
      return throwError(() => error);
    }
    if (!files.length) return throwError(() => new RangeError('Select at least one variant image.'));
    const body = new FormData();
    body.append('PRODUCT_ID', String(productId));
    body.append('VARIANT_ID', String(variantId));
    for (const file of files) body.append('images', file, file.name);
    return this.api
      .post<unknown>(API_ENDPOINTS.productVariants.images.insert, body)
      .pipe(map((response) => mapVariantMutationResponse(response, variantImageTexts('uploaded', 'The variant images'))));
  }

  /** PUT product_variant/images/update as multipart/form-data: replaces one image (VARIANT_IMAGE_ID) with `file`. */
  // CHANGED (new)
  updateVariantImage(productId: number, variantId: number, variantImageId: number, file: File): Observable<string> {
    try {
      assertPositiveId(productId, 'Product ID');
      assertPositiveId(variantId, 'Variant ID');
      assertPositiveId(variantImageId, 'Variant image ID');
    } catch (error) {
      return throwError(() => error);
    }
    const body = new FormData();
    body.append('PRODUCT_ID', String(productId));
    body.append('VARIANT_ID', String(variantId));
    body.append('VARIANT_IMAGE_ID', String(variantImageId));
    body.append('images', file, file.name);
    return this.api
      .put<unknown>(API_ENDPOINTS.productVariants.images.update, body)
      .pipe(map((response) => mapVariantMutationResponse(response, variantImageTexts('replaced', 'The variant image'))));
  }

  /** DELETE product_variant/images/delete `{ PRODUCT_ID, VARIANT_ID, VARIANT_IMAGE_ID }`: one image, not the variant. */
  // CHANGED (new)
  deleteVariantImage(productId: number, variantId: number, variantImageId: number): Observable<string> {
    try {
      assertPositiveId(productId, 'Product ID');
      assertPositiveId(variantId, 'Variant ID');
      assertPositiveId(variantImageId, 'Variant image ID');
    } catch (error) {
      return throwError(() => error);
    }
    return this.api
      .delete<unknown>(API_ENDPOINTS.productVariants.images.delete, {
        PRODUCT_ID: productId,
        VARIANT_ID: variantId,
        VARIANT_IMAGE_ID: variantImageId,
      })
      .pipe(map((response) => mapVariantMutationResponse(response, variantImageTexts('deleted', 'The variant image'))));
  }

  deleteVariant(payload: ProductVariantDeletePayload): Observable<string> {
    if (!Number.isSafeInteger(payload.VARIANT_ID) || payload.VARIANT_ID <= 0) {
      throw new RangeError('Variant ID must be a positive safe integer.');
    }
    if (!Number.isSafeInteger(payload.PRODUCT_ID) || payload.PRODUCT_ID <= 0) {
      throw new RangeError('Product ID must be a positive safe integer.');
    }
    return this.api
      .delete<unknown>(API_ENDPOINTS.productVariants.delete, payload)
      .pipe(map((response) => mapVariantMutationResponse(response, variantMutationTexts('deleted'))));
  }

  getErrorMessage(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      const body = error.error;
      if (isRecord(body)) {
        const message = body['message'] ?? body['MESSAGE'];
        if (typeof message === 'string' && message.trim()) return message.trim();
      }
      return error.status
        ? `The product variants request failed (HTTP ${error.status}).`
        : 'The product variants request failed. Check your connection and try again.';
    }
    return error instanceof Error ? error.message : 'The product variants request failed. Please try again.';
  }
}
