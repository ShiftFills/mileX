import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map, tap, throwError } from 'rxjs';
import { API_ENDPOINTS } from '@core/constants/api-endpoints';
import { ApiService } from '@core/services/api.service';
import { AuthService } from '@core/services/auth.service';
import { MasterDataSyncService } from '@core/services/master-data-sync.service';
import { ProductCatalogService } from '@core/services/product-catalog.service';

// CHANGED (new): Admin Subcategory Management (adminsubcat; sub_category/insert, update, delete).

/** A subcategory's status as the screen shows it. The write APIs take STATUS "ACTIVE" or "INACTIVE". */
// CHANGED: "ACTIVE" / "INACTIVE" (they were "YES" / "NO"; the listing still reads either).
export type SubcategoryStatus = 'Active' | 'Inactive';

/** STATUS as the insert and update APIs take it. */
// CHANGED (new)
export type SubcategoryStatusValue = 'ACTIVE' | 'INACTIVE';

/** The listing's STATUS filter: ACTIVE, INACTIVE, or null for every status (-1, the default). */
export type SubcategoryStatusFilter = 'ACTIVE' | 'INACTIVE' | null;

/** One subcategory of the Admin listing (adminsubcat). Every subcategory belongs to one category. */
export interface Subcategory {
  id: number;
  name: string;
  /** CATEGORY_ID: the category it belongs to (null when the API sends none). */
  categoryId: number | null;
  /** CATEGORY_NAME when the API sends it (the screen otherwise names the category from the category list). */
  categoryName: string | null;
  status: SubcategoryStatus;
  /** CREATED_AT / UPDATED_AT as the API sends them; null when it sends none. */
  createdAt: string | null;
  updatedAt: string | null;
}

/** The listing's filters, applied by the API. A category left out is sent as -1 (all). */
export interface SubcategoryListQuery {
  categoryId?: number | null;
  /** Null (or omitted) asks for every status (-1, the default). */
  status?: SubcategoryStatusFilter;
}

/** What the Add / Edit form saves (the same fields for insert and update). */
export interface SubcategoryFormValue {
  name: string;
  categoryId: number;
  status: SubcategoryStatus;
}

export interface SubcategoryInsertPayload {
  SUB_CATEGORY_NAME: string;
  CATEGORY_ID: number;
  STATUS: SubcategoryStatusValue;
  CREATED_BY: number;
}

export interface SubcategoryUpdatePayload {
  SUB_CATEGORY_ID: number;
  CATEGORY_ID: number;
  SUB_CATEGORY_NAME: string;
  STATUS: SubcategoryStatusValue;
  UPDATED_BY: number;
}

export interface SubcategoryDeletePayload {
  SUB_CATEGORY_ID: number;
  CATEGORY_ID: number;
}

const SUCCESS_VALUES = ['SUCCESS', 'OK', '200', '201', 'TRUE', '1'];
const INACTIVE_VALUES = ['NO', 'N', 'INACTIVE', '0', 'FALSE', 'DISABLED'];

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

/**
 * STATUS (or IS_ACTIVE): "ACTIVE" / "YES" / 1 / true are active, "INACTIVE" / "NO" / 0 / false inactive; none is active.
 * ("YES" / "NO": subcategories saved before STATUS was "ACTIVE" / "INACTIVE".)
 */
function subcategoryStatus(record: Record<string, unknown>): SubcategoryStatus {
  const value = firstValue(record, ['STATUS', 'IS_ACTIVE', 'SUB_CATEGORY_STATUS']);
  if (value === false || value === 0) return 'Inactive';
  if (typeof value === 'string' && INACTIVE_VALUES.includes(value.trim().toUpperCase())) return 'Inactive';
  return 'Active';
}

function mapSubcategory(value: unknown): Subcategory {
  if (!isRecord(value)) throw new Error('The subcategory API returned an invalid subcategory.');
  const id = positiveId(firstValue(value, ['SUB_CATEGORY_ID', 'ID']));
  const name = text(value, ['SUB_CATEGORY_NAME', 'NAME']);
  if (id === null || !name) {
    throw new Error('The subcategory API returned a subcategory without a valid ID or name.');
  }
  return {
    id,
    name,
    categoryId: positiveId(value['CATEGORY_ID']),
    categoryName: text(value, ['CATEGORY_NAME']) || null,
    status: subcategoryStatus(value),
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

/** adminsubcat's answer `{ status, message, data: [...] }` as the list (a subcategory listed twice is kept once). */
function mapSubcategoryList(response: unknown): Subcategory[] {
  if (!isRecord(response)) throw new Error('The subcategory API returned an invalid response.');
  assertSuccess(response, 'Subcategories could not be loaded.');
  const data = response['data'] ?? response['DATA'];
  if (data !== null && data !== undefined && !Array.isArray(data)) {
    throw new Error('The subcategory API returned an invalid subcategory list.');
  }
  const byId = new Map<number, Subcategory>();
  for (const subcategory of (Array.isArray(data) ? data : []).map(mapSubcategory)) {
    if (!byId.has(subcategory.id)) byId.set(subcategory.id, subcategory);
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
  if (!isRecord(response)) throw new Error('The subcategory API returned an invalid response.');
  assertSuccess(response, failure);
  return text(response, ['message', 'MESSAGE']) || fallback;
}

/** The form value's checked name, category and STATUS (insert and update), or the reason it cannot be saved. */
// CHANGED: STATUS "ACTIVE" / "INACTIVE" (it was "YES" / "NO").
function subcategoryFields(
  value: SubcategoryFormValue,
): { SUB_CATEGORY_NAME: string; CATEGORY_ID: number; STATUS: SubcategoryStatusValue } | string {
  const name = value.name.trim().replace(/\s+/g, ' ');
  if (!name) return 'Subcategory name is required.';
  if (!isPositiveId(value.categoryId)) return 'Category must be a positive whole number.';
  if (value.status !== 'Active' && value.status !== 'Inactive') return 'Status must be Active or Inactive.';
  return {
    SUB_CATEGORY_NAME: name,
    CATEGORY_ID: value.categoryId,
    STATUS: value.status === 'Active' ? 'ACTIVE' : 'INACTIVE',
  };
}

/**
 * Admin Subcategory Management. Every successful insert, update and delete also drops the cached category and
 * subcategory lists of the rest of the app (ProductCatalogService.invalidateCategoryLookups), so the product and brand
 * forms read the new subcategories the next time they need them.
 */
@Injectable({ providedIn: 'root' })
export class SubcategoryManagementService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly catalog = inject(ProductCatalogService);
  // CHANGED (new)
  private readonly masterData = inject(MasterDataSyncService);

  /**
   * Every subcategory of the filters: GET adminsubcat?CATEGORY_ID=…&SUB_CATEGORY_ID=-1&STATUS=… (a category or status
   * left out is -1: every category / every status), one request for the whole list (the screen pages it). An invalid
   * category ID fails without a request.
   */
  // CHANGED: STATUS is -1 (every status) unless a status is asked for (it was ACTIVE).
  loadAll(query: SubcategoryListQuery = {}): Observable<Subcategory[]> {
    const categoryId = query.categoryId ?? null;
    if (categoryId !== null && !isPositiveId(categoryId)) {
      return throwError(() => new RangeError('Category ID must be a positive safe integer.'));
    }
    return this.api
      .get<unknown>(API_ENDPOINTS.subCategoryManagement.get, {
        CATEGORY_ID: categoryId ?? -1,
        SUB_CATEGORY_ID: -1,
        STATUS: query.status ?? -1,
      })
      .pipe(map(mapSubcategoryList));
  }

  /** POST sub_category/insert. CREATED_BY is the signed-in Admin's user ID. */
  insertSubcategory(value: SubcategoryFormValue): Observable<string> {
    const fields = subcategoryFields(value);
    if (typeof fields === 'string') return throwError(() => new RangeError(fields));
    const createdBy = this.auth.userId();
    if (createdBy === undefined) {
      return throwError(() => new Error('A valid signed-in Admin is required to add a subcategory.'));
    }
    const payload: SubcategoryInsertPayload = { ...fields, CREATED_BY: createdBy };
    return this.api.post<unknown>(API_ENDPOINTS.subCategoryManagement.insert, payload).pipe(
      map((response) =>
        mapMutationResponse(response, 'Subcategory added successfully.', 'The subcategory could not be added.'),
      ),
      tap(() => this.subcategoriesChanged()),
    );
  }

  /** PUT sub_category/update with the subcategory's SUB_CATEGORY_ID. UPDATED_BY is the signed-in Admin's user ID. */
  updateSubcategory(subcategoryId: number, value: SubcategoryFormValue): Observable<string> {
    if (!isPositiveId(subcategoryId)) {
      return throwError(() => new RangeError('Subcategory ID must be a positive safe integer.'));
    }
    const fields = subcategoryFields(value);
    if (typeof fields === 'string') return throwError(() => new RangeError(fields));
    const updatedBy = this.auth.userId();
    if (updatedBy === undefined) {
      return throwError(() => new Error('A valid signed-in Admin is required to update a subcategory.'));
    }
    const payload: SubcategoryUpdatePayload = {
      SUB_CATEGORY_ID: subcategoryId,
      CATEGORY_ID: fields.CATEGORY_ID,
      SUB_CATEGORY_NAME: fields.SUB_CATEGORY_NAME,
      STATUS: fields.STATUS,
      UPDATED_BY: updatedBy,
    };
    return this.api.put<unknown>(API_ENDPOINTS.subCategoryManagement.update, payload).pipe(
      map((response) =>
        mapMutationResponse(response, 'Subcategory updated successfully.', 'The subcategory could not be updated.'),
      ),
      tap(() => this.subcategoriesChanged()),
    );
  }

  /** DELETE sub_category/delete with `{ SUB_CATEGORY_ID, CATEGORY_ID }` (the subcategory's own IDs). */
  deleteSubcategory(subcategory: Pick<Subcategory, 'id' | 'categoryId'>): Observable<string> {
    if (!isPositiveId(subcategory.id) || !isPositiveId(subcategory.categoryId)) {
      return throwError(() => new RangeError('Subcategory and category IDs must be positive safe integers.'));
    }
    const payload: SubcategoryDeletePayload = { SUB_CATEGORY_ID: subcategory.id, CATEGORY_ID: subcategory.categoryId };
    return this.api.delete<unknown>(API_ENDPOINTS.subCategoryManagement.delete, payload).pipe(
      map((response) =>
        mapMutationResponse(response, 'Subcategory deleted successfully.', 'The subcategory could not be deleted.'),
      ),
      tap(() => this.subcategoriesChanged()),
    );
  }

  /**
   * After a saved insert, update or delete: this tab's cached category and subcategory lists go (as before), and the
   * app's other open tabs are told (MasterDataSyncService), so their dropdowns show the change without a reload.
   */
  // CHANGED (new): also tells the other tabs (it only dropped this tab's lists).
  private subcategoriesChanged(): void {
    this.catalog.invalidateCategoryLookups();
    this.masterData.publish('subcategories');
  }

  /** A readable message for a failed request: the API's message when it sends one, else `fallback` (HTTP status). */
  getErrorMessage(error: unknown, fallback = 'The subcategory request failed. Please try again.'): string {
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
