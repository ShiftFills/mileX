// CHANGED (new): toolbar account details, account menu and Log Out for Admin and Seller logins.
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { MASTER_DATA_CHANNEL, MASTER_DATA_REFRESH_DELAY_MS } from '@core/services/master-data-sync.service';
import { AuthService } from '@core/services/auth.service';
import { SearchRecord, SearchResults, SearchService } from '@core/services/search.service';
import { LogoManagementService, OrganizationLogo } from '@features/admin/services/logo-management.service';
import { AdminLayout } from './admin-layout';

/** Access token whose claims carry the given USER_ID (decoded by AuthService.userId()). */
function tokenFor(userId: number): string {
  return `header.${btoa(JSON.stringify({ USER_ID: userId })).replace(/=/g, '')}.signature`;
}

// CHANGED (new): the toolbar logo (tested with the real service in "AdminLayout toolbar logo").
const logoServiceStub = {
  provide: LogoManagementService,
  useValue: { activeLogo: () => null, loadActiveLogo: () => undefined },
};

describe('AdminLayout toolbar', () => {
  let fixture: ComponentFixture<AdminLayout>;
  let root: HTMLElement;
  let auth: AuthService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AdminLayout],
      providers: [provideRouter([]), provideHttpClient(), logoServiceStub],
    }).compileComponents();
    auth = TestBed.inject(AuthService);
  });

  afterEach(() => auth.clearSession());

  /** Signs in the way the login API maps a user (USER_NAME becomes the display name). */
  function signIn(userName: string, userType: string, userId = 60): void {
    auth.setSession(
      { id: String(userId), email: '', firstName: userName, lastName: '', userName, userType, userTypeId: 1 },
      tokenFor(userId),
    );
  }

  function render(): void {
    fixture = TestBed.createComponent(AdminLayout);
    fixture.detectChanges();
    root = fixture.nativeElement as HTMLElement;
  }

  function userButton(): HTMLButtonElement {
    return root.querySelector<HTMLButtonElement>('.admin-user')!;
  }

  function openMenu(): void {
    userButton().click();
    fixture.detectChanges();
  }

  it('shows the signed-in Admin\'s name, initials and role with the full Admin menu', () => {
    signIn('Sujan Saha', 'ADMIN');
    render();

    expect(root.querySelector('.admin-user__avatar')?.textContent?.trim()).toBe('SS');
    expect(root.querySelector('.admin-user__name')?.textContent).toContain('Sujan Saha');
    expect(root.querySelector('.admin-user__name small')?.textContent?.trim()).toBe('Admin');
    expect(userButton().getAttribute('aria-label')).toBe('Account menu for Sujan Saha, Admin');
    // CHANGED: the global search names what it finds (customers have no screen to open).
    expect(root.querySelector('.admin-search input')?.getAttribute('placeholder')).toBe(
      'Search products, orders, returns, sellers...',
    );
    expect(root.querySelector('.admin-icon-button[aria-label="Notifications"]')).toBeTruthy();
    expect(root.querySelector('.admin-sidebar')?.textContent).toContain('Seller Verification');
    // CHANGED: Seller Verification stays in the Admin menu.
    expect(root.querySelector('a[href="/admin/sellers"]')).toBeTruthy();
    // CHANGED (new): the Admin menu, without My Orders (a customer screen); Order Management stays.
    const topLevel = Array.from(root.querySelectorAll('.admin-sidebar nav > ul > li > a span'), (label) => label.textContent?.trim());
    // CHANGED: Brands (Brand Management) follows Categories.
    // CHANGED: Subcategories (Subcategory Management) between them.
    // CHANGED: Colours (Colour Management) follows Brands, then Materials, Sizes and Business Types.
    // CHANGED: Banners (Banner Management) follows Business Types.
    // CHANGED: Tax Rates (Tax Rate Management) follows Sizes.
    // CHANGED: Help & Support (the customers' support requests) follows Seller Verification.
    // CHANGED: Logo Management (its own screen, not a Master) follows Banners.
    expect(topLevel).toEqual([
      'Dashboard', 'Products', 'Categories', 'Subcategories', 'Brands', 'Colours', 'Materials', 'Sizes',
      'Tax Rates', 'Business Types', 'Banners', 'Logo Management', 'Order Management', 'Return Request',
      'Seller Verification', 'Help & Support',
    ]);
    expect(root.querySelector('a[href="/admin/support"]')).toBeTruthy();
    expect(root.querySelector('a[href="/admin/logos"]')).toBeTruthy();
    expect(root.querySelector('a[href="/admin/tax-rates"]')).toBeTruthy();
    expect(root.querySelector('a[href="/admin/business-types"]')).toBeTruthy();
    expect(root.querySelector('a[href="/admin/banners"]')).toBeTruthy();
    expect(root.querySelector('a[href="/admin/colours"]')).toBeTruthy();
    expect(root.querySelector('a[href="/admin/materials"]')).toBeTruthy();
    expect(root.querySelector('a[href="/admin/sizes"]')).toBeTruthy();
    expect(root.querySelector('a[href="/admin/my-orders"]')).toBeNull();
  });

  it('shows the signed-in Seller\'s own name and role with the Seller menu', () => {
    signIn('Ravi Kumar', 'SELLER', 61);
    render();

    expect(root.querySelector('.admin-user__avatar')?.textContent?.trim()).toBe('RK');
    expect(root.querySelector('.admin-user__name')?.textContent).toContain('Ravi Kumar');
    expect(root.querySelector('.admin-user__name small')?.textContent?.trim()).toBe('Seller');
    expect(root.textContent).not.toContain('Sujan Saha');
    const sidebar = root.querySelector('.admin-sidebar')?.textContent ?? '';
    expect(sidebar).toContain('Order Management');
    // CHANGED: Seller Verification is Admin only (not in the Seller menu).
    const topLevel = Array.from(root.querySelectorAll('.admin-sidebar nav > ul > li > a span'), (label) => label.textContent?.trim());
    expect(topLevel).toEqual(['Products', 'Order Management', 'Return Request']);
    expect(sidebar).not.toContain('Seller Verification');
    expect(root.querySelector('a[href="/admin/sellers"]')).toBeNull();
    // CHANGED (new): Brand Management is Admin only.
    expect(sidebar).not.toContain('Brands');
    // CHANGED (new): Colour, Material, Size and Business Type Management are Admin only.
    expect(sidebar).not.toContain('Colours');
    expect(sidebar).not.toContain('Materials');
    expect(sidebar).not.toContain('Sizes');
    expect(sidebar).not.toContain('Business Types');
    // CHANGED (new): Tax Rate Management is Admin only.
    expect(sidebar).not.toContain('Tax Rates');
    // CHANGED (new): Banner Management is Admin only.
    expect(sidebar).not.toContain('Banners');
    // CHANGED (new): the Admin Help & Support screen is Admin only.
    expect(sidebar).not.toContain('Help & Support');
    expect(root.querySelector('a[href="/admin/support"]')).toBeNull();
  });

  it('derives initials from user names that are not two plain words', () => {
    signIn('sujan.saha@milex.in', 'ADMIN');
    render();
    expect(root.querySelector('.admin-user__avatar')?.textContent?.trim()).toBe('SS');

    fixture.destroy();
    signIn('admin', 'ADMIN', 62);
    render();
    expect(root.querySelector('.admin-user__avatar')?.textContent?.trim()).toBe('A');
  });

  it('opens an account menu with the user details and a Log Out action', () => {
    signIn('Sujan Saha', 'ADMIN');
    render();

    expect(root.querySelector('#admin-account-menu')).toBeNull();
    expect(userButton().getAttribute('aria-expanded')).toBe('false');
    openMenu();

    const menu = root.querySelector('#admin-account-menu')!;
    expect(userButton().getAttribute('aria-expanded')).toBe('true');
    expect(menu.getAttribute('role')).toBe('menu');
    expect(menu.textContent).toContain('Sujan Saha');
    expect(menu.textContent).toContain('Admin');
    expect(menu.querySelector('[role="menuitem"]')?.textContent?.trim()).toBe('Log Out');
  });

  for (const userType of ['ADMIN', 'SELLER']) {
    it(`logs out a ${userType} by clearing the session and opening the login screen`, () => {
      signIn('Sujan Saha', userType);
      render();
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
      openMenu();

      root.querySelector<HTMLButtonElement>('#admin-account-menu [role="menuitem"]')!.click();
      fixture.detectChanges();

      expect(auth.isAuthenticated()).toBe(false);
      expect(auth.user()).toBeNull();
      expect(auth.token()).toBeNull();
      expect(navigate).toHaveBeenCalledWith('/auth/login');
      expect(root.querySelector('#admin-account-menu')).toBeNull();
      expect(root.querySelector('.admin-user')).toBeNull();
    });
  }

  it('closes the account menu with Escape, an outside click, or the user button again', () => {
    signIn('Sujan Saha', 'ADMIN');
    render();

    openMenu();
    root.querySelector('.admin-account')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(root.querySelector('#admin-account-menu')).toBeNull();

    openMenu();
    root.querySelector<HTMLElement>('.admin-search')!.click();
    fixture.detectChanges();
    expect(root.querySelector('#admin-account-menu')).toBeNull();

    openMenu();
    openMenu();
    expect(root.querySelector('#admin-account-menu')).toBeNull();
  });

  it('shows no account details or Log Out when nobody is signed in', () => {
    render();

    expect(root.querySelector('.admin-user')).toBeNull();
    expect(root.querySelector('#admin-account-menu')).toBeNull();
    expect(root.textContent).not.toContain('Sujan Saha');
    expect(root.querySelector('.admin-icon-button[aria-label="Notifications"]')).toBeTruthy();
  });
});

// CHANGED (new): the header's global search (it was a field with no search behind it).
describe('AdminLayout global search', () => {
  let fixture: ComponentFixture<AdminLayout>;
  let root: HTMLElement;
  let auth: AuthService;
  let search: ReturnType<typeof vi.fn>;

  const record = (module: string, id: number, title: string, extra: Partial<SearchRecord> = {}): SearchRecord =>
    ({ module, id, title, price: null, ...extra });
  /** Every module found something, CUSTOMERS / REFUNDS / SHIPMENTS included (they have no screen here). */
  const everyModule: SearchResults = {
    modules: [
      { module: 'PRODUCTS', records: [record('PRODUCTS', 29, 'LG Smart LED TV', { sku: 'SKU0029', price: 2000 })] },
      { module: 'VARIANTS', records: [record('VARIANTS', 23, 'Black Leather Strong', { productId: 16 })] },
      { module: 'ORDERS', records: [record('ORDERS', 37, 'ORD0028')] },
      { module: 'SELLERS', records: [record('SELLERS', 24, 'GreenMart Supplies')] },
      { module: 'CUSTOMERS', records: [record('CUSTOMERS', 5, 'Pooja Sree')] },
      { module: 'CATEGORIES', records: [record('CATEGORIES', 7, 'Fashion')] },
      { module: 'BRANDS', records: [record('BRANDS', 4, 'Samsung Electronics')] },
      { module: 'RETURNS', records: [record('RETURNS', 2, 'RET0002')] },
      { module: 'REFUNDS', records: [record('REFUNDS', 3, 'REF0003')] },
      { module: 'SHIPMENTS', records: [record('SHIPMENTS', 9, 'SHP0009')] },
    ],
  };

  beforeEach(async () => {
    search = vi.fn(() => of(everyModule));
    await TestBed.configureTestingModule({
      imports: [AdminLayout],
      providers: [
        provideRouter([]), provideHttpClient(), { provide: SearchService, useValue: { search } }, logoServiceStub,
      ],
    }).compileComponents();
    auth = TestBed.inject(AuthService);
  });

  afterEach(() => auth.clearSession());

  async function render(userType: string): Promise<void> {
    auth.setSession(
      { id: '60', email: '', firstName: 'Staff', lastName: '', userName: 'Staff', userType, userTypeId: 1 },
      tokenFor(60),
    );
    fixture = TestBed.createComponent(AdminLayout);
    fixture.detectChanges();
    await fixture.whenStable();
    root = fixture.nativeElement as HTMLElement;
  }

  const field = (): HTMLInputElement => root.querySelector('#admin-global-search') as HTMLInputElement;
  const groups = (): string[] =>
    Array.from(root.querySelectorAll('.search-box__group'), (group) => group.textContent?.trim() ?? '');
  async function type(text: string): Promise<void> {
    field().value = text;
    field().dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 350));
    fixture.detectChanges();
    await fixture.whenStable();
  }

  it('lists an Admin\'s results by module, only the modules with a screen to open', async () => {
    await render('ADMIN');
    await type('le');

    expect(search).toHaveBeenCalledOnce();
    expect(search).toHaveBeenCalledWith('le');
    expect(groups()).toEqual([
      'Products', 'Product variants', 'Orders', 'Return requests', 'Categories', 'Brands', 'Sellers',
    ]);
    expect(root.querySelector('.search-box__panel')?.textContent).not.toContain('Pooja Sree');
    expect(root.querySelector('.search-box__panel')?.textContent).not.toContain('REF0003');
  });

  it('lists only the screens a Seller may open', async () => {
    await render('SELLER');
    await type('le');

    // CHANGED: no Sellers (Seller Verification is Admin only).
    expect(groups()).toEqual(['Products', 'Product variants', 'Orders', 'Return requests']);
    expect(root.querySelector('.search-box__panel')?.textContent).not.toContain('GreenMart Supplies');
    expect(field().getAttribute('placeholder')).toBe('Search products, variants, orders, returns...');
  });

  it('opens a chosen record\'s screen with its title as the search (?q=)', async () => {
    await render('ADMIN');
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await type('ord');

    const order = Array.from(root.querySelectorAll<HTMLElement>('[role="option"]')).find((option) =>
      option.textContent?.includes('ORD0028'),
    )!;
    order.click();
    fixture.detectChanges();

    expect(navigate).toHaveBeenCalledWith(['/admin/orders'], { queryParams: { q: 'ORD0028' } });
    expect(field().value).toBe('');
  });

  it('opens the first module with results for Enter, with the typed text', async () => {
    await render('ADMIN');
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await type('lg tv');

    root.querySelector('.admin-search form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    fixture.detectChanges();
    expect(navigate).toHaveBeenCalledWith(['/admin/products/all'], { queryParams: { q: 'lg tv' } });
  });

  it('sends nothing for one character, and offers Try again after a failure', async () => {
    await render('ADMIN');
    await type('l');
    expect(search).not.toHaveBeenCalled();

    search.mockReturnValueOnce(throwError(() => new Error('down')));
    await type('lg');
    const alert = root.querySelector('.search-box__state--error');
    expect(alert?.textContent).toContain('Search is not available right now.');

    (alert?.querySelector('button') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(search).toHaveBeenCalledTimes(2);
    expect(groups()[0]).toBe('Products');
  });
});

// CHANGED (new): the logo from Logo Management on the left of the toolbar, for Admin and Seller logins; the "milex"
// badge stays the default.
describe('AdminLayout toolbar logo', () => {
  const HOME_URL = '/api/logo/get?id=-1&status=1';
  const LOGO_URL = 'https://cdn.example.com/organization-logo/brand.png';
  const UPDATED_AT = '2026-12-12T14:15:34.000Z';
  const SHOWN_URL = `${LOGO_URL}?v=${Date.parse(UPDATED_AT)}`;
  let fixture: ComponentFixture<AdminLayout>;
  let http: HttpTestingController;
  let auth: AuthService;

  function activeLogo(overrides: Record<string, unknown> = {}) {
    return {
      ORG_LOGO_ID: 6,
      LOGO: 'organization-logo/brand.png',
      LOGO_URL,
      CREATED_AT: '2026-12-12T14:15:25.000Z',
      UPDATED_AT,
      STATUS: 1,
      ...overrides,
    };
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AdminLayout],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthService);
  });

  afterEach(() => {
    http.verify();
    auth.clearSession();
  });

  function render(userType: string): void {
    auth.setSession(
      { id: '60', email: '', firstName: 'Staff', lastName: '', userName: 'Staff', userType, userTypeId: 1 },
      tokenFor(60),
    );
    fixture = TestBed.createComponent(AdminLayout);
    fixture.detectChanges();
  }

  const brand = (): HTMLAnchorElement => (fixture.nativeElement as HTMLElement).querySelector('.admin-brand')!;
  const logoSrc = (): string | null => brand().querySelector('img')?.getAttribute('src') ?? null;

  function expectBadge(): void {
    expect(brand().querySelector('img')).toBeNull();
    expect(brand().querySelector('span')?.textContent?.trim()).toBe('milex');
    expect(brand().classList.contains('has-custom-logo')).toBe(false);
  }

  for (const userType of ['ADMIN', 'SELLER']) {
    it(`shows the newest active logo to a${userType === 'ADMIN' ? 'n Admin' : ' Seller'}, the milex badge until then`, () => {
      render(userType);
      expectBadge();

      http.expectOne(HOME_URL).flush({
        success: true,
        data: [activeLogo({ ORG_LOGO_ID: 3, UPDATED_AT: '2026-12-09T11:09:00.000Z' }), activeLogo()],
      });
      fixture.detectChanges();

      expect(logoSrc()).toBe(SHOWN_URL);
      expect(brand().querySelector('img')?.getAttribute('alt')).toBe('MileX');
      expect(brand().querySelector('span')).toBeNull();
      expect(brand().classList.contains('has-custom-logo')).toBe(true);
      expect(brand().getAttribute('aria-label')).toBe('MileX home');
      expect(brand().getAttribute('href')).toBe('/');
    });
  }

  it('shows an upload, replace or delete in Logo Management at once, with no request of its own', () => {
    render('ADMIN');
    http.expectOne(HOME_URL).flush({ success: true, data: [activeLogo()] });
    fixture.detectChanges();
    expect(logoSrc()).toBe(SHOWN_URL);

    // Logo Management's listing answer (the same request) after an upload: the newer logo.
    const logos = TestBed.inject(LogoManagementService);
    let listed: OrganizationLogo[] = [];
    logos.getOrganizationLogos().subscribe((answer) => (listed = answer));
    const signed = 'https://bucket.s3.ap-south-1.amazonaws.com/organization-logo/new.png?X-Amz-Credential=abc&X-Amz-Signature=def';
    http.expectOne(HOME_URL).flush({
      success: true,
      data: [activeLogo(), activeLogo({ ORG_LOGO_ID: 9, LOGO_URL: signed, UPDATED_AT: '2026-12-16T09:00:00.000Z' })],
    });
    logos.useLogoList(listed);
    fixture.detectChanges();
    expect(logoSrc()).toBe(signed);

    // Every logo deleted: the default badge.
    logos.useLogoList([]);
    fixture.detectChanges();
    expectBadge();
  });

  it('keeps the milex badge when logo/get fails or no image can be displayed', () => {
    render('ADMIN');
    http.expectOne(HOME_URL).flush({ success: false, message: 'Server error' }, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expectBadge();

    TestBed.inject(LogoManagementService).refreshActiveLogo();
    http.expectOne(HOME_URL).flush({ success: true, data: [activeLogo({ LOGO: null })] });
    fixture.detectChanges();
    expect(logoSrc()).toBe(SHOWN_URL);

    // The image does not display and there is no stored key to show instead.
    brand().querySelector('img')!.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expectBadge();
  });

  it('shows a logo changed in another tab without a refresh', async () => {
    const otherTab = new BroadcastChannel(MASTER_DATA_CHANNEL);
    try {
      render('SELLER');
      http.expectOne(HOME_URL).flush({ success: true, data: [activeLogo()] });
      fixture.detectChanges();

      otherTab.postMessage({ type: 'master-data-changed', source: 'another-tab', kinds: ['logos'] });
      const request = await vi.waitFor(() => http.expectOne(HOME_URL), { timeout: MASTER_DATA_REFRESH_DELAY_MS + 1000 });
      request.flush({
        success: true,
        data: [activeLogo({ LOGO_URL: 'https://cdn.example.com/organization-logo/replaced.png', UPDATED_AT: '2026-12-16T10:00:00.000Z' })],
      });
      fixture.detectChanges();
      expect(logoSrc()).toBe(`https://cdn.example.com/organization-logo/replaced.png?v=${Date.parse('2026-12-16T10:00:00.000Z')}`);

      otherTab.postMessage({ type: 'master-data-changed', source: 'another-tab', kinds: ['logos'] });
      (await vi.waitFor(() => http.expectOne(HOME_URL), { timeout: MASTER_DATA_REFRESH_DELAY_MS + 1000 }))
        .flush({ success: true, count: 0, data: [] });
      fixture.detectChanges();
      expectBadge();
    } finally {
      otherTab.close();
    }
  });
});
