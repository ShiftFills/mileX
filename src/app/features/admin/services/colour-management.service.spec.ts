// CHANGED (new): Admin Colour Management API (colours/get, insert, update, delete).
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Colour, ColourManagementService } from './colour-management.service';
import { ProductVariantService } from './product-variant.service';

const LIST_URL = '/api/colours/get?COLOUR_ID=-1';
const VARIANT_LOOKUP_URL = '/api/colours/get?COLOUR_ID=-1&LIMIT=10&OFFSET=0';

describe('ColourManagementService', () => {
  let service: ColourManagementService;
  let http: HttpTestingController;
  let invalidate: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(ColourManagementService);
    http = TestBed.inject(HttpTestingController);
    invalidate = vi.spyOn(TestBed.inject(ProductVariantService), 'invalidateLookup');
  });

  afterEach(() => http.verify());

  describe('loadAll', () => {
    it('sends COLOUR_ID=-1 and maps the colours (a colour listed twice is kept once)', () => {
      let list: Colour[] | undefined;
      service.loadAll().subscribe((result) => (list = result));

      const request = http.expectOne(LIST_URL);
      expect(request.request.method).toBe('GET');
      request.flush({
        status: 'SUCCESS',
        data: [
          { COLOUR_ID: 1, COLOUR_NAME: ' Red ', CREATED_AT: '2026-11-20T10:00:00.000Z' },
          { COLOUR_ID: '2', COLOUR_NAME: 'Navy Blue' },
          { COLOUR_ID: 1, COLOUR_NAME: 'Red' },
        ],
      });

      expect(list).toEqual([
        { id: 1, name: 'Red', createdAt: '2026-11-20T10:00:00.000Z', updatedAt: null },
        { id: 2, name: 'Navy Blue', createdAt: null, updatedAt: null },
      ]);
    });

    it('is an empty list for no data, and reports a failed read, an invalid list and an invalid row', () => {
      const results: unknown[] = [];
      const capture = { next: (value: unknown) => results.push(value), error: (error: unknown) => results.push(error) };
      for (const body of [
        { status: 'SUCCESS', data: null },
        { status: 'SUCCESS', data: [] },
        { status: 'FAILED', message: 'Access token is required' },
        { status: 'SUCCESS', data: 'Red' },
        { status: 'SUCCESS', data: [{ COLOUR_NAME: 'No ID' }] },
      ]) {
        service.loadAll().subscribe(capture);
        http.expectOne(LIST_URL).flush(body);
      }
      expect(results).toEqual([
        [],
        [],
        new Error('Access token is required'),
        new Error('The colour API returned an invalid colour list.'),
        new Error('The colour API returned a colour without a valid ID or name.'),
      ]);
    });
  });

  describe('loadColour (GET by ID)', () => {
    it('sends COLOUR_ID=<id> and answers the colour, whether DATA is a list or one record', () => {
      const results: unknown[] = [];
      service.loadColour(1).subscribe((colour) => results.push(colour));
      http.expectOne('/api/colours/get?COLOUR_ID=1').flush({ status: 'SUCCESS', data: [{ COLOUR_ID: 1, COLOUR_NAME: 'Red' }] });
      service.loadColour(2).subscribe((colour) => results.push(colour));
      http.expectOne('/api/colours/get?COLOUR_ID=2').flush({ status: 'SUCCESS', data: { COLOUR_ID: 2, COLOUR_NAME: 'Blue' } });

      expect(results).toEqual([
        { id: 1, name: 'Red', createdAt: null, updatedAt: null },
        { id: 2, name: 'Blue', createdAt: null, updatedAt: null },
      ]);
    });

    it('is null when the API does not have the colour, and sends nothing for an invalid ID', () => {
      const results: unknown[] = [];
      service.loadColour(5).subscribe((colour) => results.push(colour));
      http.expectOne('/api/colours/get?COLOUR_ID=5').flush({ status: 'SUCCESS', data: [] });
      // An API that ignores the ID and answers every colour: only the asked-for one counts.
      service.loadColour(5).subscribe((colour) => results.push(colour));
      http.expectOne('/api/colours/get?COLOUR_ID=5').flush({ status: 'SUCCESS', data: [{ COLOUR_ID: 1, COLOUR_NAME: 'Red' }] });
      expect(results).toEqual([null, null]);

      let error: unknown;
      service.loadColour(0).subscribe({ error: (value: unknown) => (error = value) });
      expect(error).toBeInstanceOf(RangeError);
    });
  });

  describe('insert / update / delete', () => {
    it('POSTs { COLOUR_NAME } (trimmed, single spaces) and refreshes the variant form\'s colours', () => {
      let message = '';
      service.insertColour('  Dark   Red ').subscribe((value) => (message = value));

      const request = http.expectOne('/api/colours/insert');
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual({ COLOUR_NAME: 'Dark Red' });
      expect(invalidate).not.toHaveBeenCalled();
      request.flush({ status: 'SUCCESS', message: 'Colour inserted successfully' });

      expect(message).toBe('Colour inserted successfully');
      expect(invalidate).toHaveBeenCalledExactlyOnceWith('colours');
    });

    it('PUTs { COLOUR_ID, COLOUR_NAME }', () => {
      let message = '';
      service.updateColour(1, 'Dark Red').subscribe((value) => (message = value));

      const request = http.expectOne('/api/colours/update');
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({ COLOUR_ID: 1, COLOUR_NAME: 'Dark Red' });
      request.flush({ status: 'SUCCESS' });
      expect(message).toBe('Colour updated successfully.');
      expect(invalidate).toHaveBeenCalledExactlyOnceWith('colours');
    });

    it('DELETEs with { COLOUR_ID } as the body', () => {
      let message = '';
      service.deleteColour(1).subscribe((value) => (message = value));

      const request = http.expectOne('/api/colours/delete');
      expect(request.request.method).toBe('DELETE');
      expect(request.request.body).toEqual({ COLOUR_ID: 1 });
      request.flush({ status: 'SUCCESS', message: 'Colour deleted successfully' });
      expect(message).toBe('Colour deleted successfully');
      expect(invalidate).toHaveBeenCalledExactlyOnceWith('colours');
    });

    it('sends nothing without a name or a valid ID', () => {
      const errors: unknown[] = [];
      const capture = { error: (error: unknown) => errors.push(error) };
      service.insertColour('   ').subscribe(capture);
      service.updateColour(0, 'Red').subscribe(capture);
      service.updateColour(1, ' ').subscribe(capture);
      service.deleteColour(-1).subscribe(capture);

      expect(errors).toEqual([
        new RangeError('Colour name is required.'),
        new RangeError('Colour ID must be a positive safe integer.'),
        new RangeError('Colour name is required.'),
        new RangeError('Colour ID must be a positive safe integer.'),
      ]);
      http.expectNone(() => true);
      expect(invalidate).not.toHaveBeenCalled();
    });

    it('reports a failure sent with a success HTTP status, and the API message of a failed request', () => {
      let error: unknown;
      service.insertColour('Red').subscribe({ error: (value: unknown) => (error = value) });
      http.expectOne('/api/colours/insert').flush({ status: 'FAILED', message: 'Colour already exists' });
      expect(error).toEqual(new Error('Colour already exists'));

      service.deleteColour(1).subscribe({ error: (value: unknown) => (error = value) });
      http.expectOne('/api/colours/delete').flush(
        { status: 'FAILED', message: 'Colour is used by product variants' },
        { status: 409, statusText: 'Conflict' },
      );
      expect(service.getErrorMessage(error)).toBe('Colour is used by product variants');

      service.updateColour(1, 'Red').subscribe({ error: (value: unknown) => (error = value) });
      http.expectOne('/api/colours/update').flush(null, { status: 500, statusText: 'Server Error' });
      expect(service.getErrorMessage(error, 'The colour could not be updated.')).toBe(
        'The colour could not be updated. (HTTP 500)',
      );
      expect(invalidate).not.toHaveBeenCalled();
    });

    it('makes the Variants screen read the colours again after a change', () => {
      // (The spy calls the real invalidateLookup.)
      const variants = TestBed.inject(ProductVariantService);
      variants.loadLookup('colours').subscribe();
      http.expectOne(VARIANT_LOOKUP_URL).flush({ status: 'SUCCESS', data: [{ COLOUR_ID: 1, COLOUR_NAME: 'Red' }] });
      // Cached: no second request.
      variants.loadLookup('colours').subscribe();
      http.expectNone(VARIANT_LOOKUP_URL);

      service.insertColour('Blue').subscribe();
      http.expectOne('/api/colours/insert').flush({ status: 'SUCCESS' });

      let options: unknown;
      variants.loadLookup('colours').subscribe((value) => (options = value));
      http.expectOne(VARIANT_LOOKUP_URL).flush({
        status: 'SUCCESS',
        data: [{ COLOUR_ID: 1, COLOUR_NAME: 'Red' }, { COLOUR_ID: 2, COLOUR_NAME: 'Blue' }],
      });
      expect(options).toEqual([{ id: '1', name: 'Red' }, { id: '2', name: 'Blue' }]);
    });
  });
});
