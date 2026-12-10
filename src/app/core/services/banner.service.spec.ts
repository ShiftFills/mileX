// CHANGED (new): Home screen banners (banner/get, active, insert, update, delete).
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API_BASE_URL } from '../config/api.config';
import { Banner, BannerFormValue, BannerPage, BannerService, bannerHasImage, bannerLinkTarget } from './banner.service';

const ACTIVE_URL = '/api/banner/active';
const typedBannersUrl = (type: string): string =>
  `/api/banner/get?BANNER_ID=-1&STATUS=1&BANNER_TYPE=${type}`;
const pageUrl = (status: number, limit: number, offset: number): string =>
  `/api/banner/get?BANNER_ID=-1&STATUS=${status}&LIMIT=${limit}&OFFSET=${offset}`;

/** banner/active's answer when there are no active banners (captured from the dev server). */
const NO_ACTIVE_BANNERS = { STATUS: 'SUCCESS', MESSAGE: 'No active banners found', COUNT: 0, DATA: [] };

function record(id: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    BANNER_ID: id,
    BANNER_TITLE: `Title ${id}`,
    BANNER_SUBTITLE: '',
    BANNER_DESCRIPTION: '',
    BUTTON_TEXT: '',
    BUTTON_URL: '',
    DISPLAY_ORDER: id,
    STATUS: 1,
    ...extra,
  };
}

const FORM: BannerFormValue = {
  title: '  Everything   You Need ',
  subtitle: ' All in One Place ',
  description: ' Fashion, Electronics, Home ',
  buttonText: ' Shop  Now ',
  buttonUrl: ' /products ',
  displayOrder: 1,
  status: 1,
  type: 'hero_slider',
};

/** A FormData body as [key, value] pairs, a file as "file:<name>". */
function entries(body: unknown): [string, string][] {
  expect(body).toBeInstanceOf(FormData);
  return [...(body as FormData).entries()].map(([key, value]) => [key, value instanceof File ? `file:${value.name}` : value]);
}

describe('bannerLinkTarget', () => {
  it('accepts in-app paths and http(s) links, and nothing else', () => {
    expect(bannerLinkTarget(' /products ')).toEqual({ kind: 'internal', url: '/products' });
    expect(bannerLinkTarget('/products?category=3#top')).toEqual({ kind: 'internal', url: '/products?category=3#top' });
    expect(bannerLinkTarget('https://example.com/sale')).toEqual({ kind: 'external', url: 'https://example.com/sale' });
    for (const url of ['', 'products', '//evil.example', '/\\evil.example', '/a b', 'javascript:alert(1)', 'ftp://x.example', 'https://']) {
      expect(bannerLinkTarget(url), url).toBeNull();
    }
  });
});

describe('BannerService', () => {
  let service: BannerService;
  let http: HttpTestingController;
  const image = new File(['png-bytes'], 'summer-sale.png', { type: 'image/png' });

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: API_BASE_URL, useValue: '/api' }],
    });
    service = TestBed.inject(BannerService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  describe('loadActive (Home)', () => {
    it('is an empty list for the API\'s "No active banners found" answer', () => {
      let banners: Banner[] | undefined;
      service.loadActive().subscribe((value) => (banners = value));
      const request = http.expectOne(ACTIVE_URL);
      expect(request.request.method).toBe('GET');
      request.flush(NO_ACTIVE_BANNERS);
      expect(banners).toEqual([]);
    });

    it('maps the contract fields and keeps the order the API sends (inactive banners left out)', () => {
      let banners: Banner[] = [];
      service.loadActive().subscribe((value) => (banners = value));
      http.expectOne(ACTIVE_URL).flush({
        STATUS: 'SUCCESS',
        COUNT: 5,
        DATA: [
          record(2, {
            BANNER_TITLE: ' Everything You Need ', BANNER_SUBTITLE: 'All in One Place',
            BANNER_DESCRIPTION: 'Fashion, Electronics, Home', BUTTON_TEXT: 'Shop Now', BUTTON_URL: '/products',
            DISPLAY_ORDER: '1', STATUS: '1', BANNER_TYPE: 'Hero_Slider',
          }),
          record(9, { STATUS: 0 }),
          record(1, { DISPLAY_ORDER: 2, BANNER_TYPE: 'promo_card' }),
          record(3, { BANNER_TYPE: null }),
          record(4, { BANNER_TYPE: undefined }),
        ],
      });
      expect(banners).toEqual([
        {
          id: 2, title: 'Everything You Need', subtitle: 'All in One Place', description: 'Fashion, Electronics, Home',
          buttonText: 'Shop Now', buttonUrl: '/products', displayOrder: 1, status: 1,
          type: 'hero_slider',
        },
        {
          id: 1, title: 'Title 1', subtitle: '', description: '', buttonText: '', buttonUrl: '', displayOrder: 2, status: 1,
          type: 'promo_card',
        },
        {
          id: 3, title: 'Title 3', subtitle: '', description: '', buttonText: '', buttonUrl: '', displayOrder: 3, status: 1,
          type: '',
        },
        {
          id: 4, title: 'Title 4', subtitle: '', description: '', buttonText: '', buttonUrl: '', displayOrder: 4, status: 1,
          type: '',
        },
      ]);
    });

    it('reads the image from the field it is sent in: an S3 key, a URL or an /uploads path', () => {
      let banners: Banner[] = [];
      service.loadActive().subscribe((value) => (banners = value));
      http.expectOne(ACTIVE_URL).flush({
        STATUS: 'SUCCESS',
        DATA: [
          record(1, { BANNER_IMAGE: 'banners/a1.png' }),
          record(2, { IMAGE_URL: 'https://cdn.example.com/b.webp' }),
          record(3, { banner_image: 'uploads/banners/c.jpg' }),
          record(4, { BANNER_IMAGE: 'banners/d.png', BANNER_IMAGE_URL: 'https://bucket.s3.amazonaws.com/banners/d.png?X-Amz=1' }),
          record(5, { BANNER_IMAGE: null, BUTTON_URL: 'https://example.com/not-an-image' }),
          record(6, { IMAGE: 'javascript:alert(1)' }),
        ],
      });
      expect(banners.map(({ id, imageKey, imageUrl, imagePath }) => ({ id, imageKey, imageUrl, imagePath }))).toEqual([
        { id: 1, imageKey: 'banners/a1.png', imageUrl: undefined, imagePath: undefined },
        { id: 2, imageKey: undefined, imageUrl: 'https://cdn.example.com/b.webp', imagePath: undefined },
        { id: 3, imageKey: undefined, imageUrl: undefined, imagePath: 'uploads/banners/c.jpg' },
        {
          id: 4, imageKey: 'banners/d.png', imageUrl: 'https://bucket.s3.amazonaws.com/banners/d.png?X-Amz=1',
          imagePath: undefined,
        },
        { id: 5, imageKey: undefined, imageUrl: undefined, imagePath: undefined },
        { id: 6, imageKey: undefined, imageUrl: undefined, imagePath: undefined },
      ]);
      expect(banners.map(bannerHasImage)).toEqual([true, true, true, true, false, false]);
    });

    it('reports a failed read and a banner without a BANNER_ID', () => {
      const errors: unknown[] = [];
      for (const body of [
        { STATUS: 'FAILED', MESSAGE: 'Banners are unavailable' },
        { STATUS: 'SUCCESS', DATA: 'banner' },
        { STATUS: 'SUCCESS', DATA: [{ BANNER_TITLE: 'No ID' }] },
      ]) {
        service.loadActive().subscribe({ error: (error: unknown) => errors.push(error) });
        http.expectOne(ACTIVE_URL).flush(body);
      }
      expect(errors).toEqual([
        new Error('Banners are unavailable'),
        new Error('The banner API returned an invalid banner list.'),
        new Error('The banner API returned a banner without a valid BANNER_ID.'),
      ]);
    });
  });

  describe('loadActiveByType (Home)', () => {
    it('uses the active type filter, excludes inactive and other types, and orders DISPLAY_ORDER with missing orders last', () => {
      let banners: Banner[] = [];
      service.loadActiveByType('hero_slider').subscribe((value) => (banners = value));
      const request = http.expectOne(typedBannersUrl('hero_slider'));
      expect(request.request.method).toBe('GET');
      request.flush({
        STATUS: 'SUCCESS',
        DATA: [
          record(8, { DISPLAY_ORDER: null, BANNER_TYPE: 'hero_slider' }),
          record(3, { DISPLAY_ORDER: 2, BANNER_TYPE: 'hero_slider' }),
          record(2, { DISPLAY_ORDER: 2, BANNER_TYPE: 'Hero_Slider' }),
          record(1, { DISPLAY_ORDER: 1, BANNER_TYPE: 'promo_card' }),
          record(4, { DISPLAY_ORDER: 0, STATUS: 0, BANNER_TYPE: 'hero_slider' }),
          record(7, { DISPLAY_ORDER: null, BANNER_TYPE: 'hero_slider' }),
        ],
      });
      expect(banners.map(({ id }) => id)).toEqual([2, 3, 7, 8]);
    });

    it('requests promo cards independently', () => {
      let banners: Banner[] = [];
      service.loadActiveByType('promo_card').subscribe((value) => (banners = value));
      http.expectOne(typedBannersUrl('promo_card')).flush({
        STATUS: 'SUCCESS',
        DATA: [record(4, { BANNER_TYPE: 'promo_card' }), record(5, { BANNER_TYPE: 'hero_slider' })],
      });
      expect(banners.map(({ id, type }) => [id, type])).toEqual([[4, 'promo_card']]);
    });
  });

  describe('loadPage (Admin listing)', () => {
    function loadPage(status: -1 | 0 | 1, limit: number, offset: number, body: object): BannerPage | undefined {
      let page: BannerPage | undefined;
      service.loadPage({ status, limit, offset }).subscribe((value) => (page = value));
      const request = http.expectOne(pageUrl(status, limit, offset));
      expect(request.request.method).toBe('GET');
      request.flush(body);
      return page;
    }

    it('sends BANNER_ID=-1 with the STATUS filter, LIMIT and OFFSET', () => {
      const page = loadPage(1, 5, 5, { STATUS: 'SUCCESS', COUNT: 2, DATA: [record(6), record(7)] });
      expect(page?.banners.map((banner) => banner.id)).toEqual([6, 7]);
      // A short page is the last one: 5 before it and 2 on it.
      expect(page).toEqual(expect.objectContaining({ total: 7, unpaged: false }));
    });

    it('takes COUNT as the total only when it can only be one', () => {
      const five = [1, 2, 3, 4, 5].map((id) => record(id));
      // COUNT more than the rows sent: the total.
      expect(loadPage(-1, 5, 0, { STATUS: 'SUCCESS', COUNT: 12, DATA: five })?.total).toBe(12);
      // COUNT of the page's own rows (or no COUNT): unknown.
      expect(loadPage(-1, 5, 0, { STATUS: 'SUCCESS', COUNT: 5, DATA: five })?.total).toBeNull();
      expect(loadPage(-1, 5, 5, { STATUS: 'SUCCESS', COUNT: 5, DATA: five })?.total).toBeNull();
      expect(loadPage(-1, 5, 5, { STATUS: 'SUCCESS', DATA: five })?.total).toBeNull();
      // Past the first page, COUNT equal to every banner so far is the total.
      expect(loadPage(-1, 5, 5, { STATUS: 'SUCCESS', COUNT: 10, DATA: five })?.total).toBe(10);
    });

    it('treats more rows than LIMIT as the whole (unpaged) list, and an empty page past the first as beyond the end', () => {
      const seven = [1, 2, 3, 4, 5, 6, 7].map((id) => record(id));
      expect(loadPage(-1, 5, 0, { STATUS: 'SUCCESS', COUNT: 7, DATA: seven })).toEqual(
        expect.objectContaining({ total: 7, unpaged: true }),
      );
      expect(loadPage(-1, 5, 10, NO_ACTIVE_BANNERS)).toEqual({ banners: [], total: null, unpaged: false });
      expect(loadPage(0, 5, 0, { STATUS: 'SUCCESS', COUNT: 0, DATA: null })).toEqual({ banners: [], total: 0, unpaged: false });
    });

    it('sends nothing for an invalid LIMIT or OFFSET', () => {
      let error: unknown;
      service.loadPage({ status: -1, limit: 0, offset: 0 }).subscribe({ error: (value: unknown) => (error = value) });
      expect(error).toBeInstanceOf(RangeError);
      http.expectNone(() => true);
    });
  });

  describe('insert / update / delete', () => {
    it('POSTs multipart/form-data: the contract\'s text fields, then the image file in `image`', () => {
      let message = '';
      service.insertBanner(FORM, image).subscribe((value) => (message = value));

      const request = http.expectOne('/api/banner/insert');
      expect(request.request.method).toBe('POST');
      // No Content-Type of its own: the browser sets multipart/form-data with its boundary.
      expect(request.request.headers.has('Content-Type')).toBe(false);
      expect(entries(request.request.body)).toEqual([
        ['BANNER_TITLE', 'Everything You Need'],
        ['BANNER_SUBTITLE', 'All in One Place'],
        ['BANNER_DESCRIPTION', 'Fashion, Electronics, Home'],
        ['BUTTON_TEXT', 'Shop Now'],
        ['BUTTON_URL', '/products'],
        ['DISPLAY_ORDER', '1'],
        ['STATUS', '1'],
        ['BANNER_TYPE', 'hero_slider'],
        ['image', 'file:summer-sale.png'],
      ]);
      const sent = (request.request.body as FormData).get('image') as File;
      expect([sent.name, sent.type, sent.size]).toEqual([image.name, image.type, image.size]);
      request.flush({ STATUS: 'SUCCESS', MESSAGE: 'Banner inserted successfully' });
      expect(message).toBe('Banner inserted successfully');
    });

    // CHANGED: also checks the replaced image's whole body and that it is the selected File (not a name or S3 key).
    it('PUTs banner/update without `image` when the image is kept, and with the File when it is replaced', () => {
      const messages: string[] = [];
      const value: BannerFormValue = {
        ...FORM, buttonText: '', buttonUrl: '', displayOrder: 3, status: 0, type: 'promo_card',
      };
      service.updateBanner(4, value).subscribe((message) => messages.push(message));
      const kept = http.expectOne('/api/banner/update');
      expect(kept.request.method).toBe('PUT');
      expect(kept.request.headers.has('Content-Type')).toBe(false);
      expect(entries(kept.request.body)).toEqual([
        ['BANNER_ID', '4'],
        ['BANNER_TITLE', 'Everything You Need'],
        ['BANNER_SUBTITLE', 'All in One Place'],
        ['BANNER_DESCRIPTION', 'Fashion, Electronics, Home'],
        // Cleared fields are sent empty, so the backend clears them.
        ['BUTTON_TEXT', ''],
        ['BUTTON_URL', ''],
        ['DISPLAY_ORDER', '3'],
        ['STATUS', '0'],
        ['BANNER_TYPE', 'promo_card'],
      ]);
      kept.flush({ STATUS: 'SUCCESS' });

      service.updateBanner(4, FORM, image).subscribe((message) => messages.push(message));
      const replaced = http.expectOne('/api/banner/update');
      expect(replaced.request.method).toBe('PUT');
      expect(replaced.request.headers.has('Content-Type')).toBe(false);
      expect(entries(replaced.request.body)).toEqual([
        ['BANNER_ID', '4'],
        ['BANNER_TITLE', 'Everything You Need'],
        ['BANNER_SUBTITLE', 'All in One Place'],
        ['BANNER_DESCRIPTION', 'Fashion, Electronics, Home'],
        ['BUTTON_TEXT', 'Shop Now'],
        ['BUTTON_URL', '/products'],
        ['DISPLAY_ORDER', '1'],
        ['STATUS', '1'],
        ['BANNER_TYPE', 'hero_slider'],
        ['image', 'file:summer-sale.png'],
      ]);
      const sentImage = (replaced.request.body as FormData).get('image');
      expect(sentImage).toBeInstanceOf(File);
      expect([(sentImage as File).name, (sentImage as File).type, (sentImage as File).size]).toEqual([image.name, image.type, image.size]);
      replaced.flush({ STATUS: 'SUCCESS', MESSAGE: 'Banner updated' });

      expect(messages).toEqual(['Banner updated successfully.', 'Banner updated']);
    });

    it('DELETEs with { BANNER_ID } as the body', () => {
      let message = '';
      service.deleteBanner(4).subscribe((value) => (message = value));
      const request = http.expectOne('/api/banner/delete');
      expect(request.request.method).toBe('DELETE');
      expect(request.request.body).toEqual({ BANNER_ID: 4 });
      request.flush({ STATUS: 'SUCCESS', MESSAGE: 'Banner deleted successfully' });
      expect(message).toBe('Banner deleted successfully');
    });

    it('sends nothing without a title, a valid display order, an image to add, or a valid ID', () => {
      const errors: unknown[] = [];
      const capture = { error: (error: unknown) => errors.push(error) };
      service.insertBanner({ ...FORM, title: '   ' }, image).subscribe(capture);
      service.insertBanner({ ...FORM, displayOrder: 0 }, image).subscribe(capture);
      service.insertBanner({ ...FORM, displayOrder: 1.5 }, image).subscribe(capture);
      service.insertBanner(FORM, null).subscribe(capture);
      service.insertBanner(FORM, new File([], 'empty.png', { type: 'image/png' })).subscribe(capture);
      service.updateBanner(0, FORM).subscribe(capture);
      service.deleteBanner(-1).subscribe(capture);

      expect(errors).toEqual([
        new RangeError('Banner title is required.'),
        new RangeError('Display order must be a whole number of 1 or more.'),
        new RangeError('Display order must be a whole number of 1 or more.'),
        new RangeError('A banner image is required.'),
        new RangeError('A banner image is required.'),
        new RangeError('Banner ID must be a positive safe integer.'),
        new RangeError('Banner ID must be a positive safe integer.'),
      ]);
      http.expectNone(() => true);
    });

    it('reports a failure sent with a success HTTP status, the API message of a failed request, and a too-large image', () => {
      let error: unknown;
      service.insertBanner(FORM, image).subscribe({ error: (value: unknown) => (error = value) });
      http.expectOne('/api/banner/insert').flush({ STATUS: 'FAILED', MESSAGE: 'Image is required' });
      expect(error).toEqual(new Error('Image is required'));

      service.deleteBanner(4).subscribe({ error: (value: unknown) => (error = value) });
      http.expectOne('/api/banner/delete').flush(
        { STATUS: 'FAILED', MESSAGE: 'Banner not found' },
        { status: 404, statusText: 'Not Found' },
      );
      expect(service.getErrorMessage(error)).toBe('Banner not found');

      service.updateBanner(4, FORM, image).subscribe({ error: (value: unknown) => (error = value) });
      http.expectOne('/api/banner/update').flush(null, { status: 413, statusText: 'Payload Too Large' });
      expect(service.getErrorMessage(error, 'The banner could not be updated.')).toBe(
        'The banner could not be updated. The image is larger than the server accepts.',
      );
    });

    // CHANGED (new): upload errors the server answers with an error page, an unsupported type, or no answer.
    it('reads an upload error from an Express error page, and explains an unsupported format or no connection', () => {
      const fallback = 'The banner could not be added.';
      const failWith = (body: string | null, status: number, statusText: string): string => {
        let error: unknown;
        service.insertBanner(FORM, image).subscribe({ error: (value: unknown) => (error = value) });
        http.expectOne('/api/banner/insert').flush(body, { status, statusText });
        return service.getErrorMessage(error, fallback);
      };
      const page = (line: string): string =>
        `<!DOCTYPE html><html lang="en"><head><title>Error</title></head><body><pre>${line}<br> &nbsp; &nbsp;at fileFilter (/app/routes/banner.js:12:9)<br> &nbsp; &nbsp;at next (/app/node_modules/multer/index.js:1:1)</pre></body></html>`;

      expect(failWith(page('MulterError: File too large'), 500, 'Internal Server Error')).toBe(`${fallback} File too large.`);
      expect(failWith(page('Error: Only image files (jpg, png, webp) are allowed!'), 500, 'Internal Server Error')).toBe(
        `${fallback} Only image files (jpg, png, webp) are allowed!`,
      );
      expect(failWith(page('Error: Can&#39;t store &quot;promo.svg&quot;'), 400, 'Bad Request')).toBe(
        `${fallback} Can't store "promo.svg".`,
      );
      // A page that only names the status, or a missing route, says nothing more.
      expect(failWith(page('Internal Server Error'), 500, 'Internal Server Error')).toBe(`${fallback} (HTTP 500)`);
      expect(failWith(page('Cannot POST /api/banner/insert'), 404, 'Not Found')).toBe(`${fallback} (HTTP 404)`);
      expect(failWith(null, 415, 'Unsupported Media Type')).toBe(`${fallback} The server does not accept this image format.`);

      let error: unknown;
      service.insertBanner(FORM, image).subscribe({ error: (value: unknown) => (error = value) });
      http.expectOne('/api/banner/insert').error(new ProgressEvent('error'), { status: 0 });
      expect(service.getErrorMessage(error, fallback)).toBe(`${fallback} Check your connection and try again.`);
    });
  });
});
