import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AuthService } from '@core/services/auth.service';
import { SearchResults, SearchService } from '@core/services/search.service';
import { ToastService } from '@core/services/toast.service';
import type { ProductImageSource } from '@core/services/product-image-display.service';
import { ProductImageDisplayService } from '@core/services/product-image-display.service';
import { ProductCatalogService } from '@core/services/product-catalog.service';
import { StatusOption } from '@shared/models/api.model';
import { SellerVerificationService } from '@features/admin/services/seller-verification.service';
import { SellerOnboardingService } from '@features/seller/services/seller-onboarding.service';
import { ProductVariantService } from '@features/admin/services/product-variant.service';
import {
  OrderExportFile,
  OrderManagementCounts,
  OrderManagementOrder,
  OrderManagementPage,
  OrderService,
} from '@features/orders/services/order.service';
import { NEVER, Subject, of, throwError } from 'rxjs';
import type { MockInstance } from 'vitest';
import { OrderManagement } from './order-management';

const orderStatuses: StatusOption[] = [
  { id: 1, label: 'CONFIRMED' },
  { id: 2, label: 'PROCESSING' },
];
const paymentStatuses: StatusOption[] = [
  { id: 1, label: 'PAID' },
  { id: 2, label: 'PENDING' },
  { id: 3, label: 'FAILED' },
];
const shippingStatuses: StatusOption[] = [
  { id: 1, label: 'SHIPPED' },
  { id: 2, label: 'NOT SHIPPED' },
];
const orderCounts: OrderManagementCounts = {
  totalOrders: 4,
  totalRevenue: 6000,
  pendingOrders: 0,
  shippedOrders: 4,
  deliveredOrders: 0,
};

// CHANGED (new): what OrderService.exportManagementOrders emits.
const exportedFile: OrderExportFile = {
  file: new Blob([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }),
  fileName: 'Order_Report.xlsx',
};

function makeOrder(id: number, paymentStatusId = 1): OrderManagementOrder {
  return {
    id,
    orderNo: `ORD-${id}`,
    orderDate: '2026-10-28',
    customer: id === 1 ? 'Ravi Kumar' : `Customer ${id}`,
    mobile: `98765432${String(id).padStart(2, '0')}`,
    productId: id,
    productName: null,
    quantity: 2,
    amount: 1500,
    paymentStatusId,
    orderStatusId: 1,
    shippingStatusId: 1,
  };
}

describe('OrderManagement', () => {
  let fixture: ComponentFixture<OrderManagement>;
  let root: HTMLElement;
  let orderService: {
    getOrderStatuses: ReturnType<typeof vi.fn>;
    getPaymentStatuses: ReturnType<typeof vi.fn>;
    getShippingStatuses: ReturnType<typeof vi.fn>;
    getManagementOrders: ReturnType<typeof vi.fn>;
    getSellerManagementOrders: ReturnType<typeof vi.fn>;
    getManagementCounts: ReturnType<typeof vi.fn>;
    // CHANGED (new): PUT place_order/update.
    updateOrderStatus: ReturnType<typeof vi.fn>;
    orderUpdateErrorMessage: ReturnType<typeof vi.fn>;
    // CHANGED (new): GET order_dashboard/export.
    exportManagementOrders: ReturnType<typeof vi.fn>;
    orderExportErrorMessage: ReturnType<typeof vi.fn>;
  };
  let dateFilterService: { getDateFilters: ReturnType<typeof vi.fn> };
  let toast: { showError: ReturnType<typeof vi.fn>; showSuccess: ReturnType<typeof vi.fn> };
  let productImages: {
    show: ReturnType<typeof vi.fn>;
    src: ReturnType<typeof vi.fn>;
    loading: ReturnType<typeof vi.fn>;
    failed: ReturnType<typeof vi.fn>;
  };
  let productCatalog: { loadProductById: ReturnType<typeof vi.fn> };
  let variantImages: { loadVariantImages: ReturnType<typeof vi.fn> };
  // CHANGED (new): the screen picks the Admin or Seller request from the logged-in role (Admin by default).
  let userType: string;
  let sellerOnboarding: { getCurrentSellerId: ReturnType<typeof vi.fn> };
  // CHANGED (new): the Admin search is the global search (GET search, its ORDERS).
  let search: ReturnType<typeof vi.fn>;
  const ordersFound = (records: { id: number; title: string }[]): SearchResults => ({
    modules: [
      { module: 'ORDERS', records: records.map(({ id, title }) => ({ module: 'ORDERS', id, title, price: null })) },
      // Another module's record with an ID that is also an order's: never shown here.
      { module: 'PRODUCTS', records: [{ module: 'PRODUCTS', id: 5, title: 'Wireless Mouse', price: 2000 }] },
    ],
  });

  async function render(): Promise<void> {
    fixture = TestBed.createComponent(OrderManagement);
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

  beforeEach(async () => {
    userType = 'ADMIN';
    sellerOnboarding = { getCurrentSellerId: vi.fn(() => of(24)) };
    orderService = {
      getOrderStatuses: vi.fn(() => of(orderStatuses)),
      getPaymentStatuses: vi.fn(() => of(paymentStatuses)),
      getShippingStatuses: vi.fn(() => of(shippingStatuses)),
      getManagementOrders: vi.fn(() =>
        of([makeOrder(1, 3), ...Array.from({ length: 6 }, (_, index) => makeOrder(index + 2))]),
      ),
      getSellerManagementOrders: vi.fn(),
      getManagementCounts: vi.fn(() => of(orderCounts)),
      updateOrderStatus: vi.fn(() => of('Order updated successfully')),
      orderUpdateErrorMessage: vi.fn((error: unknown) =>
        error instanceof Error ? error.message : 'The order could not be updated.',
      ),
      exportManagementOrders: vi.fn(() => of(exportedFile)),
      orderExportErrorMessage: vi.fn((error: unknown) =>
        error instanceof Error ? error.message : 'Orders could not be exported.',
      ),
    };
    dateFilterService = {
      getDateFilters: vi.fn(() =>
        of([
          { id: 10, label: 'Last 7 days', days: 7 },
          { id: 11, label: 'Last 30 days', days: 30 },
          { id: 12, label: 'Last 90 days', days: 90 },
          { id: 13, label: 'Last 12 months', days: 365 },
        ]),
      ),
    };
    toast = { showError: vi.fn(), showSuccess: vi.fn() };
    productImages = {
      show: vi.fn(),
      src: vi.fn((source: ProductImageSource) => source.imageKey
        ? `https://signed.example.test/${source.imageKey}`
        : source.imageUrl ?? null),
      loading: vi.fn((source: ProductImageSource) => !!source.imageKey),
      failed: vi.fn(),
    };
    productCatalog = {
      loadProductById: vi.fn((id: number) => of({
        IMAGES: [{ path: `products/${id}/images/product.jpg`, url: `https://cdn.example.test/products/${id}.jpg` }],
      })),
    };
    variantImages = {
      loadVariantImages: vi.fn((productId: number, variantId: number) => of([{
        id: 1,
        imagePath: `products/${productId}/variants/${variantId}/images/variant.jpg`,
        imageUrl: `https://cdn.example.test/variants/${variantId}.jpg`,
      }])),
    };
    search = vi.fn(() => of(ordersFound([{ id: 1, title: 'ORD-1' }])));
    TestBed.configureTestingModule({
      imports: [OrderManagement],
      providers: [
        { provide: OrderService, useValue: orderService },
        { provide: SellerVerificationService, useValue: dateFilterService },
        { provide: ToastService, useValue: toast },
        { provide: AuthService, useValue: { user: () => ({ userType }) } },
        { provide: SellerOnboardingService, useValue: sellerOnboarding },
        { provide: SearchService, useValue: { search } },
        { provide: ProductCatalogService, useValue: productCatalog },
        { provide: ProductVariantService, useValue: variantImages },
      ],
    });
    TestBed.overrideComponent(OrderManagement, {
      remove: { providers: [ProductImageDisplayService] },
      add: { providers: [{ provide: ProductImageDisplayService, useValue: productImages }] },
    });
    await TestBed.compileComponents();
    await render();
  });

  // CHANGED: the Admin starts on every order status (-1); it was status 1.
  it('keeps the Admin requests, starts on every order status and never resolves a seller', () => {
    expect(orderService.getSellerManagementOrders).not.toHaveBeenCalled();
    expect(sellerOnboarding.getCurrentSellerId).not.toHaveBeenCalled();
    expect((root.querySelector('#admin-order-status') as HTMLSelectElement).value).toBe('-1');
    expect(root.querySelector('#admin-order-status option')?.textContent?.trim()).toBe('All Order Status');
    expect(root.querySelector('.pagination__summary')?.textContent).toContain('7 orders');
  });

  it('renders the Product Image column for Admins', () => {
    expect(Array.from(root.querySelectorAll('th'), (cell) => cell.textContent?.trim())).toContain('Product Image');
  });

  it('renders API orders, lookup options and the required default filters', () => {
    expect(root.querySelector('h1')?.textContent).toContain('Order Management');
    expect(root.querySelectorAll('app-stat-card').length).toBe(5);
    expect(
      Array.from(root.querySelectorAll('.stat-card__value')).map((value) =>
        value.textContent?.replace(/\s/g, ''),
      ),
    ).toEqual(['4', '₹6,000', '0', '4', '0']);
    // CHANGED: no made-up trend figures on the cards (the APIs send none).
    expect(root.querySelector('.stat-card__trend')).toBeNull();
    expect(root.querySelectorAll('tbody tr').length).toBe(6);
    const displayedStatuses = Array.from(root.querySelectorAll('tbody app-badge')).map((badge) =>
      badge.textContent?.trim(),
    );
    expect(displayedStatuses).toContain('CONFIRMED');
    expect(displayedStatuses).toContain('PAID');
    expect(displayedStatuses).toContain('SHIPPED');
    expect(root.querySelector('#admin-order-payment option')?.textContent?.trim()).toBe(
      'All Payment Status',
    );
    expect(
      (root.querySelector('#admin-order-payment option') as HTMLOptionElement).value,
    ).toBe('-1');
    expect(Array.from(root.querySelectorAll('#admin-order-payment option')).map((option) => option.textContent?.trim()))
      .toContain('FAILED');
    const dateOptions = Array.from(root.querySelectorAll('#order-date-range option'));
    expect(dateOptions.map((option) => option.textContent?.trim())).toEqual([
      'Last 7 days',
      'Last 30 days',
      'Last 90 days',
      'Last 12 months',
    ]);
    expect((root.querySelector('#order-date-range') as HTMLSelectElement).value).toBe('10');
    expect(dateFilterService.getDateFilters).toHaveBeenCalledOnce();
    expect(orderService.getManagementOrders).toHaveBeenCalledOnce();
    // CHANGED: DAYS=7 and -1 for all three statuses.
    expect(orderService.getManagementOrders).toHaveBeenCalledWith({
      DAYS: 7,
      ORDER_STATUS: -1,
      PAYMENT_STATUS: -1,
      SHIPPING_STATUS: -1,
    });
    expect(orderService.getManagementCounts).toHaveBeenCalledOnce();
    expect(orderService.getManagementCounts).toHaveBeenCalledWith(7);
  });

  // CHANGED: the Admin search is the global search API's ORDERS (it searched the loaded rows in the browser).
  describe('search (Admin)', () => {
    async function typeSearch(value: string): Promise<void> {
      const input = root.querySelector('#admin-order-search') as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      await settle();
    }
    /** Waits past the typing debounce (300 ms). */
    async function pause(): Promise<void> {
      await new Promise((resolve) => setTimeout(resolve, 350));
      await settle();
    }
    const orderNumbers = (): string[] =>
      Array.from(root.querySelectorAll('tbody .order-no-link')).map((cell) => cell.textContent?.trim() ?? '');

    it('shows only the orders of the API\'s ORDERS, by ORDER_ID or order number, with all their columns', async () => {
      search.mockReturnValueOnce(of(ordersFound([{ id: 1, title: 'ORD-1' }, { id: 999, title: 'ord-4' }])));
      await typeSearch('Ravi');
      expect(search).not.toHaveBeenCalled();
      await pause();

      expect(search).toHaveBeenCalledOnce();
      expect(search).toHaveBeenCalledWith('Ravi');
      // ORD-1 by its ORDER_ID, ORD-4 by its order number; product 5 (PRODUCTS) is not order 5.
      expect(orderNumbers()).toEqual(['ORD-1', 'ORD-4']);
      expect(root.querySelector('tbody')?.textContent).toContain('Ravi Kumar');
      expect(root.querySelector('.pagination__summary')?.textContent).toContain('2 orders');
      // Each row keeps its Manage action.
      expect(root.querySelector('tbody button[aria-label="Manage order ORD-4"]')).not.toBeNull();
    });

    it('shows "No orders found" when ORDERS is empty, never the whole list', async () => {
      search.mockReturnValueOnce(of(ordersFound([])));
      await typeSearch('zzz');
      await pause();

      expect(orderNumbers()).toEqual([]);
      expect(root.querySelector('tbody')?.textContent).toContain('No orders found for “zzz”.');
    });

    it('sends one request for quick typing, and shows the whole list again (page 1) without one when cleared', async () => {
      (root.querySelector('nav[aria-label="Order pages"] button[aria-label="Next page"]') as HTMLButtonElement).click();
      await settle();
      await typeSearch('R');
      await typeSearch('Ra');
      await typeSearch('Rav');
      await pause();
      expect(search).toHaveBeenCalledOnce();
      expect(search).toHaveBeenCalledWith('Rav');

      await typeSearch('');
      await pause();
      expect(search).toHaveBeenCalledOnce();
      expect(root.querySelectorAll('tbody tr').length).toBe(6);
      expect(orderNumbers()[0]).toBe('ORD-1');
      // The listing is not read again: it holds every order already.
      expect(orderService.getManagementOrders).toHaveBeenCalledOnce();
    });

    it('shows a failed search with Try again', async () => {
      search.mockReturnValueOnce(throwError(() => new Error('Search is down')));
      await typeSearch('Ravi');
      await pause();
      const alert = Array.from(root.querySelectorAll('[role="alert"]')).find((element) =>
        element.textContent?.includes('Search is down'),
      ) as HTMLElement;
      expect(alert).toBeTruthy();

      (alert.querySelector('button') as HTMLButtonElement).click();
      await settle();
      expect(search).toHaveBeenCalledTimes(2);
      expect(orderNumbers()).toEqual(['ORD-1']);
    });
  });

  it('sends selected lookup IDs while retaining the other filter values', async () => {
    const paymentSelect = root.querySelector('#admin-order-payment') as HTMLSelectElement;
    paymentSelect.value = '3';
    paymentSelect.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(orderService.getManagementOrders).toHaveBeenLastCalledWith({
      DAYS: 7,
      ORDER_STATUS: -1,
      PAYMENT_STATUS: 3,
      SHIPPING_STATUS: -1,
    });
    expect(orderService.getManagementCounts).toHaveBeenCalledOnce();
    const badges = Array.from(root.querySelectorAll('tbody app-badge')).map((badge) =>
      badge.textContent?.trim(),
    );
    expect(badges).toContain('FAILED');
  });

  it('updates the date and other status filters together', async () => {
    const dateSelect = root.querySelector('#order-date-range') as HTMLSelectElement;
    dateSelect.value = '11';
    dateSelect.dispatchEvent(new Event('change'));
    const orderSelect = root.querySelector('#admin-order-status') as HTMLSelectElement;
    orderSelect.value = '2';
    orderSelect.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(orderService.getManagementOrders).toHaveBeenLastCalledWith({
      DAYS: 30,
      ORDER_STATUS: 2,
      PAYMENT_STATUS: -1,
      SHIPPING_STATUS: -1,
    });
    expect(orderService.getManagementCounts).toHaveBeenCalledTimes(2);
    expect(orderService.getManagementCounts).toHaveBeenLastCalledWith(30);
  });

  // CHANGED (new): sorting, readable dates and Clear filters.
  describe('table', () => {
    async function renderOrders(orders: OrderManagementOrder[]): Promise<void> {
      fixture.destroy();
      orderService.getManagementOrders.mockReturnValue(of(orders));
      await render();
    }

    it("shows each order row's PRODUCT_IMAGE source and uses the fallback when it is empty", async () => {
      const signedKey = 'products/product.jpg';
      const productKey = 'products/1/images/product.jpg';
      const variantKey = 'products/2/variants/9/images/variant.jpg';
      await renderOrders([
        { ...makeOrder(4), productImage: { imageKey: signedKey } },
        { ...makeOrder(1), productImage: { imageKey: productKey } },
        { ...makeOrder(2), productVariantId: 9, productImage: { imageKey: variantKey } },
        { ...makeOrder(3) },
      ]);

      expect(Array.from(root.querySelectorAll('th'), (cell) => cell.textContent?.trim())).toContain('Product Image');
      const images = root.querySelectorAll<HTMLImageElement>('.order-product-image:not(.order-product-image--empty)');
      expect(images[0]?.src).toBe(`https://signed.example.test/${signedKey}`);
      expect(images[1]?.src).toBe('https://cdn.example.test/products/1.jpg');
      expect(images[2]?.src).toBe('https://cdn.example.test/variants/9.jpg');
      expect(root.querySelector('.order-product-image--empty')).not.toBeNull();
      expect(productImages.show).toHaveBeenCalledWith(expect.arrayContaining([{ imageKey: signedKey }]));
      expect(productCatalog.loadProductById).toHaveBeenCalledWith(1);
      expect(variantImages.loadVariantImages).toHaveBeenCalledWith(2, 9);
    });

    const orderNumbers = (): string[] =>
      Array.from(root.querySelectorAll('tbody .order-no-link')).map((cell) => cell.textContent?.trim() ?? '');

    it('shows ORDER_DATE as a readable date', async () => {
      await renderOrders([{ ...makeOrder(1), orderDate: '2026-11-16T06:50:51.000Z' }]);
      const dateCell = root.querySelectorAll('tbody tr td')[2];
      expect(dateCell.textContent).toMatch(/^\s*\d{2} Nov 2026, \d{1,2}:\d{2} (AM|PM)\s*$/);
    });

    it('sorts every page by order amount and date, ascending then descending', async () => {
      await renderOrders([
        { ...makeOrder(1), amount: 300, orderDate: '2026-11-02T10:00:00.000Z' },
        { ...makeOrder(2), amount: 100, orderDate: '2026-11-03T10:00:00.000Z' },
        { ...makeOrder(3), amount: null, orderDate: '2026-11-01T10:00:00.000Z' },
        { ...makeOrder(4), amount: 200, orderDate: '2026-11-04T10:00:00.000Z' },
      ]);
      const sortButton = (label: string): HTMLButtonElement =>
        root.querySelector(`th button.order-sort[aria-label^="Sort by ${label}"]`) as HTMLButtonElement;

      sortButton('Order Amount').click();
      await settle();
      // An order without an amount stays last.
      expect(orderNumbers()).toEqual(['ORD-2', 'ORD-4', 'ORD-1', 'ORD-3']);
      expect(sortButton('Order Amount').getAttribute('aria-label')).toBe('Sort by Order Amount, sorted ascending');

      sortButton('Order Amount').click();
      await settle();
      expect(orderNumbers()).toEqual(['ORD-1', 'ORD-4', 'ORD-2', 'ORD-3']);

      sortButton('Order Date').click();
      await settle();
      expect(orderNumbers()).toEqual(['ORD-3', 'ORD-1', 'ORD-2', 'ORD-4']);
    });

    it('clears the search and the status filters back to every status', async () => {
      const paymentSelect = root.querySelector('#admin-order-payment') as HTMLSelectElement;
      paymentSelect.value = '3';
      paymentSelect.dispatchEvent(new Event('change'));
      await settle();
      expect(root.querySelector('.order-clear-filters')).not.toBeNull();

      (root.querySelector('.order-clear-filters') as HTMLButtonElement).click();
      await settle();

      expect(orderService.getManagementOrders).toHaveBeenLastCalledWith({
        DAYS: 7, ORDER_STATUS: -1, PAYMENT_STATUS: -1, SHIPPING_STATUS: -1,
      });
      expect((root.querySelector('#admin-order-payment') as HTMLSelectElement).value).toBe('-1');
      expect(root.querySelector('.order-clear-filters')).toBeNull();
    });
  });

  // CHANGED (new): the order details dialog and PUT place_order/update (Admin).
  describe('order details and status update', () => {
    const dialog = (): HTMLElement | null => root.querySelector('.order-dialog');
    const select = (id: string): HTMLSelectElement => root.querySelector(`#${id}`) as HTMLSelectElement;
    const updateButton = (): HTMLButtonElement =>
      Array.from(root.querySelectorAll<HTMLButtonElement>('.order-dialog__actions button'))
        .find((button) => button.textContent?.includes('Update') || button.textContent?.includes('Updating'))!;
    const rowOf = (orderNo: string): HTMLElement =>
      Array.from(root.querySelectorAll<HTMLElement>('tbody tr'))
        .find((row) => row.querySelector('.order-no-link')?.textContent?.trim() === orderNo)!;

    async function openOrder(orderNo: string): Promise<void> {
      (rowOf(orderNo).querySelector('.order-action') as HTMLButtonElement).click();
      await settle();
    }

    async function choose(id: string, value: string): Promise<void> {
      select(id).value = value;
      select(id).dispatchEvent(new Event('change'));
      await settle();
    }

    it('opens from the row with the order\'s details and its current statuses selected', async () => {
      expect(rowOf('ORD-1').querySelector('.order-action')?.getAttribute('aria-label')).toBe('Manage order ORD-1');
      await openOrder('ORD-1');

      expect(dialog()?.getAttribute('role')).toBe('dialog');
      expect(dialog()?.querySelector('h2')?.textContent).toContain('Order ORD-1');
      expect(dialog()?.textContent).toContain('Ravi Kumar');
      expect(dialog()?.textContent).toContain('₹1,500.00');
      // ORD-1: order status 1 (CONFIRMED), payment status 3 (FAILED), shipping status 1 (SHIPPED).
      expect(select('update-order-status').value).toBe('1');
      expect(select('update-payment-status').value).toBe('3');
      expect(select('update-shipping-status').value).toBe('1');
      // The options and IDs come from the status lookups.
      expect(Array.from(select('update-payment-status').options).map((option) => [option.value, option.textContent?.trim()]))
        .toEqual([['', 'Select payment status'], ['1', 'PAID'], ['2', 'PENDING'], ['3', 'FAILED']]);
      // Nothing changed yet: nothing to save.
      expect(updateButton().disabled).toBe(true);
      expect(dialog()?.textContent).toContain('Change a status to update this order.');
    });

    it('shows the selected order image in the details dialog', async () => {
      fixture.destroy();
      orderService.getManagementOrders.mockReturnValue(of([{
        ...makeOrder(1),
        productImage: { imageKey: 'products/1/images/product.jpg' },
      }]));
      await render();
      await openOrder('ORD-1');

      expect(dialog()?.textContent).toContain('Product Image');
      expect(dialog()?.querySelector<HTMLImageElement>('.order-dialog__product-image')?.src)
        .toBe('https://cdn.example.test/products/1.jpg');
    });

    it('sends ORDER_ID with the three selected status IDs, then shows a toast and the new statuses', async () => {
      await openOrder('ORD-1');
      await choose('update-order-status', '2');
      await choose('update-payment-status', '1');
      await choose('update-shipping-status', '2');
      expect(updateButton().disabled).toBe(false);
      // The list reload after the update stays pending here, so the row shows the update itself.
      orderService.getManagementOrders.mockReturnValue(NEVER);
      const listCalls = orderService.getManagementOrders.mock.calls.length;

      updateButton().click();
      await settle();

      expect(orderService.updateOrderStatus).toHaveBeenCalledOnce();
      expect(orderService.updateOrderStatus).toHaveBeenCalledWith({
        ORDER_ID: 1, ORDER_STATUS: 2, PAYMENT_STATUS: 1, SHIPPING_STATUS: 2,
      });
      expect(toast.showSuccess).toHaveBeenCalledWith('Order updated successfully');
      expect(dialog()).toBeNull();
      const badges = Array.from(rowOf('ORD-1').querySelectorAll('app-badge')).map((badge) => badge.textContent?.trim());
      expect(badges).toEqual(['PAID', 'PROCESSING', 'NOT SHIPPED']);
      // The list and the counts are read again, and the table stays on screen meanwhile.
      expect(orderService.getManagementOrders).toHaveBeenCalledTimes(listCalls + 1);
      expect(orderService.getManagementCounts).toHaveBeenCalledTimes(2);
      expect(root.querySelector('app-table')).not.toBeNull();
    });

    it('sends one request however often Update is clicked, and keeps the dialog open until it is answered', async () => {
      const response = new Subject<string>();
      orderService.updateOrderStatus.mockReturnValue(response);
      await openOrder('ORD-1');
      await choose('update-shipping-status', '2');

      updateButton().click();
      await settle();
      updateButton().click();
      await settle();
      expect(orderService.updateOrderStatus).toHaveBeenCalledOnce();
      expect(updateButton().getAttribute('aria-busy')).toBe('true');
      expect(updateButton().textContent).toContain('Updating…');
      expect(select('update-shipping-status').disabled).toBe(true);
      expect((root.querySelector('.order-dialog__close') as HTMLButtonElement).disabled).toBe(true);
      // Clicking outside does not close it while the update runs.
      (root.querySelector('app-dialog .dialog-backdrop') as HTMLElement).click();
      await settle();
      expect(dialog()).not.toBeNull();

      response.error(new Error('Invalid shipping status'));
      await settle();

      // Failed: the dialog stays open with the reason, and the form can be sent again.
      expect(dialog()).not.toBeNull();
      expect(dialog()?.querySelector('.order-dialog__error')?.textContent).toContain('Invalid shipping status');
      expect(toast.showError).toHaveBeenCalledWith('Invalid shipping status');
      expect(updateButton().disabled).toBe(false);
      expect(toast.showSuccess).not.toHaveBeenCalled();
      // The row keeps its statuses.
      expect(Array.from(rowOf('ORD-1').querySelectorAll('app-badge')).map((badge) => badge.textContent?.trim()))
        .toEqual(['FAILED', 'CONFIRMED', 'SHIPPED']);
    });

    it('requires every status: an order without one cannot be saved until it is chosen', async () => {
      fixture.destroy();
      orderService.getManagementOrders.mockReturnValue(of([{ ...makeOrder(1), shippingStatusId: null }]));
      await render();
      await openOrder('ORD-1');

      expect(select('update-shipping-status').value).toBe('');
      expect(updateButton().disabled).toBe(true);
      expect(dialog()?.textContent).toContain('Select an order, payment and shipping status.');

      await choose('update-shipping-status', '1');
      expect(updateButton().disabled).toBe(false);
    });

    it('closes with Cancel without sending anything', async () => {
      await openOrder('ORD-2');
      await choose('update-order-status', '2');
      Array.from(root.querySelectorAll<HTMLButtonElement>('.order-dialog__actions button'))
        .find((button) => button.textContent?.includes('Cancel'))!.click();
      await settle();

      expect(dialog()).toBeNull();
      expect(orderService.updateOrderStatus).not.toHaveBeenCalled();
    });
  });

  // CHANGED (new): Export calls order_dashboard/export with the filters the table shows and saves the API's file.
  describe('Export', () => {
    const createObjectURL = URL.createObjectURL;
    const revokeObjectURL = URL.revokeObjectURL;
    let click: MockInstance<HTMLAnchorElement['click']>;
    const exportButton = (): HTMLButtonElement => root.querySelector('app-export-button button') as HTMLButtonElement;

    beforeEach(() => {
      URL.createObjectURL = vi.fn(() => 'blob:orders-export');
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

    it('sends the filters the table starts on and saves the file under the name the API gives', async () => {
      await exportNow();

      // An Admin starts on the 7-day range, every status and no search.
      expect(orderService.exportManagementOrders).toHaveBeenCalledOnce();
      expect(orderService.exportManagementOrders).toHaveBeenCalledWith({
        DAYS: 7, SEARCH: '', ORDER_STATUS: -1, PAYMENT_STATUS: -1, SHIPPING_STATUS: -1,
      });
      expect(URL.createObjectURL).toHaveBeenCalledWith(exportedFile.file);
      expect(click).toHaveBeenCalledOnce();
      expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('Order_Report.xlsx');
      expect(toast.showError).not.toHaveBeenCalled();
    });

    it('sends the selected date range, statuses and search, whatever rows are ticked', async () => {
      const dateSelect = root.querySelector('#order-date-range') as HTMLSelectElement;
      dateSelect.value = '12';
      dateSelect.dispatchEvent(new Event('change'));
      for (const [id, value] of [['admin-order-status', '2'], ['admin-order-payment', '3'], ['admin-order-shipping', '1']]) {
        const select = root.querySelector(`#${id}`) as HTMLSelectElement;
        select.value = value;
        select.dispatchEvent(new Event('change'));
      }
      const input = root.querySelector('#admin-order-search') as HTMLInputElement;
      input.value = '  Ravi ';
      input.dispatchEvent(new Event('input'));
      await settle();
      (root.querySelector('tbody app-checkbox input') as HTMLInputElement | null)?.click();
      await settle();

      await exportNow();

      expect(orderService.exportManagementOrders).toHaveBeenCalledWith({
        DAYS: 90, SEARCH: 'Ravi', ORDER_STATUS: 2, PAYMENT_STATUS: 3, SHIPPING_STATUS: 1,
      });
    });

    it('shows the loading state and sends one request however often Export is clicked', async () => {
      const response = new Subject<OrderExportFile>();
      orderService.exportManagementOrders.mockReturnValue(response);

      await exportNow();
      await exportNow();
      expect(orderService.exportManagementOrders).toHaveBeenCalledOnce();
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
      orderService.exportManagementOrders.mockReturnValueOnce(
        throwError(() => new Error('Export is temporarily unavailable')),
      );

      await exportNow();

      expect(toast.showError).toHaveBeenCalledWith('Export is temporarily unavailable');
      expect(click).not.toHaveBeenCalled();
      expect(exportButton().disabled).toBe(false);
      // The table is unaffected.
      expect(root.querySelectorAll('tbody tr').length).toBe(6);

      await exportNow();
      expect(click).toHaveBeenCalledOnce();
    });

    it('shows a toast when the browser cannot save the file', async () => {
      URL.createObjectURL = vi.fn(() => {
        throw new Error('Blocked');
      });

      await exportNow();

      expect(toast.showError).toHaveBeenCalledWith('The exported file could not be downloaded. Please try again.');
      expect(exportButton().disabled).toBe(false);
    });

    it('waits for the date range, and sends DAYS=30 when the date filters could not be loaded', async () => {
      fixture.destroy();
      vi.clearAllMocks();
      Object.assign(dateFilterService, { getDateFilterErrorMessage: vi.fn(() => 'Date filters could not be loaded.') });
      dateFilterService.getDateFilters.mockReturnValueOnce(NEVER);
      await render();
      expect(exportButton().disabled).toBe(true);

      fixture.destroy();
      dateFilterService.getDateFilters.mockReturnValueOnce(throwError(() => new Error('unavailable')));
      await render();
      await exportNow();

      expect(orderService.exportManagementOrders).toHaveBeenCalledWith({
        DAYS: 30, SEARCH: '', ORDER_STATUS: -1, PAYMENT_STATUS: -1, SHIPPING_STATUS: -1,
      });
    });

    describe('for a Seller login', () => {
      beforeEach(async () => {
        fixture.destroy();
        vi.clearAllMocks();
        userType = 'SELLER';
        orderService.getSellerManagementOrders.mockReturnValue(
          of({ orders: [makeOrder(1)], totalRecords: 1, counts: orderCounts }),
        );
        await render();
      });

      it('sends SELLER_ID with the search the list shows (once typing paused)', async () => {
        const input = root.querySelector('#admin-order-search') as HTMLInputElement;
        input.value = 'pooja';
        input.dispatchEvent(new Event('input'));
        await settle();

        // Not yet sent to the listing: the table still shows every order, and so does the export.
        await exportNow();
        expect(orderService.exportManagementOrders).toHaveBeenLastCalledWith({
          SELLER_ID: 24, DAYS: 30, SEARCH: '', ORDER_STATUS: -1, PAYMENT_STATUS: -1, SHIPPING_STATUS: -1,
        });

        await new Promise((resolve) => setTimeout(resolve, 450));
        await settle();
        await exportNow();
        expect(orderService.exportManagementOrders).toHaveBeenLastCalledWith({
          SELLER_ID: 24, DAYS: 30, SEARCH: 'pooja', ORDER_STATUS: -1, PAYMENT_STATUS: -1, SHIPPING_STATUS: -1,
        });
        expect(click).toHaveBeenCalledTimes(2);
      });
    });
  });

  // CHANGED (new): Seller login uses the SELLER_ID order dashboard API with API search, filters and paging.
  describe('for a Seller login', () => {
    const sellerCounts: OrderManagementCounts = {
      totalOrders: 25,
      totalRevenue: 48000,
      pendingOrders: 5,
      shippedOrders: 12,
      deliveredOrders: 8,
    };

    function sellerPage(firstId: number, totalRecords = 25): OrderManagementPage {
      return {
        orders: Array.from({ length: 10 }, (_, index) => ({
          ...makeOrder(firstId + index),
          productName: `Seller product ${firstId + index}`,
        })),
        totalRecords,
        counts: sellerCounts,
      };
    }

    const firstRequest = {
      SELLER_ID: 24,
      DAYS: 30,
      SEARCH: '',
      ORDER_STATUS: -1,
      PAYMENT_STATUS: -1,
      SHIPPING_STATUS: -1,
      LIMIT: 10,
      OFFSET: 0,
    };

    it('renders the Product Image column and API image for Sellers', async () => {
      fixture.destroy();
      orderService.getSellerManagementOrders.mockReturnValue(
        of({
          orders: [{ ...makeOrder(1), productImage: { imageKey: 'products/1/images/product.jpg' } }],
          totalRecords: 1,
          counts: sellerCounts,
        }),
      );
      await render();

      expect(Array.from(root.querySelectorAll('th'), (cell) => cell.textContent?.trim())).toContain('Product Image');
      expect(root.querySelector<HTMLImageElement>('.order-product-image:not(.order-product-image--empty)')?.src)
        .toBe('https://cdn.example.test/products/1.jpg');
    });

    beforeEach(async () => {
      fixture.destroy();
      vi.clearAllMocks();
      userType = 'SELLER';
      orderService.getSellerManagementOrders.mockImplementation(
        (query: { OFFSET: number }) => of(sellerPage(query.OFFSET + 1)),
      );
      await render();
    });

    function clickNextPage(): void {
      (root.querySelector('nav[aria-label="Order pages"] button[aria-label="Next page"]') as HTMLButtonElement).click();
    }

    it('loads the seller\'s orders with SELLER_ID, 30 days, all statuses and the first page of 10', () => {
      expect(sellerOnboarding.getCurrentSellerId).toHaveBeenCalled();
      expect(orderService.getSellerManagementOrders).toHaveBeenCalledOnce();
      expect(orderService.getSellerManagementOrders).toHaveBeenCalledWith(firstRequest);
      expect(orderService.getManagementOrders).not.toHaveBeenCalled();
      expect(orderService.getManagementCounts).not.toHaveBeenCalled();
      expect((root.querySelector('#order-date-range') as HTMLSelectElement).value).toBe('11');
      expect((root.querySelector('#admin-order-status') as HTMLSelectElement).value).toBe('-1');
    });

    it('shows the summary cards from the dashboard and the rows from data', () => {
      expect(
        Array.from(root.querySelectorAll('.stat-card__value')).map((value) => value.textContent?.replace(/\s/g, '')),
      ).toEqual(['25', '₹48,000', '5', '12', '8']);
      expect(root.querySelectorAll('tbody tr').length).toBe(10);
      expect(root.querySelector('tbody')?.textContent).toContain('Seller product 1');
      expect(root.querySelector('.pagination__summary')?.textContent).toContain('25 orders');
    });

    it('requests the next page from the API with the matching OFFSET', async () => {
      clickNextPage();
      await settle();

      expect(orderService.getSellerManagementOrders).toHaveBeenLastCalledWith({ ...firstRequest, OFFSET: 10 });
      // All 10 API rows of page 2 are shown as returned (ORD-11 … ORD-20), not sliced again in the browser.
      expect(root.querySelectorAll('tbody tr').length).toBe(10);
      expect(root.querySelector('tbody')?.textContent).toContain('ORD-20');
      expect(root.querySelector('.pagination__summary')?.textContent).toContain('11–20');
    });

    it('sends changed date and status filters and restarts at the first page', async () => {
      clickNextPage();
      await settle();

      const dateSelect = root.querySelector('#order-date-range') as HTMLSelectElement;
      dateSelect.value = '12';
      dateSelect.dispatchEvent(new Event('change'));
      const paymentSelect = root.querySelector('#admin-order-payment') as HTMLSelectElement;
      paymentSelect.value = '3';
      paymentSelect.dispatchEvent(new Event('change'));
      await settle();

      expect(orderService.getSellerManagementOrders).toHaveBeenLastCalledWith({
        ...firstRequest,
        DAYS: 90,
        PAYMENT_STATUS: 3,
        OFFSET: 0,
      });
      expect(orderService.getManagementCounts).not.toHaveBeenCalled();
    });

    it('sends the search text to the API once typing pauses and shows the API rows unfiltered', async () => {
      clickNextPage();
      await settle();
      const callsBeforeSearch = orderService.getSellerManagementOrders.mock.calls.length;

      const input = root.querySelector('#admin-order-search') as HTMLInputElement;
      input.value = 'pooja';
      input.dispatchEvent(new Event('input'));
      await settle();
      expect(orderService.getSellerManagementOrders).toHaveBeenCalledTimes(callsBeforeSearch);

      await new Promise((resolve) => setTimeout(resolve, 450));
      await settle();

      expect(orderService.getSellerManagementOrders).toHaveBeenCalledTimes(callsBeforeSearch + 1);
      expect(orderService.getSellerManagementOrders).toHaveBeenLastCalledWith({
        ...firstRequest,
        SEARCH: 'pooja',
        OFFSET: 0,
      });
      // The API already searched, so its rows are not filtered again in the browser.
      expect(root.querySelectorAll('tbody tr').length).toBe(10);
      // CHANGED (new): a Seller's search stays the listing API's SEARCH: the global search is not called.
      expect(search).not.toHaveBeenCalled();

      // Clearing the search sends SEARCH= again.
      input.value = '';
      input.dispatchEvent(new Event('input'));
      await settle();
      await new Promise((resolve) => setTimeout(resolve, 450));
      await settle();
      expect(orderService.getSellerManagementOrders).toHaveBeenCalledTimes(callsBeforeSearch + 2);
      expect(orderService.getSellerManagementOrders).toHaveBeenLastCalledWith(firstRequest);
    });

    // CHANGED: Sellers update their orders' statuses like Admins (they could only view an order's details).
    it('lets the seller manage an order: PUT place_order/update with its statuses, then reads the page again', async () => {
      const manage = root.querySelector('tbody tr .order-action') as HTMLButtonElement;
      expect(manage.getAttribute('aria-label')).toBe('Manage order ORD-1');
      expect(manage.textContent?.trim()).toBe('Manage');
      manage.click();
      await settle();

      const dialog = (): HTMLElement | null => root.querySelector('.order-dialog');
      expect(dialog()?.querySelector('h2')?.textContent).toContain('Order ORD-1');
      expect(dialog()?.textContent).toContain('Seller product 1');
      // No sortable headers: the API pages the seller's orders.
      expect(root.querySelector('th button.order-sort')).toBeNull();

      const shipping = root.querySelector('#update-shipping-status') as HTMLSelectElement;
      expect(shipping.disabled).toBe(false);
      shipping.value = '2';
      shipping.dispatchEvent(new Event('change'));
      await settle();
      const listCalls = orderService.getSellerManagementOrders.mock.calls.length;
      const update = Array.from(dialog()!.querySelectorAll<HTMLButtonElement>('.order-dialog__actions button'))
        .find((button) => button.textContent?.includes('Update Order'))!;
      expect(update.disabled).toBe(false);
      update.click();
      await settle();

      // ORD-1: order status 1, payment status 1 and the chosen shipping status 2.
      expect(orderService.updateOrderStatus).toHaveBeenCalledExactlyOnceWith({
        ORDER_ID: 1, ORDER_STATUS: 1, PAYMENT_STATUS: 1, SHIPPING_STATUS: 2,
      });
      expect(toast.showSuccess).toHaveBeenCalledWith('Order updated successfully');
      expect(dialog()).toBeNull();
      // The seller's page is read again (with SELLER_ID); the Admin counts are not.
      expect(orderService.getSellerManagementOrders).toHaveBeenCalledTimes(listCalls + 1);
      expect(orderService.getSellerManagementOrders).toHaveBeenLastCalledWith(firstRequest);
      expect(orderService.getManagementCounts).not.toHaveBeenCalled();
    });

    it('shows the error with retry when the seller account cannot be resolved', async () => {
      fixture.destroy();
      vi.clearAllMocks();
      sellerOnboarding.getCurrentSellerId
        .mockReturnValueOnce(throwError(() => new Error('The authenticated user does not have a valid seller account.')))
        .mockReturnValue(of(24));
      await render();

      const alerts = Array.from(root.querySelectorAll('.alert')).map((alert) => alert.textContent);
      expect(alerts.length).toBe(2);
      expect(alerts.every((text) => text?.includes('The authenticated user does not have a valid seller account.'))).toBe(true);
      expect(orderService.getSellerManagementOrders).not.toHaveBeenCalled();
      expect(orderService.getManagementCounts).not.toHaveBeenCalled();

      (root.querySelector('.alert button') as HTMLButtonElement).click();
      await settle();

      expect(orderService.getSellerManagementOrders).toHaveBeenCalledWith(firstRequest);
      expect(root.querySelector('.alert')).toBeNull();
      expect(root.querySelectorAll('tbody tr').length).toBe(10);
    });
  });
});
