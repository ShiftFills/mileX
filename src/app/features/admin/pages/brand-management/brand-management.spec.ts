// CHANGED (new): Admin Brand Management screen.
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from '@core/services/auth.service';
import { ToastService } from '@core/services/toast.service';
import { BrandManagement } from './brand-management';

const ADMIN_USER_ID = 3;
// CHANGED: the listing is adminbrand, every brand of the filters (status included) in one request; it was
// brand_management/get with LIMIT=10 and an OFFSET.
const listUrl = (categoryId = -1, subCategoryId = -1, status: string | number = -1): string =>
  `/api/adminbrand?BRAND_ID=-1&CATEGORY_ID=${categoryId}&SUB_CATEGORY_ID=${subCategoryId}&STATUS=${status}`;

function tokenWithClaims(claims: Record<string, unknown>): string {
  return `header.${btoa(JSON.stringify(claims)).replace(/=/g, '')}.signature`;
}

function brand(id: number, name: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    BRAND_ID: id, BRAND_NAME: name, BRAND_LOGO: null, DESCRIPTION: `${name} products`, STATUS: 'ACTIVE',
    CATEGORY_ID: 3, SUB_CATEGORY_ID: 2, CREATED_AT: '2026-11-20T10:00:00.000Z', ...overrides,
  };
}

const CATEGORIES = [
  { CATEGORY_ID: 3, CATEGORY_NAME: 'Electronics' },
  { CATEGORY_ID: 8, CATEGORY_NAME: 'Furniture' },
  { CATEGORY_ID: 11, CATEGORY_NAME: 'Toys' },
];
/** A row as adminsubcat sends it (STATUS "YES": active, "NO": inactive). */
function subcategory(id: number, name: string, categoryId: number, status = 'YES'): Record<string, unknown> {
  return { SUB_CATEGORY_ID: id, SUB_CATEGORY_NAME: name, CATEGORY_ID: categoryId, STATUS: status };
}

// CHANGED: adminsubcat rows (they were sub_category/get rows).
const SUBCATEGORIES: Record<string, unknown[]> = {
  '3': [subcategory(2, 'Mobiles', 3), subcategory(5, 'Laptops', 3)],
  '8': [subcategory(9, 'Sofas', 8)],
  '11': [],
};
const subcategoriesUrl = (categoryId: number): string =>
  `/api/adminsubcat?CATEGORY_ID=${categoryId}&SUB_CATEGORY_ID=-1&STATUS=-1`;

/** Samsung and Dell (Electronics, names from the lookups); IKEA (names sent by the API). */
const BRANDS = [
  brand(4, 'Samsung', { BRAND_LOGO: 'uploads/brands/samsung.png' }),
  brand(7, 'Dell', { SUB_CATEGORY_ID: 5, STATUS: 'INACTIVE', DESCRIPTION: null }),
  brand(9, 'IKEA', { CATEGORY_ID: 8, CATEGORY_NAME: 'Furniture', SUB_CATEGORY_ID: 9, SUB_CATEGORY_NAME: 'Sofas' }),
];

describe('BrandManagement', () => {
  let fixture: ComponentFixture<BrandManagement>;
  let http: HttpTestingController;
  let toast: ToastService;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const text = (element: Element | null | undefined = root()): string =>
    (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const rows = (): HTMLElement[] => Array.from(root().querySelectorAll('tbody tr'));
  const names = (): string[] => rows().map((tr) => text(tr.querySelector('.brand-name__text')));
  const cells = (tr: Element): string[] => Array.from(tr.querySelectorAll('td'), (td) => text(td));
  const settle = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const dialog = (): HTMLElement | null => root().querySelector('.brand-dialog');
  const select = (selector: string): HTMLSelectElement => root().querySelector(selector) as HTMLSelectElement;
  const optionLabels = (selector: string): string[] => Array.from(select(selector).options, (option) => text(option));
  const buttonIn = (container: Element | null, label: string): HTMLButtonElement =>
    Array.from(container?.querySelectorAll<HTMLButtonElement>('button') ?? []).find((button) => text(button).includes(label))!;
  const actionButton = (name: string, action: 'View' | 'Edit' | 'Delete'): HTMLButtonElement =>
    root().querySelector(`button[aria-label="${action} ${name}"]`) as HTMLButtonElement;

  async function type(selector: string, value: string): Promise<void> {
    const field = root().querySelector(selector) as HTMLInputElement | HTMLTextAreaElement;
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

  /** Answers every pending subcategory list request (adminsubcat) with that category's subcategories. */
  // CHANGED: adminsubcat (it was sub_category/get).
  async function flushSubcategories(): Promise<number> {
    const requests = http.match((request) => request.url.endsWith('/adminsubcat'));
    for (const request of requests) {
      request.flush({ status: 'SUCCESS', data: SUBCATEGORIES[request.request.params.get('CATEGORY_ID') ?? ''] ?? [] });
    }
    await settle();
    return requests.length;
  }

  async function flushList(data: unknown[], url = listUrl(), total: number | null = data.length): Promise<void> {
    http.expectOne(url).flush({ status: 'SUCCESS', ...(total === null ? {} : { total_records: total }), data });
    await settle();
    await flushSubcategories();
  }

  async function open(data: unknown[] = BRANDS, total: number | null = data.length): Promise<void> {
    fixture = TestBed.createComponent(BrandManagement);
    fixture.detectChanges();
    http.expectOne('/api/all_category/get').flush({ status: 'SUCCESS', data: CATEGORIES });
    await flushList(data, listUrl(), total);
  }

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [BrandManagement],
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
    // CHANGED: the subcategory list is read again whenever a category is chosen or the form opens; tests about that
    // answer it themselves, the others leave it to here.
    for (const request of http.match((pending) => pending.url.endsWith('/adminsubcat'))) {
      request.flush({ status: 'SUCCESS', data: SUBCATEGORIES[request.request.params.get('CATEGORY_ID') ?? ''] ?? [] });
    }
    http.verify();
    localStorage.clear();
  });

  describe('listing', () => {
    it('shows the first page with each brand\'s logo, category, subcategory and status', async () => {
      fixture = TestBed.createComponent(BrandManagement);
      fixture.detectChanges();
      expect(text(root().querySelector('[role="status"]'))).toContain('Loading brands');
      http.expectOne('/api/all_category/get').flush({ status: 'SUCCESS', data: CATEGORIES });
      await flushList(BRANDS);

      expect(text(root().querySelector('h1'))).toContain('Brand Management');
      expect(Array.from(root().querySelectorAll('thead th'), (th) => text(th))).toEqual([
        'Logo', 'Brand Name', 'Description', 'Category', 'Subcategory', 'Status', 'Actions',
      ]);
      expect(names()).toEqual(['Samsung', 'Dell', 'IKEA']);
      const [samsung, dell, ikea] = rows();
      // Names missing from the API come from the category and subcategory lookups.
      expect(text(samsung.querySelector('.brand-name__id'))).toBe('ID 4');
      expect(cells(samsung).slice(2, 6)).toEqual(['Samsung products', 'Electronics', 'Mobiles', 'Active']);
      expect(cells(dell).slice(2, 6)).toEqual(['—', 'Electronics', 'Laptops', 'Inactive']);
      expect(cells(ikea).slice(3, 5)).toEqual(['Furniture', 'Sofas']);
      expect(samsung.querySelector('img.brand-logo')?.getAttribute('src')).toBe('/uploads/brands/samsung.png');
      expect(dell.querySelector('.brand-logo--empty')?.getAttribute('aria-label')).toBe('No logo for Dell');
      expect(text(root().querySelector('app-pagination'))).toContain('Showing 1–3 of 3 brands');
    });

    it('filters by category and subcategory on the server, and clears the filters', async () => {
      await open();
      const subcategoryFilter = (): HTMLSelectElement => select('#brand-subcategory-filter');
      expect(subcategoryFilter().disabled).toBe(true);

      await choose('#brand-category-filter', '3');
      await flushList([BRANDS[0], BRANDS[1]], listUrl(3, -1));
      expect(names()).toEqual(['Samsung', 'Dell']);
      expect(subcategoryFilter().disabled).toBe(false);
      expect(optionLabels('#brand-subcategory-filter')).toEqual(['All subcategories', 'Mobiles', 'Laptops']);

      await choose('#brand-subcategory-filter', '5');
      await flushList([BRANDS[1]], listUrl(3, 5));
      expect(names()).toEqual(['Dell']);

      // Another category starts from all its subcategories.
      await choose('#brand-category-filter', '8');
      expect(subcategoryFilter().value).toBe('');
      await flushList([BRANDS[2]], listUrl(8, -1));
      expect(optionLabels('#brand-subcategory-filter')).toEqual(['All subcategories', 'Sofas']);

      buttonIn(root(), 'Clear filters').click();
      await settle();
      await flushList(BRANDS);
      expect(names()).toEqual(['Samsung', 'Dell', 'IKEA']);
      expect(select('#brand-category-filter').value).toBe('');
      expect(root().querySelector('.brand-clear-filters')).toBeNull();
    });

    // CHANGED: the status is an API filter (it refined the page on screen).
    it('sends the status to the API (STATUS=ACTIVE / INACTIVE) and reads the list again, -1 once cleared', async () => {
      await open();
      await choose('#brand-status-filter', 'INACTIVE');
      expect(root().querySelector('[role="status"]')?.textContent).toContain('Loading brands');
      await flushList([BRANDS[1]], listUrl(-1, -1, 'INACTIVE'));
      expect(names()).toEqual(['Dell']);

      await choose('#brand-category-filter', '3');
      await flushList([BRANDS[1]], listUrl(3, -1, 'INACTIVE'));

      buttonIn(root(), 'Clear filters').click();
      await settle();
      await flushList(BRANDS);
      expect(rows()).toHaveLength(3);
      expect(select('#brand-status-filter').value).toBe('all');
    });

    it('shows an empty filtered list as "No brands match these filters", not as no brands at all', async () => {
      await open();
      await choose('#brand-status-filter', 'ACTIVE');
      await flushList([], listUrl(-1, -1, 'ACTIVE'));

      expect(root().querySelector('.brand-empty')).toBeNull();
      expect(text(root().querySelector('tbody'))).toContain('No brands match these filters.');
    });

    // CHANGED (new): the search is the global search API's BRANDS (it searched the page on screen in the browser).
    // CHANGED: matched against the list (every brand of the filters), with no request per brand.
    describe('search', () => {
      const searchUrl = (term: string): string => `/api/search?search=${encodeURIComponent(term)}`;
      /** The search API's answer: these BRANDS (and a PRODUCTS record, which this screen must not show). */
      const searchAnswer = (ids: number[]) => ({
        status: 'SUCCESS',
        userType: 'ADMIN',
        data: {
          PRODUCTS: [{ MODULE: 'PRODUCTS', RECORD_ID: 7, TITLE: 'Dell Inspiron' }],
          BRANDS: ids.map((id) => ({ MODULE: 'BRANDS', RECORD_ID: id, TITLE: `Brand ${id}` })),
        },
      });
      const pause = async (): Promise<void> => {
        await new Promise((resolve) => setTimeout(resolve, 350));
        await settle();
      };
      const many = Array.from({ length: 12 }, (_, index) => brand(index + 1, `Brand ${index + 1}`));

      it('shows only the matching brands of the list, from every page, with all their columns and no other request', async () => {
        await open(many);
        await type('#brand-search', 'br');
        await pause();
        // Brand 12 is on page 2 of the list; brand 99 is not in the filters' list.
        http.expectOne(searchUrl('br')).flush(searchAnswer([12, 3, 99]));
        await settle();

        expect(names()).toEqual(['Brand 3', 'Brand 12']);
        expect(cells(rows()[1]).slice(2, 6)).toEqual(['Brand 12 products', 'Electronics', 'Mobiles', 'Active']);
        expect(actionButton('Brand 12', 'Edit')).toBeTruthy();
        expect(text(root().querySelector('app-pagination'))).toContain('Showing 1–2 of 2 brands');
        http.expectNone((request) => request.url.includes('adminbrand') || request.url.includes('brand_management'));
      });

      it('keeps the search when a filter changes: the new list\'s brands that match', async () => {
        await open();
        await type('#brand-search', 's');
        await pause();
        http.expectOne(searchUrl('s')).flush(searchAnswer([4, 9]));
        await settle();
        expect(names()).toEqual(['Samsung', 'IKEA']);

        await choose('#brand-category-filter', '8');
        await flushList([BRANDS[2]], listUrl(8, -1));
        http.expectNone((request) => request.url.endsWith('/search'));
        expect(names()).toEqual(['IKEA']);
      });

      it('shows "No brands found" when BRANDS is empty, and the list again without a request once cleared', async () => {
        await open();
        await type('#brand-search', 'zzz');
        await pause();
        http.expectOne(searchUrl('zzz')).flush(searchAnswer([]));
        await settle();
        expect(rows()).toHaveLength(1);
        expect(text(root().querySelector('tbody'))).toContain('No brands found for “zzz”.');

        await type('#brand-search', '');
        await pause();
        http.expectNone((request) => request.url.includes('adminbrand') || request.url.endsWith('/search'));
        expect(names()).toEqual(['Samsung', 'Dell', 'IKEA']);
        expect(text(root().querySelector('app-pagination'))).toContain('Showing 1–3 of 3 brands');
      });

      it('shows a failed search with Try again', async () => {
        await open();
        await type('#brand-search', 'sam');
        await pause();
        http.expectOne(searchUrl('sam')).flush({ status: 'FAILED', message: 'Search is down' });
        await settle();
        expect(text(root().querySelector('[role="alert"]'))).toContain('Search is down');

        buttonIn(root().querySelector('[role="alert"]'), 'Try again').click();
        await settle();
        http.expectOne(searchUrl('sam')).flush(searchAnswer([4]));
        await settle();
        expect(names()).toEqual(['Samsung']);
      });
    });

    // CHANGED: the whole list comes in one request and is paged here (it was one LIMIT / OFFSET request per page).
    it('pages through the list 10 at a time without another request', async () => {
      const list = Array.from({ length: 25 }, (_, index) => brand(index + 1, `Brand ${index + 1}`));
      await open(list);
      expect(names()).toHaveLength(10);
      expect(text(root().querySelector('app-pagination'))).toContain('Showing 1–10 of 25 brands');

      (root().querySelector('app-pagination button[aria-label="Next page"]') as HTMLButtonElement).click();
      await settle();
      expect(names()[0]).toBe('Brand 11');

      Array.from(root().querySelectorAll<HTMLButtonElement>('app-pagination button')).find((button) => text(button) === '3')!.click();
      await settle();
      expect(names()).toHaveLength(5);
      expect((root().querySelector('app-pagination button[aria-label="Next page"]') as HTMLButtonElement).disabled).toBe(true);
      http.expectNone((request) => request.url.includes('adminbrand'));
    });

    it('shows the empty state, and an error with Try again', async () => {
      await open([]);
      expect(text(root().querySelector('.brand-empty'))).toContain('No brands yet');

      fixture.destroy();
      fixture = TestBed.createComponent(BrandManagement);
      fixture.detectChanges();
      http.expectOne(listUrl()).flush({ message: 'Unauthorized access' }, { status: 401, statusText: 'Unauthorized' });
      await settle();
      expect(text(root().querySelector('.alert[role="alert"]'))).toContain('Unauthorized access');

      buttonIn(root().querySelector('.alert[role="alert"]'), 'Try again').click();
      await settle();
      await flushList(BRANDS);
      expect(rows()).toHaveLength(3);
    });

    it('offers Retry when the categories cannot be loaded', async () => {
      fixture = TestBed.createComponent(BrandManagement);
      fixture.detectChanges();
      http.expectOne('/api/all_category/get').flush({ message: 'Down' }, { status: 503, statusText: 'Unavailable' });
      await flushList(BRANDS);
      expect(select('#brand-category-filter').disabled).toBe(true);
      expect(text(root().querySelector('.admin-list-filter-error'))).toContain('Categories could not be loaded.');
      // Without the category list, a brand's category is named by its ID.
      expect(cells(rows()[0])[3]).toBe('Category #3');

      buttonIn(root().querySelector('.admin-list-filter-error'), 'Retry').click();
      await settle();
      http.expectOne('/api/all_category/get').flush({ status: 'SUCCESS', data: CATEGORIES });
      await settle();
      expect(select('#brand-category-filter').disabled).toBe(false);
      expect(cells(rows()[0])[3]).toBe('Electronics');
    });
  });

  describe('View', () => {
    it('shows the brand\'s details and opens Edit from there', async () => {
      await open();
      actionButton('Samsung', 'View').click();
      await settle();

      const view = root().querySelector('.brand-dialog--view');
      expect(text(view?.querySelector('h2'))).toBe('Brand Details');
      expect(text(view)).toContain('Electronics › Mobiles');
      const details = Array.from(view?.querySelectorAll('dl > div') ?? [], (item) =>
        [text(item.querySelector('dt')), text(item.querySelector('dd'))]);
      expect(details).toEqual([
        ['Brand ID', '4'], ['Status', 'Active'], ['Category', 'Electronics'], ['Subcategory', 'Mobiles'],
        ['Created', '20 Nov 2026'], ['Last updated', '—'], ['Description', 'Samsung products'],
      ]);
      expect(view?.querySelector('.brand-view__logo img')?.getAttribute('src')).toBe('/uploads/brands/samsung.png');

      buttonIn(view, 'Edit Brand').click();
      await settle();
      expect(root().querySelector('.brand-dialog--view')).toBeNull();
      expect(text(dialog()?.querySelector('h2'))).toBe('Edit Brand');
      expect((root().querySelector('#brand-name') as HTMLInputElement).value).toBe('Samsung');
    });
  });

  describe('Add Brand', () => {
    async function openAdd(): Promise<void> {
      buttonIn(root().querySelector('app-page-heading'), 'Add Brand').click();
      await settle();
    }

    it('adds a brand with the chosen category, subcategory and the signed-in Admin\'s ID, then reads page 1 again', async () => {
      await open();
      await openAdd();
      expect(text(dialog()?.querySelector('h2'))).toBe('Add Brand');
      expect(optionLabels('#brand-category')).toEqual(['Select category', 'Electronics', 'Furniture', 'Toys']);
      expect(select('#brand-subcategory').disabled).toBe(true);
      expect(optionLabels('#brand-subcategory')).toEqual(['Select a category first']);

      await type('#brand-name', '  Sony   India ');
      await choose('#brand-category', '3');
      // CHANGED: Electronics' subcategories (read for the table) show at once and are read again (it was no request).
      expect(optionLabels('#brand-subcategory')).toEqual(['Select subcategory', 'Mobiles', 'Laptops']);
      expect(select('#brand-subcategory').disabled).toBe(false);
      expect(await flushSubcategories()).toBe(1);
      expect(optionLabels('#brand-subcategory')).toEqual(['Select subcategory', 'Mobiles', 'Laptops']);
      await choose('#brand-subcategory', '2');
      await choose('#brand-status', 'INACTIVE');
      await type('#brand-description', ' Sony electronics brand ');
      buttonIn(dialog(), 'Add Brand').click();
      await settle();

      const insert = http.expectOne('/api/brand_management/insert');
      expect(insert.request.method).toBe('POST');
      expect(insert.request.body).toEqual({
        BRAND_NAME: 'Sony India', BRAND_LOGO: null, DESCRIPTION: 'Sony electronics brand', STATUS: 'INACTIVE',
        CATEGORY_ID: 3, SUB_CATEGORY_ID: 2, CREATED_BY: ADMIN_USER_ID,
      });
      expect(buttonIn(dialog(), 'Saving').getAttribute('aria-busy')).toBe('true');
      insert.flush({ status: 'SUCCESS', message: 'Brand inserted successfully' });
      await settle();

      expect(toast.current()).toEqual({ type: 'success', message: 'Brand inserted successfully' });
      expect(dialog()).toBeNull();
      await flushList([...BRANDS, brand(12, 'Sony India')]);
      expect(names()).toContain('Sony India');
    });

    it('requires a name, a category and a subcategory', async () => {
      await open();
      await openAdd();
      buttonIn(dialog(), 'Add Brand').click();
      await settle();
      expect(Array.from(dialog()?.querySelectorAll('.brand-field__error') ?? [], (error) => text(error))).toEqual([
        'Enter a brand name.', 'Choose a category.',
      ]);

      await type('#brand-name', 'Lego');
      await choose('#brand-category', '11');
      await flushSubcategories();
      // CHANGED: names Subcategory Management (it said Category Management).
      expect(text(dialog()?.querySelector('.brand-field__error'))).toBe(
        'This category has no subcategories. Add one in Subcategory Management first.',
      );
      http.expectNone('/api/brand_management/insert');
    });

    it('starts in the category and subcategory the list is filtered by', async () => {
      await open();
      await choose('#brand-category-filter', '3');
      await flushList(BRANDS.slice(0, 2), listUrl(3, -1));
      await choose('#brand-subcategory-filter', '5');
      await flushList([BRANDS[1]], listUrl(3, 5));

      await openAdd();
      expect(select('#brand-category').value).toBe('3');
      expect(select('#brand-subcategory').value).toBe('5');
    });

    it('uploads a chosen logo to S3 first and saves its key as BRAND_LOGO', async () => {
      await open();
      await openAdd();
      await type('#brand-name', 'Sony');
      await choose('#brand-category', '3');
      await choose('#brand-subcategory', '2');
      const input = root().querySelector('.brand-upload__choose input[type="file"]') as HTMLInputElement;
      const file = new File(['png'], 'sony.png', { type: 'image/png' });
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      input.dispatchEvent(new Event('change'));
      await settle();

      buttonIn(dialog(), 'Add Brand').click();
      await settle();
      const upload: TestRequest = http.expectOne((request) => request.url.endsWith('/s3/upload'));
      const body = upload.request.body as FormData;
      expect(body.get('folderName')).toBe('brands');
      const key = `brands/${String(body.get('fileName'))}`;
      upload.flush({ success: true, imageKey: key });

      const insert = http.expectOne('/api/brand_management/insert');
      expect(insert.request.body).toMatchObject({ BRAND_NAME: 'Sony', BRAND_LOGO: key });
      insert.flush({ status: 'SUCCESS' });
      await settle();
      expect(toast.current()?.message).toBe('Brand added successfully.');
      await flushList(BRANDS);
    });

    it('rejects a logo that is not a PNG, JPG or WEBP image', async () => {
      await open();
      await openAdd();
      const input = root().querySelector('.brand-upload__choose input[type="file"]') as HTMLInputElement;
      Object.defineProperty(input, 'files', { value: [new File(['x'], 'logo.gif', { type: 'image/gif' })], configurable: true });
      input.dispatchEvent(new Event('change'));
      await settle();
      expect(text(dialog())).toContain('Choose a PNG, JPG or WEBP image.');
    });

    it('keeps the dialog open with the API error when the insert fails', async () => {
      await open();
      await openAdd();
      await type('#brand-name', 'Samsung');
      await choose('#brand-category', '3');
      await choose('#brand-subcategory', '2');
      buttonIn(dialog(), 'Add Brand').click();
      await settle();
      http.expectOne('/api/brand_management/insert').flush({ status: 'FAILED', message: 'Brand already exists' });
      await settle();

      expect(dialog()).not.toBeNull();
      expect(text(dialog()?.querySelector('.brand-dialog__error'))).toBe('Brand already exists');
      expect(toast.current()).toEqual({ type: 'error', message: 'Brand already exists' });
      http.expectNone((request) => request.url.endsWith('/brand_management/get'));
    });
  });

  describe('Edit Brand', () => {
    it('loads the brand into the form and updates it with BRAND_ID and UPDATED_BY', async () => {
      await open();
      actionButton('Samsung', 'Edit').click();
      await settle();

      expect(text(dialog()?.querySelector('h2'))).toBe('Edit Brand');
      expect((root().querySelector('#brand-name') as HTMLInputElement).value).toBe('Samsung');
      expect(select('#brand-category').value).toBe('3');
      expect(select('#brand-subcategory').value).toBe('2');
      expect(select('#brand-status').value).toBe('ACTIVE');
      expect(dialog()?.querySelector('.brand-upload img')?.getAttribute('src')).toBe('/uploads/brands/samsung.png');
      // CHANGED (new): the form's category is read again when it opens (the list stays on screen meanwhile).
      expect(await flushSubcategories()).toBe(1);
      expect(select('#brand-subcategory').value).toBe('2');

      // Another category: its own subcategories are read, and one must be chosen again.
      await choose('#brand-category', '8');
      expect(select('#brand-subcategory').value).toBe('');
      expect(await flushSubcategories()).toBe(1);
      await choose('#brand-subcategory', '9');
      await type('#brand-name', 'Samsung Home');
      buttonIn(dialog(), 'Update Brand').click();
      await settle();

      const update = http.expectOne('/api/brand_management/update');
      expect(update.request.method).toBe('PUT');
      expect(update.request.body).toEqual({
        BRAND_ID: 4, BRAND_NAME: 'Samsung Home', BRAND_LOGO: 'uploads/brands/samsung.png', DESCRIPTION: 'Samsung products',
        STATUS: 'ACTIVE', CATEGORY_ID: 8, SUB_CATEGORY_ID: 9, UPDATED_BY: ADMIN_USER_ID,
      });
      update.flush({ status: 'SUCCESS', message: 'Brand updated successfully' });
      await settle();
      expect(dialog()).toBeNull();
      expect(toast.current()?.message).toBe('Brand updated successfully');
      await flushList(BRANDS);
    });

    it('removes the current logo when asked (BRAND_LOGO null)', async () => {
      await open();
      actionButton('Samsung', 'Edit').click();
      await settle();
      buttonIn(dialog(), 'Remove').click();
      await settle();
      expect(text(dialog()?.querySelector('.brand-upload'))).toContain('No logo');

      buttonIn(dialog(), 'Update Brand').click();
      await settle();
      const update = http.expectOne('/api/brand_management/update');
      expect(update.request.body).toMatchObject({ BRAND_ID: 4, BRAND_LOGO: null });
      update.flush({ status: 'SUCCESS' });
      await settle();
      await flushList(BRANDS);
    });
  });

  describe('Delete Brand', () => {
    it('asks first, then sends DELETE { BRAND_ID, CATEGORY_ID, SUB_CATEGORY_ID } and reads the page again', async () => {
      await open();
      actionButton('Dell', 'Delete').click();
      await settle();

      const confirm = root().querySelector('.brand-dialog--delete');
      expect(confirm?.getAttribute('role')).toBe('alertdialog');
      expect(text(confirm)).toContain('Delete “Dell” from Electronics › Laptops? This cannot be undone.');
      http.expectNone('/api/brand_management/delete');

      buttonIn(confirm, 'Delete').click();
      await settle();
      const request = http.expectOne('/api/brand_management/delete');
      expect(request.request.method).toBe('DELETE');
      expect(request.request.body).toEqual({ BRAND_ID: 7, CATEGORY_ID: 3, SUB_CATEGORY_ID: 5 });
      request.flush({ status: 'SUCCESS', message: 'Brand deleted successfully' });
      await settle();

      expect(root().querySelector('.brand-dialog--delete')).toBeNull();
      expect(names()).toEqual(['Samsung', 'IKEA']);
      expect(toast.current()?.message).toBe('Brand deleted successfully');
      await flushList([BRANDS[0], BRANDS[2]]);
    });

    // CHANGED: the list is read again in one request; the page on screen stays within it.
    it('steps back a page when the last brand of a page was deleted', async () => {
      const list = Array.from({ length: 11 }, (_, index) => brand(index + 1, `Brand ${index + 1}`));
      await open(list);
      (root().querySelector('app-pagination button[aria-label="Next page"]') as HTMLButtonElement).click();
      await settle();
      expect(names()).toEqual(['Brand 11']);

      actionButton('Brand 11', 'Delete').click();
      await settle();
      buttonIn(root().querySelector('.brand-dialog--delete'), 'Delete').click();
      await settle();
      http.expectOne('/api/brand_management/delete').flush({ status: 'SUCCESS' });
      await settle();
      await flushList(list.slice(0, 10));
      expect(names()[0]).toBe('Brand 1');
      expect(text(root().querySelector('app-pagination'))).toContain('Showing 1–10 of 10 brands');
    });

    it('keeps the brand and shows why the backend refused the delete', async () => {
      await open();
      actionButton('Samsung', 'Delete').click();
      await settle();
      buttonIn(root().querySelector('.brand-dialog--delete'), 'Delete').click();
      await settle();
      http.expectOne('/api/brand_management/delete').flush(
        { status: 'FAILED', message: 'Brand is mapped to products' },
        { status: 409, statusText: 'Conflict' },
      );
      await settle();

      expect(text(root().querySelector('.brand-dialog--delete .brand-dialog__error'))).toBe('Brand is mapped to products');
      expect(names()).toContain('Samsung');
      http.expectNone((request) => request.url.endsWith('/brand_management/get'));
    });
  });

  // CHANGED (new): the subcategory lists are adminsubcat's (as Subcategory Management lists them).
  describe('subcategories (adminsubcat)', () => {
    /** The reported row: exactly as the subcategory API sends it. */
    const AIR_FRYER = { SUB_CATEGORY_ID: 1, SUB_CATEGORY_NAME: 'Air fryer', CATEGORY_ID: 1, STATUS: 'YES' };

    async function openAdd(): Promise<void> {
      buttonIn(root().querySelector('app-page-heading'), 'Add Brand').click();
      await settle();
    }

    async function answerSubcategories(categoryId: number, data: unknown[]): Promise<void> {
      http.expectOne(subcategoriesUrl(categoryId)).flush({ status: 'SUCCESS', message: 'ok', data });
      await settle();
    }

    it('lists a STATUS "YES" subcategory under its category, in the filter and the form, and saves a brand under it', async () => {
      fixture = TestBed.createComponent(BrandManagement);
      fixture.detectChanges();
      http.expectOne('/api/all_category/get').flush({
        status: 'SUCCESS', data: [{ CATEGORY_ID: 1, CATEGORY_NAME: 'Home Appliances' }, ...CATEGORIES],
      });
      await flushList(BRANDS);

      await choose('#brand-category-filter', '1');
      await answerSubcategories(1, [AIR_FRYER]);
      await flushList([], listUrl(1, -1));
      expect(optionLabels('#brand-subcategory-filter')).toEqual(['All subcategories', 'Air fryer']);
      expect(select('#brand-subcategory-filter').disabled).toBe(false);

      await openAdd();
      expect(select('#brand-category').value).toBe('1');
      await answerSubcategories(1, [AIR_FRYER]);
      expect(optionLabels('#brand-subcategory')).toEqual(['Select subcategory', 'Air fryer']);
      await choose('#brand-subcategory', '1');
      await type('#brand-name', 'Philips');
      buttonIn(dialog(), 'Add Brand').click();
      await settle();

      const insert = http.expectOne('/api/brand_management/insert');
      expect(insert.request.body).toMatchObject({ BRAND_NAME: 'Philips', CATEGORY_ID: 1, SUB_CATEGORY_ID: 1 });
      insert.flush({ status: 'SUCCESS', message: 'Brand inserted successfully' });
      await settle();
      await flushList([brand(12, 'Philips', { CATEGORY_ID: 1, SUB_CATEGORY_ID: 1 })], listUrl(1, -1));
      // The table names the subcategory from the list too.
      expect(cells(rows()[0])).toContain('Air fryer');
    });

    it('reads a category\'s subcategories again when it is chosen, so one added meanwhile is listed', async () => {
      await open();
      await openAdd();
      await choose('#brand-category', '8');
      await answerSubcategories(8, [subcategory(9, 'Sofas', 8)]);
      expect(optionLabels('#brand-subcategory')).toEqual(['Select subcategory', 'Sofas']);
      buttonIn(dialog(), 'Cancel').click();
      await settle();

      // Meanwhile "Recliners" was added (e.g. in Subcategory Management, in another tab).
      await openAdd();
      await choose('#brand-category', '8');
      // The list on screen stays usable while it is read again.
      expect(optionLabels('#brand-subcategory')).toEqual(['Select subcategory', 'Sofas']);
      await answerSubcategories(8, [subcategory(9, 'Sofas', 8), subcategory(14, 'Recliners', 8)]);
      expect(optionLabels('#brand-subcategory')).toEqual(['Select subcategory', 'Sofas', 'Recliners']);
    });

    it('offers active subcategories in the form, marks inactive ones in the filter, and keeps a brand\'s own', async () => {
      const electronics = [subcategory(2, 'Mobiles', 3), subcategory(5, 'Laptops', 3, 'NO')];
      await open();
      await choose('#brand-category-filter', '3');
      await answerSubcategories(3, electronics);
      await flushList(BRANDS.slice(0, 2), listUrl(3, -1));
      expect(optionLabels('#brand-subcategory-filter')).toEqual(['All subcategories', 'Mobiles', 'Laptops (inactive)']);

      // Dell is under the now inactive Laptops: its form keeps it.
      actionButton('Dell', 'Edit').click();
      await settle();
      await answerSubcategories(3, electronics);
      expect(optionLabels('#brand-subcategory')).toEqual(['Select subcategory', 'Mobiles', 'Laptops (inactive)']);
      expect(select('#brand-subcategory').value).toBe('5');
      buttonIn(dialog(), 'Cancel').click();
      await settle();

      // A new brand: active subcategories only.
      await openAdd();
      await answerSubcategories(3, electronics);
      expect(optionLabels('#brand-subcategory')).toEqual(['Select subcategory', 'Mobiles']);

      // A category with inactive subcategories only says so.
      await type('#brand-name', 'Lego');
      await choose('#brand-category', '11');
      await answerSubcategories(11, [subcategory(20, 'Old toys', 11, 'NO')]);
      buttonIn(dialog(), 'Add Brand').click();
      await settle();
      expect(text(dialog()?.querySelector('.brand-field__error'))).toBe(
        'This category has no active subcategories. Activate one in Subcategory Management first.',
      );
      http.expectNone('/api/brand_management/insert');
    });

    it('lists only the chosen category\'s subcategories', async () => {
      await open();
      await openAdd();
      await choose('#brand-category', '8');
      await answerSubcategories(8, [subcategory(9, 'Sofas', 8), subcategory(2, 'Mobiles', 3)]);
      expect(optionLabels('#brand-subcategory')).toEqual(['Select subcategory', 'Sofas']);
    });

    it('shows a list that could not be read with Retry, and keeps a list on screen when only a refresh fails', async () => {
      await open();
      await openAdd();
      await choose('#brand-category', '8');
      http.expectOne(subcategoriesUrl(8)).flush({ status: 'FAILED', message: 'Server error' }, {
        status: 500, statusText: 'Server Error',
      });
      await settle();
      expect(text(dialog()?.querySelector('.brand-field__error'))).toContain('Subcategories could not be loaded.');

      buttonIn(dialog(), 'Retry').click();
      await settle();
      await answerSubcategories(8, [subcategory(9, 'Sofas', 8)]);
      expect(optionLabels('#brand-subcategory')).toEqual(['Select subcategory', 'Sofas']);

      // A failed refresh leaves Sofas listed.
      await choose('#brand-category', '3');
      await answerSubcategories(3, SUBCATEGORIES['3']);
      await choose('#brand-category', '8');
      http.expectOne(subcategoriesUrl(8)).flush({ message: 'Server error' }, { status: 500, statusText: 'Server Error' });
      await settle();
      expect(optionLabels('#brand-subcategory')).toEqual(['Select subcategory', 'Sofas']);
      expect(dialog()?.querySelector('.brand-field__error')).toBeNull();
    });
  });
});
