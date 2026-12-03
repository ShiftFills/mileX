import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { AuthService } from '@core/services/auth.service';
import { Observable, Subject, of, throwError } from 'rxjs';
import { DonutChart } from '../../components/donut-chart/donut-chart';
import { RadarChart } from '../../components/radar-chart/radar-chart';
import { SalesChart } from '../../components/sales-chart/sales-chart';
import { AdminDashboardData, AdminDashboardService } from '../../services/admin-dashboard.service';
import { DateFilterOption, SellerVerificationService } from '../../services/seller-verification.service';
import { Dashboard } from './dashboard';

// CHANGED: the dashboard shows the dashboard API's data (GET charts) for the chosen date ranges (it was static data):
// the heading's range for the cards, Order Status and tables; Sales Performance and Orders each have their own.

const DATE_FILTERS: DateFilterOption[] = [
  { id: 1, label: '7 Days', days: 7 },
  { id: 2, label: '30 Days', days: 30 },
  { id: 3, label: '90 Days', days: 90 },
];
const RANGE_LABELS = ['7 Days', '30 Days', '90 Days'];

/** 30 Days: the API's example, one confirmed order of ₹2,000 on 2 Dec 2026 (a Wednesday). */
const DASHBOARD: AdminDashboardData = {
  summary: { totalRevenue: 2000, totalOrders: 1, activeSellers: 3, totalCustomers: 4 },
  salesPerformance: [{ period: '2026-12-02', totalSales: 2000 }],
  ordersPerformance: [{ period: '2026-12-02', totalOrders: 1 }],
  orderStatus: [{ statusName: 'CONFIRMED', totalOrders: 1 }],
  recentOrders: [{ orderId: 'ORD-1', customer: 'Ravi Kumar', product: 'Smart Watch', amount: 2000, status: 'CONFIRMED' }],
  topSellers: [{ sellerName: 'Sunrise Traders', totalSales: 2000, totalOrders: 1 }],
};

/** 90 Days: 28 Nov 2026 (a Saturday) and 30 Nov (a Monday). */
const NINETY_DAYS: AdminDashboardData = {
  summary: { totalRevenue: 12500.5, totalOrders: 6, activeSellers: 5, totalCustomers: 9 },
  salesPerformance: [
    { period: '2026-11-30', totalSales: 6000 },
    { period: '2026-11-28', totalSales: 4000 },
  ],
  ordersPerformance: [
    { period: '2026-11-28', totalOrders: 2 },
    { period: '2026-11-30', totalOrders: 4 },
  ],
  orderStatus: [
    { statusName: 'DELIVERED', totalOrders: 4 },
    { statusName: 'CANCELLED', totalOrders: 2 },
  ],
  recentOrders: [
    { orderId: 'ORD-7', customer: 'Meena', product: 'Earbuds', amount: 6000, status: 'DELIVERED' },
    { orderId: 'ORD-6', customer: 'Arjun', product: 'Phone', amount: 4000, status: 'CANCELLED' },
  ],
  topSellers: [{ sellerName: 'Blue Mart', totalSales: 10000, totalOrders: 6 }],
};

/** 7 Days: nothing in the range. */
const EMPTY: AdminDashboardData = {
  summary: { totalRevenue: 0, totalOrders: 0, activeSellers: 0, totalCustomers: 0 },
  salesPerformance: [],
  ordersPerformance: [],
  orderStatus: [],
  recentOrders: [],
  topSellers: [],
};

const WEDNESDAY_ONLY = [
  { label: 'Sat', value: 0 }, { label: 'Sun', value: 0 }, { label: 'Mon', value: 0 }, { label: 'Tue', value: 0 },
  { label: 'Wed', value: 1 }, { label: 'Thu', value: 0 }, { label: 'Fri', value: 0 },
];

describe('Dashboard', () => {
  let fixture: ComponentFixture<Dashboard>;
  let root: HTMLElement;
  let dashboard: { load: ReturnType<typeof vi.fn>; getErrorMessage: ReturnType<typeof vi.fn> };
  let dateFilters: { getDateFilters: ReturnType<typeof vi.fn>; getDateFilterErrorMessage: ReturnType<typeof vi.fn> };
  let responses: Record<number, () => Observable<AdminDashboardData>>;

  async function render(): Promise<void> {
    fixture = TestBed.createComponent(Dashboard);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    root = fixture.nativeElement as HTMLElement;
  }

  async function settle(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const HEADING = '#dashboard-date-range';
  const SALES = '#dashboard-sales-period';
  const ORDERS = '#dashboard-orders-period';
  const select = (selector: string): HTMLSelectElement => root.querySelector(selector) as HTMLSelectElement;
  const optionLabels = (selector: string): (string | undefined)[] =>
    Array.from(select(selector).options).map((option) => option.textContent?.trim());
  const statValues = (): string[] =>
    Array.from(root.querySelectorAll('.stat-card__value')).map((value) => value.textContent?.replace(/\s/g, '') ?? '');
  const tables = (): HTMLElement[] => Array.from(root.querySelectorAll<HTMLElement>('app-table'));
  const cardStates = (): string[] =>
    Array.from(root.querySelectorAll('.dashboard-card__state')).map((state) => state.textContent?.trim() ?? '');
  const salesChart = (): SalesChart | undefined =>
    fixture.debugElement.query(By.directive(SalesChart))?.componentInstance as SalesChart | undefined;
  const radarChart = (): RadarChart | undefined =>
    fixture.debugElement.query(By.directive(RadarChart))?.componentInstance as RadarChart | undefined;
  const donutChart = (): DonutChart | undefined =>
    fixture.debugElement.query(By.directive(DonutChart))?.componentInstance as DonutChart | undefined;

  async function choose(selector: string, value: string): Promise<void> {
    const element = select(selector);
    element.value = value;
    element.dispatchEvent(new Event('change'));
    await settle();
  }

  beforeEach(async () => {
    responses = { 2: () => of(DASHBOARD), 3: () => of(NINETY_DAYS) };
    dashboard = {
      load: vi.fn((dateFilterId: number) => (responses[dateFilterId] ?? (() => of(EMPTY)))()),
      getErrorMessage: vi.fn((error: unknown) => (error instanceof Error ? error.message : 'The dashboard could not be loaded.')),
    };
    dateFilters = {
      getDateFilters: vi.fn(() => of(DATE_FILTERS)),
      getDateFilterErrorMessage: vi.fn(() => 'Date filters could not be loaded.'),
    };
    await TestBed.configureTestingModule({
      imports: [Dashboard],
      providers: [
        provideRouter([]),
        { provide: AdminDashboardService, useValue: dashboard },
        { provide: SellerVerificationService, useValue: dateFilters },
        { provide: AuthService, useValue: { user: () => ({ firstName: 'Anita', userType: 'ADMIN' }) } },
      ],
    }).compileComponents();
  });

  describe('with the dashboard loaded', () => {
    beforeEach(render);

    it('greets the signed-in admin and opens every date range on 30 Days, with one request for all sections', () => {
      expect(root.querySelector('h1')?.textContent).toContain('Welcome Back, Anita');
      expect(dateFilters.getDateFilters).toHaveBeenCalledOnce();
      for (const selector of [HEADING, SALES, ORDERS]) {
        expect(optionLabels(selector)).toEqual(RANGE_LABELS);
        expect(select(selector).value).toBe('2');
        expect(select(selector).disabled).toBe(false);
      }
      expect(dashboard.load).toHaveBeenCalledOnce();
      expect(dashboard.load).toHaveBeenCalledWith(2);
    });

    it('shows SUMMARY on the four original cards, without trends', () => {
      const labels = Array.from(root.querySelectorAll('app-stat-card .stat-card__label')).map((el) => el.textContent?.trim());
      expect(labels).toEqual(['Total Revenue', 'Total Orders', 'Active Sellers', 'Total Customers']);
      expect(statValues()).toEqual(['₹2,000', '1', '3', '4']);
      expect(root.querySelector('.stat-card__trend')).toBeNull();
      expect(root.querySelector('.alert')).toBeNull();
    });

    it('draws SALES_PERFORMANCE, ORDERS_PERFORMANCE and ORDER_STATUS in the original charts', () => {
      expect(salesChart()?.points()).toEqual([
        { label: '02 Dec', period: '02 Dec, 2026', value: (2000 / 3000) * 100, amount: '₹2,000', change: '' },
      ]);
      expect(salesChart()?.axis()).toEqual(['₹3K', '₹2K', '₹1K', '₹0']);
      expect(root.querySelector('.sales-chart__tip')?.textContent).toContain('02 Dec, 2026');
      expect(root.querySelector('.sales-chart__tip')?.textContent).toContain('₹2,000');

      expect(radarChart()?.points()).toEqual(WEDNESDAY_ONLY);
      expect(root.querySelectorAll('app-radar-chart svg text').length).toBe(7);

      expect(donutChart()?.slices()).toEqual([{ label: 'Confirmed', percent: 100, color: '#257de0' }]);
      expect(root.querySelector('.donut__value')?.textContent).toContain('1');
      expect(root.querySelectorAll('app-donut-chart circle').length).toBe(1);
      expect(cardStates()).toEqual([]);
    });

    it('lists RECENT_ORDERS and TOP_SELLERS in the original tables', () => {
      const [orders, sellers] = tables();
      expect(orders.querySelectorAll('tbody tr').length).toBe(1);
      const orderCells = Array.from(orders.querySelectorAll('tbody td')).map((cell) => cell.textContent?.trim());
      expect(orderCells).toEqual(['ORD-1', 'Ravi Kumar', 'Smart Watch', '₹2,000', 'Confirmed']);
      const sellerCells = Array.from(sellers.querySelectorAll('tbody td')).map((cell) => cell.textContent?.trim());
      expect(sellerCells).toEqual(['Sunrise Traders', '₹2,000', '1']);
    });

    it('links "View all" to order management', () => {
      const link = root.querySelector('.dashboard-card__link') as HTMLAnchorElement;
      expect(link.getAttribute('href')).toBe('/admin/orders');
    });

    it('reloads only Sales Performance for its own date range', async () => {
      await choose(SALES, '3');

      expect(dashboard.load).toHaveBeenCalledTimes(2);
      expect(dashboard.load).toHaveBeenLastCalledWith(3);
      // Sales in date order, each with its change from the period before.
      expect(salesChart()?.points().map((point) => [point.label, point.amount, point.change])).toEqual([
        ['28 Nov', '₹4,000', ''],
        ['30 Nov', '₹6,000', '+50.0%'],
      ]);
      expect(salesChart()?.axis()).toEqual(['₹6K', '₹4K', '₹2K', '₹0']);
      expect(salesChart()?.defaultIndex()).toBe(1);
      // Everything else keeps its 30-day data and range.
      expect(statValues()).toEqual(['₹2,000', '1', '3', '4']);
      expect(radarChart()?.points()).toEqual(WEDNESDAY_ONLY);
      expect(donutChart()?.slices().map((slice) => slice.label)).toEqual(['Confirmed']);
      expect(tables()[0].textContent).toContain('ORD-1');
      expect([select(HEADING).value, select(SALES).value, select(ORDERS).value]).toEqual(['2', '3', '2']);
    });

    it('reloads only Orders for its own date range', async () => {
      await choose(ORDERS, '3');

      expect(dashboard.load).toHaveBeenCalledTimes(2);
      expect(dashboard.load).toHaveBeenLastCalledWith(3);
      // The busiest day is the outer ring.
      expect(radarChart()?.points().filter((point) => point.value > 0)).toEqual([
        { label: 'Sat', value: 0.5 },
        { label: 'Mon', value: 1 },
      ]);
      expect(salesChart()?.points().map((point) => point.label)).toEqual(['02 Dec']);
      expect(statValues()).toEqual(['₹2,000', '1', '3', '4']);
      expect([select(HEADING).value, select(SALES).value, select(ORDERS).value]).toEqual(['2', '2', '3']);

      await choose(ORDERS, '1');

      expect(dashboard.load).toHaveBeenLastCalledWith(1);
      expect(root.querySelector('app-radar-chart')).toBeNull();
      expect(cardStates()).toEqual(['No orders in this date range.']);
      expect(salesChart()).toBeTruthy();
    });

    it('reloads the cards, Order Status and tables for the heading range, and keeps the charts\' own ranges', async () => {
      await choose(SALES, '1');
      await choose(HEADING, '3');

      expect(dashboard.load).toHaveBeenCalledTimes(3);
      expect(dashboard.load).toHaveBeenLastCalledWith(3);
      expect(statValues()).toEqual(['₹12,500.50', '6', '5', '9']);
      expect(donutChart()?.slices()).toEqual([
        { label: 'Delivered', percent: 67, color: '#fed605' },
        { label: 'Cancelled', percent: 33, color: '#f0486b' },
      ]);
      expect(root.querySelector('.donut__value')?.textContent).toContain('6');
      const [orders, sellers] = tables();
      expect(orders.querySelectorAll('tbody tr').length).toBe(2);
      expect(orders.querySelector('app-badge')?.textContent?.trim()).toBe('Delivered');
      expect(sellers.textContent).toContain('Blue Mart');
      expect(sellers.textContent).not.toContain('Sunrise Traders');
      // Sales Performance stays on its 7 days (no sales), Orders on its 30 days.
      expect([select(HEADING).value, select(SALES).value, select(ORDERS).value]).toEqual(['3', '1', '2']);
      expect(cardStates()).toEqual(['No sales in this date range.']);
      expect(radarChart()?.points()).toEqual(WEDNESDAY_ONLY);
    });

    it('shows each section empty for a range with no orders', async () => {
      await choose(HEADING, '1');
      await choose(SALES, '1');
      await choose(ORDERS, '1');

      expect(statValues()).toEqual(['₹0', '0', '0', '0']);
      expect(root.querySelector('app-sales-chart')).toBeNull();
      expect(root.querySelector('app-radar-chart')).toBeNull();
      expect(root.querySelector('app-donut-chart')).toBeNull();
      expect(cardStates()).toEqual(['No sales in this date range.', 'No orders in this date range.', 'No orders in this date range.']);
      const [orders, sellers] = tables();
      expect(orders.querySelector('.table-empty')?.textContent?.trim()).toBe('No orders in this date range.');
      expect(sellers.querySelector('.table-empty')?.textContent?.trim()).toBe('No seller sales in this date range.');
    });
  });

  it('shows the loading state until the dashboard arrives', async () => {
    const pending = new Subject<AdminDashboardData>();
    responses[2] = () => pending;
    await render();

    expect(statValues()).toEqual(['—', '—', '—', '—']);
    expect(root.querySelectorAll('.dashboard-card__state app-loading-spinner').length).toBe(3);
    expect(tables()[0].querySelector('.table-empty')?.textContent?.trim()).toBe('Loading…');
    expect(root.querySelector('.alert')).toBeNull();

    pending.next(DASHBOARD);
    pending.complete();
    await settle();

    expect(dashboard.load).toHaveBeenCalledOnce();
    expect(statValues()).toEqual(['₹2,000', '1', '3', '4']);
    expect(root.querySelector('app-loading-spinner')).toBeNull();
  });

  it('shows a section loading on its own while the others keep their data', async () => {
    await render();
    const pending = new Subject<AdminDashboardData>();
    responses[3] = () => pending;

    await choose(SALES, '3');

    expect(root.querySelectorAll('.dashboard-card__state app-loading-spinner').length).toBe(1);
    expect(root.querySelector('app-sales-chart')).toBeNull();
    expect(statValues()).toEqual(['₹2,000', '1', '3', '4']);
    expect(root.querySelector('app-radar-chart')).toBeTruthy();

    pending.next(NINETY_DAYS);
    pending.complete();
    await settle();

    expect(salesChart()?.points().length).toBe(2);
    expect(root.querySelector('app-loading-spinner')).toBeNull();
  });

  it('shows the API error and loads again on Retry', async () => {
    responses[2] = () => throwError(() => new Error('Token expired'));
    await render();

    expect(root.querySelector('.alert')?.textContent).toContain('Token expired');
    expect(statValues()).toEqual(['—', '—', '—', '—']);
    expect(cardStates()).toEqual(['Not available.', 'Not available.', 'Not available.']);
    expect(tables()[1].querySelector('.table-empty')?.textContent?.trim()).toBe('Not available.');

    responses[2] = () => of(DASHBOARD);
    (root.querySelector('.alert button') as HTMLButtonElement).click();
    await settle();

    expect(dashboard.load).toHaveBeenCalledTimes(2);
    expect(root.querySelector('.alert')).toBeNull();
    expect(statValues()).toEqual(['₹2,000', '1', '3', '4']);
  });

  it('retries only the section that failed, on the range it was given', async () => {
    await render();
    responses[3] = () => throwError(() => new Error('Sales could not be read'));

    await choose(SALES, '3');

    expect(root.querySelector('.alert')?.textContent).toContain('Sales could not be read');
    expect(cardStates()).toEqual(['Not available.']);
    expect(statValues()).toEqual(['₹2,000', '1', '3', '4']);
    expect(radarChart()).toBeTruthy();

    responses[3] = () => of(NINETY_DAYS);
    (root.querySelector('.alert button') as HTMLButtonElement).click();
    await settle();

    expect(dashboard.load).toHaveBeenCalledTimes(3);
    expect(dashboard.load).toHaveBeenLastCalledWith(3);
    expect(root.querySelector('.alert')).toBeNull();
    expect(select(SALES).value).toBe('3');
    expect(salesChart()?.points().length).toBe(2);
  });

  it('reports date ranges that cannot be loaded and asks for them again on Retry', async () => {
    dateFilters.getDateFilters.mockReturnValueOnce(throwError(() => new Error('offline')));
    await render();

    expect(root.querySelector('.alert')?.textContent).toContain('Date filters could not be loaded.');
    expect(dashboard.load).not.toHaveBeenCalled();
    expect(select(SALES).disabled).toBe(true);
    expect(select(ORDERS).disabled).toBe(true);

    (root.querySelector('.alert button') as HTMLButtonElement).click();
    await settle();

    expect(dateFilters.getDateFilters).toHaveBeenCalledTimes(2);
    expect(dashboard.load).toHaveBeenCalledOnce();
    expect(dashboard.load).toHaveBeenCalledWith(2);
    expect(statValues()).toEqual(['₹2,000', '1', '3', '4']);
    expect(select(SALES).value).toBe('2');
  });
});
