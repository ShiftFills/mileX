// CHANGED (new): Admin Subcategory Management API (adminsubcat; sub_category/insert, update, delete).
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '@core/services/auth.service';
import { ProductCatalogService } from '@core/services/product-catalog.service';
import { Subcategory, SubcategoryFormValue, SubcategoryManagementService } from './subcategory-management.service';

const ADMIN_USER_ID = 3;
const listUrl = (categoryId: number, status: string | number): string =>
  `/api/adminsubcat?CATEGORY_ID=${categoryId}&SUB_CATEGORY_ID=-1&STATUS=${status}`;

function tokenWithClaims(claims: Record<string, unknown>): string {
  return `header.${btoa(JSON.stringify(claims)).replace(/=/g, '')}.signature`;
}

const FORM: SubcategoryFormValue = { name: '  Android   Smartphones ', categoryId: 1, status: 'Active' };

describe('SubcategoryManagementService', () => {
  let service: SubcategoryManagementService;
  let http: HttpTestingController;
  let invalidate: ReturnType<typeof vi.spyOn>;

  function signInAdmin(): void {
    TestBed.inject(AuthService).setSession(
      { id: String(ADMIN_USER_ID), email: '', firstName: 'admin', lastName: '', userType: 'ADMIN' },
      tokenWithClaims({ USER_ID: ADMIN_USER_ID, ADMIN_ID: 1 }),
    );
  }

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(SubcategoryManagementService);
    http = TestBed.inject(HttpTestingController);
    invalidate = vi.spyOn(TestBed.inject(ProductCatalogService), 'invalidateCategoryLookups');
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
  });

  describe('loadAll', () => {
    // CHANGED: STATUS=-1 (every status) by default (it was ACTIVE).
    it('sends CATEGORY_ID=-1, SUB_CATEGORY_ID=-1 and STATUS=-1 by default, and maps the subcategories', () => {
      let list: Subcategory[] | undefined;
      service.loadAll().subscribe((result) => (list = result));

      const request = http.expectOne(listUrl(-1, -1));
      expect(request.request.method).toBe('GET');
      request.flush({
        status: 'SUCCESS',
        data: [
          {
            SUB_CATEGORY_ID: 1, SUB_CATEGORY_NAME: ' Smartphones ', CATEGORY_ID: 1, CATEGORY_NAME: 'Electronics',
            STATUS: 'YES', CREATED_AT: '2026-11-20T10:00:00.000Z',
          },
          { SUB_CATEGORY_ID: '2', SUB_CATEGORY_NAME: 'Laptops', CATEGORY_ID: '1', STATUS: 'NO' },
          { SUB_CATEGORY_ID: 3, SUB_CATEGORY_NAME: 'Sofas', CATEGORY_ID: 8, STATUS: 'INACTIVE' },
          { SUB_CATEGORY_ID: 4, SUB_CATEGORY_NAME: 'Mugs', CATEGORY_ID: 9 },
          { SUB_CATEGORY_ID: 1, SUB_CATEGORY_NAME: 'Smartphones', CATEGORY_ID: 1, STATUS: 'YES' },
          // CHANGED (new): STATUS as saved now (YES / NO above: as saved before).
          { SUB_CATEGORY_ID: 5, SUB_CATEGORY_NAME: 'Chairs', CATEGORY_ID: 8, STATUS: 'ACTIVE' },
        ],
      });

      expect(list).toEqual([
        {
          id: 1, name: 'Smartphones', categoryId: 1, categoryName: 'Electronics', status: 'Active',
          createdAt: '2026-11-20T10:00:00.000Z', updatedAt: null,
        },
        { id: 2, name: 'Laptops', categoryId: 1, categoryName: null, status: 'Inactive', createdAt: null, updatedAt: null },
        { id: 3, name: 'Sofas', categoryId: 8, categoryName: null, status: 'Inactive', createdAt: null, updatedAt: null },
        // Without a STATUS a subcategory counts as active; a subcategory listed twice is kept once.
        { id: 4, name: 'Mugs', categoryId: 9, categoryName: null, status: 'Active', createdAt: null, updatedAt: null },
        { id: 5, name: 'Chairs', categoryId: 8, categoryName: null, status: 'Active', createdAt: null, updatedAt: null },
      ]);
    });

    it('sends the selected category and status (ACTIVE / INACTIVE), and -1 for no status', () => {
      service.loadAll({ categoryId: 8, status: 'INACTIVE' }).subscribe();
      http.expectOne(listUrl(8, 'INACTIVE')).flush({ status: 'SUCCESS', data: [] });
      service.loadAll({ status: 'ACTIVE' }).subscribe();
      http.expectOne(listUrl(-1, 'ACTIVE')).flush({ status: 'SUCCESS', data: [] });
      service.loadAll({ categoryId: 8, status: null }).subscribe();
      http.expectOne(listUrl(8, -1)).flush({ status: 'SUCCESS', data: [] });
    });

    it('is an empty list for no data, and reports a failed read, an invalid list or row, and an invalid category', () => {
      const results: unknown[] = [];
      const capture = { next: (value: unknown) => results.push(value), error: (error: unknown) => results.push(error) };
      for (const body of [
        { status: 'SUCCESS', data: null },
        { status: 'FAILED', message: 'Access token is required' },
        { status: 'SUCCESS', data: { SUB_CATEGORY_ID: 1 } },
        { status: 'SUCCESS', data: [{ SUB_CATEGORY_NAME: 'No ID' }] },
      ]) {
        service.loadAll().subscribe(capture);
        http.expectOne(listUrl(-1, -1)).flush(body);
      }
      expect(results).toEqual([
        [],
        new Error('Access token is required'),
        new Error('The subcategory API returned an invalid subcategory list.'),
        new Error('The subcategory API returned a subcategory without a valid ID or name.'),
      ]);

      let rangeError: unknown;
      service.loadAll({ categoryId: 0 }).subscribe({ error: (error: unknown) => (rangeError = error) });
      expect(rangeError).toBeInstanceOf(RangeError);
    });
  });

  describe('insert / update / delete', () => {
    // CHANGED: STATUS ACTIVE (it was YES).
    it('POSTs the documented insert body (STATUS ACTIVE, the signed-in Admin as CREATED_BY), then refreshes the lookups', () => {
      signInAdmin();
      let message = '';
      service.insertSubcategory(FORM).subscribe((value) => (message = value));

      const request = http.expectOne('/api/sub_category/insert');
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual({
        SUB_CATEGORY_NAME: 'Android Smartphones', CATEGORY_ID: 1, STATUS: 'ACTIVE', CREATED_BY: ADMIN_USER_ID,
      });
      expect(invalidate).not.toHaveBeenCalled();
      request.flush({ status: 'SUCCESS', message: 'Sub category inserted successfully' });

      expect(message).toBe('Sub category inserted successfully');
      expect(invalidate).toHaveBeenCalledOnce();
    });

    // CHANGED: STATUS INACTIVE / ACTIVE (it was NO / YES).
    it('PUTs the documented update body with SUB_CATEGORY_ID and UPDATED_BY; STATUS INACTIVE or ACTIVE', () => {
      signInAdmin();
      service.updateSubcategory(1, { ...FORM, status: 'Inactive' }).subscribe();

      const request = http.expectOne('/api/sub_category/update');
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({
        SUB_CATEGORY_ID: 1, CATEGORY_ID: 1, SUB_CATEGORY_NAME: 'Android Smartphones', STATUS: 'INACTIVE',
        UPDATED_BY: ADMIN_USER_ID,
      });
      request.flush({ status: 'SUCCESS' });
      expect(invalidate).toHaveBeenCalledOnce();

      service.updateSubcategory(1, FORM).subscribe();
      const active = http.expectOne('/api/sub_category/update');
      expect(active.request.body).toMatchObject({ STATUS: 'ACTIVE' });
      active.flush({ status: 'SUCCESS' });
    });

    it('DELETEs with { SUB_CATEGORY_ID, CATEGORY_ID } as the body', () => {
      let message = '';
      service.deleteSubcategory({ id: 1, categoryId: 1 }).subscribe((value) => (message = value));

      const request = http.expectOne('/api/sub_category/delete');
      expect(request.request.method).toBe('DELETE');
      expect(request.request.body).toEqual({ SUB_CATEGORY_ID: 1, CATEGORY_ID: 1 });
      request.flush({ status: 'SUCCESS' });
      expect(message).toBe('Subcategory deleted successfully.');
    });

    it('sends nothing without a signed-in Admin, a name, a category or valid IDs', () => {
      const errors: unknown[] = [];
      const capture = { error: (error: unknown) => errors.push(error) };
      service.insertSubcategory(FORM).subscribe(capture);
      signInAdmin();
      service.insertSubcategory({ ...FORM, name: '  ' }).subscribe(capture);
      service.insertSubcategory({ ...FORM, categoryId: 0 }).subscribe(capture);
      service.updateSubcategory(0, FORM).subscribe(capture);
      service.deleteSubcategory({ id: 1, categoryId: null }).subscribe(capture);

      expect(errors).toEqual([
        new Error('A valid signed-in Admin is required to add a subcategory.'),
        new RangeError('Subcategory name is required.'),
        new RangeError('Category must be a positive whole number.'),
        new RangeError('Subcategory ID must be a positive safe integer.'),
        new RangeError('Subcategory and category IDs must be positive safe integers.'),
      ]);
      http.expectNone(() => true);
      expect(invalidate).not.toHaveBeenCalled();
    });

    it('reports a failure sent with a success HTTP status, and the API message of a failed request', () => {
      signInAdmin();
      let error: unknown;
      service.insertSubcategory(FORM).subscribe({ error: (value: unknown) => (error = value) });
      http.expectOne('/api/sub_category/insert').flush({ status: 'FAILED', message: 'Sub category already exists' });
      expect(error).toEqual(new Error('Sub category already exists'));

      service.deleteSubcategory({ id: 1, categoryId: 1 }).subscribe({ error: (value: unknown) => (error = value) });
      http.expectOne('/api/sub_category/delete').flush(
        { status: 'FAILED', message: 'Sub category is mapped to brands' },
        { status: 409, statusText: 'Conflict' },
      );
      expect(service.getErrorMessage(error)).toBe('Sub category is mapped to brands');
      expect(invalidate).not.toHaveBeenCalled();
    });
  });
});
