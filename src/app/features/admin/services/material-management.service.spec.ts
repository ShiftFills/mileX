// CHANGED (new): Admin Material Management API (materials/get, insert, update, delete).
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Material, MaterialManagementService } from './material-management.service';
import { ProductVariantService } from './product-variant.service';

const LIST_URL = '/api/materials/get?MATERIAL_ID=-1';
const VARIANT_LOOKUP_URL = '/api/materials/get?MATERIAL_ID=-1&LIMIT=10&OFFSET=0';

describe('MaterialManagementService', () => {
  let service: MaterialManagementService;
  let http: HttpTestingController;
  let invalidate: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(MaterialManagementService);
    http = TestBed.inject(HttpTestingController);
    invalidate = vi.spyOn(TestBed.inject(ProductVariantService), 'invalidateLookup');
  });

  afterEach(() => http.verify());

  describe('loadAll', () => {
    it('sends MATERIAL_ID=-1 and maps the materials (a material listed twice is kept once)', () => {
      let list: Material[] | undefined;
      service.loadAll().subscribe((result) => (list = result));

      const request = http.expectOne(LIST_URL);
      expect(request.request.method).toBe('GET');
      request.flush({
        status: 'SUCCESS',
        data: [
          { MATERIAL_ID: 1, MATERIAL_NAME: ' Cotton ', CREATED_AT: '2026-11-20T10:00:00.000Z' },
          { MATERIAL_ID: '2', MATERIAL_NAME: 'Genuine Leather' },
          { MATERIAL_ID: 1, MATERIAL_NAME: 'Cotton' },
        ],
      });

      expect(list).toEqual([
        { id: 1, name: 'Cotton', createdAt: '2026-11-20T10:00:00.000Z', updatedAt: null },
        { id: 2, name: 'Genuine Leather', createdAt: null, updatedAt: null },
      ]);
    });

    it('is an empty list for no data, and reports a failed read, an invalid list and an invalid row', () => {
      const results: unknown[] = [];
      const capture = { next: (value: unknown) => results.push(value), error: (error: unknown) => results.push(error) };
      for (const body of [
        { status: 'SUCCESS', data: null },
        { status: 'SUCCESS', data: [] },
        { status: 'FAILED', message: 'Access token is required' },
        { status: 'SUCCESS', data: 'Cotton' },
        { status: 'SUCCESS', data: [{ MATERIAL_NAME: 'No ID' }] },
      ]) {
        service.loadAll().subscribe(capture);
        http.expectOne(LIST_URL).flush(body);
      }
      expect(results).toEqual([
        [],
        [],
        new Error('Access token is required'),
        new Error('The material API returned an invalid material list.'),
        new Error('The material API returned a material without a valid ID or name.'),
      ]);
    });
  });

  describe('loadMaterial (GET by ID)', () => {
    it('sends MATERIAL_ID=<id> and answers the material, whether DATA is a list or one record', () => {
      const results: unknown[] = [];
      service.loadMaterial(1).subscribe((material) => results.push(material));
      http.expectOne('/api/materials/get?MATERIAL_ID=1').flush({
        status: 'SUCCESS', data: [{ MATERIAL_ID: 1, MATERIAL_NAME: 'Cotton' }],
      });
      service.loadMaterial(2).subscribe((material) => results.push(material));
      http.expectOne('/api/materials/get?MATERIAL_ID=2').flush({
        status: 'SUCCESS', data: { MATERIAL_ID: 2, MATERIAL_NAME: 'Leather' },
      });

      expect(results).toEqual([
        { id: 1, name: 'Cotton', createdAt: null, updatedAt: null },
        { id: 2, name: 'Leather', createdAt: null, updatedAt: null },
      ]);
    });

    it('is null when the API does not have the material, and sends nothing for an invalid ID', () => {
      const results: unknown[] = [];
      service.loadMaterial(5).subscribe((material) => results.push(material));
      http.expectOne('/api/materials/get?MATERIAL_ID=5').flush({ status: 'SUCCESS', data: [] });
      // An API that ignores the ID and answers every material: only the asked-for one counts.
      service.loadMaterial(5).subscribe((material) => results.push(material));
      http.expectOne('/api/materials/get?MATERIAL_ID=5').flush({
        status: 'SUCCESS', data: [{ MATERIAL_ID: 1, MATERIAL_NAME: 'Cotton' }],
      });
      expect(results).toEqual([null, null]);

      let error: unknown;
      service.loadMaterial(0).subscribe({ error: (value: unknown) => (error = value) });
      expect(error).toBeInstanceOf(RangeError);
    });
  });

  describe('insert / update / delete', () => {
    it('POSTs { MATERIAL_NAME } (trimmed, single spaces) and refreshes the variant form\'s materials', () => {
      let message = '';
      service.insertMaterial('  Organic   Cotton ').subscribe((value) => (message = value));

      const request = http.expectOne('/api/materials/insert');
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual({ MATERIAL_NAME: 'Organic Cotton' });
      expect(invalidate).not.toHaveBeenCalled();
      request.flush({ status: 'SUCCESS', message: 'Material inserted successfully' });

      expect(message).toBe('Material inserted successfully');
      expect(invalidate).toHaveBeenCalledExactlyOnceWith('materials');
    });

    it('PUTs { MATERIAL_ID, MATERIAL_NAME }', () => {
      let message = '';
      service.updateMaterial(1, 'Organic Cotton').subscribe((value) => (message = value));

      const request = http.expectOne('/api/materials/update');
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({ MATERIAL_ID: 1, MATERIAL_NAME: 'Organic Cotton' });
      request.flush({ status: 'SUCCESS' });
      expect(message).toBe('Material updated successfully.');
      expect(invalidate).toHaveBeenCalledExactlyOnceWith('materials');
    });

    it('DELETEs with { MATERIAL_ID } as the body', () => {
      let message = '';
      service.deleteMaterial(1).subscribe((value) => (message = value));

      const request = http.expectOne('/api/materials/delete');
      expect(request.request.method).toBe('DELETE');
      expect(request.request.body).toEqual({ MATERIAL_ID: 1 });
      request.flush({ status: 'SUCCESS', message: 'Material deleted successfully' });
      expect(message).toBe('Material deleted successfully');
      expect(invalidate).toHaveBeenCalledExactlyOnceWith('materials');
    });

    it('sends nothing without a name or a valid ID', () => {
      const errors: unknown[] = [];
      const capture = { error: (error: unknown) => errors.push(error) };
      service.insertMaterial('   ').subscribe(capture);
      service.updateMaterial(0, 'Cotton').subscribe(capture);
      service.updateMaterial(1, ' ').subscribe(capture);
      service.deleteMaterial(-1).subscribe(capture);

      expect(errors).toEqual([
        new RangeError('Material name is required.'),
        new RangeError('Material ID must be a positive safe integer.'),
        new RangeError('Material name is required.'),
        new RangeError('Material ID must be a positive safe integer.'),
      ]);
      http.expectNone(() => true);
      expect(invalidate).not.toHaveBeenCalled();
    });

    it('reports a failure sent with a success HTTP status, and the API message of a failed request', () => {
      let error: unknown;
      service.insertMaterial('Cotton').subscribe({ error: (value: unknown) => (error = value) });
      http.expectOne('/api/materials/insert').flush({ status: 'FAILED', message: 'Material already exists' });
      expect(error).toEqual(new Error('Material already exists'));

      service.deleteMaterial(1).subscribe({ error: (value: unknown) => (error = value) });
      http.expectOne('/api/materials/delete').flush(
        { status: 'FAILED', message: 'Material is used by product variants' },
        { status: 409, statusText: 'Conflict' },
      );
      expect(service.getErrorMessage(error)).toBe('Material is used by product variants');

      service.updateMaterial(1, 'Cotton').subscribe({ error: (value: unknown) => (error = value) });
      http.expectOne('/api/materials/update').flush(null, { status: 500, statusText: 'Server Error' });
      expect(service.getErrorMessage(error, 'The material could not be updated.')).toBe(
        'The material could not be updated. (HTTP 500)',
      );
      expect(invalidate).not.toHaveBeenCalled();
    });

    it('makes the Variants screen read the materials again after a change', () => {
      // (The spy calls the real invalidateLookup.)
      const variants = TestBed.inject(ProductVariantService);
      variants.loadLookup('materials').subscribe();
      http.expectOne(VARIANT_LOOKUP_URL).flush({ status: 'SUCCESS', data: [{ MATERIAL_ID: 1, MATERIAL_NAME: 'Cotton' }] });
      // Cached: no second request.
      variants.loadLookup('materials').subscribe();
      http.expectNone(VARIANT_LOOKUP_URL);

      service.insertMaterial('Leather').subscribe();
      http.expectOne('/api/materials/insert').flush({ status: 'SUCCESS' });

      let options: unknown;
      variants.loadLookup('materials').subscribe((value) => (options = value));
      http.expectOne(VARIANT_LOOKUP_URL).flush({
        status: 'SUCCESS',
        data: [{ MATERIAL_ID: 1, MATERIAL_NAME: 'Cotton' }, { MATERIAL_ID: 2, MATERIAL_NAME: 'Leather' }],
      });
      expect(options).toEqual([{ id: '1', name: 'Cotton' }, { id: '2', name: 'Leather' }]);
    });
  });
});
