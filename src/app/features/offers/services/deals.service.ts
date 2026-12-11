import { Injectable, inject } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { API_ENDPOINTS } from '@core/constants/api-endpoints';
import { ApiService } from '@core/services/api.service';
import { Deal, DealsResponse } from '@shared/models';

const DEALS_LIMIT = 10;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function numberValue(value: unknown, field: string, fallback?: number): number {
  if (value === null || value === undefined || value === '') {
    if (fallback !== undefined) return fallback;
    throw new Error(`The deals API returned an offer without ${field}.`);
  }
  const parsed = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(parsed)) throw new Error(`The deals API returned an invalid ${field}.`);
  return parsed;
}

function mapDeal(value: unknown): Deal {
  if (!isRecord(value)) throw new Error('The deals API returned an invalid offer.');
  const id = numberValue(value['OFFER_ID'], 'OFFER_ID');
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('The deals API returned an invalid OFFER_ID.');
  const name = text(value['OFFER_NAME']);
  if (!name) throw new Error('The deals API returned an offer without OFFER_NAME.');
  const discountValue = numberValue(value['DISCOUNT_VALUE'], 'DISCOUNT_VALUE');
  if (discountValue < 0) throw new Error('The deals API returned an invalid DISCOUNT_VALUE.');
  const minimumOrderAmount = numberValue(value['MINIMUM_ORDER_AMOUNT'], 'MINIMUM_ORDER_AMOUNT', 0);
  const maximum = numberValue(value['MAXIMUM_DISCOUNT'], 'MAXIMUM_DISCOUNT', 0);
  const remainingDays = numberValue(value['REMAINING_DAYS'], 'REMAINING_DAYS', 0);
  return {
    id,
    name,
    code: text(value['OFFER_CODE']),
    type: text(value['OFFER_TYPE']),
    discountValue,
    minimumOrderAmount,
    maximumDiscount: maximum > 0 ? maximum : null,
    startDate: text(value['START_DATE']),
    endDate: text(value['END_DATE']),
    remainingDays: Math.max(0, Math.floor(remainingDays)),
    timeRemaining: text(value['TIME_REMAINING']),
  };
}

function isActiveRecord(value: unknown, deal: Deal): boolean {
  if (isRecord(value)) {
    const status = value['STATUS'] ?? value['status'];
    if (status === false || status === 0 || (typeof status === 'string' && ['INACTIVE', '0', 'FALSE'].includes(status.trim().toUpperCase()))) {
      return false;
    }
  }
  const start = Date.parse(deal.startDate);
  if (Number.isFinite(start) && start > Date.now()) return false;
  const end = Date.parse(deal.endDate);
  return !Number.isFinite(end) || end > Date.now();
}

function mapDealsResponse(response: unknown): DealsResponse {
  if (!isRecord(response)) throw new Error('The deals API returned an invalid response.');
  const success = response['success'] ?? response['SUCCESS'];
  const status = response['status'] ?? response['STATUS'];
  const successStatus = status === undefined || status === true || status === 1 ||
    (typeof status === 'string' && ['SUCCESS', 'OK', '200'].includes(status.trim().toUpperCase()));
  const successValue = success === undefined || success === true || success === 1 ||
    (typeof success === 'string' && ['SUCCESS', 'OK', 'TRUE', '1', '200'].includes(success.trim().toUpperCase()));
  if (!successValue || !successStatus) {
    throw new Error(text(response['message'] ?? response['MESSAGE']) || 'Deals and offers could not be loaded.');
  }
  if (success === undefined && status === undefined) throw new Error('The deals API returned an invalid response.');

  const data = response['data'] ?? response['DATA'];
  if (!isRecord(data)) throw new Error('The deals API returned an invalid offers payload.');
  const rawOffers = data['active_offers'] ?? data['ACTIVE_OFFERS'] ?? [];
  if (!Array.isArray(rawOffers)) throw new Error('The deals API returned an invalid active offers list.');
  const activeOffers = rawOffers.flatMap((record) => {
    const deal = mapDeal(record);
    return isActiveRecord(record, deal) ? [deal] : [];
  });
  const rawFeatured = data['highest_priority_offer'] ?? data['HIGHEST_PRIORITY_OFFER'] ?? null;
  const featured = rawFeatured === null ? null : mapDeal(rawFeatured);
  const highestPriorityOffer = featured && isActiveRecord(rawFeatured, featured) ? featured : null;
  return { activeOffers, highestPriorityOffer };
}

@Injectable({ providedIn: 'root' })
export class DealsService {
  private readonly api = inject(ApiService);

  loadHomeDeals(): Observable<DealsResponse> {
    return this.api.get<unknown>(API_ENDPOINTS.deals.get, { LIMIT: DEALS_LIMIT, OFFSET: 0 }).pipe(map(mapDealsResponse));
  }

  getErrorMessage(error: unknown): string {
    if (error instanceof HttpErrorResponse && isRecord(error.error)) {
      const message = text(error.error['message'] ?? error.error['MESSAGE']);
      if (message) return message;
    }
    return error instanceof Error && error.message ? error.message : 'Deals and offers could not be loaded.';
  }
}
