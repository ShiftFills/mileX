import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { API_BASE_URL } from '../config/api.config';
import { AuthService } from './auth.service';
import { SearchService, moduleRecordIds, moduleRecords } from './search.service';

// CHANGED (new): GET search?search=… (the global search).
const SEARCH_URL = 'https://api.example.test/api/search';

/** A PRODUCTS record as the API sends it. */
function productRow(id: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    MODULE: 'PRODUCTS',
    RECORD_ID: id,
    TITLE: `Wireless Mouse ${id}`,
    SKU: `SKU00${id}`,
    IMAGE: 'products/14ac1a21acacf9786ada0200a3a79a8a.png',
    SELLING_PRICE: '2000.00',
    BRAND_NAME: 'Samsung Electronics',
    CATEGORY_NAME: 'Electronics',
    SELLER_ID: 1,
    ...overrides,
  };
}

/** The API's envelope: every module listed, the given ones with rows. */
function response(data: Record<string, unknown[]> = {}): Record<string, unknown> {
  return {
    status: 'SUCCESS',
    message: 'Global search completed successfully',
    search: 'wi',
    userType: 'CUSTOMER',
    data: {
      PRODUCTS: [], VARIANTS: [], ORDERS: [], SELLERS: [], CUSTOMERS: [], CATEGORIES: [], BRANDS: [], RETURNS: [],
      REFUNDS: [], SHIPMENTS: [],
      ...data,
    },
  };
}

describe('SearchService', () => {
  let service: SearchService;
  let http: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: 'https://api.example.test/api' },
      ],
    });
    service = TestBed.inject(SearchService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  const expectSearch = () => http.expectOne((candidate) => candidate.url === SEARCH_URL);

  // CHANGED: only the text. The API ignores LIMIT / OFFSET (every request answered the same records), so they are not sent.
  it('sends the trimmed text as search, without LIMIT or OFFSET', () => {
    service.search('  wi ').subscribe();

    const request = expectSearch();
    expect(request.request.method).toBe('GET');
    expect(request.request.urlWithParams).toBe(`${SEARCH_URL}?search=wi`);
    request.flush(response());
  });

  it('maps the sample response: a PRODUCTS record with its title, SKU, image, price, brand and category', async () => {
    const page = firstValueFrom(service.search('wi'));
    expectSearch().flush(response({ PRODUCTS: [productRow(17, { TITLE: 'Wireless Mouse', SKU: 'SKU0017' })] }));

    expect(await page).toEqual({
      modules: [
        {
          module: 'PRODUCTS',
          records: [
            {
              module: 'PRODUCTS',
              id: 17,
              title: 'Wireless Mouse',
              sku: 'SKU0017',
              brandName: 'Samsung Electronics',
              categoryName: 'Electronics',
              price: 2000,
              imageKey: 'products/14ac1a21acacf9786ada0200a3a79a8a.png',
            },
          ],
        },
      ],
    });
  });

  it('keeps every module that found records, in the API order, whatever the module', async () => {
    const page = firstValueFrom(service.search('wi'));
    expectSearch().flush(
      response({
        PRODUCTS: [productRow(17)],
        CATEGORIES: [{ MODULE: 'CATEGORIES', RECORD_ID: 3, TITLE: 'Wireless Audio', IMAGE: 'https://cdn.test/c.png' }],
        ORDERS: [{ MODULE: 'ORDERS', RECORD_ID: 37, TITLE: 'ORD0020' }],
        VARIANTS: [
          { MODULE: 'VARIANTS', RECORD_ID: 5, TITLE: 'Wireless Mouse - Black', PRODUCT_ID: 17, IMAGE: 'uploads/products/v.png' },
        ],
      }),
    );

    const { modules } = await page;
    expect(modules.map(({ module }) => module)).toEqual(['PRODUCTS', 'VARIANTS', 'ORDERS', 'CATEGORIES']);
    expect(modules[1].records[0]).toEqual({
      module: 'VARIANTS', id: 5, title: 'Wireless Mouse - Black', price: null, productId: 17,
      imagePath: 'uploads/products/v.png',
    });
    expect(modules[3].records[0]).toEqual({
      module: 'CATEGORIES', id: 3, title: 'Wireless Audio', price: null, imageUrl: 'https://cdn.test/c.png',
    });
  });

  it('reads one list whose rows name their MODULE too', async () => {
    const page = firstValueFrom(service.search('wi'));
    expectSearch().flush({
      status: 'SUCCESS',
      data: [productRow(17), { MODULE: 'categories', RECORD_ID: 3, TITLE: 'Wireless Audio' }, { RECORD_ID: 9, TITLE: 'x' }],
    });

    expect((await page).modules.map(({ module, records }) => [module, records.length])).toEqual([
      ['PRODUCTS', 1],
      ['CATEGORIES', 1],
    ]);
  });

  it('lists a record once and leaves out rows without a RECORD_ID or TITLE', async () => {
    const page = firstValueFrom(service.search('wi'));
    expectSearch().flush(
      response({
        PRODUCTS: [productRow(17), productRow(17), productRow(0), productRow(18, { TITLE: ' ' }), 'not a row', productRow(19)],
      }),
    );

    expect((await page).modules[0].records.map((record) => record.id)).toEqual([17, 19]);
  });

  // CHANGED (new): what the listing screens read.
  it('gives one module\'s records or RECORD_IDs, all from one request per text', async () => {
    const first = firstValueFrom(service.search('wi'));
    expectSearch().flush(
      response({
        PRODUCTS: [productRow(17), productRow(18)],
        CATEGORIES: [{ MODULE: 'CATEGORIES', RECORD_ID: 3, TITLE: 'Wireless Audio' }],
      }),
    );
    expect(moduleRecords(await first, 'PRODUCTS').map((record) => record.title)).toEqual([
      'Wireless Mouse 17', 'Wireless Mouse 18',
    ]);

    // Another screen's module comes from the same (kept) answer; a module that found nothing has no IDs.
    const again = await firstValueFrom(service.search('wi'));
    expect(moduleRecordIds(again, 'CATEGORIES')).toEqual([3]);
    expect(moduleRecordIds(again, 'BRANDS')).toEqual([]);
    http.expectNone((candidate) => candidate.url === SEARCH_URL);

    // clearCache: the next search asks again.
    service.clearCache();
    service.search('wi').subscribe();
    expectSearch().flush(response());
  });

  it('treats "nothing found" answers as no results', async () => {
    const failedEnvelope = firstValueFrom(service.search('zzz'));
    expectSearch().flush({ status: 'FAILED', message: 'No records found' });
    expect(await failedEnvelope).toEqual({ modules: [] });

    const notFound = firstValueFrom(service.search('zzzz'));
    expectSearch().flush({ status: 'FAILED', message: 'No data found' }, { status: 404, statusText: 'Not Found' });
    expect(await notFound).toEqual({ modules: [] });

    const empty = firstValueFrom(service.search('zzzzz'));
    expectSearch().flush(response());
    expect(await empty).toEqual({ modules: [] });
  });

  it('fails on a FAILED answer, a missing route or an HTTP error', async () => {
    const failed = firstValueFrom(service.search('wi'));
    expectSearch().flush({ status: 'FAILED', message: 'Search is down' });
    await expect(failed).rejects.toThrow('Search is down');

    const missingRoute = firstValueFrom(service.search('wi'));
    expectSearch().flush('Cannot GET /api/search', { status: 404, statusText: 'Not Found' });
    await expect(missingRoute).rejects.toMatchObject({ status: 404 });

    const unauthorized = firstValueFrom(service.search('wi'));
    expectSearch().flush(
      { status: 'FAILED', message: 'Access token is required' },
      { status: 401, statusText: 'Unauthorized' },
    );
    await expect(unauthorized).rejects.toMatchObject({ status: 401 });
  });

  it('answers the same search again from memory for a minute, per signed-in user, and never keeps a failure', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const first = firstValueFrom(service.search('wi'));
    expectSearch().flush(response({ PRODUCTS: [productRow(17)] }));
    await first;

    // Same text: no request.
    expect((await firstValueFrom(service.search(' wi '))).modules[0].records[0].id).toBe(17);
    http.expectNone((candidate) => candidate.url === SEARCH_URL);

    // After a minute: a request.
    now.mockReturnValue(1_000_000 + 60_001);
    service.search('wi').subscribe();
    expectSearch().flush(response({ PRODUCTS: [productRow(18)] }));

    // After login the API may answer differently: a request.
    TestBed.inject(AuthService).setSession(
      { id: '7', email: '', firstName: 'Asha', lastName: '', userType: 'CUSTOMER' },
      'token',
    );
    service.search('wi').subscribe();
    expectSearch().flush(response());

    // A failure is not kept: the next try asks again.
    service.search('fail').subscribe({ error: () => undefined });
    expectSearch().flush({ status: 'FAILED', message: 'Search is down' });
    service.search('fail').subscribe({ error: () => undefined });
    expectSearch().flush(response());
  });

  it('rejects an empty text without a request', async () => {
    await expect(firstValueFrom(service.search('   '))).rejects.toThrow('A search text is required.');
    await expect(firstValueFrom(service.search(''))).rejects.toThrow('A search text is required.');
    http.expectNone((candidate) => candidate.url === SEARCH_URL);
  });
});
