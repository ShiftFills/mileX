import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Observable, Subscription, finalize, map, share, tap, throwError } from 'rxjs';
import { API_ENDPOINTS } from '@core/constants/api-endpoints';
import { ApiService } from '@core/services/api.service';
import { AuthService } from '@core/services/auth.service';
import { MasterDataSyncService } from '@core/services/master-data-sync.service';
import { ProductImageSource } from '@core/services/product-image-display.service';
import { isS3ImageKey } from '@core/services/s3-image.service';

export type LogoStatus = number | string | boolean | null;

export interface OrganizationLogo {
  id: number;
  logo: string | null;
  logoUrl: string | null;
  imageSource: ProductImageSource;
  fallbackImageSource: ProductImageSource | null;
  status: LogoStatus;
  createdBy: string | null;
  createdAt: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface LogoListQuery {
  id?: number | null;
  activeOnly?: boolean;
}

export interface LogoMutationResult {
  logo: OrganizationLogo;
  message: string;
}

export type LogoInsertResult = LogoMutationResult;

export const LOGO_ALLOWED_MIME_TYPE_PREFIXES = ['image/'] as const;
export const LOGO_FILE_ACCEPT = LOGO_ALLOWED_MIME_TYPE_PREFIXES.map((prefix) => `${prefix}*`).join(',');
export const MAX_LOGO_FILE_SIZE_BYTES = 2 * 1024 * 1024;

export function logoFileValidationError(file: unknown): string | null {
  if (
    !(file instanceof File) ||
    !LOGO_ALLOWED_MIME_TYPE_PREFIXES.some((prefix) => file.type.toLowerCase().startsWith(prefix))
  ) {
    return 'Choose an image file.';
  }
  if (file.size === 0) return 'The selected image is empty. Choose another file.';
  if (file.size > MAX_LOGO_FILE_SIZE_BYTES) return 'The logo must be 2 MB or smaller.';
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  return String(value).trim() || null;
}

function positiveId(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function mapLogo(value: unknown): OrganizationLogo {
  if (!isRecord(value)) throw new Error('The logo API returned an invalid logo.');
  const id = positiveId(value['ORG_LOGO_ID']);
  if (id === null) throw new Error('The logo API returned a logo without a valid ID.');

  const logo = text(value['LOGO']);
  const logoUrl = text(value['LOGO_URL']);
  const keySource = logo && isS3ImageKey(logo) ? { imageKey: logo } : null;
  const imageSource: ProductImageSource = logoUrl
    ? { imageUrl: logoUrl }
    : keySource ?? { imagePath: logo ?? undefined };
  const rawStatus = value['STATUS'];
  const status =
    typeof rawStatus === 'number' || typeof rawStatus === 'string' || typeof rawStatus === 'boolean'
      ? rawStatus
      : null;

  return {
    id,
    logo,
    logoUrl,
    imageSource,
    fallbackImageSource: logoUrl ? keySource : null,
    status,
    createdBy: text(value['CREATED_BY']),
    createdAt: text(value['CREATED_AT']),
    updatedBy: text(value['UPDATED_BY']),
    updatedAt: text(value['UPDATED_AT']),
  };
}

function responseMessage(value: Record<string, unknown>, fallback: string): string {
  return text(value['message']) || fallback;
}

function mapLogoList(value: unknown): OrganizationLogo[] {
  if (!isRecord(value)) throw new Error('The logo API returned an invalid response.');
  if (value['success'] !== true) {
    throw new Error(responseMessage(value, 'Logos could not be loaded.'));
  }
  const data = value['data'];
  if (data === null || data === undefined) return [];
  // CHANGED: a row without a valid ORG_LOGO_ID (e.g. `data: {}` when there is no logo) is no logo, not an error.
  return (Array.isArray(data) ? data : [data]).filter(hasLogoId).map(mapLogo);
}

function hasLogoId(value: unknown): boolean {
  return isRecord(value) && positiveId(value['ORG_LOGO_ID']) !== null;
}

function mapLogoMutationResponse(value: unknown, failureMessage: string, successMessage: string): LogoMutationResult {
  if (!isRecord(value)) throw new Error('The logo API returned an invalid response.');
  if (value['success'] !== true) {
    throw new Error(responseMessage(value, failureMessage));
  }
  return {
    logo: mapLogo(value['data']),
    message: text(value['message']) || successMessage,
  };
}

function mapDeleteResponse(value: unknown): string {
  if (!isRecord(value)) throw new Error('The logo API returned an invalid response.');
  if (value['success'] !== true) {
    throw new Error(responseMessage(value, 'The logo could not be deleted.'));
  }
  return text(value['message']) || 'Organization logo deleted successfully.';
}

function isPositiveId(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

/**
 * The `id` that asks logo/get for every logo, as the API's other lists use -1. Logo Management lists the active logos
 * and the store header shows the newest of them (pickActiveLogo), both with exactly `GET logo/get?id=-1&status=1`
 * (the user's rule, 2026-12-09; never `logo/get` without parameters).
 */
// CHANGED: was ORGANIZATION_LOGO_ID = 1 (logo/get?id=1&status=1); the user asked for id=-1.
// CHANGED: the store header uses it again (the user's choice, 2026-12-09: the latest active logo, not logo ID 1,
// which no longer exists on dev); HOME_LOGO_ID = 1 is gone.
export const ALL_LOGOS_ID = -1;

/** Query parameters of a pre-signed URL (S3 Signature V4 or V2): another parameter would break its signature. */
const SIGNED_URL_PARAMS = ['X-Amz-Signature', 'X-Amz-Credential', 'Signature', 'AWSAccessKeyId'];

/**
 * The URL a logo's image is shown from: its LOGO_URL when that is an http(s) URL, else null (missing or invalid).
 * An unsigned URL gets the logo's last change (UPDATED_AT, else CREATED_AT) as `v`, so a logo replaced at the same
 * URL is not shown from the browser's cache. A pre-signed URL is kept exactly as sent (it changes with each answer).
 */
// CHANGED (new): the user's "handle browser caching" rule for the Home header logo.
export function logoImageUrl(logo: Pick<OrganizationLogo, 'logoUrl' | 'updatedAt' | 'createdAt'>): string | null {
  const raw = logo.logoUrl?.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const version = Date.parse(logo.updatedAt ?? logo.createdAt ?? '');
  if (Number.isNaN(version) || SIGNED_URL_PARAMS.some((name) => url.searchParams.has(name))) return raw;
  url.searchParams.set('v', String(version));
  return url.toString();
}

/** A request the API did not answer about logos: not allowed (401 / 403), unreachable (0) or a server error. */
function isUnansweredLogoRequest(error: unknown): boolean {
  return (
    error instanceof HttpErrorResponse &&
    (error.status === 0 || error.status === 401 || error.status === 403 || error.status >= 500)
  );
}

/** STATUS 1 is an active logo, as `logo/get?status=1` filters them ("1", true and "ACTIVE" count too). */
export function isActiveLogo(logo: Pick<OrganizationLogo, 'status'>): boolean {
  return statusIs(logo.status, 1, true, ['1', 'ACTIVE']);
}

/** STATUS 0 is an inactive logo ("0", false and "INACTIVE" count too). */
export function isInactiveLogo(logo: Pick<OrganizationLogo, 'status'>): boolean {
  return statusIs(logo.status, 0, false, ['0', 'INACTIVE']);
}

function statusIs(status: LogoStatus, number: number, flag: boolean, texts: readonly string[]): boolean {
  if (typeof status === 'string') return texts.includes(status.trim().toUpperCase());
  return status === number || status === flag;
}

/** A logo's newest change (UPDATED_AT, else CREATED_AT) in ms; 0 when it has no readable date. */
function logoTimestamp(logo: OrganizationLogo): number {
  const time = Date.parse(logo.updatedAt ?? logo.createdAt ?? '');
  return Number.isNaN(time) ? 0 : time;
}

/**
 * The logo the storefront shows out of the active ones: the most recently updated or uploaded, and the highest
 * ORG_LOGO_ID when the dates tie or are missing. Null when no logo is active.
 */


export function pickActiveLogo(logos: readonly OrganizationLogo[]): OrganizationLogo | null {
  return logos
    .filter(isActiveLogo)
    .reduce<OrganizationLogo | null>((best, logo) => {
      if (!best) return logo;
      const difference = logoTimestamp(logo) - logoTimestamp(best);
      return difference > 0 || (difference === 0 && logo.id > best.id) ? logo : best;
    }, null);
}

@Injectable({ providedIn: 'root' })
export class LogoManagementService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  // CHANGED (new): tells the app's other tabs about a saved logo change, and this tab about theirs.
  private readonly masterData = inject(MasterDataSyncService);

  // ---- The storefront's logo (CHANGED (new)) ----
  private readonly _activeLogo = signal<OrganizationLogo | null>(null);
  /**
   * The active logo the storefront header and footer and the Admin and Seller toolbars show (the newest in
   * `logo/get?id=-1&status=1`), shared app-wide; null until it has loaded and when there is none: each then shows its
   * default logo. A failed request (a guest got 401 before the backend opened logo/get) keeps the logo already known.
   */
  // CHANGED: the newest active logo of logo/get?id=-1&status=1 (the user's choice; it was logo/get?id=1&status=1).
  // CHANGED: the Admin and Seller toolbars show it too.
  readonly activeLogo = this._activeLogo.asReadonly();
  /** The session (guest or signed in) the active logo was last requested for; undefined before the first request. */
  private activeLogoSession: string | undefined;
  private activeLogoRequest?: Subscription;
  /**
   * `logo/get?id=-1&status=1` while its answer is on the way, so the toolbar and Logo Management asking together (a
   * refresh on that screen, or another tab's change) send one request.
   */
  // CHANGED (new)
  private logoListRequest: Observable<OrganizationLogo[]> | null = null;

  constructor() {
    // CHANGED (new): another tab uploaded, replaced or deleted a logo. Once this tab is shown, the logo it shows is read
    // again (Logo Management on show reloads its listing too, sharing that request). Nothing is posted back.
    // A request already on the way may predate that change, so it is not shared any more.
    this.masterData.changes('logos').pipe(takeUntilDestroyed()).subscribe(() => {
      this.logoListRequest = null;
      if (this.activeLogoSession !== undefined) this.refreshActiveLogo();
    });
  }

  /**
   * The active organization logos, as Logo Management lists them: `GET logo/get?id=-1&status=1`. Empty when there is
   * none. Callers asking while a request is on the way share it.
   */
  // CHANGED (new)
  // CHANGED: id=-1 (every active logo), the user's request; it was id=1.
  // CHANGED: the store header's request too (it shows the newest of these logos); getHomeLogos (id=1) is gone.
  // CHANGED: one request at a time (shared); the toolbars ask for the logo on every Admin screen, Logo Management too.
  getOrganizationLogos(): Observable<OrganizationLogo[]> {
    if (this.logoListRequest) return this.logoListRequest;
    const request: Observable<OrganizationLogo[]> = this.getLogos({ id: ALL_LOGOS_ID, activeOnly: true }).pipe(
      finalize(() => {
        if (this.logoListRequest === request) this.logoListRequest = null;
      }),
      share(),
    );
    this.logoListRequest = request;
    return request;
  }

  /**
   * Loads the active logo once per session: one `logo/get?id=-1&status=1` for a guest and one after signing in or
   * out, shared by every header. Does nothing while that answer is cached or still loading. A page refresh starts a
   * new session, so it always shows the latest logo.
   */
  loadActiveLogo(): void {
    if (this.activeLogoSession === this.session()) return;
    this.refreshActiveLogo();
  }

  /**
   * Logo Management's answer to that same request (`logo/get?id=-1&status=1`): the store header shows its newest
   * active logo, with no second request. Called on every listing load, so an upload, replace or delete shows at once.
   */
  // CHANGED (new again): Home and the listing share one request (the user's choice, 2026-12-09).
  useLogoList(logos: readonly OrganizationLogo[]): void {
    this.activeLogoRequest?.unsubscribe();
    this.activeLogoSession = this.session();
    this._activeLogo.set(pickActiveLogo(logos));
  }

  /** Loads the active logo again (`logo/get?id=-1&status=1`). */
  refreshActiveLogo(): void {
    this.activeLogoRequest?.unsubscribe();
    this.activeLogoSession = this.session();
    this.activeLogoRequest = this.getOrganizationLogos().subscribe({
      next: (logos) => this._activeLogo.set(pickActiveLogo(logos)),
      // Not allowed (a guest's 401) or not answered: the header keeps the logo it has, else its default. Any other
      // failure (e.g. 404, or the API's own "no logo" answer) means there is no logo to show. The next session asks again.
      error: (error: unknown) => {
        if (!isUnansweredLogoRequest(error)) this._activeLogo.set(null);
      },
    });
  }

  private session(): string {
    return this.auth.isAuthenticated() ? `user:${this.auth.userId() ?? ''}` : 'guest';
  }

  getLogos(query: LogoListQuery = {}): Observable<OrganizationLogo[]> {
    const id = query.id ?? null;
    // CHANGED: ALL_LOGOS_ID (-1) is the API's "every logo" value, not a logo's ID.
    if (id !== null && id !== ALL_LOGOS_ID && !isPositiveId(id)) {
      return throwError(() => new RangeError('Logo ID must be a positive whole number.'));
    }

    const params: Record<string, number> = {};
    if (id !== null) params['id'] = id;
    if (query.activeOnly) params['status'] = 1;

    return this.api.get<unknown>(API_ENDPOINTS.logoManagement.get, params).pipe(map(mapLogoList));
  }

  insertLogo(file: File): Observable<LogoMutationResult> {
    const validationError = logoFileValidationError(file);
    if (validationError) return throwError(() => new RangeError(validationError));
    const body = new FormData();
    body.append('logo', file, file.name);
    return this.api
      .post<unknown>(API_ENDPOINTS.logoManagement.insert, body)
      .pipe(
        map((response) => mapLogoMutationResponse(
          response,
          'The logo could not be uploaded.',
          'Organization logo uploaded successfully.',
        )),
        tap(() => this.logosChanged()),
      );
  }

  updateLogo(logoId: number, file: File): Observable<LogoMutationResult> {
    if (!isPositiveId(logoId)) {
      return throwError(() => new RangeError('Logo ID must be a positive whole number.'));
    }
    const validationError = logoFileValidationError(file);
    if (validationError) return throwError(() => new RangeError(validationError));
    const body = new FormData();
    body.append('logo', file, file.name);
    return this.api
      .put<unknown>(`${API_ENDPOINTS.logoManagement.update}/${logoId}`, body)
      .pipe(
        map((response) => mapLogoMutationResponse(
          response,
          'The logo could not be updated.',
          'Organization logo updated successfully.',
        )),
        tap(() => this.logosChanged()),
      );
  }

  deleteLogo(logoId: number): Observable<string> {
    if (!isPositiveId(logoId)) {
      return throwError(() => new RangeError('Logo ID must be a positive whole number.'));
    }
    return this.api
      .delete<unknown>(`${API_ENDPOINTS.logoManagement.delete}/${logoId}`)
      .pipe(map(mapDeleteResponse), tap(() => this.logosChanged()));
  }

  /**
   * After a saved upload, replace or delete: a listing request sent before it is no longer shared (its answer may not
   * have the change), and the app's other open tabs are told (MasterDataSyncService), so their logo changes too.
   * This tab shows the change through Logo Management's reload (useLogoList), as before.
   */
  // CHANGED (new): cross-tab logo sync.
  private logosChanged(): void {
    this.logoListRequest = null;
    this.masterData.publish('logos');
  }
}
