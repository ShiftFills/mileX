// CHANGED (new): Admin Brand Management API (the listing from adminbrand; brand_management/insert, update, delete).
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '@core/services/auth.service';
import { ProductCatalogService } from '@core/services/product-catalog.service';
import { Brand, BrandFormValue, BrandManagementService } from './brand-management.service';

const ADMIN_USER_ID = 3;
// CHANGED: the listing is adminbrand, the whole filtered list (it was brand_management/get with LIMIT and OFFSET).
const LIST_URL = '/api/adminbrand';
const listUrl = (categoryId: number, subCategoryId: number, status: string | number): string =>
  `${LIST_URL}?BRAND_ID=-1&CATEGORY_ID=${categoryId}&SUB_CATEGORY_ID=${subCategoryId}&STATUS=${status}`;

function tokenWithClaims(claims: Record<string, unknown>): string {
  return `header.${btoa(JSON.stringify(claims)).replace(/=/g, '')}.signature`;
}

const FORM: BrandFormValue = {
  name: '  Samsung ', description: ' Samsung electronics brand ', logo: 'brands/samsung.png', status: 'ACTIVE',
  categoryId: 3, subCategoryId: 2,
};

describe('BrandManagementService', () => {
  let service: BrandManagementService;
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
    service = TestBed.inject(BrandManagementService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
  });

  // CHANGED: GET adminbrand?BRAND_ID=-1&CATEGORY_ID=…&SUB_CATEGORY_ID=…&STATUS=…, one request for the whole list (it was
  // loadPage, a brand_management/get page with LIMIT / OFFSET; loadBrand, which read one brand for the search, is gone).
  describe('loadAll', () => {
    it('sends -1 for every brand, category, subcategory and status, without LIMIT or OFFSET, and maps the brands', () => {
      let brands: Brand[] | undefined;
      service.loadAll().subscribe((result) => (brands = result));

      const request = http.expectOne(listUrl(-1, -1, -1));
      expect(request.request.method).toBe('GET');
      expect(request.request.urlWithParams).toBe(listUrl(-1, -1, -1));
      request.flush({
        status: 'SUCCESS',
        data: [
          {
            BRAND_ID: 4, BRAND_NAME: ' Samsung ', BRAND_LOGO: 'brands/samsung.png', DESCRIPTION: 'Samsung electronics brand',
            STATUS: 'ACTIVE', CATEGORY_ID: 3, CATEGORY_NAME: 'Electronics', SUB_CATEGORY_ID: '2', SUB_CATEGORY_NAME: 'Mobiles',
            CREATED_AT: '2026-11-20T10:00:00.000Z',
          },
          { BRAND_ID: '5', BRAND_NAME: 'Acme', BRAND_LOGO: 'uploads/brands/acme.png', STATUS: 'INACTIVE', CATEGORY_ID: 8, SUB_CATEGORY_ID: 9 },
          { BRAND_ID: 6, BRAND_NAME: 'NoLogo', BRAND_LOGO: null, STATUS: 0 },
        ],
      });

      expect(brands).toEqual([
        {
          id: 4, name: 'Samsung', description: 'Samsung electronics brand', logo: 'brands/samsung.png',
          imageKey: 'brands/samsung.png', status: 'ACTIVE', categoryId: 3, categoryName: 'Electronics', subCategoryId: 2,
          subCategoryName: 'Mobiles', createdAt: '2026-11-20T10:00:00.000Z', updatedAt: null,
        },
        {
          id: 5, name: 'Acme', description: '', logo: 'uploads/brands/acme.png', imagePath: 'uploads/brands/acme.png',
          status: 'INACTIVE', categoryId: 8, categoryName: null, subCategoryId: 9, subCategoryName: null, createdAt: null,
          updatedAt: null,
        },
        {
          id: 6, name: 'NoLogo', description: '', logo: null, status: 'INACTIVE', categoryId: null, categoryName: null,
          subCategoryId: null, subCategoryName: null, createdAt: null, updatedAt: null,
        },
      ]);
    });

    it('sends the selected category, subcategory and status, and keeps a brand listed twice once', () => {
      let brands: Brand[] | undefined;
      service.loadAll({ categoryId: 3, subCategoryId: 2, status: 'INACTIVE' }).subscribe((result) => (brands = result));
      http.expectOne(listUrl(3, 2, 'INACTIVE')).flush({
        status: true,
        data: [
          { BRAND_ID: 7, BRAND_NAME: 'Dell', STATUS: 'INACTIVE', CATEGORY_ID: 3, SUB_CATEGORY_ID: 2 },
          { BRAND_ID: 7, BRAND_NAME: 'Dell', STATUS: 'INACTIVE', CATEGORY_ID: 3, SUB_CATEGORY_ID: 2 },
        ],
      });
      expect(brands?.map((brand) => brand.id)).toEqual([7]);
    });

    it('is an empty list for no data, and reports a failed read, an invalid list and invalid IDs (without a request)', () => {
      const results: unknown[] = [];
      const capture = { next: (value: unknown) => results.push(value), error: (error: unknown) => results.push(error) };
      for (const body of [
        { status: 'SUCCESS', data: [] },
        { status: 'SUCCESS', data: null },
        { status: 'FAILED', message: 'Access token is required' },
        { status: 'SUCCESS', data: { BRAND_ID: 4 } },
      ]) {
        service.loadAll().subscribe(capture);
        http.expectOne(listUrl(-1, -1, -1)).flush(body);
      }
      expect(results).toEqual([
        [], [], new Error('Access token is required'), new Error('The brand API returned an invalid brand list.'),
      ]);

      for (const query of [{ categoryId: 0 }, { subCategoryId: -2 }]) {
        let rangeError: unknown;
        service.loadAll(query).subscribe({ error: (value: unknown) => (rangeError = value) });
        expect(rangeError).toBeInstanceOf(RangeError);
      }
      http.expectNone(() => true);
    });
  });

  describe('insert / update / delete', () => {
    it('POSTs the documented insert body with the signed-in Admin as CREATED_BY, and refreshes the brand lookups', () => {
      signInAdmin();
      const invalidate = vi.spyOn(TestBed.inject(ProductCatalogService), 'invalidateBrandLookups');
      let message: string | undefined;
      service.insertBrand(FORM).subscribe((result) => (message = result));

      const request = http.expectOne('/api/brand_management/insert');
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual({
        BRAND_NAME: 'Samsung', BRAND_LOGO: 'brands/samsung.png', DESCRIPTION: 'Samsung electronics brand',
        STATUS: 'ACTIVE', CATEGORY_ID: 3, SUB_CATEGORY_ID: 2, CREATED_BY: ADMIN_USER_ID,
      });
      request.flush({ status: 'SUCCESS', message: 'Brand inserted successfully' });

      expect(message).toBe('Brand inserted successfully');
      expect(invalidate).toHaveBeenCalledTimes(1);
    });

    it('PUTs the documented update body with BRAND_ID and the signed-in Admin as UPDATED_BY', () => {
      signInAdmin();
      let message: string | undefined;
      service.updateBrand(4, { ...FORM, name: 'Samsung Electronics', logo: null, status: 'INACTIVE' })
        .subscribe((result) => (message = result));

      const request = http.expectOne('/api/brand_management/update');
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({
        BRAND_ID: 4, BRAND_NAME: 'Samsung Electronics', BRAND_LOGO: null, DESCRIPTION: 'Samsung electronics brand',
        STATUS: 'INACTIVE', CATEGORY_ID: 3, SUB_CATEGORY_ID: 2, UPDATED_BY: ADMIN_USER_ID,
      });
      request.flush({ status: true });
      expect(message).toBe('Brand updated successfully.');
    });

    it('DELETEs with the brand, category and subcategory IDs as the body', () => {
      const invalidate = vi.spyOn(TestBed.inject(ProductCatalogService), 'invalidateBrandLookups');
      let message: string | undefined;
      service.deleteBrand({ id: 4, categoryId: 3, subCategoryId: 2 }).subscribe((result) => (message = result));

      const request = http.expectOne('/api/brand_management/delete');
      expect(request.request.method).toBe('DELETE');
      expect(request.request.body).toEqual({ BRAND_ID: 4, CATEGORY_ID: 3, SUB_CATEGORY_ID: 2 });
      request.flush({ status: 'SUCCESS', message: 'Brand deleted' });
      expect(message).toBe('Brand deleted');
      expect(invalidate).toHaveBeenCalledTimes(1);
    });

    it('fails without a request when nobody is signed in, or the form misses its name or subcategory', () => {
      const errors: unknown[] = [];
      const collect = { error: (error: unknown) => errors.push(error) };
      service.insertBrand(FORM).subscribe(collect);
      signInAdmin();
      service.insertBrand({ ...FORM, name: '   ' }).subscribe(collect);
      service.updateBrand(4, { ...FORM, subCategoryId: 0 }).subscribe(collect);
      service.updateBrand(0, FORM).subscribe(collect);
      service.deleteBrand({ id: -1, categoryId: 3, subCategoryId: 2 }).subscribe(collect);

      expect(errors.map((error) => (error as Error).message)).toEqual([
        'A valid signed-in Admin is required to add a brand.',
        'Brand name is required.',
        'Subcategory must be a positive whole number.',
        'Brand ID must be a positive safe integer.',
        'Brand ID must be a positive safe integer.',
      ]);
      http.expectNone(() => true);
    });

    it('reports a failure the API sends with a success HTTP status, and leaves the brand lookups cached', () => {
      signInAdmin();
      const invalidate = vi.spyOn(TestBed.inject(ProductCatalogService), 'invalidateBrandLookups');
      let error: unknown;
      service.insertBrand(FORM).subscribe({ error: (value: unknown) => (error = value) });
      http.expectOne('/api/brand_management/insert').flush({ status: 'FAILED', message: 'Brand already exists' });

      expect((error as Error).message).toBe('Brand already exists');
      expect(invalidate).not.toHaveBeenCalled();
    });
  });

  it('turns HTTP errors into readable messages', () => {
    let error: unknown;
    service.deleteBrand({ id: 4, categoryId: 3, subCategoryId: 2 }).subscribe({ error: (value: unknown) => (error = value) });
    http.expectOne('/api/brand_management/delete').flush(
      { status: 'FAILED', message: 'Brand is mapped to products' },
      { status: 409, statusText: 'Conflict' },
    );
    expect(service.getErrorMessage(error)).toBe('Brand is mapped to products');

    service.loadAll().subscribe({ error: (value: unknown) => (error = value) });
    http.expectOne(listUrl(-1, -1, -1)).flush('', { status: 500, statusText: 'Server Error' });
    expect(service.getErrorMessage(error, 'Brands could not be loaded.')).toBe('Brands could not be loaded. (HTTP 500)');
  });
});
