import { NO_ERRORS_SCHEMA } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API_BASE_URL, S3_API_BASE_URL } from '@core/config/api.config';
import { HeroBanner } from '../../components/hero-banner/hero-banner';
import { HomeShowcases } from '../../components/home-showcases/home-showcases';
import { SupplierInquiry } from '../../components/supplier-inquiry/supplier-inquiry';
import { Home } from './home';

// CHANGED (new): the Home category section shows each category's own image (CATEGORY_IMAGE from all_category/get).

const FALLBACK = 'images/latest-gadgets.svg';
const FASHION_KEY = 'categories/9210035e12d5f8ee185b4b73febb919f.png';
const TOYS_KEY = 'categories/bc4be536708a4a133f9c18b99217ba51.webp';
const LEGACY_PATH = 'uploads/categories/sofa.png';
const SIGNED = (key: string, version = 1): string =>
  `https://bucket.s3.ap-south-1.amazonaws.com/${key}?X-Amz-Signature=sig${version}`;
const signedResponse = (key: string, version = 1) => ({
  success: true, folderName: key.split('/')[0], fileName: key.split('/')[1], imageKey: key,
  imageUrl: SIGNED(key, version), expiresIn: 3600,
});
const CATEGORIES = [
  { CATEGORY_ID: 7, CATEGORY_NAME: 'Fashion', CATEGORY_IMAGE: FASHION_KEY },
  { CATEGORY_ID: 8, CATEGORY_NAME: 'Furniture', CATEGORY_IMAGE: LEGACY_PATH },
  { CATEGORY_ID: 9, CATEGORY_NAME: 'Toys', CATEGORY_IMAGE: TOYS_KEY },
  { CATEGORY_ID: 10, CATEGORY_NAME: 'Books', CATEGORY_IMAGE: null },
  // Same image as Fashion: one request for both.
  { CATEGORY_ID: 11, CATEGORY_NAME: 'Kids Fashion', CATEGORY_IMAGE: FASHION_KEY },
];

describe('Home categories', () => {
  let fixture: ComponentFixture<Home>;
  let http: HttpTestingController;

  async function settle(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function flushCategories(data: unknown[]): Promise<void> {
    http.expectOne((request) => request.url.endsWith('/all_category/get')).flush({ status: 'SUCCESS', data });
    await settle();
  }

  async function flushImages(keys: string[], version = 1): Promise<void> {
    for (const key of keys) http.expectOne(`/api/s3/images/${key}`).flush(signedResponse(key, version));
    await settle();
  }

  const cards = (): HTMLElement[] => Array.from(fixture.nativeElement.querySelectorAll('.deal-category'));
  /** Each category card's image: its src, or "loading" while its S3 URL loads. */
  const cardImages = (): string[] =>
    cards().map((card) => card.querySelector('img')?.getAttribute('src')
      ?? (card.querySelector('.deal-category__image-loading') ? 'loading' : ''));
  const cardImage = (name: string): HTMLImageElement =>
    cards().find((card) => card.querySelector('h2')?.textContent?.trim() === name)!.querySelector('img')!;

  function createHome(): void {
    fixture = TestBed.createComponent(Home);
    fixture.detectChanges();
  }

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      imports: [Home],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: API_BASE_URL, useValue: '/api' },
        { provide: S3_API_BASE_URL, useValue: '/api' },
      ],
    });
    // The banner, product sections and inquiry form load their own data; only the category section is tested here.
    TestBed.overrideComponent(Home, {
      remove: { imports: [HeroBanner, HomeShowcases, SupplierInquiry] },
      add: { schemas: [NO_ERRORS_SCHEMA] },
    });
    await TestBed.compileComponents();
    http = TestBed.inject(HttpTestingController);
    createHome();
  });

  afterEach(() => http.verify());

  it('shows each category its own S3 image, with one signed-URL request per distinct key', async () => {
    await flushCategories(CATEGORIES);
    expect(cards().map((card) => card.querySelector('h2')?.textContent?.trim())).toEqual([
      'Fashion', 'Furniture', 'Toys', 'Books', 'Kids Fashion',
    ]);
    expect(cardImages()).toEqual(['loading', `/${LEGACY_PATH}`, 'loading', FALLBACK, 'loading']);

    // expectOne fails if a key (Fashion's, shared by Kids Fashion) is requested twice; the legacy path never is.
    await flushImages([FASHION_KEY, TOYS_KEY]);
    http.expectNone((request) => request.url.includes('/s3/images/uploads'));

    expect(cardImages()).toEqual([SIGNED(FASHION_KEY), `/${LEGACY_PATH}`, SIGNED(TOYS_KEY), FALLBACK, SIGNED(FASHION_KEY)]);
    // The names are the card's text, so the images stay decorative.
    expect(cards().every((card) => card.querySelector('img')?.getAttribute('alt') === '')).toBe(true);
  });

  it('shows the stock image for every category, with no S3 request, when the API sends no CATEGORY_IMAGE', async () => {
    await flushCategories([{ CATEGORY_ID: 1, CATEGORY_NAME: 'Electronics' }, { CATEGORY_ID: 2, CATEGORY_NAME: 'Fashion' }]);

    http.expectNone((request) => request.url.includes('/s3/images/'));
    expect(cardImages()).toEqual([FALLBACK, FALLBACK]);
  });

  it('gets one fresh URL when an image fails to display, then shows the stock image', async () => {
    await flushCategories(CATEGORIES.slice(0, 3));
    await flushImages([FASHION_KEY, TOYS_KEY]);

    cardImage('Fashion').dispatchEvent(new Event('error'));
    await settle();
    expect(cardImages()[0]).toBe('loading');
    await flushImages([FASHION_KEY], 2);
    expect(cardImages()[0]).toBe(SIGNED(FASHION_KEY, 2));

    cardImage('Fashion').dispatchEvent(new Event('error'));
    await settle();
    http.expectNone((request) => request.url.includes('/s3/images/'));
    expect(cardImages()).toEqual([FALLBACK, `/${LEGACY_PATH}`, SIGNED(TOYS_KEY)]);
  });

  it('shows the stock image when a legacy image file is missing', async () => {
    await flushCategories(CATEGORIES.slice(1, 2));

    cardImage('Furniture').dispatchEvent(new Event('error'));
    await settle();

    http.expectNone((request) => request.url.includes('/s3/images/'));
    expect(cardImages()).toEqual([FALLBACK]);
  });

  it('shows the stock image when the image API fails', async () => {
    await flushCategories(CATEGORIES.slice(0, 3));
    http.expectOne(`/api/s3/images/${FASHION_KEY}`).flush('Server error', { status: 500, statusText: 'Server Error' });
    await flushImages([TOYS_KEY]);

    expect(cardImages()).toEqual([FALLBACK, `/${LEGACY_PATH}`, SIGNED(TOYS_KEY)]);
  });

  it('reuses the cached category list and signed URLs when Home is opened again', async () => {
    await flushCategories(CATEGORIES);
    await flushImages([FASHION_KEY, TOYS_KEY]);
    fixture.destroy();

    createHome();
    await settle();

    http.expectNone((request) => request.url.endsWith('/all_category/get') || request.url.includes('/s3/images/'));
    expect(cardImages()).toEqual([SIGNED(FASHION_KEY), `/${LEGACY_PATH}`, SIGNED(TOYS_KEY), FALLBACK, SIGNED(FASHION_KEY)]);
  });
});
