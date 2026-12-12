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

const PROMO_BANNERS_URL = '/api/banner/get?BANNER_ID=-1&STATUS=1&BANNER_TYPE=promo_card';
const CATEGORY_BANNERS_URL = '/api/banner/get?BANNER_ID=-1&STATUS=1&LIMIT=10&OFFSET=0&BANNER_TYPE=category';
const DEALS_URL = '/api/deals/get?LIMIT=10&OFFSET=0';
const CATEGORY_IMAGE_KEY = 'categories/fashion.png';
const SIGNED_CATEGORY_IMAGE = 'https://bucket.s3.ap-south-1.amazonaws.com/categories/fashion.png?X-Amz-Signature=test';

describe('Home', () => {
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

  const categoryCards = (): HTMLElement[] => Array.from(fixture.nativeElement.querySelectorAll('.category-listing .deal-category'));

  function flushPromoBanners(data: unknown[]): void {
    const request = http.expectOne(PROMO_BANNERS_URL);
    expect(request.request.method).toBe('GET');
    request.flush({ STATUS: 'SUCCESS', COUNT: data.length, DATA: data });
  }

  function flushCategoryBanners(): void {
    http.expectOne(CATEGORY_BANNERS_URL).flush({ STATUS: 'SUCCESS', COUNT: 0, DATA: [] });
  }

  async function flushCategoryImage(): Promise<void> {
    http.expectOne(`/api/s3/images/${CATEGORY_IMAGE_KEY}`).flush({
      success: true,
      folderName: 'categories',
      fileName: 'fashion.png',
      imageKey: CATEGORY_IMAGE_KEY,
      imageUrl: SIGNED_CATEGORY_IMAGE,
      expiresIn: 3600,
    });
    await settle();
  }

  function createHome(promoBanners: unknown[] = []): void {
    fixture = TestBed.createComponent(Home);
    fixture.detectChanges();
    flushPromoBanners(promoBanners);
    flushCategoryBanners();
    http.expectOne(DEALS_URL).flush({ success: true, message: 'Deals loaded', data: { active_offers: [], highest_priority_offer: null } });
    fixture.detectChanges();
  }

  function mountHomeWithDeals(activeOffers: unknown[], highestPriorityOffer: unknown = null): void {
    fixture.destroy();
    fixture = TestBed.createComponent(Home);
    fixture.detectChanges();
    flushPromoBanners([]);
    flushCategoryBanners();
    http.expectOne(DEALS_URL).flush({
      success: true,
      message: 'DEALS AND OFFERS FETCHED SUCCESSFULLY',
      data: { active_offers: activeOffers, highest_priority_offer: highestPriorityOffer },
    });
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
    // The hero, product sections and inquiry form load their own data; only Home's categories and promo cards are tested here.
    TestBed.overrideComponent(Home, {
      remove: { imports: [HeroBanner, HomeShowcases, SupplierInquiry] },
      add: { schemas: [NO_ERRORS_SCHEMA] },
    });
    await TestBed.compileComponents();
    http = TestBed.inject(HttpTestingController);
    createHome();
  });

  afterEach(() => http.verify());

  it('restores the previous category cards, responsive row, links, and dynamic category images', async () => {
    await flushCategories([
      { CATEGORY_ID: 7, CATEGORY_NAME: 'Fashion', CATEGORY_IMAGE: CATEGORY_IMAGE_KEY },
      { CATEGORY_ID: 8, CATEGORY_NAME: 'Books' },
    ]);

    expect(categoryCards().map((card) => card.querySelector('h2')?.textContent?.trim())).toEqual(['Fashion', 'Books']);
    expect(categoryCards()[0].getAttribute('href')).toContain('/products?category=7');
    expect(categoryCards()[0].querySelector('.deal-category__image-loading')).not.toBeNull();
    // CHANGED: a category without an image shows an empty image area (it showed a stock image).
    expect(categoryCards()[1].querySelector('img')).toBeNull();
    expect(categoryCards()[1].querySelector('.deal-category__image-empty')).not.toBeNull();

    await flushCategoryImage();
    expect(categoryCards()[0].querySelector('img')?.getAttribute('src')).toBe(SIGNED_CATEGORY_IMAGE);
    expect(categoryCards()[0].querySelector('.deal-category__image-empty')).toBeNull();
    const row = fixture.nativeElement.querySelector('.category-listing .deals__items') as HTMLElement;
    expect(row.classList.contains('row-cols-2')).toBe(true);
    expect(row.classList.contains('row-cols-sm-3')).toBe(true);
    expect(row.classList.contains('row-cols-lg-5')).toBe(true);
  });

  // CHANGED (new): never a stock, default or placeholder image for a category: an empty area of the image's size.
  it('shows an empty image area, and never a stock image, for every category whose image is missing or unusable', async () => {
    const s3Request = (key: string) => http.expectOne((request) => request.url.endsWith(`/s3/images/${key}`));
    const signed = (key: string, version: number) => `https://bucket.s3.ap-south-1.amazonaws.com/${key}?v=${version}`;
    const signedReply = (key: string, version: number) => ({
      success: true, imageKey: key, imageUrl: signed(key, version), expiresIn: 3600,
    });
    await flushCategories([
      { CATEGORY_ID: 1, CATEGORY_NAME: 'Null image', CATEGORY_IMAGE: null },
      { CATEGORY_ID: 2, CATEGORY_NAME: 'Empty image', CATEGORY_IMAGE: '' },
      { CATEGORY_ID: 3, CATEGORY_NAME: 'Blank image', CATEGORY_IMAGE: '   ' },
      { CATEGORY_ID: 4, CATEGORY_NAME: 'No image field' },
      { CATEGORY_ID: 5, CATEGORY_NAME: 'Unsigned key', CATEGORY_IMAGE: 'categories/missing.png' },
      { CATEGORY_ID: 6, CATEGORY_NAME: 'Broken file', CATEGORY_IMAGE: 'categories/broken.png' },
      { CATEGORY_ID: 7, CATEGORY_NAME: 'Fashion', CATEGORY_IMAGE: CATEGORY_IMAGE_KEY },
    ]);
    // The S3 API cannot sign one image; another signs but the browser cannot show it, even after one fresh URL.
    s3Request('categories/missing.png').flush('Not found', { status: 404, statusText: 'Not Found' });
    s3Request('categories/broken.png').flush(signedReply('categories/broken.png', 1));
    await flushCategoryImage();
    const card = (name: string) => categoryCards().find((item) => item.querySelector('h2')?.textContent?.trim() === name)!;
    card('Broken file').querySelector('img')!.dispatchEvent(new Event('error'));
    await settle();
    s3Request('categories/broken.png').flush(signedReply('categories/broken.png', 2));
    await settle();
    expect(card('Broken file').querySelector('img')?.getAttribute('src')).toBe(signed('categories/broken.png', 2));
    card('Broken file').querySelector('img')!.dispatchEvent(new Event('error'));
    await settle();

    const missing = ['Null image', 'Empty image', 'Blank image', 'No image field', 'Unsigned key', 'Broken file'];
    expect(categoryCards()).toHaveLength(7);
    for (const name of missing) {
      const item = card(name);
      expect(item.querySelector('img'), name).toBeNull();
      expect(item.querySelector('.deal-category__image-loading'), name).toBeNull();
      expect(item.querySelector('.deal-category__image-empty')?.getAttribute('aria-hidden'), name).toBe('true');
      // The name, the link and Shop now, as for a category with an image.
      expect(item.getAttribute('href'), name).toContain('/products?category=');
      expect(item.querySelector('.deal-category__discount')?.textContent?.trim(), name).toBe('Shop now');
    }
    // A category with a valid image is unchanged.
    expect(card('Fashion').querySelector('img')?.getAttribute('src')).toBe(SIGNED_CATEGORY_IMAGE);
    expect(card('Fashion').querySelector('.deal-category__image-empty')).toBeNull();
    // No stock image anywhere in the section.
    const section = fixture.nativeElement.querySelector('.category-listing') as HTMLElement;
    expect([...section.querySelectorAll('img')].map((img) => img.getAttribute('src'))).toEqual([SIGNED_CATEGORY_IMAGE]);
  });

  it('uses the historical category fallback and retry state when category loading fails', async () => {
    http.expectOne((request) => request.url.endsWith('/all_category/get'))
      .flush('Categories unavailable', { status: 500, statusText: 'Server Error' });
    await settle();

    expect(fixture.nativeElement.querySelector('.category-listing [role="alert"]')?.textContent).toContain('Categories unavailable');
    expect(fixture.nativeElement.querySelector('.category-listing [role="alert"] button')?.textContent).toContain('Try again');
  });

  it('loads promo cards independently, filters and orders them, and renders their API content and links', async () => {
    fixture.destroy();
    createHome([
      {
        BANNER_ID: 6, BANNER_TYPE: 'promo_card', STATUS: 1, DISPLAY_ORDER: 2,
        BANNER_TITLE: 'Later promo', BANNER_SUBTITLE: 'Second subtitle', BANNER_DESCRIPTION: 'Second description',
        BUTTON_TEXT: 'Visit partner', BUTTON_URL: 'https://partner.example/sale',
        BANNER_IMAGE_URL: 'https://cdn.example/later.png',
      },
      {
        BANNER_ID: 2, BANNER_TYPE: 'promo_card', STATUS: 1, DISPLAY_ORDER: 1,
        BANNER_TITLE: 'First promo', BANNER_SUBTITLE: 'First subtitle', BANNER_DESCRIPTION: 'First description',
        BUTTON_TEXT: 'Shop now', BUTTON_URL: '/products', BANNER_IMAGE_URL: 'https://cdn.example/first.png',
      },
      {
        BANNER_ID: 1, BANNER_TYPE: 'hero_slider', STATUS: 1, DISPLAY_ORDER: 0,
        BANNER_TITLE: 'Must not appear', BANNER_IMAGE_URL: 'https://cdn.example/hero.png',
      },
      {
        BANNER_ID: 8, BANNER_TYPE: 'promo_card', STATUS: 0, DISPLAY_ORDER: 0,
        BANNER_TITLE: 'Inactive promo',
      },
    ]);
    await flushCategories([]);

    const promoCards: HTMLElement[] = Array.from(fixture.nativeElement.querySelectorAll('.promo'));
    expect(promoCards).toHaveLength(2);
    expect(promoCards.every((card) => card.classList.contains('promo--image'))).toBe(true);
    expect(promoCards.every((card) => !card.querySelector('.promo__copy, h2, p, .btn'))).toBe(true);
    expect(promoCards[0].querySelector('img')?.getAttribute('src')).toBe('https://cdn.example/first.png');
    expect(promoCards[0].querySelector('img')?.getAttribute('alt')).toBe('');
    expect(promoCards[0].querySelector('a.promo__image-link')?.getAttribute('href')).toBe('/products');
    expect(promoCards[0].querySelector('a.promo__image-link')?.getAttribute('aria-label')).toBe(
      'First promo. First subtitle. First description. Shop now',
    );
    expect(promoCards[1].querySelector('img')?.getAttribute('src')).toBe('https://cdn.example/later.png');
    expect(promoCards[1].querySelector('a.promo__image-link')?.getAttribute('href')).toBe('https://partner.example/sale');
    expect(promoCards[1].querySelector('a.promo__image-link')?.getAttribute('target')).toBe('_blank');
    expect(fixture.nativeElement.textContent).not.toContain('Must not appear');
  });

  it('uses the banner text and button only when a promo image is unavailable', async () => {
    fixture.destroy();
    createHome([{
      BANNER_ID: 12, BANNER_TYPE: 'promo_card', STATUS: 1, DISPLAY_ORDER: 1,
      BANNER_TITLE: 'Text fallback', BANNER_SUBTITLE: 'Fallback subtitle',
      BANNER_DESCRIPTION: 'Fallback description', BUTTON_TEXT: 'Shop', BUTTON_URL: '/products',
    }]);
    await flushCategories([]);

    const card = fixture.nativeElement.querySelector('.promo') as HTMLElement;
    expect(card.classList.contains('promo--image')).toBe(false);
    expect(card.querySelector('img, .promo__art-loading')).toBeNull();
    expect(card.querySelector('h2')?.textContent?.trim()).toBe('Text fallback');
    expect(card.querySelector('.promo__subtitle')?.textContent?.trim()).toBe('Fallback subtitle');
    expect(card.querySelector('.promo__copy p:not(.promo__subtitle)')?.textContent?.trim()).toBe('Fallback description');
    expect(card.querySelector('.promo__copy .btn')?.getAttribute('href')).toBe('/products');
  });

  it('shows only the highest-priority active offer beside the categories', async () => {
    const featured = {
      OFFER_ID: 41, OFFER_NAME: 'New Year Sale', OFFER_CODE: 'NEWYEAR20', OFFER_TYPE: 'PERCENTAGE',
      DISCOUNT_VALUE: '20.00', MINIMUM_ORDER_AMOUNT: '1000.00', MAXIMUM_DISCOUNT: '500.00',
      START_DATE: '2026-12-01T00:00:00.000Z', END_DATE: '2099-12-13T08:26:29.000Z',
      REMAINING_DAYS: 2, TIME_REMAINING: '1 Days 23 Hours 58 Minutes 56 Seconds',
    };
    const second = {
      ...featured, OFFER_ID: 42, OFFER_NAME: 'Mega Shopping Sale', OFFER_CODE: 'MEGA30',
      DISCOUNT_VALUE: '30.00', MINIMUM_ORDER_AMOUNT: '2000.00', MAXIMUM_DISCOUNT: '800.00',
    };
    mountHomeWithDeals([featured, second], featured);
    await flushCategories([]);

    const root = fixture.nativeElement as HTMLElement;
    const offer = root.querySelector('.ending-offer') as HTMLElement;
    expect(root.querySelector('.home-highlights .category-listing')).not.toBeNull();
    expect(offer.querySelector('.ending-offer__name')?.textContent?.trim()).toBe('New Year Sale');
    expect(offer.textContent).toContain('20% off');
    expect(offer.textContent).toContain('Code: NEWYEAR20');
    expect(offer.textContent).toContain('Expires:');
    expect(offer.querySelector('.deals__timer')?.querySelectorAll('span')).toHaveLength(4);
    expect(offer.textContent).not.toContain('Mega Shopping Sale');
    expect(root.querySelector('.home-highlights')?.classList.contains('row')).toBe(true);
    expect(root.querySelector('.home-highlights')?.firstElementChild).toBe(offer);
    expect(root.querySelector('.category-listing')?.classList.contains('col-lg-8')).toBe(true);
    expect(offer.classList.contains('col-lg-4')).toBe(true);
  });

  it('does not substitute another offer when the API has no active highest-priority offer', async () => {
    const now = {
      OFFER_ID: 50, OFFER_NAME: 'Valid sale', OFFER_CODE: 'VALID', OFFER_TYPE: 'FIXED_AMOUNT',
      DISCOUNT_VALUE: '250', MINIMUM_ORDER_AMOUNT: '1000', MAXIMUM_DISCOUNT: null,
      START_DATE: '2026-12-01T00:00:00.000Z', END_DATE: '2099-12-13T08:26:29.000Z', REMAINING_DAYS: 2,
      TIME_REMAINING: '2 Days',
    };
    mountHomeWithDeals([
      now,
      { ...now, OFFER_ID: 51, OFFER_NAME: 'Expired sale', END_DATE: '2020-01-01T00:00:00.000Z' },
      { ...now, OFFER_ID: 52, OFFER_NAME: 'Inactive sale', STATUS: 'INACTIVE' },
    ]);
    await flushCategories([]);

    const offer = fixture.nativeElement.querySelector('.ending-offer') as HTMLElement;
    expect(offer.querySelector('.ending-offer__name')).toBeNull();
    expect(offer.textContent).toContain('There are no active offers right now.');
  });

  it('shows a graceful empty state and a retryable API error without static offers', async () => {
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.ending-offer__state')?.textContent).toContain('There are no active offers');

    fixture.destroy();
    fixture = TestBed.createComponent(Home);
    fixture.detectChanges();
    flushPromoBanners([]);
    flushCategoryBanners();
    http.expectOne(DEALS_URL).flush({ message: 'Deals unavailable' }, { status: 500, statusText: 'Server Error' });
    await flushCategories([]);
    await settle();
    expect(fixture.nativeElement.querySelector('.ending-offer__state[role="alert"]')?.textContent).toContain('Deals unavailable');

    (fixture.nativeElement.querySelector('.ending-offer__state button') as HTMLButtonElement).click();
    fixture.detectChanges();
    http.expectOne(DEALS_URL).flush({ success: true, data: { active_offers: [], highest_priority_offer: null } });
    await settle();
    expect(fixture.nativeElement.querySelector('.ending-offer__state')?.textContent).toContain('There are no active offers');
  });

  it('shows promo loading and error states and can retry the independent request', async () => {
    fixture.destroy();
    fixture = TestBed.createComponent(Home);
    fixture.detectChanges();
    flushCategoryBanners();
    http.expectOne(DEALS_URL).flush({ success: true, data: { active_offers: [], highest_priority_offer: null } });
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.promo__state[role="status"]')?.textContent).toContain('Loading');

    http.expectOne(PROMO_BANNERS_URL).flush('Server error', { status: 500, statusText: 'Server Error' });
    await flushCategories([]);
    await settle();
    expect(root.querySelector('.promo__state[role="alert"]')?.textContent).toContain('Server error');

    (root.querySelector('.promo__state button') as HTMLButtonElement).click();
    fixture.detectChanges();
    flushPromoBanners([]);
    await settle();
    expect(root.querySelector('.promo__state')?.textContent).toContain('No featured collections available.');
  });
});
