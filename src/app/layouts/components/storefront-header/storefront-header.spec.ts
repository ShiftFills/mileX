import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, RouterOutlet, provideRouter } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';
import { routes as appRoutes } from '../../../app.routes';
import { AuthService } from '@core/services/auth.service';
import { CartService } from '@core/services/cart.service';
import { ProductCatalogService } from '@core/services/product-catalog.service';
import { SearchModuleResults, SearchRecord, SearchResults, SearchService } from '@core/services/search.service';
import { LogoManagementService } from '@features/admin/services/logo-management.service';
import { Product } from '@shared/models';
import { StorefrontHeader } from './storefront-header';

// CHANGED: the header badge reads badgeCount.
const cartServiceStub = { provide: CartService, useValue: { count: () => 0, badgeCount: () => 0 } };
const products = signal<Product[]>([]);
const catalogStatus = signal<'idle' | 'loading' | 'success' | 'error'>('idle');
const catalogError = signal<string | null>(null);
const categoryServiceStub = {
  provide: ProductCatalogService,
  useValue: {
    products: products.asReadonly(),
    status: catalogStatus.asReadonly(),
    error: catalogError.asReadonly(),
    load: () => undefined,
    // CHANGED (new): the Home page (rendered by the auth navigation tests) loads its products and
    // category shelves with loadListingPage.
    loadListingPage: () => of({ items: [], page: 1, pageSize: 10, hasNext: false }),
    loadCategories: () => of([
      { id: '31', label: 'Housewares' },
      { id: '44', label: 'Outdoor' },
    ]),
    getErrorMessage: () => 'Categories are unavailable.',
  },
};
// CHANGED (new): the brand logo (tested with the real service in "StorefrontHeader brand logo").
const logoServiceStub = {
  provide: LogoManagementService,
  useValue: { activeLogo: () => null, loadActiveLogo: () => undefined },
};

@Component({ template: '' })
class TestHomePage {}

@Component({
  imports: [RouterOutlet, StorefrontHeader],
  template: '<app-storefront-header /><router-outlet />',
})
class TestStorefrontShell {}

describe('StorefrontHeader account menu', () => {
  let fixture: ComponentFixture<StorefrontHeader>;
  let root: HTMLElement;
  let auth: AuthService;

  async function openMenu(): Promise<void> {
    (root.querySelector('.store-header__account-trigger') as HTMLButtonElement).click();
    await fixture.whenStable();
  }

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [StorefrontHeader],
      providers: [provideRouter([
        { path: 'checkout/address', children: [] },
        { path: 'auth/login', component: TestHomePage },
        { path: 'auth/register', component: TestHomePage },
      ]), cartServiceStub, categoryServiceStub, logoServiceStub],
    }).compileComponents();
    auth = TestBed.inject(AuthService);
    fixture = TestBed.createComponent(StorefrontHeader);
    root = fixture.nativeElement as HTMLElement;
    await fixture.whenStable();
  });

  afterEach(() => localStorage.clear());

  it('offers login and register to guests', async () => {
    await openMenu();
    const links = Array.from(root.querySelectorAll('#account-menu a')).map((a) => a.textContent?.trim());
    expect(links).toEqual(['Login', 'Register']);
  });

  it('navigates to Login from the account menu', async () => {
    await openMenu();
    (root.querySelector('#account-menu a[href="/auth/login"]') as HTMLAnchorElement).click();
    await fixture.whenStable();

    expect(TestBed.inject(Router).url).toBe('/auth/login');
  });

  it('navigates to Register from the account menu', async () => {
    await openMenu();
    (root.querySelector('#account-menu a[href="/auth/register"]') as HTMLAnchorElement).click();
    await fixture.whenStable();

    expect(TestBed.inject(Router).url).toBe('/auth/register');
  });

  // CHANGED (new): My Orders and Track Order open the customer-only order history.
  it('shows Track Order to a guest, a customer, but not to an Admin or a Seller', async () => {
    const trackOrder = (): HTMLAnchorElement | null => root.querySelector('a[href="/orders"]');
    expect(trackOrder()?.textContent).toContain('Track Order');

    auth.setSession({ id: '7', email: '', firstName: 'Asha', lastName: '', userType: 'CUSTOMER' }, 'token');
    await fixture.whenStable();
    expect(trackOrder()).not.toBeNull();

    for (const userType of ['ADMIN', 'SELLER']) {
      auth.setSession({ id: '1', email: '', firstName: 'Staff', lastName: '', userType }, 'token');
      await fixture.whenStable();
      expect(trackOrder(), userType).toBeNull();
    }
  });

  it('leaves My Orders out of an Admin\'s account menu', async () => {
    auth.setSession({ id: '1', email: 'admin@milex.in', firstName: 'Sujan', lastName: 'Saha', userType: 'ADMIN' }, 'token');
    await openMenu();
    const links = Array.from(root.querySelectorAll('#account-menu a')).map((a) => a.textContent?.trim());
    expect(links).not.toContain('My Orders');
    expect(root.querySelector('a[href="/orders"]')).toBeNull();
  });

  describe('when signed in', () => {
    beforeEach(async () => {
      // CHANGED: a customer account (My Orders is for customers).
      auth.setSession(
        { id: '1', email: 'sujansaha@gmail.com', firstName: 'Sujan', lastName: 'saha', userType: 'CUSTOMER' },
        'token',
      );
      await openMenu();
    });

    it('shows the profile summary and account links', () => {
      expect(root.querySelector('.store-header__profile strong')?.textContent).toBe('Sujan saha');
      expect(root.querySelector('.store-header__profile small')?.textContent).toBe('sujansaha@gmail.com');
      const links = Array.from(root.querySelectorAll('#account-menu a')).map((a) => [a.textContent?.trim(), a.getAttribute('href')]);
      expect(links).toEqual([
        ['My Orders', '/orders'],
        ['My Addresses', '/checkout/address'],
        ['Offers / Discounts', '/offers'],
        ['My Account', '/account'],
        ['Help & Support', '/help'],
      ]);
    });

    it('navigates to the delivery address screen when My Addresses is clicked', async () => {
      (root.querySelector('#account-menu a[href="/checkout/address"]') as HTMLAnchorElement).click();
      await fixture.whenStable();
      expect(TestBed.inject(Router).url).toBe('/checkout/address');
    });

    it('logs out, closes the menu and returns home', async () => {
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl');
      (root.querySelector('#account-menu button[role="menuitem"]') as HTMLButtonElement).click();
      await fixture.whenStable();
      expect(auth.isAuthenticated()).toBe(false);
      expect(root.querySelector('#account-menu')).toBeNull();
      expect(navigate).toHaveBeenCalledWith('/');
    });

    it('closes when clicking outside', async () => {
      document.body.click();
      await fixture.whenStable();
      expect(root.querySelector('#account-menu')).toBeNull();
    });
  });
});

describe('StorefrontHeader auth navigation integration', () => {
  let fixture: ComponentFixture<TestStorefrontShell>;
  let root: HTMLElement;

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [TestStorefrontShell],
      providers: [provideRouter(appRoutes), cartServiceStub, categoryServiceStub, logoServiceStub],
    }).compileComponents();

    fixture = TestBed.createComponent(TestStorefrontShell);
    root = fixture.nativeElement as HTMLElement;
    await TestBed.inject(Router).navigateByUrl('/');
    await fixture.whenStable();
  });

  afterEach(() => localStorage.clear());

  it('opens the real Login screen inside AuthLayout from the account menu', async () => {
    (root.querySelector('.store-header__account-trigger') as HTMLButtonElement).click();
    await fixture.whenStable();
    (root.querySelector('#account-menu a[href="/auth/login"]') as HTMLAnchorElement).click();
    await fixture.whenStable();

    expect(TestBed.inject(Router).url).toBe('/auth/login');
    expect(root.querySelector('.auth.auth--login app-login')).not.toBeNull();
  });

  it('opens the real Registration screen inside AuthLayout from the account menu', async () => {
    (root.querySelector('.store-header__account-trigger') as HTMLButtonElement).click();
    await fixture.whenStable();
    (root.querySelector('#account-menu a[href="/auth/register"]') as HTMLAnchorElement).click();
    await fixture.whenStable();

    expect(TestBed.inject(Router).url).toBe('/auth/register');
    expect(root.querySelector('.auth.auth--register app-register')).not.toBeNull();
  });

  it('opens the real Login screen in its seller variant from Sell on Milex', async () => {
    const sellLink = root.querySelector('.store-header__utility-nav a[href="/auth/login?audience=seller"]') as HTMLAnchorElement;
    expect(sellLink.textContent).toContain('Sell on Milex');
    sellLink.click();
    await fixture.whenStable();

    expect(TestBed.inject(Router).url).toBe('/auth/login?audience=seller');
    expect(root.querySelector('.auth.auth--login app-login')).not.toBeNull();
    expect(root.querySelector('#login-title')?.textContent).toBe('Seller Login');
  });
});

// CHANGED (new): GET search suggestions in the header search box (guests and customers).
describe('StorefrontHeader search suggestions', () => {
  let fixture: ComponentFixture<StorefrontHeader>;
  let root: HTMLElement;
  let auth: AuthService;
  let search: ReturnType<typeof vi.fn>;

  const record = (id: number, overrides: Partial<SearchRecord> = {}): SearchRecord => ({
    module: 'PRODUCTS', id, title: `Wireless Mouse ${id}`, sku: `SKU00${id}`, brandName: 'Samsung Electronics',
    categoryName: 'Electronics', price: 2000, ...overrides,
  });
  /** A search answer: PRODUCTS records with these RECORD_IDs, then any other modules. */
  // CHANGED: every result of the text (the API has no LIMIT / OFFSET pages).
  const page = (ids: number[], others: SearchModuleResults[] = []): SearchResults => ({
    modules: [{ module: 'PRODUCTS', records: ids.map((id) => record(id)) }, ...others],
  });

  beforeEach(async () => {
    localStorage.clear();
    search = vi.fn(() => of(page([18, 19])));
    await TestBed.configureTestingModule({
      imports: [StorefrontHeader],
      providers: [
        provideRouter([{ path: 'products', children: [] }, { path: 'products/:id', children: [] }]),
        cartServiceStub,
        categoryServiceStub,
        logoServiceStub,
        { provide: SearchService, useValue: { search } },
      ],
    }).compileComponents();
    auth = TestBed.inject(AuthService);
    fixture = TestBed.createComponent(StorefrontHeader);
    root = fixture.nativeElement as HTMLElement;
    await fixture.whenStable();
  });

  afterEach(() => localStorage.clear());

  const field = (): HTMLInputElement => root.querySelector('#store-search') as HTMLInputElement;
  const panel = (): HTMLElement | null => root.querySelector('.search-box__panel');
  const labels = (): string[] =>
    Array.from(root.querySelectorAll('[role="option"] .search-box__label')).map((label) => label.textContent?.trim() ?? '');

  async function type(value: string): Promise<void> {
    field().value = value;
    field().dispatchEvent(new Event('input', { bubbles: true }));
    await fixture.whenStable();
  }

  /** Waits past the typing debounce (300 ms). */
  async function pause(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 350));
    await fixture.whenStable();
  }

  // CHANGED: the text only (no LIMIT / OFFSET).
  it('searches once typing pauses, with the text, and lists the products', async () => {
    await type('w');
    await type('wi');
    await type('wir');
    expect(search).not.toHaveBeenCalled();

    await pause();

    expect(search).toHaveBeenCalledOnce();
    expect(search).toHaveBeenCalledWith('wir');
    expect(field().getAttribute('role')).toBe('combobox');
    expect(labels()).toEqual(['Wireless Mouse 18', 'Wireless Mouse 19']);
    const first = root.querySelector('[role="option"]') as HTMLElement;
    expect(first.querySelector('.search-box__detail')?.textContent).toBe('Samsung Electronics · Electronics');
    expect(first.querySelector('.search-box__caption')?.textContent).toBe('SKU: SKU0018');
    expect(first.querySelector('.search-box__meta')?.textContent).toBe('₹2,000');
  });

  it('sends nothing for empty, whitespace-only or single-character text, nor for the same text again', async () => {
    for (const text of ['', '   ', 'w', ' w ']) {
      await type(text);
      await pause();
    }
    expect(search).not.toHaveBeenCalled();
    expect(panel()).toBeNull();

    await type('wi');
    await pause();
    await type('wi ');
    await pause();
    expect(search).toHaveBeenCalledOnce();
  });

  it('opens the product page of the chosen product (RECORD_ID)', async () => {
    await type('wi');
    await pause();

    (root.querySelectorAll('[role="option"]')[1] as HTMLElement).click();
    await fixture.whenStable();

    expect(TestBed.inject(Router).url).toBe('/products/19');
    expect(panel()).toBeNull();
  });

  it('shows a section per module it can open, and leaves out the others', async () => {
    search.mockReturnValueOnce(
      of(
        page([17], [
          { module: 'ORDERS', records: [record(37, { module: 'ORDERS', title: 'ORD0020' })] },
          { module: 'CATEGORIES', records: [record(3, { module: 'CATEGORIES', title: 'Wireless Audio', price: null })] },
          { module: 'VARIANTS', records: [record(5, { module: 'VARIANTS', title: 'Mouse - Black', productId: 17 })] },
          { module: 'VARIANTS', records: [record(6, { module: 'VARIANTS', title: 'No product ID' })] },
        ]),
      ),
    );
    await type('wi');
    await pause();

    expect(Array.from(root.querySelectorAll('.search-box__group')).map((heading) => heading.textContent?.trim())).toEqual([
      'Products', 'Product variants', 'Categories',
    ]);
    expect(labels()).toEqual(['Wireless Mouse 17', 'Mouse - Black', 'Wireless Audio']);

    (root.querySelectorAll('[role="option"]')[2] as HTMLElement).click();
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/products?category=3');
  });

  it('opens a variant\'s product page', async () => {
    search.mockReturnValueOnce(
      of(page([], [
        { module: 'VARIANTS', records: [record(5, { module: 'VARIANTS', title: 'Mouse - Black', productId: 17 })] },
      ])),
    );
    await type('wi');
    await pause();

    (root.querySelector('[role="option"]') as HTMLElement).click();
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/products/17');
  });

  it('shows no results for an answer with nothing it can show', async () => {
    search.mockReturnValueOnce(of({ modules: [] }));
    await type('zz');
    await pause();

    expect(panel()?.textContent).toContain('No results found for “zz”.');
  });

  it('clears the results and cancels the search in flight when the field is emptied', async () => {
    const answer = new Subject<SearchResults>();
    search.mockReturnValueOnce(of(page([18]))).mockReturnValueOnce(answer);
    await type('wi');
    await pause();
    await type('wir');
    await pause();
    expect(answer.observed).toBe(true);

    await type('');
    await pause();

    expect(answer.observed).toBe(false);
    expect(panel()).toBeNull();
    // Typing the old text again searches again (its results were cleared).
    await type('wi');
    await pause();
    expect(search).toHaveBeenCalledTimes(3);
    expect(labels()).toEqual(['Wireless Mouse 18', 'Wireless Mouse 19']);
  });

  // CHANGED: was "Show more results" (OFFSET + LIMIT). The API ignores OFFSET and answers every record at once, so
  // a "more" request only repeated the same records.
  it('shows every record of the text from one request, without Show more results', async () => {
    search.mockReturnValueOnce(of(page([18, 19, 20, 21, 22, 23, 24, 25, 26, 27])));
    await type('wi');
    await pause();

    expect(labels().length).toBe(10);
    expect(panel()?.querySelector('.search-box__more')).toBeNull();
    expect(search).toHaveBeenCalledOnce();
  });

  it('shows a plain message for a failed search, never the API text, and Try again repeats it', async () => {
    search.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 401, error: { message: 'Access token is required' } })),
    );
    await type('wi');
    await pause();

    const alert = panel()?.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('Search is not available right now. Please try again.');
    expect(alert?.textContent).not.toContain('Access token');

    (alert?.querySelector('button') as HTMLButtonElement).click();
    await fixture.whenStable();

    expect(search).toHaveBeenCalledTimes(2);
    expect(search).toHaveBeenLastCalledWith('wi');
    expect(labels()).toEqual(['Wireless Mouse 18', 'Wireless Mouse 19']);
  });

  it('shows the Products page listing again when the box is emptied while that page shows a search', async () => {
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/products?q=wi&sort=name');
    await type('wi');
    await type('');
    await fixture.whenStable();
    expect(router.url).toBe('/products?sort=name');

    // Anywhere else, emptying the box changes no page.
    await router.navigateByUrl('/products/18');
    await type('wi');
    await type('');
    await fixture.whenStable();
    expect(router.url).toBe('/products/18');
  });

  it('still opens the product list with the text on Enter', async () => {
    await type('wi');
    root.querySelector('.store-header__search form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await fixture.whenStable();

    expect(TestBed.inject(Router).url).toBe('/products?q=wi');
  });

  it('keeps the plain search for an Admin or a Seller session', async () => {
    for (const userType of ['ADMIN', 'SELLER']) {
      auth.setSession({ id: '1', email: '', firstName: 'Staff', lastName: '', userType }, 'token');
      await fixture.whenStable();
      await type(`wi ${userType}`);
      await pause();

      expect(field().getAttribute('role'), userType).toBeNull();
      expect(panel(), userType).toBeNull();
    }
    expect(search).not.toHaveBeenCalled();
  });
});

describe('StorefrontHeader Browse All Products menu', () => {
  let fixture: ComponentFixture<StorefrontHeader>;
  let root: HTMLElement;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [StorefrontHeader],
      providers: [provideRouter([{ path: 'products', children: [] }]), cartServiceStub, categoryServiceStub, logoServiceStub],
    }).compileComponents();
    fixture = TestBed.createComponent(StorefrontHeader);
    root = fixture.nativeElement as HTMLElement;
    await fixture.whenStable();
  });

  async function toggleMenu(): Promise<void> {
    (root.querySelector('.store-header__more-trigger') as HTMLButtonElement).click();
    await fixture.whenStable();
  }

  it('opens and closes from its toggle button', async () => {
    await toggleMenu();
    expect(root.querySelector('#more-menu')).not.toBeNull();

    await toggleMenu();
    expect(root.querySelector('#more-menu')).toBeNull();
  });

  it('stays open for clicks inside the menu', async () => {
    await toggleMenu();
    (root.querySelector('#more-menu') as HTMLElement).click();
    await fixture.whenStable();

    expect(root.querySelector('#more-menu')).not.toBeNull();
  });

  it('closes when clicking outside the menu and toggle', async () => {
    await toggleMenu();
    document.body.click();
    await fixture.whenStable();

    expect(root.querySelector('#more-menu')).toBeNull();
  });

  it('navigates to products and closes when selecting Browse all products', async () => {
    await toggleMenu();
    (root.querySelector('#more-menu a') as HTMLAnchorElement).click();
    await fixture.whenStable();

    expect(TestBed.inject(Router).url).toBe('/products');
    expect(root.querySelector('#more-menu')).toBeNull();
  });
});

describe('StorefrontHeader mobile category popup', () => {
  let fixture: ComponentFixture<StorefrontHeader>;
  let root: HTMLElement;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [StorefrontHeader],
      providers: [provideRouter([
        { path: '', pathMatch: 'full', component: TestHomePage },
        { path: 'products', children: [] },
      ]), cartServiceStub, categoryServiceStub, logoServiceStub],
    }).compileComponents();
    fixture = TestBed.createComponent(StorefrontHeader);
    root = fixture.nativeElement as HTMLElement;
    await fixture.whenStable();
  });

  async function toggleMenu(): Promise<void> {
    (root.querySelector('.store-header__mobile-toggle') as HTMLButtonElement).click();
    await fixture.whenStable();
  }

  it('renders category labels and IDs from the category lookup', async () => {
    await toggleMenu();
    const labels = Array.from(root.querySelectorAll('#category-popup > a')).map((link) => link.textContent?.trim());
    expect(labels).toEqual([
      'Home',
      'Housewares',
      'Outdoor',
      'Browse all products',
    ]);
    expect(root.querySelector('.store-header__category-menu-close')).toBeNull();
    expect(root.querySelector('#category-popup')?.textContent).not.toContain('All Categories');
    expect((root.querySelector('.store-header__all-categories') as HTMLButtonElement).textContent).toContain('All Categories');
  });

  it('opens and can be reopened after closing', async () => {
    await toggleMenu();
    expect(root.querySelector('#category-popup.is-open')).not.toBeNull();

    document.body.click();
    await fixture.whenStable();
    expect(root.querySelector('#category-popup.is-open')).toBeNull();

    await toggleMenu();
    expect(root.querySelector('#category-popup.is-open')).not.toBeNull();
  });

  it('stays open when clicking inside and closes when clicking outside', async () => {
    await toggleMenu();
    (root.querySelector('#category-popup') as HTMLElement).click();
    await fixture.whenStable();
    expect(root.querySelector('#category-popup.is-open')).not.toBeNull();

    document.body.click();
    await fixture.whenStable();
    expect(root.querySelector('#category-popup.is-open')).toBeNull();
  });

  it('closes when Escape is pressed', async () => {
    await toggleMenu();
    root.querySelector('.store-header__categories')?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await fixture.whenStable();

    expect(root.querySelector('#category-popup.is-open')).toBeNull();
  });

  it('navigates using the selected category ID and closes the popup', async () => {
    await toggleMenu();
    (root.querySelector('#category-popup a[href*="category=31"]') as HTMLAnchorElement).click();
    await fixture.whenStable();

    expect(TestBed.inject(Router).url).toBe('/products?category=31');
    expect(root.querySelector('#category-popup.is-open')).toBeNull();
  });

  it('navigates Home to the existing root route and closes the popup', async () => {
    await toggleMenu();
    (root.querySelector('#category-popup a[href="/"]') as HTMLAnchorElement).click();
    await fixture.whenStable();

    expect(TestBed.inject(Router).url).toBe('/');
    expect(root.querySelector('#category-popup.is-open')).toBeNull();
  });

  it('uses the existing products route for More and closes the popup', async () => {
    await toggleMenu();
    (root.querySelector('#category-popup .store-header__category-popup-more') as HTMLAnchorElement).click();
    await fixture.whenStable();

    expect(TestBed.inject(Router).url).toBe('/products');
    expect(root.querySelector('#category-popup.is-open')).toBeNull();
  });

  it('opens from the desktop All Categories hamburger as well', async () => {
    (root.querySelector('.store-header__all-categories') as HTMLButtonElement).click();
    await fixture.whenStable();

    expect(root.querySelector('#category-popup.is-open')).not.toBeNull();
  });

  it('aligns the mobile popup to the mobile hamburger trigger', async () => {
    const trigger = root.querySelector('.store-header__mobile-toggle') as HTMLButtonElement;
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
      left: 16, right: 390, top: 100, bottom: 148, width: 374, height: 48, x: 16, y: 100,
      toJSON: () => ({}),
    } as DOMRect);

    trigger.click();
    await fixture.whenStable();

    const popup = root.querySelector('#category-popup') as HTMLElement;
    expect(popup.style.left).toBe('16px');
    expect(popup.style.top).toBe('148px');
  });

  it('aligns the desktop popup to the desktop All Categories control', async () => {
    const trigger = root.querySelector('.store-header__all-categories') as HTMLButtonElement;
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
      left: 32, right: 150, top: 180, bottom: 232, width: 118, height: 52, x: 32, y: 180,
      toJSON: () => ({}),
    } as DOMRect);

    trigger.click();
    await fixture.whenStable();

    const popup = root.querySelector('#category-popup') as HTMLElement;
    expect(popup.style.left).toBe('32px');
    expect(popup.style.top).toBe('232px');
  });
});

// CHANGED (new): the active logo from Logo Management, with the default logo as the fallback.
describe('StorefrontHeader brand logo', () => {
  const DEFAULT_LOGO = 'images/Link%20-%20Brand%20Logo.svg';
  const LOGO_URL = 'https://cdn.example.com/organization-logo/brand.png';
  // CHANGED (new): Home's exact request, and LOGO_URL as shown: with the logo's last change (UPDATED_AT) as v.
  // CHANGED: id=-1, of which Home shows the newest active logo (the user's choice; it was id=1).
  const HOME_URL = '/api/logo/get?id=-1&status=1';
  const SHOWN_URL = `${LOGO_URL}?v=${Date.parse('2026-12-09T05:16:57.000Z')}`;
  let http: HttpTestingController;

  function activeLogo(overrides: Record<string, unknown> = {}) {
    return {
      ORG_LOGO_ID: 3,
      LOGO: 'organization-logo/brand.png',
      LOGO_URL,
      STATUS: 1,
      CREATED_AT: '2026-12-09T05:02:38.000Z',
      UPDATED_AT: '2026-12-09T05:16:57.000Z',
      ...overrides,
    };
  }

  async function createHeader(): Promise<{ fixture: ComponentFixture<StorefrontHeader>; brand: () => HTMLAnchorElement }> {
    const fixture = TestBed.createComponent(StorefrontHeader);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    return { fixture, brand: () => root.querySelector('.store-header__brand') as HTMLAnchorElement };
  }

  const logoSrc = (brand: HTMLAnchorElement): string | null => brand.querySelector('img')?.getAttribute('src') ?? null;

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [StorefrontHeader],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        cartServiceStub,
        categoryServiceStub,
        { provide: SearchService, useValue: { search: () => of({ modules: [] }) } },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
  });

  // CHANGED: logo/get?id=-1&status=1, its newest active logo; LOGO_URL carries its version (UPDATED_AT) against the cache.
  it('shows the newest active logo from logo/get?id=-1&status=1, loaded once for every header', async () => {
    const { fixture, brand } = await createHeader();
    expect(logoSrc(brand())).toBe(DEFAULT_LOGO);

    http.expectOne(HOME_URL).flush({
      success: true,
      data: [
        activeLogo({ ORG_LOGO_ID: 4, LOGO_URL: 'https://cdn.example.com/organization-logo/older.png', CREATED_AT: '2026-12-09T05:10:00.000Z', UPDATED_AT: null }),
        activeLogo(),
      ],
    });
    await fixture.whenStable();
    expect(logoSrc(brand())).toBe(SHOWN_URL);
    expect(brand().querySelector('img')?.getAttribute('alt')).toBe('MileX');
    expect(brand().classList.contains('has-custom-logo')).toBe(true);

    // Another page's header: the shared answer, no new request.
    const second = await createHeader();
    http.expectNone(HOME_URL);
    expect(logoSrc(second.brand())).toBe(SHOWN_URL);
  });

  // CHANGED (new): Logo Management reads Home's logo again after a change; a logo replaced at the same LOGO_URL gets a
  // new address (its new UPDATED_AT), so the browser cannot show the old image from its cache.
  it('shows a replaced logo at once, even at the same LOGO_URL, and keeps a signed URL as sent', async () => {
    const { fixture, brand } = await createHeader();
    http.expectOne(HOME_URL).flush({ success: true, data: [activeLogo()] });
    await fixture.whenStable();
    expect(logoSrc(brand())).toBe(SHOWN_URL);

    TestBed.inject(LogoManagementService).refreshActiveLogo();
    http.expectOne(HOME_URL).flush({ success: true, data: [activeLogo({ UPDATED_AT: '2026-12-09T11:30:00.000Z' })] });
    await fixture.whenStable();
    expect(logoSrc(brand())).toBe(`${LOGO_URL}?v=${Date.parse('2026-12-09T11:30:00.000Z')}`);

    const signed = 'https://bucket.s3.ap-south-1.amazonaws.com/organization-logo/brand.png?X-Amz-Credential=abc&X-Amz-Signature=def';
    TestBed.inject(LogoManagementService).refreshActiveLogo();
    http.expectOne(HOME_URL).flush({ success: true, data: [activeLogo({ LOGO_URL: signed })] });
    await fixture.whenStable();
    expect(logoSrc(brand())).toBe(signed);
  });

  // CHANGED (new): an invalid LOGO_URL is never put in the image (no broken image icon).
  it('shows the stored S3 key for an invalid LOGO_URL, and the default logo when there is nothing to show', async () => {
    const { fixture, brand } = await createHeader();
    http.expectOne(HOME_URL).flush({ success: true, data: [activeLogo({ LOGO_URL: 'not a url' })] });
    await fixture.whenStable();
    expect(logoSrc(brand())).toBe(DEFAULT_LOGO);
    http.expectOne((request) => request.url.endsWith('/s3/images/organization-logo/brand.png')).flush({
      success: true,
      imageKey: 'organization-logo/brand.png',
      imageUrl: 'https://signed.example.com/brand.png',
      expiresIn: 3600,
    });
    await fixture.whenStable();
    expect(logoSrc(brand())).toBe('https://signed.example.com/brand.png');

    TestBed.inject(LogoManagementService).refreshActiveLogo();
    http.expectOne(HOME_URL).flush({ success: true, data: [activeLogo({ LOGO_URL: 'undefined', LOGO: null })] });
    await fixture.whenStable();
    expect(logoSrc(brand())).toBe(DEFAULT_LOGO);
    expect(brand().classList.contains('has-custom-logo')).toBe(false);
  });

  it('keeps the default logo when no logo is active', async () => {
    const { fixture, brand } = await createHeader();
    http.expectOne(HOME_URL).flush({ success: true, count: 0, data: [] });
    await fixture.whenStable();

    expect(logoSrc(brand())).toBe(DEFAULT_LOGO);
    expect(brand().classList.contains('has-custom-logo')).toBe(false);
  });

  it("keeps the default logo for a guest when logo/get answers 401", async () => {
    const { fixture, brand } = await createHeader();
    http.expectOne(HOME_URL).flush(
      { status: 'FAILED', message: 'Access token is required' },
      { status: 401, statusText: 'Unauthorized' },
    );
    await fixture.whenStable();

    expect(logoSrc(brand())).toBe(DEFAULT_LOGO);
  });

  it('shows the stored S3 key when LOGO_URL cannot be displayed, then the default logo', async () => {
    const { fixture, brand } = await createHeader();
    http.expectOne(HOME_URL).flush({ success: true, data: [activeLogo()] });
    await fixture.whenStable();

    brand().querySelector('img')!.dispatchEvent(new Event('error'));
    await fixture.whenStable();
    http.expectOne((request) => request.url.endsWith('/s3/images/organization-logo/brand.png')).flush({
      success: true,
      imageKey: 'organization-logo/brand.png',
      imageUrl: 'https://signed.example.com/brand.png',
      expiresIn: 3600,
    });
    await fixture.whenStable();
    expect(logoSrc(brand())).toBe('https://signed.example.com/brand.png');

    // The signed URL fails too: one fresh signed URL is asked for; none comes, so the default logo.
    brand().querySelector('img')!.dispatchEvent(new Event('error'));
    await fixture.whenStable();
    http.match((request) => request.url.includes('/s3/images/')).forEach((request) => request.flush({
      success: false,
      message: 'Image not found',
    }));
    await fixture.whenStable();
    expect(logoSrc(brand())).toBe(DEFAULT_LOGO);
  });
});