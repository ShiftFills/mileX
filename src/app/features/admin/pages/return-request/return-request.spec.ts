import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AuthService } from '@core/services/auth.service';
import { ToastService } from '@core/services/toast.service';
import {
  ReturnReasonOption,
  ReturnRequestRow,
  ReturnRequestsPage,
  ShipmentTracking,
  StatusOption,
} from '@shared/models';
import { SearchResults, SearchService } from '@core/services/search.service';
import { OrderExportFile, OrderService } from '@features/orders/services/order.service';
import { DateFilterOption, SellerVerificationService } from '@features/admin/services/seller-verification.service';
import { SellerOnboardingService } from '@features/seller/services/seller-onboarding.service';
import { Observable, Subject, of, throwError } from 'rxjs';
import type { MockInstance } from 'vitest';
import { ReturnRequest } from './return-request';

// CHANGED (new): what OrderService.exportReturnRequests emits.
const exportedFile: OrderExportFile = {
  file: new Blob([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }),
  fileName: 'Return_Request_Report.xlsx',
};

const orderStatuses: StatusOption[] = [
  { id: 24, label: 'PENDING' },
  { id: 25, label: 'APPROVED' },
  // CHANGED (new)
  { id: 26, label: 'REJECTED' },
];
// CHANGED: the shipping statuses (shipping_status/get): the actions dialog's Return Status options (by
// SHIPPING_STATUS_ID), and the names of the return types (RETURN/REFUND, RETURN/REPLACE) of RETURN_OPTION.
const shippingStatuses: StatusOption[] = [
  { id: 28, label: 'RETURN/REFUND' },
  { id: 27, label: 'RETURN/REPLACE' },
  { id: 26, label: 'ON SCHEDULE' },
  { id: 9, label: 'IN TRANSIT' },
  { id: 4, label: 'DELIVERED' },
];
/** CHANGED (new): the order's tracking: the returned product (7, variant 3) and another product of the order. */
const shipment: ShipmentTracking = {
  orderId: 'ORDF0F7C67DDF4611F197100AFFFC1C7849',
  placedOn: '2026-11-10T06:00:00.000Z',
  orderStatus: 'DELIVERED',
  shippingStatus: 'DELIVERED',
  shipmentNumber: 'SHP0005',
  carrier: { name: 'BlueDart', code: 'BLU', color: '#e63946', trackingNo: 'TRK0005' },
  scheduleStatus: '',
  onSchedule: true,
  estimatedDelivery: null,
  steps: [],
  currentStep: 0,
  items: [
    {
      orderId: 30, productId: 16, variantId: 25, sellerId: 49, shippingId: 5, deliveryAddressId: 10,
      name: 'Lenovo IdeaPad Slim 57', sku: 'SKU0016', quantity: 1, price: 6000, icon: '', tone: 'accent',
    },
    {
      orderId: 7, productId: 7, variantId: 3, sellerId: 24, shippingId: 5, deliveryAddressId: 1,
      name: 'Lenovo ThinkPad E14', sku: 'SKU0007', quantity: 2, price: 45000, icon: '', tone: 'neutral',
    },
  ],
  address: { name: 'Pooja Sree', lines: ['13/5a, 2nd Street', 'Chennai, Tamil Nadu, India, 600040'], phone: '9876543210' },
};
const returnReasons: ReturnReasonOption[] = [
  { REASON_ID: 19, REASON: 'Product is unsuitable for my needs' },
  { REASON_ID: 20, REASON: 'Other' },
];
const dateFilters: DateFilterOption[] = [
  { id: 1, label: '7 Days', days: 7 },
  { id: 2, label: '30 Days', days: 30 },
  { id: 3, label: '60 Days', days: 60 },
  { id: 4, label: '90 Days', days: 90 },
  { id: 5, label: '180 Days', days: 180 },
];

function makeReturnRequest(overrides: Partial<ReturnRequestRow> = {}): ReturnRequestRow {
  return {
    returnId: 2,
    orderId: 7,
    orderNumber: 'ORDF0F7C67DDF4611F197100AFFFC1C7849',
    productId: 7,
    productName: 'Lenovo ThinkPad E14',
    quantity: 2,
    reason: 'Product Damaged',
    description: 'Received damaged product',
    images: ['image-1.jpg', 'image-2.jpg', 'image-3.jpg', 'image-4.jpg'],
    pickupAddressId: 1,
    address: '13/5a, 2nd Street, Chennai',
    sellerId: null,
    customerId: 1,
    customerName: 'Pooja Sree',
    customerMobile: '43559488848',
    variantId: 3,
    status: 'PENDING',
    createdAt: '2026-11-16T02:45:11.000Z',
    // CHANGED (new)
    statusId: null,
    reasonId: null,
    returnOptionId: 28,
    returnOptionName: null,
    sellerName: null,
    ...overrides,
  };
}

describe('ReturnRequest', () => {
  let fixture: ComponentFixture<ReturnRequest>;
  let root: HTMLElement;
  let orderService: {
    getOrderStatuses: ReturnType<typeof vi.fn>;
    getReturnReasons: ReturnType<typeof vi.fn>;
    getReturnRequests: ReturnType<typeof vi.fn>;
    getReturnRequestCounts: ReturnType<typeof vi.fn>;
    getSellerReturnRequests: ReturnType<typeof vi.fn>;
    // CHANGED (new)
    getShippingStatuses: ReturnType<typeof vi.fn>;
    getShipmentTracking: ReturnType<typeof vi.fn>;
    reviewReturnRequest: ReturnType<typeof vi.fn>;
    returnReviewErrorMessage: ReturnType<typeof vi.fn>;
    // CHANGED (new): GET return_request/export.
    exportReturnRequests: ReturnType<typeof vi.fn>;
    returnExportErrorMessage: ReturnType<typeof vi.fn>;
  };
  let toast: { showError: ReturnType<typeof vi.fn>; showSuccess: ReturnType<typeof vi.fn> };
  // CHANGED (new): the screen picks the Admin or Seller API from the logged-in role (Admin by default).
  let userType: string;
  let sellerOnboarding: { getCurrentSellerId: ReturnType<typeof vi.fn> };
  let dateFilterService: {
    getDateFilters: ReturnType<typeof vi.fn>;
    getDateFilterErrorMessage: ReturnType<typeof vi.fn>;
  };
  // CHANGED (new): the global search (GET search, its RETURNS).
  let searchApi: ReturnType<typeof vi.fn>;
  const returnsFound = (ids: number[]): SearchResults => ({
    modules: [
      { module: 'RETURNS', records: ids.map((id) => ({ module: 'RETURNS', id, title: `RET-${id}`, price: null })) },
      // Another module's record with a return's ID: never shown here.
      { module: 'ORDERS', records: [{ module: 'ORDERS', id: 41, title: 'ORD-41', price: null }] },
    ],
  });

  beforeEach(async () => {
    const defaultPage: ReturnRequestsPage = { requests: [makeReturnRequest()], totalRecords: 25 };
    searchApi = vi.fn(() => of(returnsFound([2])));
    orderService = {
      getOrderStatuses: vi.fn(() => of(orderStatuses)),
      getReturnReasons: vi.fn(() => of(returnReasons)),
      getReturnRequests: vi.fn(() => of(defaultPage)),
      getReturnRequestCounts: vi.fn(() => of({ totalRequests: 3, pending: 0, inTransit: 0, approved: 3, rejected: 0 })),
      getSellerReturnRequests: vi.fn(() => of(defaultPage)),
      getShippingStatuses: vi.fn(() => of(shippingStatuses)),
      getShipmentTracking: vi.fn(() => of(shipment)),
      reviewReturnRequest: vi.fn(() => of('Return request updated successfully.')),
      returnReviewErrorMessage: vi.fn((error: unknown) => (error instanceof Error ? error.message : 'Failed.')),
      exportReturnRequests: vi.fn(() => of(exportedFile)),
      returnExportErrorMessage: vi.fn((error: unknown) =>
        error instanceof Error ? error.message : 'Return requests could not be exported.',
      ),
    };
    toast = { showError: vi.fn(), showSuccess: vi.fn() };
    userType = 'ADMIN';
    sellerOnboarding = { getCurrentSellerId: vi.fn(() => of(24)) };
    dateFilterService = {
      getDateFilters: vi.fn(() => of(dateFilters)),
      getDateFilterErrorMessage: vi.fn(() => 'Date ranges could not be loaded.'),
    };
    await TestBed.configureTestingModule({
      imports: [ReturnRequest],
      providers: [
        { provide: OrderService, useValue: orderService },
        { provide: ToastService, useValue: toast },
        { provide: AuthService, useValue: { user: () => ({ userType }) } },
        { provide: SellerOnboardingService, useValue: sellerOnboarding },
        { provide: SellerVerificationService, useValue: dateFilterService },
        { provide: SearchService, useValue: { search: searchApi } },
      ],
    }).compileComponents();
  });

  async function renderScreen(): Promise<void> {
    fixture = TestBed.createComponent(ReturnRequest);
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

  // CHANGED (new): the details / status update dialog.
  const text = (element: Element | null | undefined): string => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const dialog = (): HTMLElement | null => root.querySelector('.return-dialog');
  /** The dialog's current return status and return type. */
  const statusBadges = (): string[] =>
    Array.from(dialog()?.querySelectorAll('.return-dialog__statuses app-badge') ?? [], (badge) => text(badge));
  const buttonIn = (container: Element | null, label: string): HTMLButtonElement =>
    Array.from(container?.querySelectorAll<HTMLButtonElement>('button') ?? []).find((button) => text(button) === label)!;
  /** label → value of a details section ("Order & product", …). */
  const section = (title: string): Record<string, string> => {
    const heading = Array.from(dialog()?.querySelectorAll('h3') ?? []).find((h3) => text(h3) === title);
    const list = heading?.nextElementSibling;
    return Object.fromEntries(
      Array.from(list?.querySelectorAll('dl > div') ?? [], (item) => [text(item.querySelector('dt')), text(item.querySelector('dd'))]),
    );
  };

  /** CHANGED: the details open from the row's order number (View is removed). */
  async function openDetails(index = 0): Promise<void> {
    root.querySelectorAll<HTMLButtonElement>('button[aria-label^="Open return #"]')[index].click();
    await settle();
  }

  // ---- CHANGED (new): the actions dialog (the row's three-dot action) ----

  /** The row's three-dot action. */
  async function openActions(index = 0): Promise<void> {
    root.querySelectorAll<HTMLButtonElement>('button[aria-label^="Manage return"]')[index].click();
    await settle();
  }

  /** The Return Status dropdown's option labels. */
  async function actionStatusOptions(): Promise<string[]> {
    const trigger = root.querySelector<HTMLButtonElement>('#action-return-status')!;
    trigger.click();
    await settle();
    const labels = Array.from(dialog()?.querySelectorAll('[role="option"]') ?? [], (option) => text(option));
    trigger.click();
    await settle();
    return labels;
  }

  async function pickActionStatus(label: string): Promise<void> {
    root.querySelector<HTMLButtonElement>('#action-return-status')!.click();
    await settle();
    Array.from(dialog()!.querySelectorAll<HTMLButtonElement>('[role="option"]')).find((option) => text(option) === label)!.click();
    await settle();
  }

  /** The dialog's Approve / Reject / Save Status / Cancel button. */
  const actionButton = (label: string): HTMLButtonElement => buttonIn(dialog()?.querySelector('.return-dialog__actions') ?? null, label);

  async function clickAction(label: string): Promise<void> {
    actionButton(label).click();
    await settle();
  }

  it('loads API records with all statuses and the required initial filters', async () => {
    await renderScreen();

    expect(orderService.getOrderStatuses).toHaveBeenCalledOnce();
    expect(orderService.getOrderStatuses).toHaveBeenCalledWith(10, 0);
    expect(dateFilterService.getDateFilters).toHaveBeenCalledOnce();
    expect(orderService.getReturnReasons).toHaveBeenCalledOnce();
    expect(orderService.getReturnRequestCounts).toHaveBeenCalledOnce();
    expect(orderService.getReturnRequests).toHaveBeenCalledOnce();
    expect(orderService.getReturnRequests).toHaveBeenCalledWith({
      DAYS: 30,
      RETURN_STATUS: -1,
      RETURN_REASON: -1,
      LIMIT: 5,
      OFFSET: 0,
    });
    expect(orderService.getSellerReturnRequests).not.toHaveBeenCalled();
    expect(sellerOnboarding.getCurrentSellerId).not.toHaveBeenCalled();
    expect(root.querySelector('h1')?.textContent).toContain('Return Request');
    expect(root.querySelectorAll('app-stat-card').length).toBe(5);
    expect(Array.from(root.querySelectorAll<HTMLSelectElement>('#return-date-range option'), (option) => [option.value, option.textContent?.trim()]))
      .toEqual([['7', '7 Days'], ['30', '30 Days'], ['60', '60 Days'], ['90', '90 Days'], ['180', '180 Days']]);
    expect(root.querySelectorAll('tbody tr').length).toBe(1);
    expect(root.querySelector('tbody')?.textContent).toContain(
      'ORDF0F7C67DDF4611F197100AFFFC1C7849',
    );
    // The Return Images column is shared by Admin and Seller. No row selection column (and no checkboxes).
    expect(Array.from(root.querySelectorAll('thead th'), (th) => th.textContent?.trim())).toEqual([
      'Order No', 'Product', 'Seller', 'Quantity', 'Return Type', 'Return Reason', 'Return Images', 'Pickup Address',
      'Return Status', 'Requested On', 'Actions',
    ]);
    expect(root.querySelector('.admin-list-table app-checkbox, .admin-list-table input[type="checkbox"]')).toBeNull();
    expect(root.querySelector('tbody')?.textContent).not.toContain('#2');
    // The product's variant under its name; the seller (no SELLER_ID here).
    expect(root.querySelector('tbody')?.textContent).toContain('Variant #3');
    expect(root.querySelector('tbody td:nth-child(3)')?.textContent?.trim()).toBe('—');
    // CHANGED: one three-dot action per row (View and Review are removed).
    const actions = root.querySelectorAll('tbody td:last-child button');
    expect(actions.length).toBe(1);
    expect(actions[0].getAttribute('aria-label')).toBe('Manage return #2');
    expect(actions[0].getAttribute('aria-haspopup')).toBe('dialog');
    expect(root.querySelector('button[aria-label^="View return"], button[aria-label^="Review return"]')).toBeNull();
    expect(root.querySelector('tbody')?.textContent).toContain('Lenovo ThinkPad E14');
    expect(root.querySelector('tbody')?.textContent).toContain('Received damaged product');
    expect(root.querySelector('tbody')?.textContent).toContain('Pooja Sree');
    expect(root.querySelector('tbody')?.textContent).toContain('43559488848');
    expect(root.querySelector('tbody')?.textContent).toContain('13/5a, 2nd Street, Chennai');
    expect(root.querySelector('tbody')?.textContent).toContain('Pending');
    // RETURN_OPTION 28 named from the return types. CHANGED: the shipping statuses are also the actions dialog's
    // Return Status options (read once).
    expect(orderService.getShippingStatuses).toHaveBeenCalledOnce();
    expect(root.querySelector('tbody app-badge')?.textContent?.trim()).toBe('Return/Refund');
    expect(root.querySelectorAll('.return-image-thumbnail')).toHaveLength(4);
    expect(root.querySelectorAll('.return-image-thumbnail img')).toHaveLength(4);
    // Created date uses the project's 'dd MMM y' format (day depends on the test machine's zone).
    expect(root.querySelector('.return-date')?.textContent).toMatch(/^\d{2} Nov 2026$/);
  });

  it('selects All Status, All reasons and 30 days by default', async () => {
    await renderScreen();

    expect(root.querySelector<HTMLSelectElement>('#admin-return-status')!.value).toBe('-1');
    expect(root.querySelector<HTMLSelectElement>('#admin-return-reason')!.value).toBe('-1');
    expect(root.querySelector<HTMLSelectElement>('#return-date-range')!.value).toBe('30');
  });

  // CHANGED: a numeric RETURN_STATUS is named through All Status, and that name (not a fixed ID) decides whether the
  // request is already Approved.
  it('resolves numeric status IDs through All Status, also for the actions dialog\'s Approve / Reject', async () => {
    orderService.getOrderStatuses.mockReturnValue(of([{ id: 6, label: 'PENDING' }, { id: 7, label: 'APPROVED' }]));
    orderService.getReturnRequests.mockReturnValue(
      of({ requests: [makeReturnRequest({ status: '6' }), makeReturnRequest({ returnId: 3, status: '7' })], totalRecords: 2 }),
    );
    await renderScreen();

    const rows = root.querySelectorAll<HTMLElement>('tbody tr');
    expect(rows[0].textContent).toContain('Pending');
    expect(rows[1].textContent).toContain('Approved');
    await openActions(1);
    expect(dialog()?.querySelector('.return-actions-dialog__approve')).toBeNull();
    expect(dialog()?.querySelector('.return-actions-dialog__reject')).toBeNull();
    expect(actionButton('Save Status').disabled).toBe(false);
    await clickAction('Cancel');
    await openActions(0);
    expect(dialog()?.querySelector('.return-actions-dialog__approve')).not.toBeNull();
    expect(dialog()?.querySelector('.return-actions-dialog__reject')).not.toBeNull();
  });

  it('renders a row whose optional fields are all null without errors', async () => {
    orderService.getReturnRequests.mockReturnValue(
      of({
        requests: [
          makeReturnRequest({
            returnId: 9,
            orderId: null,
            orderNumber: null,
            productId: null,
            productName: null,
            quantity: null,
            reason: null,
            description: null,
            images: [],
            pickupAddressId: null,
            address: null,
            customerId: null,
            customerName: null,
            customerMobile: null,
            variantId: null,
            status: null,
            createdAt: null,
          }),
        ],
        totalRecords: 1,
      } satisfies ReturnRequestsPage),
    );
    await renderScreen();

    const row = root.querySelector('tbody tr') as HTMLElement;
    // CHANGED: the row's action names the return (there is no Return ID column).
    expect(row.querySelector('button[aria-label^="Manage return"]')?.getAttribute('aria-label')).toBe('Manage return #9');
    expect(row.querySelector('.return-date')?.textContent?.trim()).toBe('—');
    expect(row.textContent).toContain('—');
    expect(row.querySelector('td:nth-child(7)')?.textContent?.trim()).toBe('—');
  });

  it('opens a larger preview for a return image thumbnail', async () => {
    await renderScreen();

    root.querySelector<HTMLButtonElement>('.return-image-thumbnail')!.click();
    await settle();

    expect(root.querySelector('.return-image-preview img')?.getAttribute('src')).toBe('image-1.jpg');
    expect(root.querySelector('.return-image-preview')?.getAttribute('aria-modal')).toBe('true');
    root.querySelector<HTMLButtonElement>('[aria-label="Close image preview"]')!.click();
    await settle();
    expect(root.querySelector('.return-image-preview')).toBeNull();
  });

  it('shows API-provided status and reason labels and sends their IDs when changed', async () => {
    await renderScreen();

    const status = root.querySelector<HTMLSelectElement>('#admin-return-status')!;
    const reason = root.querySelector<HTMLSelectElement>('#admin-return-reason')!;
    expect(Array.from(status.options).map((option) => option.textContent?.trim())).toEqual([
      'All Status',
      'PENDING',
      'APPROVED',
      'REJECTED',
    ]);
    expect(Array.from(reason.options).map((option) => option.textContent?.trim())).toEqual([
      'All Return Reasons',
      'Product is unsuitable for my needs',
      'Other',
    ]);
    expect(reason.options[1].value).toBe('19');

    status.value = '25';
    status.dispatchEvent(new Event('change'));
    await settle();
    reason.value = '19';
    reason.dispatchEvent(new Event('change'));
    await settle();

    expect(orderService.getReturnRequests).toHaveBeenLastCalledWith({
      DAYS: 30,
      RETURN_STATUS: 25,
      RETURN_REASON: 19,
      LIMIT: 5,
      OFFSET: 0,
    });
  });

  it('refreshes the existing table from each filtered and paginated API response', async () => {
    orderService.getReturnRequests
      .mockReturnValueOnce(
        of({
          requests: [makeReturnRequest({ orderNumber: 'ORD-FIRST-PAGE' })],
          totalRecords: 25,
        } satisfies ReturnRequestsPage),
      )
      .mockReturnValue(
        of({
          requests: [makeReturnRequest({ returnId: 12, orderNumber: 'ORD-UPDATED-PAGE' })],
          totalRecords: 15,
        } satisfies ReturnRequestsPage),
      );
    await renderScreen();

    expect(root.querySelector('tbody')?.textContent).toContain('ORD-FIRST-PAGE');
    const status = root.querySelector<HTMLSelectElement>('#admin-return-status')!;
    status.value = '25';
    status.dispatchEvent(new Event('change'));
    await settle();
    expect(root.querySelector('tbody')?.textContent).toContain('ORD-UPDATED-PAGE');
    expect(root.querySelector('tbody')?.textContent).not.toContain('ORD-FIRST-PAGE');

    const nextPage = root.querySelector<HTMLButtonElement>(
      'nav[aria-label="Return request pages"] button[aria-label="Next page"]',
    )!;
    nextPage.click();
    await settle();
    expect(orderService.getReturnRequests).toHaveBeenLastCalledWith({
      DAYS: 30,
      RETURN_STATUS: 25,
      RETURN_REASON: -1,
      LIMIT: 5,
      OFFSET: 5,
    });
    expect(root.querySelector('tbody')?.textContent).toContain('ORD-UPDATED-PAGE');
  });

  // CHANGED (new): 5 requests per page.
  it('shows 5 requests per page, with the pages from total_records', async () => {
    orderService.getReturnRequests.mockReturnValue(of({
      requests: [1, 2, 3, 4, 5].map((returnId) => makeReturnRequest({ returnId })),
      totalRecords: 12,
    } satisfies ReturnRequestsPage));
    await renderScreen();

    expect(root.querySelectorAll('tbody tr').length).toBe(5);
    const pagination = root.querySelector('app-pagination');
    expect(pagination?.querySelector('.pagination__summary')?.textContent?.replace(/\s+/g, ' ').trim())
      .toBe('Showing 1–5 of 12 requests');
    expect(Array.from(pagination?.querySelectorAll('nav button:not([aria-label])') ?? [], (button) => button.textContent?.trim()))
      .toEqual(['1', '2', '3']);

    pagination!.querySelector<HTMLButtonElement>('button[aria-label="Next page"]')!.click();
    await settle();
    expect(orderService.getReturnRequests).toHaveBeenLastCalledWith({
      DAYS: 30, RETURN_STATUS: -1, RETURN_REASON: -1, LIMIT: 5, OFFSET: 5,
    });
    expect(pagination?.querySelector('.pagination__summary')?.textContent?.replace(/\s+/g, ' ').trim())
      .toBe('Showing 6–10 of 12 requests');
  });

  it('resets the offset when days or lookup filters change and paginates from total_records', async () => {
    await renderScreen();

    const nextPage = root.querySelector<HTMLButtonElement>(
      'nav[aria-label="Return request pages"] button[aria-label="Next page"]',
    )!;
    nextPage.click();
    await settle();
    expect(orderService.getReturnRequests).toHaveBeenLastCalledWith({
      DAYS: 30,
      RETURN_STATUS: -1,
      RETURN_REASON: -1,
      LIMIT: 5,
      OFFSET: 5,
    });

    const dateRange = root.querySelector<HTMLSelectElement>('#return-date-range')!;
    dateRange.value = '90';
    dateRange.dispatchEvent(new Event('change'));
    await settle();
    expect(orderService.getReturnRequests).toHaveBeenLastCalledWith({
      DAYS: 90,
      RETURN_STATUS: -1,
      RETURN_REASON: -1,
      LIMIT: 5,
      OFFSET: 0,
    });
  });

  it('shows an empty state for an empty API page', async () => {
    orderService.getReturnRequests.mockReturnValue(
      of({ requests: [], totalRecords: 0 } satisfies ReturnRequestsPage),
    );
    await renderScreen();

    expect(root.querySelector('tbody')?.textContent).toContain('No return requests match these filters.');
    expect(root.querySelector('.pagination__summary')?.textContent).toContain('0 requests');
  });

  it('shows an API error and retries the request', async () => {
    orderService.getReturnRequests
      .mockReturnValueOnce(throwError(() => new Error('Return service unavailable.')))
      .mockReturnValue(of({ requests: [], totalRecords: 0 } satisfies ReturnRequestsPage));
    await renderScreen();

    expect(root.querySelector('[role="alert"]')?.textContent).toContain(
      'Return service unavailable.',
    );
    expect(toast.showError).toHaveBeenCalledWith('Return service unavailable.');
    (root.querySelector('.alert button') as HTMLButtonElement).click();
    await settle();

    expect(orderService.getReturnRequests).toHaveBeenCalledTimes(2);
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(root.querySelector('tbody')?.textContent).toContain('No return requests match these filters.');
  });

  it('shows an empty reason state and retries a failed reason lookup', async () => {
    orderService.getReturnReasons
      .mockReturnValueOnce(throwError(() => new Error('Reasons unavailable.')))
      .mockReturnValue(of(returnReasons));
    await renderScreen();

    expect(root.querySelector('[role="alert"]')?.textContent).toContain('Reasons unavailable.');
    expect(toast.showError).toHaveBeenCalledWith('Reasons unavailable.');
    (root.querySelector('.admin-list-filter-error button') as HTMLButtonElement).click();
    await settle();

    expect(orderService.getReturnReasons).toHaveBeenCalledTimes(2);
    expect(Array.from(root.querySelectorAll('#admin-return-reason option')).map((option) => option.textContent?.trim()))
      .toContain('Other');
  });

  it('loads all requests when the All Status API has no PENDING record', async () => {
    orderService.getOrderStatuses.mockReturnValue(of([{ id: 25, label: 'APPROVED' }]));
    await renderScreen();

    expect(orderService.getReturnRequests).toHaveBeenCalledWith({
      DAYS: 30,
      RETURN_STATUS: -1,
      RETURN_REASON: -1,
      LIMIT: 5,
      OFFSET: 0,
    });
    expect(root.querySelector('tbody')?.textContent).toContain('ORDF0F7C67DDF4611F197100AFFFC1C7849');
  });

  it('keeps the Return Requests table available when the status lookup fails', async () => {
    orderService.getOrderStatuses.mockReturnValue(
      throwError(() => new Error('Return statuses unavailable.')),
    );
    await renderScreen();

    expect(orderService.getReturnRequests).toHaveBeenCalledWith({
      DAYS: 30,
      RETURN_STATUS: -1,
      RETURN_REASON: -1,
      LIMIT: 5,
      OFFSET: 0,
    });
    expect(root.querySelector('tbody')?.textContent).toContain('ORDF0F7C67DDF4611F197100AFFFC1C7849');
    expect(root.querySelector('[role="alert"]')?.textContent).toContain(
      'Return statuses unavailable.',
    );
  });

  // ---- CHANGED: details (read only), opened from the order number ----

  it('shows a request\'s details with the returned product\'s SKU, price, seller and shipment from its tracking', async () => {
    await renderScreen();
    await openDetails();

    expect(orderService.getShipmentTracking).toHaveBeenCalledWith('ORDF0F7C67DDF4611F197100AFFFC1C7849');
    expect(dialog()?.getAttribute('role')).toBe('dialog');
    expect(text(dialog()?.querySelector('h2'))).toBe('Return #2');
    expect(statusBadges()).toEqual(['Pending', 'Return/Refund']);
    expect(section('Return details')).toMatchObject({
      'Return ID': '#2', 'Return Type': 'Return/Refund', 'Return Reason': 'Product Damaged',
      'Additional Details': 'Received damaged product',
    });
    // The tracking row of the returned product (7, variant 3), not the order's other product.
    expect(section('Order & product')).toEqual({
      'Order Number': 'ORDF0F7C67DDF4611F197100AFFFC1C7849', Product: 'Lenovo ThinkPad E14', SKU: 'SKU0007',
      Variant: '#3', Quantity: '2', 'Unit Price': '₹45,000.00', Seller: 'Seller #24',
    });
    expect(section('Pickup')).toEqual({
      'Pickup Address': '13/5a, 2nd Street, Chennai', Customer: 'Pooja Sree', Mobile: '43559488848',
    });
    expect(section('Shipment')).toEqual({
      'Order Status': 'Delivered', 'Shipping Status': 'Delivered', Carrier: 'BlueDart', 'Tracking Number': 'TRK0005',
      'Shipment Number': 'SHP0005',
    });
    // Every photo of the request.
    expect(dialog()?.querySelectorAll('.return-gallery__item img').length).toBe(4);
    // CHANGED: read only (the status is updated from the actions dialog).
    expect(dialog()?.querySelector('app-searchable-select')).toBeNull();
    expect(Array.from(dialog()?.querySelectorAll('.return-dialog__actions button') ?? [], (button) => text(button))).toEqual(['Close']);

    buttonIn(dialog(), 'Close').click();
    await settle();
    expect(dialog()).toBeNull();
  });

  it('keeps the details without the shipment when the order\'s tracking cannot be read, with Try again', async () => {
    orderService.getShipmentTracking
      .mockReturnValueOnce(throwError(() => new Error('Tracking unavailable')))
      .mockReturnValue(of(shipment));
    await renderScreen();
    await openDetails();

    expect(text(dialog())).toContain('Shipment details are not available for this order.');
    expect(section('Order & product')).toMatchObject({ SKU: '—', 'Unit Price': '—', Product: 'Lenovo ThinkPad E14' });
    buttonIn(dialog(), 'Try again').click();
    await settle();
    expect(section('Order & product')).toMatchObject({ SKU: 'SKU0007' });
  });

  // ---- CHANGED (new): the actions dialog: Return Status (shipping statuses), Approve, Reject, Save Status ----

  it('shows return image thumbnails in Manage Return and opens their preview', async () => {
    await renderScreen();
    await openActions();

    expect(dialog()?.querySelectorAll('.return-image-thumbnail')).toHaveLength(4);
    dialog()?.querySelector<HTMLButtonElement>('.return-image-thumbnail')!.click();
    await settle();

    expect(root.querySelector('.return-image-preview img')?.getAttribute('src')).toBe('image-1.jpg');
    root.querySelector<HTMLButtonElement>('[aria-label="Close image preview"]')!.click();
    await settle();
    expect(dialog()).not.toBeNull();
  });

  it('approves with the Return Status picked: { RETURN_ID, RETURN_STATUS: SHIPPING_STATUS_ID, ACTION: APPROVED }', async () => {
    orderService.getReturnRequests
      .mockReturnValueOnce(of({ requests: [makeReturnRequest()], totalRecords: 25 }))
      .mockReturnValue(of({ requests: [makeReturnRequest({ status: 'APPROVED' })], totalRecords: 25 }));
    await renderScreen();
    await openActions();

    expect(dialog()?.getAttribute('role')).toBe('dialog');
    expect(text(dialog()?.querySelector('h2'))).toBe('Manage Return #2');
    expect(text(dialog()?.querySelector('#return-actions-subtitle'))).toBe('Order ORDF0F7C67DDF4611F197100AFFFC1C7849 · Lenovo ThinkPad E14');
    expect(statusBadges()).toEqual(['Pending', 'Return/Refund']);
    // Every shipping status (SHIPPING_STATUS as the label), nothing picked yet.
    expect(text(root.querySelector('#action-return-status'))).toBe('Select the return status');
    expect(await actionStatusOptions()).toEqual(['Return/Refund', 'Return/Replace', 'On Schedule', 'In Transit', 'Delivered']);
    expect(Array.from(dialog()?.querySelectorAll('.return-dialog__actions button') ?? [], (button) => text(button))).toEqual([
      'Cancel', 'Save Status', 'Reject', 'Approve',
    ]);
    expect(actionButton('Approve').disabled).toBe(false);
    expect(actionButton('Reject').disabled).toBe(false);

    await pickActionStatus('In Transit');
    await clickAction('Approve');

    expect(orderService.reviewReturnRequest).toHaveBeenCalledOnce();
    expect(orderService.reviewReturnRequest).toHaveBeenCalledWith({ RETURN_ID: 2, RETURN_STATUS: 9, ACTION: 'APPROVED' });
    expect(toast.showSuccess).toHaveBeenCalledWith('Return request updated successfully.');
    // The dialog closes and the table is read again (it stays on screen meanwhile).
    expect(dialog()).toBeNull();
    expect(orderService.getReturnRequests).toHaveBeenCalledTimes(2);
    expect(orderService.getReturnRequestCounts).toHaveBeenCalledTimes(2);
    expect(root.querySelector('tbody tr')?.textContent).toContain('Approved');

    // Approved now: decision actions are hidden and the status-only action remains available.
    await openActions();
    expect(dialog()?.querySelector('.return-actions-dialog__approve')).toBeNull();
    expect(dialog()?.querySelector('.return-actions-dialog__reject')).toBeNull();
    expect(actionButton('Save Status').disabled).toBe(false);
    expect(text(dialog()?.querySelector('.return-actions-dialog__hint'))).toBe('This request is already approved, so it cannot be approved again.');
  });

  it('rejects with ACTION REJECTED, and shows the rejection at once even when the listing cannot be read again', async () => {
    orderService.getReturnRequests
      .mockReturnValueOnce(of({ requests: [makeReturnRequest()], totalRecords: 25 }))
      .mockReturnValue(throwError(() => new Error('Listing unavailable')));
    await renderScreen();
    await openActions();
    await pickActionStatus('Return/Refund');
    await clickAction('Reject');

    expect(orderService.reviewReturnRequest).toHaveBeenCalledWith({ RETURN_ID: 2, RETURN_STATUS: 28, ACTION: 'REJECTED' });
    expect(dialog()).toBeNull();
    expect(toast.showError).toHaveBeenCalledWith('Listing unavailable');
    expect(root.querySelector('tbody tr')?.textContent).toContain('Rejected');

    // Rejected now: no decision buttons are offered again.
    await openActions();
    expect(dialog()?.querySelector('.return-actions-dialog__approve')).toBeNull();
    expect(dialog()?.querySelector('.return-actions-dialog__reject')).toBeNull();
    expect(actionButton('Save Status').disabled).toBe(false);
    expect(orderService.reviewReturnRequest).toHaveBeenCalledOnce();
  });

  it('updates a non-pending request status only with Save Status: ACTION null', async () => {
    orderService.getReturnRequests.mockReturnValue(of({
      requests: [makeReturnRequest({ status: 'APPROVED' })],
      totalRecords: 25,
    }));
    await renderScreen();
    await openActions();
    expect(actionButton('Save Status').disabled).toBe(false);
    await pickActionStatus('Return/Replace');
    await clickAction('Save Status');

    expect(orderService.reviewReturnRequest).toHaveBeenCalledOnce();
    expect(orderService.reviewReturnRequest).toHaveBeenCalledWith({ RETURN_ID: 2, RETURN_STATUS: 27, ACTION: null });
    expect(toast.showSuccess).toHaveBeenCalledWith('Return request updated successfully.');
    expect(dialog()).toBeNull();
    // No decision was made, so the row retains the status from its refreshed listing.
    expect(orderService.getReturnRequests).toHaveBeenCalledTimes(2);
    expect(root.querySelector('tbody tr')?.textContent).toContain('Approved');
  });

  it('requires a Return Status before Approve or Reject, while Save Status stays disabled for pending requests', async () => {
    await renderScreen();
    await openActions();

    for (const label of ['Approve', 'Reject']) {
      await clickAction(label);
      expect(text(dialog()?.querySelector('#action-return-status-error')), label).toBe('Select a return status to continue.');
      expect(root.querySelector('#action-return-status')?.getAttribute('aria-invalid'), label).toBe('true');
    }
    expect(actionButton('Save Status').disabled).toBe(true);
    expect(orderService.reviewReturnRequest).not.toHaveBeenCalled();
    expect(dialog()).not.toBeNull();

    await pickActionStatus('Delivered');
    expect(dialog()?.querySelector('#action-return-status-error')).toBeNull();
  });

  it('shows decision buttons only for pending requests and enables Save Status for every other status', async () => {
    orderService.getReturnRequests.mockReturnValue(of({
      requests: [
        makeReturnRequest({ returnId: 4, status: 'PENDING' }),
        makeReturnRequest({ returnId: 5, status: 'APPROVED' }),
        makeReturnRequest({ returnId: 6, status: 'REJECTED' }),
        makeReturnRequest({ returnId: 7, status: 'AMOUNT CREDITED' }),
        makeReturnRequest({ returnId: 8, status: 'RETURNED' }),
      ],
      totalRecords: 5,
    }));
    await renderScreen();
    const states = async (index: number): Promise<[boolean, boolean, boolean]> => {
      await openActions(index);
      const result: [boolean, boolean, boolean] = [
        !!dialog()?.querySelector('.return-actions-dialog__approve'),
        !!dialog()?.querySelector('.return-actions-dialog__reject'),
        actionButton('Save Status').disabled,
      ];
      await clickAction('Cancel');
      return result;
    };

    expect(await states(0)).toEqual([true, true, true]);
    for (const index of [1, 2, 3, 4]) expect(await states(index)).toEqual([false, false, false]);
  });

  it('enables Save Status for a non-pending request and still requires a selected status before saving', async () => {
    orderService.getReturnRequests.mockReturnValue(of({
      requests: [makeReturnRequest({ status: 'RETURNED' })],
      totalRecords: 1,
    }));
    await renderScreen();
    await openActions();

    expect(actionButton('Save Status').disabled).toBe(false);
    await clickAction('Save Status');
    expect(text(dialog()?.querySelector('#action-return-status-error'))).toBe('Select a return status to continue.');
    expect(orderService.reviewReturnRequest).not.toHaveBeenCalled();

    await pickActionStatus('Return/Replace');
    expect(actionButton('Save Status').disabled).toBe(false);
    await clickAction('Save Status');
    expect(orderService.reviewReturnRequest).toHaveBeenCalledWith({ RETURN_ID: 2, RETURN_STATUS: 27, ACTION: null });
  });

  it('shows the update in progress, sends it once and keeps the dialog open until it ends', async () => {
    let finishUpdate!: (message: string) => void;
    orderService.reviewReturnRequest.mockReturnValueOnce(
      new Observable<string>((subscriber) => {
        finishUpdate = (message) => {
          subscriber.next(message);
          subscriber.complete();
        };
      }),
    );
    await renderScreen();
    await openActions();
    await pickActionStatus('In Transit');
    await clickAction('Approve');

    const approving = actionButton('Approving…');
    expect(approving.getAttribute('aria-busy')).toBe('true');
    expect(approving.disabled).toBe(true);
    for (const label of ['Cancel', 'Save Status', 'Reject']) expect(actionButton(label).disabled, label).toBe(true);
    expect(dialog()?.querySelector<HTMLButtonElement>('.return-dialog__close')?.disabled).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('#action-return-status')?.disabled).toBe(true);
    approving.click();
    await settle();
    expect(orderService.reviewReturnRequest).toHaveBeenCalledOnce();

    finishUpdate('Return request approved');
    await settle();
    expect(dialog()).toBeNull();
    expect(toast.showSuccess).toHaveBeenCalledWith('Return request approved');
    expect(orderService.getReturnRequests).toHaveBeenCalledTimes(2);
  });

  it('keeps the dialog open with the reason when the update fails, and lets the admin try again', async () => {
    orderService.getReturnRequests.mockReturnValue(of({
      requests: [makeReturnRequest({ status: 'APPROVED' })],
      totalRecords: 1,
    }));
    orderService.reviewReturnRequest.mockReturnValueOnce(throwError(() => new Error('Return request is closed')));
    await renderScreen();
    await openActions();
    await pickActionStatus('Return/Replace');
    await clickAction('Save Status');

    expect(orderService.returnReviewErrorMessage).toHaveBeenCalledWith(expect.any(Error), null);
    expect(text(dialog()?.querySelector('.return-actions-dialog__alert'))).toBe('Return request is closed');
    expect(toast.showError).toHaveBeenCalledWith('Return request is closed');
    expect(orderService.getReturnRequests).toHaveBeenCalledOnce();
    // The choice is kept and can be sent again.
    expect(text(root.querySelector('#action-return-status'))).toBe('Return/Replace');
    await clickAction('Save Status');
    expect(orderService.reviewReturnRequest).toHaveBeenLastCalledWith({ RETURN_ID: 2, RETURN_STATUS: 27, ACTION: null });
    expect(dialog()).toBeNull();
  });

  it('cannot update while the shipping statuses are unavailable, and offers Retry', async () => {
    // The page's read and the dialog's own retry when it opens both fail.
    orderService.getShippingStatuses
      .mockReturnValueOnce(throwError(() => new Error('Shipping statuses unavailable.')))
      .mockReturnValueOnce(throwError(() => new Error('Shipping statuses unavailable.')))
      .mockReturnValue(of(shippingStatuses));
    await renderScreen();
    await openActions();

    expect(orderService.getShippingStatuses).toHaveBeenCalledTimes(2);
    expect(root.querySelector<HTMLButtonElement>('#action-return-status')?.disabled).toBe(true);
    expect(text(dialog())).toContain('Return statuses could not be loaded, so the return cannot be updated right now.');
    await clickAction('Approve');
    expect(orderService.reviewReturnRequest).not.toHaveBeenCalled();

    buttonIn(dialog(), 'Retry').click();
    await settle();
    expect(orderService.getShippingStatuses).toHaveBeenCalledTimes(3);
    expect(await actionStatusOptions()).toEqual(['Return/Refund', 'Return/Replace', 'On Schedule', 'In Transit', 'Delivered']);
    await pickActionStatus('Return/Refund');
    await clickAction('Approve');
    expect(orderService.reviewReturnRequest).toHaveBeenCalledWith({ RETURN_ID: 2, RETURN_STATUS: 28, ACTION: 'APPROVED' });
  });

  it('sorts the page\'s requests by a column, ascending then descending', async () => {
    orderService.getReturnRequests.mockReturnValue(of({
      requests: [
        makeReturnRequest({ returnId: 5, orderNumber: 'ORD0005', createdAt: '2026-11-18T02:00:00.000Z' }),
        makeReturnRequest({ returnId: 2, orderNumber: 'ORD0010', createdAt: null }),
        makeReturnRequest({ returnId: 9, orderNumber: 'ORD0001', createdAt: '2026-11-12T02:00:00.000Z' }),
      ],
      totalRecords: 3,
    }));
    await renderScreen();
    // CHANGED: the rows by their order numbers (the Return ID column, and its sort, are removed).
    const orders = (): string[] => Array.from(root.querySelectorAll('.return-order-link'), (cell) => text(cell));
    const sortBy = async (label: string): Promise<void> => {
      root.querySelector<HTMLButtonElement>(`button[aria-label^="Sort by ${label}"]`)!.click();
      await settle();
    };

    expect(root.querySelector('button[aria-label^="Sort by Return ID"]')).toBeNull();
    expect(orders()).toEqual(['ORD0005', 'ORD0010', 'ORD0001']);
    await sortBy('Order No');
    expect(orders()).toEqual(['ORD0001', 'ORD0005', 'ORD0010']);
    expect(root.querySelector('button[aria-label^="Sort by Order No"]')?.getAttribute('aria-label')).toBe('Sort by Order No, sorted ascending');
    await sortBy('Order No');
    expect(orders()).toEqual(['ORD0010', 'ORD0005', 'ORD0001']);
    // A request without a date goes last, in both directions.
    await sortBy('Requested On');
    expect(orders()).toEqual(['ORD0001', 'ORD0005', 'ORD0010']);
    await sortBy('Requested On');
    expect(orders()).toEqual(['ORD0005', 'ORD0001', 'ORD0010']);
  });

  // CHANGED (new): the search is the global search API's RETURNS (it searched the page on screen in the browser).
  describe('search', () => {
    /** The filtered list as the search reads it (LIMIT 100), with these return requests. */
    const scanPage = (rows: ReturnRequestRow[], totalRecords = rows.length): ReturnRequestsPage => ({ requests: rows, totalRecords });
    const scanned = (id: number, orderNumber: string): ReturnRequestRow => makeReturnRequest({ returnId: id, orderNumber });
    const orders = (): string[] => Array.from(root.querySelectorAll('.return-order-link'), (cell) => text(cell));
    async function typeSearch(value: string): Promise<void> {
      const input = root.querySelector<HTMLInputElement>('#admin-return-search')!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      await settle();
    }
    /** Waits past the typing debounce (300 ms). */
    async function pause(): Promise<void> {
      await new Promise((resolve) => setTimeout(resolve, 350));
      await settle();
    }
    /** The listing's page (LIMIT 5) as usual; the search's reads (LIMIT 100) get `scan`. */
    function answerScans(scan: (offset: number) => ReturnRequestsPage, method = orderService.getReturnRequests): void {
      method.mockImplementation((query: { LIMIT: number; OFFSET: number }) =>
        of(query.LIMIT === 100 ? scan(query.OFFSET) : { requests: [makeReturnRequest()], totalRecords: 25 }),
      );
    }

    it('shows every matching request of the filters, found by RETURN_ID, with all its columns and actions', async () => {
      searchApi.mockReturnValue(of(returnsFound([40, 2])));
      answerScans(() => scanPage([scanned(2, 'ORD-2'), scanned(40, 'ORD-40'), scanned(41, 'ORD-41')]));
      await renderScreen();
      await typeSearch('pooja');
      await pause();

      expect(searchApi).toHaveBeenCalledWith('pooja');
      expect(orderService.getReturnRequests).toHaveBeenLastCalledWith({
        DAYS: 30, RETURN_STATUS: -1, RETURN_REASON: -1, LIMIT: 100, OFFSET: 0,
      });
      // In the search's order; return 41 (and order 41) are not matches.
      expect(orders()).toEqual(['ORD-40', 'ORD-2']);
      expect(root.querySelector('button[aria-label="Manage return #40"]')).not.toBeNull();
      expect(root.querySelector('.pagination__summary')?.textContent).toContain('2 requests');
      expect(root.querySelector('.return-list-note')?.textContent).toContain('matching requests');
    });

    it('reads the next part of the list until every match is found, and no further', async () => {
      searchApi.mockReturnValue(of(returnsFound([150])));
      const all = Array.from({ length: 300 }, (_, index) => scanned(index + 1, `ORD-${index + 1}`));
      answerScans((offset) => scanPage(all.slice(offset, offset + 100), 300));
      await renderScreen();
      await typeSearch('ord-150');
      await pause();

      const scans = orderService.getReturnRequests.mock.calls.filter(([query]) => query.LIMIT === 100);
      expect(scans.map(([query]) => query.OFFSET)).toEqual([0, 100]);
      expect(orders()).toEqual(['ORD-150']);
    });

    it('shows "No return requests found" without reading the list when RETURNS is empty, and the listing once cleared', async () => {
      searchApi.mockReturnValue(of(returnsFound([])));
      await renderScreen();
      await typeSearch('zzz');
      await pause();

      expect(orderService.getReturnRequests).toHaveBeenCalledOnce();
      expect(root.querySelectorAll('tbody tr').length).toBe(1);
      expect(root.querySelector('tbody')?.textContent).toContain('No return requests found for “zzz”.');

      await typeSearch('');
      await pause();
      expect(searchApi).toHaveBeenCalledOnce();
      expect(orderService.getReturnRequests).toHaveBeenCalledOnce();
      expect(root.querySelector('tbody')?.textContent).toContain('ORDF0F7C67DDF4611F197100AFFFC1C7849');
      expect(root.querySelector('.pagination__summary')?.textContent).toContain('25 requests');
    });

    it('searches again with the new filters when a filter changes', async () => {
      answerScans(() => scanPage([scanned(2, 'ORD-2')]));
      await renderScreen();
      await typeSearch('pooja');
      await pause();

      const status = root.querySelector<HTMLSelectElement>('#admin-return-status')!;
      status.value = '25';
      status.dispatchEvent(new Event('change'));
      await pause();
      expect(orderService.getReturnRequests).toHaveBeenCalledWith({
        DAYS: 30, RETURN_STATUS: 25, RETURN_REASON: -1, LIMIT: 100, OFFSET: 0,
      });
      // The same text is looked up again (SearchService answers it from memory, without a request).
      expect(searchApi.mock.calls).toEqual([['pooja'], ['pooja']]);
    });

    it('reads a Seller\'s own requests (SELLER_ID) for a search', async () => {
      userType = 'SELLER';
      answerScans(() => scanPage([scanned(2, 'ORD-2')]), orderService.getSellerReturnRequests);
      await renderScreen();
      await typeSearch('pooja');
      await pause();

      expect(orderService.getSellerReturnRequests).toHaveBeenLastCalledWith({ SELLER_ID: 24, LIMIT: 100, OFFSET: 0 });
      expect(orderService.getReturnRequests).not.toHaveBeenCalled();
      expect(orders()).toEqual(['ORD-2']);
    });

    it('shows a failed search with Try again', async () => {
      searchApi.mockReturnValueOnce(throwError(() => new Error('Search is down')));
      answerScans(() => scanPage([scanned(2, 'ORD-2')]));
      await renderScreen();
      await typeSearch('pooja');
      await pause();
      const alert = Array.from(root.querySelectorAll('[role="alert"]')).find((element) =>
        element.textContent?.includes('Search is down'),
      ) as HTMLElement;
      expect(alert).toBeTruthy();

      (alert.querySelector('button') as HTMLButtonElement).click();
      await settle();
      expect(orders()).toEqual(['ORD-2']);
    });
  });

  // CHANGED (new): an Admin's Export calls return_request/export with the table's filters and saves the API's file.
  describe('Export', () => {
    const createObjectURL = URL.createObjectURL;
    const revokeObjectURL = URL.revokeObjectURL;
    let click: MockInstance<HTMLAnchorElement['click']>;
    const exportButton = (): HTMLButtonElement => root.querySelector('app-export-button button') as HTMLButtonElement;

    beforeEach(() => {
      URL.createObjectURL = vi.fn(() => 'blob:return-requests-export');
      URL.revokeObjectURL = vi.fn();
      click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    });

    afterEach(() => {
      URL.createObjectURL = createObjectURL;
      URL.revokeObjectURL = revokeObjectURL;
      click.mockRestore();
    });

    async function exportNow(): Promise<void> {
      exportButton().click();
      await settle();
    }

    it('sends DAYS=30, every status and every reason by default and saves the file under the name the API gives', async () => {
      await renderScreen();
      await exportNow();

      expect(orderService.exportReturnRequests).toHaveBeenCalledOnce();
      expect(orderService.exportReturnRequests).toHaveBeenCalledWith({ DAYS: 30, RETURN_STATUS: -1, RETURN_REASON: -1 });
      expect(URL.createObjectURL).toHaveBeenCalledWith(exportedFile.file);
      expect(click).toHaveBeenCalledOnce();
      expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('Return_Request_Report.xlsx');
      expect(toast.showError).not.toHaveBeenCalled();
    });

    it('sends the selected date range, status and reason, whatever the search or page', async () => {
      await renderScreen();
      const dateRange = root.querySelector<HTMLSelectElement>('#return-date-range')!;
      dateRange.value = '90';
      dateRange.dispatchEvent(new Event('change'));
      await settle();
      for (const [id, value] of [['admin-return-status', '25'], ['admin-return-reason', '19']]) {
        const select = root.querySelector<HTMLSelectElement>(`#${id}`)!;
        select.value = value;
        select.dispatchEvent(new Event('change'));
        await settle();
      }
      const search = root.querySelector<HTMLInputElement>('#admin-return-search')!;
      search.value = 'Pooja';
      search.dispatchEvent(new Event('input'));
      await settle();

      await exportNow();

      expect(orderService.exportReturnRequests).toHaveBeenCalledWith({ DAYS: 90, RETURN_STATUS: 25, RETURN_REASON: 19 });
    });

    it('shows the loading state and sends one request however often Export is clicked', async () => {
      const response = new Subject<OrderExportFile>();
      orderService.exportReturnRequests.mockReturnValue(response);
      await renderScreen();

      await exportNow();
      await exportNow();
      expect(orderService.exportReturnRequests).toHaveBeenCalledOnce();
      expect(exportButton().textContent).toContain('Exporting…');
      expect(exportButton().getAttribute('aria-busy')).toBe('true');
      expect(exportButton().disabled).toBe(true);

      response.next(exportedFile);
      response.complete();
      await settle();

      expect(click).toHaveBeenCalledOnce();
      expect(exportButton().textContent?.trim()).toBe('Export');
      expect(exportButton().disabled).toBe(false);
    });

    it('shows a failed export as a toast, and Export can be used again', async () => {
      orderService.exportReturnRequests.mockReturnValueOnce(
        throwError(() => new Error('Export is temporarily unavailable')),
      );
      await renderScreen();

      await exportNow();

      expect(toast.showError).toHaveBeenCalledWith('Export is temporarily unavailable');
      expect(click).not.toHaveBeenCalled();
      expect(exportButton().disabled).toBe(false);
      // The table is unaffected.
      expect(root.querySelectorAll('tbody tr').length).toBe(1);

      await exportNow();
      expect(click).toHaveBeenCalledOnce();
    });

    it('shows a toast when the browser cannot save the file', async () => {
      URL.createObjectURL = vi.fn(() => {
        throw new Error('Blocked');
      });
      await renderScreen();

      await exportNow();

      expect(toast.showError).toHaveBeenCalledWith('The exported file could not be downloaded. Please try again.');
      expect(exportButton().disabled).toBe(false);
    });

    it('keeps a Seller\'s export as the CSV of the requests shown, without the export API', async () => {
      userType = 'SELLER';
      await renderScreen();

      await exportNow();

      expect(orderService.exportReturnRequests).not.toHaveBeenCalled();
      expect(click).toHaveBeenCalledOnce();
      expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('return-requests.csv');
      const csv = (URL.createObjectURL as unknown as MockInstance<(file: Blob) => string>).mock.calls[0][0];
      expect(await csv.text()).toContain('ORDF0F7C67DDF4611F197100AFFFC1C7849');
    });
  });

  // CHANGED (new): Seller login uses the SELLER_ID return request API with the same table and pagination.
  describe('for a Seller login', () => {
    beforeEach(() => {
      userType = 'SELLER';
    });

    it('loads the logged-in seller\'s requests by SELLER_ID and paging only', async () => {
      await renderScreen();

      expect(sellerOnboarding.getCurrentSellerId).toHaveBeenCalled();
      expect(orderService.getSellerReturnRequests).toHaveBeenCalledOnce();
      expect(orderService.getSellerReturnRequests).toHaveBeenCalledWith({
        SELLER_ID: 24,
        LIMIT: 5,
        OFFSET: 0,
      });
      expect(orderService.getReturnRequests).not.toHaveBeenCalled();
      expect(root.querySelector('tbody')?.textContent).toContain('ORDF0F7C67DDF4611F197100AFFFC1C7849');
      expect(root.querySelector('tbody')?.textContent).toContain('Pending');
    });

    // CHANGED (new): the summary cards were left on '—' for Sellers (the count request was skipped).
    it('loads the seller\'s return request counts with no seller ID (the token identifies the seller)', async () => {
      orderService.getReturnRequestCounts.mockReturnValue(
        of({ totalRequests: 4, pending: 1, inTransit: 1, approved: 2, rejected: 0 }),
      );
      await renderScreen();

      expect(orderService.getReturnRequestCounts).toHaveBeenCalledOnce();
      expect(orderService.getReturnRequestCounts).toHaveBeenCalledWith();
      const values = Array.from(root.querySelectorAll('app-stat-card'), (card) => text(card.querySelector('.stat-card__value')));
      // Total Requests, Pending, Approved, In Transit, Rejected.
      expect(values).toEqual(['4', '1', '2', '1', '0']);
      expect(root.textContent).not.toContain('Loading return request counts');
    });

    it('shows a seller\'s count error with Retry counts, and the counts after a retry', async () => {
      orderService.getReturnRequestCounts
        .mockReturnValueOnce(throwError(() => new Error('Return request counts could not be loaded.')))
        .mockReturnValue(of({ totalRequests: 1, pending: 1, inTransit: 0, approved: 0, rejected: 0 }));
      await renderScreen();

      const alert = Array.from(root.querySelectorAll('[role="alert"]')).find((element) =>
        element.textContent?.includes('Return request counts could not be loaded.'),
      );
      expect(alert).toBeTruthy();
      expect(Array.from(root.querySelectorAll('app-stat-card .stat-card__value'), (value) => text(value))).toEqual(
        ['—', '—', '—', '—', '—'],
      );
      buttonIn(alert!, 'Retry counts').click();
      await settle();

      expect(orderService.getReturnRequestCounts).toHaveBeenCalledTimes(2);
      expect(orderService.getReturnRequestCounts).toHaveBeenLastCalledWith();
      expect(text(root.querySelector('app-stat-card .stat-card__value'))).toBe('1');
      expect(root.textContent).not.toContain('Return request counts could not be loaded.');
    });

    it('uses whichever seller ID the logged-in seller resolves to', async () => {
      sellerOnboarding.getCurrentSellerId.mockReturnValue(of(57));
      await renderScreen();

      expect(orderService.getSellerReturnRequests).toHaveBeenCalledWith({
        SELLER_ID: 57,
        LIMIT: 5,
        OFFSET: 0,
      });
    });

    it('hides the Admin-only day, status and reason filters and skips the reason lookup', async () => {
      await renderScreen();

      expect(root.querySelector('#return-date-range')).toBeNull();
      expect(root.querySelector('#admin-return-status')).toBeNull();
      expect(root.querySelector('#admin-return-reason')).toBeNull();
      expect(orderService.getReturnReasons).not.toHaveBeenCalled();
      expect(root.textContent).not.toContain('Loading return reasons');
      expect(root.querySelector('#admin-return-search')).toBeTruthy();
      expect(root.querySelector('app-export-button')).toBeTruthy();
    });

    it('paginates from total_records with the same SELLER_ID', async () => {
      await renderScreen();

      const nextPage = root.querySelector<HTMLButtonElement>(
        'nav[aria-label="Return request pages"] button[aria-label="Next page"]',
      )!;
      nextPage.click();
      await settle();

      expect(orderService.getSellerReturnRequests).toHaveBeenLastCalledWith({
        SELLER_ID: 24,
        LIMIT: 5,
        OFFSET: 5,
      });
      expect(orderService.getReturnRequests).not.toHaveBeenCalled();
    });

    // CHANGED: from the actions dialog, with the Return Status picked and ACTION.
    it('lets a seller approve a Pending request from the actions dialog and refreshes the seller list', async () => {
      orderService.getOrderStatuses.mockReturnValue(of([{ id: 6, label: 'PENDING' }, { id: 7, label: 'APPROVED' }]));
      orderService.getSellerReturnRequests.mockReturnValue(
        of({ requests: [makeReturnRequest({ status: '6', sellerId: 24 })], totalRecords: 2 }),
      );
      await renderScreen();

      const row = root.querySelector('tbody tr') as HTMLElement;
      expect(row.textContent).toContain('Pending');
      expect(row.textContent).toContain('Seller #24');
      await openActions();
      await pickActionStatus('In Transit');
      await clickAction('Approve');

      expect(orderService.reviewReturnRequest).toHaveBeenCalledWith({ RETURN_ID: 2, RETURN_STATUS: 9, ACTION: 'APPROVED' });
      expect(orderService.getSellerReturnRequests).toHaveBeenCalledTimes(2);
      expect(orderService.getReturnRequests).not.toHaveBeenCalled();
      // CHANGED: the seller's counts are read again too.
      expect(orderService.getReturnRequestCounts).toHaveBeenCalledTimes(2);
    });

    it('shows an error with retry when the seller account cannot be resolved', async () => {
      sellerOnboarding.getCurrentSellerId
        .mockReturnValueOnce(throwError(() => new Error('The authenticated user does not have a valid seller account.')))
        .mockReturnValue(of(24));
      await renderScreen();

      expect(root.querySelector('.alert')?.textContent).toContain(
        'The authenticated user does not have a valid seller account.',
      );
      expect(orderService.getSellerReturnRequests).not.toHaveBeenCalled();
      (root.querySelector('.alert button') as HTMLButtonElement).click();
      await settle();

      expect(orderService.getSellerReturnRequests).toHaveBeenCalledWith({
        SELLER_ID: 24,
        LIMIT: 5,
        OFFSET: 0,
      });
      expect(root.querySelector('.alert')).toBeNull();
    });
  });

  // The return images column fits alongside the existing columns.
  it('keeps the table widths and centered status and quantity columns', async () => {
    await renderScreen();

    const headers = Array.from(root.querySelectorAll<HTMLTableCellElement>('thead th'));
    const pickupAddress = headers.find((header) => header.textContent?.trim() === 'Pickup Address');
    const returnStatus = headers.find((header) => header.textContent?.trim() === 'Return Status');
    const quantity = headers.find((header) => header.textContent?.trim() === 'Quantity');
    const statusCell = root.querySelector<HTMLTableCellElement>(
      `tbody tr td:nth-child(${headers.indexOf(returnStatus!) + 1})`,
    );
    const quantityCell = root.querySelector<HTMLTableCellElement>(
      `tbody tr td:nth-child(${headers.indexOf(quantity!) + 1})`,
    );

    expect(root.querySelector('.table-scroll')).toBeTruthy();
    expect(pickupAddress?.style.getPropertyValue('--column-width')).toBe('12%');
    expect(returnStatus?.style.getPropertyValue('--column-width')).toBe('9%');
    const totalWidth = headers.reduce((sum, header) => sum + parseFloat(header.style.getPropertyValue('--column-width')), 0);
    expect(totalWidth).toBe(100);
    expect(returnStatus?.style.textAlign).toBe('center');
    expect(statusCell?.style.textAlign).toBe('center');
    expect(quantity?.style.textAlign).toBe('center');
    expect(quantityCell?.style.textAlign).toBe('center');
  });
});
