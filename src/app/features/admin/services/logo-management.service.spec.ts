import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '@core/services/auth.service';
import { MASTER_DATA_CHANNEL, MASTER_DATA_REFRESH_DELAY_MS } from '@core/services/master-data-sync.service';
import {
  ALL_LOGOS_ID,
  LogoManagementService,
  MAX_LOGO_FILE_SIZE_BYTES,
  OrganizationLogo,
  logoFileValidationError,
  logoImageUrl,
  pickActiveLogo,
} from './logo-management.service';

const LOGO_URL = 'https://cdn.example.com/organization-logo/one.png';
/** The Home header's request: the listing's, of which it shows the newest active logo. */
// CHANGED (new)
// CHANGED: id=-1 (the user's choice, 2026-12-09; it was id=1, which no longer exists on dev).
const HOME_URL = '/api/logo/get?id=-1&status=1';

function logo(id = 1, overrides: Record<string, unknown> = {}) {
  return {
    ORG_LOGO_ID: id,
    LOGO: 'organization-logo/one.png',
    LOGO_URL,
    CREATED_BY: 8,
    CREATED_AT: '2026-12-09T05:02:38.000Z',
    UPDATED_BY: 8,
    UPDATED_AT: '2026-12-09T05:16:57.000Z',
    STATUS: 1,
    ...overrides,
  };
}

describe('LogoManagementService', () => {
  let service: LogoManagementService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(LogoManagementService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('loads all logos and maps the confirmed API properties', () => {
    let result: OrganizationLogo[] = [];
    service.getLogos().subscribe((logos) => (result = logos));
    http.expectOne('/api/logo/get').flush({
      success: true,
      message: 'Organization logo fetched successfully',
      count: 1,
      data: [logo()],
    });

    expect(result).toMatchObject([{
      id: 1,
      logo: 'organization-logo/one.png',
      logoUrl: LOGO_URL,
      status: 1,
      createdBy: '8',
      createdAt: '2026-12-09T05:02:38.000Z',
      imageSource: { imageUrl: LOGO_URL },
    }]);
  });

  it('sends the confirmed lowercase id and active status filters', () => {
    service.getLogos({ id: 2, activeOnly: true }).subscribe();
    const request = http.expectOne('/api/logo/get?id=2&status=1');
    request.flush({ success: true, count: 0, data: [] });
  });

  // CHANGED: -1 is the API's every-logo value (ALL_LOGOS_ID), not an invalid ID.
  it('rejects invalid IDs without making a request, but sends -1 (every logo)', () => {
    const errors: unknown[] = [];
    for (const id of [0, -2, 1.5]) service.getLogos({ id }).subscribe({ error: (value: unknown) => errors.push(value) });

    expect(errors).toHaveLength(3);
    expect(errors.every((error) => error instanceof RangeError)).toBe(true);
    http.expectNone((request) => request.url.endsWith('/logo/get'));

    service.getLogos({ id: ALL_LOGOS_ID }).subscribe();
    http.expectOne('/api/logo/get?id=-1').flush({ success: true, count: 0, data: [] });
  });

  it('posts the selected file as multipart field logo without setting Content-Type', () => {
    const file = new File(['logo-bytes'], 'organization.png', { type: 'image/png' });
    let result: unknown;
    service.insertLogo(file).subscribe((logoResult) => (result = logoResult));
    const request = http.expectOne('/api/logo/insert');
    expect(request.request.method).toBe('POST');
    expect(request.request.headers.has('Content-Type')).toBe(false);
    expect(request.request.body).toBeInstanceOf(FormData);
    const sentFile = (request.request.body as FormData).get('logo') as File;
    expect(sentFile.name).toBe(file.name);
    expect(sentFile.type).toBe(file.type);
    request.flush({ success: true, message: 'Organization logo inserted successfully', data: logo() });

    expect(result).toMatchObject({
      logo: { id: 1, logo: 'organization-logo/one.png', logoUrl: LOGO_URL },
      message: 'Organization logo inserted successfully',
    });
  });

  it('replaces a logo using multipart field logo without setting Content-Type', () => {
    const file = new File(['replacement-bytes'], 'replacement.png', { type: 'image/png' });
    let result: unknown;
    service.updateLogo(7, file).subscribe((logoResult) => (result = logoResult));
    const request = http.expectOne('/api/logo/update/7');
    expect(request.request.method).toBe('PUT');
    expect(request.request.headers.has('Content-Type')).toBe(false);
    expect(request.request.body).toBeInstanceOf(FormData);
    const sentFile = (request.request.body as FormData).get('logo') as File;
    expect(sentFile.name).toBe(file.name);
    expect(sentFile.type).toBe(file.type);
    request.flush({
      success: true,
      message: 'Organization logo updated successfully',
      data: logo(7, {
        LOGO: 'organization-logo/replacement.png',
        LOGO_URL: 'https://cdn.example.com/replacement.png',
      }),
    });

    expect(result).toMatchObject({
      logo: {
        id: 7,
        logo: 'organization-logo/replacement.png',
        logoUrl: 'https://cdn.example.com/replacement.png',
      },
      message: 'Organization logo updated successfully',
    });
  });

  it('deletes a logo without sending a request body', () => {
    let result = '';
    service.deleteLogo(7).subscribe((message) => (result = message));
    const request = http.expectOne('/api/logo/delete/7');
    expect(request.request.method).toBe('DELETE');
    expect(request.request.body).toBeNull();
    request.flush({ success: true, message: 'Organization logo deleted successfully' });

    expect(result).toBe('Organization logo deleted successfully');
  });

  it('rejects invalid mutation IDs without making requests', () => {
    const errors: unknown[] = [];
    const file = new File(['logo-bytes'], 'organization.png', { type: 'image/png' });
    service.updateLogo(0, file).subscribe({ error: (error: unknown) => errors.push(error) });
    service.deleteLogo(-1).subscribe({ error: (error: unknown) => errors.push(error) });

    expect(errors).toHaveLength(2);
    expect(errors[0]).toBeInstanceOf(RangeError);
    expect(errors[1]).toBeInstanceOf(RangeError);
    http.expectNone('/api/logo/update/0');
    http.expectNone('/api/logo/delete/-1');
  });

  it('validates image type and the 2 MB size limit', () => {
    const nonImage = new File(['text'], 'readme.txt', { type: 'text/plain' });
    const atLimit = new File([new Uint8Array(MAX_LOGO_FILE_SIZE_BYTES)], 'logo.png', { type: 'image/png' });
    const overLimit = new File([new Uint8Array(MAX_LOGO_FILE_SIZE_BYTES + 1)], 'large.png', { type: 'image/png' });

    expect(logoFileValidationError(nonImage)).toBe('Choose an image file.');
    expect(logoFileValidationError(atLimit)).toBeNull();
    expect(logoFileValidationError(overLimit)).toBe('The logo must be 2 MB or smaller.');
  });

  // CHANGED (new): the user's exact listing request, shared with the store header.
  it('loads the organization logo with exactly logo/get?id=-1&status=1', () => {
    let result: OrganizationLogo[] = [];
    service.getOrganizationLogos().subscribe((logos) => (result = logos));
    http.expectOne('/api/logo/get?id=-1&status=1').flush({ success: true, count: 1, data: logo() });

    expect(result.map((item) => item.id)).toEqual([1]);
    expect(result[0].imageSource).toEqual({ imageUrl: LOGO_URL });
  });

  it('treats missing logo data as no logo instead of failing', () => {
    const answers: OrganizationLogo[][] = [];
    for (const data of [null, {}, [], [{ LOGO_URL }], [{ ORG_LOGO_ID: 'x' }, logo(1, { LOGO_URL: null })]]) {
      service.getOrganizationLogos().subscribe((logos) => answers.push(logos));
      http.expectOne('/api/logo/get?id=-1&status=1').flush({ success: true, data });
    }

    expect(answers.map((logos) => logos.length)).toEqual([0, 0, 0, 0, 1]);
    // No LOGO_URL: the stored S3 key is shown instead.
    expect(answers[4][0].imageSource).toEqual({ imageKey: 'organization-logo/one.png' });
  });

  it('reports the API message when logo listing fails', () => {
    let message = '';
    service.getLogos().subscribe({ error: (error: Error) => (message = error.message) });
    http.expectOne('/api/logo/get').flush({ success: false, message: 'Logos are unavailable.' });

    expect(message).toBe('Logos are unavailable.');
  });
});

// CHANGED (new): the logo the storefront header shows.
describe('LogoManagementService active logo', () => {
  let service: LogoManagementService;
  let http: HttpTestingController;
  const signedIn = signal(false);
  const userId = signal<number | undefined>(undefined);

  beforeEach(() => {
    signedIn.set(false);
    userId.set(undefined);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { isAuthenticated: signedIn, userId } },
      ],
    });
    service = TestBed.inject(LogoManagementService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('picks the newest active logo, and the highest ID when the dates tie', () => {
    const mapped = (id: number, overrides: Record<string, unknown>): OrganizationLogo => {
      let result: OrganizationLogo[] = [];
      service.getLogos().subscribe((logos) => (result = logos));
      http.expectOne('/api/logo/get').flush({ success: true, data: [logo(id, overrides)] });
      return result[0];
    };
    const older = mapped(5, { UPDATED_AT: '2026-12-01T00:00:00.000Z' });
    const newer = mapped(2, { UPDATED_AT: '2026-12-08T00:00:00.000Z' });
    const inactive = mapped(9, { UPDATED_AT: '2026-12-09T00:00:00.000Z', STATUS: 0 });
    const tie = mapped(3, { UPDATED_AT: '2026-12-08T00:00:00.000Z' });

    expect(pickActiveLogo([older, newer, inactive])?.id).toBe(2);
    expect(pickActiveLogo([older, newer, tie])?.id).toBe(3);
    expect(pickActiveLogo([inactive])).toBeNull();
    expect(pickActiveLogo([])).toBeNull();
  });

  // CHANGED: logo/get?id=-1&status=1, the newest active logo (it was exactly logo/get?id=1&status=1).
  it('loads the newest active logo once per session with exactly logo/get?id=-1&status=1, and shares it', () => {
    service.loadActiveLogo();
    service.loadActiveLogo();
    // Dev's case: #4 uploaded, then #3 replaced later: #3 is the one shown.
    http.expectOne(HOME_URL).flush({
      success: true,
      data: [
        logo(4, { CREATED_AT: '2026-12-09T10:17:00.000Z', UPDATED_AT: null }),
        logo(3, { CREATED_AT: '2026-12-09T10:16:00.000Z', UPDATED_AT: '2026-12-09T11:09:00.000Z' }),
      ],
    });
    service.loadActiveLogo();
    http.expectNone(HOME_URL);
    expect(service.activeLogo()?.id).toBe(3);

    signedIn.set(true);
    userId.set(8);
    service.loadActiveLogo();
    http.expectOne(HOME_URL).flush({ success: true, data: [logo(6)] });
    expect(service.activeLogo()?.id).toBe(6);
  });

  it("keeps the known logo when logo/get is refused (a guest's 401), and clears it when there is none", () => {
    service.refreshActiveLogo();
    http.expectOne(HOME_URL).flush({ success: true, data: [logo(4)] });

    service.refreshActiveLogo();
    http.expectOne(HOME_URL).flush({ message: 'Access token is required' }, { status: 401, statusText: 'Unauthorized' });
    expect(service.activeLogo()?.id).toBe(4);

    service.refreshActiveLogo();
    http.expectOne(HOME_URL).flush({ success: true, count: 0, data: [] });
    expect(service.activeLogo()).toBeNull();

    service.refreshActiveLogo();
    http.expectOne(HOME_URL).flush({ success: false, message: 'No logo found' }, { status: 404, statusText: 'Not Found' });
    expect(service.activeLogo()).toBeNull();
  });

  // CHANGED (new): Logo Management's answer is Home's request too, so it sets Home's logo with no request of its own.
  it("takes Home's logo from Logo Management's listing answer, with no request of its own", () => {
    let listed: OrganizationLogo[] = [];
    service.getOrganizationLogos().subscribe((logos) => (listed = logos));
    http.expectOne(HOME_URL).flush({
      success: true,
      data: [logo(2, { UPDATED_AT: '2026-12-01T00:00:00.000Z' }), logo(7, { UPDATED_AT: '2026-12-09T09:00:00.000Z' })],
    });

    service.useLogoList(listed);
    expect(service.activeLogo()?.id).toBe(7);
    service.loadActiveLogo();
    http.expectNone(HOME_URL);
    service.useLogoList([]);
    expect(service.activeLogo()).toBeNull();
  });

  it('reads the logo again on refresh within the same session, e.g. after a logo is replaced', () => {
    service.loadActiveLogo();
    http.expectOne(HOME_URL).flush({ success: true, data: [logo(1)] });

    service.refreshActiveLogo();
    http.expectOne(HOME_URL).flush({
      success: true,
      data: [logo(1, { LOGO_URL: 'https://cdn.example.com/organization-logo/two.png', UPDATED_AT: '2026-12-09T10:00:00.000Z' })],
    });
    expect(service.activeLogo()?.logoUrl).toBe('https://cdn.example.com/organization-logo/two.png');
    service.loadActiveLogo();
    http.expectNone(HOME_URL);
  });
});

// CHANGED (new): the Admin / Seller toolbars and Logo Management share one request; a change reaches the other tabs.
// Node's BroadcastChannel delivers between channels of one process, so a second channel stands for another tab.
describe('LogoManagementService shared request and other tabs', () => {
  let service: LogoManagementService;
  let http: HttpTestingController;
  let otherTab: BroadcastChannel;
  let fromService: unknown[];
  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const file = new File(['logo-bytes'], 'organization.png', { type: 'image/png' });

  beforeEach(() => {
    fromService = [];
    otherTab = new BroadcastChannel(MASTER_DATA_CHANNEL);
    otherTab.addEventListener('message', (event) => fromService.push((event as MessageEvent).data));
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(LogoManagementService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    otherTab.close();
  });

  it('sends one logo/get?id=-1&status=1 when the toolbar and the listing ask together', () => {
    let listed: OrganizationLogo[] = [];
    service.loadActiveLogo();
    service.getOrganizationLogos().subscribe((logos) => (listed = logos));

    http.expectOne(HOME_URL).flush({
      success: true,
      data: [logo(3), logo(6, { UPDATED_AT: '2026-12-12T14:15:34.000Z' })],
    });
    expect(service.activeLogo()?.id).toBe(6);
    expect(listed.map((item) => item.id)).toEqual([3, 6]);

    // Answered: the next ask is a new request.
    service.getOrganizationLogos().subscribe();
    http.expectOne(HOME_URL).flush({ success: true, data: [] });
  });

  const changes: { name: string; send: () => void; url: string; answer: object }[] = [
    {
      name: 'upload',
      send: () => service.insertLogo(file).subscribe(),
      url: '/api/logo/insert',
      answer: { success: true, data: logo(8) },
    },
    {
      name: 'replace',
      send: () => service.updateLogo(6, file).subscribe(),
      url: '/api/logo/update/6',
      answer: { success: true, data: logo(6) },
    },
    {
      name: 'delete',
      send: () => service.deleteLogo(6).subscribe(),
      url: '/api/logo/delete/6',
      answer: { success: true, message: 'Organization logo deleted successfully' },
    },
  ];
  for (const change of changes) {
    it(`tells the other tabs after a saved ${change.name}, and never shares a listing request sent before it`, async () => {
      const answers: number[][] = [];
      service.getOrganizationLogos().subscribe((logos) => answers.push(logos.map((item) => item.id)));
      change.send();
      http.expectOne(change.url).flush(change.answer);
      service.getOrganizationLogos().subscribe((logos) => answers.push(logos.map((item) => item.id)));

      const [before, after] = http.match(HOME_URL);
      before.flush({ success: true, data: [logo(6)] });
      after.flush({ success: true, data: [logo(8)] });
      expect(answers).toEqual([[6], [8]]);
      await vi.waitFor(() => expect(fromService).toHaveLength(1));
      expect(fromService[0]).toMatchObject({ type: 'master-data-changed', kinds: ['logos'] });
    });
  }

  it('tells no tab about a change the API refused', async () => {
    service.insertLogo(file).subscribe({ error: () => undefined });
    http.expectOne('/api/logo/insert').flush({ success: false, message: 'Upload failed' });
    await wait(50);
    expect(fromService).toEqual([]);
  });

  it("reads the logo again when another tab changed one, and sends nothing before this tab showed a logo", async () => {
    otherTab.postMessage({ type: 'master-data-changed', source: 'another-tab', kinds: ['logos'] });
    await wait(MASTER_DATA_REFRESH_DELAY_MS + 100);
    http.expectNone(HOME_URL);

    service.loadActiveLogo();
    http.expectOne(HOME_URL).flush({ success: true, data: [logo(3)] });
    expect(service.activeLogo()?.id).toBe(3);

    otherTab.postMessage({ type: 'master-data-changed', source: 'another-tab', kinds: ['logos'] });
    const request = await vi.waitFor(() => http.expectOne(HOME_URL));
    request.flush({ success: true, data: [logo(3), logo(9, { UPDATED_AT: '2026-12-16T09:00:00.000Z' })] });
    expect(service.activeLogo()?.id).toBe(9);

    // Deleted there: the default logo here too. Other kinds are not about the logo.
    otherTab.postMessage({ type: 'master-data-changed', source: 'another-tab', kinds: ['logos'] });
    (await vi.waitFor(() => http.expectOne(HOME_URL))).flush({ success: true, count: 0, data: [] });
    expect(service.activeLogo()).toBeNull();
    otherTab.postMessage({ type: 'master-data-changed', source: 'another-tab', kinds: ['brands'] });
    await wait(MASTER_DATA_REFRESH_DELAY_MS + 100);
    http.expectNone(HOME_URL);
    // A received change is never posted back.
    expect(fromService).toEqual([]);
  });
});

// CHANGED (new): the URL the Home header shows a logo from.
describe('logoImageUrl', () => {
  const AT = '2026-12-09T05:16:57.000Z';
  const VERSION = Date.parse(AT);

  it('adds the last change to an unsigned LOGO_URL, so a replaced logo is not shown from the browser cache', () => {
    expect(logoImageUrl({ logoUrl: 'https://bucket.s3.amazonaws.com/organization-logo/a.png', updatedAt: AT, createdAt: null }))
      .toBe(`https://bucket.s3.amazonaws.com/organization-logo/a.png?v=${VERSION}`);
    expect(logoImageUrl({ logoUrl: 'https://cdn.example.com/a.png?w=200', updatedAt: null, createdAt: AT }))
      .toBe(`https://cdn.example.com/a.png?w=200&v=${VERSION}`);
    // No date to tell versions apart: the URL as sent.
    expect(logoImageUrl({ logoUrl: 'https://cdn.example.com/a.png', updatedAt: null, createdAt: null }))
      .toBe('https://cdn.example.com/a.png');
  });

  it('keeps a pre-signed URL exactly as sent (another parameter would break its signature)', () => {
    const signed = 'https://bucket.s3.ap-south-1.amazonaws.com/organization-logo/a.png?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=abc&X-Amz-Signature=def';
    expect(logoImageUrl({ logoUrl: signed, updatedAt: AT, createdAt: AT })).toBe(signed);
  });

  it('treats a missing or invalid LOGO_URL as none', () => {
    for (const logoUrl of [null, '', '  ', 'null', 'organization-logo/a.png', 'javascript:alert(1)', 'data:image/png;base64,AAAA']) {
      expect(logoImageUrl({ logoUrl, updatedAt: AT, createdAt: null })).toBeNull();
    }
  });
});
