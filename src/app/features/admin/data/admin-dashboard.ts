import type { StatCardIcon, StatCardTone } from '@shared/components/stat-card/stat-card';

// CHANGED: the sample figures were removed; the dashboard shows the dashboard API's data (AdminDashboardService).
// Only the types of what its cards, charts and tables show remain.

export interface DashboardStat {
  label: string;
  value: string;
  prefix?: string;
  trend: string;
  trendDirection: 'up' | 'down';
  trendTone: 'positive' | 'negative';
  icon: StatCardIcon;
  tone: StatCardTone;
}

export interface SalesPoint {
  label: string;
  /** Position on the chart, 0 (bottom) to 100 (top). */
  value: number;
  amount: string;
  change: string;
  /** Tooltip heading (e.g. "02 Dec, 2026"); without it the tooltip shows "<label>, <year>". */
  // CHANGED (new): each period names its own year.
  period?: string;
}

export interface RadarPoint {
  label: string;
  /** Share of the outer ring, 0 to 1. */
  value: number;
}

export interface OrderStatusSlice {
  label: string;
  percent: number;
  color: string;
}

/** The order's status as the API names it, in title case (e.g. "Delivered", "Shipping"). */
// CHANGED: any status the API sends (it was 'Delivered' | 'Shipped').
export type RecentOrderStatus = string;

export interface RecentOrder {
  id: string;
  customer: string;
  product: string;
  amount: string;
  status: RecentOrderStatus;
}

export interface TopSeller {
  name: string;
  totalSales: string;
  orders: number;
}
