import { HttpClient, HttpHeaders, HttpParams, HttpResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map, shareReplay } from 'rxjs';
import { StatusOption } from '../../shared/models/api.model';
import { API_ENDPOINTS } from '../constants/api-endpoints';
import { API_BASE_URL } from '../config/api.config';

type QueryParams = Record<string, string | number | boolean>;
/** `baseUrl`: send the request to another API base than API_BASE_URL (e.g. S3_API_BASE_URL). */
// CHANGED (new)
interface BaseUrlOption {
  baseUrl?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertSuccessfulEnvelope(response: Record<string, unknown>): void {
  const status = response['status'] ?? response['STATUS'];
  const message = response['message'] ?? response['MESSAGE'];
  const failedStatus =
    status !== undefined &&
    status !== true &&
    !(
      typeof status === 'string' &&
      ['SUCCESS', 'OK', '200', '201'].includes(status.trim().toUpperCase())
    );
  if (failedStatus || response['success'] === false || response['SUCCESS'] === false) {
    throw new Error(
      typeof message === 'string' && message.trim()
        ? message.trim()
        : 'Statuses could not be loaded.',
    );
  }
}

function mapStatusOptions(response: unknown): StatusOption[] {
  if (!isRecord(response)) {
    throw new Error('The status API returned an invalid response.');
  }

  assertSuccessfulEnvelope(response);
  const data = response['data'] ?? response['DATA'];
  if (data === null || data === undefined) return [];
  if (!Array.isArray(data)) {
    throw new Error('The status API returned an invalid response.');
  }

  const seen = new Set<number>();
  const options: StatusOption[] = [];

  for (const item of data) {
    if (!isRecord(item)) continue;

    const rawId = item['STATUS_ID'];
    const rawLabel = item['STATUS_NAME'];
    const id =
      typeof rawId === 'number' || (typeof rawId === 'string' && rawId.trim())
        ? Number(rawId)
        : NaN;
    const label =
      typeof rawLabel === 'string' || typeof rawLabel === 'number'
        ? String(rawLabel).trim()
        : '';

    if (!Number.isSafeInteger(id) || id <= 0 || !label || seen.has(id)) continue;

    seen.add(id);
    options.push({ id, label });
  }

  return options;
}

/** Feature services talk to the backend through this, never through HttpClient directly. */
@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = inject(API_BASE_URL);
  private statusOptionsRequest?: Observable<StatusOption[]>;

  // CHANGED: optional baseUrl (default API_BASE_URL, so every existing call is unchanged).
  get<T>(path: string, params?: QueryParams, options: BaseUrlOption = {}): Observable<T> {
    return this.http.get<T>(this.url(path, options.baseUrl), { params: new HttpParams({ fromObject: params }) });
  }

  /**
   * GET for an endpoint that answers with a file: the body as a Blob, with the response headers (Content-Type,
   * Content-Disposition) the caller needs to name and save it. A failed request's error body is a Blob as well.
   */
  // CHANGED (new): the Order Management export.
  getFile(path: string, params?: QueryParams): Observable<HttpResponse<Blob>> {
    return this.http.get(this.url(path), {
      params: new HttpParams({ fromObject: params }),
      observe: 'response',
      responseType: 'blob',
    });
  }

  getStatuses(): Observable<StatusOption[]> {
    if (!this.statusOptionsRequest) {
      this.statusOptionsRequest = this.get<unknown>(API_ENDPOINTS.status.get).pipe(
        map(mapStatusOptions),
        shareReplay({ bufferSize: 1, refCount: false }),
      );
    }
    return this.statusOptionsRequest;
  }

  /**
   * `withCredentials` lets the browser store and send cookies for this request even when the API is on
   * another origin (login and refresh use the HttpOnly refresh-token cookie).
   */
  // CHANGED: optional withCredentials (default off, so every other POST is unchanged).
  // CHANGED: optional baseUrl (default API_BASE_URL).
  // CHANGED: optional extra headers (login and refresh send AUTH_TAB_HEADER in development).
  post<T>(
    path: string,
    body: unknown,
    options: { withCredentials?: boolean; headers?: Record<string, string> } & BaseUrlOption = {},
  ): Observable<T> {
    const { baseUrl, ...httpOptions } = options;
    return this.http.post<T>(this.url(path, baseUrl), body, httpOptions);
  }

  postText(path: string, body: unknown): Observable<string> {
    return this.http.post(this.url(path), body, {
      responseType: 'text',
      headers: new HttpHeaders({ 'Content-Type': 'application/json' }),
    });
  }

  put<T>(path: string, body: unknown): Observable<T> {
    return this.http.put<T>(this.url(path), body);
  }

  putText(path: string, body: unknown): Observable<string> {
    return this.http.put(this.url(path), body, {
      responseType: 'text',
      headers: new HttpHeaders({ 'Content-Type': 'application/json' }),
    });
  }

  // CHANGED: optional baseUrl (default API_BASE_URL).
  delete<T>(path: string, body?: unknown, options: BaseUrlOption = {}): Observable<T> {
    return this.http.delete<T>(this.url(path, options.baseUrl), body === undefined ? {} : { body });
  }

  /** DELETE with a JSON body for endpoints whose response is plain text or an unknown shape. */
  deleteText(path: string, body: unknown): Observable<string> {
    return this.http.delete(this.url(path), {
      body,
      responseType: 'text',
      headers: new HttpHeaders({ 'Content-Type': 'application/json' }),
    });
  }

  private url(path: string, baseUrl = this.baseUrl): string {
    return `${baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
  }
}