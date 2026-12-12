import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { EMPTY, Observable, defer, expand, map, reduce, shareReplay, throwError } from 'rxjs';
import { API_ENDPOINTS } from '@core/constants/api-endpoints';
import { ApiService } from '@core/services/api.service';
import { AuthService } from '@core/services/auth.service';
import type { ProductImageSource } from '@core/services/product-image-display.service';
import { isS3ImageKey } from '@core/services/s3-image.service';
import { uploadsUrl } from '@shared/utils/product-image-url';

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
  /** Present when product_variant/get returns IMAGES; undefined for older get responses. */
  images?: VariantImage[];
  /** Present when product_variant/get returns VIDEOS; undefined for older get responses. */
  videos?: VariantVideo[];
}

export interface ProductVariantPage {
  items: ProductVariant[];
  total?: number;
  hasNext: boolean;
}

// Insert text fields of the confirmed multipart contract. Media keys are suffixed with the matching SIZE ID.
export interface ProductVariantInsertPayload {
  VARIANT_NAME: string;
  BARCODE: string | null;
  SIZE?: number[];
  COLOR?: number;
  MATERIAL?: number;
  WEIGHT: number | null;
  PRICE: number;
  STOCK_QUANTITY: number;
  PRODUCT_ID: number;
  // CHANGED: optional. A Seller login sends its own SELLER_ID and the SELLER_NAME; an Admin login sends neither field
  // (left out, never null or empty).
  SELLER_ID?: number;
  SELLER_NAME?: string;
}

/**
 * The fields of a product_variant/update that ADDS videos to a variant just created by Add Variant: the update's
 * fields, with SELLER_ID / SELLER_NAME left out for an Admin login, as in its insert.
 */
// CHANGED (new)
export type VariantVideosAddPayload = Omit<ProductVariantUpdatePayload, 'UPDATED_BY' | 'SELLER_ID' | 'SELLER_NAME'> &
  Pick<ProductVariantInsertPayload, 'SELLER_ID' | 'SELLER_NAME'>;

// CHANGED: the update body of the API spec. SIZE / COLOR / MATERIAL carry lookup IDs (the text is sent only when no
// lookup option matches); UPDATED_BY replaces CREATED_BY. Multipart updates can append media while preserving IDs.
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
 * One EXISTING variant image or video that the user chose to replace: the record's own ID (VARIANT_IMAGE_ID or
 * VARIANT_VIDEO_ID, never a new one) and the file that takes its place. Replacement only: nothing here adds media.
 */
export interface VariantMediaReplacement {
  id: number;
  file: File;
}

/** The replacements queued in the Edit Variant dialog, sent together by `replaceVariantMedia` on Submit. */
export interface VariantMediaReplacements {
  images: readonly VariantMediaReplacement[];
  videos: readonly VariantMediaReplacement[];
}

/**
 * product_variant/update's answer to a replacement: its message and how many images / videos the server says it
 * updated (`updated_images` / `updated_videos`; null when the answer carries no count). `added_images` and
 * `added_videos` are deliberately not read: they list newly created records, never the replaced ones.
 */
export interface ProductVariantUpdateResult {
  message: string;
  updatedImages: number | null;
  updatedVideos: number | null;
}

/**
 * product_variant/insert's answer: message, generated IDs, and each returned record's stored image/video paths.
 */
// CHANGED (new)
export interface ProductVariantInsertResult {
  message: string;
  variantIds: number[];
  mediaByVariant: { variantId: number; imagePaths: string[]; videoPaths: string[] }[];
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

export interface VariantVideo {
  id: number | null;
  path: string;
  url: string | null;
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

function variantVideoUrl(path: string, rawUrl: string): string | null {
  if (/^https?:\/\//i.test(rawUrl)) return rawUrl;
  if (/^https?:\/\//i.test(path)) return path;
  if (!path.trim()) return null;
  const uploadPath = path.startsWith('/') ? path : `/uploads/${path.replace(/^uploads\//i, '')}`;
  return uploadsUrl(uploadPath);
}

function mapVariantVideo(entry: unknown): VariantVideo | null {
  if (!isRecord(entry)) return null;
  const id = positiveId(firstValue(entry, ['VARIANT_VIDEO_ID', 'VIDEO_ID', 'ID'])) ?? null;
  const path = optionalTextValue(entry, ['VIDEO_PATH', 'VARIANT_VIDEO_PATH']);
  const url = variantVideoUrl(path, optionalTextValue(entry, ['VIDEO_URL', 'URL']));
  return id === null && !path && !url ? null : { id, path, url };
}

function mapVariantImages(value: unknown): VariantImage[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>();
  return value.flatMap((entry) => {
    const image = mapVariantImage(entry);
    const key = image && (image.id !== null ? `id:${image.id}` : image.imageKey ?? image.imageUrl ?? image.imagePath ?? '');
    if (!image || !key || seen.has(key)) return [];
    seen.add(key);
    return [image];
  });
}

function mapVariantVideos(value: unknown): VariantVideo[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>();
  return value.flatMap((entry) => {
    const video = mapVariantVideo(entry);
    const key = video && (video.id !== null ? `id:${video.id}` : video.url ?? video.path);
    if (!video || !key || seen.has(key)) return [];
    seen.add(key);
    return [video];
  });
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

  const variantImage = textValue(value, ['VARIANT_IMAGE'], '');
  return {
    id: String(rawId),
    productId: numericValue(value, ['PRODUCT_ID']) ?? null,
    name,
    // Use only the variant's own image field. Generic IMAGE_URL fields can be joined product/other media.
    imageUrl: variantImage,
    imagePath: variantImage,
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
    images: mapVariantImages(value['IMAGES']),
    videos: mapVariantVideos(value['VIDEOS']),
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
 * or in a VARIANT_IDS / variants list. A MySQL `insertId` is not read: for several sizes it names only the first row.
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
  const statusIsSuccess = response['success'] === true ||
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
    mediaByVariant: Array.isArray(data) ? data.flatMap((entry) => {
      if (!isRecord(entry)) return [];
      const variantId = positiveId(entry['VARIANT_ID']);
      if (variantId === undefined) return [];
      const paths = (key: 'IMAGES' | 'VIDEOS', pathKey: 'IMAGE_PATH' | 'VIDEO_PATH') =>
        Array.isArray(entry[key]) ? (entry[key] as unknown[]).flatMap((media) =>
          isRecord(media) && typeof media[pathKey] === 'string' ? [media[pathKey] as string] : [],
        ) : [];
      return [{ variantId, imagePaths: paths('IMAGES', 'IMAGE_PATH'), videoPaths: paths('VIDEOS', 'VIDEO_PATH') }];
    }) : [],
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

/** A whole-number count (0 or more) from a response field, else null. */
function countValue(record: Record<string, unknown>, key: string): number | null {
  const value = record[key];
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/**
 * product_variant/update's answer to a replacement: `{ success, message, data: { VARIANT_ID, updated_images,
 * updated_videos, added_images, added_videos } }`. Success and the message are read as for every variant mutation;
 * only the `updated_*` counts are kept.
 */
function mapVariantUpdateResponse(response: unknown): ProductVariantUpdateResult {
  const message = mapVariantMutationResponse(response, variantMutationTexts('updated'));
  const data = isRecord(response) ? response['data'] ?? response['DATA'] : undefined;
  return {
    message,
    updatedImages: isRecord(data) ? countValue(data, 'updated_images') : null,
    updatedVideos: isRecord(data) ? countValue(data, 'updated_videos') : null,
  };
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
    : /^https?:\/\//i.test(url || path)
      ? { imageUrl: url || path, ...(path && path !== url ? { imagePath: path } : {}) }
      : /^\/?uploads\//i.test(path) || path.startsWith('/') ? { imagePath: path } : {};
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
              const newVariants = page.items.filter((variant) => !seenIds.has(variant.id));
              for (const variant of newVariants) seenIds.add(variant.id);
              // The endpoint is requested for one product, but ignore any explicitly foreign rows if it returns them.
              const added = newVariants.filter((variant) => variant.productId === productId);
              return { pageIndex, hasNext: page.hasNext, hasNew: newVariants.length > 0, added };
            }),
          );
      };

      return loadVariantPage(0).pipe(
        expand(({ pageIndex, hasNext, hasNew }) =>
          hasNext && hasNew && pageIndex + 1 < MAX_PRODUCT_VARIANT_PAGES
            ? loadVariantPage(pageIndex + 1)
            : EMPTY,
        ),
        reduce((variants, { added }) => [...variants, ...added], [] as ProductVariant[]),
      );
    });
  }

  /**
   * POST product_variant/insert as multipart/form-data. The backend matches each `images_<SIZE_ID>` and
   * `videos_<SIZE_ID>` file part to a requested SIZE. The same selected files are included once for each requested
   * size so every created variant receives its own media; the browser supplies the multipart Content-Type boundary.
   */
  // CHANGED: resolves to the message and the created VARIANT_IDs (was the message only).
  insertVariant(
    payload: ProductVariantInsertPayload,
    images: readonly File[] = [],
    videos: readonly File[] = [],
  ): Observable<ProductVariantInsertResult> {
    const createdBy = this.auth.userId();
    if (createdBy === undefined) {
      return throwError(() => new Error('A valid authenticated user ID is required to create a variant.'));
    }
    if ((images.length || videos.length) && !payload.SIZE?.length) {
      return throwError(() => new Error('Variant media must be associated with at least one requested SIZE.'));
    }
    if (!payload.SIZE?.length) {
      return this.api
        .post<unknown>(API_ENDPOINTS.productVariants.insert, { ...payload, CREATED_BY: createdBy })
        .pipe(map(mapVariantInsertResponse));
    }
    const body = new FormData();
    body.append('PRODUCT_ID', String(payload.PRODUCT_ID));
    body.append('CREATED_BY', String(createdBy));
    body.append('VARIANT_NAME', payload.VARIANT_NAME);
    body.append('BARCODE', payload.BARCODE ?? '');
    if (payload.SIZE?.length) body.append('SIZE', JSON.stringify(payload.SIZE));
    if (payload.COLOR !== undefined) body.append('COLOR', String(payload.COLOR));
    if (payload.MATERIAL !== undefined) body.append('MATERIAL', String(payload.MATERIAL));
    body.append('WEIGHT', payload.WEIGHT === null ? '' : String(payload.WEIGHT));
    body.append('PRICE', String(payload.PRICE));
    body.append('STOCK_QUANTITY', String(payload.STOCK_QUANTITY));
    // CHANGED: only when given (a Seller login); an Admin's insert has neither field.
    if (payload.SELLER_ID !== undefined) body.append('SELLER_ID', String(payload.SELLER_ID));
    if (payload.SELLER_NAME !== undefined) body.append('SELLER_NAME', payload.SELLER_NAME);
    // Media parts must use a suffix that matches a requested SIZE ID; a fixed `_1` fails for every other size.
    const mediaSizes = [...new Set(payload.SIZE ?? [])];
    for (const sizeId of mediaSizes) {
      for (const file of images) body.append(`images_${sizeId}`, file, file.name);
      for (const file of videos) body.append(`videos_${sizeId}`, file, file.name);
    }
    return this.api
      .post<unknown>(API_ENDPOINTS.productVariants.insert, body)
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

  // Multipart form-data is used only when media is added. Existing image IDs are sent unchanged so those files survive;
  // with no media changes the established JSON update request is retained.
  updateVariant(
    payload: Omit<ProductVariantUpdatePayload, 'UPDATED_BY'>,
    media?: { images?: readonly File[]; videos?: readonly File[]; imageIds?: readonly number[] },
  ): Observable<string> {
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
    const images = media?.images ?? [];
    const videos = media?.videos ?? [];
    const body: ProductVariantUpdatePayload | FormData = images.length || videos.length
      ? this.variantUpdateFormData(payload, updatedBy, images, videos, media?.imageIds ?? [])
      : { ...payload, UPDATED_BY: updatedBy };
    return this.api
      .put<unknown>(API_ENDPOINTS.productVariants.update, body)
      .pipe(map((response) => mapVariantMutationResponse(response, variantMutationTexts('updated'))));
  }

  /**
   * PUT product_variant/update to REPLACE existing images and videos (replacement only: it never adds media).
   * Meant to be called once, from Update Variant's Submit, with every replacement the user queued.
   *
   * The multipart mapping is the one confirmed with the backend developer (see `appendReplacementMedia`). The request
   * also carries the variant's text fields, so it saves the details too. The existing `updateVariant` is unchanged.
   */
  replaceVariantMedia(
    payload: Omit<ProductVariantUpdatePayload, 'UPDATED_BY'>,
    replacements: VariantMediaReplacements,
  ): Observable<ProductVariantUpdateResult> {
    let body: FormData;
    try {
      assertPositiveId(payload.VARIANT_ID, 'Variant ID');
      assertPositiveId(payload.PRODUCT_ID, 'Product ID');
      const updatedBy = this.auth.userId();
      if (updatedBy === undefined) {
        throw new Error('A valid authenticated user ID is required to update a variant.');
      }
      this.assertValidReplacements(replacements);
      body = new FormData();
      this.appendVariantUpdateFields(body, payload, updatedBy);
      this.appendReplacementMedia(body, replacements);
    } catch (error) {
      return throwError(() => error);
    }
    const sent = { images: replacements.images.length, videos: replacements.videos.length };
    return this.api.put<unknown>(API_ENDPOINTS.productVariants.update, body).pipe(
      map((response) => {
        const result = mapVariantUpdateResponse(response);
        // The server's own counts must match what was sent, so a partial replacement is never reported as success.
        if (
          (result.updatedImages !== null && result.updatedImages !== sent.images) ||
          (result.updatedVideos !== null && result.updatedVideos !== sent.videos)
        ) {
          throw new Error(
            `The server replaced ${result.updatedImages ?? 0} of ${sent.images} images and ` +
            `${result.updatedVideos ?? 0} of ${sent.videos} videos.`,
          );
        }
        return result;
      }),
    );
  }

  /** At least one replacement; every ID a positive whole number, once per kind; every file a different File. */
  private assertValidReplacements(replacements: VariantMediaReplacements): void {
    const groups: [string, readonly VariantMediaReplacement[]][] = [
      ['image', replacements.images],
      ['video', replacements.videos],
    ];
    if (!groups.some(([, entries]) => entries.length)) {
      throw new RangeError('Select at least one existing image or video to replace.');
    }
    const files = new Set<File>();
    for (const [kind, entries] of groups) {
      const ids = new Set<number>();
      for (const entry of entries) {
        assertPositiveId(entry.id, `Variant ${kind} ID`);
        if (ids.has(entry.id)) throw new RangeError(`Variant ${kind} ${entry.id} has more than one replacement.`);
        if (files.has(entry.file)) throw new RangeError('The same file cannot replace more than one record.');
        ids.add(entry.id);
        files.add(entry.file);
      }
    }
  }

  /**
   * The ONE place that writes replacement files and record IDs into the multipart body, as confirmed with the backend
   * developer: `IMAGE_IDS` is ONE field holding a JSON array (e.g. "[8,9]") of only the VARIANT_IMAGE_IDs being
   * replaced, and the files go under the repeated `images` key in the same order (the Nth file replaces the Nth ID).
   * Videos work the same way with `VIDEO_IDS` and `videos`. Each file is sent in exactly one field, and
   * `new_images` / `new_videos` (which ADD media) are never sent. A kind with no replacement sends neither field,
   * so every other existing image and video stays unchanged.
   */
  private appendReplacementMedia(body: FormData, replacements: VariantMediaReplacements): void {
    if (replacements.images.length) {
      body.append('IMAGE_IDS', JSON.stringify(replacements.images.map(({ id }) => id)));
      for (const { file } of replacements.images) body.append('images', file, file.name);
    }
    if (replacements.videos.length) {
      body.append('VIDEO_IDS', JSON.stringify(replacements.videos.map(({ id }) => id)));
      for (const { file } of replacements.videos) body.append('videos', file, file.name);
    }
  }

  /**
   * Adds videos to a variant that exists: PUT product_variant/update as multipart with the variant's fields and every
   * file under the repeated `new_videos` key, the update's field that ADDS media (`videos` with VIDEO_IDS replaces, see
   * appendReplacementMedia). For a variant created without a size: the insert keys its media parts by SIZE_ID
   * (`videos_<SIZE_ID>`), so it cannot take them. When the answer lists `added_videos`, their number must match.
   */
  // CHANGED (new): a size is optional for videos too (the page refused videos without a size).
  addVariantVideos(payload: VariantVideosAddPayload, videos: readonly File[]): Observable<string> {
    let body: FormData;
    try {
      assertPositiveId(payload.VARIANT_ID, 'Variant ID');
      assertPositiveId(payload.PRODUCT_ID, 'Product ID');
      const updatedBy = this.auth.userId();
      if (updatedBy === undefined) {
        throw new Error('A valid authenticated user ID is required to update a variant.');
      }
      if (!videos.length) throw new RangeError('Select at least one variant video.');
      body = new FormData();
      this.appendVariantUpdateFields(body, payload, updatedBy);
      for (const file of videos) body.append('new_videos', file, file.name);
    } catch (error) {
      return throwError(() => error);
    }
    return this.api.put<unknown>(API_ENDPOINTS.productVariants.update, body).pipe(
      map((response) => {
        const message = mapVariantMutationResponse(response, variantMutationTexts('updated'));
        const data = isRecord(response) ? response['data'] ?? response['DATA'] : undefined;
        const added = isRecord(data) && Array.isArray(data['added_videos']) ? data['added_videos'].length : null;
        if (added !== null && added !== videos.length) {
          throw new Error(`The server added ${added} of ${videos.length} videos.`);
        }
        return message;
      }),
    );
  }

  /** The variant's text fields, in the order the update request has always sent them (PRODUCT_ID … UPDATED_BY). */
  // CHANGED: also takes Add Variant's video update, whose SELLER_ID / SELLER_NAME an Admin login leaves out (an Edit
  // Variant update always has both, so it is sent as before).
  private appendVariantUpdateFields(
    body: FormData,
    payload: VariantVideosAddPayload,
    updatedBy: number,
  ): void {
    body.append('PRODUCT_ID', String(payload.PRODUCT_ID));
    body.append('VARIANT_ID', String(payload.VARIANT_ID));
    body.append('VARIANT_NAME', payload.VARIANT_NAME);
    body.append('BARCODE', payload.BARCODE ?? '');
    if (payload.SIZE !== undefined) body.append('SIZE', String(payload.SIZE));
    if (payload.COLOR !== undefined) body.append('COLOR', String(payload.COLOR));
    if (payload.MATERIAL !== undefined) body.append('MATERIAL', String(payload.MATERIAL));
    body.append('WEIGHT', payload.WEIGHT === null ? '' : String(payload.WEIGHT));
    body.append('PRICE', String(payload.PRICE));
    body.append('STOCK_QUANTITY', String(payload.STOCK_QUANTITY));
    body.append('VARIANT_IMAGE', payload.VARIANT_IMAGE ?? '');
    if (payload.SELLER_ID !== undefined) body.append('SELLER_ID', String(payload.SELLER_ID));
    if (payload.SELLER_NAME !== undefined) body.append('SELLER_NAME', payload.SELLER_NAME);
    body.append('STATUS', payload.STATUS);
    body.append('UPDATED_BY', String(updatedBy));
  }

  private variantUpdateFormData(
    payload: Omit<ProductVariantUpdatePayload, 'UPDATED_BY'>,
    updatedBy: number,
    images: readonly File[],
    videos: readonly File[],
    imageIds: readonly number[],
  ): FormData {
    const body = new FormData();
    this.appendVariantUpdateFields(body, payload, updatedBy);
    body.append('IMAGE_IDS', JSON.stringify(imageIds));
    for (const file of images) body.append('images', file, file.name);
    for (const file of videos) body.append('videos', file, file.name);
    return body;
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

  /** PUT product_variant/images/update as multipart/form-data: replaces one image (VARIANT_IMAGE_ID) with `file`.
   * Kept separate from updateVariant so replacing an image never mutates variant details.
   */
  // CHANGED (new)
  replaceVariantImage(productId: number, variantId: number, variantImageId: number, file: File): Observable<string> {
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
