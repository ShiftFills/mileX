// CHANGED (new): the Admin Dashboard API (GET charts) and the new response's DATA sections.
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AdminDashboardData, AdminDashboardService } from './admin-dashboard.service';

const chartsUrl = (dateFilterId: number): string => `/api/charts?DATE_FILTER_ID=${dateFilterId}&LIMIT=10&OFFSET=0`;

/** The response the dashboard API sends (the shape agreed for the updated dashboard). */
const RESPONSE = {
  STATUS: 'SUCCESS',
  MESSAGE: 'Dashboard data fetched successfully',
  DATA: {
    SUMMARY: { TOTAL_REVENUE: 2000, TOTAL_ORDERS: 1, ACTIVE_SELLERS: 3, TOTAL_CUSTOMERS: 4 },
    SALES_PERFORMANCE: [{ PERIOD: '2026-12-02', TOTAL_SALES: 2000 }],
    ORDERS_PERFORMANCE: [{ PERIOD: '2026-12-02', TOTAL_ORDERS: 1 }],
    ORDER_STATUS: [{ STATUS_NAME: 'CONFIRMED', TOTAL_ORDERS: 1 }],
    RECENT_ORDERS: [{ ORDER_ID: 'ORD-1', CUSTOMER: 'Ravi Kumar', PRODUCT: 'Smart Watch', AMOUNT: 2000, STATUS: 'CONFIRMED' }],
    TOP_SELLERS: [{ SELLER_NAME: 'Sunrise Traders', TOTAL_SALES: 2000, TOTAL_ORDERS: 1 }],
  },
};

describe('AdminDashboardService', () => {
  let service: AdminDashboardService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(AdminDashboardService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('asks for the chosen date range and maps every section of DATA', () => {
    let data: AdminDashboardData | undefined;
    service.load(2).subscribe((result) => (data = result));

    const request = http.expectOne(chartsUrl(2));
    expect(request.request.method).toBe('GET');
    request.flush(RESPONSE);

    expect(data).toEqual({
      summary: { totalRevenue: 2000, totalOrders: 1, activeSellers: 3, totalCustomers: 4 },
      salesPerformance: [{ period: '2026-12-02', totalSales: 2000 }],
      ordersPerformance: [{ period: '2026-12-02', totalOrders: 1 }],
      orderStatus: [{ statusName: 'CONFIRMED', totalOrders: 1 }],
      recentOrders: [{ orderId: 'ORD-1', customer: 'Ravi Kumar', product: 'Smart Watch', amount: 2000, status: 'CONFIRMED' }],
      topSellers: [{ sellerName: 'Sunrise Traders', totalSales: 2000, totalOrders: 1 }],
    });
  });

  it('reads figures sent as text, treats null figures and lists as none, and drops rows without a period or status', () => {
    let data: AdminDashboardData | undefined;
    service.load(1).subscribe((result) => (data = result));

    http.expectOne(chartsUrl(1)).flush({
      STATUS: 'SUCCESS',
      DATA: {
        SUMMARY: { TOTAL_REVENUE: '2500.50', TOTAL_ORDERS: null, ACTIVE_SELLERS: '3', TOTAL_CUSTOMERS: undefined },
        SALES_PERFORMANCE: [{ PERIOD: '2026-12-01', TOTAL_SALES: '1200.00' }, { PERIOD: null, TOTAL_SALES: 5 }],
        ORDERS_PERFORMANCE: null,
        ORDER_STATUS: [{ STATUS_NAME: '', TOTAL_ORDERS: 2 }, { STATUS_NAME: 'DELIVERED', TOTAL_ORDERS: '2' }],
        RECENT_ORDERS: null,
      },
    });

    expect(data?.summary).toEqual({ totalRevenue: 2500.5, totalOrders: 0, activeSellers: 3, totalCustomers: 0 });
    expect(data?.salesPerformance).toEqual([{ period: '2026-12-01', totalSales: 1200 }]);
    expect(data?.ordersPerformance).toEqual([]);
    expect(data?.orderStatus).toEqual([{ statusName: 'DELIVERED', totalOrders: 2 }]);
    expect(data?.recentOrders).toEqual([]);
    expect(data?.topSellers).toEqual([]);
  });

  it('reports a failed STATUS with the API message', () => {
    let error: unknown;
    service.load(2).subscribe({ error: (failure: unknown) => (error = failure) });

    http.expectOne(chartsUrl(2)).flush({ STATUS: 'FAILED', MESSAGE: 'Invalid date filter', DATA: null });

    expect(service.getErrorMessage(error)).toBe('Invalid date filter');
  });

  it('describes HTTP failures with the API message, else the status code', () => {
    const withMessage = new HttpErrorResponse({ status: 401, error: { MESSAGE: 'Token expired' } });
    const withoutMessage = new HttpErrorResponse({ status: 500, error: 'Server error' });
    const offline = new HttpErrorResponse({ status: 0 });

    expect(service.getErrorMessage(withMessage)).toBe('Token expired');
    expect(service.getErrorMessage(withoutMessage)).toBe('The dashboard could not be loaded. (HTTP 500)');
    expect(service.getErrorMessage(offline)).toBe('The dashboard could not be loaded. Check your connection and try again.');
  });

  it('never sends a request for an invalid date range', () => {
    let error: unknown;
    service.load(0).subscribe({ error: (failure: unknown) => (error = failure) });

    http.expectNone((request) => request.url.includes('charts'));
    expect(error).toBeInstanceOf(RangeError);
  });
});
