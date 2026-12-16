// CHANGED (new): Admin Subcategory Management screen.
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from '@core/services/auth.service';
import { MASTER_DATA_CHANNEL, MASTER_DATA_REFRESH_DELAY_MS } from '@core/services/master-data-sync.service';
import { ToastService } from '@core/services/toast.service';
import { SubcategoryManagement } from './subcategory-management';

const ADMIN_USER_ID = 3;
const CATEGORY_URL = '/api/admincat?CATEGORY_ID=-1&STATUS=-1';
// CHANGED: STATUS=-1 (every status) by default (it was ACTIVE).
const listUrl = (categoryId: number | string = -1, status: string | number = -1): string =>
  `/api/adminsubcat?CATEGORY_ID=${categoryId}&SUB_CATEGORY_ID=-1&STATUS=${status}`;

function tokenWithClaims(claims: Record<string, unknown>): string {
  return `header.${btoa(JSON.stringify(claims)).replace(/=/g, '')}.signature`;
}

/** Electronics (1), Furniture (8) and an inactive Toys (11), from the Category Listing API. */
const CATEGORIES = [
  { CATEGORY_ID: 8, CATEGORY_NAME: 'Furniture', STATUS: 'Active' },
  { CATEGORY_ID: 1, CATEGORY_NAME: 'Electronics', STATUS: 'Active' },
  { CATEGORY_ID: 11, CATEGORY_NAME: 'Toys', STATUS: 'Inactive' },
];

function subcategory(id: number, name: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    SUB_CATEGORY_ID: id, SUB_CATEGORY_NAME: name, CATEGORY_ID: 1, STATUS: 'YES',
    CREATED_AT: '2026-11-20T10:00:00.000Z', ...overrides,
  };
}

/** Smartphones and Laptops (Electronics, named from the category list); Sofas (Furniture, named by the API). */
const SUBCATEGORIES = [
  subcategory(1, 'Smartphones'),
  subcategory(2, 'Laptops', { CREATED_AT: null }),
  subcategory(3, 'Sofas', { CATEGORY_ID: 8, CATEGORY_NAME: 'Furniture' }),
];

describe('SubcategoryManagement', () => {
  let fixture: ComponentFixture<SubcategoryManagement>;
  let http: HttpTestingController;
  let toast: ToastService;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const text = (element: Element | null | undefined = root()): string =>
    (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const rows = (): HTMLElement[] => Array.from(root().querySelectorAll('tbody tr'));
  const cells = (row: Element): string[] => Array.from(row.querySelectorAll('td'), (cell) => text(cell));
  const names = (): string[] => rows().map((row) => text(row.querySelector('.subcategory-name span')));
  const dialog = (): HTMLElement | null => root().querySelector('.subcategory-dialog');
  const buttonIn = (container: Element | null, label: string): HTMLButtonElement =>
    Array.from(container?.querySelectorAll<HTMLButtonElement>('button') ?? []).find((button) => text(button).includes(label))!;
  const actionButton = (name: string, action: 'Edit' | 'Delete'): HTMLButtonElement =>
    root().querySelector(`button[aria-label="${action} ${name}"]`) as HTMLButtonElement;
  const select = (selector: string): HTMLSelectElement => root().querySelector(selector) as HTMLSelectElement;

  const settle = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  async function type(selector: string, value: string): Promise<void> {
    const field = root().querySelector(selector) as HTMLInputElement;
    field.value = value;
    field.dispatchEvent(new Event('input'));
    await settle();
  }

  async function choose(selector: string, value: string): Promise<void> {
    const field = select(selector);
    field.value = value;
    field.dispatchEvent(new Event('change'));
    await settle();
  }

  async function flushList(data: unknown[], url = listUrl()): Promise<void> {
    http.expectOne(url).flush({ status: 'SUCCESS', data });
    await settle();
  }

  async function open(data: unknown[] = SUBCATEGORIES): Promise<void> {
    fixture = TestBed.createComponent(SubcategoryManagement);
    fixture.detectChanges();
    http.expectOne(CATEGORY_URL).flush({ status: true, data: CATEGORIES });
    await flushList(data);
  }

  async function submit(): Promise<void> {
    dialog()!.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
  }

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [SubcategoryManagement],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    toast = TestBed.inject(ToastService);
    TestBed.inject(AuthService).setSession(
      { id: String(ADMIN_USER_ID), email: '', firstName: 'admin', lastName: '', userType: 'ADMIN' },
      tokenWithClaims({ USER_ID: ADMIN_USER_ID, ADMIN_ID: 1 }),
    );
  });

  afterEach(() => {
    toast.dismiss();
    http.verify();
    localStorage.clear();
  });

  describe('listing', () => {
    it('reads the subcategories of every status (adminsubcat, STATUS=-1) and shows each with its category, status and date', async () => {
      fixture = TestBed.createComponent(SubcategoryManagement);
      fixture.detectChanges();
      expect(text(root().querySelector('[role="status"]'))).toContain('Loading subcategories');
      http.expectOne(CATEGORY_URL).flush({ status: true, data: CATEGORIES });
      await flushList(SUBCATEGORIES);

      expect(text(root().querySelector('h1'))).toContain('Subcategory Management');
      expect(select('#subcategory-status-filter').value).toBe('all');
      expect(root().querySelector('.subcategory-clear-filters')).toBeNull();
      expect(Array.from(root().querySelectorAll('thead th'), (th) => text(th))).toEqual([
        'Subcategory Name', 'Category', 'Status', 'Created', 'Actions',
      ]);
      expect(names()).toEqual(['Smartphones', 'Laptops', 'Sofas']);
      const [smartphones, laptops, sofas] = rows();
      expect(text(smartphones.querySelector('.subcategory-name small'))).toBe('ID 1');
      expect(cells(smartphones).slice(1, 4)).toEqual(['Electronics', 'Active', '20 Nov 2026']);
      expect(cells(laptops)[3]).toBe('—');
      expect(cells(sofas)[1]).toBe('Furniture');
      expect(actionButton('Sofas', 'Edit')).toBeTruthy();
      expect(text(root().querySelector('app-pagination'))).toContain('Showing 1–3 of 3 subcategories');
    });

    it('pages the list 10 at a time without another request', async () => {
      await open(Array.from({ length: 12 }, (_, index) => subcategory(index + 1, `Sub ${index + 1}`)));
      expect(rows()).toHaveLength(10);

      (root().querySelector('app-pagination button[aria-label="Next page"]') as HTMLButtonElement).click();
      await settle();
      expect(names()).toEqual(['Sub 11', 'Sub 12']);
      http.expectNone((request) => request.url.includes('adminsubcat'));
    });

    it('sends the category and status filters to the API, and clears them back to every category and status (-1)', async () => {
      await open();
      expect(Array.from(select('#subcategory-category-filter').options, (option) => text(option))).toEqual([
        'All categories', 'Electronics', 'Furniture', 'Toys (Inactive)',
      ]);
      expect(Array.from(select('#subcategory-status-filter').options, (option) => text(option))).toEqual([
        'All statuses', 'Active', 'Inactive',
      ]);

      await choose('#subcategory-category-filter', '8');
      await flushList([SUBCATEGORIES[2]], listUrl(8, -1));
      expect(names()).toEqual(['Sofas']);

      await choose('#subcategory-status-filter', 'INACTIVE');
      await flushList([], listUrl(8, 'INACTIVE'));
      expect(text(root().querySelector('tbody'))).toContain('No subcategories match these filters.');

      await choose('#subcategory-status-filter', 'ACTIVE');
      await flushList([SUBCATEGORIES[2]], listUrl(8, 'ACTIVE'));
      expect(names()).toEqual(['Sofas']);

      buttonIn(root(), 'Clear filters').click();
      await settle();
      await flushList(SUBCATEGORIES, listUrl(-1, -1));
      expect(rows()).toHaveLength(3);
      expect(select('#subcategory-status-filter').value).toBe('all');
      expect(root().querySelector('.subcategory-clear-filters')).toBeNull();

      // A status alone is a filter too: Clear filters comes back.
      await choose('#subcategory-status-filter', 'INACTIVE');
      await flushList([], listUrl(-1, 'INACTIVE'));
      expect(root().querySelector('.subcategory-clear-filters')).not.toBeNull();
    });

    it('shows the empty state, and an error with Try again', async () => {
      await open([]);
      expect(text(root().querySelector('.subcategory-empty'))).toContain('No subcategories yet');

      fixture.destroy();
      fixture = TestBed.createComponent(SubcategoryManagement);
      fixture.detectChanges();
      http.expectOne(CATEGORY_URL).flush({ status: true, data: CATEGORIES });
      http.expectOne(listUrl()).flush({ message: 'Access token is required' }, { status: 401, statusText: 'Unauthorized' });
      await settle();
      expect(text(root().querySelector('[role="alert"]'))).toContain('Access token is required');

      buttonIn(root().querySelector('[role="alert"]'), 'Try again').click();
      await settle();
      await flushList(SUBCATEGORIES);
      expect(rows()).toHaveLength(3);
    });

    it('offers Retry when the categories cannot be loaded', async () => {
      fixture = TestBed.createComponent(SubcategoryManagement);
      fixture.detectChanges();
      http.expectOne(CATEGORY_URL).flush({ status: false, message: 'Categories are unavailable' });
      await flushList(SUBCATEGORIES);
      expect(text(root().querySelector('.admin-list-filter-error'))).toContain('Categories are unavailable');
      // Without the list, a category the API does not name shows by its ID.
      expect(cells(rows()[0])[1]).toBe('Category #1');

      buttonIn(root().querySelector('.admin-list-filter-error'), 'Retry').click();
      await settle();
      http.expectOne(CATEGORY_URL).flush({ status: true, data: CATEGORIES });
      await settle();
      expect(cells(rows()[0])[1]).toBe('Electronics');
    });
  });

  describe('Add Subcategory', () => {
    async function openAdd(): Promise<void> {
      buttonIn(root().querySelector('app-page-heading'), 'Add Subcategory').click();
      await settle();
    }

    it('adds a subcategory with the chosen category, STATUS YES and the signed-in Admin\'s ID, then reads the list again', async () => {
      await open();
      const showSuccess = vi.spyOn(toast, 'showSuccess');
      await openAdd();
      expect(text(dialog()?.querySelector('h2'))).toBe('Add Subcategory');
      expect(Array.from(select('#subcategory-category').options, (option) => text(option))).toEqual([
        'Choose a category', 'Electronics', 'Furniture', 'Toys (Inactive)',
      ]);

      await type('#subcategory-name', '  Tablets ');
      await choose('#subcategory-category', '1');
      await submit();

      // CHANGED: STATUS ACTIVE (it was YES).
      const request: TestRequest = http.expectOne('/api/sub_category/insert');
      expect(request.request.body).toEqual({
        SUB_CATEGORY_NAME: 'Tablets', CATEGORY_ID: 1, STATUS: 'ACTIVE', CREATED_BY: ADMIN_USER_ID,
      });
      request.flush({ status: 'SUCCESS', message: 'Sub category inserted successfully' });
      await settle();

      expect(dialog()).toBeNull();
      expect(showSuccess).toHaveBeenCalledWith('Sub category inserted successfully');
      // The list is read again (quietly: the table stays on screen meanwhile).
      expect(rows()).toHaveLength(3);
      await flushList([...SUBCATEGORIES, subcategory(4, 'Tablets')]);
      expect(names()).toContain('Tablets');
    });

    it('requires a name and a category, and refuses a name the category already has', async () => {
      await open();
      await openAdd();
      await submit();
      expect(Array.from(dialog()!.querySelectorAll('.subcategory-field__error'), (error) => text(error))).toEqual([
        'Enter a subcategory name.', 'Choose a category.',
      ]);

      await type('#subcategory-name', ' smartPHONES ');
      await choose('#subcategory-category', '1');
      expect(text(dialog()!.querySelector('.subcategory-field__error'))).toBe(
        'This category already has a subcategory with this name.',
      );
      // The same name is fine under another category.
      await choose('#subcategory-category', '8');
      expect(dialog()!.querySelector('.subcategory-field__error')).toBeNull();
      http.expectNone('/api/sub_category/insert');
    });

    it('starts in the category the list is filtered by', async () => {
      await open();
      await choose('#subcategory-category-filter', '8');
      await flushList([SUBCATEGORIES[2]], listUrl(8));
      await openAdd();
      expect(select('#subcategory-category').value).toBe('8');
    });

    it('keeps the dialog open with the API error when the insert fails', async () => {
      await open();
      await openAdd();
      await type('#subcategory-name', 'Tablets');
      await choose('#subcategory-category', '1');
      await submit();
      http.expectOne('/api/sub_category/insert').flush({ status: 'FAILED', message: 'Sub category already exists' });
      await settle();

      expect(dialog()).not.toBeNull();
      expect(text(dialog()?.querySelector('.subcategory-dialog__error'))).toBe('Sub category already exists');
      http.expectNone(listUrl());
    });
  });

  describe('Edit Subcategory', () => {
    it('loads the subcategory into the form and updates it with its SUB_CATEGORY_ID and UPDATED_BY', async () => {
      await open();
      actionButton('Laptops', 'Edit').click();
      await settle();

      expect(text(dialog()?.querySelector('h2'))).toBe('Edit Subcategory');
      expect((root().querySelector('#subcategory-name') as HTMLInputElement).value).toBe('Laptops');
      expect(select('#subcategory-category').value).toBe('1');
      expect(select('#subcategory-status').value).toBe('Active');

      await type('#subcategory-name', 'Gaming Laptops');
      await choose('#subcategory-category', '8');
      await choose('#subcategory-status', 'Inactive');
      await submit();

      const request = http.expectOne('/api/sub_category/update');
      expect(request.request.method).toBe('PUT');
      // CHANGED: STATUS INACTIVE (it was NO).
      expect(request.request.body).toEqual({
        SUB_CATEGORY_ID: 2, CATEGORY_ID: 8, SUB_CATEGORY_NAME: 'Gaming Laptops', STATUS: 'INACTIVE',
        UPDATED_BY: ADMIN_USER_ID,
      });
      request.flush({ status: 'SUCCESS' });
      await settle();
      expect(dialog()).toBeNull();
      // CHANGED: the list (every status) is read again and keeps the subcategory, now Inactive under Furniture.
      await flushList([
        SUBCATEGORIES[0],
        subcategory(2, 'Gaming Laptops', { CATEGORY_ID: 8, STATUS: 'INACTIVE', CREATED_AT: null }),
        SUBCATEGORIES[2],
      ]);
      expect(names()).toEqual(['Smartphones', 'Gaming Laptops', 'Sofas']);
      expect(cells(rows()[1]).slice(1, 3)).toEqual(['Furniture', 'Inactive']);
    });
  });

  describe('Delete Subcategory', () => {
    it('asks first, then sends DELETE { SUB_CATEGORY_ID, CATEGORY_ID } and reads the list again', async () => {
      await open();
      actionButton('Sofas', 'Delete').click();
      await settle();
      const confirm = root().querySelector('.subcategory-dialog--delete');
      expect(text(confirm)).toContain('Delete “Sofas” (in Furniture)?');

      buttonIn(confirm, 'Delete').click();
      await settle();
      const request = http.expectOne('/api/sub_category/delete');
      expect(request.request.body).toEqual({ SUB_CATEGORY_ID: 3, CATEGORY_ID: 8 });
      request.flush({ status: 'SUCCESS' });
      await settle();

      expect(root().querySelector('.subcategory-dialog--delete')).toBeNull();
      expect(names()).toEqual(['Smartphones', 'Laptops']);
      await flushList([SUBCATEGORIES[0], SUBCATEGORIES[1]]);
    });

    it('keeps the subcategory and shows why the backend refused the delete', async () => {
      await open();
      actionButton('Smartphones', 'Delete').click();
      await settle();
      buttonIn(root().querySelector('.subcategory-dialog--delete'), 'Delete').click();
      await settle();
      http.expectOne('/api/sub_category/delete').flush(
        { status: 'FAILED', message: 'Sub category is mapped to brands' },
        { status: 409, statusText: 'Conflict' },
      );
      await settle();

      expect(text(root().querySelector('.subcategory-dialog--delete .subcategory-dialog__error'))).toBe(
        'Sub category is mapped to brands',
      );
      expect(names()).toContain('Smartphones');
      http.expectNone(listUrl());
    });
  });
  // CHANGED (new): cross-tab master data synchronization. A second BroadcastChannel stands for another open tab.
  describe('a change saved in another tab', () => {
    let otherTab: BroadcastChannel;
    const postFromOtherTab = (...kinds: string[]): void =>
      otherTab.postMessage({ type: 'master-data-changed', source: 'another-tab', kinds });

    beforeEach(() => (otherTab = new BroadcastChannel(MASTER_DATA_CHANNEL)));
    afterEach(() => otherTab.close());

    it('shows a subcategory added there, without a reload, keeping the table on screen while it is read', async () => {
      await open();

      postFromOtherTab('subcategories');
      const request = await vi.waitFor(() => http.expectOne(listUrl()));
      await settle();
      expect(names()).toEqual(['Smartphones', 'Laptops', 'Sofas']);
      expect(root().querySelector('[role="status"]')?.textContent ?? '').not.toContain('Loading subcategories');

      request.flush({ status: 'SUCCESS', data: [...SUBCATEGORIES, subcategory(4, 'Tablets')] });
      await settle();

      expect(names()).toContain('Tablets');
      expect(names()).toHaveLength(4);
      http.expectNone(CATEGORY_URL);
    });

    it('drops a subcategory deleted there, and reads the categories again after a category change', async () => {
      await open();

      postFromOtherTab('categories');
      const categories = await vi.waitFor(() => http.expectOne(CATEGORY_URL));
      categories.flush({ status: true, data: CATEGORIES });
      await flushList([SUBCATEGORIES[0], SUBCATEGORIES[2]]);

      expect(names()).toEqual(['Smartphones', 'Sofas']);
    });

    it('reads nothing for master data this screen does not show', async () => {
      await open();

      postFromOtherTab('brands', 'colours');
      await new Promise((resolve) => setTimeout(resolve, MASTER_DATA_REFRESH_DELAY_MS + 150));

      http.expectNone(() => true);
    });
  });
});
