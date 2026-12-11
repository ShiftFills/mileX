/** One currently active deal returned by deals/get. */
export interface Deal {
  id: number;
  name: string;
  code: string;
  type: string;
  discountValue: number;
  minimumOrderAmount: number;
  maximumDiscount: number | null;
  startDate: string;
  endDate: string;
  remainingDays: number;
  timeRemaining: string;
}

/** deals/get payload used by the Home page. */
export interface DealsResponse {
  activeOffers: Deal[];
  highestPriorityOffer: Deal | null;
}
