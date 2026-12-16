import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map, tap, throwError } from 'rxjs';
import { API_ENDPOINTS } from '@core/constants/api-endpoints';
import { ApiService } from '@core/services/api.service';
import { MasterDataSyncService } from '@core/services/master-data-sync.service';
import { ProductCatalogService } from '@core/services/product-catalog.service';

// CHANGED (new): Admin Tax Rate Management (tax_rate/get, insert, update, delete).

/** One tax rate of the Admin listing (tax_rate/get). */
export interface TaxRate {
  id: number;
  /** TAX_PERCENTAGE as a number, e.g. 18 or 12.5 (the API may send it as text, e.g. "18.00"). */
  percentage: number;
  /** CREATED_AT / UPDATED_AT as the API sends them; null when it sends none. */
  createdAt: string | null;
  updatedAt: string | null;
}

export interface TaxRateInsertPayload {
  TAX_PERCENTAGE: number;
}

export interface TaxRateUpdatePayload {
  TAX_RATE_ID: number;
  TAX_PERCENTAGE: number;
}

export interface TaxRateDeletePayload {
  TAX_RATE_ID: number;
}

/** The highest tax percentage that can be saved (the lowest is 0). */
export const MAX_TAX_PERCENTAGE = 100;
/** The decimal places a tax percentage can have, e.g. 12.25. */
export const TAX_PERCENTAGE_DECIMALS = 2;

/** tax_rate/get's "every tax rate" ID. */
const ALL_TAX_RATES = -1;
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

/** A percentage the API sends (18, "18.00", "18%"); null when it is not a number. */
function percentageOf(value: unknown): number | null {
  const raw = typeof value === 'string' ? value.trim().replace(/\s*%$/, '') : value;
  if (typeof raw !== 'number' && (typeof raw !== 'string' || !raw)) return null;
  const percentage = Number(raw);
  return Number.isFinite(percentage) ? percentage : null;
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

/**
 * The percentage as it is saved, rounded to TAX_PERCENTAGE_DECIMALS places (so 12.5 stays 12.5 and 0.1 + 0.2 is sent
 * as 0.3); null for a percentage below 0, above MAX_TAX_PERCENTAGE or with more decimal places.
 */
export function taxPercentageValue(percentage: number): number | null {
  if (!Number.isFinite(percentage) || percentage < 0 || percentage > MAX_TAX_PERCENTAGE) return null;
  const scale = 10 ** TAX_PERCENTAGE_DECIMALS;
  const scaled = percentage * scale;
  if (Math.abs(scaled - Math.round(scaled)) > 1e-6) return null;
  return Math.round(scaled) / scale;
}

/** A tax percentage as the screens show it: 18 → "18%", 12.5 → "12.5%", 0 → "0%" (as the product forms' list does). */
export function formatTaxPercentage(percentage: number): string {
  return `${Number(percentage.toFixed(TAX_PERCENTAGE_DECIMALS))}%`;
}

/** True when two percentages are the same tax rate once rounded (18 and "18.00" are). */
export function sameTaxPercentage(a: number, b: number): boolean {
  return a.toFixed(TAX_PERCENTAGE_DECIMALS) === b.toFixed(TAX_PERCENTAGE_DECIMALS);
}

/** One DATA row: `{ TAX_RATE_ID, TAX_PERCENTAGE, CREATED_AT?, UPDATED_AT? }`. */
function mapTaxRate(value: unknown): TaxRate {
  if (!isRecord(value)) throw new Error('The tax rate API returned an invalid tax rate.');
  const id = positiveId(firstValue(value, ['TAX_RATE_ID', 'ID']));
  const percentage = percentageOf(firstValue(value, ['TAX_PERCENTAGE', 'PERCENTAGE']));
  if (id === null || percentage === null) {
    throw new Error('The tax rate API returned a tax rate without a valid ID or percentage.');
  }
  return {
    id,
    percentage,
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
 * tax_rate/get's answer `{ status, message, data }` as a list (a tax rate listed twice is kept once). `data` may be a
 * list, one tax rate, or nothing (no tax rates).
 */
function mapTaxRateList(response: unknown, fallback: string): TaxRate[] {
  if (!isRecord(response)) throw new Error('The tax rate API returned an invalid response.');
  assertSuccess(response, fallback);
  const data = response['data'] ?? response['DATA'];
  if (data === null || data === undefined) return [];
  if (!Array.isArray(data) && !isRecord(data)) throw new Error('The tax rate API returned an invalid tax rate list.');
  const byId = new Map<number, TaxRate>();
  for (const taxRate of (Array.isArray(data) ? data : [data]).map(mapTaxRate)) {
    if (!byId.has(taxRate.id)) byId.set(taxRate.id, taxRate);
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
  if (!isRecord(response)) throw new Error('The tax rate API returned an invalid response.');
  assertSuccess(response, failure);
  return text(response, ['message', 'MESSAGE']) || fallback;
}

function invalidPercentage(): Observable<never> {
  return throwError(
    () =>
      new RangeError(
        `Tax percentage must be from 0 to ${MAX_TAX_PERCENTAGE} with up to ${TAX_PERCENTAGE_DECIMALS} decimal places.`,
      ),
  );
}

/**
 * Admin Tax Rate Management. Every successful insert, update and delete also drops the product forms' cached tax rate
 * list (ProductCatalogService.invalidateTaxRateLookups), so Add/Edit Product read the new tax rates the next time they
 * need them.
 */
@Injectable({ providedIn: 'root' })
export class TaxRateManagementService {
  private readonly api = inject(ApiService);
  // CHANGED (new)
  private readonly masterData = inject(MasterDataSyncService);
  private readonly catalog = inject(ProductCatalogService);

  /** Every tax rate: GET tax_rate/get?TAX_RATE_ID=-1, one request for the whole list (the screen pages it). */
  loadAll(): Observable<TaxRate[]> {
    return this.api
      .get<unknown>(API_ENDPOINTS.taxRateManagement.get, { TAX_RATE_ID: ALL_TAX_RATES })
      .pipe(map((response) => mapTaxRateList(response, 'Tax rates could not be loaded.')));
  }

  /** One tax rate: GET tax_rate/get?TAX_RATE_ID=<id>. Null when the API does not have it (any more). */
  loadTaxRate(taxRateId: number): Observable<TaxRate | null> {
    if (!isPositiveId(taxRateId)) return throwError(() => new RangeError('Tax rate ID must be a positive safe integer.'));
    return this.api.get<unknown>(API_ENDPOINTS.taxRateManagement.get, { TAX_RATE_ID: taxRateId }).pipe(
      map((response) => mapTaxRateList(response, 'The tax rate could not be loaded.')),
      map((taxRates) => taxRates.find((taxRate) => taxRate.id === taxRateId) ?? null),
    );
  }

  /** POST tax_rate/insert `{ TAX_PERCENTAGE }`. */
  insertTaxRate(percentage: number): Observable<string> {
    const taxPercentage = taxPercentageValue(percentage);
    if (taxPercentage === null) return invalidPercentage();
    const payload: TaxRateInsertPayload = { TAX_PERCENTAGE: taxPercentage };
    return this.api.post<unknown>(API_ENDPOINTS.taxRateManagement.insert, payload).pipe(
      map((response) => mapMutationResponse(response, 'Tax rate added successfully.', 'The tax rate could not be added.')),
      tap(() => this.taxRatesChanged()),
    );
  }

  /** PUT tax_rate/update `{ TAX_RATE_ID, TAX_PERCENTAGE }`. */
  updateTaxRate(taxRateId: number, percentage: number): Observable<string> {
    if (!isPositiveId(taxRateId)) return throwError(() => new RangeError('Tax rate ID must be a positive safe integer.'));
    const taxPercentage = taxPercentageValue(percentage);
    if (taxPercentage === null) return invalidPercentage();
    const payload: TaxRateUpdatePayload = { TAX_RATE_ID: taxRateId, TAX_PERCENTAGE: taxPercentage };
    return this.api.put<unknown>(API_ENDPOINTS.taxRateManagement.update, payload).pipe(
      map((response) =>
        mapMutationResponse(response, 'Tax rate updated successfully.', 'The tax rate could not be updated.'),
      ),
      tap(() => this.taxRatesChanged()),
    );
  }

  /** DELETE tax_rate/delete with `{ TAX_RATE_ID }` as the body. */
  deleteTaxRate(taxRateId: number): Observable<string> {
    if (!isPositiveId(taxRateId)) return throwError(() => new RangeError('Tax rate ID must be a positive safe integer.'));
    const payload: TaxRateDeletePayload = { TAX_RATE_ID: taxRateId };
    return this.api.delete<unknown>(API_ENDPOINTS.taxRateManagement.delete, payload).pipe(
      map((response) =>
        mapMutationResponse(response, 'Tax rate deleted successfully.', 'The tax rate could not be deleted.'),
      ),
      tap(() => this.taxRatesChanged()),
    );
  }

  /**
   * After a saved insert, update or delete: this tab's cached tax rate list goes (as before), and the app's other open
   * tabs are told (MasterDataSyncService), so their dropdowns show the change without a reload.
   */
  // CHANGED (new): also tells the other tabs (it only dropped this tab's list).
  private taxRatesChanged(): void {
    this.catalog.invalidateTaxRateLookups();
    this.masterData.publish('taxRates');
  }

  /** A readable message for a failed request: the API's message when it sends one, else `fallback` (HTTP status). */
  getErrorMessage(error: unknown, fallback = 'The tax rate request failed. Please try again.'): string {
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
