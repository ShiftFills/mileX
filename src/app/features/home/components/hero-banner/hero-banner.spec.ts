// CHANGED (new): the Home hero_slider carousel (banner/get with a type filter).
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { API_BASE_URL } from '@core/config/api.config';
import { HeroBanner } from './hero-banner';

const HERO_BANNERS_URL = '/api/banner/get?BANNER_ID=-1&STATUS=1&BANNER_TYPE=hero_slider';

@Component({ template: '' })
class ProductsPage {}

function banner(id: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    BANNER_ID: id,
    BANNER_TITLE: `Title ${id}`,
    BANNER_SUBTITLE: `Subtitle ${id}`,
    BANNER_DESCRIPTION: `Description ${id}`,
    BUTTON_TEXT: 'Shop Now',
    BUTTON_URL: '/products',
    DISPLAY_ORDER: id,
    STATUS: 1,
    BANNER_TYPE: 'hero_slider',
    BANNER_IMAGE: `https://cdn.example.com/banner-${id}.png`,
    ...overrides,
  };
}

describe('HeroBanner', () => {
  let fixture: ComponentFixture<HeroBanner>;
  let http: HttpTestingController;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const text = (element: Element | null | undefined): string => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const slides = (): HTMLElement[] => Array.from(root().querySelectorAll('.hero__slide'));
  /** The slide on screen (the others are hidden from assistive technology and inert). */
  const current = (): HTMLElement => slides().find((slide) => !slide.hasAttribute('aria-hidden'))!;
  /** The banner on screen, by its image (banner-<id>.png). */
  const shown = (): string => current().querySelector('img')?.getAttribute('src')?.match(/banner-(\d+)/)?.[1] ?? '';
  const button = (label: string): HTMLButtonElement => root().querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement;

  function create(): void {
    fixture = TestBed.createComponent(HeroBanner);
    fixture.detectChanges();
  }

  /** banner/get's answer (synchronous change detection, so fake timers can be used). */
  function respond(data: unknown[] | null, extra: Record<string, unknown> = {}): void {
    http.expectOne(HERO_BANNERS_URL).flush({ STATUS: 'SUCCESS', MESSAGE: 'Active banners', COUNT: data?.length ?? 0, DATA: data, ...extra });
    fixture.detectChanges();
  }

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [HeroBanner],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'products', component: ProductsPage }]),
        { provide: API_BASE_URL, useValue: '/api' },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    vi.useRealTimers();
    http.verify();
  });

  it('loads only active hero_slider banners without signing in and orders them by DISPLAY_ORDER', () => {
    create();
    expect(root().querySelector('.hero--loading[role="status"]')).toBeTruthy();
    const request = http.expectOne(HERO_BANNERS_URL);
    expect(request.request.method).toBe('GET');
    // A guest has no token: the public API is read as it is.
    expect(request.request.headers.has('Authorization')).toBe(false);
    request.flush({
      STATUS: 'SUCCESS',
      COUNT: 2,
      DATA: [
        banner(2, { DISPLAY_ORDER: 2 }),
        banner(9, { DISPLAY_ORDER: 0, BANNER_TYPE: 'promo_card' }),
        banner(5, {
          BANNER_TITLE: 'Everything You Need', BANNER_SUBTITLE: 'All in One Place',
          BANNER_DESCRIPTION: 'Fashion, Electronics, Home', DISPLAY_ORDER: 1,
        }),
      ],
    });
    fixture.detectChanges();

    expect(root().querySelector('.hero--loading')).toBeNull();
    expect(slides().map((slide) => slide.getAttribute('aria-label'))).toEqual(['1 of 2', '2 of 2']);
    const first = current();
    expect(first.classList).toContain('hero__slide--image');
    const image = first.querySelector('img')!;
    expect(image.getAttribute('src')).toBe('https://cdn.example.com/banner-5.png');
    expect(image.getAttribute('fetchpriority')).toBe('high');
    // The artwork carries its own wording and button: nothing is laid over it.
    expect(first.querySelector('.hero__copy, h2, .hero__button')).toBeNull();
    // The whole image is the link, named by the banner's text and button.
    const link = first.querySelector('a.hero__link')!;
    expect(link.getAttribute('href')).toBe('/products');
    expect(link.getAttribute('aria-label')).toBe('Everything You Need. All in One Place. Fashion, Electronics, Home – Shop Now');
    expect(image.getAttribute('alt')).toBe('');

    const second = slides()[1];
    expect(second.getAttribute('aria-hidden')).toBe('true');
    expect(second.hasAttribute('inert')).toBe(true);
    expect(second.querySelector('img')?.getAttribute('loading')).toBe('lazy');
  });

  it('gives the image banners the first image\'s proportions, kept to a wide strip', () => {
    create();
    respond([banner(1), banner(2, { BANNER_IMAGE: null })]);
    const [imageSlide, textSlide] = slides();
    const ratio = (slide: HTMLElement): string => slide.style.getPropertyValue('--hero-artwork-ratio');
    // Until the image loads: the original artwork's proportions (the stylesheet's default).
    expect(ratio(imageSlide)).toBe('');
    const load = (width: number, height: number): void => {
      const image = imageSlide.querySelector('img')!;
      Object.defineProperty(image, 'naturalWidth', { value: width, configurable: true });
      Object.defineProperty(image, 'naturalHeight', { value: height, configurable: true });
      image.dispatchEvent(new Event('load'));
      fixture.detectChanges();
    };
    // The dev server's artwork, 1412 × 292: shown exactly, with no background beside it.
    load(1412, 292);
    expect(Number(ratio(imageSlide))).toBeCloseTo(1412 / 292, 5);
    // A text banner keeps its own size.
    expect(ratio(textSlide)).toBe('');
    // A tall image does not make a tall banner.
    load(600, 1200);
    expect(Number(ratio(imageSlide))).toBe(2.5);
  });

  it('describes an unlinked image with its text, each line once', () => {
    create();
    // As the dev server sends one: no subtitle, the description repeats the title.
    respond([banner(3, { BANNER_TITLE: 'Mega sale', BANNER_SUBTITLE: null, BANNER_DESCRIPTION: 'Mega sale', BUTTON_TEXT: '', BUTTON_URL: '' })]);
    expect(current().querySelector('img')?.getAttribute('alt')).toBe('Mega sale');
    expect(root().querySelector('a')).toBeNull();
    // One banner: nothing to move between.
    expect(root().querySelector('.hero__arrow, .hero__dot, .hero__pause')).toBeNull();
  });

  it('shows the banner\'s text on its background when it has no image', () => {
    create();
    respond([
      banner(1, {
        BANNER_IMAGE: null, BANNER_TITLE: 'Everything You Need', BANNER_SUBTITLE: 'All in One Place',
        BANNER_DESCRIPTION: 'Fashion, Electronics, Home',
      }),
      // The title alone is the heading; no button without button text.
      banner(2, { BANNER_IMAGE: null, BANNER_SUBTITLE: '', BANNER_DESCRIPTION: '', BUTTON_TEXT: '' }),
    ]);
    const [full, plain] = slides();
    expect(full.classList).not.toContain('hero__slide--image');
    expect(full.querySelector('img, .hero__link')).toBeNull();
    expect(text(full.querySelector('.hero__eyebrow'))).toBe('Everything You Need');
    expect(text(full.querySelector('h2'))).toBe('All in One Place');
    expect(text(full.querySelector('.hero__description'))).toBe('Fashion, Electronics, Home');
    expect(text(full.querySelector('a.hero__button'))).toBe('Shop Now →');
    expect(full.querySelector('a.hero__button')?.getAttribute('href')).toBe('/products');

    expect(plain.querySelector('.hero__eyebrow, .hero__description, .hero__button')).toBeNull();
    expect(text(plain.querySelector('h2'))).toBe('Title 2');
  });

  it('leaves an empty response out and shows a retryable error state when loading fails', () => {
    create();
    // The API's answer when no banner is active.
    respond([], { MESSAGE: 'No active banners found' });
    expect(root().querySelector('.hero')).toBeNull();

    fixture.destroy();
    create();
    http.expectOne(HERO_BANNERS_URL).flush('Server error', { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect(root().querySelector('.hero--error[role="alert"]')?.textContent).toContain('could not be loaded');

    (root().querySelector('.hero--error button') as HTMLButtonElement).click();
    fixture.detectChanges();
    respond([]);
    expect(root().querySelector('.hero')).toBeNull();
  });

  it('leaves out banners with nothing to show', () => {
    create();
    respond([
      banner(1, {
        BANNER_TITLE: '', BANNER_SUBTITLE: '', BANNER_DESCRIPTION: '', BUTTON_TEXT: '', BUTTON_URL: '',
        BANNER_IMAGE: null, DISPLAY_ORDER: 0,
      }),
      banner(3, {
        BANNER_TITLE: '', BANNER_SUBTITLE: '', BANNER_DESCRIPTION: 'Description only', BANNER_IMAGE: null, DISPLAY_ORDER: 1,
      }),
      banner(2),
    ]);
    expect(slides().length).toBe(2);
    expect(slides()[0].querySelector('.hero__description')?.textContent?.trim()).toBe('Description only');
    expect(slides()[1].querySelector('img')?.getAttribute('src')).toContain('banner-2.png');
  });

  it('moves between banners with the arrows, the dots and the arrow keys, wrapping around', () => {
    create();
    respond([banner(1), banner(2), banner(3)]);
    const track = (): string => (root().querySelector('.hero__track') as HTMLElement).style.transform;
    expect(shown()).toBe('1');

    button('Next banner').click();
    fixture.detectChanges();
    expect(shown()).toBe('2');
    expect(track()).toBe('translateX(-100%)');

    button('Previous banner').click();
    button('Previous banner').click();
    fixture.detectChanges();
    expect(shown()).toBe('3');

    button('Show banner 1 of 3').click();
    fixture.detectChanges();
    expect(shown()).toBe('1');
    expect(button('Show banner 1 of 3').getAttribute('aria-current')).toBe('true');
    expect(button('Show banner 2 of 3').hasAttribute('aria-current')).toBe(false);

    root().querySelector('.hero')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    fixture.detectChanges();
    expect(shown()).toBe('3');
  });

  it('moves on every 6 seconds, and not while paused or hovered', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    create();
    respond([banner(1), banner(2)]);

    vi.advanceTimersByTime(5999);
    fixture.detectChanges();
    expect(shown()).toBe('1');
    vi.advanceTimersByTime(1);
    fixture.detectChanges();
    expect(shown()).toBe('2');
    // The track announces nothing while it moves by itself.
    expect(root().querySelector('.hero__track')?.getAttribute('aria-live')).toBe('off');

    button('Pause banners').click();
    fixture.detectChanges();
    vi.advanceTimersByTime(12000);
    fixture.detectChanges();
    expect(shown()).toBe('2');
    expect(root().querySelector('.hero__track')?.getAttribute('aria-live')).toBe('polite');

    button('Play banners').click();
    root().querySelector('.hero')!.dispatchEvent(new MouseEvent('mouseenter'));
    fixture.detectChanges();
    vi.advanceTimersByTime(12000);
    fixture.detectChanges();
    expect(shown()).toBe('2');

    root().querySelector('.hero')!.dispatchEvent(new MouseEvent('mouseleave'));
    fixture.detectChanges();
    vi.advanceTimersByTime(6000);
    fixture.detectChanges();
    expect(shown()).toBe('1');
  });

  it('does not move by itself for visitors who prefer reduced motion', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const matchMedia = vi.fn((query: string) => ({ matches: query.includes('reduce') }));
    vi.stubGlobal('matchMedia', matchMedia);
    try {
      create();
      respond([banner(1), banner(2)]);
      vi.advanceTimersByTime(20000);
      fixture.detectChanges();
      expect(shown()).toBe('1');
      expect(root().querySelector('.hero__pause')).toBeNull();
      expect(button('Next banner')).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('opens an in-app banner link with the router, and an http(s) link in a new tab', async () => {
    create();
    respond([
      banner(1, { BUTTON_URL: '/products?category=3' }),
      banner(2, { BUTTON_TEXT: 'Partner sale', BUTTON_URL: 'https://partner.example.com/sale' }),
      banner(3, { BUTTON_URL: 'javascript:alert(1)' }),
    ]);
    const [inApp, external, unsafe] = slides().map((slide) => slide.querySelector('a.hero__link'));
    expect(inApp?.getAttribute('href')).toBe('/products?category=3');
    expect(inApp?.hasAttribute('target')).toBe(false);
    expect(external?.getAttribute('href')).toBe('https://partner.example.com/sale');
    expect(external?.getAttribute('target')).toBe('_blank');
    expect(external?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(external?.getAttribute('aria-label')).toBe('Title 2. Subtitle 2. Description 2 – Partner sale (opens in a new tab)');
    // No link: the image itself says what the banner says.
    expect(unsafe).toBeNull();
    expect(slides()[2].querySelector('img')?.getAttribute('alt')).toBe('Title 3. Subtitle 3. Description 3');

    (inApp as HTMLAnchorElement).click();
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/products?category=3');
  });

  it('shows an S3 image through its signed URL, and the banner\'s text on the background when an image fails', () => {
    create();
    respond([banner(1, { BANNER_IMAGE: 'banners/one.png' }), banner(2)]);
    // While the signed URL loads: the banner's space, without its text (it would flash over the artwork).
    expect(slides()[0].classList).toContain('hero__slide--image');
    expect(slides()[0].querySelector('img, .hero__copy')).toBeNull();
    const signed = http.expectOne('/api/s3/images/banners/one.png');
    signed.flush({ success: true, imageKey: 'banners/one.png', imageUrl: 'https://signed.example/one.png', expiresIn: 3600 });
    fixture.detectChanges();
    expect(slides()[0].querySelector('img')?.getAttribute('src')).toBe('https://signed.example/one.png');

    // A URL that does not load is dropped: the slide shows its text and button instead.
    slides()[1].querySelector('img')!.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(slides()[1].querySelector('img, .hero__link')).toBeNull();
    expect(slides()[1].classList).not.toContain('hero__slide--image');
    expect(text(slides()[1].querySelector('h2'))).toBe('Subtitle 2');
    expect(slides()[1].querySelector('a.hero__button')).toBeTruthy();
  });
});
