// CHANGED (new): Admin Business Type Management API (business_type/get, insert, update, delete).
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '@core/services/auth.service';
import { BusinessType, BusinessTypeManagementService } from './business-type-management.service';

/** Not 1: the payloads must carry the signed-in Admin's own ID. */
const ADMIN_USER_ID = 3;
const LIST_URL = '/api/business_type/get?BUSINESS_TYPE_ID=-1';

function tokenWithClaims(claims: Record<string, unknown>): string {
  return `header.${btoa(JSON.stringify(claims)).replace(/=/g, '')}.signature`;
}

/** business_type/get's answer as the backend sends it (captured from the dev server). */
const API_RESPONSE = {
  STATUS: 'SUCCESS',
  MESSAGE: 'Business type details retrieved successfully',
  COUNT: 2,
  DATA: [
    {
      BUSINESS_TYPE_ID: 1, BUSINESS_TYPE_NAME: 'Wholesale', CREATED_BY: null, UPDATED_BY: 1,
      CREATED_DATE: '2026-10-30T09:23:58.000Z', UPDATED_DATE: '2026-12-01T05:06:55.000Z',
    },
    {
      BUSINESS_TYPE_ID: 2, BUSINESS_TYPE_NAME: 'Individual Business', CREATED_BY: null, UPDATED_BY: null,
      CREATED_DATE: '2026-10-30T09:23:58.000Z', UPDATED_DATE: '2026-10-30T09:23:58.000Z',
    },
  ],
};

describe('BusinessTypeManagementService', () => {
  let service: BusinessTypeManagementService;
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
    service = TestBed.inject(BusinessTypeManagementService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
  });

  describe('loadAll', () => {
    it('sends BUSINESS_TYPE_ID=-1 and maps the backend\'s { STATUS, DATA } answer', () => {
      let list: BusinessType[] | undefined;
      service.loadAll().subscribe((result) => (list = result));

      const request = http.expectOne(LIST_URL);
      expect(request.request.method).toBe('GET');
      request.flush(API_RESPONSE);

      expect(list).toEqual([
        { id: 1, name: 'Wholesale', createdAt: '2026-10-30T09:23:58.000Z', updatedAt: '2026-12-01T05:06:55.000Z' },
        {
          id: 2, name: 'Individual Business',
          createdAt: '2026-10-30T09:23:58.000Z', updatedAt: '2026-10-30T09:23:58.000Z',
        },
      ]);
    });

    it('trims names, keeps a business type listed twice once, and is an empty list for no data', () => {
      const results: unknown[] = [];
      service.loadAll().subscribe((value) => results.push(value));
      http.expectOne(LIST_URL).flush({
        STATUS: 'SUCCESS',
        DATA: [
          { BUSINESS_TYPE_ID: '4', BUSINESS_TYPE_NAME: ' Retail ' },
          { BUSINESS_TYPE_ID: 4, BUSINESS_TYPE_NAME: 'Retail' },
        ],
      });
      for (const data of [null, []]) {
        service.loadAll().subscribe((value) => results.push(value));
        http.expectOne(LIST_URL).flush({ STATUS: 'SUCCESS', COUNT: 0, DATA: data });
      }
      expect(results).toEqual([[{ id: 4, name: 'Retail', createdAt: null, updatedAt: null }], [], []]);
    });

    it('reports a failed read, an invalid list and an invalid row', () => {
      const errors: unknown[] = [];
      for (const body of [
        { STATUS: 'FAILED', MESSAGE: 'Business types are unavailable' },
        { STATUS: 'SUCCESS', DATA: 'Retail' },
        { STATUS: 'SUCCESS', DATA: [{ BUSINESS_TYPE_NAME: 'No ID' }] },
      ]) {
        service.loadAll().subscribe({ error: (error: unknown) => errors.push(error) });
        http.expectOne(LIST_URL).flush(body);
      }
      expect(errors).toEqual([
        new Error('Business types are unavailable'),
        new Error('The business type API returned an invalid business type list.'),
        new Error('The business type API returned a business type without a valid ID or name.'),
      ]);
    });
  });

  describe('loadBusinessType (GET by ID)', () => {
    it('sends BUSINESS_TYPE_ID=<id> and answers the business type, or null when the API does not have it', () => {
      const results: unknown[] = [];
      service.loadBusinessType(1).subscribe((value) => results.push(value));
      http.expectOne('/api/business_type/get?BUSINESS_TYPE_ID=1').flush({ ...API_RESPONSE, COUNT: 1, DATA: [API_RESPONSE.DATA[0]] });
      service.loadBusinessType(9).subscribe((value) => results.push(value));
      http.expectOne('/api/business_type/get?BUSINESS_TYPE_ID=9').flush({ STATUS: 'SUCCESS', COUNT: 0, DATA: [] });

      expect(results).toEqual([
        { id: 1, name: 'Wholesale', createdAt: '2026-10-30T09:23:58.000Z', updatedAt: '2026-12-01T05:06:55.000Z' },
        null,
      ]);

      let error: unknown;
      service.loadBusinessType(0).subscribe({ error: (value: unknown) => (error = value) });
      expect(error).toBeInstanceOf(RangeError);
    });
  });

  describe('insert / update / delete', () => {
    it('POSTs { BUSINESS_TYPE_NAME, CREATED_BY } with the signed-in Admin\'s user ID', () => {
      signInAdmin();
      let message = '';
      service.insertBusinessType('  Retail   Chain ').subscribe((value) => (message = value));

      const request = http.expectOne('/api/business_type/insert');
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual({ BUSINESS_TYPE_NAME: 'Retail Chain', CREATED_BY: ADMIN_USER_ID });
      request.flush({ STATUS: 'SUCCESS', MESSAGE: 'Business type inserted successfully' });
      expect(message).toBe('Business type inserted successfully');
    });

    it('PUTs { BUSINESS_TYPE_ID, BUSINESS_TYPE_NAME, UPDATED_BY } with the signed-in Admin\'s user ID', () => {
      signInAdmin();
      let message = '';
      service.updateBusinessType(1, 'Wholesale').subscribe((value) => (message = value));

      const request = http.expectOne('/api/business_type/update');
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({
        BUSINESS_TYPE_ID: 1, BUSINESS_TYPE_NAME: 'Wholesale', UPDATED_BY: ADMIN_USER_ID,
      });
      request.flush({ STATUS: 'SUCCESS' });
      expect(message).toBe('Business type updated successfully.');
    });

    it('DELETEs with { BUSINESS_TYPE_ID } as the body', () => {
      let message = '';
      service.deleteBusinessType(1).subscribe((value) => (message = value));

      const request = http.expectOne('/api/business_type/delete');
      expect(request.request.method).toBe('DELETE');
      expect(request.request.body).toEqual({ BUSINESS_TYPE_ID: 1 });
      request.flush({ STATUS: 'SUCCESS', MESSAGE: 'Business type deleted successfully' });
      expect(message).toBe('Business type deleted successfully');
    });

    it('sends nothing without a signed-in Admin, a name or a valid ID', () => {
      const errors: unknown[] = [];
      const capture = { error: (error: unknown) => errors.push(error) };
      service.insertBusinessType('Retail').subscribe(capture);
      service.updateBusinessType(1, 'Retail').subscribe(capture);
      signInAdmin();
      service.insertBusinessType('   ').subscribe(capture);
      service.updateBusinessType(0, 'Retail').subscribe(capture);
      service.updateBusinessType(1, ' ').subscribe(capture);
      service.deleteBusinessType(-1).subscribe(capture);

      expect(errors).toEqual([
        new Error('A valid signed-in Admin is required to add a business type.'),
        new Error('A valid signed-in Admin is required to update a business type.'),
        new RangeError('Business type name is required.'),
        new RangeError('Business type ID must be a positive safe integer.'),
        new RangeError('Business type name is required.'),
        new RangeError('Business type ID must be a positive safe integer.'),
      ]);
      http.expectNone(() => true);
    });

    it('reports a failure sent with a success HTTP status, and the API message of a failed request', () => {
      signInAdmin();
      let error: unknown;
      service.insertBusinessType('Retail').subscribe({ error: (value: unknown) => (error = value) });
      http.expectOne('/api/business_type/insert').flush({ STATUS: 'FAILED', MESSAGE: 'Business type already exists' });
      expect(error).toEqual(new Error('Business type already exists'));

      service.deleteBusinessType(1).subscribe({ error: (value: unknown) => (error = value) });
      http.expectOne('/api/business_type/delete').flush(
        { STATUS: 'FAILED', MESSAGE: 'Business type is used by sellers' },
        { status: 409, statusText: 'Conflict' },
      );
      expect(service.getErrorMessage(error)).toBe('Business type is used by sellers');

      service.updateBusinessType(1, 'Retail').subscribe({ error: (value: unknown) => (error = value) });
      http.expectOne('/api/business_type/update').flush(null, { status: 500, statusText: 'Server Error' });
      expect(service.getErrorMessage(error, 'The business type could not be updated.')).toBe(
        'The business type could not be updated. (HTTP 500)',
      );
    });
  });
});
