// CHANGED (new): Admin Category Management API (the listing from admincat; category_management/insert, update, delete).
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '@core/services/auth.service';
import { ProductCatalogService } from '@core/services/product-catalog.service';
import { Category, CategoryFormValue, CategoryManagementService } from './category-management.service';

const ADMIN_USER_ID = 3;
// CHANGED: the Admin listing (it was category_management/get with LIMIT and OFFSET).
const LIST_URL = '/api/admincat?CATEGORY_ID=-1&STATUS=-1';

function tokenWithClaims(claims: Record<string, unknown>): string {
  return `header.${btoa(JSON.stringify(claims)).replace(/=/g, '')}.signature`;
}

/** A listing row (the fields of the documented request, plus CREATED_AT). */
function categoryRow(id: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    CATEGORY_ID: id, CATEGORY_NAME: `Category ${id}`, PARENT_CATEGORY_ID: null, CATEGORY_IMAGE: null,
    DESCRIPTION: `About ${id}`, STATUS: 'Active', CREATED_BY: 1, CREATED_AT: '2026-11-11T02:03:22.000Z',
    ...overrides,
  };
}

const FORM: CategoryFormValue = {
  name: '  Fashion items ', parentId: null, description: ' Fashion products and accessories ', image: null, status: 'Active',
};

describe('CategoryManagementService', () => {
  let service: CategoryManagementService;
  let http: HttpTestingController;

  function signInAdmin(): void {
    TestBed.inject(AuthService).setSession(
      { id: String(ADMIN_USER_ID), email: '', firstName: 'admin', lastName: '', userType: 'ADMIN' },
      tokenWithClaims({ USER_ID: ADMIN_USER_ID, ADMIN_ID: 1 }),
    );
  }

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(CategoryManagementService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
  });

  // CHANGED: the listing is GET admincat?CATEGORY_ID=-1&STATUS=-1, one request (it was category_management/get, read
  // 100 at a time with LIMIT / OFFSET).
  describe('loadAll', () => {
    function load(body: object): { categories: Category[]; error: unknown } {
      const result: { categories: Category[]; error: unknown } = { categories: [], error: null };
      service.loadAll().subscribe({
        next: (categories) => (result.categories = categories),
        error: (error: unknown) => (result.error = error),
      });
      http.expectOne(LIST_URL).flush(body);
      return result;
    }

    it('sends CATEGORY_ID=-1 and STATUS=-1 once, with no LIMIT or OFFSET', () => {
      service.loadAll().subscribe();
      const request = http.expectOne(LIST_URL);
      expect(request.request.method).toBe('GET');
      expect(request.request.urlWithParams).toBe(LIST_URL);
      request.flush({ status: true, data: [categoryRow(1)] });
    });

    it('maps parents, subcategories, images and statuses (Active and Inactive)', () => {
      const { categories } = load({
        status: 'SUCCESS',
        data: [
          categoryRow(7, { CATEGORY_NAME: 'Fashion', CATEGORY_IMAGE: 'categories/fashion.png' }),
          categoryRow(12, {
            CATEGORY_NAME: ' Bags ', PARENT_CATEGORY_ID: '7', PARENT_CATEGORY_NAME: 'Fashion', STATUS: 'INACTIVE',
            CATEGORY_IMAGE: 'uploads/categories/bags.png', DESCRIPTION: null,
          }),
          categoryRow(13, { PARENT_CATEGORY_ID: 13, STATUS: undefined }),
        ],
      });

      expect(categories[0]).toEqual({
        id: 7, name: 'Fashion', parentId: null, parentName: null, description: 'About 7',
        image: 'categories/fashion.png', imageKey: 'categories/fashion.png', status: 'Active',
        createdAt: '2026-11-11T02:03:22.000Z', updatedAt: null,
      });
      expect(categories[1]).toMatchObject({
        id: 12, name: 'Bags', parentId: 7, parentName: 'Fashion', description: '', status: 'Inactive',
        imagePath: 'uploads/categories/bags.png',
      });
      // A category is never its own parent; without a STATUS it counts as active.
      expect(categories[2]).toMatchObject({ parentId: null, status: 'Active' });
    });

    it('also reads subcategories listed under their parent, and keeps a category listed twice once', () => {
      const { categories } = load({
        status: true,
        data: [
          {
            ...categoryRow(7, { CATEGORY_NAME: 'Fashion' }),
            SUB_CATEGORIES: [
              { SUB_CATEGORY_ID: 12, SUB_CATEGORY_NAME: 'Bags', STATUS: 'Active' },
              categoryRow(13, { CATEGORY_NAME: 'Shoes', PARENT_CATEGORY_ID: 7 }),
            ],
          },
          categoryRow(12, { CATEGORY_NAME: 'Bags', PARENT_CATEGORY_ID: 7 }),
        ],
      });

      expect(categories.map(({ id, name, parentId }) => [id, name, parentId])).toEqual([
        [7, 'Fashion', null], [12, 'Bags', 7], [13, 'Shoes', 7],
      ]);
    });

    it('is an empty list for no data, and reports a failed answer or a category without an ID or name', () => {
      expect(load({ status: true, data: [] }).categories).toEqual([]);
      expect(load({ status: true, data: null }).categories).toEqual([]);
      expect(load({ status: 'FAILED', message: 'Access token is required' }).error).toEqual(
        new Error('Access token is required'),
      );
      expect(load({ status: true, data: [{ CATEGORY_NAME: 'No ID' }] }).error).toEqual(
        new Error('The category API returned a category without a valid ID or name.'),
      );
      expect(load({ status: true, data: { CATEGORY_ID: 1 } }).error).toEqual(
        new Error('The category API returned an invalid category list.'),
      );
    });
  });

  describe('insertCategory', () => {
    it('POSTs the documented body with the signed-in Admin\'s user ID as CREATED_BY', () => {
      signInAdmin();
      let message: unknown;
      service.insertCategory(FORM).subscribe((result) => (message = result));

      const request = http.expectOne('/api/category_management/insert');
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual({
        CATEGORY_NAME: 'Fashion items',
        PARENT_CATEGORY_ID: null,
        CATEGORY_IMAGE: null,
        DESCRIPTION: 'Fashion products and accessories',
        STATUS: 'Active',
        CREATED_BY: ADMIN_USER_ID,
      });
      request.flush({ status: true, message: 'Category inserted successfully' });
      expect(message).toBe('Category inserted successfully');
    });

    it('sends the parent ID and image key of a subcategory', () => {
      signInAdmin();
      service.insertCategory({ ...FORM, parentId: 7, image: 'categories/bags.png', status: 'Inactive' }).subscribe();
      const request = http.expectOne('/api/category_management/insert');
      expect(request.request.body).toMatchObject({
        PARENT_CATEGORY_ID: 7, CATEGORY_IMAGE: 'categories/bags.png', STATUS: 'Inactive',
      });
      request.flush({ status: true });
    });

    it('sends nothing without a signed-in user or a name', () => {
      const errors: unknown[] = [];
      service.insertCategory(FORM).subscribe({ error: (error: unknown) => errors.push(error) });
      signInAdmin();
      service.insertCategory({ ...FORM, name: '   ' }).subscribe({ error: (error: unknown) => errors.push(error) });

      expect(errors).toEqual([
        new Error('A valid signed-in Admin is required to add a category.'),
        new RangeError('Category name is required.'),
      ]);
      http.expectNone('/api/category_management/insert');
    });

    it('reports a 2xx response that says the insert failed', () => {
      signInAdmin();
      let error: unknown;
      service.insertCategory(FORM).subscribe({ error: (caught: unknown) => (error = caught) });
      http.expectOne('/api/category_management/insert').flush({ status: false, message: 'Category already exists' });
      expect(error).toEqual(new Error('Category already exists'));
    });
  });

  describe('updateCategory', () => {
    it('PUTs CATEGORY_ID with the fields and the signed-in Admin\'s user ID as UPDATED_BY', () => {
      signInAdmin();
      service.updateCategory(5, { ...FORM, parentId: 7 }).subscribe();

      const request = http.expectOne('/api/category_management/update');
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({
        CATEGORY_ID: 5,
        CATEGORY_NAME: 'Fashion items',
        PARENT_CATEGORY_ID: 7,
        CATEGORY_IMAGE: null,
        DESCRIPTION: 'Fashion products and accessories',
        STATUS: 'Active',
        UPDATED_BY: ADMIN_USER_ID,
      });
      request.flush({ status: true, message: 'Category updated successfully' });
    });

    it('never sends a category as its own parent', () => {
      signInAdmin();
      let error: unknown;
      service.updateCategory(5, { ...FORM, parentId: 5 }).subscribe({ error: (caught: unknown) => (error = caught) });
      expect(error).toEqual(new RangeError('A category cannot be its own parent.'));
      http.expectNone('/api/category_management/update');
    });
  });

  describe('deleteCategory', () => {
    it('sends DELETE with { CATEGORY_ID }', () => {
      let message: unknown;
      service.deleteCategory(5).subscribe((result) => (message = result));
      const request = http.expectOne('/api/category_management/delete');
      expect(request.request.method).toBe('DELETE');
      expect(request.request.body).toEqual({ CATEGORY_ID: 5 });
      request.flush({ status: true, message: 'Category deleted successfully' });
      expect(message).toBe('Category deleted successfully');
    });

    it('reads the reason the backend refuses a delete', () => {
      let error: unknown;
      service.deleteCategory(5).subscribe({ error: (caught: unknown) => (error = caught) });
      http.expectOne('/api/category_management/delete').flush(
        { status: false, message: 'Category is mapped to products' },
        { status: 409, statusText: 'Conflict' },
      );
      expect(service.getErrorMessage(error, 'The category could not be deleted.')).toBe('Category is mapped to products');
    });
  });

  it('makes the rest of the app read the categories again after each change, and only then', () => {
    signInAdmin();
    const catalog = TestBed.inject(ProductCatalogService);
    const loadCategories = (): void => {
      catalog.loadCategories().subscribe();
    };
    const categoryRequests = (): number =>
      http.match((request) => request.url.endsWith('/all_category/get')).map((request) =>
        request.flush({ status: 'SUCCESS', data: [{ CATEGORY_ID: 1, CATEGORY_NAME: 'Electronics' }] }),
      ).length;

    loadCategories();
    expect(categoryRequests()).toBe(1);
    // Cached: no new request.
    loadCategories();
    expect(categoryRequests()).toBe(0);

    // A failed change keeps the cache.
    service.deleteCategory(5).subscribe({ error: () => undefined });
    http.expectOne('/api/category_management/delete').flush({ message: 'No' }, { status: 409, statusText: 'Conflict' });
    loadCategories();
    expect(categoryRequests()).toBe(0);

    for (const change of [
      () => service.insertCategory(FORM),
      () => service.updateCategory(5, FORM),
      () => service.deleteCategory(5),
    ]) {
      change().subscribe();
      http.expectOne((request) => request.url.includes('/category_management/')).flush({ status: true });
      loadCategories();
      expect(categoryRequests()).toBe(1);
    }
  });
});
