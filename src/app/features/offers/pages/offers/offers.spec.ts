import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API_BASE_URL } from '@core/config/api.config';
import { AuthService } from '@core/services/auth.service';
import { ToastService } from '@core/services/toast.service';
import { Offers } from './offers';

// CHANGED: the page lists offer_discount/get for a signed-in customer (it used to show demo offers to everyone).
const OFFERS_URL = '/api/offer_discount/get?OFFER_ID=-1&LIMIT=50&OFFSET=0';

/** Dates at 12:00 IST (06:30 UTC), so they read the same day in any time zone. */
const at = (day: string): string => `${day}T06:30:00.000Z`;

/** Offer 6 (two products of one category, so two rows), a fixed-amount offer, an expired one and an inactive one. */
const OFFER_ROWS = [
  {
    OFFER_ID: 6, OFFER_NAME: 'Diwali Special Offer', OFFER_CODE: 'DIWALI2028', OFFER_TYPE: 'PERCENTAGE',
    DISCOUNT_VALUE: '20.00', MINIMUM_ORDER_AMOUNT: '500.00', MAXIMUM_DISCOUNT: '200.00',
    START_DATE: at('2026-11-20'), END_DATE: at('2026-12-31'),
    PRODUCT_ID: 24, PRODUCT_NAME: 'Realme Narzo 70', CATEGORY_ID: 3, CATEGORY_NAME: 'Electronics', STATUS: 'ACTIVE',
    OFFER_IMAGE: 'offer-images/diwali.jpg',
    OFFER_IMAGE_URL: 'https://images.example/diwali-offer.jpg',
    BANNER_IMAGE: 'offer-banners/diwali.jpg',
    BANNER_IMAGE_URL: 'https://images.example/diwali.jpg',
    BANNER_TITLE: 'Diwali savings',
    BANNER_DESCRIPTION: 'Celebrate with exclusive deals.',
    BANNER_TAG: 'Special for Diwali',
    BANNER_TEXT: 'Shop more, save more',
  },
  {
    OFFER_ID: 6, OFFER_NAME: 'Diwali Special Offer', OFFER_CODE: 'DIWALI2028', OFFER_TYPE: 'PERCENTAGE',
    DISCOUNT_VALUE: '20.00', MINIMUM_ORDER_AMOUNT: '500.00', MAXIMUM_DISCOUNT: '200.00',
    START_DATE: at('2026-11-20'), END_DATE: at('2026-12-31'),
    PRODUCT_ID: 22, PRODUCT_NAME: 'OnePlus Nord CE 4', CATEGORY_ID: 3, CATEGORY_NAME: 'Electronics', STATUS: 'ACTIVE',
  },
  // The backend's name for a fixed-amount type is not documented; any type other than PERCENTAGE is an amount.
  {
    OFFER_ID: 7, OFFER_NAME: 'Tissue Saver', OFFER_CODE: 'SAVE50', OFFER_TYPE: 'FIXED_AMOUNT',
    DISCOUNT_VALUE: '50.00', MINIMUM_ORDER_AMOUNT: '300.00', MAXIMUM_DISCOUNT: null,
    START_DATE: at('2026-12-01'), END_DATE: at('2026-12-15'),
    PRODUCT_ID: 18, PRODUCT_NAME: 'tissuee', CATEGORY_ID: 5, CATEGORY_NAME: 'Home', STATUS: 'ACTIVE',
  },
  {
    OFFER_ID: 8, OFFER_NAME: 'October Audio Week', OFFER_CODE: 'AUDIO10', OFFER_TYPE: 'PERCENTAGE',
    DISCOUNT_VALUE: '10.00', MINIMUM_ORDER_AMOUNT: '1000.00', MAXIMUM_DISCOUNT: '300.00',
    START_DATE: at('2026-10-01'), END_DATE: at('2026-10-31'),
    PRODUCT_ID: 19, PRODUCT_NAME: 'Ear Buds', CATEGORY_ID: 4, CATEGORY_NAME: 'Audio', STATUS: 'ACTIVE',
  },
  {
    OFFER_ID: 9, OFFER_NAME: 'Withdrawn Offer', OFFER_CODE: 'GONE', OFFER_TYPE: 'PERCENTAGE',
    DISCOUNT_VALUE: '5.00', MINIMUM_ORDER_AMOUNT: '0.00', MAXIMUM_DISCOUNT: null,
    START_DATE: at('2026-11-01'), END_DATE: at('2026-12-31'),
    PRODUCT_ID: 20, PRODUCT_NAME: 'Samsung Galaxy S25', CATEGORY_ID: 3, CATEGORY_NAME: 'Electronics', STATUS: 'INACTIVE',
  },
];

/** `count` single-product percentage offers named "Offer 1"… (all active). */
function manyOffers(count: number): Record<string, unknown>[] {
  return Array.from({ length: count }, (_, index) => ({
    ...OFFER_ROWS[0],
    OFFER_ID: 100 + index,
    OFFER_NAME: `Offer ${index + 1}`,
    OFFER_CODE: `CODE${index + 1}`,
    PRODUCT_ID: 200 + index,
    PRODUCT_NAME: `Product ${index + 1}`,
  }));
}

function tokenWithClaims(claims: Record<string, unknown>): string {
  return `header.${btoa(JSON.stringify(claims)).replace(/=/g, '')}.signature`;
}

describe('Offers', () => {
  let fixture: ComponentFixture<Offers>;
  let root: HTMLElement;
  let http: HttpTestingController;

  const text = (element: Element | null = root): string => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const cards = (): HTMLElement[] => Array.from(root.querySelectorAll<HTMLElement>('.offer'));
  const titles = (): string[] => cards().map((card) => text(card.querySelector('h3')));
  const promoSlides = (): HTMLElement[] => Array.from(root.querySelectorAll<HTMLElement>('.offers__promo-banner-slide'));
  const currentPromoSlide = (): HTMLElement => promoSlides().find((slide) => !slide.hasAttribute('aria-hidden'))!;
  const bannerButton = (label: string): HTMLButtonElement =>
    root.querySelector(`.offers__promo-banner button[aria-label="${label}"]`) as HTMLButtonElement;

  function signIn(userType: 'CUSTOMER' | 'SELLER'): void {
    TestBed.inject(AuthService).setSession(
      { id: '3', email: '', firstName: 'pooja123', lastName: '', userType },
      tokenWithClaims(userType === 'CUSTOMER' ? { USER_ID: 3, CUSTOMER_ID: 1 } : { USER_ID: 3, SELLER_ID: 2 }),
    );
  }

  async function open(): Promise<void> {
    fixture = TestBed.createComponent(Offers);
    fixture.detectChanges();
    await fixture.whenStable();
    root = fixture.nativeElement as HTMLElement;
  }

  /** Opens the page as a customer and answers its offer_discount/get request with these rows. */
  async function openWithOffers(rows: Record<string, unknown>[]): Promise<void> {
    signIn('CUSTOMER');
    await open();
    http.expectOne(OFFERS_URL).flush({ status: 'SUCCESS', data: rows });
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    localStorage.clear();
    // Only Date is faked: "now" is 24 Nov 2026, 12:00 IST.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(at('2026-11-24')));
    await TestBed.configureTestingModule({
      imports: [Offers],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: API_BASE_URL, useValue: '/api' },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    // Also fails if a guest or non-customer page sent a request.
    http.verify();
    fixture?.destroy();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('asks a guest to sign in (returning to Offers) and does not call the offers API', async () => {
    await open();

    expect(root.querySelector('h1')?.textContent).toContain('Offers & Discounts');
    expect(text(root.querySelector('.offers__state'))).toContain('Sign in to see your offers');
    expect(root.querySelector('.offers__state a')?.getAttribute('href')).toBe('/auth/login?returnUrl=%2Foffers');
    expect(cards()).toHaveLength(0);
  });

  it('tells a signed-in seller that offers are for customer accounts, without calling the API', async () => {
    signIn('SELLER');
    await open();

    expect(text(root.querySelector('.offers__state'))).toContain('Offers are for customer accounts');
    expect(root.querySelector('.offers__state a')).toBeNull();
  });

  it('loads offers and displays the active offer banner without overlaying banner text', async () => {
    signIn('CUSTOMER');
    await open();
    expect(text(root.querySelector('[role="status"]'))).toContain('Loading offers');

    const request = http.expectOne(OFFERS_URL);
    expect(request.request.method).toBe('GET');
    request.flush({ status: 'SUCCESS', data: OFFER_ROWS });
    await fixture.whenStable();
    fixture.detectChanges();

    expect(titles()).toEqual(['Diwali Special Offer', 'Tissue Saver', 'October Audio Week', 'Withdrawn Offer']);
    expect(root.querySelector('.offers__banner')).toBeNull();
    expect((root.querySelector('.offers__promo-banner img') as HTMLImageElement).src).toContain('https://images.example/diwali.jpg');
    expect((root.querySelector('.offers__promo-banner img') as HTMLImageElement).alt).toBe('Diwali savings');
    expect(text(root.querySelector('.offers__promo-banner figcaption'))).toContain('Celebrate with exclusive deals.');
    expect(root.querySelectorAll('.offers__promo-banner-arrow, .offers__promo-banner-dot, .offers__promo-banner-pause')).toHaveLength(0);
    const [diwali, saver, audio] = cards();
    expect(diwali.classList.contains('offer--has-image')).toBe(true);
    const offerImage = diwali.querySelector('.offer__image img') as HTMLImageElement;
    expect(offerImage.src).toContain('https://images.example/diwali-offer.jpg');
    expect(offerImage.alt).toBe('Diwali Special Offer offer image');
    expect(saver.querySelector('.offer__image')).toBeNull();
    offerImage.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(diwali.querySelector('.offer__image')).toBeNull();
    expect(root.querySelector('.offers__promo-banner img')).not.toBeNull();
    // Percentage with a cap: both of its products, its one category.
    expect(text(diwali.querySelector('.offer__code-text'))).toBe('DIWALI2028');
    const details = (card: HTMLElement): string[][] =>
      Array.from(card.querySelectorAll('.offer__details > div'), (cell) => [text(cell.querySelector('dt')), text(cell.querySelector('dd'))]);
    expect(details(diwali)).toEqual([
      ['Offer Type', 'Percentage'],
      ['Discount Value', '20%'],
      ['Min. Order Amount', '₹500'],
      ['Max. Discount', '₹200'],
      ['Start Date', '20 Nov 2026'],
      ['End Date', '31 Dec 2026'],
      // The first product and how many more; the full list opens with the arrow.
      ['Applicable Products', 'Realme Narzo 70 + 1 more'],
      ['Applicable Categories', 'Electronics'],
    ]);
    expect(text(diwali.querySelector('app-badge'))).toBe('Active');

    // Fixed amount without a cap, not started yet.
    expect(details(saver).slice(0, 4)).toEqual([
      ['Offer Type', 'Fixed Amount'],
      ['Discount Value', '₹50'],
      ['Min. Order Amount', '₹300'],
      ['Max. Discount', '—'],
    ]);
    expect(text(saver.querySelector('app-badge'))).toBe('Upcoming');
    expect(text(audio.querySelector('app-badge'))).toBe('Expired');
    expect(text(cards()[3].querySelector('app-badge'))).toBe('Inactive');
    expect(root.textContent).not.toContain('FESTIVE20');
  });

  it('does not use an upcoming offer banner when there is no active offer banner', async () => {
    const rows = OFFER_ROWS.map((row) => {
      const {
        BANNER_IMAGE: _bannerImage,
        BANNER_IMAGE_URL: _bannerImageUrl,
        BANNER_TITLE: _bannerTitle,
        BANNER_DESCRIPTION: _bannerDescription,
        BANNER_TAG: _bannerTag,
        BANNER_TEXT: _bannerText,
        ...withoutBanner
      } = row;
      return Number(row['OFFER_ID']) === 7
        ? { ...withoutBanner, BANNER_IMAGE_URL: 'https://images.example/upcoming.jpg', BANNER_TITLE: 'Upcoming banner' }
        : withoutBanner;
    });
    await openWithOffers(rows);

    expect(root.querySelector('.offers__promo-banner')).toBeNull();
    expect(root.querySelector('.offers__promo-banner-loading')).toBeNull();
  });

  it('slides through every active banner with accessible controls and touch swipes', async () => {
    const activeBanner = {
      ...OFFER_ROWS[0],
      OFFER_ID: 10,
      OFFER_NAME: 'New Year Sale',
      OFFER_CODE: 'NEWYEAR',
      BANNER_IMAGE_URL: 'https://images.example/new-year.jpg',
      BANNER_TITLE: 'New Year savings',
      PRODUCT_ID: 30,
      PRODUCT_NAME: 'New Year product',
    };
    const upcomingBanner = {
      ...activeBanner,
      OFFER_ID: 11,
      START_DATE: at('2026-12-01'),
      BANNER_IMAGE_URL: 'https://images.example/upcoming.jpg',
      BANNER_TITLE: 'Upcoming banner',
    };
    const inactiveBanner = {
      ...activeBanner,
      OFFER_ID: 12,
      STATUS: 'INACTIVE',
      BANNER_IMAGE_URL: 'https://images.example/inactive.jpg',
      BANNER_TITLE: 'Inactive banner',
    };
    await openWithOffers([...OFFER_ROWS, activeBanner, upcomingBanner, inactiveBanner]);

    expect(root.querySelector('.offers__promo-banner')?.getAttribute('aria-roledescription')).toBe('carousel');
    expect(promoSlides()).toHaveLength(2);
    expect(currentPromoSlide().querySelector('img')?.getAttribute('alt')).toBe('Diwali savings');
    expect(promoSlides()[1].getAttribute('aria-roledescription')).toBe('slide');
    expect(promoSlides()[1].getAttribute('aria-label')).toBe('2 of 2');
    expect(promoSlides()[1].getAttribute('aria-hidden')).toBe('true');
    expect(promoSlides()[1].hasAttribute('inert')).toBe(true);
    expect(text(promoSlides()[1].querySelector('figcaption'))).toContain('New Year savings');

    bannerButton('Next banner').click();
    fixture.detectChanges();
    expect(currentPromoSlide().querySelector('img')?.getAttribute('src')).toContain('new-year.jpg');
    expect(bannerButton('Show banner 2 of 2').getAttribute('aria-current')).toBe('true');

    const viewport = root.querySelector('.offers__promo-banner-viewport')!;
    const pointerDown = new Event('pointerdown') as PointerEvent;
    Object.defineProperties(pointerDown, { pointerType: { value: 'touch' }, clientX: { value: 220 } });
    const pointerUp = new Event('pointerup') as PointerEvent;
    Object.defineProperties(pointerUp, { pointerType: { value: 'touch' }, clientX: { value: 100 } });
    viewport.dispatchEvent(pointerDown);
    viewport.dispatchEvent(pointerUp);
    fixture.detectChanges();
    expect(currentPromoSlide().querySelector('img')?.getAttribute('src')).toContain('diwali.jpg');

    bannerButton('Pause banners').click();
    fixture.detectChanges();
    expect(bannerButton('Play banners')).toBeTruthy();
  });

  it('auto-advances every six seconds and pauses on hover or keyboard focus', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date(at('2026-11-24')));
    const secondBanner = {
      ...OFFER_ROWS[0],
      OFFER_ID: 10,
      BANNER_IMAGE_URL: 'https://images.example/second.jpg',
      PRODUCT_ID: 30,
      PRODUCT_NAME: 'Second banner product',
    };
    signIn('CUSTOMER');
    fixture = TestBed.createComponent(Offers);
    fixture.detectChanges();
    root = fixture.nativeElement as HTMLElement;
    http.expectOne(OFFERS_URL).flush({ status: 'SUCCESS', data: [OFFER_ROWS[0], secondBanner] });
    fixture.detectChanges();

    expect(currentPromoSlide().querySelector('img')?.getAttribute('src')).toContain('diwali.jpg');
    vi.advanceTimersByTime(5999);
    fixture.detectChanges();
    expect(currentPromoSlide().querySelector('img')?.getAttribute('src')).toContain('diwali.jpg');
    vi.advanceTimersByTime(1);
    fixture.detectChanges();
    expect(currentPromoSlide().querySelector('img')?.getAttribute('src')).toContain('second.jpg');

    const carousel = root.querySelector('.offers__promo-banner')!;
    carousel.dispatchEvent(new MouseEvent('mouseenter'));
    fixture.detectChanges();
    vi.advanceTimersByTime(12000);
    fixture.detectChanges();
    expect(currentPromoSlide().querySelector('img')?.getAttribute('src')).toContain('second.jpg');

    carousel.dispatchEvent(new MouseEvent('mouseleave'));
    carousel.dispatchEvent(new FocusEvent('focusin'));
    fixture.detectChanges();
    vi.advanceTimersByTime(12000);
    fixture.detectChanges();
    expect(currentPromoSlide().querySelector('img')?.getAttribute('src')).toContain('second.jpg');

    carousel.dispatchEvent(new FocusEvent('focusout', { relatedTarget: null }));
    fixture.detectChanges();
    vi.advanceTimersByTime(6000);
    fixture.detectChanges();
    expect(currentPromoSlide().querySelector('img')?.getAttribute('src')).toContain('diwali.jpg');
  });

  it('shows the banner spinner while S3 loads and requests banner and card images', () => {
    const row = {
      ...OFFER_ROWS[0],
      BANNER_IMAGE: 'offer-banners/loading.jpg',
      BANNER_IMAGE_URL: '',
      OFFER_IMAGE: 'offer-images/diwali-offer.jpg',
      OFFER_IMAGE_URL: '',
    };
    signIn('CUSTOMER');
    fixture = TestBed.createComponent(Offers);
    fixture.detectChanges();
    root = fixture.nativeElement as HTMLElement;
    http.expectOne(OFFERS_URL).flush({ status: 'SUCCESS', data: [row] });
    fixture.detectChanges();

    expect(currentPromoSlide().querySelector('.offers__promo-banner-loading app-loading-spinner')).not.toBeNull();
    const bannerRequest = http.expectOne('/api/s3/images/offer-banners/loading.jpg');
    const cardRequest = http.expectOne('/api/s3/images/offer-images/diwali-offer.jpg');
    bannerRequest.flush({
      success: true,
      imageKey: 'offer-banners/loading.jpg',
      imageUrl: 'https://signed.example/banner.jpg',
      expiresIn: 3600,
    });
    cardRequest.flush({
      success: true,
      imageKey: 'offer-images/diwali-offer.jpg',
      imageUrl: 'https://signed.example/offer.jpg',
      expiresIn: 3600,
    });
    fixture.detectChanges();

    expect(currentPromoSlide().querySelector('img')?.getAttribute('src')).toBe('https://signed.example/banner.jpg');
    expect((cards()[0].querySelector('.offer__image img') as HTMLImageElement).src).toBe('https://signed.example/offer.jpg');
  });

  it('does not auto-play when reduced motion is preferred and removes banners whose images fail', async () => {
    vi.stubGlobal('matchMedia', vi.fn((query: string) => ({ matches: query.includes('reduce') })));
    const secondBanner = {
      ...OFFER_ROWS[0],
      OFFER_ID: 10,
      BANNER_IMAGE_URL: 'https://images.example/second.jpg',
      PRODUCT_ID: 30,
      PRODUCT_NAME: 'Second banner product',
    };
    await openWithOffers([OFFER_ROWS[0], secondBanner]);

    expect(bannerButton('Pause banners')).toBeFalsy();
    expect(bannerButton('Next banner')).toBeTruthy();
    const currentImage = currentPromoSlide().querySelector('img')!;
    currentImage.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(promoSlides()).toHaveLength(1);
    expect(root.querySelector('.offers__promo-banner-pause')).toBeNull();

    const remainingImage = currentPromoSlide().querySelector('img')!;
    remainingImage.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(root.querySelector('.offers__promo-banner')).toBeNull();
  });

  // CHANGED: the card's arrow opens the offer's products as product cards (/offers/<OFFER_ID>).
  it('links each card\'s arrow to its own offer\'s products, without loading anything on the listing', async () => {
    await openWithOffers(OFFER_ROWS);
    const arrows = cards().map((card) => card.querySelector('.offer__go')!);
    expect(arrows.map((arrow) => arrow.getAttribute('href'))).toEqual(['/offers/6', '/offers/7', '/offers/8', '/offers/9']);
    expect(arrows[0].getAttribute('aria-label')).toBe('View products of Diwali Special Offer');
    expect(root.querySelector('.offer__panel')).toBeNull();
  });

  it('shows the API error with Try again, and loads the offers again', async () => {
    signIn('CUSTOMER');
    await open();
    http.expectOne(OFFERS_URL).flush(
      { status: 'FAILED', message: 'Offers are unavailable.' },
      { status: 500, statusText: 'Server Error' },
    );
    await fixture.whenStable();
    fixture.detectChanges();
    expect(text(root.querySelector('app-alert'))).toContain('Offers are unavailable.');
    expect(TestBed.inject(ToastService).current()).toEqual({ type: 'error', message: 'Offers are unavailable.' });

    (root.querySelector('.offers__retry') as HTMLButtonElement).click();
    fixture.detectChanges();
    http.expectOne(OFFERS_URL).flush({ status: 'SUCCESS', data: OFFER_ROWS });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(root.querySelector('app-alert')).toBeNull();
    expect(cards()).toHaveLength(4);
  });

  it('shows an empty state without search or filter controls when there are no offers', async () => {
    await openWithOffers([]);
    expect(text(root.querySelector('.offers__state'))).toContain('No offers right now');
    expect(root.querySelector('.offers__tools')).toBeNull();
  });

  it('pages through the offers five at a time without search or filter controls', async () => {
    // 7 offers with two product rows each: 14 rows, 7 offers.
    await openWithOffers(manyOffers(7).flatMap((offerRow) => [
      offerRow,
      { ...offerRow, PRODUCT_ID: Number(offerRow['PRODUCT_ID']) + 1000, PRODUCT_NAME: `${String(offerRow['PRODUCT_NAME'])} Plus` },
    ]));
    expect(root.querySelector('.offers__tools')).toBeNull();
    expect(root.querySelector('#offers-search')).toBeNull();
    expect(root.querySelectorAll('input[type="search"], select')).toHaveLength(0);
    expect(titles()).toEqual(['Offer 1', 'Offer 2', 'Offer 3', 'Offer 4', 'Offer 5']);
    expect(text(root.querySelector('.pagination__summary'))).toBe('Showing 1–5 of 7 offers');

    Array.from(root.querySelectorAll<HTMLButtonElement>('.pagination__nav button')).find((button) => text(button) === '2')!.click();
    fixture.detectChanges();
    expect(titles()).toEqual(['Offer 6', 'Offer 7']);

    Array.from(root.querySelectorAll<HTMLButtonElement>('.pagination__nav button')).find((button) => text(button) === '1')!.click();
    fixture.detectChanges();
    expect(titles()).toEqual(['Offer 1', 'Offer 2', 'Offer 3', 'Offer 4', 'Offer 5']);
  });

  it('renders API offer images beside card details without static promo panels', async () => {
    await openWithOffers(manyOffers(2));
    for (const card of cards()) {
      expect(card.classList.contains('offer')).toBe(true);
      expect(card.classList.contains('offer--has-image')).toBe(true);
      expect((card.querySelector('.offer__image img') as HTMLImageElement).src).toContain('https://images.example/diwali-offer.jpg');
      expect(card.querySelector('.offer__body')).not.toBeNull();
      expect(card.querySelector('.offer__details')).not.toBeNull();
    }
  });

  it('copies the coupon code and confirms it', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await openWithOffers(OFFER_ROWS);

    (root.querySelector('.offer__copy') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(writeText).toHaveBeenCalledWith('DIWALI2028');
    expect(root.querySelector('.offer [role="status"]')?.textContent).toContain('Code copied');
    expect(TestBed.inject(ToastService).current()).toEqual({ type: 'success', message: 'Offer code copied to clipboard.' });
  });
});
