import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map, tap, throwError } from 'rxjs';
import { API_ENDPOINTS } from '@core/constants/api-endpoints';
import { ApiService } from '@core/services/api.service';
import { MasterDataSyncService } from '@core/services/master-data-sync.service';
import { ProductVariantService } from './product-variant.service';

// CHANGED (new): Admin Colour Management (colours/get, insert, update, delete).

/** One colour of the Admin listing (colours/get). */
export interface Colour {
  id: number;
  name: string;
  /** CREATED_AT / UPDATED_AT as the API sends them; null when it sends none. */
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ColourInsertPayload {
  COLOUR_NAME: string;
}

export interface ColourUpdatePayload {
  COLOUR_ID: number;
  COLOUR_NAME: string;
}

export interface ColourDeletePayload {
  COLOUR_ID: number;
}

/** colours/get's "every colour" ID. */
const ALL_COLOURS = -1;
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
export function colourNameValue(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

function mapColour(value: unknown): Colour {
  if (!isRecord(value)) throw new Error('The colour API returned an invalid colour.');
  const id = positiveId(firstValue(value, ['COLOUR_ID', 'COLOR_ID', 'ID']));
  const name = text(value, ['COLOUR_NAME', 'COLOR_NAME', 'NAME']);
  if (id === null || !name) throw new Error('The colour API returned a colour without a valid ID or name.');
  return {
    id,
    name,
    createdAt: text(value, ['CREATED_AT', 'CREATED_DATE']) || null,
    updatedAt: text(value, ['UPDATED_AT', 'UPDATED_DATE']) || null,
  };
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
 * colours/get's answer `{ status, message, data }` as a list (a colour listed twice is kept once). `data` may be a list,
 * one colour, or nothing (no colours).
 */
function mapColourList(response: unknown, fallback: string): Colour[] {
  if (!isRecord(response)) throw new Error('The colour API returned an invalid response.');
  assertSuccess(response, fallback);
  const data = response['data'] ?? response['DATA'];
  if (data === null || data === undefined) return [];
  if (!Array.isArray(data) && !isRecord(data)) throw new Error('The colour API returned an invalid colour list.');
  const byId = new Map<number, Colour>();
  for (const colour of (Array.isArray(data) ? data : [data]).map(mapColour)) {
    if (!byId.has(colour.id)) byId.set(colour.id, colour);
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
  if (!isRecord(response)) throw new Error('The colour API returned an invalid response.');
  assertSuccess(response, failure);
  return text(response, ['message', 'MESSAGE']) || fallback;
}

/**
 * Admin Colour Management. Every successful insert, update and delete also drops the variant form's cached colour list
 * (ProductVariantService.invalidateLookup), so the Variants screen reads the new colours the next time it needs them.
 */
@Injectable({ providedIn: 'root' })
export class ColourManagementService {
  private readonly api = inject(ApiService);
  // CHANGED (new)
  private readonly masterData = inject(MasterDataSyncService);
  private readonly variants = inject(ProductVariantService);

  /** Every colour: GET colours/get?COLOUR_ID=-1, one request for the whole list (the screen pages it). */
  loadAll(): Observable<Colour[]> {
    return this.api
      .get<unknown>(API_ENDPOINTS.colourManagement.get, { COLOUR_ID: ALL_COLOURS })
      .pipe(map((response) => mapColourList(response, 'Colours could not be loaded.')));
  }

  /** One colour: GET colours/get?COLOUR_ID=<id>. Null when the API does not have it (any more). */
  loadColour(colourId: number): Observable<Colour | null> {
    if (!isPositiveId(colourId)) return throwError(() => new RangeError('Colour ID must be a positive safe integer.'));
    return this.api.get<unknown>(API_ENDPOINTS.colourManagement.get, { COLOUR_ID: colourId }).pipe(
      map((response) => mapColourList(response, 'The colour could not be loaded.')),
      map((colours) => colours.find((colour) => colour.id === colourId) ?? null),
    );
  }

  /** POST colours/insert `{ COLOUR_NAME }`. */
  insertColour(name: string): Observable<string> {
    const colourName = colourNameValue(name);
    if (!colourName) return throwError(() => new RangeError('Colour name is required.'));
    const payload: ColourInsertPayload = { COLOUR_NAME: colourName };
    return this.api.post<unknown>(API_ENDPOINTS.colourManagement.insert, payload).pipe(
      map((response) => mapMutationResponse(response, 'Colour added successfully.', 'The colour could not be added.')),
      tap(() => this.coloursChanged()),
    );
  }

  /** PUT colours/update `{ COLOUR_ID, COLOUR_NAME }`. */
  updateColour(colourId: number, name: string): Observable<string> {
    if (!isPositiveId(colourId)) return throwError(() => new RangeError('Colour ID must be a positive safe integer.'));
    const colourName = colourNameValue(name);
    if (!colourName) return throwError(() => new RangeError('Colour name is required.'));
    const payload: ColourUpdatePayload = { COLOUR_ID: colourId, COLOUR_NAME: colourName };
    return this.api.put<unknown>(API_ENDPOINTS.colourManagement.update, payload).pipe(
      map((response) =>
        mapMutationResponse(response, 'Colour updated successfully.', 'The colour could not be updated.'),
      ),
      tap(() => this.coloursChanged()),
    );
  }

  /** DELETE colours/delete with `{ COLOUR_ID }` as the body. */
  deleteColour(colourId: number): Observable<string> {
    if (!isPositiveId(colourId)) return throwError(() => new RangeError('Colour ID must be a positive safe integer.'));
    const payload: ColourDeletePayload = { COLOUR_ID: colourId };
    return this.api.delete<unknown>(API_ENDPOINTS.colourManagement.delete, payload).pipe(
      map((response) =>
        mapMutationResponse(response, 'Colour deleted successfully.', 'The colour could not be deleted.'),
      ),
      tap(() => this.coloursChanged()),
    );
  }

  /**
   * After a saved insert, update or delete: this tab's cached colour list goes (as before), and the app's other open
   * tabs are told (MasterDataSyncService), so their dropdowns show the change without a reload.
   */
  // CHANGED (new): also tells the other tabs (it only dropped this tab's list).
  private coloursChanged(): void {
    this.variants.invalidateLookup('colours');
    this.masterData.publish('colours');
  }

  /** A readable message for a failed request: the API's message when it sends one, else `fallback` (HTTP status). */
  getErrorMessage(error: unknown, fallback = 'The colour request failed. Please try again.'): string {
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
