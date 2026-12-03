import { NgTemplateOutlet, formatDate } from '@angular/common';
import {
  ChangeDetectionStrategy, Component, DestroyRef, TemplateRef, WritableSignal, computed, inject, signal, viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Subscription, share } from 'rxjs';
import { AuthService } from '@core/services/auth.service';
import { Badge, BadgeTone } from '@shared/components/badge/badge';
import { Card } from '@shared/components/card/card';
import { DateRangeFilter, DateRangeOption } from '@shared/components/date-range-filter/date-range-filter';
import { LoadingSpinner } from '@shared/components/loading-spinner/loading-spinner';
import { PageHeading } from '@shared/components/page-heading/page-heading';
import { Select } from '@shared/components/select/select';
import { StatCard, StatCardIcon, StatCardTone } from '@shared/components/stat-card/stat-card';
import { Table, TableCellContext, TableColumn } from '@shared/components/table/table';
import { eventValue } from '@shared/utils/form-events';
import { DonutChart } from '../../components/donut-chart/donut-chart';
import { RadarChart } from '../../components/radar-chart/radar-chart';
import { SalesChart } from '../../components/sales-chart/sales-chart';
import {
  DashboardStat,
  OrderStatusSlice,
  RadarPoint,
  RecentOrder,
  RecentOrderStatus,
  SalesPoint,
  TopSeller,
} from '../../data/admin-dashboard';
import {
  AdminDashboardData,
  AdminDashboardService,
  DashboardOrderStatus,
  DashboardOrdersPoint,
  DashboardSalesPoint,
} from '../../services/admin-dashboard.service';
import { SellerVerificationService } from '../../services/seller-verification.service';

// CHANGED: the same cards, charts and tables, showing the dashboard API's data (GET charts) instead of the static
// sample data. The heading's date range (date_filter/get) is the cards', Order Status' and both tables'; Sales
// Performance and Orders each have their own (the same date_filter/get ranges, in their original dropdowns).

type LoadStatus = 'loading' | 'ready' | 'error';

/**
 * The parts of the dashboard with a date range of their own: `overview` (the heading's: the summary cards, Order
 * Status, Recent Orders and Top Sellers), `sales` (Sales Performance) and `orders` (Orders).
 */
type DashboardSection = 'overview' | 'sales' | 'orders';
const SECTIONS: readonly DashboardSection[] = ['overview', 'sales', 'orders'];

/** One section's dashboard API answer for its date range. */
interface SectionState {
  status: LoadStatus;
  error: string;
  data: AdminDashboardData | null;
}
const LOADING: SectionState = { status: 'loading', error: '', data: null };

/** The range the dashboard opens with, as before: 30 days (DATE_FILTER_ID 2), else the first range. */
const DEFAULT_DATE_FILTER_ID = 2;
/** The original Delivered / Shipping / Canceled colours; other statuses get the next free colour. */
const ORDER_STATUS_COLOURS: Readonly<Record<string, string>> = {
  DELIVERED: '#fed605',
  SHIPPING: '#02356e',
  SHIPPED: '#02356e',
  CANCELED: '#f0486b',
  CANCELLED: '#f0486b',
  CONFIRMED: '#257de0',
  PROCESSING: '#f47230',
  PENDING: '#6a4ce2',
  RETURNED: '#00b894',
  REFUNDED: '#008a17',
};
const SPARE_STATUS_COLOURS = ['#257de0', '#f47230', '#6a4ce2', '#00b894', '#008a17', '#94a3b8'];
const STATUS_TONES: Readonly<Record<string, BadgeTone>> = {
  DELIVERED: 'success',
  SHIPPED: 'warning',
  SHIPPING: 'warning',
  CANCELED: 'danger',
  CANCELLED: 'danger',
};
/** The Orders radar's axes, in the original order, with each one's day (Date.getUTCDay: 0 = Sunday). */
const WEEKDAYS: readonly (readonly [string, number])[] = [
  ['Sat', 6], ['Sun', 0], ['Mon', 1], ['Tue', 2], ['Wed', 3], ['Thu', 4], ['Fri', 5],
];

/** "DELIVERED" -> "Delivered", "OUT_FOR_DELIVERY" -> "Out For Delivery". */
function titleCase(value: string): string {
  return value.trim().toLowerCase().replace(/[_\s]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

/** 2000 -> "2,000"; 2000.5 -> "2,000.50" (Indian digit grouping, as on the other Admin screens). */
function formatFigure(value: number): string {
  return Number.isInteger(value)
    ? value.toLocaleString('en-IN')
    : value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function rupees(value: number): string {
  return `₹${formatFigure(value)}`;
}

/** Axis label: ₹0, ₹500, ₹3K, ₹7.5K, ₹1.2M. */
function compactRupees(value: number): string {
  const short = (n: number): string => String(Number(n.toFixed(1)));
  if (value >= 1_000_000) return `₹${short(value / 1_000_000)}M`;
  if (value >= 1_000) return `₹${short(value / 1_000)}K`;
  return `₹${short(value)}`;
}

/** The top of the sales axis: three equal, round steps that reach the highest sale (₹3K for ₹2,000). */
function salesAxisMax(highest: number): number {
  if (highest <= 0) return 3_000;
  const step = highest / 3;
  const magnitude = 10 ** Math.floor(Math.log10(step));
  const nice = [1, 2, 2.5, 5, 10].find((candidate) => candidate * magnitude >= step - 1e-9) ?? 10;
  return nice * magnitude * 3;
}

/** "2026-12-02" (or an ISO date-time) -> its UTC day in ms; null for any other PERIOD (e.g. "2026-12"). */
function isoDay(period: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/.exec(period);
  if (!match) return null;
  const time = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isFinite(time) && new Date(time).getUTCDate() === Number(match[3]) ? time : null;
}

function percentChange(previous: number, current: number): string {
  const change = ((current - previous) / previous) * 100;
  return `${change >= 0 ? '+' : '-'}${Math.abs(change).toFixed(1)}%`;
}

/** Whole percentages of `total` that add up to exactly 100 (largest remainders get the leftover points). */
function wholePercents(counts: readonly number[], total: number): number[] {
  if (total <= 0) return counts.map(() => 0);
  const exact = counts.map((count) => (count / total) * 100);
  const whole = exact.map(Math.floor);
  let left = 100 - whole.reduce((sum, value) => sum + value, 0);
  const byRemainder = exact.map((value, index) => ({ index, remainder: value - whole[index] }))
    .sort((a, b) => b.remainder - a.remainder);
  for (const { index } of byRemainder) {
    if (left <= 0) break;
    whole[index] += 1;
    left -= 1;
  }
  return whole;
}

/**
 * SALES_PERFORMANCE as the sales chart's points: one per PERIOD (in date order), TOTAL_SALES on an axis of three equal
 * steps, the change from the previous period in the tooltip.
 */
function salesView(rows: readonly DashboardSalesPoint[]): { points: SalesPoint[]; axis: string[] } {
  const days = rows.map((row) => isoDay(row.period));
  const dated = days.every((day) => day !== null);
  const ordered = dated
    ? rows.map((row, index) => ({ row, day: days[index] ?? 0 })).sort((a, b) => a.day - b.day).map(({ row }) => row)
    : [...rows];
  const axisMax = salesAxisMax(Math.max(0, ...ordered.map((row) => row.totalSales)));
  const points = ordered.map((row, index): SalesPoint => {
    const day = isoDay(row.period);
    const previous = ordered[index - 1]?.totalSales;
    return {
      label: day === null ? row.period : formatDate(day, 'dd MMM', 'en-US', 'UTC'),
      period: day === null ? row.period : formatDate(day, 'dd MMM, yyyy', 'en-US', 'UTC'),
      value: (row.totalSales / axisMax) * 100,
      amount: rupees(row.totalSales),
      change: previous ? percentChange(previous, row.totalSales) : '',
    };
  });
  return { points, axis: [3, 2, 1, 0].map((step) => compactRupees((axisMax * step) / 3)) };
}

/**
 * ORDERS_PERFORMANCE on the Orders radar ("Orders by day of the week"): each PERIOD's TOTAL_ORDERS added to its
 * weekday, the busiest day on the outer ring. Periods that are not dates get an axis each instead.
 */
function ordersView(rows: readonly DashboardOrdersPoint[]): RadarPoint[] {
  if (!rows.length) return [];
  const days = rows.map((row) => isoDay(row.period));
  if (days.every((day) => day !== null)) {
    const totals = new Map<number, number>();
    rows.forEach((row, index) => {
      const weekday = new Date(days[index] ?? 0).getUTCDay();
      totals.set(weekday, (totals.get(weekday) ?? 0) + row.totalOrders);
    });
    const busiest = Math.max(0, ...totals.values());
    return WEEKDAYS.map(([label, weekday]) => ({ label, value: busiest ? (totals.get(weekday) ?? 0) / busiest : 0 }));
  }
  const busiest = Math.max(0, ...rows.map((row) => row.totalOrders));
  return rows.map((row) => ({ label: row.period, value: busiest ? row.totalOrders / busiest : 0 }));
}

/** ORDER_STATUS as the donut's slices (every returned status, its share of all orders) and the total. */
function orderStatusView(rows: readonly DashboardOrderStatus[]): { slices: OrderStatusSlice[]; total: number } {
  const total = rows.reduce((sum, row) => sum + row.totalOrders, 0);
  const percents = wholePercents(rows.map((row) => row.totalOrders), total);
  const keys = rows.map((row) => row.statusName.trim().toUpperCase().replace(/[\s-]+/g, '_'));
  // Known statuses keep their colour; the others take the spare colours not used yet.
  const used = new Set<string>();
  const colours = keys.map((key) => {
    const colour = ORDER_STATUS_COLOURS[key];
    if (!colour || used.has(colour)) return null;
    used.add(colour);
    return colour;
  });
  const slices = rows.map((row, index): OrderStatusSlice => {
    let colour = colours[index];
    if (!colour) {
      colour = SPARE_STATUS_COLOURS.find((spare) => !used.has(spare)) ?? SPARE_STATUS_COLOURS[SPARE_STATUS_COLOURS.length - 1];
      used.add(colour);
    }
    return { label: titleCase(row.statusName), percent: percents[index], color: colour };
  });
  return { slices, total };
}

@Component({
  selector: 'app-admin-dashboard',
  imports: [
    Badge, Card, DateRangeFilter, DonutChart, LoadingSpinner, NgTemplateOutlet, PageHeading, RadarChart, RouterLink,
    SalesChart, Select, StatCard, Table,
  ],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Dashboard {
  private readonly auth = inject(AuthService);
  private readonly dashboardService = inject(AdminDashboardService);
  // date_filter/get, as Order Management reads it.
  private readonly dateFilterService = inject(SellerVerificationService);
  private readonly destroyRef = inject(DestroyRef);
  private dateFilterRequest?: Subscription;
  private readonly sectionRequests: Partial<Record<DashboardSection, Subscription>> = {};

  // CHANGED: the signed-in admin's name (it was the sample name "Sujan").
  protected readonly adminName = computed(() => {
    const user = this.auth.user();
    return user?.firstName?.trim() || user?.userName?.trim() || 'Admin';
  });

  // CHANGED: the date ranges of all three dropdowns are date_filter/get's (one request); each dropdown's choice is
  // the DATE_FILTER_ID of its own sections' dashboard request.
  protected readonly rangeOptions = signal<readonly DateRangeOption[]>([]);
  /** The heading's range: the summary cards, Order Status, Recent Orders and Top Sellers. */
  protected readonly range = signal('');
  /** Sales Performance's own range (it was an inert "This week / month / year" choice). */
  protected readonly salesRange = signal('');
  /** Orders' own range (it was an inert "This week / month / year" choice). */
  protected readonly ordersRange = signal('');
  private readonly ranges: Readonly<Record<DashboardSection, WritableSignal<string>>> = {
    overview: this.range,
    sales: this.salesRange,
    orders: this.ordersRange,
  };

  // CHANGED (new): each section's dashboard API answer for its own range.
  private readonly sections: Readonly<Record<DashboardSection, WritableSignal<SectionState>>> = {
    overview: signal(LOADING),
    sales: signal(LOADING),
    orders: signal(LOADING),
  };
  private readonly data = computed(() => this.sections.overview().data);
  /** What went wrong (the date ranges, else the first section that failed); '' when nothing did. */
  protected readonly error = computed(() => SECTIONS.map((section) => this.sections[section]().error).find(Boolean) ?? '');

  // CHANGED: every figure below comes from the API (they were the static sample data).
  protected readonly stats = computed<readonly DashboardStat[]>(() => {
    const summary = this.data()?.summary;
    const stat = (label: string, value: number | undefined, icon: StatCardIcon, tone: StatCardTone, prefix = ''): DashboardStat => ({
      label,
      value: value === undefined ? '—' : formatFigure(value),
      prefix: value === undefined ? '' : prefix,
      // The API sends no trend, so none is shown.
      trend: '',
      trendDirection: 'up',
      trendTone: 'positive',
      icon,
      tone,
    });
    return [
      stat('Total Revenue', summary?.totalRevenue, 'revenue', 'green', '₹'),
      stat('Total Orders', summary?.totalOrders, 'cart', 'indigo'),
      stat('Active Sellers', summary?.activeSellers, 'store', 'amber'),
      stat('Total Customers', summary?.totalCustomers, 'customers', 'cyan'),
    ];
  });
  // Sales Performance and Orders: their own range's SALES_PERFORMANCE and ORDERS_PERFORMANCE.
  private readonly sales = computed(() => salesView(this.sections.sales().data?.salesPerformance ?? []));
  protected readonly salesPoints = computed(() => this.sales().points);
  protected readonly salesAxis = computed(() => this.sales().axis);
  /** The latest period is highlighted until another one is hovered. */
  protected readonly activeSalesIndex = computed(() => Math.max(this.sales().points.length - 1, 0));
  protected readonly ordersByDay = computed(() => ordersView(this.sections.orders().data?.ordersPerformance ?? []));
  private readonly statusView = computed(() => orderStatusView(this.data()?.orderStatus ?? []));
  protected readonly orderStatus = computed(() => this.statusView().slices);
  protected readonly orderStatusTotal = computed(() => this.statusView().total);
  protected readonly orderStatusTotalLabel = computed(() => formatFigure(this.orderStatusTotal()));
  protected readonly recentOrders = computed<readonly RecentOrder[]>(() =>
    (this.data()?.recentOrders ?? []).map((order) => ({
      id: order.orderId || '—',
      customer: order.customer || '—',
      product: order.product || '—',
      amount: rupees(order.amount),
      status: order.status ? titleCase(order.status) : '—',
    })),
  );
  protected readonly topSellers = computed<readonly TopSeller[]>(() =>
    (this.data()?.topSellers ?? []).map((seller) => ({
      name: seller.sellerName || '—',
      totalSales: rupees(seller.totalSales),
      orders: seller.totalOrders,
    })),
  );

  private readonly orderIdCell = viewChild<TemplateRef<TableCellContext<RecentOrder>>>('orderIdCell');
  private readonly orderAmountCell = viewChild<TemplateRef<TableCellContext<RecentOrder>>>('orderAmountCell');
  private readonly orderStatusCell = viewChild<TemplateRef<TableCellContext<RecentOrder>>>('orderStatusCell');
  private readonly sellerSalesCell = viewChild<TemplateRef<TableCellContext<TopSeller>>>('sellerSalesCell');

  protected readonly orderColumns = computed<readonly TableColumn<RecentOrder>[]>(() => [
    { key: 'id', label: 'Order ID', width: '20.6%', cellTemplate: this.orderIdCell() },
    { key: 'customer', label: 'Customer', width: '22.5%', emphasized: true },
    { key: 'product', label: 'Product', width: '26.7%' },
    { key: 'amount', label: 'Amount', width: '14.4%', cellTemplate: this.orderAmountCell() },
    { key: 'status', label: 'Status', width: '15.8%', align: 'center', cellTemplate: this.orderStatusCell() },
  ]);

  protected readonly sellerColumns = computed<readonly TableColumn<TopSeller>[]>(() => [
    { key: 'name', label: 'Seller Name', width: '46%', emphasized: true },
    { key: 'totalSales', label: 'Total Sales', width: '38.6%', cellTemplate: this.sellerSalesCell() },
    { key: 'orders', label: 'Orders', width: '15.4%' },
  ]);

  constructor() {
    this.loadDateFilters();
  }

  protected statusTone(status: RecentOrderStatus): BadgeTone {
    return STATUS_TONES[status.trim().toUpperCase().replace(/[\s-]+/g, '_')] ?? 'neutral';
  }

  /** The heading's range: the cards, Order Status and both tables are read again for it (the charts keep theirs). */
  // CHANGED (new)
  protected setRange(value: string): void {
    this.changeRange('overview', value);
  }

  /** Sales Performance's or Orders' own range: only that chart is read again for it. */
  // CHANGED: it was the inert "This week / month / year" choice.
  protected setChartRange(section: 'sales' | 'orders', event: Event): void {
    this.changeRange(section, eventValue(event) ?? '');
  }

  /** Reads the date ranges again if they failed, else every section that failed, each for its own range. */
  // CHANGED (new)
  protected retry(): void {
    if (!this.rangeOptions().length) this.loadDateFilters();
    else this.refresh(SECTIONS.filter((section) => this.sections[section]().status === 'error'));
  }

  // CHANGED (new)
  protected sectionStatus(section: DashboardSection): LoadStatus {
    return this.sections[section]().status;
  }

  /** What a card shows in place of its chart or rows: loading, unavailable (error), or `empty` for a range with none. */
  // CHANGED (new)
  protected stateText(section: DashboardSection, empty: string): string {
    const status = this.sectionStatus(section);
    return status === 'loading' ? 'Loading…' : status === 'error' ? 'Not available.' : empty;
  }

  private changeRange(section: DashboardSection, value: string): void {
    const range = this.ranges[section];
    if (value === range() || !this.rangeOptions().some((option) => option.value === value)) return;
    range.set(value);
    this.refresh([section]);
  }

  /**
   * The date ranges (date_filter/get, as Order Management and Seller Verification read them) for all three dropdowns,
   * then the dashboard: every section on 30 days (else the first range), or on the range it already had.
   */
  private loadDateFilters(): void {
    this.dateFilterRequest?.unsubscribe();
    this.setSections(SECTIONS, LOADING);
    this.dateFilterRequest = this.dateFilterService
      .getDateFilters()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (filters) => {
          const fallback = filters.find((filter) => filter.id === DEFAULT_DATE_FILTER_ID) ?? filters[0];
          if (!fallback) {
            this.fail(SECTIONS, 'The date filter API returned no date ranges.');
            return;
          }
          const options = filters.map((filter) => ({ label: filter.label, value: String(filter.id) }));
          this.rangeOptions.set(options);
          for (const section of SECTIONS) {
            const range = this.ranges[section];
            if (!options.some((option) => option.value === range())) range.set(String(fallback.id));
          }
          this.refresh(SECTIONS);
        },
        error: (error: unknown) => this.fail(SECTIONS, this.dateFilterService.getDateFilterErrorMessage(error)),
      });
  }

  /**
   * GET charts for each section's own range. Sections on the same range share one request; a section's newer request
   * (another range, Retry) cancels its older one, and the other sections keep what they show.
   */
  private refresh(sections: readonly DashboardSection[]): void {
    const byRange = new Map<string, DashboardSection[]>();
    for (const section of sections) {
      const range = this.ranges[section]();
      byRange.set(range, [...(byRange.get(range) ?? []), section]);
    }
    for (const [range, group] of byRange) {
      const request = this.dashboardService.load(Number(range)).pipe(share());
      for (const section of group) {
        this.sectionRequests[section]?.unsubscribe();
        this.sections[section].set(LOADING);
        this.sectionRequests[section] = request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
          next: (data) => this.sections[section].set({ status: 'ready', error: '', data }),
          error: (error: unknown) => this.fail([section], this.dashboardService.getErrorMessage(error)),
        });
      }
    }
  }

  private setSections(sections: readonly DashboardSection[], state: SectionState): void {
    for (const section of sections) this.sections[section].set(state);
  }

  private fail(sections: readonly DashboardSection[], message: string): void {
    this.setSections(sections, { status: 'error', error: message, data: null });
  }
}
