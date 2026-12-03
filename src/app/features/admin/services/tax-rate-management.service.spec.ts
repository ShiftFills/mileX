// CHANGED (new): Admin Tax Rate Management API (tax_rate/get, insert, update, delete).
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ProductCatalogService } from '@core/services/product-catalog.service';
import {
  TaxRate,
  TaxRateManagementService,
  formatTaxPercentage,
  sameTaxPercentage,
  taxPercentageValue,
} from './tax-rate-management.service';

const LIST_URL = '/api/tax_rate/get?TAX_RATE_ID=-1';

describe('TaxRateManagementService', () => {
  let service: TaxRateManagementService;
  let http: HttpTestingController;
  let invalidate: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(TaxRateManagementService);
    http = TestBed.inject(HttpTestingController);
    invalidate = vi.spyOn(TestBed.inject(ProductCatalogService), 'invalidateTaxRateLookups');
  });

  afterEach(() => http.verify());

  describe('percentage helpers', () => {
    it('formats percentages as the product forms do', () => {
      expect([18, 12.5, 0, 5.25, 28.0].map(formatTaxPercentage)).toEqual(['18%', '12.5%', '0%', '5.25%', '28%']);
    });

    it('accepts 0 to 100 with up to 2 decimal places, rounding away float noise', () => {
      expect(taxPercentageValue(18)).toBe(18);
      expect(taxPercentageValue(0)).toBe(0);
      expect(taxPercentageValue(100)).toBe(100);
      expect(taxPercentageValue(12.25)).toBe(12.25);
      expect(taxPercentageValue(0.1 + 0.2)).toBe(0.3);
      for (const invalid of [-1, 100.01, 12.345, Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(taxPercentageValue(invalid), String(invalid)).toBeNull();
      }
    });

    it('compares percentages once rounded', () => {
      expect(sameTaxPercentage(18, 18.0)).toBe(true);
      expect(sameTaxPercentage(12.5, 12.50)).toBe(true);
      expect(sameTaxPercentage(12.5, 12.51)).toBe(false);
    });
  });

  describe('loadAll', () => {
    it('sends TAX_RATE_ID=-1 and maps the tax rates (text percentages, a tax rate listed twice kept once)', () => {
      let list: TaxRate[] | undefined;
      service.loadAll().subscribe((result) => (list = result));

      const request = http.expectOne(LIST_URL);
      expect(request.request.method).toBe('GET');
      request.flush({
        status: 'SUCCESS',
        data: [
          { TAX_RATE_ID: 1, TAX_PERCENTAGE: '18.00', CREATED_AT: '2026-11-20T10:00:00.000Z' },
          { TAX_RATE_ID: '2', TAX_PERCENTAGE: 12.5 },
          { TAX_RATE_ID: 3, TAX_PERCENTAGE: '0.00' },
          { TAX_RATE_ID: 1, TAX_PERCENTAGE: '18.00' },
        ],
      });

      expect(list).toEqual([
        { id: 1, percentage: 18, createdAt: '2026-11-20T10:00:00.000Z', updatedAt: null },
        { id: 2, percentage: 12.5, createdAt: null, updatedAt: null },
        { id: 3, percentage: 0, createdAt: null, updatedAt: null },
      ]);
    });

    it('is an empty list for no data, and reports a failed read, an invalid list and an invalid row', () => {
      const results: unknown[] = [];
      const capture = { next: (value: unknown) => results.push(value), error: (error: unknown) => results.push(error) };
      for (const body of [
        { STATUS: 'SUCCESS', DATA: null },
        { STATUS: 'SUCCESS', DATA: [] },
        { status: 'FAILED', message: 'Access token is required' },
        { status: 'SUCCESS', data: '18%' },
        { status: 'SUCCESS', data: [{ TAX_PERCENTAGE: 18 }] },
        { status: 'SUCCESS', data: [{ TAX_RATE_ID: 1, TAX_PERCENTAGE: 'abc' }] },
      ]) {
        service.loadAll().subscribe(capture);
        http.expectOne(LIST_URL).flush(body);
      }
      expect(results).toEqual([
        [],
        [],
        new Error('Access token is required'),
        new Error('The tax rate API returned an invalid tax rate list.'),
        new Error('The tax rate API returned a tax rate without a valid ID or percentage.'),
        new Error('The tax rate API returned a tax rate without a valid ID or percentage.'),
      ]);
    });
  });

  describe('loadTaxRate (GET by ID)', () => {
    it('sends TAX_RATE_ID=<id> and answers the tax rate, or null when the API no longer has it', () => {
      const results: unknown[] = [];
      service.loadTaxRate(1).subscribe((taxRate) => results.push(taxRate));
      http.expectOne('/api/tax_rate/get?TAX_RATE_ID=1').flush({ status: 'SUCCESS', data: [{ TAX_RATE_ID: 1, TAX_PERCENTAGE: 5 }] });
      service.loadTaxRate(2).subscribe((taxRate) => results.push(taxRate));
      http.expectOne('/api/tax_rate/get?TAX_RATE_ID=2').flush({ status: 'SUCCESS', data: { TAX_RATE_ID: 2, TAX_PERCENTAGE: 12 } });
      service.loadTaxRate(3).subscribe((taxRate) => results.push(taxRate));
      http.expectOne('/api/tax_rate/get?TAX_RATE_ID=3').flush({ status: 'SUCCESS', data: [] });

      expect(results).toEqual([
        { id: 1, percentage: 5, createdAt: null, updatedAt: null },
        { id: 2, percentage: 12, createdAt: null, updatedAt: null },
        null,
      ]);
    });

    it('sends nothing for an invalid ID', () => {
      let error: unknown;
      service.loadTaxRate(0).subscribe({ error: (value: unknown) => (error = value) });
      expect(error).toBeInstanceOf(RangeError);
      http.expectNone(() => true);
    });
  });

  describe('insertTaxRate', () => {
    it('POSTs { TAX_PERCENTAGE } and drops the product forms\' cached tax rates once it succeeded', () => {
      let message = '';
      service.insertTaxRate(18).subscribe((value) => (message = value));

      const request = http.expectOne('/api/tax_rate/insert');
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual({ TAX_PERCENTAGE: 18 });
      expect(invalidate).not.toHaveBeenCalled();
      request.flush({ status: 'SUCCESS', message: 'Tax rate inserted successfully' });

      expect(message).toBe('Tax rate inserted successfully');
      expect(invalidate).toHaveBeenCalledTimes(1);
    });

    it('sends decimals as a number, and confirms with its own message when the API sends none', () => {
      let message = '';
      service.insertTaxRate(12.5).subscribe((value) => (message = value));
      const request = http.expectOne('/api/tax_rate/insert');
      expect(request.request.body).toEqual({ TAX_PERCENTAGE: 12.5 });
      request.flush(null);
      expect(message).toBe('Tax rate added successfully.');
    });

    it('sends nothing for a percentage out of range or with too many decimals', () => {
      const errors: unknown[] = [];
      for (const invalid of [-5, 100.5, 12.345]) {
        service.insertTaxRate(invalid).subscribe({ error: (error: unknown) => errors.push(error) });
      }
      expect(errors).toHaveLength(3);
      expect(errors.every((error) => error instanceof RangeError)).toBe(true);
      http.expectNone('/api/tax_rate/insert');
    });

    it('reports a failure the API answers with, and keeps the cache', () => {
      let error: unknown;
      service.insertTaxRate(18).subscribe({ error: (value: unknown) => (error = value) });
      http.expectOne('/api/tax_rate/insert').flush({ status: 'FAILED', message: 'Tax rate already exists' });
      expect(error).toEqual(new Error('Tax rate already exists'));
      expect(invalidate).not.toHaveBeenCalled();
    });
  });

  describe('updateTaxRate', () => {
    it('PUTs { TAX_RATE_ID, TAX_PERCENTAGE } and drops the cached tax rates', () => {
      let message = '';
      service.updateTaxRate(1, 12).subscribe((value) => (message = value));

      const request = http.expectOne('/api/tax_rate/update');
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({ TAX_RATE_ID: 1, TAX_PERCENTAGE: 12 });
      request.flush({ STATUS: 'SUCCESS', MESSAGE: 'Tax rate updated successfully' });

      expect(message).toBe('Tax rate updated successfully');
      expect(invalidate).toHaveBeenCalledTimes(1);
    });

    it('sends nothing for an invalid ID or percentage', () => {
      const errors: unknown[] = [];
      service.updateTaxRate(-1, 12).subscribe({ error: (error: unknown) => errors.push(error) });
      service.updateTaxRate(1, 101).subscribe({ error: (error: unknown) => errors.push(error) });
      expect(errors).toHaveLength(2);
      http.expectNone('/api/tax_rate/update');
    });
  });

  describe('deleteTaxRate', () => {
    it('DELETEs with { TAX_RATE_ID } as the body and drops the cached tax rates', () => {
      let message = '';
      service.deleteTaxRate(1).subscribe((value) => (message = value));

      const request = http.expectOne('/api/tax_rate/delete');
      expect(request.request.method).toBe('DELETE');
      expect(request.request.body).toEqual({ TAX_RATE_ID: 1 });
      request.flush({ status: 'SUCCESS', message: 'Tax rate deleted successfully' });

      expect(message).toBe('Tax rate deleted successfully');
      expect(invalidate).toHaveBeenCalledTimes(1);
    });
  });

  it('makes the product forms read the tax rates again after a change', () => {
    invalidate.mockRestore();
    const catalog = TestBed.inject(ProductCatalogService);
    const lookupUrl = '/api/tax_rate/get?TAX_RATE_ID=-1';

    catalog.loadTaxRates().subscribe();
    http.expectOne(lookupUrl).flush({ status: 'SUCCESS', data: [{ TAX_RATE_ID: 1, TAX_PERCENTAGE: '18.00' }] });
    // Cached: no second request.
    catalog.loadTaxRates().subscribe();
    http.expectNone(lookupUrl);

    service.insertTaxRate(5).subscribe();
    http.expectOne('/api/tax_rate/insert').flush({ status: 'SUCCESS' });

    let labels: string[] = [];
    catalog.loadTaxRates().subscribe((options) => (labels = options.map((option) => option.label)));
    http.expectOne(lookupUrl).flush({
      status: 'SUCCESS',
      data: [{ TAX_RATE_ID: 1, TAX_PERCENTAGE: '18.00' }, { TAX_RATE_ID: 2, TAX_PERCENTAGE: '5.00' }],
    });
    expect(labels).toEqual(['18%', '5%']);
  });

  describe('getErrorMessage', () => {
    it('uses the API message, else the fallback with the HTTP status', () => {
      expect(service.getErrorMessage(new HttpErrorResponse({ status: 409, error: { MESSAGE: 'Tax rate is in use' } }))).toBe(
        'Tax rate is in use',
      );
      expect(
        service.getErrorMessage(
          new HttpErrorResponse({ status: 404, error: '<!DOCTYPE html><pre>Cannot GET</pre>' }),
          'Tax rates could not be loaded.',
        ),
      ).toBe('Tax rates could not be loaded. (HTTP 404)');
    });
  });
});
