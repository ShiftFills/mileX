// CHANGED: Seller tests now use real paths (`/admin/products/new` etc.), allow all product routes, and check other admin routes stay blocked.
import { Location } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideLocationMocks } from '@angular/common/testing';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRouteSnapshot, CanMatchFn, NavigationEnd, Router, RouterStateSnapshot, Route, UrlSegment, UrlTree,
  provideRouter,
} from '@angular/router';
import { filter, firstValueFrom, of } from 'rxjs';
import { SellerAccountRecord, SellerOnboardingService } from '@features/seller/services/seller-onboarding.service';
import { routes } from '../../app.routes';
import { AuthService } from '../services/auth.service';
import { roleMatchGuard, storefrontHomeGuard } from './role-match.guard';

// CHANGED (new): an access token whose USER_ID claim AuthService reads (for the Seller Dashboard's account lookup).
function tokenFor(userId: number): string {
  return `header.${btoa(JSON.stringify({ USER_ID: userId })).replace(/=/g, '')}.signature`;
}

// CHANGED (new): a signed-in Admin never sees the storefront Home.
// CHANGED: a signed-in Seller never sees it either (the user's requirement, 2026-12-12).
describe('storefrontHomeGuard', () => {
  let authenticated: boolean;
  let userType: string | undefined;
  // CHANGED (new): the seller record the Seller Dashboard's guard reads (an active seller unless a test says otherwise).
  let sellerRecord: SellerAccountRecord | null;

  beforeEach(() => {
    authenticated = true;
    userType = 'ADMIN';
    sellerRecord = { userId: 60, sellerId: 44, sellerStatus: 'ACTIVE' };
    TestBed.configureTestingModule({
      providers: [
        // The app's real route table, so the navigations below use the actual Home, Admin and Seller routes.
        provideRouter(routes),
        // CHANGED (new): a browser history the tests can go back in.
        provideLocationMocks(),
        {
          provide: AuthService,
          useValue: {
            isAuthenticated: () => authenticated,
            user: () => (userType ? { userType } : null),
            userId: () => (userType ? 60 : undefined),
          },
        },
        { provide: SellerOnboardingService, useValue: { getSellerForUser: () => of(sellerRecord) } },
      ],
    });
  });

  const runGuard = () =>
    TestBed.runInInjectionContext(() =>
      storefrontHomeGuard({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot),
    );

  it('sends a signed-in Admin to the Admin dashboard', () => {
    expect(TestBed.inject(Router).serializeUrl(runGuard() as UrlTree)).toBe('/admin/dashboard');
  });

  // CHANGED (new)
  // CHANGED: All Products (was the Seller Dashboard; the user's requirement, 2026-12-15).
  it('sends a signed-in Seller to All Products, whatever the case of the user type', () => {
    for (const role of ['SELLER', 'seller', ' Seller ']) {
      userType = role;
      expect(TestBed.inject(Router).serializeUrl(runGuard() as UrlTree), role).toBe('/admin/products/all');
    }
  });

  // CHANGED: Sellers are no longer let through.
  it('lets Customers and visitors see Home', () => {
    for (const role of ['CUSTOMER', 'customer']) {
      userType = role;
      expect(runGuard()).toBe(true);
    }
    authenticated = false;
    userType = undefined;
    expect(runGuard()).toBe(true);
  });

  it('opens the Admin dashboard when a signed-in Admin navigates to Home', async () => {
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/');
    expect(router.url).toBe('/admin/dashboard');
  });

  // CHANGED (new): the first navigation (opening the app at `/`), a Home link or logo from another page, and `/` with
  // a query all end on the Seller's landing page, never on Home.
  // CHANGED: that landing page is All Products (was the Seller Dashboard).
  it('opens All Products when a signed-in Seller navigates to Home', async () => {
    userType = 'SELLER';
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/');
    expect(router.url).toBe('/admin/products/all');

    for (const from of ['/help', '/products', '/admin/products/all', '/seller/dashboard']) {
      await router.navigateByUrl(from);
      await router.navigateByUrl('/');
      expect(router.url, from).toBe('/admin/products/all');
    }
    await router.navigateByUrl('/?ref=logo');
    expect(router.url).toBe('/admin/products/all');
  });

  // CHANGED (new): a seller whose account is not active yet still never lands on Home.
  // CHANGED: nor on their status page or onboarding: Home sends every Seller to All Products. Before, it went through the
  // Seller Dashboard, whose guard opened onboarding for such a seller, with the storefront Home drawn behind its dialog
  // (the user's report, 2026-12-15: /seller/onboarding?sellerId=2 after the logo).
  it('sends a Seller whose account is not active from Home to All Products, not onboarding', async () => {
    userType = 'SELLER';
    const router = TestBed.inject(Router);
    for (const sellerStatus of ['PENDING', 'REJECTED', 'DRAFT', undefined]) {
      sellerRecord = { userId: 60, sellerId: 2, ...(sellerStatus ? { sellerStatus } : {}) };
      await router.navigateByUrl('/help');
      await router.navigateByUrl('/');
      expect(router.url, sellerStatus).toBe('/admin/products/all');
    }
  });

  // CHANGED (new): the browser's Back button to a `/` entry (Home was open before the seller signed in).
  it('opens All Products when a Seller goes back to Home in the browser history', async () => {
    authenticated = false;
    userType = undefined;
    const router = TestBed.inject(Router);
    const location = TestBed.inject(Location);
    router.setUpLocationChangeListener();
    await router.navigateByUrl('/');
    expect(router.url).toBe('/');

    // Signed in as a Seller; the history still holds `/` before the current page.
    authenticated = true;
    userType = 'SELLER';
    await router.navigateByUrl('/help');
    const ended = firstValueFrom(router.events.pipe(filter((event) => event instanceof NavigationEnd)));
    location.back();
    await ended;
    expect(router.url).toBe('/admin/products/all');
  });

  // CHANGED: a Seller is no longer among those who keep Home.
  it('keeps Home for a Customer and a visitor', async () => {
    const router = TestBed.inject(Router);
    for (const [signedIn, role] of [[true, 'CUSTOMER'], [false, undefined]] as const) {
      authenticated = signedIn;
      userType = role;
      await router.navigateByUrl('/help');
      await router.navigateByUrl('/');
      expect(router.url).toBe('/');
    }
  });
});

// CHANGED (new): a page refresh starts the app again with the Seller session read back from storage; the first
// navigation must keep the Seller in the seller area, and `/` must still open the Seller Dashboard.
describe('Seller session after a page refresh (app routes)', () => {
  const seller = {
    id: '60', email: '', firstName: 'Seller', lastName: '', userName: 'seller', userType: 'SELLER', userTypeId: 1,
  };

  /** A fresh app (new injector, new AuthService that reads the saved session), as after a browser reload. */
  function startApp(): void {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: SellerOnboardingService,
          useValue: { getSellerForUser: () => of({ userId: 60, sellerId: 44, sellerStatus: 'ACTIVE' }) },
        },
      ],
    });
  }

  async function reloadAt(url: string): Promise<string> {
    startApp();
    const router = TestBed.inject(Router);
    await router.navigateByUrl(url);
    return router.url;
  }

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    startApp();
    TestBed.inject(AuthService).setSession(seller, tokenFor(60));
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('restores the Seller session and stays on the Seller Dashboard', async () => {
    expect(await reloadAt('/seller/dashboard')).toBe('/seller/dashboard');
    expect(TestBed.inject(AuthService).user()).toMatchObject({ id: '60', userType: 'SELLER' });
    expect(TestBed.inject(AuthService).isAuthenticated()).toBe(true);
  });

  it('stays on the seller\'s product page', async () => {
    expect(await reloadAt('/admin/products/all')).toBe('/admin/products/all');
  });

  // CHANGED: All Products (was the Seller Dashboard).
  it('opens All Products, not Home, when the reload is at `/`', async () => {
    expect(await reloadAt('/')).toBe('/admin/products/all');
    expect(TestBed.inject(AuthService).isAuthenticated()).toBe(true);
  });

  // CHANGED (new): the reported case: a seller whose account is not active (onboarding shows Home behind its dialog).
  it('opens All Products after a reload at `/` for a seller whose account is not active', async () => {
    startApp();
    TestBed.overrideProvider(SellerOnboardingService, {
      useValue: { getSellerForUser: () => of({ userId: 60, sellerId: 2, sellerStatus: 'DRAFT' }) },
    });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/');
    expect(router.url).toBe('/admin/products/all');
  });
});

// CHANGED (new): My Orders (/orders and its order details / tracking pages) is for customer logins only.
describe('My Orders access (app routes)', () => {
  let authenticated: boolean;
  let userType: string | undefined;

  beforeEach(() => {
    authenticated = true;
    userType = 'CUSTOMER';
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        {
          provide: AuthService,
          useValue: {
            isAuthenticated: () => authenticated,
            user: () => (userType ? { userType } : null),
          },
        },
      ],
    });
  });

  async function navigate(url: string): Promise<string> {
    const router = TestBed.inject(Router);
    await router.navigateByUrl(url);
    return router.url;
  }

  it('opens My Orders, an order and its tracking for a customer', async () => {
    expect(await navigate('/orders')).toBe('/orders');
    expect(await navigate('/orders/ORD0006')).toBe('/orders/ORD0006');
    expect(await navigate('/orders/ORD0006/tracking')).toBe('/orders/ORD0006/tracking');
  });

  it('sends an Admin to the Admin dashboard, also from an order link', async () => {
    userType = 'ADMIN';
    expect(await navigate('/orders')).toBe('/admin/dashboard');
    expect(await navigate('/orders/ORD0006/tracking')).toBe('/admin/dashboard');
  });

  it('sends a visitor to Login, back to the requested page afterwards', async () => {
    authenticated = false;
    userType = undefined;
    expect(await navigate('/orders/ORD0006')).toBe('/auth/login?returnUrl=%2Forders%2FORD0006');
  });

  it('has no Admin My Orders page: /admin/my-orders opens Order Management', async () => {
    userType = 'ADMIN';
    expect(await navigate('/admin/my-orders')).toBe('/admin/orders');
  });
});

describe('roleMatchGuard', () => {
  let authenticated: boolean;
  let userType: string | undefined;

  beforeEach(() => {
    authenticated = true;
    userType = 'ADMIN';
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            isAuthenticated: () => authenticated,
            user: () => (userType ? { userType } : null),
          },
        },
      ],
    });
  });

  function runGuard(expectedType: string, path: string): ReturnType<CanMatchFn> {
    const route = { data: { userType: expectedType } } as Route;
    const segments = path
      .split('/')
      .filter(Boolean)
      .map((part) => new UrlSegment(part, {}));
    return TestBed.runInInjectionContext(() =>
      roleMatchGuard(route, segments, {} as Parameters<CanMatchFn>[2]),
    );
  }

  it('allows authenticated users with the required role', () => {
    expect(runGuard('ADMIN', '/admin/dashboard')).toBe(true);
  });

  it('sends an unauthenticated user to login with a return URL', () => {
    authenticated = false;
    const result = runGuard('ADMIN', '/admin/dashboard') as UrlTree;

    expect(TestBed.inject(Router).serializeUrl(result)).toBe(
      '/auth/login?returnUrl=%2Fadmin%2Fdashboard',
    );
  });

  // CHANGED: to All Products, the Seller's landing page (was the Seller Dashboard).
  it('keeps a seller out of Admin routes and sends them to All Products', () => {
    userType = 'SELLER';
    const result = runGuard('ADMIN', '/admin/dashboard') as UrlTree;

    expect(TestBed.inject(Router).serializeUrl(result)).toBe('/admin/products/all');
  });

  it('allows a seller to open the product management routes', () => {
    userType = 'SELLER';

    // The real router passes the full path (including `admin`) to canMatch on the admin route.
    for (const path of [
      '/admin/products',
      '/admin/products/all',
      '/admin/products/new',
      '/admin/products/variants',
      '/admin/products/42/edit',
      // CHANGED (new): Edit Products (several products at once).
      '/admin/products/edit',
      'products/all',
      'products/new',
    ]) {
      expect(runGuard('ADMIN', path), path).toBe(true);
    }
  });

  // CHANGED (new): Sellers can open the Return Request listing.
  it('allows a seller to open the return request listing', () => {
    userType = 'SELLER';

    expect(runGuard('ADMIN', '/admin/returns')).toBe(true);
    expect(runGuard('ADMIN', 'returns')).toBe(true);
  });

  // CHANGED (new): Sellers can open the Order Management screen.
  it('allows a seller to open the order management screen', () => {
    userType = 'SELLER';

    expect(runGuard('ADMIN', '/admin/orders')).toBe(true);
    expect(runGuard('ADMIN', 'orders')).toBe(true);
  });

  // CHANGED: Seller Verification is Admin only (Sellers no longer open it).
  it('lets an Admin, not a Seller, open seller verification', () => {
    expect(runGuard('ADMIN', '/admin/sellers')).toBe(true);

    userType = 'SELLER';
    for (const path of ['/admin/sellers', 'sellers']) {
      const result = runGuard('ADMIN', path) as UrlTree;
      expect(TestBed.inject(Router).serializeUrl(result), path).toBe('/admin/products/all');
    }
  });

  // CHANGED: `/admin/orders` and `/admin/returns` moved to the allowed lists above; deeper paths stay blocked.
  it('continues to block sellers from the other Admin routes', () => {
    userType = 'SELLER';

    for (const path of [
      '/admin',
      '/admin/dashboard',
      '/admin/orders/42',
      '/admin/returns/42',
      // CHANGED: Seller Verification is Admin only.
      '/admin/sellers',
      '/admin/sellers/42',
      '/admin/my-orders',
      '/admin/products/new/extra',
      '/admin/products/edit/extra',
      // CHANGED (new): Category Management is Admin only.
      '/admin/categories',
      // CHANGED (new): Brand Management is Admin only.
      '/admin/brands',
      // CHANGED (new): Subcategory Management is Admin only.
      '/admin/subcategories',
      // CHANGED (new): Colour Management is Admin only.
      '/admin/colours',
      // CHANGED (new): Material Management is Admin only.
      '/admin/materials',
      // CHANGED (new): Size Management is Admin only.
      '/admin/sizes',
      // CHANGED (new): Tax Rate Management is Admin only.
      '/admin/tax-rates',
      // CHANGED (new): Business Type Management is Admin only.
      '/admin/business-types',
      // CHANGED (new): Banner Management is Admin only.
      '/admin/banners',
      // CHANGED (new): the Admin Help & Support screen is Admin only.
      '/admin/support',
    ]) {
      const result = runGuard('ADMIN', path) as UrlTree;
      expect(TestBed.inject(Router).serializeUrl(result), path).toBe('/admin/products/all');
    }
  });

  // CHANGED (new): the customer-only My Orders route (data.userType CUSTOMER).
  it('lets only customers match the My Orders route', () => {
    userType = 'CUSTOMER';
    expect(runGuard('CUSTOMER', '/orders')).toBe(true);

    for (const [role, home] of [['ADMIN', '/admin/dashboard'], ['SELLER', '/admin/products/all']]) {
      userType = role;
      const result = runGuard('CUSTOMER', '/orders/ORD0006') as UrlTree;
      expect(TestBed.inject(Router).serializeUrl(result), role).toBe(home);
    }
  });

  it('does not let an unauthenticated user reach product routes', () => {
    authenticated = false;
    const result = runGuard('ADMIN', '/admin/products/new') as UrlTree;

    expect(TestBed.inject(Router).serializeUrl(result)).toBe(
      '/auth/login?returnUrl=%2Fadmin%2Fproducts%2Fnew',
    );
  });

  it('keeps an administrator out of seller-only routes', () => {
    const result = runGuard('SELLER', '/seller/dashboard') as UrlTree;

    expect(TestBed.inject(Router).serializeUrl(result)).toBe('/admin/dashboard');
  });
});