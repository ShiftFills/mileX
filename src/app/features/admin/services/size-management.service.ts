import { HttpBackend, HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map, tap, throwError } from 'rxjs';
import { API_BASE_URL } from '@core/config/api.config';
import { API_ENDPOINTS } from '@core/constants/api-endpoints';
import { ApiService } from '@core/services/api.service';
import { AuthService } from '@core/services/auth.service';
import { MasterDataSyncService } from '@core/services/master-data-sync.service';
import { ProductVariantService } from './product-variant.service';

// CHANGED (new): Admin Size Management (sizes/get, insert, update, delete).

/** One size of the Admin listing (sizes/get). */
export interface Size {
  id: number;
  name: string;
  /** CREATED_AT / UPDATED_AT as the API sends them; null when it sends none. */
  createdAt: string | null;
  updatedAt: string | null;
  /**
   * False when the size's STATUS (or IS_ACTIVE) says it is inactive. sizes/get sends no status today (sizes are added,
   * renamed or deleted), so every listed size is active.
   */
  // CHANGED (new): the Product View offers active sizes only.
  active: boolean;
}

export interface SizeInsertPayload {
  SIZE_NAME: string;
}

export interface SizeUpdatePayload {
  SIZE_ID: number;
  SIZE_NAME: string;
}

export interface SizeDeletePayload {
  SIZE_ID: number;
}

/** sizes/get's "every size" ID. */
const ALL_SIZES = -1;
const SUCCESS_VALUES = ['SUCCESS', 'OK', '200', '201', 'TRUE', '1'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function firstValue(record: Record<string, unknown>, keys: readonly string[]): unknown {
  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function text(record: Record<string, unknown>, keys: readonly string[]): string {
  const value = firstValue(record, keys);
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function positiveId(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function isPositiveId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isSuccessful(value: unknown): boolean {
  return (
    value === true ||
    value === 1 ||
    value === 200 ||
    value === 201 ||
    (typeof value === 'string' && SUCCESS_VALUES.includes(value.trim().toUpperCase()))
  );
}

/** The name as it is saved: trimmed, with single spaces. */
export function sizeNameValue(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

function mapSize(value: unknown): Size {
  if (!isRecord(value)) throw new Error('The size API returned an invalid size.');
  const id = positiveId(firstValue(value, ['SIZE_ID', 'ID']));
  const name = text(value, ['SIZE_NAME', 'SIZE', 'NAME']);
  if (id === null || !name) throw new Error('The size API returned a size without a valid ID or name.');
  return {
    id,
    name,
    createdAt: text(value, ['CREATED_AT', 'CREATED_DATE']) || null,
    updatedAt: text(value, ['UPDATED_AT', 'UPDATED_DATE']) || null,
    active: isActiveStatus(firstValue(value, ['STATUS', 'IS_ACTIVE', 'SIZE_STATUS'])),
  };
}

/** A size's STATUS / IS_ACTIVE: inactive only when it says so ("INACTIVE", "NO", 0, false); no status is active. */
// CHANGED (new)
function isActiveStatus(value: unknown): boolean {
  if (value === undefined) return true;
  if (value === false || value === 0) return false;
  return typeof value !== 'string' || !['INACTIVE', 'NO', 'N', '0', 'FALSE', 'DISABLED'].includes(value.trim().toUpperCase());
}

/** Checks the `status` / `success` envelope; throws the API's message (or `fallback`) when it reports a failure. */
function assertSuccess(response: Record<string, unknown>, fallback: string): void {
  const status = response['status'] ?? response['STATUS'];
  const success = response['success'] ?? response['SUCCESS'];
  if ((status !== undefined && !isSuccessful(status)) || (success !== undefined && !isSuccessful(success))) {
    throw new Error(text(response, ['message', 'MESSAGE']) || fallback);
  }
}

/**
 * sizes/get's answer `{ status, message, data }` as a list (a size listed twice is kept once). `data` may be a list,
 * one size, or nothing (no sizes).
 */
function mapSizeList(response: unknown, fallback: string): Size[] {
  if (!isRecord(response)) throw new Error('The size API returned an invalid response.');
  assertSuccess(response, fallback);
  const data = response['data'] ?? response['DATA'];
  if (data === null || data === undefined) return [];
  if (!Array.isArray(data) && !isRecord(data)) throw new Error('The size API returned an invalid size list.');
  const byId = new Map<number, Size>();
  for (const size of (Array.isArray(data) ? data : [data]).map(mapSize)) {
    if (!byId.has(size.id)) byId.set(size.id, size);
  }
  return [...byId.values()];
}

/** An insert / update / delete response: its message, or an error when it reports a failure. */
function mapMutationResponse(response: unknown, fallback: string, failure: string): string {
  if (response === null || response === undefined) return fallback;
  if (typeof response === 'string') {
    const body = response.trim();
    if (!body || SUCCESS_VALUES.includes(body.toUpperCase())) return fallback;
    throw new Error(body);
  }
  if (!isRecord(response)) throw new Error('The size API returned an invalid response.');
  assertSuccess(response, failure);
  return text(response, ['message', 'MESSAGE']) || fallback;
}

/**
 * Admin Size Management. Every successful insert, update and delete also drops the variant form's cached size list
 * (ProductVariantService.invalidateLookup), so the Variants screen reads the new sizes the next time it needs them.
 */
@Injectable({ providedIn: 'root' })
export class SizeManagementService {
  private readonly api = inject(ApiService);
  // CHANGED (new)
  private readonly masterData = inject(MasterDataSyncService);
  private readonly variants = inject(ProductVariantService);
  // CHANGED (new): for loadActiveSizes, which goes around the app's interceptors.
  private readonly auth = inject(AuthService);
  private readonly plainHttp = new HttpClient(inject(HttpBackend));
  private readonly apiBaseUrl = inject(API_BASE_URL).replace(/\/+$/, '');

  /** Every size: GET sizes/get?SIZE_ID=-1, one request for the whole list (the screen pages it). */
  loadAll(): Observable<Size[]> {
    return this.api
      .get<unknown>(API_ENDPOINTS.sizeManagement.get, { SIZE_ID: ALL_SIZES })
      .pipe(map((response) => mapSizeList(response, 'Sizes could not be loaded.')));
  }

  /**
   * The active sizes for the storefront's Product View: the same GET sizes/get?SIZE_ID=-1 as this screen (in the API's
   * order), read fresh each time, so a size added, renamed or deleted here shows on the next product opened. sizes/get
   * asks for an access token, so the request carries the signed-in customer's own token (none for a guest) and goes
   * around the app's interceptors: if the API refuses a customer (401), the token-refresh handling would otherwise end
   * their session. A refusal or failure is the request's error (HttpErrorResponse) for the caller to handle.
   */
  // CHANGED (new): replaces ProductVariantService.loadSizeNames (same request, now with the size list and STATUS).
  loadActiveSizes(): Observable<Size[]> {
    const token = this.auth.token();
    return this.plainHttp
      .get<unknown>(`${this.apiBaseUrl}/${API_ENDPOINTS.sizeManagement.get}`, {
        params: { SIZE_ID: ALL_SIZES },
        ...(token ? { headers: new HttpHeaders({ Authorization: `Bearer ${token}` }) } : {}),
      })
      .pipe(map((response) => mapSizeList(response, 'Sizes could not be loaded.').filter((size) => size.active)));
  }

  /** One size: GET sizes/get?SIZE_ID=<id>. Null when the API does not have it (any more). */
  loadSize(sizeId: number): Observable<Size | null> {
    if (!isPositiveId(sizeId)) return throwError(() => new RangeError('Size ID must be a positive safe integer.'));
    return this.api.get<unknown>(API_ENDPOINTS.sizeManagement.get, { SIZE_ID: sizeId }).pipe(
      map((response) => mapSizeList(response, 'The size could not be loaded.')),
      map((sizes) => sizes.find((size) => size.id === sizeId) ?? null),
    );
  }

  /** POST sizes/insert `{ SIZE_NAME }`. */
  insertSize(name: string): Observable<string> {
    const sizeName = sizeNameValue(name);
    if (!sizeName) return throwError(() => new RangeError('Size name is required.'));
    const payload: SizeInsertPayload = { SIZE_NAME: sizeName };
    return this.api.post<unknown>(API_ENDPOINTS.sizeManagement.insert, payload).pipe(
      map((response) => mapMutationResponse(response, 'Size added successfully.', 'The size could not be added.')),
      tap(() => this.sizesChanged()),
    );
  }

  /** PUT sizes/update `{ SIZE_ID, SIZE_NAME }`. */
  updateSize(sizeId: number, name: string): Observable<string> {
    if (!isPositiveId(sizeId)) return throwError(() => new RangeError('Size ID must be a positive safe integer.'));
    const sizeName = sizeNameValue(name);
    if (!sizeName) return throwError(() => new RangeError('Size name is required.'));
    const payload: SizeUpdatePayload = { SIZE_ID: sizeId, SIZE_NAME: sizeName };
    return this.api.put<unknown>(API_ENDPOINTS.sizeManagement.update, payload).pipe(
      map((response) =>
        mapMutationResponse(response, 'Size updated successfully.', 'The size could not be updated.'),
      ),
      tap(() => this.sizesChanged()),
    );
  }

  /** DELETE sizes/delete with `{ SIZE_ID }` as the body. */
  deleteSize(sizeId: number): Observable<string> {
    if (!isPositiveId(sizeId)) return throwError(() => new RangeError('Size ID must be a positive safe integer.'));
    const payload: SizeDeletePayload = { SIZE_ID: sizeId };
    return this.api.delete<unknown>(API_ENDPOINTS.sizeManagement.delete, payload).pipe(
      map((response) =>
        mapMutationResponse(response, 'Size deleted successfully.', 'The size could not be deleted.'),
      ),
      tap(() => this.sizesChanged()),
    );
  }

  /**
   * After a saved insert, update or delete: this tab's cached size list goes (as before), and the app's other open
   * tabs are told (MasterDataSyncService), so their dropdowns show the change without a reload.
   */
  // CHANGED (new): also tells the other tabs (it only dropped this tab's list).
  private sizesChanged(): void {
    this.variants.invalidateLookup('sizes');
    this.masterData.publish('sizes');
  }

  /** A readable message for a failed request: the API's message when it sends one, else `fallback` (HTTP status). */
  getErrorMessage(error: unknown, fallback = 'The size request failed. Please try again.'): string {
    if (error instanceof HttpErrorResponse) {
      const raw: unknown = error.error;
      let body: unknown = raw;
      if (typeof raw === 'string' && raw.trim()) {
        try {
          body = JSON.parse(raw);
        } catch {
          if (raw.trim().length <= 200 && !raw.includes('<')) return raw.trim();
        }
      }
      if (isRecord(body)) {
        const message = text(body, ['message', 'MESSAGE', 'error', 'ERROR']);
        if (message) return message;
      }
      return error.status ? `${fallback} (HTTP ${error.status})` : fallback;
    }
    return error instanceof Error && error.message ? error.message : fallback;
  }
}
