import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map, throwError } from 'rxjs';
import { API_ENDPOINTS } from '../constants/api-endpoints';
import { ApiService } from './api.service';
import type { ProductImageSource } from './product-image-display.service';
import { isS3ImageKey } from './s3-image.service';

// CHANGED (new): Home screen banners — Admin Banner Management (banner/get, insert, update, delete) and the Home
// hero and promo sections (banner/get with active type filters).

/** STATUS: 1 shows the banner on the Home screen, 0 hides it. */
export type BannerStatus = 0 | 1;

/** BANNER_TYPE: the kinds of banner the API takes (insert and update send one; banner/get sends it back). */
// CHANGED (new)
export type BannerType = 'hero_slider' | 'promo_card' | 'category';

/** Every banner type with its name on screen, in the order the Add / Edit form offers them. */
// CHANGED (new)
export const BANNER_TYPES: readonly { value: BannerType; label: string }[] = [
  { value: 'hero_slider', label: 'Hero Slider' },
  { value: 'promo_card', label: 'Promo Card' },
  { value: 'category', label: 'Category' },
];

/** True for a BANNER_TYPE the API takes ('hero_slider' / 'promo_card', as sent: lower case). */
// CHANGED (new)
export function isBannerType(value: unknown): value is BannerType {
  return BANNER_TYPES.some((type) => type.value === value);
}

/**
 * A banner's BANNER_TYPE on screen: "Hero Slider" / "Promo Card" for the known types (whatever their case), any other
 * value as the API sent it, and "—" when it sent none (a banner saved before the type existed).
 */
// CHANGED (new)
export function bannerTypeLabel(type: string): string {
  const value = type.trim();
  return BANNER_TYPES.find((known) => known.value === value.toLowerCase())?.label ?? (value || '—');
}

/**
 * One banner. The text fields are the contract's (the same names insert and update send). The image is read from the
 * record's image field (see `imageSource`) as an S3 key, a URL or a path, the way ProductImageDisplayService shows it.
 */
export interface Banner extends ProductImageSource {
  id: number;
  title: string;
  subtitle: string;
  description: string;
  buttonText: string;
  buttonUrl: string;
  /** DISPLAY_ORDER; null when the API sends none. */
  displayOrder: number | null;
  /** STATUS; null when the API sends none. */
  status: BannerStatus | null;
  /**
   * BANNER_TYPE as the API sends it (trimmed; a known one in lower case, e.g. "hero_slider"); '' when it sends none.
   * See bannerTypeLabel / isBannerType.
   */
  // CHANGED (new)
  type: string;
}

/** The Add / Edit form's values, as insert and update send them. */
export interface BannerFormValue {
  title: string;
  subtitle: string;
  description: string;
  buttonText: string;
  buttonUrl: string;
  displayOrder: number;
  status: BannerStatus;
  // CHANGED (new): BANNER_TYPE.
  type: BannerType;
}

/** The Admin listing's STATUS filter: -1 every banner (the backend's "all", as BANNER_ID=-1), 1 active, 0 inactive. */
export type BannerStatusFilter = -1 | BannerStatus;

export interface BannerPageQuery {
  status: BannerStatusFilter;
  limit: number;
  offset: number;
}

/** One banner/get page. */
export interface BannerPage {
  /** The page's banners; every banner of the filter when `unpaged`. */
  banners: Banner[];
  /** How many banners the listing has: reported by the API or worked out from a last page; null when unknown. */
  total: number | null;
  /** The API sent more rows than LIMIT, so it does not page: `banners` is the whole list and the screen pages it. */
  unpaged: boolean;
}

/** The multipart field names of banner/insert and banner/update (the contract's keys). */
const FIELD = {
  id: 'BANNER_ID',
  image: 'image',
  title: 'BANNER_TITLE',
  subtitle: 'BANNER_SUBTITLE',
  description: 'BANNER_DESCRIPTION',
  buttonText: 'BUTTON_TEXT',
  buttonUrl: 'BUTTON_URL',
  displayOrder: 'DISPLAY_ORDER',
  status: 'STATUS',
  // CHANGED (new)
  type: 'BANNER_TYPE',
} as const;

/** banner/get's "every banner" ID. */
const ALL_BANNERS = -1;
const SUCCESS_VALUES = ['SUCCESS', 'OK', '200', '201', 'TRUE', '1'];
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function firstText(record: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const value = text(record[key]);
    if (value) return value;
  }
  return '';
}

/** An error page's text that only names the HTTP status, or a route the server does not have. */
const GENERIC_PAGE_MESSAGE =
  /^(bad request|unauthorized|forbidden|not found|payload too large|unsupported media type|internal server error|bad gateway|service unavailable|gateway timeout|cannot [a-z]+ \/.*)$/i;

/**
 * The message of an Express error page (e.g. an upload rejected by the server: "<pre>MulterError: File too large<br>
 * &nbsp;at …</pre>"): its first line without the error name or the stack, as a sentence ("File too large."). Empty when
 * the page has none, or only a generic one ("Internal Server Error").
 */
// CHANGED (new)
function errorPageMessage(html: string): string {
  const firstLine = /<pre>([^<]*)/i.exec(html)?.[1];
  if (!firstLine || typeof DOMParser === 'undefined') return '';
  // Decodes the entities (&quot;, &#39;, …) of the text only: no markup is read.
  const decoded = new DOMParser().parseFromString(firstLine, 'text/html').documentElement.textContent ?? '';
  const message = decoded.replace(/^\s*[A-Za-z]*Error:\s*/, '').replace(/\s+/g, ' ').trim();
  if (!message || message.length > 200 || GENERIC_PAGE_MESSAGE.test(message)) return '';
  const sentence = message.charAt(0).toUpperCase() + message.slice(1);
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

function wholeNumber(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}

function positiveId(value: unknown): number | null {
  const id = wholeNumber(value);
  return id !== null && id > 0 ? id : null;
}

function isPositiveId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/** A BANNER_TYPE as read: a known type in lower case (the API's own spelling), any other text as it is, else ''. */
// CHANGED (new)
function typeValue(value: unknown): string {
  const type = text(value);
  return isBannerType(type.toLowerCase()) ? type.toLowerCase() : type;
}

function statusValue(value: unknown): BannerStatus | null {
  if (value === true) return 1;
  if (value === false) return 0;
  const status = wholeNumber(value);
  return status === 1 || status === 0 ? status : null;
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
 * The banner's image. The contract names only the upload field (`image`), not the field a saved banner sends its image
 * back in, so every text field whose name contains "image" is read: an S3 key ("banners/<file>") is shown through
 * the S3 image API, an http(s) URL as it is, and a path (e.g. "uploads/banners/<file>") through the /uploads route.
 */
function imageSource(record: Record<string, unknown>): ProductImageSource {
  const values = Object.entries(record)
    .filter(([key]) => /image/i.test(key))
    .map(([, value]) => (typeof value === 'string' ? value.trim() : ''))
    .filter(Boolean);
  const imageKey = values.find((value) => isS3ImageKey(value));
  const imageUrl = values.find((value) => /^https?:\/\//i.test(value));
  const imagePath = values.find((value) => !isS3ImageKey(value) && !URL_SCHEME.test(value) && value.includes('/'));
  return {
    ...(imageKey ? { imageKey } : {}),
    ...(imageUrl ? { imageUrl } : {}),
    ...(imagePath ? { imagePath } : {}),
  };
}

/** True when the banner has an image to show. */
export function bannerHasImage(banner: ProductImageSource): boolean {
  return !!(banner.imageKey || banner.imageUrl || banner.imagePath);
}

/** Where a banner's button goes: an in-app path, opened by the router, or an http(s) link, opened in a new tab. */
export type BannerLinkTarget = { kind: 'internal'; url: string } | { kind: 'external'; url: string };

/**
 * A BUTTON_URL as a link target: an in-app path ("/products", "/products?category=3") or a full http(s) URL. Anything
 * else (a protocol-relative "//host", another scheme such as javascript:, spaces or backslashes) is no link.
 */
export function bannerLinkTarget(value: string): BannerLinkTarget | null {
  const url = value.trim();
  if (!url || /[\s\\]/.test(url)) return null;
  if (url.startsWith('/')) return url.startsWith('//') ? null : { kind: 'internal', url };
  try {
    const parsed = new URL(url);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.hostname
      ? { kind: 'external', url }
      : null;
  } catch {
    return null;
  }
}

function mapBanner(value: unknown): Banner {
  if (!isRecord(value)) throw new Error('The banner API returned an invalid banner.');
  const id = positiveId(value[FIELD.id]);
  if (id === null) throw new Error('The banner API returned a banner without a valid BANNER_ID.');
  return {
    id,
    title: text(value[FIELD.title]),
    subtitle: text(value[FIELD.subtitle]),
    description: text(value[FIELD.description]),
    buttonText: text(value[FIELD.buttonText]),
    buttonUrl: text(value[FIELD.buttonUrl]),
    displayOrder: wholeNumber(value[FIELD.displayOrder]),
    status: statusValue(value[FIELD.status]),
    // CHANGED (new)
    type: typeValue(value[FIELD.type]),
    ...imageSource(value),
  };
}

/** Checks the `status` / `success` envelope; throws the API's message (or `fallback`) when it reports a failure. */
function assertSuccess(response: Record<string, unknown>, fallback: string): void {
  const status = response['status'] ?? response['STATUS'];
  const success = response['success'] ?? response['SUCCESS'];
  if ((status !== undefined && !isSuccessful(status)) || (success !== undefined && !isSuccessful(success))) {
    throw new Error(firstText(response, ['message', 'MESSAGE']) || fallback);
  }
}

/**
 * `{ STATUS, MESSAGE, COUNT, DATA }` (banner/active, banner/get) as its banners, in the API's order (a banner listed
 * twice is kept once). DATA may be a list, one banner, or nothing ("No active banners found" sends `DATA: []`).
 */
function mapBannerList(response: unknown, fallback: string): { banners: Banner[]; count: number | null } {
  if (!isRecord(response)) throw new Error('The banner API returned an invalid response.');
  assertSuccess(response, fallback);
  const count = wholeNumber(response['COUNT'] ?? response['total_records'] ?? response['TOTAL_RECORDS']);
  const data = response['data'] ?? response['DATA'];
  if (data === null || data === undefined) return { banners: [], count };
  if (!Array.isArray(data) && !isRecord(data)) throw new Error('The banner API returned an invalid banner list.');
  const byId = new Map<number, Banner>();
  for (const banner of (Array.isArray(data) ? data : [data]).map(mapBanner)) {
    if (!byId.has(banner.id)) byId.set(banner.id, banner);
  }
  return { banners: [...byId.values()], count: count !== null && count >= 0 ? count : null };
}

function compareDisplayOrder(a: Banner, b: Banner): number {
  if (a.displayOrder === null) return b.displayOrder === null ? a.id - b.id : 1;
  if (b.displayOrder === null) return -1;
  return a.displayOrder - b.displayOrder || a.id - b.id;
}

/**
 * One banner/get page. More rows than LIMIT: the API does not page (the whole list). A short page is the last one,
 * which gives the total. A full page has a total only when COUNT can only be one: more than the rows sent (a COUNT of
 * the page's own rows never is) and at least every banner up to this page. Otherwise the total is unknown.
 */
function mapBannerPage(response: unknown, { limit, offset }: BannerPageQuery): BannerPage {
  const { banners, count } = mapBannerList(response, 'Banners could not be loaded.');
  if (banners.length > limit) return { banners, total: banners.length, unpaged: true };
  if (banners.length < limit) {
    // An empty page past the first is beyond the end: unknown here (the screen steps back a page).
    const lastPage = banners.length > 0 || offset === 0;
    return { banners, total: lastPage ? offset + banners.length : null, unpaged: false };
  }
  const seen = offset + banners.length;
  const total = count !== null && count > banners.length && count >= seen ? count : null;
  return { banners, total, unpaged: false };
}

/** An insert / update / delete response: its message, or an error when it reports a failure. */
function mapMutationResponse(response: unknown, fallback: string, failure: string): string {
  if (response === null || response === undefined) return fallback;
  if (typeof response === 'string') {
    const body = response.trim();
    if (!body || SUCCESS_VALUES.includes(body.toUpperCase())) return fallback;
    throw new Error(body);
  }
  if (!isRecord(response)) throw new Error('The banner API returned an invalid response.');
  assertSuccess(response, failure);
  return firstText(response, ['message', 'MESSAGE']) || fallback;
}

/** A form value as it is saved: text trimmed, the title, subtitle and button text with single spaces. */
function cleanValue(value: BannerFormValue): BannerFormValue {
  const singleLine = (input: string): string => input.trim().replace(/\s+/g, ' ');
  return {
    title: singleLine(value.title),
    subtitle: singleLine(value.subtitle),
    description: value.description.trim(),
    buttonText: singleLine(value.buttonText),
    buttonUrl: value.buttonUrl.trim(),
    displayOrder: value.displayOrder,
    status: value.status,
    type: value.type,
  };
}

/**
 * The multipart body of insert / update: BANNER_ID (update), the text fields (every key, '' for an empty optional
 * one, so clearing a field clears it) and BANNER_TYPE, then the image file in `image` (insert; update only when it is
 * replaced). The text fields come first, so a backend reading them while it stores the file already has them.
 */
// CHANGED: BANNER_TYPE after STATUS (the user's Postman insert, 2026-12-10).
function bannerFormData(value: BannerFormValue, image: File | null, bannerId?: number): FormData {
  const body = new FormData();
  if (bannerId !== undefined) body.append(FIELD.id, String(bannerId));
  body.append(FIELD.title, value.title);
  body.append(FIELD.subtitle, value.subtitle);
  body.append(FIELD.description, value.description);
  body.append(FIELD.buttonText, value.buttonText);
  body.append(FIELD.buttonUrl, value.buttonUrl);
  body.append(FIELD.displayOrder, String(value.displayOrder));
  body.append(FIELD.status, String(value.status));
  body.append(FIELD.type, value.type);
  if (image) body.append(FIELD.image, image, image.name);
  return body;
}

function validationError(value: BannerFormValue): RangeError | null {
  if (!value.title) return new RangeError('Banner title is required.');
  if (!Number.isSafeInteger(value.displayOrder) || value.displayOrder < 1) {
    return new RangeError('Display order must be a whole number of 1 or more.');
  }
  if (value.status !== 0 && value.status !== 1) return new RangeError('Banner status must be 1 or 0.');
  // CHANGED (new)
  if (!isBannerType(value.type)) return new RangeError('Banner type must be hero_slider, promo_card or category.');
  return null;
}

/**
 * Home screen banners: the Admin listing and changes (banner/get, insert, update, delete; the access token is added by
 * the auth interceptor) and the Home screen's active banners (banner/active, public, so guests see them too). Insert
 * and update send multipart/form-data through ApiService with no Content-Type of their own: the browser sets it with
 * the multipart boundary.
 */
@Injectable({ providedIn: 'root' })
export class BannerService {
  private readonly api = inject(ApiService);

  /** The Home screen's banners: GET banner/active, in the order the API sends them (inactive ones left out). */
  loadActive(): Observable<Banner[]> {
    return this.api
      .get<unknown>(API_ENDPOINTS.bannerManagement.active)
      .pipe(
        map((response) =>
          mapBannerList(response, 'Banners could not be loaded.').banners.filter((banner) => banner.status !== 0),
        ),
      );
  }

  /** The Home screen's active banners of one type: GET banner/get?BANNER_ID=-1&STATUS=1&BANNER_TYPE=…. */
  loadActiveByType(type: BannerType): Observable<Banner[]> {
    if (!isBannerType(type)) return throwError(() => new RangeError('Banner type must be hero_slider, promo_card or category.'));
    const query = { BANNER_ID: ALL_BANNERS, STATUS: 1, ...(type === 'category' ? { LIMIT: 10, OFFSET: 0 } : {}), BANNER_TYPE: type };
    return this.api
      .get<unknown>(API_ENDPOINTS.bannerManagement.get, query)
      .pipe(
        map((response) =>
          mapBannerList(response, 'Banners could not be loaded.')
            .banners.filter((banner) => banner.status !== 0 && banner.type === type)
            .sort(compareDisplayOrder),
        ),
      );
  }

  /** One Admin listing page: GET banner/get?BANNER_ID=-1&STATUS=…&LIMIT=…&OFFSET=…. */
  loadPage(query: BannerPageQuery): Observable<BannerPage> {
    const { status, limit, offset } = query;
    if (!isPositiveId(limit) || !Number.isSafeInteger(offset) || offset < 0) {
      return throwError(() => new RangeError('LIMIT must be a positive and OFFSET a non-negative safe integer.'));
    }
    return this.api
      .get<unknown>(API_ENDPOINTS.bannerManagement.get, { BANNER_ID: ALL_BANNERS, STATUS: status, LIMIT: limit, OFFSET: offset })
      .pipe(map((response) => mapBannerPage(response, query)));
  }

  /** POST banner/insert (multipart): the text fields, BANNER_TYPE and the image file (required). */
  insertBanner(value: BannerFormValue, image: File | null): Observable<string> {
    const banner = cleanValue(value);
    const invalid = validationError(banner);
    if (invalid) return throwError(() => invalid);
    if (!(image instanceof File) || image.size === 0) return throwError(() => new RangeError('A banner image is required.'));
    return this.api
      .post<unknown>(API_ENDPOINTS.bannerManagement.insert, bannerFormData(banner, image))
      .pipe(map((response) => mapMutationResponse(response, 'Banner added successfully.', 'The banner could not be added.')));
  }

  /**
   * PUT banner/update (multipart): BANNER_ID, the text fields, BANNER_TYPE, and `image` only when a new image replaces
   * the current one (without it the backend keeps the image).
   */
  updateBanner(bannerId: number, value: BannerFormValue, newImage: File | null = null): Observable<string> {
    if (!isPositiveId(bannerId)) return throwError(() => new RangeError('Banner ID must be a positive safe integer.'));
    const banner = cleanValue(value);
    const invalid = validationError(banner);
    if (invalid) return throwError(() => invalid);
    const image = newImage instanceof File && newImage.size > 0 ? newImage : null;
    return this.api
      .put<unknown>(API_ENDPOINTS.bannerManagement.update, bannerFormData(banner, image, bannerId))
      .pipe(
        map((response) => mapMutationResponse(response, 'Banner updated successfully.', 'The banner could not be updated.')),
      );
  }

  /** DELETE banner/delete with `{ BANNER_ID }` as the body. */
  deleteBanner(bannerId: number): Observable<string> {
    if (!isPositiveId(bannerId)) return throwError(() => new RangeError('Banner ID must be a positive safe integer.'));
    return this.api
      .delete<unknown>(API_ENDPOINTS.bannerManagement.delete, { [FIELD.id]: bannerId })
      .pipe(
        map((response) => mapMutationResponse(response, 'Banner deleted successfully.', 'The banner could not be deleted.')),
      );
  }

  /**
   * A readable message for a failed request: the API's message when it sends one (JSON, short text, or the first line
   * of an Express error page, e.g. an upload's "File too large"), else `fallback` with the reason when the status
   * tells it (image too large, image format not accepted, no connection) or the HTTP status.
   */
  // CHANGED: reads Express error pages; 415 and no-connection messages.
  getErrorMessage(error: unknown, fallback = 'The banner request failed. Please try again.'): string {
    if (error instanceof HttpErrorResponse) {
      const raw: unknown = error.error;
      let body: unknown = raw;
      let page = '';
      if (typeof raw === 'string' && raw.trim()) {
        try {
          body = JSON.parse(raw);
        } catch {
          if (raw.trim().length <= 200 && !raw.includes('<')) return raw.trim();
          page = raw;
        }
      }
      if (isRecord(body)) {
        const message = firstText(body, ['message', 'MESSAGE', 'error', 'ERROR']);
        if (message) return message;
      }
      if (error.status === 413) return `${fallback} The image is larger than the server accepts.`;
      if (error.status === 415) return `${fallback} The server does not accept this image format.`;
      const pageMessage = page ? errorPageMessage(page) : '';
      if (pageMessage) return `${fallback} ${pageMessage}`;
      if (error.status === 0) return `${fallback} Check your connection and try again.`;
      return `${fallback} (HTTP ${error.status})`;
    }
    return error instanceof Error && error.message ? error.message : fallback;
  }
}
