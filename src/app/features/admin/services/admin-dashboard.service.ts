import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map, throwError } from 'rxjs';
import { API_ENDPOINTS } from '@core/constants/api-endpoints';
import { ApiService } from '@core/services/api.service';

// CHANGED (new): the Admin Dashboard's data (GET charts), in the response's field names:
// DATA { SUMMARY, SALES_PERFORMANCE, ORDERS_PERFORMANCE, ORDER_STATUS, RECENT_ORDERS, TOP_SELLERS }.

/** Rows of RECENT_ORDERS and TOP_SELLERS requested (the dashboard shows one page, with no pager). */
export const DASHBOARD_ROWS = 10;

export interface AdminDashboardSummary {
  totalRevenue: number;
  totalOrders: number;
  activeSellers: number;
  totalCustomers: number;
}

/** SALES_PERFORMANCE: one period (e.g. "2026-12-02") and its TOTAL_SALES. */
export interface DashboardSalesPoint {
  period: string;
  totalSales: number;
}

/** ORDERS_PERFORMANCE: one period and its TOTAL_ORDERS. */
export interface DashboardOrdersPoint {
  period: string;
  totalOrders: number;
}

/** ORDER_STATUS: one status (STATUS_NAME, e.g. "DELIVERED") and its TOTAL_ORDERS. */
export interface DashboardOrderStatus {
  statusName: string;
  totalOrders: number;
}

export interface DashboardRecentOrder {
  orderId: string;
  customer: string;
  product: string;
  amount: number;
  status: string;
}

export interface DashboardTopSeller {
  sellerName: string;
  totalSales: number;
  totalOrders: number;
}

export interface AdminDashboardData {
  summary: AdminDashboardSummary;
  salesPerformance: DashboardSalesPoint[];
  ordersPerformance: DashboardOrdersPoint[];
  orderStatus: DashboardOrderStatus[];
  recentOrders: DashboardRecentOrder[];
  topSellers: DashboardTopSeller[];
}

const SUCCESS_VALUES = ['SUCCESS', 'OK', 'TRUE', '200', '1'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
}

/** A figure sent as a number or as text ("2000.00"); none (null: no orders in the range) is 0. */
function figure(value: unknown): number {
  const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isFinite(number) ? number : 0;
}

/** A list of the response; none (null: nothing in the range) is empty. */
function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function isSuccess(value: unknown): boolean {
  return value === true || value === 1 || value === 200 ||
    (typeof value === 'string' && SUCCESS_VALUES.includes(value.trim().toUpperCase()));
}

/** `{ STATUS, MESSAGE, DATA }` -> the dashboard's data; a failed STATUS is an error with the API's MESSAGE. */
function mapDashboard(response: unknown): AdminDashboardData {
  if (!isRecord(response)) throw new Error('The dashboard API returned an invalid response.');
  const status = response['STATUS'] ?? response['status'];
  const message = text(response['MESSAGE'] ?? response['message']);
  if (status !== undefined && !isSuccess(status)) throw new Error(message || 'The dashboard could not be loaded.');
  const data = response['DATA'] ?? response['data'];
  if (!isRecord(data)) throw new Error(message || 'The dashboard API returned no data.');

  const summary = isRecord(data['SUMMARY']) ? data['SUMMARY'] : {};
  return {
    summary: {
      totalRevenue: figure(summary['TOTAL_REVENUE']),
      totalOrders: figure(summary['TOTAL_ORDERS']),
      activeSellers: figure(summary['ACTIVE_SELLERS']),
      totalCustomers: figure(summary['TOTAL_CUSTOMERS']),
    },
    salesPerformance: records(data['SALES_PERFORMANCE'])
      .map((row) => ({ period: text(row['PERIOD']), totalSales: figure(row['TOTAL_SALES']) }))
      .filter((point) => point.period),
    ordersPerformance: records(data['ORDERS_PERFORMANCE'])
      .map((row) => ({ period: text(row['PERIOD']), totalOrders: figure(row['TOTAL_ORDERS']) }))
      .filter((point) => point.period),
    orderStatus: records(data['ORDER_STATUS'])
      .map((row) => ({ statusName: text(row['STATUS_NAME']), totalOrders: figure(row['TOTAL_ORDERS']) }))
      .filter((status) => status.statusName),
    recentOrders: records(data['RECENT_ORDERS']).map((row) => ({
      orderId: text(row['ORDER_ID']),
      customer: text(row['CUSTOMER']),
      product: text(row['PRODUCT']),
      amount: figure(row['AMOUNT']),
      status: text(row['STATUS']),
    })),
    topSellers: records(data['TOP_SELLERS']).map((row) => ({
      sellerName: text(row['SELLER_NAME']),
      totalSales: figure(row['TOTAL_SALES']),
      totalOrders: figure(row['TOTAL_ORDERS']),
    })),
  };
}

/** The Admin Dashboard: GET charts?DATE_FILTER_ID=…&LIMIT=10&OFFSET=0 (Admin access token). */
@Injectable({ providedIn: 'root' })
export class AdminDashboardService {
  private readonly api = inject(ApiService);

  /** The dashboard for one date range (DATE_FILTER_ID from date_filter/get, e.g. 2 = 30 Days). */
  load(dateFilterId: number): Observable<AdminDashboardData> {
    if (!Number.isSafeInteger(dateFilterId) || dateFilterId <= 0) {
      return throwError(() => new RangeError('Date filter ID must be a positive safe integer.'));
    }
    return this.api
      .get<unknown>(API_ENDPOINTS.adminDashboard.charts, { DATE_FILTER_ID: dateFilterId, LIMIT: DASHBOARD_ROWS, OFFSET: 0 })
      .pipe(map(mapDashboard));
  }

  /** A readable message for a failed request: the API's MESSAGE when it sends one. */
  getErrorMessage(error: unknown): string {
    const fallback = 'The dashboard could not be loaded.';
    if (error instanceof HttpErrorResponse) {
      const body: unknown = error.error;
      const message = isRecord(body) ? text(body['MESSAGE'] ?? body['message']) : '';
      if (message) return message;
      return error.status ? `${fallback} (HTTP ${error.status})` : `${fallback} Check your connection and try again.`;
    }
    return error instanceof Error && error.message ? error.message : fallback;
  }
}
