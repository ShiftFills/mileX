// CHANGED (new): Admin Size Management API (sizes/get, insert, update, delete).
import { HttpErrorResponse, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { authInterceptor } from '@core/interceptors/auth.interceptor';
import { errorInterceptor } from '@core/interceptors/error.interceptor';
import { AuthService } from '@core/services/auth.service';
import { ProductVariantService } from './product-variant.service';
import { Size, SizeManagementService } from './size-management.service';

const LIST_URL = '/api/sizes/get?SIZE_ID=-1';
const VARIANT_LOOKUP_URL = '/api/sizes/get?SIZE_ID=-1&LIMIT=10&OFFSET=0';

describe('SizeManagementService', () => {
  let service: SizeManagementService;
  let http: HttpTestingController;
  let invalidate: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    // CHANGED: with the app's interceptors, as in the app (loadActiveSizes goes around them).
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor, errorInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    });
    service = TestBed.inject(SizeManagementService);
    http = TestBed.inject(HttpTestingController);
    invalidate = vi.spyOn(TestBed.inject(ProductVariantService), 'invalidateLookup');
  });

  afterEach(() => http.verify());

  describe('loadAll', () => {
    it('sends SIZE_ID=-1 and maps the sizes (a size listed twice is kept once)', () => {
      let list: Size[] | undefined;
      service.loadAll().subscribe((result) => (list = result));

      const request = http.expectOne(LIST_URL);
      expect(request.request.method).toBe('GET');
      request.flush({
        status: 'SUCCESS',
        data: [
          { SIZE_ID: 1, SIZE_NAME: ' XL ', CREATED_AT: '2026-11-20T10:00:00.000Z' },
          { SIZE_ID: '2', SIZE_NAME: 32 },
          { SIZE_ID: 1, SIZE_NAME: 'XL' },
        ],
      });

      // CHANGED: with active (sizes/get sends no status, so every size is active).
      expect(list).toEqual([
        { id: 1, name: 'XL', createdAt: '2026-11-20T10:00:00.000Z', updatedAt: null, active: true },
        // A numeric size (e.g. a waist size) is kept as its text.
        { id: 2, name: '32', createdAt: null, updatedAt: null, active: true },
      ]);
    });

    it('is an empty list for no data, and reports a failed read, an invalid list and an invalid row', () => {
      const results: unknown[] = [];
      const capture = { next: (value: unknown) => results.push(value), error: (error: unknown) => results.push(error) };
      for (const body of [
        { status: 'SUCCESS', data: null },
        { status: 'SUCCESS', data: [] },
        { status: 'FAILED', message: 'Access token is required' },
        { status: 'SUCCESS', data: 'XL' },
        { status: 'SUCCESS', data: [{ SIZE_NAME: 'No ID' }] },
      ]) {
        service.loadAll().subscribe(capture);
        http.expectOne(LIST_URL).flush(body);
      }
      expect(results).toEqual([
        [],
        [],
        new Error('Access token is required'),
        new Error('The size API returned an invalid size list.'),
        new Error('The size API returned a size without a valid ID or name.'),
      ]);
    });
  });

  // CHANGED (new): the storefront Product View's sizes.
  describe('loadActiveSizes', () => {
    const CUSTOMER_TOKEN = `header.${btoa(JSON.stringify({ USER_ID: 3, CUSTOMER_ID: 4 })).replace(/=/g, '')}.signature`;
    const signIn = (): void =>
      TestBed.inject(AuthService).setSession(
        { id: '3', email: '', firstName: 'customer', lastName: '', userType: 'CUSTOMER' },
        CUSTOMER_TOKEN,
      );
    // The session is kept in localStorage: each test starts (and ends) signed out.
    beforeEach(() => TestBed.inject(AuthService).clearSession());
    afterEach(() => TestBed.inject(AuthService).clearSession());

    it('reads the same sizes/get?SIZE_ID=-1 with the customer\'s own token and keeps only active sizes', () => {
      signIn();
      let sizes: Size[] | undefined;
      service.loadActiveSizes().subscribe((result) => (sizes = result));

      const request = http.expectOne(LIST_URL);
      expect(request.request.method).toBe('GET');
      expect(request.request.headers.get('Authorization')).toBe(`Bearer ${CUSTOMER_TOKEN}`);
      request.flush({
        status: 'SUCCESS',
        data: [
          { SIZE_ID: 1, SIZE_NAME: 'S' },
          { SIZE_ID: 2, SIZE_NAME: 'M', STATUS: 'ACTIVE' },
          { SIZE_ID: 3, SIZE_NAME: 'L', STATUS: 'INACTIVE' },
          { SIZE_ID: 4, SIZE_NAME: 'XL', IS_ACTIVE: 0 },
          { SIZE_ID: 5, SIZE_NAME: 'XXL', STATUS: 'NO' },
          { SIZE_ID: 6, SIZE_NAME: 'XS', IS_ACTIVE: 1 },
        ],
      });

      // In the API's order; no status means active (sizes/get sends none today).
      expect(sizes?.map(({ id, name }) => [id, name])).toEqual([[1, 'S'], [2, 'M'], [6, 'XS']]);
    });

    it('reads fresh each time (a size added in Admin shows on the next read)', () => {
      const names: string[][] = [];
      service.loadActiveSizes().subscribe((sizes) => names.push(sizes.map(({ name }) => name)));
      http.expectOne(LIST_URL).flush({ status: 'SUCCESS', data: [{ SIZE_ID: 1, SIZE_NAME: 'S' }] });
      service.loadActiveSizes().subscribe((sizes) => names.push(sizes.map(({ name }) => name)));
      http.expectOne(LIST_URL).flush({ status: 'SUCCESS', data: [{ SIZE_ID: 1, SIZE_NAME: 'S' }, { SIZE_ID: 7, SIZE_NAME: '3XL' }] });

      expect(names).toEqual([['S'], ['S', '3XL']]);
    });

    it('sends no token for a guest, and gives a refusal back as it is, without ending a customer\'s session', () => {
      const errors: unknown[] = [];
      service.loadActiveSizes().subscribe({ error: (error: unknown) => errors.push(error) });
      const guest = http.expectOne(LIST_URL);
      expect(guest.request.headers.has('Authorization')).toBe(false);
      guest.flush({ status: 'FAILED', message: 'Access token is required' }, { status: 401, statusText: 'Unauthorized' });

      signIn();
      service.loadActiveSizes().subscribe({ error: (error: unknown) => errors.push(error) });
      http.expectOne(LIST_URL).flush({ status: 'FAILED', message: 'Access denied' }, { status: 401, statusText: 'Unauthorized' });

      expect(errors.map((error) => (error as HttpErrorResponse).status)).toEqual([401, 401]);
      // No token refresh was tried, and the customer is still signed in.
      http.expectNone((request) => request.url.includes('refresh'));
      expect(TestBed.inject(AuthService).isAuthenticated()).toBe(true);
    });
  });

  describe('loadSize (GET by ID)', () => {
    it('sends SIZE_ID=<id> and answers the size, whether DATA is a list or one record', () => {
      const results: unknown[] = [];
      service.loadSize(1).subscribe((size) => results.push(size));
      http.expectOne('/api/sizes/get?SIZE_ID=1').flush({ status: 'SUCCESS', data: [{ SIZE_ID: 1, SIZE_NAME: 'XL' }] });
      service.loadSize(2).subscribe((size) => results.push(size));
      http.expectOne('/api/sizes/get?SIZE_ID=2').flush({ status: 'SUCCESS', data: { SIZE_ID: 2, SIZE_NAME: 'M' } });

      expect(results).toEqual([
        { id: 1, name: 'XL', createdAt: null, updatedAt: null, active: true },
        { id: 2, name: 'M', createdAt: null, updatedAt: null, active: true },
      ]);
    });

    it('is null when the API does not have the size, and sends nothing for an invalid ID', () => {
      const results: unknown[] = [];
      service.loadSize(5).subscribe((size) => results.push(size));
      http.expectOne('/api/sizes/get?SIZE_ID=5').flush({ status: 'SUCCESS', data: [] });
      // An API that ignores the ID and answers every size: only the asked-for one counts.
      service.loadSize(5).subscribe((size) => results.push(size));
      http.expectOne('/api/sizes/get?SIZE_ID=5').flush({ status: 'SUCCESS', data: [{ SIZE_ID: 1, SIZE_NAME: 'XL' }] });
      expect(results).toEqual([null, null]);

      let error: unknown;
      service.loadSize(0).subscribe({ error: (value: unknown) => (error = value) });
      expect(error).toBeInstanceOf(RangeError);
    });
  });

  describe('insert / update / delete', () => {
    it('POSTs { SIZE_NAME } (trimmed, single spaces) and refreshes the variant form\'s sizes', () => {
      let message = '';
      service.insertSize('  XL ').subscribe((value) => (message = value));

      const request = http.expectOne('/api/sizes/insert');
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual({ SIZE_NAME: 'XL' });
      expect(invalidate).not.toHaveBeenCalled();
      request.flush({ status: 'SUCCESS', message: 'Size inserted successfully' });

      expect(message).toBe('Size inserted successfully');
      expect(invalidate).toHaveBeenCalledExactlyOnceWith('sizes');

      service.insertSize(' Free   Size ').subscribe();
      expect(http.expectOne('/api/sizes/insert').request.body).toEqual({ SIZE_NAME: 'Free Size' });
    });

    it('PUTs { SIZE_ID, SIZE_NAME }', () => {
      let message = '';
      service.updateSize(1, 'XXL').subscribe((value) => (message = value));

      const request = http.expectOne('/api/sizes/update');
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({ SIZE_ID: 1, SIZE_NAME: 'XXL' });
      request.flush({ status: 'SUCCESS' });
      expect(message).toBe('Size updated successfully.');
      expect(invalidate).toHaveBeenCalledExactlyOnceWith('sizes');
    });

    it('DELETEs with { SIZE_ID } as the body', () => {
      let message = '';
      service.deleteSize(1).subscribe((value) => (message = value));

      const request = http.expectOne('/api/sizes/delete');
      expect(request.request.method).toBe('DELETE');
      expect(request.request.body).toEqual({ SIZE_ID: 1 });
      request.flush({ status: 'SUCCESS', message: 'Size deleted successfully' });
      expect(message).toBe('Size deleted successfully');
      expect(invalidate).toHaveBeenCalledExactlyOnceWith('sizes');
    });

    it('sends nothing without a name or a valid ID', () => {
      const errors: unknown[] = [];
      const capture = { error: (error: unknown) => errors.push(error) };
      service.insertSize('   ').subscribe(capture);
      service.updateSize(0, 'XL').subscribe(capture);
      service.updateSize(1, ' ').subscribe(capture);
      service.deleteSize(-1).subscribe(capture);

      expect(errors).toEqual([
        new RangeError('Size name is required.'),
        new RangeError('Size ID must be a positive safe integer.'),
        new RangeError('Size name is required.'),
        new RangeError('Size ID must be a positive safe integer.'),
      ]);
      http.expectNone(() => true);
      expect(invalidate).not.toHaveBeenCalled();
    });

    it('reports a failure sent with a success HTTP status, and the API message of a failed request', () => {
      let error: unknown;
      service.insertSize('XL').subscribe({ error: (value: unknown) => (error = value) });
      http.expectOne('/api/sizes/insert').flush({ status: 'FAILED', message: 'Size already exists' });
      expect(error).toEqual(new Error('Size already exists'));

      service.deleteSize(1).subscribe({ error: (value: unknown) => (error = value) });
      http.expectOne('/api/sizes/delete').flush(
        { status: 'FAILED', message: 'Size is used by product variants' },
        { status: 409, statusText: 'Conflict' },
      );
      expect(service.getErrorMessage(error)).toBe('Size is used by product variants');

      service.updateSize(1, 'XXL').subscribe({ error: (value: unknown) => (error = value) });
      http.expectOne('/api/sizes/update').flush(null, { status: 500, statusText: 'Server Error' });
      expect(service.getErrorMessage(error, 'The size could not be updated.')).toBe(
        'The size could not be updated. (HTTP 500)',
      );
      expect(invalidate).not.toHaveBeenCalled();
    });

    it('makes the Variants screen read the sizes again after a change', () => {
      // (The spy calls the real invalidateLookup.)
      const variants = TestBed.inject(ProductVariantService);
      variants.loadLookup('sizes').subscribe();
      http.expectOne(VARIANT_LOOKUP_URL).flush({ status: 'SUCCESS', data: [{ SIZE_ID: 1, SIZE_NAME: 'M' }] });
      // Cached: no second request.
      variants.loadLookup('sizes').subscribe();
      http.expectNone(VARIANT_LOOKUP_URL);

      service.insertSize('XL').subscribe();
      http.expectOne('/api/sizes/insert').flush({ status: 'SUCCESS' });

      let options: unknown;
      variants.loadLookup('sizes').subscribe((value) => (options = value));
      http.expectOne(VARIANT_LOOKUP_URL).flush({
        status: 'SUCCESS',
        data: [{ SIZE_ID: 1, SIZE_NAME: 'M' }, { SIZE_ID: 2, SIZE_NAME: 'XL' }],
      });
      expect(options).toEqual([{ id: '1', name: 'M' }, { id: '2', name: 'XL' }]);
    });
  });
});
