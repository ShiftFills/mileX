import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, catchError, map, of, tap, throwError } from 'rxjs';
import { API_ENDPOINTS } from '../constants/api-endpoints';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';
import { ProductImageSource } from './product-image-display.service';
import { isS3ImageKey } from './s3-image.service';

// CHANGED (new): the global search of the storefront header (GET search?search=…&LIMIT=…&OFFSET=…).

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

/** The records one module returned for a request. */
export interface SearchModuleResults {
  module: string;
  records: SearchRecord[];
  /** The module returned a full page (LIMIT rows), so the next OFFSET may have more. */
  hasMore: boolean;
}

/** One page of the global search. */
export interface SearchResultsPage {
  /** Modules that returned records, in the API's order. */
  modules: SearchModuleResults[];
  /** OFFSET of the next page: this OFFSET plus LIMIT. */
  nextOffset: number;
}

/** Records per module and request (LIMIT). */
export const SEARCH_PAGE_SIZE = 10;
/** Shorter search text is not sent (one letter matches too much to be useful). */
export const MIN_SEARCH_LENGTH = 2;

/** How long an answer is reused for the same text (and the same signed-in user), and how many are kept. */
const CACHE_TTL_MS = 60_000;
const MAX_CACHED_SEARCHES = 30;
const SUCCESS_STATUSES = ['SUCCESS', 'OK', '200', '201', 'TRUE'];
/** A FAILED answer that only says nothing matched, e.g. "No records found": an empty result, not an error. */
const NO_RESULTS_MESSAGE = /\bno\b.*\b(found|available|match(es|ing)?)\b/i;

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
function mapSearchResponse(response: unknown, limit: number, offset: number): SearchResultsPage {
  if (!isRecord(response)) throw new Error('The search API returned an invalid response.');
  const nextOffset = offset + limit;
  const message = text(response['message'] ?? response['MESSAGE']);
  if (!isSuccessStatus(response['status'] ?? response['STATUS'])) {
    if (NO_RESULTS_MESSAGE.test(message)) return { modules: [], nextOffset };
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
    if (records.length) modules.push({ module, records, hasMore: rows.length >= limit });
  }
  return { modules, nextOffset };
}

/** A 404 whose body is the API's envelope (not Express's "Cannot GET" page): the API's way of saying "no results". */
function isNoResultsError(error: unknown): boolean {
  return error instanceof HttpErrorResponse && error.status === 404 && isRecord(error.error);
}

/** The storefront's global search, a page at a time. */
@Injectable({ providedIn: 'root' })
export class SearchService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  /** Recent answers by user, text, LIMIT and OFFSET (oldest first), so going back to a text sends no new request. */
  private readonly cache = new Map<string, { page: SearchResultsPage; expires: number }>();

  /**
   * GET search?search=<text>&LIMIT=<limit>&OFFSET=<offset> (the text trimmed). The same request within a minute (for
   * the same signed-in user or guest) is answered from memory; failures are not kept. Invalid arguments fail without a
   * request.
   */
  search(term: string, limit = SEARCH_PAGE_SIZE, offset = 0): Observable<SearchResultsPage> {
    const search = term.trim();
    if (!search) return throwError(() => new RangeError('A search text is required.'));
    if (!Number.isSafeInteger(limit) || limit <= 0) {
      return throwError(() => new RangeError('Search page size must be a positive safe integer.'));
    }
    if (!Number.isSafeInteger(offset) || offset < 0) {
      return throwError(() => new RangeError('Search page offset must be a non-negative safe integer.'));
    }

    // The answer depends on who asks (the API reads the access token), so a guest's results are not reused after login.
    const key = JSON.stringify([this.auth.user()?.id ?? '', search, limit, offset]);
    const cached = this.cache.get(key);
    if (cached && cached.expires > Date.now()) return of(cached.page);
    this.cache.delete(key);

    return this.api.get<unknown>(API_ENDPOINTS.search.get, { search, LIMIT: limit, OFFSET: offset }).pipe(
      map((response) => mapSearchResponse(response, limit, offset)),
      catchError((error: unknown) =>
        isNoResultsError(error) ? of({ modules: [], nextOffset: offset + limit }) : throwError(() => error),
      ),
      tap((page) => this.remember(key, page)),
    );
  }

  private remember(key: string, page: SearchResultsPage): void {
    this.cache.set(key, { page, expires: Date.now() + CACHE_TTL_MS });
    while (this.cache.size > MAX_CACHED_SEARCHES) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }
}
