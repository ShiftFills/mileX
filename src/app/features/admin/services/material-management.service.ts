import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map, tap, throwError } from 'rxjs';
import { API_ENDPOINTS } from '@core/constants/api-endpoints';
import { ApiService } from '@core/services/api.service';
import { MasterDataSyncService } from '@core/services/master-data-sync.service';
import { ProductVariantService } from './product-variant.service';

// CHANGED (new): Admin Material Management (materials/get, insert, update, delete).

/** One material of the Admin listing (materials/get). */
export interface Material {
  id: number;
  name: string;
  /** CREATED_AT / UPDATED_AT as the API sends them; null when it sends none. */
  createdAt: string | null;
  updatedAt: string | null;
}

export interface MaterialInsertPayload {
  MATERIAL_NAME: string;
}

export interface MaterialUpdatePayload {
  MATERIAL_ID: number;
  MATERIAL_NAME: string;
}

export interface MaterialDeletePayload {
  MATERIAL_ID: number;
}

/** materials/get's "every material" ID. */
const ALL_MATERIALS = -1;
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
export function materialNameValue(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

function mapMaterial(value: unknown): Material {
  if (!isRecord(value)) throw new Error('The material API returned an invalid material.');
  const id = positiveId(firstValue(value, ['MATERIAL_ID', 'ID']));
  const name = text(value, ['MATERIAL_NAME', 'MATERIAL', 'NAME']);
  if (id === null || !name) throw new Error('The material API returned a material without a valid ID or name.');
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
 * materials/get's answer `{ status, message, data }` as a list (a material listed twice is kept once). `data` may be a list,
 * one material, or nothing (no materials).
 */
function mapMaterialList(response: unknown, fallback: string): Material[] {
  if (!isRecord(response)) throw new Error('The material API returned an invalid response.');
  assertSuccess(response, fallback);
  const data = response['data'] ?? response['DATA'];
  if (data === null || data === undefined) return [];
  if (!Array.isArray(data) && !isRecord(data)) throw new Error('The material API returned an invalid material list.');
  const byId = new Map<number, Material>();
  for (const material of (Array.isArray(data) ? data : [data]).map(mapMaterial)) {
    if (!byId.has(material.id)) byId.set(material.id, material);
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
  if (!isRecord(response)) throw new Error('The material API returned an invalid response.');
  assertSuccess(response, failure);
  return text(response, ['message', 'MESSAGE']) || fallback;
}

/**
 * Admin Material Management. Every successful insert, update and delete also drops the variant form's cached material list
 * (ProductVariantService.invalidateLookup), so the Variants screen reads the new materials the next time it needs them.
 */
@Injectable({ providedIn: 'root' })
export class MaterialManagementService {
  private readonly api = inject(ApiService);
  // CHANGED (new)
  private readonly masterData = inject(MasterDataSyncService);
  private readonly variants = inject(ProductVariantService);

  /** Every material: GET materials/get?MATERIAL_ID=-1, one request for the whole list (the screen pages it). */
  loadAll(): Observable<Material[]> {
    return this.api
      .get<unknown>(API_ENDPOINTS.materialManagement.get, { MATERIAL_ID: ALL_MATERIALS })
      .pipe(map((response) => mapMaterialList(response, 'Materials could not be loaded.')));
  }

  /** One material: GET materials/get?MATERIAL_ID=<id>. Null when the API does not have it (any more). */
  loadMaterial(materialId: number): Observable<Material | null> {
    if (!isPositiveId(materialId)) return throwError(() => new RangeError('Material ID must be a positive safe integer.'));
    return this.api.get<unknown>(API_ENDPOINTS.materialManagement.get, { MATERIAL_ID: materialId }).pipe(
      map((response) => mapMaterialList(response, 'The material could not be loaded.')),
      map((materials) => materials.find((material) => material.id === materialId) ?? null),
    );
  }

  /** POST materials/insert `{ MATERIAL_NAME }`. */
  insertMaterial(name: string): Observable<string> {
    const materialName = materialNameValue(name);
    if (!materialName) return throwError(() => new RangeError('Material name is required.'));
    const payload: MaterialInsertPayload = { MATERIAL_NAME: materialName };
    return this.api.post<unknown>(API_ENDPOINTS.materialManagement.insert, payload).pipe(
      map((response) => mapMutationResponse(response, 'Material added successfully.', 'The material could not be added.')),
      tap(() => this.materialsChanged()),
    );
  }

  /** PUT materials/update `{ MATERIAL_ID, MATERIAL_NAME }`. */
  updateMaterial(materialId: number, name: string): Observable<string> {
    if (!isPositiveId(materialId)) return throwError(() => new RangeError('Material ID must be a positive safe integer.'));
    const materialName = materialNameValue(name);
    if (!materialName) return throwError(() => new RangeError('Material name is required.'));
    const payload: MaterialUpdatePayload = { MATERIAL_ID: materialId, MATERIAL_NAME: materialName };
    return this.api.put<unknown>(API_ENDPOINTS.materialManagement.update, payload).pipe(
      map((response) =>
        mapMutationResponse(response, 'Material updated successfully.', 'The material could not be updated.'),
      ),
      tap(() => this.materialsChanged()),
    );
  }

  /** DELETE materials/delete with `{ MATERIAL_ID }` as the body. */
  deleteMaterial(materialId: number): Observable<string> {
    if (!isPositiveId(materialId)) return throwError(() => new RangeError('Material ID must be a positive safe integer.'));
    const payload: MaterialDeletePayload = { MATERIAL_ID: materialId };
    return this.api.delete<unknown>(API_ENDPOINTS.materialManagement.delete, payload).pipe(
      map((response) =>
        mapMutationResponse(response, 'Material deleted successfully.', 'The material could not be deleted.'),
      ),
      tap(() => this.materialsChanged()),
    );
  }

  /**
   * After a saved insert, update or delete: this tab's cached material list goes (as before), and the app's other open
   * tabs are told (MasterDataSyncService), so their dropdowns show the change without a reload.
   */
  // CHANGED (new): also tells the other tabs (it only dropped this tab's list).
  private materialsChanged(): void {
    this.variants.invalidateLookup('materials');
    this.masterData.publish('materials');
  }

  /** A readable message for a failed request: the API's message when it sends one, else `fallback` (HTTP status). */
  getErrorMessage(error: unknown, fallback = 'The material request failed. Please try again.'): string {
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
