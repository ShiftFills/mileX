import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map, tap, throwError } from 'rxjs';
import { API_ENDPOINTS } from '@core/constants/api-endpoints';
import { ApiService } from '@core/services/api.service';
import { AuthService } from '@core/services/auth.service';
import { MasterDataSyncService } from '@core/services/master-data-sync.service';

// CHANGED (new): Admin Business Type Management (business_type/get, insert, update, delete).

/** One business type of the Admin listing (business_type/get). */
export interface BusinessType {
  id: number;
  name: string;
  /** CREATED_DATE / UPDATED_DATE as the API sends them; null when it sends none. */
  createdAt: string | null;
  updatedAt: string | null;
}

export interface BusinessTypeInsertPayload {
  BUSINESS_TYPE_NAME: string;
  CREATED_BY: number;
}

export interface BusinessTypeUpdatePayload {
  BUSINESS_TYPE_ID: number;
  BUSINESS_TYPE_NAME: string;
  UPDATED_BY: number;
}

export interface BusinessTypeDeletePayload {
  BUSINESS_TYPE_ID: number;
}

/** business_type/get's "every business type" ID. */
const ALL_BUSINESS_TYPES = -1;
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
export function businessTypeNameValue(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

/** One DATA row: `{ BUSINESS_TYPE_ID, BUSINESS_TYPE_NAME, CREATED_BY, UPDATED_BY, CREATED_DATE, UPDATED_DATE }`. */
function mapBusinessType(value: unknown): BusinessType {
  if (!isRecord(value)) throw new Error('The business type API returned an invalid business type.');
  const id = positiveId(firstValue(value, ['BUSINESS_TYPE_ID', 'ID']));
  const name = text(value, ['BUSINESS_TYPE_NAME', 'NAME']);
  if (id === null || !name) {
    throw new Error('The business type API returned a business type without a valid ID or name.');
  }
  return {
    id,
    name,
    createdAt: text(value, ['CREATED_DATE', 'CREATED_AT']) || null,
    updatedAt: text(value, ['UPDATED_DATE', 'UPDATED_AT']) || null,
  };
}

/** Checks the `STATUS` / `SUCCESS` envelope; throws the API's message (or `fallback`) when it reports a failure. */
function assertSuccess(response: Record<string, unknown>, fallback: string): void {
  const status = response['status'] ?? response['STATUS'];
  const success = response['success'] ?? response['SUCCESS'];
  if ((status !== undefined && !isSuccessful(status)) || (success !== undefined && !isSuccessful(success))) {
    throw new Error(text(response, ['message', 'MESSAGE']) || fallback);
  }
}

/**
 * business_type/get's answer `{ STATUS, MESSAGE, COUNT, DATA }` as a list (a business type listed twice is kept once).
 * `DATA` may be a list, one record, or nothing (no business types).
 */
function mapBusinessTypeList(response: unknown, fallback: string): BusinessType[] {
  if (!isRecord(response)) throw new Error('The business type API returned an invalid response.');
  assertSuccess(response, fallback);
  const data = response['data'] ?? response['DATA'];
  if (data === null || data === undefined) return [];
  if (!Array.isArray(data) && !isRecord(data)) {
    throw new Error('The business type API returned an invalid business type list.');
  }
  const byId = new Map<number, BusinessType>();
  for (const businessType of (Array.isArray(data) ? data : [data]).map(mapBusinessType)) {
    if (!byId.has(businessType.id)) byId.set(businessType.id, businessType);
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
  if (!isRecord(response)) throw new Error('The business type API returned an invalid response.');
  assertSuccess(response, failure);
  return text(response, ['message', 'MESSAGE']) || fallback;
}

/**
 * Admin Business Type Management. CREATED_BY / UPDATED_BY are the signed-in Admin's user ID (AuthService.userId); with
 * no signed-in user nothing is sent. Seller Onboarding and Seller Verification read business_type/get afresh each time
 * (no cache), so they show the changes the next time they load. Every saved insert, update and delete also tells the
 * app's other open tabs (MasterDataSyncService), so an open Seller Onboarding form there reads its list again.
 */
@Injectable({ providedIn: 'root' })
export class BusinessTypeManagementService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  // CHANGED (new)
  private readonly masterData = inject(MasterDataSyncService);

  /** Every business type: GET business_type/get?BUSINESS_TYPE_ID=-1, one request for the whole list (the screen pages it). */
  loadAll(): Observable<BusinessType[]> {
    return this.api
      .get<unknown>(API_ENDPOINTS.businessTypeManagement.get, { BUSINESS_TYPE_ID: ALL_BUSINESS_TYPES })
      .pipe(map((response) => mapBusinessTypeList(response, 'Business types could not be loaded.')));
  }

  /** One business type: GET business_type/get?BUSINESS_TYPE_ID=<id>. Null when the API does not have it (any more). */
  loadBusinessType(businessTypeId: number): Observable<BusinessType | null> {
    if (!isPositiveId(businessTypeId)) {
      return throwError(() => new RangeError('Business type ID must be a positive safe integer.'));
    }
    return this.api.get<unknown>(API_ENDPOINTS.businessTypeManagement.get, { BUSINESS_TYPE_ID: businessTypeId }).pipe(
      map((response) => mapBusinessTypeList(response, 'The business type could not be loaded.')),
      map((businessTypes) => businessTypes.find((businessType) => businessType.id === businessTypeId) ?? null),
    );
  }

  /** POST business_type/insert `{ BUSINESS_TYPE_NAME, CREATED_BY }` (CREATED_BY: the signed-in Admin). */
  insertBusinessType(name: string): Observable<string> {
    const businessTypeName = businessTypeNameValue(name);
    if (!businessTypeName) return throwError(() => new RangeError('Business type name is required.'));
    const createdBy = this.auth.userId();
    if (createdBy === undefined) {
      return throwError(() => new Error('A valid signed-in Admin is required to add a business type.'));
    }
    const payload: BusinessTypeInsertPayload = { BUSINESS_TYPE_NAME: businessTypeName, CREATED_BY: createdBy };
    return this.api.post<unknown>(API_ENDPOINTS.businessTypeManagement.insert, payload).pipe(
      map((response) =>
        mapMutationResponse(response, 'Business type added successfully.', 'The business type could not be added.'),
      ),
      tap(() => this.masterData.publish('businessTypes')),
    );
  }

  /** PUT business_type/update `{ BUSINESS_TYPE_ID, BUSINESS_TYPE_NAME, UPDATED_BY }` (UPDATED_BY: the signed-in Admin). */
  updateBusinessType(businessTypeId: number, name: string): Observable<string> {
    if (!isPositiveId(businessTypeId)) {
      return throwError(() => new RangeError('Business type ID must be a positive safe integer.'));
    }
    const businessTypeName = businessTypeNameValue(name);
    if (!businessTypeName) return throwError(() => new RangeError('Business type name is required.'));
    const updatedBy = this.auth.userId();
    if (updatedBy === undefined) {
      return throwError(() => new Error('A valid signed-in Admin is required to update a business type.'));
    }
    const payload: BusinessTypeUpdatePayload = {
      BUSINESS_TYPE_ID: businessTypeId,
      BUSINESS_TYPE_NAME: businessTypeName,
      UPDATED_BY: updatedBy,
    };
    return this.api.put<unknown>(API_ENDPOINTS.businessTypeManagement.update, payload).pipe(
      map((response) =>
        mapMutationResponse(response, 'Business type updated successfully.', 'The business type could not be updated.'),
      ),
      tap(() => this.masterData.publish('businessTypes')),
    );
  }

  /** DELETE business_type/delete with `{ BUSINESS_TYPE_ID }` as the body. */
  deleteBusinessType(businessTypeId: number): Observable<string> {
    if (!isPositiveId(businessTypeId)) {
      return throwError(() => new RangeError('Business type ID must be a positive safe integer.'));
    }
    const payload: BusinessTypeDeletePayload = { BUSINESS_TYPE_ID: businessTypeId };
    return this.api.delete<unknown>(API_ENDPOINTS.businessTypeManagement.delete, payload).pipe(
      map((response) =>
        mapMutationResponse(response, 'Business type deleted successfully.', 'The business type could not be deleted.'),
      ),
      tap(() => this.masterData.publish('businessTypes')),
    );
  }

  /** A readable message for a failed request: the API's message when it sends one, else `fallback` (HTTP status). */
  getErrorMessage(error: unknown, fallback = 'The business type request failed. Please try again.'): string {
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
