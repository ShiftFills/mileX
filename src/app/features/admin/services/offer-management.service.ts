import { Injectable, inject } from '@angular/core';
import { EMPTY, Observable, defer, expand, map, reduce, throwError } from 'rxjs';
import { API_ENDPOINTS } from '@core/constants/api-endpoints';
import { ApiService } from '@core/services/api.service';
import { ProductCatalogService, ProductListingStatus } from '@core/services/product-catalog.service';
import { Product } from '@shared/models';

export interface ManagedOffer {
  id: number;
  name: string;
  code: string;
  image: string;
  imageUrl: string;
  bannerImage: string;
  bannerImageUrl: string;
  bannerTitle: string;
  bannerDescription: string;
  bannerTag: string;
  bannerText: string;
  type: 'FLAT' | 'PERCENTAGE';
  discountValue: number;
  minimumOrderAmount: number;
  maximumDiscount: number;
  startDate: string;
  endDate: string;
  productIds: number[];
  categoryIds: number[];
  status: 'ACTIVE' | 'INACTIVE';
}

export interface OfferWriteValue extends Omit<ManagedOffer, 'id' | 'image' | 'imageUrl' | 'bannerImage' | 'bannerImageUrl'> {
  id?: number;
  imageFile: File | null;
  bannerImageFile: File | null;
}

export interface OfferPage {
  offers: ManagedOffer[];
  total?: number;
  hasNext: boolean;
}

const OFFER_PAGE_SIZE = 10;
const OFFER_DETAIL_PAGE_SIZE = 50;
const MAX_OFFER_DETAIL_PAGES = 20;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function numberValue(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function positiveId(value: unknown): number | undefined {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

function idList(value: unknown, idField: 'PRODUCT_ID' | 'CATEGORY_ID'): number[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const raw = isRecord(entry) ? entry[idField] ?? entry['ID'] ?? entry['id'] : entry;
    const id = positiveId(raw);
    return id === undefined ? [] : [id];
  });
}

function mapOffer(value: unknown): ManagedOffer {
  if (!isRecord(value)) throw new Error('The offers API returned an invalid offer.');
  const id = positiveId(value['OFFER_ID']);
  if (id === undefined) throw new Error('The offers API returned an offer without a valid ID.');
  const type = text(value['OFFER_TYPE']).toUpperCase();
  const status = text(value['STATUS']).toUpperCase();
  const productId = positiveId(value['PRODUCT_ID']);
  const categoryId = positiveId(value['CATEGORY_ID']);
  return {
    id,
    name: text(value['OFFER_NAME']),
    code: text(value['OFFER_CODE']),
    image: text(value['OFFER_IMAGE']),
    imageUrl: text(value['OFFER_IMAGE_URL']),
    bannerImage: text(value['BANNER_IMAGE']),
    bannerImageUrl: text(value['BANNER_IMAGE_URL']),
    bannerTitle: text(value['BANNER_TITLE']),
    bannerDescription: text(value['BANNER_DESCRIPTION']),
    bannerTag: text(value['BANNER_TAG']),
    bannerText: text(value['BANNER_TEXT']),
    type: type === 'PERCENTAGE' ? 'PERCENTAGE' : 'FLAT',
    discountValue: numberValue(value['DISCOUNT_VALUE']),
    minimumOrderAmount: numberValue(value['MINIMUM_ORDER_AMOUNT']),
    maximumDiscount: numberValue(value['MAXIMUM_DISCOUNT']),
    startDate: text(value['START_DATE']),
    endDate: text(value['END_DATE']),
    productIds: [...new Set([...idList(value['PRODUCTS'], 'PRODUCT_ID'), ...(productId === undefined ? [] : [productId])])],
    categoryIds: [...new Set([...idList(value['CATEGORIES'], 'CATEGORY_ID'), ...(categoryId === undefined ? [] : [categoryId])])],
    status: status === 'INACTIVE' || status === '0' ? 'INACTIVE' : 'ACTIVE',
  };
}

function offerPage(response: unknown, limit: number, offset: number): OfferPage {
  if (!isRecord(response)) throw new Error('The offers API returned an invalid response.');
  const status = response['status'] ?? response['STATUS'] ?? response['success'] ?? response['SUCCESS'];
  if (status !== undefined && !['SUCCESS', 'OK', '200', '201', 'TRUE', '1'].includes(String(status).toUpperCase())) {
    throw new Error(text(response['message'] ?? response['MESSAGE']) || 'Offers could not be loaded.');
  }
  const data = response['data'] ?? response['DATA'];
  if (data !== null && data !== undefined && !Array.isArray(data)) {
    throw new Error('The offers API returned an invalid offer list.');
  }
  const offers = (Array.isArray(data) ? data : []).map(mapOffer);
  const rawTotal = response['total_records'] ?? response['TOTAL_RECORDS'];
  const reported = rawTotal === undefined || rawTotal === null || rawTotal === '' ? undefined : Number(rawTotal);
  const total = reported !== undefined && Number.isSafeInteger(reported) && reported >= 0 ? reported : undefined;
  return {
    offers,
    total,
    hasNext: total !== undefined ? offset + offers.length < total : offers.length === limit,
  };
}

function offerRowKey(offer: ManagedOffer): string {
  return `${offer.id}|${offer.productIds.join(',')}|${offer.categoryIds.join(',')}`;
}

function mergeOfferRows(rows: readonly ManagedOffer[], offerId: number): ManagedOffer | null {
  const matching = rows.filter((offer) => offer.id === offerId);
  const first = matching[0];
  if (!first) return null;
  const firstText = (key: 'image' | 'imageUrl' | 'bannerImage' | 'bannerImageUrl' | 'bannerTitle' | 'bannerDescription' | 'bannerTag' | 'bannerText') =>
    matching.find((offer) => offer[key])?.[key] ?? '';
  return {
    ...first,
    image: firstText('image'),
    imageUrl: firstText('imageUrl'),
    bannerImage: firstText('bannerImage'),
    bannerImageUrl: firstText('bannerImageUrl'),
    bannerTitle: firstText('bannerTitle'),
    bannerDescription: firstText('bannerDescription'),
    bannerTag: firstText('bannerTag'),
    bannerText: firstText('bannerText'),
    productIds: [...new Set(matching.flatMap((offer) => offer.productIds))],
    categoryIds: [...new Set(matching.flatMap((offer) => offer.categoryIds))],
  };
}

function successful(response: unknown, fallback: string): string {
  if (typeof response === 'string') {
    const body = response.trim();
    if (body.startsWith('{')) {
      try {
        return successful(JSON.parse(body), fallback);
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    }
    if (/^(SUCCESS|OK|200|201)$/i.test(body)) return fallback;
    if (/\b(fail|error|invalid|could not|unable)\b/i.test(body)) throw new Error(body);
    return body || fallback;
  }
  if (!isRecord(response)) throw new Error('The offer API returned an invalid response.');
  const status = response['status'] ?? response['STATUS'] ?? response['success'] ?? response['SUCCESS'];
  const message = text(response['message'] ?? response['MESSAGE'] ?? response['error'] ?? response['ERROR']);
  if (
    response['error'] === true ||
    response['ERROR'] === true ||
    (status !== undefined && !['SUCCESS', 'OK', '200', '201', 'TRUE', '1'].includes(String(status).toUpperCase()))
  ) {
    throw new Error(message || fallback);
  }
  if (status === undefined && !message) throw new Error('The offer API returned an unrecognized response.');
  return message && !/^(SUCCESS|OK|200|201)$/i.test(message) ? message : fallback;
}

@Injectable({ providedIn: 'root' })
export class OfferManagementService {
  private readonly api = inject(ApiService);
  private readonly catalog = inject(ProductCatalogService);

  loadPage(page: number): Observable<OfferPage> {
    const offset = (page - 1) * OFFER_PAGE_SIZE;
    return this.api.get<unknown>(API_ENDPOINTS.offerDiscount.get, {
      OFFER_ID: -1,
      LIMIT: OFFER_PAGE_SIZE,
      OFFSET: offset,
    }).pipe(map((response) => offerPage(response, OFFER_PAGE_SIZE, offset)));
  }

  loadOffer(offerId: number): Observable<ManagedOffer | null> {
    if (!Number.isSafeInteger(offerId) || offerId <= 0) {
      return throwError(() => new RangeError('Offer ID must be a positive safe integer.'));
    }

    return defer(() => {
      const seen = new Set<string>();
      const loadPage = (pageIndex: number) => {
        const offset = pageIndex * OFFER_DETAIL_PAGE_SIZE;
        return this.api.get<unknown>(API_ENDPOINTS.offerDiscount.get, {
          OFFER_ID: offerId,
          LIMIT: OFFER_DETAIL_PAGE_SIZE,
          OFFSET: offset,
        }).pipe(map((response) => {
          const page = offerPage(response, OFFER_DETAIL_PAGE_SIZE, offset);
          const offers = page.offers.filter((offer) => {
            if (offer.id !== offerId) return false;
            const key = offerRowKey(offer);
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          });
          return {
            pageIndex,
            hasNext: page.hasNext && offers.length > 0,
            offers,
          };
        }));
      };

      return loadPage(0).pipe(
        expand((page) =>
          page.hasNext && page.pageIndex + 1 < MAX_OFFER_DETAIL_PAGES
            ? loadPage(page.pageIndex + 1)
            : EMPTY,
        ),
        reduce((rows, page) => [...rows, ...page.offers], [] as ManagedOffer[]),
        map((rows) => mergeOfferRows(rows, offerId)),
      );
    });
  }

  loadProducts(): Observable<Product[]> {
    const status: ProductListingStatus = -1;
    const load = (page: number) =>
      this.catalog.loadListingPage({ status }, page, 100, { fresh: true });
    return load(1).pipe(
      expand((result) => result.hasNext && result.page < 20 ? load(result.page + 1) : EMPTY),
      reduce((products, result) => [...products, ...result.items], [] as Product[]),
    );
  }

  loadCategories() {
    return this.catalog.loadCategories();
  }

  save(value: OfferWriteValue): Observable<string> {
    const body = new FormData();
    if (value.id !== undefined) body.append('OFFER_ID', String(value.id));
    body.append('OFFER_NAME', value.name.trim());
    body.append('OFFER_CODE', value.code.trim());
    if (value.imageFile) body.append('OFFER_IMAGE', value.imageFile);
    if (value.bannerImageFile) body.append('BANNER_IMAGE', value.bannerImageFile);
    body.append('BANNER_TITLE', value.bannerTitle.trim());
    body.append('BANNER_DESCRIPTION', value.bannerDescription.trim());
    body.append('BANNER_TAG', value.bannerTag.trim());
    body.append('BANNER_TEXT', value.bannerText.trim());
    body.append('OFFER_TYPE', value.type);
    body.append('DISCOUNT_VALUE', String(value.discountValue));
    body.append('MINIMUM_ORDER_AMOUNT', String(value.minimumOrderAmount));
    body.append('MAXIMUM_DISCOUNT', String(value.maximumDiscount));
    body.append('START_DATE', value.startDate);
    body.append('END_DATE', value.endDate);
    body.append('PRODUCT_IDS', JSON.stringify(value.productIds));
    body.append('CATEGORY_IDS', JSON.stringify(value.categoryIds));
    body.append('STATUS', value.status);
    const endpoint = value.id === undefined ? API_ENDPOINTS.offerDiscount.insert : API_ENDPOINTS.offerDiscount.update;
    const request = value.id === undefined
      ? this.api.post<unknown>(endpoint, body)
      : this.api.put<unknown>(endpoint, body);
    return request.pipe(map((response) => successful(response, value.id === undefined
      ? 'Offer added successfully.'
      : 'Offer updated successfully.')));
  }

  delete(id: number): Observable<string> {
    return this.api.delete<unknown>(API_ENDPOINTS.offerDiscount.delete, { OFFER_ID: id }).pipe(
      map((response) => successful(response, 'Offer deleted successfully.')),
    );
  }
}
