import { HttpClient, HttpErrorResponse, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { API_BASE_URL, AUTH_API_BASE_URL, S3_API_BASE_URL } from '../config/api.config';
import { APP_ROUTES } from '../constants/app-routes';
import { AuthService } from '../services/auth.service';
import { authInterceptor } from './auth.interceptor';
import { SESSION_ACCOUNT_SWITCHED_MESSAGE, errorInterceptor } from './error.interceptor';

// CHANGED (new): a guest's 401 from a call a public page makes (e.g. product_variant/get on the Product View) reaches
// that page as its own error: no token refresh, no sign-out and no redirect. The page decides what to show.
describe('errorInterceptor', () => {
  let http: HttpTestingController;
  let client: HttpClient;
  let router: Router;

  beforeEach(() => {
    localStorage.clear();
    // CHANGED (new): the session is kept in sessionStorage; another spec's sign-in must not make a "guest" signed in.
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor, errorInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: API_BASE_URL, useValue: '/api' },
        { provide: AUTH_API_BASE_URL, useValue: '/api' },
        { provide: S3_API_BASE_URL, useValue: '/api' },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    client = TestBed.inject(HttpClient);
    router = TestBed.inject(Router);
  });

  afterEach(() => {
    http.verify();
    // CHANGED (new): no session from these tests reaches the next spec.
    localStorage.clear();
    sessionStorage.clear();
  });

  /** A guest on `page` makes a request that the backend answers with 401; resolves to the error the caller gets. */
  async function guestUnauthorized(page: string): Promise<unknown> {
    vi.spyOn(router, 'url', 'get').mockReturnValue(page);
    const result = firstValueFrom(client.get('/api/product_variant/get')).catch((error: unknown) => error);
    const request = http.expectOne('/api/product_variant/get');
    expect(request.request.headers.has('Authorization')).toBe(false);
    request.flush({ status: 'FAILED', message: 'Access token is required' }, { status: 401, statusText: 'Unauthorized' });
    return result;
  }

  it("hands a guest's 401 on a public page back to the caller, with no refresh, sign-out or redirect", async () => {
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    const error = await guestUnauthorized('/products/18');

    expect(error).toBeInstanceOf(HttpErrorResponse);
    expect((error as HttpErrorResponse).status).toBe(401);
    http.expectNone('/api/user/refresh');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('still sends a guest on a protected page to Login, and back afterwards', async () => {
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    await guestUnauthorized('/orders/ORD0020');

    expect(navigate).toHaveBeenCalledWith([APP_ROUTES.login], { queryParams: { returnUrl: '/orders/ORD0020' } });
  });

  it('keeps a signed-in session when a request intentionally sent without its token returns 401', async () => {
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    vi.spyOn(router, 'url', 'get').mockReturnValue('/admin/products/all');
    const auth = TestBed.inject(AuthService);
    auth.setSession(
      { id: '60', email: '', firstName: 'seller', lastName: '', userName: 'seller', userType: 'SELLER', userTypeId: 1 },
      'access-token',
    );

    const result = firstValueFrom(client.get('/api/s3/images/example')).catch((error: unknown) => error);
    const request = http.expectOne('/api/s3/images/example');
    expect(request.request.headers.has('Authorization')).toBe(false);
    request.flush({}, { status: 401, statusText: 'Unauthorized' });

    const error = await result;
    expect(error).toBeInstanceOf(HttpErrorResponse);
    expect(auth.isAuthenticated()).toBe(true);
    expect(auth.token()).toBe('access-token');
    http.expectNone('/api/user/refresh');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('shares one refresh and retries product and brand requests with a new token on a 200 expiry response', async () => {
    vi.spyOn(router, 'url', 'get').mockReturnValue('/admin/products/all');
    const auth = TestBed.inject(AuthService);
    const makeToken = (userId: number, version: number): string =>
      `header.${btoa(JSON.stringify({ USER_ID: userId, TOKEN_VERSION: version }))}.signature`;
    auth.setSession(
      { id: '60', email: '', firstName: 'Admin', lastName: '', userName: 'admin', userType: 'ADMIN', userTypeId: 2 },
      makeToken(60, 1),
    );

    const productResult = firstValueFrom(client.get<{ status: string }>('/api/products/get'));
    const brandResult = firstValueFrom(client.get<{ status: string }>('/api/adminbrand/get'));
    const initialProduct = http.expectOne('/api/products/get');
    const initialBrand = http.expectOne('/api/adminbrand/get');
    expect(initialProduct.request.headers.get('Authorization')).toBe(`Bearer ${makeToken(60, 1)}`);
    expect(initialBrand.request.headers.get('Authorization')).toBe(`Bearer ${makeToken(60, 1)}`);
    initialProduct.flush({ status: 'FAILED', message: 'Access token is invalid or expired' });
    initialBrand.flush({ status: 'FAILED', message: 'Access token is invalid or expired' });

    const refresh = http.expectOne('/api/user/refresh');
    expect(refresh.request.method).toBe('POST');
    expect(refresh.request.headers.has('Authorization')).toBe(false);
    const refreshedToken = makeToken(60, 2);
    refresh.flush({
      status: 'SUCCESS',
      data: {
        USER_ID: 60,
        USER_NAME: 'admin',
        USER_TYPE: 'ADMIN',
        USER_TYPE_ID: 2,
        ACCESSTOKEN: refreshedToken,
      },
    });

    const productRetry = http.expectOne('/api/products/get');
    const brandRetry = http.expectOne('/api/adminbrand/get');
    expect(productRetry.request.headers.get('Authorization')).toBe(`Bearer ${refreshedToken}`);
    expect(brandRetry.request.headers.get('Authorization')).toBe(`Bearer ${refreshedToken}`);
    productRetry.flush({ status: 'SUCCESS', data: [] });
    brandRetry.flush({ status: 'SUCCESS', data: [] });

    const responses = await Promise.all([productResult, brandResult]);
    expect(responses.map((response) => response.status)).toEqual(['SUCCESS', 'SUCCESS']);
    expect(auth.isAuthenticated()).toBe(true);
    http.expectNone('/api/user/refresh');
  });

  // CHANGED (new): a Seller's token refresh keeps the Seller where they are: no navigation (never to Home), the same
  // session and role, only the new access token.
  it('keeps a Seller on their page after a successful token refresh, with no navigation', async () => {
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const navigateByUrl = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    vi.spyOn(router, 'url', 'get').mockReturnValue('/seller/dashboard');
    const auth = TestBed.inject(AuthService);
    const makeToken = (version: number): string =>
      `header.${btoa(JSON.stringify({ USER_ID: 60, SELLER_ID: 95, TOKEN_VERSION: version }))}.signature`;
    auth.setSession(
      { id: '60', email: '', firstName: 'Seller', lastName: '', userName: 'seller', userType: 'SELLER', userTypeId: 1 },
      makeToken(1),
    );

    const result = firstValueFrom(client.get<{ status: string }>('/api/seller_onboarding/get'));
    http.expectOne('/api/seller_onboarding/get').flush(
      { success: false, message: 'Access token is invalid or expired' },
      { status: 401, statusText: 'Unauthorized' },
    );
    http.expectOne('/api/user/refresh').flush({
      success: true,
      data: { USER_ID: 60, SELLER_ID: 95, USER_NAME: 'seller', USER_TYPE: 'SELLER', USER_TYPE_ID: 1, ACCESSTOKEN: makeToken(2) },
    });
    const retry = http.expectOne('/api/seller_onboarding/get');
    expect(retry.request.headers.get('Authorization')).toBe(`Bearer ${makeToken(2)}`);
    retry.flush({ status: 'SUCCESS' });

    expect((await result).status).toBe('SUCCESS');
    expect(auth.token()).toBe(makeToken(2));
    expect(auth.user()).toMatchObject({ id: '60', userType: 'SELLER' });
    expect(navigate).not.toHaveBeenCalled();
    expect(navigateByUrl).not.toHaveBeenCalled();
  });

  it('keeps the local session when refresh returns a token for a different account or role', async () => {
    vi.spyOn(router, 'url', 'get').mockReturnValue('/admin/products/variants');
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const auth = TestBed.inject(AuthService);
    const makeToken = (claims: Record<string, unknown>): string =>
      `header.${btoa(JSON.stringify(claims))}.signature`;
    auth.setSession(
      { id: '60', email: '', firstName: 'Seller', lastName: '', userName: 'seller', userType: 'SELLER', userTypeId: 1 },
      makeToken({ USER_ID: 60, SELLER_ID: 95 }),
    );

    const result = firstValueFrom(client.get('/api/product_variant/get')).catch((error: unknown) => error);
    http.expectOne('/api/product_variant/get').flush(
      { success: false, message: 'Access token is invalid or expired' },
      { status: 401, statusText: 'Unauthorized' },
    );
    http.expectOne('/api/user/refresh').flush({
      success: true,
      data: {
        USER_ID: 8,
        USER_NAME: 'admin',
        USER_TYPE: 'ADMIN',
        USER_TYPE_ID: 3,
        ACCESSTOKEN: makeToken({ USER_ID: 8, ADMIN_ID: 8 }),
      },
    });

    const error = await result;
    expect(error).toBeInstanceOf(HttpErrorResponse);
    // CHANGED (new): the caller's 401 says why, instead of the raw "Access token is invalid or expired".
    expect((error as HttpErrorResponse).status).toBe(401);
    expect((error as HttpErrorResponse).error).toEqual({ success: false, message: SESSION_ACCOUNT_SWITCHED_MESSAGE });
    expect(auth.isAuthenticated()).toBe(true);
    expect(auth.token()).toBe(makeToken({ USER_ID: 60, SELLER_ID: 95 }));
    expect(auth.renewalBlocked()).toEqual({ otherUserName: 'admin' });
    expect(navigate).not.toHaveBeenCalled();
  });

  // CHANGED (new): the case in the user's DevTools (2026-12-12): an Admin tab whose refresh returned a Seller. Every
  // request that fails meanwhile gets the clear message; the Admin stays signed in on the same page.
  it('keeps an Admin signed in when the refresh returns a Seller, and every failed request says why', async () => {
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    vi.spyOn(router, 'url', 'get').mockReturnValue('/admin/products/all');
    const auth = TestBed.inject(AuthService);
    const adminToken = `header.${btoa(JSON.stringify({ USER_ID: 12, ADMIN_ID: 1 }))}.signature`;
    auth.setSession(
      { id: '12', email: '', firstName: 'Shilpa123', lastName: '', userName: 'Shilpa123', userType: 'ADMIN', userTypeId: 3 },
      adminToken,
    );

    const brands = firstValueFrom(client.get('/api/adminbrand/get')).catch((error: unknown) => error);
    const products = firstValueFrom(client.get('/api/products/get')).catch((error: unknown) => error);
    http.expectOne('/api/adminbrand/get').flush(
      { success: false, message: 'Access token is invalid or expired' }, { status: 401, statusText: 'Unauthorized' },
    );
    http.expectOne('/api/products/get').flush({ success: false, message: 'Access token is invalid or expired' });
    http.expectOne('/api/user/refresh').flush({
      success: true, message: 'Token refreshed successfully',
      USER_ID: 95, USER_NAME: 'sanjay_maplecraft482', USER_TYPE: 'SELLER', USER_TYPE_ID: 1,
      CUSTOMER_ID: null, SELLER_ID: 4, ADMIN_ID: null,
      ACCESSTOKEN: `header.${btoa(JSON.stringify({ USER_ID: 95, SELLER_ID: 4 }))}.signature`,
    });

    for (const error of await Promise.all([brands, products])) {
      expect(error).toBeInstanceOf(HttpErrorResponse);
      expect((error as HttpErrorResponse).error).toEqual({ success: false, message: SESSION_ACCOUNT_SWITCHED_MESSAGE });
    }
    http.expectNone('/api/user/refresh');
    expect(auth.user()).toMatchObject({ id: '12', userType: 'ADMIN' });
    expect(auth.token()).toBe(adminToken);
    expect(auth.renewalBlocked()).toEqual({ otherUserName: 'sanjay_maplecraft482' });
    expect(navigate).not.toHaveBeenCalled();
  });
});
