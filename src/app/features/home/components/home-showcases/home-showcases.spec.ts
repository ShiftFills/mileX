import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API_BASE_URL } from '@core/config/api.config';
import { AuthService } from '@core/services/auth.service';
import { HomeShowcases } from './home-showcases';

// CHANGED: the Home page products come from this products/get request, one page of 10 at a time: page 1 is OFFSET=0,
// page 2 OFFSET=10, page 3 OFFSET=20.
function homeUrl(offset = 0): string {
  return `/api/products/get?PRODUCT_ID=-1&CATEGORY_ID=-1&BRAND_ID=-1&SELLER_ID=-1&STATUS=ACTIVE&LIMIT=10&OFFSET=${offset}`;
}
const HOME_PRODUCTS_URL = homeUrl(0);

/** A category shelf sends the same request with its own CATEGORY_ID and the shelf size (LIMIT=8). */
function shelfUrl(categoryId: number): string {
  return `/api/products/get?PRODUCT_ID=-1&CATEGORY_ID=${categoryId}&BRAND_ID=-1&SELLER_ID=-1&STATUS=ACTIVE&LIMIT=8&OFFSET=0`;
}

const BEST_DEALS = 'section[aria-labelledby="best-deals-heading"]';
const RECOMMENDED = 'section[aria-labelledby="recommended-heading"]';

/** A products/get row. */
// CHANGED (new)
function productRow(id: number, price = 100 + id, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { PRODUCT_ID: id, PRODUCT_NAME: `Product ${id}`, SELLING_PRICE: `${price}.00`, STOCK_QUANTITY: 5, IS_ACTIVE: 'ACTIVE', ...overrides };
}
/** Rows for products `from` … `to`. */
const rows = (from: number, to: number): Record<string, unknown>[] =>
  Array.from({ length: to - from + 1 }, (_, index) => productRow(from + index));
const names = (from: number, to: number): string[] =>
  Array.from({ length: to - from + 1 }, (_, index) => `Product ${from + index}`);

describe('HomeShowcases', () => {
  let fixture: ComponentFixture<HomeShowcases>;
  let http: HttpTestingController;

  async function settle(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  /** Answers the request of the page at this OFFSET. */
  // CHANGED (new)
  async function flushPage(offset: number, data: unknown[]): Promise<void> {
    http.expectOne(homeUrl(offset)).flush({ status: 'SUCCESS', data });
    await settle();
  }
  const pagination = (): HTMLElement | null => fixture.nativeElement.querySelector(`${BEST_DEALS} app-pagination`);
  const pageButton = (label: string): HTMLButtonElement =>
    Array.from(pagination()?.querySelectorAll<HTMLButtonElement>('button') ?? []).find(
      (button) => button.getAttribute('aria-label') === label || button.textContent?.trim() === label,
    )!;
  async function clickPage(label: string): Promise<void> {
    pageButton(label).click();
    await settle();
  }

  /** Product names shown by the product cards of one section. */
  // CHANGED: read from the card text; a card without a usable image shows a placeholder instead of an <img>.
  const productNames = (section: string): string[] =>
    Array.from(
      fixture.nativeElement.querySelectorAll(`${section} app-product-card`) as NodeListOf<HTMLElement>,
      (card) => (card.querySelector('.product-card__details h2') ?? card.querySelector('.product-card__details > p'))
        ?.textContent?.trim() ?? '',
    );
  const text = (selector: string): string =>
    (fixture.nativeElement.querySelector(selector)?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const texts = (selector: string): string[] =>
    Array.from(fixture.nativeElement.querySelectorAll(selector) as NodeListOf<HTMLElement>, (element) =>
      (element.textContent ?? '').replace(/\s+/g, ' ').trim(),
    );

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [HomeShowcases],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: API_BASE_URL, useValue: '/api' },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(HomeShowcases);
    fixture.detectChanges();
  });

  afterEach(() => http.verify());

  // CHANGED: page 1 only (LIMIT=10&OFFSET=0); later pages are requested when opened.
  it('requests page 1 only (LIMIT=10&OFFSET=0) and shows its products', async () => {
    expect(text('.product-state')).toContain('Loading products');

    // expectOne fails if another products/get (e.g. the next page) is also requested.
    const request = http.expectOne((candidate) => candidate.url.endsWith('/products/get'));
    expect(request.request.method).toBe('GET');
    expect(request.request.urlWithParams).toBe(HOME_PRODUCTS_URL);
    request.flush({
      status: 'SUCCESS',
      data: [
        { PRODUCT_ID: 3, PRODUCT_NAME: 'Galaxy S25', PRICE: '80000.00', SELLING_PRICE: '75000.00', DISCOUNT: '5000.00', STOCK_QUANTITY: 5, IS_ACTIVE: 1 },
        { PRODUCT_ID: 4, PRODUCT_NAME: 'Wireless Mouse', PRICE: '749.00', SELLING_PRICE: '749.00', DISCOUNT: '0.00', STOCK_QUANTITY: 9, IS_ACTIVE: 1 },
        { PRODUCT_ID: 6, PRODUCT_NAME: 'Headphones', PRICE: '4000.00', SELLING_PRICE: '3000.00', DISCOUNT: '1000.00', STOCK_QUANTITY: 2, IS_ACTIVE: 1 },
        { PRODUCT_ID: 5, PRODUCT_NAME: 'Retired item', SELLING_PRICE: '10.00', STOCK_QUANTITY: 1, IS_ACTIVE: 0 },
      ],
    });
    await settle();

    expect(productNames(BEST_DEALS)).toEqual(['Galaxy S25', 'Wireless Mouse', 'Headphones']);
    expect(productNames(RECOMMENDED)).toEqual(['Wireless Mouse', 'Headphones', 'Galaxy S25']);
    expect(text(BEST_DEALS)).toContain('6% OFF');
    expect(text(BEST_DEALS)).toContain('25% OFF');
    const cards = Array.from(fixture.nativeElement.querySelectorAll(`${BEST_DEALS} app-product-card`)) as HTMLElement[];
    expect(cards[0].querySelector('strong')?.textContent?.trim()).toContain('₹75,000');
    expect(cards[0].querySelector('del')?.textContent?.trim()).toContain('₹80,000');
    expect(cards[1].querySelector('.product-card__price span')).toBeNull();
    expect(cards[1].querySelector('del')).toBeNull();
    expect(cards[2].querySelector('.product-card__price span')?.textContent?.trim()).toBe('25% OFF');
    // The API sends no total, so the next page may still hold products: Next is offered.
    expect(text(`${BEST_DEALS} .pagination__summary`)).toBe('Showing 1–3 products');
    expect(pageButton('Next page').disabled).toBe(false);
  });

  // The badge comes from PRICE (MRP) and SELLING_PRICE; DISCOUNT is 0.00 on live products, so it is not used.
  it('computes each badge from PRICE and SELLING_PRICE and never shows a 0% OFF badge', async () => {
    await flushPage(0, [
      { PRODUCT_ID: 18, PRODUCT_NAME: 'tissuee', PRICE: '80.00', SELLING_PRICE: '70.00', DISCOUNT: '0.00', STOCK_QUANTITY: 3 },
      { PRODUCT_ID: 22, PRODUCT_NAME: 'OnePlus Nord CE 4', PRICE: '4999.00', SELLING_PRICE: '340.00', DISCOUNT: '0.00', STOCK_QUANTITY: 3 },
      { PRODUCT_ID: 30, PRODUCT_NAME: 'Tiny Markdown', PRICE: '1000.00', SELLING_PRICE: '999.00', DISCOUNT: '0.00', STOCK_QUANTITY: 3 },
    ]);

    const cards = Array.from(fixture.nativeElement.querySelectorAll(`${BEST_DEALS} app-product-card`)) as HTMLElement[];
    const badge = (card: HTMLElement) => card.querySelector('.product-card__price span')?.textContent?.trim() ?? null;
    // 12.5% rounds to 13%; 93.2% to 93%.
    expect(badge(cards[0])).toBe('13% OFF');
    expect(badge(cards[1])).toBe('93% OFF');
    // 0.1% would round to "0% OFF": no badge and no struck MRP.
    expect(badge(cards[2])).toBeNull();
    expect(cards[2].querySelector('del')).toBeNull();
  });

  it('shows the API error and retries the same request', async () => {
    http.expectOne(HOME_PRODUCTS_URL).flush(
      { message: 'Products are unavailable.' },
      { status: 500, statusText: 'Server Error' },
    );
    await settle();
    expect(text('app-alert')).toContain('Products are unavailable.');

    (fixture.nativeElement.querySelector('.product-state__retry') as HTMLButtonElement).click();
    await settle();
    await flushPage(0, [{ PRODUCT_ID: 4, PRODUCT_NAME: 'Wireless Mouse', SELLING_PRICE: '749.00', STOCK_QUANTITY: 9 }]);

    expect(productNames(BEST_DEALS)).toEqual(['Wireless Mouse']);
  });

  it('loads each category shelf with the new request and its CATEGORY_ID, skipping empty categories', async () => {
    await flushPage(0, [{ PRODUCT_ID: 4, PRODUCT_NAME: 'Wireless Mouse', SELLING_PRICE: '749.00', STOCK_QUANTITY: 9 }]);
    fixture.componentRef.setInput('categories', [
      { id: '31', label: 'Housewares' },
      { id: '44', label: 'Outdoor' },
    ]);
    await settle();

    http.expectOne(shelfUrl(31)).flush({
      status: 'SUCCESS',
      data: [
        { PRODUCT_ID: 7, PRODUCT_NAME: 'Steel Kettle', SELLING_PRICE: '1200.00', CATEGORY_ID: 31, IS_ACTIVE: 1 },
        { PRODUCT_ID: 8, PRODUCT_NAME: 'Retired Pan', SELLING_PRICE: '300.00', CATEGORY_ID: 31, IS_ACTIVE: 0 },
      ],
    });
    http.expectOne(shelfUrl(44)).flush({ status: 'SUCCESS', data: [] });
    await settle();

    expect(texts('.category-shelf__title')).toEqual(['Housewares']);
    expect(texts('.category-shelf__item strong')).toEqual(['Steel Kettle']);
  });

  // CHANGED (new): the shelves' artwork is the design's static images (no API request); each is used once.
  describe('shelf artwork', () => {
    /** Each shelf's title, artwork src and whether it has the living-room photo's treatment. */
    const shelfArt = (): [string, string | null, boolean][] =>
      Array.from(fixture.nativeElement.querySelectorAll('.category-shelf__feature') as NodeListOf<HTMLElement>, (feature) => [
        feature.querySelector('.category-shelf__title')?.textContent?.trim() ?? '',
        feature.querySelector('img.category-shelf__art')?.getAttribute('src') ?? null,
        feature.classList.contains('category-shelf__feature--home'),
      ]);

    async function showShelves(categories: { id: string; label: string }[]): Promise<void> {
      await flushPage(0, [productRow(4)]);
      fixture.componentRef.setInput('categories', categories);
      await settle();
      for (const category of categories) {
        http.expectOne(shelfUrl(Number(category.id))).flush({ status: 'SUCCESS', data: [productRow(Number(category.id))] });
      }
      await settle();
    }

    it('gives an electronics category the electronics artwork and the other shelf the home photo', async () => {
      await showShelves([
        { id: '12', label: 'Electronics' },
        { id: '13', label: 'Fashion' },
      ]);

      expect(shelfArt()).toEqual([
        ['Electronics', './images/consumer-electronics.svg', false],
        ['Fashion', './images/home-outdoor.jpg', true],
      ]);
      // Decorative: the link carries the label.
      const art = fixture.nativeElement.querySelector('img.category-shelf__art') as HTMLImageElement;
      expect(art.getAttribute('alt')).toBe('');
      expect(art.closest('a')?.getAttribute('aria-label')).toBe('Shop Electronics');
      // Static files: no image URL is asked of the API for them.
      http.expectNone((request) => request.url.includes('/s3/'));
    });

    it('with no electronics category, puts the artwork in the design order: home photo first, electronics second', async () => {
      await showShelves([
        { id: '31', label: 'Housewares' },
        { id: '44', label: 'Outdoor' },
      ]);

      expect(shelfArt()).toEqual([
        ['Housewares', './images/home-outdoor.jpg', true],
        ['Outdoor', './images/consumer-electronics.svg', false],
      ]);
    });
  });

  // CHANGED: the Home page cards have no wishlist heart, so a customer's Home reads no cart rows for it.
  it('shows no wishlist heart on the product cards, and makes no wishlist or cart calls for a customer', async () => {
    // The Home page request (cached, so the customer's Home below reuses it).
    await flushPage(0, [
      { PRODUCT_ID: 18, PRODUCT_NAME: 'tissuee', SELLING_PRICE: '70.00', PRICE: '80.00', STOCK_QUANTITY: 3, IS_ACTIVE: 'ACTIVE' },
      { PRODUCT_ID: 17, PRODUCT_NAME: 'Wireless Mosue', SELLING_PRICE: '2000.00', STOCK_QUANTITY: 67, IS_ACTIVE: 'ACTIVE' },
    ]);
    TestBed.inject(AuthService).setSession(
      { id: '3', email: '', firstName: 'pooja123', lastName: '', userType: 'CUSTOMER' },
      `header.${btoa(JSON.stringify({ USER_ID: 3, CUSTOMER_ID: 1 })).replace(/=/g, '')}.signature`,
    );
    const customerFixture = TestBed.createComponent(HomeShowcases);
    customerFixture.detectChanges();
    await customerFixture.whenStable();
    customerFixture.detectChanges();

    for (const section of [BEST_DEALS, RECOMMENDED]) {
      expect(customerFixture.nativeElement.querySelectorAll(`${section} app-product-card`)).toHaveLength(2);
      expect(customerFixture.nativeElement.querySelector(`${section} .product-card__wishlist`)).toBeNull();
      expect(customerFixture.nativeElement.querySelector(`${section} [aria-label="Add to wishlist"]`)).toBeNull();
    }
    http.expectNone((request) => request.url.includes('/shopping_cart/') || request.url.includes('/wishlist/'));
    customerFixture.destroy();
  });

  it('shows the empty state when the API returns no products', async () => {
    await flushPage(0, []);

    expect(text('.product-state')).toBe('There are no products to display right now.');
    expect(pagination()).toBeNull();
  });

  // CHANGED (new): Best Deals for You is paged by the API: LIMIT=10 with page N's OFFSET, requested when opened.
  describe('pagination', () => {
    it('requests the next 10 (OFFSET=10, then OFFSET=20) only when that page is opened', async () => {
      await flushPage(0, rows(1, 10));
      expect(productNames(BEST_DEALS)).toEqual(names(1, 10));
      expect(text(`${BEST_DEALS} .pagination__summary`)).toBe('Showing 1–10 products');
      http.expectNone(homeUrl(10));

      await clickPage('Next page');
      expect(text(`${BEST_DEALS} [role="status"]`)).toContain('Loading products');
      await flushPage(10, rows(11, 20));
      expect(productNames(BEST_DEALS)).toEqual(names(11, 20));
      expect(text(`${BEST_DEALS} .pagination__summary`)).toBe('Showing 11–20 products');
      expect(pageButton('2').getAttribute('aria-current')).toBe('page');

      await clickPage('3');
      await flushPage(20, rows(21, 22));
      expect(productNames(BEST_DEALS)).toEqual(names(21, 22));
      expect(text(`${BEST_DEALS} .pagination__summary`)).toBe('Showing 21–22 products');

      // Going back reuses the page already read: no request.
      await clickPage('1');
      expect(productNames(BEST_DEALS)).toEqual(names(1, 10));
      http.expectNone((request) => request.url.endsWith('/products/get'));
      // Recommended Items stays page 1's products, cheapest first.
      expect(productNames(RECOMMENDED)).toEqual(names(1, 10));
    });

    // The live API: LIMIT=10&OFFSET=0 sends 5 products, OFFSET=10 one more, OFFSET=20 none.
    it('treats a short page as not the last: Next stays until a page comes back empty, then shows the last page again', async () => {
      await flushPage(0, [16, 17, 18, 19, 27].map((id) => productRow(id)));
      expect(productNames(BEST_DEALS)).toEqual(['Product 16', 'Product 17', 'Product 18', 'Product 19', 'Product 27']);
      expect(pageButton('Next page').disabled).toBe(false);

      await clickPage('Next page');
      await flushPage(10, [productRow(31)]);
      expect(productNames(BEST_DEALS)).toEqual(['Product 31']);
      expect(text(`${BEST_DEALS} .pagination__summary`)).toBe('Showing 6–6 products');

      await clickPage('Next page');
      await flushPage(20, []);
      // Page 3 is past the end: page 2 (cached, no request) is the last page.
      expect(productNames(BEST_DEALS)).toEqual(['Product 31']);
      expect(pageButton('2').getAttribute('aria-current')).toBe('page');
      expect(pageButton('Next page').disabled).toBe(true);
      expect(pageButton('3')).toBeUndefined();
      expect(text(`${BEST_DEALS} .product-section__end`)).toBe('No more products to show.');
      expect(text(`${BEST_DEALS} .pagination__summary`)).toBe('Showing 6–6 of 6 products');

      // Back to page 1: no request, and the note is gone.
      await clickPage('Previous page');
      expect(productNames(BEST_DEALS)).toHaveLength(5);
      expect(fixture.nativeElement.querySelector(`${BEST_DEALS} .product-section__end`)).toBeNull();
      expect(text(`${BEST_DEALS} .pagination__summary`)).toBe('Showing 1–5 of 6 products');
    });

    it('does not show a product again that an earlier page listed', async () => {
      await flushPage(0, rows(1, 10));
      await clickPage('Next page');
      // The API sends product 10 again on page 2.
      await flushPage(10, [productRow(10), productRow(11), productRow(12)]);

      expect(productNames(BEST_DEALS)).toEqual(['Product 11', 'Product 12']);
      expect(text(`${BEST_DEALS} .pagination__summary`)).toBe('Showing 11–12 products');
      await clickPage('Previous page');
      expect(productNames(BEST_DEALS)).toEqual(names(1, 10));
    });

    it('shows a failed page with Try again inside Best Deals, keeping the rest of Home', async () => {
      await flushPage(0, rows(1, 10));
      await clickPage('Next page');
      http.expectOne(homeUrl(10)).flush({ message: 'Products are unavailable.' }, { status: 500, statusText: 'Server Error' });
      await settle();

      expect(text(`${BEST_DEALS} app-alert`)).toContain('Products are unavailable.');
      expect(productNames(RECOMMENDED)).toHaveLength(10);

      (fixture.nativeElement.querySelector(`${BEST_DEALS} .product-state__retry`) as HTMLButtonElement).click();
      await settle();
      await flushPage(10, rows(11, 12));
      expect(productNames(BEST_DEALS)).toEqual(['Product 11', 'Product 12']);
    });

    it('opens one page at a time: page buttons do nothing while a page loads', async () => {
      await flushPage(0, rows(1, 10));
      await clickPage('Next page');
      await clickPage('Next page');
      await clickPage('1');

      // Only page 2 was requested.
      await flushPage(10, rows(11, 20));
      http.expectNone(homeUrl(20));
      expect(productNames(BEST_DEALS)).toEqual(names(11, 20));
    });
  });

  // CHANGED (new): each product shows the signed S3 URL of its own PRODUCT_IMAGE, like the All Products table.
  describe('product images', () => {
    const SIGNED = (key: string, version = 1) =>
      `https://bucket.s3.ap-south-1.amazonaws.com/${key}?X-Amz-Signature=sig${version}`;
    const signedResponse = (key: string, version = 1) => ({
      success: true, folderName: key.split('/')[0], fileName: key.split('/')[1], imageKey: key,
      imageUrl: SIGNED(key, version), expiresIn: 3600,
    });
    const PHONE_KEY = 'products/9210035e12d5f8ee185b4b73febb919f.png';
    const TV_KEY = 'images/bc4be536708a4a133f9c18b99217ba51.png';
    const LEGACY_PATH = 'uploads/products/Screenshot 2026-10-21 154159.png';
    const HOME_DATA = [
      { PRODUCT_ID: 21, PRODUCT_NAME: 'iPhone 16 Pro', SELLING_PRICE: '2000.00', STOCK_QUANTITY: 5, PRODUCT_IMAGE: PHONE_KEY },
      { PRODUCT_ID: 20, PRODUCT_NAME: 'Galaxy TV', SELLING_PRICE: '3000.00', STOCK_QUANTITY: 5, PRODUCT_IMAGE: TV_KEY },
      { PRODUCT_ID: 16, PRODUCT_NAME: 'Old Laptop', SELLING_PRICE: '1000.00', STOCK_QUANTITY: 5, PRODUCT_IMAGE: LEGACY_PATH },
      { PRODUCT_ID: 17, PRODUCT_NAME: 'No Image Mouse', SELLING_PRICE: '500.00', STOCK_QUANTITY: 5, PRODUCT_IMAGE: null },
    ];
    /** Each card's image in one section: its src, or "loading" / "no image" for the placeholder. */
    const cardImages = (section: string): (string | null)[] =>
      Array.from(
        fixture.nativeElement.querySelectorAll(`${section} .product-card__image > *`) as NodeListOf<HTMLElement>,
        (cell) => cell instanceof HTMLImageElement
          ? cell.getAttribute('src')
          : cell.classList.contains('is-loading') ? 'loading' : 'no image',
      );
    const cardImageOf = (section: string, name: string): HTMLElement =>
      fixture.nativeElement.querySelector(`${section} app-product-card img[alt="${name}"]`) as HTMLElement;

    async function loadHome(): Promise<void> {
      await flushPage(0, HOME_DATA);
    }

    async function flushImages(keys: string[], version = 1): Promise<void> {
      for (const key of keys) http.expectOne(`/api/s3/images/${key}`).flush(signedResponse(key, version));
      await settle();
    }

    it('shows each product its own S3 image in Best Deals and Recommended Items, with one request per key', async () => {
      await loadHome();
      expect(cardImages(BEST_DEALS)).toEqual(['loading', 'loading', `/${LEGACY_PATH}`, 'no image']);

      await flushImages([PHONE_KEY, TV_KEY]);

      expect(cardImages(BEST_DEALS)).toEqual([SIGNED(PHONE_KEY), SIGNED(TV_KEY), `/${LEGACY_PATH}`, 'no image']);
      // Recommended Items sorts the same products by price: same images, no second request.
      expect(productNames(RECOMMENDED)).toEqual(['No Image Mouse', 'Old Laptop', 'iPhone 16 Pro', 'Galaxy TV']);
      expect(cardImages(RECOMMENDED)).toEqual(['no image', `/${LEGACY_PATH}`, SIGNED(PHONE_KEY), SIGNED(TV_KEY)]);
      expect(fixture.nativeElement.querySelectorAll('img[src="./images/latest-gadgets.svg"]').length).toBe(0);
      const placeholder = fixture.nativeElement.querySelector(`${BEST_DEALS} .product-card__placeholder`) as HTMLElement;
      expect(placeholder.getAttribute('role')).toBe('img');
      expect(placeholder.getAttribute('aria-label')).toBe('No image for No Image Mouse');
    });

    it('shows shelf items their own images and reuses URLs the Home products already loaded', async () => {
      await loadHome();
      await flushImages([PHONE_KEY, TV_KEY]);
      fixture.componentRef.setInput('categories', [{ id: '3', label: 'Electronics' }]);
      await settle();
      http.expectOne(shelfUrl(3)).flush({
        status: 'SUCCESS',
        data: [
          { PRODUCT_ID: 21, PRODUCT_NAME: 'iPhone 16 Pro', SELLING_PRICE: '2000.00', PRODUCT_IMAGE: PHONE_KEY },
          { PRODUCT_ID: 22, PRODUCT_NAME: 'OnePlus Nord', SELLING_PRICE: '340.00', PRODUCT_IMAGE: 'products/eaccde8a263beb0d630e83a3407f9684.png' },
        ],
      });
      await settle();

      // Only the key not loaded yet is requested.
      await flushImages(['products/eaccde8a263beb0d630e83a3407f9684.png']);
      const shelfImages = Array.from(
        fixture.nativeElement.querySelectorAll('.category-shelf__item img') as NodeListOf<HTMLImageElement>,
        (image) => [image.alt, image.getAttribute('src')],
      );
      expect(shelfImages).toEqual([
        ['iPhone 16 Pro', SIGNED(PHONE_KEY)],
        ['OnePlus Nord', SIGNED('products/eaccde8a263beb0d630e83a3407f9684.png')],
      ]);
    });

    // CHANGED (new): another page's images are loaded when it is opened.
    it('loads the images of another page when it is opened', async () => {
      const PAGE_TWO_KEY = 'products/eaccde8a263beb0d630e83a3407f9684.png';
      await flushPage(0, rows(1, 10));
      http.expectNone((request) => request.url.includes('/s3/images/'));

      await clickPage('Next page');
      await flushPage(10, [productRow(11, 5000, { PRODUCT_NAME: 'OnePlus Nord', PRODUCT_IMAGE: PAGE_TWO_KEY })]);
      expect(cardImages(BEST_DEALS)).toEqual(['loading']);
      await flushImages([PAGE_TWO_KEY]);
      expect(cardImages(BEST_DEALS)).toEqual([SIGNED(PAGE_TWO_KEY)]);
    });

    it('never sends a legacy path to the S3 API and shows the placeholder when its file is missing', async () => {
      await loadHome();
      await flushImages([PHONE_KEY, TV_KEY]);
      http.expectNone((request) => request.url.includes('/s3/images/uploads'));

      cardImageOf(BEST_DEALS, 'Old Laptop').dispatchEvent(new Event('error'));
      await settle();

      expect(cardImages(BEST_DEALS)[2]).toBe('no image');
      expect(cardImages(RECOMMENDED)[1]).toBe('no image');
    });

    it('gets one fresh URL when an image fails to display, then shows the placeholder', async () => {
      await loadHome();
      await flushImages([PHONE_KEY, TV_KEY]);

      cardImageOf(BEST_DEALS, 'iPhone 16 Pro').dispatchEvent(new Event('error'));
      await settle();
      expect(cardImages(BEST_DEALS)[0]).toBe('loading');
      await flushImages([PHONE_KEY], 2);
      expect(cardImages(BEST_DEALS)[0]).toBe(SIGNED(PHONE_KEY, 2));

      cardImageOf(BEST_DEALS, 'iPhone 16 Pro').dispatchEvent(new Event('error'));
      await settle();
      http.expectNone((request) => request.url.includes('/s3/images/'));
      expect(cardImages(BEST_DEALS)[0]).toBe('no image');
      expect(cardImages(BEST_DEALS)[1]).toBe(SIGNED(TV_KEY));
    });

    it('shows the placeholder when the image API fails', async () => {
      await loadHome();
      http.expectOne(`/api/s3/images/${PHONE_KEY}`).flush('Server error', { status: 500, statusText: 'Server Error' });
      await flushImages([TV_KEY]);

      expect(cardImages(BEST_DEALS).slice(0, 2)).toEqual(['no image', SIGNED(TV_KEY)]);
    });
  });
});
