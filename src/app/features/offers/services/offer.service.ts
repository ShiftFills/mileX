import { Injectable, inject } from '@angular/core';
import { EMPTY, Observable, defer, expand, map, reduce, throwError } from 'rxjs';
import { API_ENDPOINTS } from '@core/constants/api-endpoints';
import { ApiService } from '@core/services/api.service';
import { Offer, OfferStatus, OfferTarget } from '@shared/models';
import { OFFERS } from '../data/offers';

export type CouponResult = { code: string; discount: number } | { error: string };

/** OFFER_ID that asks offer_discount/get for every offer (-1: all, as in the other listing APIs). */
// CHANGED (new)
const ALL_OFFERS = -1;
/** Rows per offer_discount/get request (LIMIT). */
// CHANGED (new)
export const OFFER_PAGE_SIZE = 50;

/** One offer_discount/get row: an offer, with the product (and its category) this row applies it to. */
// CHANGED (new)
interface OfferRow {
  offerId: number;
  code: string;
  title: string;
  offerType: string;
  discountValue: number;
  minOrderAmount: number;
  maxDiscount: number | null;
  startDate: string;
  endDate: string;
  product?: OfferTarget;
  category?: OfferTarget;
  offerImage?: string;
  offerImageUrl?: string;
  bannerImage?: string;
  bannerImageUrl?: string;
  bannerTitle?: string;
  bannerDescription?: string;
  bannerTag?: string;
  bannerText?: string;
  /** False for STATUS "INACTIVE" (or 0 / false): the offer was switched off. */
  active: boolean;
}

interface OfferRowPage {
  rows: OfferRow[];
  hasNext: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
  if ((typeof value !== 'string' && typeof value !== 'number') || !String(value).trim()) return undefined;
  return String(value).trim();
}

function optionalNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const parsed = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
}

function positiveId(value: unknown): number | undefined {
  const parsed = optionalNumber(value);
  return parsed !== undefined && Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

/** A date the API sends, or '' when it sends none or one that cannot be read (shown as "—", never as a bound). */
function dateText(value: unknown): string {
  const date = text(value);
  return date && Number.isFinite(Date.parse(date)) ? date : '';
}

function isInactiveStatus(value: unknown): boolean {
  if (value === false || value === 0) return true;
  return typeof value === 'string' && ['INACTIVE', '0', 'FALSE'].includes(value.trim().toUpperCase());
}

/** The product or category of a row: its ID, with its name (or "Product #<id>" when the API sends none). */
function target(id: unknown, name: unknown, fallbackLabel: string): OfferTarget | undefined {
  const targetId = positiveId(id);
  if (targetId === undefined) return undefined;
  return { id: String(targetId), name: text(name) ?? `${fallbackLabel} #${targetId}` };
}

/** True for a percentage offer (OFFER_TYPE "PERCENTAGE"); any other type is an amount in ₹. */
// CHANGED (new): shared by the Offers page and applyCoupon.
export function isPercentageOffer(offer: Pick<Offer, 'offerType'>): boolean {
  return /percent/i.test(offer.offerType);
}

/** OFFER_TYPE for people: "PERCENTAGE" -> "Percentage", "FLAT" -> "Flat Amount". */
// CHANGED (new)
export function offerTypeLabel(offerType: string): string {
  if (['FLAT', 'FLAT_AMOUNT'].includes(offerType.trim().toUpperCase())) return 'Flat Amount';
  const words = offerType.trim().toLowerCase().split(/[\s_-]+/).filter(Boolean);
  return words.length ? words.map((word) => word[0].toUpperCase() + word.slice(1)).join(' ') : '—';
}

/** Upcoming before START_DATE, Expired after END_DATE, otherwise Active. A date the API leaves out is no bound. */
function localDateKey(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function isOfferDateOnly(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function offerStatus(startDate: string, endDate: string, active: boolean, now: number): OfferStatus {
  if (!active) return 'Inactive';
  const today = localDateKey(now);
  const upcoming = isOfferDateOnly(startDate)
    ? startDate > today
    : Number.isFinite(Date.parse(startDate)) && now < Date.parse(startDate);
  const expired = isOfferDateOnly(endDate)
    ? endDate < today
    : Number.isFinite(Date.parse(endDate)) && now > Date.parse(endDate);
  if (upcoming) return 'Upcoming';
  if (expired) return 'Expired';
  return 'Active';
}

function mapOfferRow(value: unknown): OfferRow {
  if (!isRecord(value)) throw new Error('The offers API returned an invalid offer.');
  const offerId = positiveId(value['OFFER_ID']);
  if (offerId === undefined) throw new Error('The offers API returned an offer without a valid OFFER_ID.');
  const discountValue = optionalNumber(value['DISCOUNT_VALUE']);
  if (discountValue === undefined || discountValue < 0) {
    throw new Error('The offers API returned an offer with an invalid discount value.');
  }
  const minOrderAmount = optionalNumber(value['MINIMUM_ORDER_AMOUNT']) ?? 0;
  if (minOrderAmount < 0) throw new Error('The offers API returned an offer with an invalid minimum order amount.');
  const maxDiscount = optionalNumber(value['MAXIMUM_DISCOUNT']);
  const code = text(value['OFFER_CODE']) ?? '';
  const product = target(value['PRODUCT_ID'], value['PRODUCT_NAME'], 'Product');
  const category = target(value['CATEGORY_ID'], value['CATEGORY_NAME'], 'Category');
  return {
    offerId,
    code,
    title: text(value['OFFER_NAME']) ?? (code || `Offer #${offerId}`),
    offerType: text(value['OFFER_TYPE']) ?? '',
    discountValue,
    minOrderAmount,
    maxDiscount: maxDiscount !== undefined && maxDiscount > 0 ? maxDiscount : null,
    startDate: dateText(value['START_DATE']),
    endDate: dateText(value['END_DATE']),
    ...(product ? { product } : {}),
    ...(category ? { category } : {}),
    ...(text(value['OFFER_IMAGE']) ? { offerImage: text(value['OFFER_IMAGE']) } : {}),
    ...(text(value['OFFER_IMAGE_URL']) ? { offerImageUrl: text(value['OFFER_IMAGE_URL']) } : {}),
    ...(text(value['BANNER_IMAGE']) ? { bannerImage: text(value['BANNER_IMAGE']) } : {}),
    ...(text(value['BANNER_IMAGE_URL']) ? { bannerImageUrl: text(value['BANNER_IMAGE_URL']) } : {}),
    ...(text(value['BANNER_TITLE']) ? { bannerTitle: text(value['BANNER_TITLE']) } : {}),
    ...(text(value['BANNER_DESCRIPTION']) ? { bannerDescription: text(value['BANNER_DESCRIPTION']) } : {}),
    ...(text(value['BANNER_TAG']) ? { bannerTag: text(value['BANNER_TAG']) } : {}),
    ...(text(value['BANNER_TEXT']) ? { bannerText: text(value['BANNER_TEXT']) } : {}),
    active: !isInactiveStatus(value['STATUS']),
  };
}

/**
 * One offer_discount/get page. Success is `status: "SUCCESS"` (or `success: true`); `data: null` or no `data` is an
 * empty page. Without a reported total_records, the page is the last one when it has fewer rows than LIMIT.
 */
function mapOfferRowPage(response: unknown, limit: number, offset: number): OfferRowPage {
  if (!isRecord(response)) throw new Error('The offers API returned an invalid response.');
  const status = response['status'] ?? response['STATUS'];
  const success = response['success'] ?? response['SUCCESS'];
  const succeeded = (value: unknown): boolean =>
    value === undefined || value === true || value === 1 ||
    (typeof value === 'string' && ['SUCCESS', 'OK', 'TRUE', '1', '200'].includes(value.trim().toUpperCase()));
  if (status === undefined && success === undefined) throw new Error('The offers API returned an invalid response.');
  if (!succeeded(status) || !succeeded(success)) {
    throw new Error(text(response['message'] ?? response['MESSAGE']) ?? 'The offers could not be loaded.');
  }

  const data = response['data'] ?? response['DATA'];
  if (data !== null && data !== undefined && !Array.isArray(data)) {
    throw new Error('The offers API returned an invalid offer list.');
  }
  const records = Array.isArray(data) ? data : [];
  const reported = optionalNumber(response['total_records'] ?? response['TOTAL_RECORDS']);
  const total = reported !== undefined && Number.isSafeInteger(reported) && reported >= 0 ? reported : undefined;
  return {
    rows: records.map(mapOfferRow),
    hasNext: total !== undefined ? offset + records.length < total : records.length === limit,
  };
}

/**
 * The offers of these rows, in the order their first row came. Rows with the same OFFER_ID are one offer: every
 * product and category they name is kept (each once), including offers switched off in Admin.
 */
// CHANGED (new): an offer for several products arrives as several rows with the same OFFER_ID.
function groupOfferRows(rows: readonly OfferRow[], now: number): Offer[] {
  const offers = new Map<number, Offer>();
  for (const row of rows) {
    let offer = offers.get(row.offerId);
    if (!offer) {
      offer = {
        id: String(row.offerId),
        code: row.code,
        title: row.title,
        offerType: row.offerType,
        discountValue: row.discountValue,
        minOrderAmount: row.minOrderAmount,
        maxDiscount: row.maxDiscount,
        startDate: row.startDate,
        endDate: row.endDate,
        products: [],
        categories: [],
        status: offerStatus(row.startDate, row.endDate, row.active, now),
        ...(row.offerImage ? { offerImage: row.offerImage } : {}),
        ...(row.offerImageUrl ? { offerImageUrl: row.offerImageUrl } : {}),
        ...(row.bannerImage ? { bannerImage: row.bannerImage } : {}),
        ...(row.bannerImageUrl ? { bannerImageUrl: row.bannerImageUrl } : {}),
        ...(row.bannerTitle ? { bannerTitle: row.bannerTitle } : {}),
        ...(row.bannerDescription ? { bannerDescription: row.bannerDescription } : {}),
        ...(row.bannerTag ? { bannerTag: row.bannerTag } : {}),
        ...(row.bannerText ? { bannerText: row.bannerText } : {}),
      };
      offers.set(row.offerId, offer);
    }
    if (!offer.offerImage && row.offerImage) offer.offerImage = row.offerImage;
    if (!offer.offerImageUrl && row.offerImageUrl) offer.offerImageUrl = row.offerImageUrl;
    if (!offer.bannerImage && row.bannerImage) offer.bannerImage = row.bannerImage;
    if (!offer.bannerImageUrl && row.bannerImageUrl) offer.bannerImageUrl = row.bannerImageUrl;
    if (!offer.bannerTitle && row.bannerTitle) offer.bannerTitle = row.bannerTitle;
    if (!offer.bannerDescription && row.bannerDescription) offer.bannerDescription = row.bannerDescription;
    if (!offer.bannerTag && row.bannerTag) offer.bannerTag = row.bannerTag;
    if (!offer.bannerText && row.bannerText) offer.bannerText = row.bannerText;
    // CHANGED: each product keeps the category of its own row (filled in from a later row if its first had none).
    const { product, category } = row;
    if (product) {
      const known = offer.products.find((entry) => entry.id === product.id);
      if (!known) offer.products.push(category ? { ...product, category } : { ...product });
      else if (!known.category && category) known.category = category;
    }
    if (category && !offer.categories.some((known) => known.id === category.id)) offer.categories.push(category);
  }
  return [...offers.values()];
}

/** Identifies a row, so a page that repeats rows (an API that ignores OFFSET) adds nothing. */
function rowKey(row: OfferRow): string {
  return `${row.offerId}|${row.product?.id ?? ''}|${row.category?.id ?? ''}`;
}

@Injectable({ providedIn: 'root' })
export class OfferService {
  private readonly api = inject(ApiService);

  // CHANGED: the cart's coupon box only; the Offers page lists offer_discount/get (loadOffers).
  /** Demo offers behind applyCoupon until a coupon API exists. */
  readonly offers: readonly Offer[] = OFFERS;

  /**
   * Every offer from `offer_discount/get?OFFER_ID=-1&LIMIT=50&OFFSET=…`, grouped by OFFER_ID.
   * Grouping all rows keeps an offer whose rows span two pages as one offer with all of its products.
   */
  // CHANGED (new)
  // CHANGED: the paging moved to loadRows (shared with loadOffer).
  loadOffers(): Observable<Offer[]> {
    return this.loadRows(ALL_OFFERS).pipe(map((rows) => groupOfferRows(rows, Date.now())));
  }

  /**
   * One offer with every product and category it applies to, from `offer_discount/get?OFFER_ID=<id>&LIMIT=50&OFFSET=…`
   * (the listing with OFFER_ID=-1 may leave the products out). Only rows of that OFFER_ID are used, so another
   * offer's products are never included. Null when the API has no row for it.
   */
  // CHANGED (new): an offer's product list, opened with its card's arrow.
  loadOffer(offerId: string | number): Observable<Offer | null> {
    const id = Number(offerId);
    if (!String(offerId).trim() || !Number.isSafeInteger(id) || id <= 0) {
      return throwError(() => new RangeError('Offer ID must be a positive safe integer.'));
    }
    return this.loadRows(id).pipe(
      map((rows) => groupOfferRows(rows.filter((row) => row.offerId === id), Date.now())[0] ?? null),
    );
  }

  /**
   * The rows of offer_discount/get for this OFFER_ID (-1: every offer). LIMIT and OFFSET count rows (one per offer
   * and product), so pages are read until the API reports no next page or a page brings no new row.
   */
  // CHANGED (new): was the body of loadOffers.
  private loadRows(offerId: number): Observable<OfferRow[]> {
    return defer(() => {
      const seen = new Set<string>();
      const loadPage = (pageIndex: number) => {
        const offset = pageIndex * OFFER_PAGE_SIZE;
        return this.api
          .get<unknown>(API_ENDPOINTS.offerDiscount.get, { OFFER_ID: offerId, LIMIT: OFFER_PAGE_SIZE, OFFSET: offset })
          .pipe(
            map((response) => {
              const page = mapOfferRowPage(response, OFFER_PAGE_SIZE, offset);
              const added = page.rows.filter((row) => {
                const key = rowKey(row);
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
              });
              return { pageIndex, hasNext: page.hasNext, added };
            }),
          );
      };

      return loadPage(0).pipe(
        expand(({ pageIndex, hasNext, added }) =>
          hasNext && added.length > 0 ? loadPage(pageIndex + 1) : EMPTY,
        ),
        reduce((rows, { added }) => [...rows, ...added], [] as OfferRow[]),
      );
    });
  }

  /** Validates a coupon code against the active offers and returns the discount for `subtotal`. */
  applyCoupon(code: string, subtotal: number): CouponResult {
    const normalized = code.trim().toUpperCase();
    if (!normalized) return { error: 'Enter a coupon code.' };

    const offer = this.offers.find((candidate) => candidate.code.toUpperCase() === normalized);
    if (!offer) return { error: 'This coupon code is not valid.' };
    if (offer.status !== 'Active') return { error: 'This coupon is not active right now.' };
    if (subtotal < offer.minOrderAmount) {
      const shortfall = (offer.minOrderAmount - subtotal).toLocaleString('en-IN');
      return { error: `Add items worth ₹${shortfall} more to use this coupon.` };
    }

    // CHANGED: isPercentageOffer (same test as before); an offer without a cap (maxDiscount null) is not capped.
    const raw = isPercentageOffer(offer) ? (subtotal * offer.discountValue) / 100 : offer.discountValue;
    return { code: offer.code, discount: Math.min(Math.round(raw), offer.maxDiscount ?? Infinity, subtotal) };
  }
}
