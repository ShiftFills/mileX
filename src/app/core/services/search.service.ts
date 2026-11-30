import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, catchError, map, of, tap, throwError } from 'rxjs';
import { API_ENDPOINTS } from '../constants/api-endpoints';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';
import { ProductImageSource } from './product-image-display.service';
import { isS3ImageKey } from './s3-image.service';

// CHANGED (new): the global search (GET search?search=…), shared by the storefront header, Product Listing and the
// Admin / Seller listing screens.
// CHANGED: no LIMIT / OFFSET. The API ignores them: every request answers the same records (at most 10 per module),
// so pages 2, 3… repeated page 1. One request now holds every result of a text.

/** The modules of GET search's `data`, in the API's order. */
// CHANGED (new)
export const GLOBAL_SEARCH_MODULES = [
  'PRODUCTS', 'VARIANTS', 'ORDERS', 'SELLERS', 'CUSTOMERS', 'CATEGORIES', 'BRANDS', 'RETURNS', 'REFUNDS', 'SHIPMENTS',
] as const;
export type SearchModule = (typeof GLOBAL_SEARCH_MODULES)[number];

/** GET search's query: the text, trimmed (never empty). */
// CHANGED (new)
export interface GlobalSearchQuery {
  search: string;
}

/**
 * One row of a module as the API sends it. Every module has MODULE, RECORD_ID (the record's own ID in its module:
 * PRODUCT_ID, CATEGORY_ID, BRAND_ID, ORDER_ID, RETURN_ID, SELLER_ID…) and TITLE (its name or number); PRODUCTS add
 * SKU, IMAGE, SELLING_PRICE, BRAND_NAME, CATEGORY_NAME and SELLER_ID, VARIANTS SKU, BARCODE, PRODUCT_ID and IMAGE.
 */
// CHANGED (new)
export interface GlobalSearchRow {
  MODULE?: string;
  RECORD_ID?: number | string;
  TITLE?: string | number;
  SKU?: string | null;
  BARCODE?: string | null;
  IMAGE?: string | null;
  SELLING_PRICE?: number | string | null;
  BRAND_NAME?: string | null;
  CATEGORY_NAME?: string | null;
  SELLER_ID?: number | string | null;
  PRODUCT_ID?: number | string | null;
}

/**
 * GET search's answer: `{ status: "SUCCESS", message, search, userType, data: { PRODUCTS: [...], VARIANTS: [...], … } }`
 * (userType is GUEST without an access token). `data` may also be one list whose rows name their MODULE.
 */
// CHANGED (new)
export interface GlobalSearchResponse {
  status?: string | boolean | number;
  message?: string;
  search?: string;
  userType?: string;
  data?: Partial<Record<SearchModule, GlobalSearchRow[]>> | GlobalSearchRow[] | null;
}

/**
 * One record of the global search, whatever its module: `{ MODULE, RECORD_ID, TITLE, SKU, IMAGE, SELLING_PRICE,
 * BRAND_NAME, CATEGORY_NAME, SELLER_ID }` (fields a module does not have are left out). IMAGE is read like a
 * product's PRODUCT_IMAGE (an S3 key, a legacy path or a URL).
 */
export interface SearchRecord extends ProductImageSource {
  /** MODULE, e.g. "PRODUCTS" (else the DATA list the record came in). */
  module: string;
  /** RECORD_ID: the record's ID in its module (for PRODUCTS, the product's ID). */
  id: number;
  /** TITLE. */
  title: string;
  sku?: string;
  brandName?: string;
  categoryName?: string;
  /** SELLING_PRICE; null when the record has none. */
  price: number | null;
  /** PRODUCT_ID, when a record names its product (e.g. a product variant). */
  productId?: number;
}

/** The records one module returned for a search. */
// CHANGED: no hasMore (the API has no paging).
export interface SearchModuleResults {
  module: string;
  records: SearchRecord[];
}

/** Every result of a search text. */
// CHANGED: was SearchResultsPage (one LIMIT / OFFSET page); no nextOffset.
export interface SearchResults {
  /** Modules that returned records, in the API's order. */
  modules: SearchModuleResults[];
}

/** Shorter search text is not sent by the header suggestions (one letter matches too much to be useful there). */
export const MIN_SEARCH_LENGTH = 2;

/** How long an answer is reused for the same text (and the same signed-in user), and how many are kept. */
const CACHE_TTL_MS = 60_000;
const MAX_CACHED_SEARCHES = 30;
const SUCCESS_STATUSES = ['SUCCESS', 'OK', '200', '201', 'TRUE'];
/** A FAILED answer that only says nothing matched, e.g. "No records found": an empty result, not an error. */
const NO_RESULTS_MESSAGE = /\bno\b.*\b(found|available|match(es|ing)?)\b/i;
const NO_RESULTS: SearchResults = { modules: [] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function numberValue(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function positiveId(value: unknown): number | null {
  const id = numberValue(value);
  return id !== null && Number.isSafeInteger(id) && id > 0 ? id : null;
}

function isSuccessStatus(status: unknown): boolean {
  return (
    status === undefined ||
    status === true ||
    status === 1 ||
    status === 200 ||
    (typeof status === 'string' && SUCCESS_STATUSES.includes(status.trim().toUpperCase()))
  );
}

/** IMAGE as an image source: an S3 key, an absolute URL, or a legacy path served from /uploads. */
function imageSource(image: string): ProductImageSource {
  if (!image) return {};
  if (isS3ImageKey(image)) return { imageKey: image };
  return /^https?:\/\//i.test(image) ? { imageUrl: image } : { imagePath: image };
}

/** One row as a record of `module`; null without a positive RECORD_ID and a TITLE. */
function mapSearchRecord(value: unknown, module: string): SearchRecord | null {
  if (!isRecord(value)) return null;
  const id = positiveId(value['RECORD_ID']);
  const title = text(value['TITLE']);
  if (id === null || !title) return null;

  const sku = text(value['SKU']);
  const brandName = text(value['BRAND_NAME']);
  const categoryName = text(value['CATEGORY_NAME']);
  const price = numberValue(value['SELLING_PRICE']);
  const productId = positiveId(value['PRODUCT_ID']);
  return {
    module: text(value['MODULE']).toUpperCase() || module,
    id,
    title,
    ...(sku ? { sku } : {}),
    ...(brandName ? { brandName } : {}),
    ...(categoryName ? { categoryName } : {}),
    price: price !== null && price >= 0 ? price : null,
    ...(productId !== null ? { productId } : {}),
    ...imageSource(text(value['IMAGE'])),
  };
}

/**
 * The rows of each module: DATA as `{ PRODUCTS: [...], VARIANTS: [...], ... }` (the API's shape), or one list whose
 * rows say their MODULE.
 */
function moduleRows(data: unknown): Map<string, unknown[]> {
  const modules = new Map<string, unknown[]>();
  if (isRecord(data)) {
    for (const [key, rows] of Object.entries(data)) {
      if (Array.isArray(rows)) modules.set(key.trim().toUpperCase(), rows);
    }
  } else if (Array.isArray(data)) {
    for (const row of data) {
      const module = isRecord(row) ? text(row['MODULE']).toUpperCase() : '';
      if (module) modules.set(module, [...(modules.get(module) ?? []), row]);
    }
  }
  return modules;
}

/**
 * A search response: `{ status, message, search, userType, data: { PRODUCTS: [...], ... } }`. A FAILED status is an
 * error with the API's message, unless the message only says nothing matched. A record listed twice in a module is
 * kept once; modules without records are left out.
 */
// CHANGED: no LIMIT / OFFSET (no hasMore, no nextOffset).
function mapSearchResponse(response: unknown): SearchResults {
  if (!isRecord(response)) throw new Error('The search API returned an invalid response.');
  const message = text(response['message'] ?? response['MESSAGE']);
  if (!isSuccessStatus(response['status'] ?? response['STATUS'])) {
    if (NO_RESULTS_MESSAGE.test(message)) return NO_RESULTS;
    throw new Error(message || 'Search failed.');
  }

  const modules: SearchModuleResults[] = [];
  for (const [module, rows] of moduleRows(response['data'] ?? response['DATA'])) {
    const seen = new Set<number>();
    const records = rows.flatMap((row) => {
      const record = mapSearchRecord(row, module);
      if (!record || seen.has(record.id)) return [];
      seen.add(record.id);
      return [record];
    });
    if (records.length) modules.push({ module, records });
  }
  return { modules };
}

/** A 404 whose body is the API's envelope (not Express's "Cannot GET" page): the API's way of saying "no results". */
function isNoResultsError(error: unknown): boolean {
  return error instanceof HttpErrorResponse && error.status === 404 && isRecord(error.error);
}

/** The records one module found (none when it found nothing), e.g. PRODUCTS on Product Listing. */
// CHANGED (new)
export function moduleRecords(results: SearchResults, module: SearchModule): SearchRecord[] {
  return results.modules.find((candidate) => candidate.module === module)?.records ?? [];
}

/** The RECORD_IDs one module found, in the API's order (e.g. CATEGORIES: CATEGORY_IDs). */
// CHANGED (new)
export function moduleRecordIds(results: SearchResults, module: SearchModule): number[] {
  return moduleRecords(results, module).map((record) => record.id);
}

/**
 * The global search (guests included: the API answers without an access token, with the records a guest may see).
 * One request per text holds every result; each screen keeps the module it lists (moduleRecords / moduleRecordIds).
 */
@Injectable({ providedIn: 'root' })
export class SearchService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  /** Recent answers by user and text (oldest first), so going back to a text sends no new request. */
  private readonly cache = new Map<string, { results: SearchResults; expires: number }>();

  /**
   * GET search?search=<text> (trimmed). The same text within a minute (for the same signed-in user or guest) is
   * answered from memory, so every screen and the header share one request per text; failures are not kept. An empty
   * text fails without a request.
   */
  // CHANGED: no LIMIT / OFFSET (see the top of this file).
  search(term: string): Observable<SearchResults> {
    const search = term.trim();
    if (!search) return throwError(() => new RangeError('A search text is required.'));

    // The answer depends on who asks (the API reads the access token), so a guest's results are not reused after login.
    const key = JSON.stringify([this.auth.user()?.id ?? '', search]);
    const cached = this.cache.get(key);
    if (cached && cached.expires > Date.now()) return of(cached.results);
    this.cache.delete(key);

    const query: GlobalSearchQuery = { search };
    return this.api.get<GlobalSearchResponse>(API_ENDPOINTS.search.get, { ...query }).pipe(
      map(mapSearchResponse),
      catchError((error: unknown) => (isNoResultsError(error) ? of(NO_RESULTS) : throwError(() => error))),
      tap((results) => this.remember(key, results)),
    );
  }

  /** Forgets every kept answer (e.g. after a record was added, renamed or deleted, so a search sees the change). */
  // CHANGED (new)
  clearCache(): void {
    this.cache.clear();
  }

  private remember(key: string, results: SearchResults): void {
    this.cache.set(key, { results, expires: Date.now() + CACHE_TTL_MS });
    while (this.cache.size > MAX_CACHED_SEARCHES) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }
}
