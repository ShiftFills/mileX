import { HttpErrorResponse, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { APP_ROUTES } from '../constants/app-routes';
import { STORAGE_KEYS } from '../constants/storage-keys';
import { API_BASE_URL, AUTH_API_BASE_URL, AUTH_TAB_COOKIES, AUTH_TAB_HEADER } from '../config/api.config';
import { authInterceptor } from '../interceptors/auth.interceptor';
import { SESSION_ACCOUNT_SWITCHED_MESSAGE, errorInterceptor } from '../interceptors/error.interceptor';
import { ApiService } from './api.service';
import {
  AuthService, AuthSessionEvent, CustomerRegistrationPayload, REFRESH_LEASE_MS, REFRESH_LEASE_POLL_MS,
  REMEMBERED_LOGIN_DAYS, SESSION_RESUME_COOKIE,
} from './auth.service';

function tokenWithClaims(claims: Record<string, unknown>): string {
  return `header.${btoa(JSON.stringify(claims)).replace(/=/g, '')}.signature`;
}

function tokenFor(userId: number): string {
  return tokenWithClaims({ USER_ID: userId });
}

function tokenWithSubject(userId: number): string {
  return tokenWithClaims({ sub: String(userId), role: 'CUSTOMER' });
}

const API = 'https://api.example.test/api';
const AUTH_API = 'https://auth.example.test/api';
const LOGIN_URL = `${AUTH_API}/user/login`;

describe('AuthService', () => {
  let service: AuthService;
  let http: HttpTestingController;

  const payload: CustomerRegistrationPayload = {
    FIRST_NAME: 'John',
    LAST_NAME: 'David',
    EMAIL: 'john@gmail.com',
    MOBILE_NUMBER: '8248557413',
    USER_NAME: 'john123',
    USER_PASSWORD: 'John@123',
    CONFIRM_PASSWORD: 'John@123',
    CREATED_BY: 8,
  };

  function configure(): void {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor, errorInterceptor])),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: API },
        { provide: AUTH_API_BASE_URL, useValue: AUTH_API },
        // CHANGED (new): production's one refresh cookie per browser (the test build has the development environment,
        // whose flag is on; the per-account cookie has its own describe below).
        { provide: AUTH_TAB_COOKIES, useValue: false },
        { provide: Router, useValue: { url: '/admin/products/all', navigate: vi.fn() } },
      ],
    });
    service = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
  }

  /** Sends one login and returns what the caller would have received. */
  // CHANGED: typed as a record (was unknown, which HttpTestingController.flush rejects at compile time).
  function loginWith(body: Record<string, unknown>): { message?: string; error?: unknown } {
    const outcome: { message?: string; error?: unknown } = {};
    service.login('user', 'password').subscribe({
      next: (message) => (outcome.message = message),
      error: (error: unknown) => (outcome.error = error),
    });
    http.expectOne(LOGIN_URL).flush(body);
    return outcome;
  }

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    configure();
  });

  afterEach(() => http.verify());

  it('posts dynamic login credentials, persists the returned session, and keeps login unauthenticated', () => {
    let message: string | undefined;
    service.setSession(
      { id: 'old-user', email: '', firstName: 'Old', lastName: '' },
      'old-token',
    );
    service.login('  dhiya_seller ', 'Seller@123').subscribe((result) => (message = result));

    const request = http.expectOne(LOGIN_URL);
    expect(request.request.method).toBe('POST');
    expect(request.request.withCredentials).toBe(true);
    expect(request.request.body).toEqual({
      USER_NAME: 'dhiya_seller',
      USER_PASSWORD: 'Seller@123',
    });
    expect(request.request.headers.has('Authorization')).toBe(false);
    request.flush({
      status: 'SUCCESS',
      message: 'Login successful',
      data: {
        USER_ID: 8,
        USER_NAME: 'dhiya_seller',
        USER_TYPE: 'SELLER',
        USER_TYPE_ID: 1,
        ACCESSTOKEN: tokenFor(8),
      },
    });

    expect(message).toBe('Login successful');
    expect(service.isAuthenticated()).toBe(true);
    expect(service.user()).toMatchObject({
      id: '8',
      userName: 'dhiya_seller',
      userType: 'SELLER',
      userTypeId: 1,
    });
    expect(service.userId()).toBe(8);
    expect(service.token()).toBe(tokenFor(8));
    expect(sessionStorage.getItem(STORAGE_KEYS.user)).toContain('"id":"8"');
    expect(sessionStorage.getItem(STORAGE_KEYS.accessToken)).toBe(
      JSON.stringify(tokenFor(8)),
    );
  });

  it('maps and persists login details returned at the response root', () => {
    let message: string | undefined;
    service.login('rahul_ocean', 'password').subscribe((result) => (message = result));

    http.expectOne(LOGIN_URL).flush({
      success: true,
      message: 'Login successful',
      USER_ID: 60,
      USER_NAME: 'rahul_ocean',
      USER_TYPE: 'SELLER',
      USER_TYPE_ID: 1,
      ACCESSTOKEN: tokenFor(60),
    });

    expect(message).toBe('Login successful');
    expect(service.user()).toMatchObject({
      id: '60',
      userName: 'rahul_ocean',
      userType: 'SELLER',
      userTypeId: 1,
    });
    expect(service.userId()).toBe(60);
    expect(service.token()).toBe(tokenFor(60));
    expect(service.isAuthenticated()).toBe(true);
    expect(sessionStorage.getItem(STORAGE_KEYS.user)).toContain('"id":"60"');
    expect(sessionStorage.getItem(STORAGE_KEYS.accessToken)).toBe(JSON.stringify(tokenFor(60)));
  });

  describe('role-specific IDs', () => {
    it('exposes the customer sample login IDs: USER_ID 3, CUSTOMER_ID 1', () => {
      const token = tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 1 });
      const { message } = loginWith({
        success: true,
        message: 'Login successful',
        USER_ID: 3,
        USER_NAME: 'pooja123',
        USER_TYPE: 'CUSTOMER',
        USER_TYPE_ID: 2,
        CUSTOMER_ID: 1,
        SELLER_ID: null,
        ADMIN_ID: null,
        ACCESSTOKEN: token,
      });

      expect(message).toBe('Login successful');
      expect(service.userId()).toBe(3);
      expect(service.customerId()).toBe(1);
      expect(service.sellerId()).toBeUndefined();
      expect(service.adminId()).toBeUndefined();
      expect(service.userType()).toBe('CUSTOMER');
      expect(service.userTypeId()).toBe(2);
    });

    it('does not store any ID value besides the token-derived user id on the user object', () => {
      loginWith({
        success: true,
        USER_ID: 3,
        USER_NAME: 'pooja123',
        USER_TYPE: 'CUSTOMER',
        USER_TYPE_ID: 2,
        CUSTOMER_ID: 1,
        ACCESSTOKEN: tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 1 }),
      });

      expect(service.user()).toEqual({
        id: '3',
        email: '',
        firstName: 'pooja123',
        lastName: '',
        userName: 'pooja123',
        userType: 'CUSTOMER',
        userTypeId: 2,
      });
    });

    it('exposes SELLER_ID for a seller login', () => {
      loginWith({
        success: true,
        USER_ID: 8,
        USER_NAME: 'dhiya_seller',
        USER_TYPE: 'SELLER',
        USER_TYPE_ID: 1,
        CUSTOMER_ID: null,
        SELLER_ID: 5,
        ADMIN_ID: null,
        ACCESSTOKEN: tokenWithClaims({ USER_ID: 8, SELLER_ID: 5 }),
      });

      expect(service.userId()).toBe(8);
      expect(service.sellerId()).toBe(5);
      expect(service.customerId()).toBeUndefined();
      expect(service.adminId()).toBeUndefined();
    });

    it('exposes ADMIN_ID for an admin login', () => {
      loginWith({
        success: true,
        USER_ID: 1,
        USER_NAME: 'admin',
        USER_TYPE: 'ADMIN',
        USER_TYPE_ID: 3,
        CUSTOMER_ID: null,
        SELLER_ID: null,
        ADMIN_ID: 2,
        ACCESSTOKEN: tokenWithClaims({ USER_ID: 1, ADMIN_ID: 2 }),
      });

      expect(service.userId()).toBe(1);
      expect(service.adminId()).toBe(2);
      expect(service.customerId()).toBeUndefined();
      expect(service.sellerId()).toBeUndefined();
    });

    it('returns undefined for a role ID that is null, missing, zero or invalid', () => {
      for (const claim of [null, undefined, 0, -4, 'abc', '']) {
        service.setSession(
          { id: '3', email: '', firstName: 'pooja123', lastName: '', userType: 'CUSTOMER' },
          tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: claim }),
        );
        expect(service.customerId()).toBeUndefined();
      }
    });

    it('never falls back to USER_ID or another role ID when the role ID is missing', () => {
      service.setSession(
        { id: '3', email: '', firstName: 'pooja123', lastName: '', userType: 'CUSTOMER' },
        tokenWithClaims({ USER_ID: 3, SELLER_ID: 5, ADMIN_ID: 2 }),
      );
      expect(service.userId()).toBe(3);
      expect(service.customerId()).toBeUndefined();

      service.setSession(
        { id: '8', email: '', firstName: 'seller', lastName: '', userType: 'SELLER' },
        tokenWithClaims({ USER_ID: 8, CUSTOMER_ID: 1 }),
      );
      expect(service.sellerId()).toBeUndefined();

      service.setSession(
        { id: '1', email: '', firstName: 'admin', lastName: '', userType: 'ADMIN' },
        tokenWithClaims({ USER_ID: 1, SELLER_ID: 5 }),
      );
      expect(service.adminId()).toBeUndefined();
    });

    it('does not use the sub or id claim as a role-specific ID', () => {
      service.setSession(
        { id: '3', email: '', firstName: 'pooja123', lastName: '', userType: 'CUSTOMER' },
        tokenWithSubject(3),
      );

      expect(service.userId()).toBe(3);
      expect(service.customerId()).toBeUndefined();
    });

    it('returns a role ID only for its own role', () => {
      const token = tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 1, SELLER_ID: 5, ADMIN_ID: 2 });
      const user = { id: '3', email: '', firstName: 'multi', lastName: '' };

      service.setSession({ ...user, userType: 'CUSTOMER' }, token);
      expect([service.customerId(), service.sellerId(), service.adminId()]).toEqual([1, undefined, undefined]);

      service.setSession({ ...user, userType: 'SELLER' }, token);
      expect([service.customerId(), service.sellerId(), service.adminId()]).toEqual([undefined, 5, undefined]);

      service.setSession({ ...user, userType: 'ADMIN' }, token);
      expect([service.customerId(), service.sellerId(), service.adminId()]).toEqual([undefined, undefined, 2]);
    });

    it('keeps the correct IDs after a page refresh', () => {
      loginWith({
        success: true,
        USER_ID: 3,
        USER_NAME: 'pooja123',
        USER_TYPE: 'CUSTOMER',
        USER_TYPE_ID: 2,
        CUSTOMER_ID: 1,
        ACCESSTOKEN: tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 1 }),
      });

      http.verify();
      TestBed.resetTestingModule();
      configure();

      expect(service.isAuthenticated()).toBe(true);
      expect(service.userId()).toBe(3);
      expect(service.customerId()).toBe(1);
      expect(service.userType()).toBe('CUSTOMER');
      expect(service.userTypeId()).toBe(2);
    });
  });

  describe('login body and token validation', () => {
    it('rejects a login whose body CUSTOMER_ID disagrees with the token', () => {
      const { error, message } = loginWith({
        success: true,
        USER_ID: 3,
        USER_NAME: 'pooja123',
        USER_TYPE: 'CUSTOMER',
        USER_TYPE_ID: 2,
        CUSTOMER_ID: 9,
        ACCESSTOKEN: tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 1 }),
      });

      expect(message).toBeUndefined();
      expect(error).toEqual(
        new Error('Login was rejected: the CUSTOMER_ID in the response does not match the access token.'),
      );
      expect(service.isAuthenticated()).toBe(false);
      expect(service.user()).toBeNull();
      expect(service.token()).toBeNull();
      expect(sessionStorage.getItem(STORAGE_KEYS.accessToken)).toBeNull();
    });

    it('rejects a login whose body USER_ID, SELLER_ID or ADMIN_ID disagrees with the token', () => {
      const cases = [
        { field: 'USER_ID', body: { USER_ID: 4 }, claims: { USER_ID: 3 }, type: 'CUSTOMER' },
        { field: 'SELLER_ID', body: { USER_ID: 8, SELLER_ID: 6 }, claims: { USER_ID: 8, SELLER_ID: 5 }, type: 'SELLER' },
        { field: 'ADMIN_ID', body: { USER_ID: 1, ADMIN_ID: 3 }, claims: { USER_ID: 1, ADMIN_ID: 2 }, type: 'ADMIN' },
      ];

      for (const { field, body, claims, type } of cases) {
        const { error } = loginWith({
          success: true,
          USER_NAME: 'user',
          USER_TYPE: type,
          USER_TYPE_ID: 1,
          ...body,
          ACCESSTOKEN: tokenWithClaims(claims),
        });

        expect(error).toEqual(
          new Error(`Login was rejected: the ${field} in the response does not match the access token.`),
        );
        expect(service.isAuthenticated()).toBe(false);
      }
    });

    it('accepts a login whose body IDs match the token', () => {
      const { error, message } = loginWith({
        success: true,
        message: 'Login successful',
        USER_ID: 3,
        USER_NAME: 'pooja123',
        USER_TYPE: 'CUSTOMER',
        USER_TYPE_ID: 2,
        CUSTOMER_ID: 1,
        SELLER_ID: null,
        ADMIN_ID: null,
        ACCESSTOKEN: tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 1 }),
      });

      expect(error).toBeUndefined();
      expect(message).toBe('Login successful');
    });

    it('does not use a body role ID when the token has no matching claim', () => {
      const { error } = loginWith({
        success: true,
        USER_ID: 3,
        USER_NAME: 'pooja123',
        USER_TYPE: 'CUSTOMER',
        USER_TYPE_ID: 2,
        CUSTOMER_ID: 1,
        ACCESSTOKEN: tokenFor(3),
      });

      expect(error).toBeUndefined();
      expect(service.isAuthenticated()).toBe(true);
      expect(service.userId()).toBe(3);
      expect(service.customerId()).toBeUndefined();
    });
  });

  it('does not trust a response USER_ID when the access token has no valid user claim', () => {
    let failure: unknown;
    service.login('seller', 'password').subscribe({
      error: (error: unknown) => (failure = error),
    });

    http.expectOne(LOGIN_URL).flush({
      success: true,
      USER_ID: 60,
      USER_NAME: 'seller',
      USER_TYPE: 'SELLER',
      USER_TYPE_ID: 1,
      ACCESSTOKEN: 'not-a-jwt',
    });

    expect(failure).toEqual(
      new Error('The login API returned incomplete user details or access token.'),
    );
    expect(service.user()).toBeNull();
    expect(service.userId()).toBeUndefined();
  });

  it('attaches the stored access token to all API HTTP methods', () => {
    service.setSession(
      { id: '8', email: '', firstName: 'dhiya_seller', lastName: '' },
      tokenFor(8),
    );
    const api = TestBed.inject(ApiService);
    api.get('/get').subscribe();
    api.post('/post', {}).subscribe();
    api.put('/put', {}).subscribe();
    api.delete('/delete').subscribe();

    for (const [url, method] of [
      ['https://api.example.test/api/get', 'GET'],
      ['https://api.example.test/api/post', 'POST'],
      ['https://api.example.test/api/put', 'PUT'],
      ['https://api.example.test/api/delete', 'DELETE'],
    ] as const) {
      const request = http.expectOne(url);
      expect(request.request.method).toBe(method);
      expect(request.request.headers.has('Authorization')).toBe(true);
      request.flush({});
    }
  });

  it('rejects unsuccessful or incomplete login responses without storing a session', () => {
    let failure: unknown;
    service.login('wrong-user', 'wrong-password').subscribe({
      error: (error: unknown) => (failure = error),
    });

    http
      .expectOne(LOGIN_URL)
      .flush({ status: 'FAILURE', message: 'Invalid credentials.' });

    expect(failure).toEqual(new Error('Invalid credentials.'));
    expect(service.isAuthenticated()).toBe(false);
    expect(service.token()).toBeNull();
  });

  describe('session cleanup', () => {
    function storePersonalData(): void {
      localStorage.setItem(STORAGE_KEYS.cart, '[{"product":{"id":"1"}}]');
      localStorage.setItem(STORAGE_KEYS.wishlist, '["1"]');
      localStorage.setItem(STORAGE_KEYS.addresses, '[]');
      localStorage.setItem(STORAGE_KEYS.selectedAddress, '"4"');
    }

    function personalDataKeys(): (string | null)[] {
      return [
        localStorage.getItem(STORAGE_KEYS.cart),
        localStorage.getItem(STORAGE_KEYS.wishlist),
        localStorage.getItem(STORAGE_KEYS.addresses),
        localStorage.getItem(STORAGE_KEYS.selectedAddress),
      ];
    }

    // CHANGED: the cart stays on this device (CartService keeps it as the guest's cart); the rest is cleared.
    it('clears the session, every ID and the stored wishlist and addresses on logout, but keeps the cart', () => {
      service.setSession(
        { id: '3', email: '', firstName: 'pooja123', lastName: '', userType: 'CUSTOMER', userTypeId: 2 },
        tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 1 }),
      );
      storePersonalData();
      localStorage.setItem(STORAGE_KEYS.guestCart, '[{"product":{"id":"2"}}]');
      localStorage.setItem(STORAGE_KEYS.buyNow, '{"action":"buy"}');

      service.clearSession();

      expect(service.isAuthenticated()).toBe(false);
      expect(service.user()).toBeNull();
      expect(service.token()).toBeNull();
      expect(service.userId()).toBeUndefined();
      expect(service.customerId()).toBeUndefined();
      expect(service.sellerId()).toBeUndefined();
      expect(service.adminId()).toBeUndefined();
      expect(service.userType()).toBeUndefined();
      expect(service.userTypeId()).toBeUndefined();
      expect(sessionStorage.getItem(STORAGE_KEYS.user)).toBeNull();
      expect(sessionStorage.getItem(STORAGE_KEYS.accessToken)).toBeNull();
      expect(personalDataKeys()).toEqual(['[{"product":{"id":"1"}}]', null, null, null]);
      expect(localStorage.getItem(STORAGE_KEYS.guestCart)).toBe('[{"product":{"id":"2"}}]');
      expect(localStorage.getItem(STORAGE_KEYS.buyNow)).toBeNull();
    });

    // CHANGED: the cart (and a guest's cart) too.
    it('clears the previous person’s stored data when a different account signs in', () => {
      service.setSession(
        { id: '3', email: '', firstName: 'pooja123', lastName: '', userType: 'CUSTOMER' },
        tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 1 }),
      );
      storePersonalData();
      localStorage.setItem(STORAGE_KEYS.guestCart, '[{"product":{"id":"2"}}]');

      service.setSession(
        { id: '9', email: '', firstName: 'ravi', lastName: '', userType: 'CUSTOMER' },
        tokenWithClaims({ USER_ID: 9, CUSTOMER_ID: 4 }),
      );

      expect(service.userId()).toBe(9);
      expect(service.customerId()).toBe(4);
      expect(personalDataKeys()).toEqual([null, null, null, null]);
      expect(localStorage.getItem(STORAGE_KEYS.guestCart)).toBeNull();
    });

    it('keeps the stored data when the same account signs in again', () => {
      service.setSession(
        { id: '3', email: '', firstName: 'pooja123', lastName: '', userType: 'CUSTOMER' },
        tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 1 }),
      );
      storePersonalData();

      service.setSession(
        { id: '3', email: '', firstName: 'pooja123', lastName: '', userType: 'CUSTOMER' },
        tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 1, iat: 2 }),
      );

      expect(personalDataKeys()).not.toContain(null);
    });

    it('clears customer data when CUSTOMER_ID changes even if USER_ID stays the same', () => {
      service.setSession(
        { id: '3', email: '', firstName: 'pooja123', lastName: '', userType: 'CUSTOMER' },
        tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 1 }),
      );
      storePersonalData();

      service.setSession(
        { id: '3', email: '', firstName: 'pooja123', lastName: '', userType: 'CUSTOMER' },
        tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 4 }),
      );

      expect(service.customerId()).toBe(4);
      expect(personalDataKeys()).toEqual([null, null, null, null]);
    });

    // CHANGED: a 401 first tries a token refresh; the session is cleared once the refresh is rejected too.
    it('clears persisted authentication data after a protected API request returns 401', () => {
      service.setSession(
        { id: '8', email: '', firstName: 'dhiya_seller', lastName: '' },
        tokenFor(8),
      );
      localStorage.setItem(STORAGE_KEYS.cart, '[]');
      let failure: unknown;
      TestBed.inject(ApiService).get('/protected').subscribe({
        error: (error: unknown) => (failure = error),
      });

      const request = http.expectOne('https://api.example.test/api/protected');
      expect(request.request.headers.has('Authorization')).toBe(true);
      request.flush({}, { status: 401, statusText: 'Unauthorized' });
      http
        .expectOne(`${AUTH_API}/user/refresh`)
        .flush({ success: false, message: 'Invalid or expired refresh token' }, { status: 401, statusText: 'Unauthorized' });

      expect(failure).toBeInstanceOf(HttpErrorResponse);
      expect(service.isAuthenticated()).toBe(false);
      expect(service.user()).toBeNull();
      expect(sessionStorage.getItem(STORAGE_KEYS.user)).toBeNull();
      expect(sessionStorage.getItem(STORAGE_KEYS.accessToken)).toBeNull();
      // CHANGED: the cart stays on this device, as at logout.
      expect(localStorage.getItem(STORAGE_KEYS.cart)).toBe('[]');
    });
  });

  // CHANGED (new): automatic access-token refresh (error interceptor + AuthService.refreshAccessToken).
  describe('access token refresh', () => {
    const REFRESH_URL = `${AUTH_API}/user/refresh`;
    const UNAUTHORIZED = { status: 401, statusText: 'Unauthorized' };
    const SELLER = {
      id: '60', email: '', firstName: 'rahul_ocean', lastName: '',
      userName: 'rahul_ocean', userType: 'SELLER', userTypeId: 1,
    };
    const OLD_TOKEN = tokenWithClaims({ USER_ID: 60, SELLER_ID: 24, iat: 1 });
    const NEW_TOKEN = tokenWithClaims({ USER_ID: 60, SELLER_ID: 24, iat: 2 });

    /** The sample refresh response, with the given access token. */
    function refreshResponse(token = NEW_TOKEN, userId = 60): Record<string, unknown> {
      return {
        success: true, message: 'Token refreshed successfully',
        USER_ID: userId, USER_NAME: 'rahul_ocean', USER_TYPE: 'SELLER', USER_TYPE_ID: 1,
        CUSTOMER_ID: null, SELLER_ID: 24, ADMIN_ID: null, ACCESSTOKEN: token,
      };
    }

    /** Sends one API GET and returns what the caller receives. */
    function get(path: string): { body?: unknown; error?: unknown } {
      const outcome: { body?: unknown; error?: unknown } = {};
      TestBed.inject(ApiService).get(path).subscribe({
        next: (body) => (outcome.body = body),
        error: (error: unknown) => (outcome.error = error),
      });
      return outcome;
    }

    const navigate = (): ReturnType<typeof vi.fn> => TestBed.inject(Router).navigate as unknown as ReturnType<typeof vi.fn>;

    beforeEach(() => service.setSession(SELLER, OLD_TOKEN));

    it('refreshes an expired token with POST user/refresh, stores it, and retries the request with it', () => {
      const outcome = get('/products/get');
      const expired = http.expectOne(`${API}/products/get`);
      expect(expired.request.headers.get('Authorization')).toBe(`Bearer ${OLD_TOKEN}`);
      expired.flush({ success: false, message: 'Access token expired' }, UNAUTHORIZED);

      const refresh = http.expectOne(REFRESH_URL);
      expect(refresh.request.method).toBe('POST');
      expect(refresh.request.body).toBeNull();
      expect(refresh.request.withCredentials).toBe(true);
      expect(refresh.request.headers.has('Authorization')).toBe(false);
      refresh.flush(refreshResponse());

      const retry = http.expectOne(`${API}/products/get`);
      expect(retry.request.headers.get('Authorization')).toBe(`Bearer ${NEW_TOKEN}`);
      retry.flush({ status: 'SUCCESS', data: [] });

      expect(outcome).toEqual({ body: { status: 'SUCCESS', data: [] } });
      expect(service.token()).toBe(NEW_TOKEN);
      expect(sessionStorage.getItem(STORAGE_KEYS.accessToken)).toBe(JSON.stringify(NEW_TOKEN));
      // The signed-in user, role and IDs are kept.
      expect(service.user()).toEqual(SELLER);
      expect(service.userId()).toBe(60);
      expect(service.sellerId()).toBe(24);
      expect(navigate()).not.toHaveBeenCalled();

      // Later requests use the new token.
      get('/orders');
      const next = http.expectOne(`${API}/orders`);
      expect(next.request.headers.get('Authorization')).toBe(`Bearer ${NEW_TOKEN}`);
      next.flush({});
    });

    it('rehydrates the renewed access token and original role after a browser reload', () => {
      const outcome = get('/products/get');
      http.expectOne(`${API}/products/get`).flush({}, UNAUTHORIZED);
      http.expectOne(REFRESH_URL).flush(refreshResponse());
      http.expectOne(`${API}/products/get`).flush({ ok: true });
      expect(outcome.body).toEqual({ ok: true });

      TestBed.resetTestingModule();
      configure();

      expect(service.token()).toBe(NEW_TOKEN);
      expect(service.user()).toEqual(SELLER);
      expect(service.userId()).toBe(60);
      expect(service.sellerId()).toBe(24);
    });

    it('sends one refresh for simultaneous 401s and retries every waiting request with the new token', () => {
      const paths = ['/products/get', '/order_dashboard/get', '/brand_management/get'];
      const outcomes = paths.map(get);
      for (const path of paths) http.expectOne(`${API}${path}`).flush({}, UNAUTHORIZED);

      http.expectOne(REFRESH_URL).flush(refreshResponse());

      for (const path of paths) {
        const retry = http.expectOne(`${API}${path}`);
        expect(retry.request.headers.get('Authorization')).toBe(`Bearer ${NEW_TOKEN}`);
        retry.flush({ path });
      }
      expect(outcomes.map((outcome) => outcome.body)).toEqual(paths.map((path) => ({ path })));
    });

    it('retries a request sent with the old token without refreshing again once a refresh has finished', () => {
      const early = get('/early');
      const late = get('/late');
      http.expectOne(`${API}/early`).flush({}, UNAUTHORIZED);
      http.expectOne(REFRESH_URL).flush(refreshResponse());
      http.expectOne(`${API}/early`).flush({ ok: 'early' });

      http.expectOne(`${API}/late`).flush({}, UNAUTHORIZED);
      http.expectNone(REFRESH_URL);
      const retry = http.expectOne(`${API}/late`);
      expect(retry.request.headers.get('Authorization')).toBe(`Bearer ${NEW_TOKEN}`);
      retry.flush({ ok: 'late' });

      expect([early.body, late.body]).toEqual([{ ok: 'early' }, { ok: 'late' }]);
    });

    it('clears the session and sends a protected page to Login when the refresh session is invalid', () => {
      const outcome = get('/products/get');
      http.expectOne(`${API}/products/get`).flush({}, UNAUTHORIZED);
      http.expectOne(REFRESH_URL).flush({ success: false, message: 'Invalid or expired refresh token' }, UNAUTHORIZED);

      http.expectNone(`${API}/products/get`);
      expect(outcome.error).toBeInstanceOf(HttpErrorResponse);
      expect((outcome.error as HttpErrorResponse).status).toBe(401);
      expect(service.isAuthenticated()).toBe(false);
      expect(sessionStorage.getItem(STORAGE_KEYS.accessToken)).toBeNull();
      // CHANGED: the Seller Login for a Seller; the session-expired note is a one-time notice, not a URL parameter.
      expect(navigate()).toHaveBeenCalledWith([APP_ROUTES.login], {
        queryParams: { audience: 'seller', returnUrl: '/admin/products/all' },
      });
      expect(service.takeSessionExpiredNotice()).toBe(true);
      expect(service.takeSessionExpiredNotice()).toBe(false);
    });

    it('preserves the signed-in session when a refresh error does not confirm session invalidation', () => {
      const outcome = get('/products/get');
      http.expectOne(`${API}/products/get`).flush({}, UNAUTHORIZED);
      http.expectOne(REFRESH_URL).flush(
        { success: false, message: 'Refresh service temporarily unavailable' },
        { status: 400, statusText: 'Bad Request' },
      );

      expect((outcome.error as HttpErrorResponse).status).toBe(401);
      expect(service.isAuthenticated()).toBe(true);
      expect(service.token()).toBe(OLD_TOKEN);
      expect(sessionStorage.getItem(STORAGE_KEYS.accessToken)).toBe(JSON.stringify(OLD_TOKEN));
      expect(navigate()).not.toHaveBeenCalled();
    });

    it('clears the session when a successful HTTP response explicitly reports an expired refresh token', () => {
      const outcome = get('/products/get');
      http.expectOne(`${API}/products/get`).flush({}, UNAUTHORIZED);
      http.expectOne(REFRESH_URL).flush({
        success: false,
        message: 'Refresh token expired or revoked',
      });

      expect((outcome.error as HttpErrorResponse).status).toBe(401);
      expect(service.isAuthenticated()).toBe(false);
      expect(sessionStorage.getItem(STORAGE_KEYS.accessToken)).toBeNull();
      expect(navigate()).toHaveBeenCalledOnce();
    });

    it('keeps a valid session when a public API still returns 401 after refresh', () => {
      vi.spyOn(TestBed.inject(Router), 'url', 'get').mockReturnValue('/products/17');
      const outcome = get('/product_variant/get');
      http.expectOne(`${API}/product_variant/get`).flush({}, UNAUTHORIZED);
      http.expectOne(REFRESH_URL).flush(refreshResponse());
      http.expectOne(`${API}/product_variant/get`).flush({}, UNAUTHORIZED);

      http.expectNone(REFRESH_URL);
      expect((outcome.error as HttpErrorResponse).status).toBe(401);
      expect(service.isAuthenticated()).toBe(true);
      expect(service.token()).toBe(NEW_TOKEN);
      expect(navigate()).not.toHaveBeenCalled();
    });

    it('clears and redirects once when simultaneous requests share a rejected refresh', () => {
      const outcomes = ['/a', '/b', '/c'].map(get);
      for (const path of ['/a', '/b', '/c']) http.expectOne(`${API}${path}`).flush({}, UNAUTHORIZED);
      http.expectOne(REFRESH_URL).flush(
        { success: false, message: 'Invalid or expired refresh token' },
        UNAUTHORIZED,
      );

      expect(outcomes.every((outcome) => outcome.error instanceof HttpErrorResponse)).toBe(true);
      expect(service.isAuthenticated()).toBe(false);
      expect(navigate()).toHaveBeenCalledTimes(1);
      expect(navigate()).toHaveBeenCalledWith([APP_ROUTES.login], {
        queryParams: { audience: 'seller', returnUrl: '/admin/products/all' },
      });
    });

    it('redirects from a public page when refresh proves the session has expired', () => {
      vi.spyOn(TestBed.inject(Router), 'url', 'get').mockReturnValue('/products/17');
      const outcome = get('/products/get');
      http.expectOne(`${API}/products/get`).flush({}, UNAUTHORIZED);
      http.expectOne(REFRESH_URL).flush(
        { success: false, message: 'Invalid or expired refresh token' },
        UNAUTHORIZED,
      );

      expect((outcome.error as HttpErrorResponse).status).toBe(401);
      expect(service.isAuthenticated()).toBe(false);
      expect(navigate()).toHaveBeenCalledWith([APP_ROUTES.login], {
        queryParams: { audience: 'seller', returnUrl: '/products/17' },
      });
    });

    it('handles simultaneous refresh rejection once and does not clear a newer login', () => {
      const outcomes = ['/a', '/b', '/c'].map(get);
      for (const path of ['/a', '/b', '/c']) http.expectOne(`${API}${path}`).flush({}, UNAUTHORIZED);
      const refresh = http.expectOne(REFRESH_URL);

      service.setSession({ ...SELLER, id: '61', userName: 'new-user' }, tokenWithClaims({ USER_ID: 61 }));
      refresh.flush({ success: false, message: 'Invalid or expired refresh token' }, UNAUTHORIZED);

      expect(outcomes.every((outcome) => outcome.error instanceof HttpErrorResponse)).toBe(true);
      expect(service.isAuthenticated()).toBe(true);
      expect(service.user()?.id).toBe('61');
      expect(service.userId()).toBe(61);
      expect(navigate()).not.toHaveBeenCalled();
    });

    // CHANGED: the caller's 401 now says why (another account's refresh cookie), and the tab is marked as not renewable.
    it('does not replace or clear a session when a refresh response has a different user identity', () => {
      const outcome = get('/products/get');
      http.expectOne(`${API}/products/get`).flush({}, UNAUTHORIZED);
      http.expectOne(REFRESH_URL).flush(refreshResponse(tokenWithClaims({ USER_ID: 61, SELLER_ID: 24 }), 61));

      http.expectNone(`${API}/products/get`);
      expect((outcome.error as HttpErrorResponse).status).toBe(401);
      expect((outcome.error as HttpErrorResponse).error).toEqual({ success: false, message: SESSION_ACCOUNT_SWITCHED_MESSAGE });
      expect(service.isAuthenticated()).toBe(true);
      expect(service.token()).toBe(OLD_TOKEN);
      expect(sessionStorage.getItem(STORAGE_KEYS.accessToken)).toBe(JSON.stringify(OLD_TOKEN));
      expect(service.renewalBlocked()).toEqual({ otherUserName: 'rahul_ocean' });
      expect(navigate()).not.toHaveBeenCalled();
    });

    // CHANGED (new): the "Sign in again" prompt goes away once the tab can renew again, or on sign-out or login.
    it('clears the renewal block after a successful refresh, a sign-out or a new login', () => {
      const blockOnce = (): void => {
        get('/products/get');
        http.expectOne(`${API}/products/get`).flush({}, UNAUTHORIZED);
        http.expectOne(REFRESH_URL).flush({
          success: true, USER_ID: 95, USER_NAME: 'sanjay_maplecraft482', USER_TYPE: 'SELLER', USER_TYPE_ID: 1,
          SELLER_ID: 4, ACCESSTOKEN: tokenWithClaims({ USER_ID: 95, SELLER_ID: 4 }),
        });
        expect(service.renewalBlocked()).toEqual({ otherUserName: 'sanjay_maplecraft482' });
      };

      // The cookie belongs to this account again (it signed in on the other tab): the next refresh works.
      blockOnce();
      const later = get('/products/get');
      http.expectOne(`${API}/products/get`).flush({}, UNAUTHORIZED);
      http.expectOne(REFRESH_URL).flush(refreshResponse());
      http.expectOne(`${API}/products/get`).flush({ ok: true });
      expect(later.body).toEqual({ ok: true });
      expect(service.renewalBlocked()).toBeNull();

      blockOnce();
      service.dismissRenewalNotice();
      expect(service.renewalBlocked()).toBeNull();
      expect(service.isAuthenticated()).toBe(true);

      blockOnce();
      service.clearSession();
      expect(service.renewalBlocked()).toBeNull();

      service.setSession(SELLER, OLD_TOKEN);
      blockOnce();
      service.setSession(SELLER, NEW_TOKEN);
      expect(service.renewalBlocked()).toBeNull();
    });

    it('keeps the session when the refresh request cannot reach the server, and refreshes on a later 401', () => {
      const outcome = get('/products/get');
      http.expectOne(`${API}/products/get`).flush({}, UNAUTHORIZED);
      http.expectOne(REFRESH_URL).error(new ProgressEvent('error'));

      expect((outcome.error as HttpErrorResponse).status).toBe(401);
      expect(service.isAuthenticated()).toBe(true);
      expect(service.token()).toBe(OLD_TOKEN);
      expect(navigate()).not.toHaveBeenCalled();

      const later = get('/products/get');
      http.expectOne(`${API}/products/get`).flush({}, UNAUTHORIZED);
      http.expectOne(REFRESH_URL).flush(refreshResponse());
      http.expectOne(`${API}/products/get`).flush({ ok: true });
      expect(later.body).toEqual({ ok: true });
    });

    it('does not bring back a session that was logged out while the refresh was running', () => {
      const outcome = get('/products/get');
      http.expectOne(`${API}/products/get`).flush({}, UNAUTHORIZED);
      const refresh = http.expectOne(REFRESH_URL);

      service.clearSession();
      refresh.flush(refreshResponse());

      http.expectNone(`${API}/products/get`);
      expect((outcome.error as HttpErrorResponse).status).toBe(401);
      expect(service.token()).toBeNull();
      expect(sessionStorage.getItem(STORAGE_KEYS.accessToken)).toBeNull();
    });

    it('does not overwrite a newer same-token login with a stale refresh response', () => {
      const outcome = get('/products/get');
      http.expectOne(`${API}/products/get`).flush({}, UNAUTHORIZED);
      const refresh = http.expectOne(REFRESH_URL);
      const newerLoginToken = OLD_TOKEN;
      service.setSession(SELLER, newerLoginToken);

      refresh.flush(refreshResponse());

      http.expectNone(`${API}/products/get`);
      expect((outcome.error as HttpErrorResponse).status).toBe(401);
      expect(service.token()).toBe(newerLoginToken);
      expect(service.isAuthenticated()).toBe(true);
      expect(navigate()).not.toHaveBeenCalled();
      // CHANGED (new): a session that changed in this tab is not another account's cookie: no "Sign in again" prompt.
      expect(service.renewalBlocked()).toBeNull();
    });

    it('never refreshes after logout, for a guest request, or for a failed login', () => {
      service.clearSession();
      get('/products/get');
      const guest = http.expectOne(`${API}/products/get`);
      expect(guest.request.headers.has('Authorization')).toBe(false);
      guest.flush({}, UNAUTHORIZED);

      service.login('rahul_ocean', 'wrong-password').subscribe({ error: () => undefined });
      const login = http.expectOne(LOGIN_URL);
      // The login request accepts the refresh-token cookie the backend sets.
      expect(login.request.withCredentials).toBe(true);
      login.flush({ success: false, message: 'Invalid credentials' }, UNAUTHORIZED);

      http.expectNone(REFRESH_URL);
    });

    // CHANGED (new): plain http (the live site) has no Web Locks, so tabs renew one after another through a lease in
    // localStorage; otherwise two tabs could send the same refresh cookie at once.
    describe('one refresh at a time across tabs without Web Locks (refresh lease)', () => {
      const lease = (): unknown => JSON.parse(localStorage.getItem(STORAGE_KEYS.refreshLease) ?? 'null');
      const holdLease = (until = Date.now() + REFRESH_LEASE_MS): void =>
        localStorage.setItem(STORAGE_KEYS.refreshLease, JSON.stringify({ owner: 'another-tab', until }));

      afterEach(() => vi.useRealTimers());

      it('holds the lease while it renews and lets it go afterwards, also when the refresh fails', () => {
        expect(navigator.locks).toBeUndefined();
        service.refreshAccessToken().subscribe();
        const refresh = http.expectOne(REFRESH_URL);
        expect(lease()).toEqual({ owner: expect.any(String), until: expect.any(Number) });
        refresh.flush(refreshResponse());
        expect(lease()).toBeNull();
        expect(service.token()).toBe(NEW_TOKEN);

        service.refreshAccessToken().subscribe({ error: () => undefined });
        http.expectOne(REFRESH_URL).error(new ProgressEvent('error'));
        expect(lease()).toBeNull();
      });

      it('waits while another tab renews, then uses the token that tab got instead of sending its own', () => {
        vi.useFakeTimers();
        holdLease();
        let token: string | undefined;
        service.refreshAccessToken().subscribe((value) => (token = value));

        vi.advanceTimersByTime(REFRESH_LEASE_POLL_MS * 5);
        http.expectNone(REFRESH_URL);
        // The other tab's new token arrives (SessionKeeperService), then its lease goes.
        expect(service.adoptRenewedToken(service.identity()!, NEW_TOKEN)).toBe(true);
        localStorage.removeItem(STORAGE_KEYS.refreshLease);
        vi.advanceTimersByTime(REFRESH_LEASE_POLL_MS);

        http.expectNone(REFRESH_URL);
        expect(token).toBe(NEW_TOKEN);
        expect(lease()).toBeNull();
      });

      it('waits while another tab renews, then sends its own refresh (with the cookie that tab left)', () => {
        vi.useFakeTimers();
        holdLease();
        let token: string | undefined;
        service.refreshAccessToken().subscribe((value) => (token = value));
        vi.advanceTimersByTime(REFRESH_LEASE_POLL_MS * 3);
        http.expectNone(REFRESH_URL);

        localStorage.removeItem(STORAGE_KEYS.refreshLease);
        vi.advanceTimersByTime(REFRESH_LEASE_POLL_MS);
        http.expectOne(REFRESH_URL).flush(refreshResponse());

        expect(token).toBe(NEW_TOKEN);
        expect(lease()).toBeNull();
      });

      it('does not wait for a lease that lapsed (a tab closed during its refresh), nor longer than the lease lasts', () => {
        holdLease(Date.now() - 1);
        service.refreshAccessToken().subscribe();
        http.expectOne(REFRESH_URL).flush(refreshResponse());

        vi.useFakeTimers();
        holdLease();
        service.refreshAccessToken().subscribe();
        vi.advanceTimersByTime(REFRESH_LEASE_MS - REFRESH_LEASE_POLL_MS);
        http.expectNone(REFRESH_URL);
        vi.advanceTimersByTime(REFRESH_LEASE_POLL_MS * 2);
        http.expectOne(REFRESH_URL).flush(refreshResponse(tokenWithClaims({ USER_ID: 60, SELLER_ID: 24, iat: 3 })));
      });

      it('renews at once where localStorage cannot keep the lease', () => {
        const setItem = Storage.prototype.setItem;
        const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
          if (key === STORAGE_KEYS.refreshLease) throw new DOMException('Quota exceeded', 'QuotaExceededError');
          setItem.call(this, key, value);
        });
        try {
          service.refreshAccessToken().subscribe();
          http.expectOne(REFRESH_URL).flush(refreshResponse());
          expect(service.token()).toBe(NEW_TOKEN);
        } finally {
          spy.mockRestore();
        }
      });

      it('makes a resumed login wait for another tab\'s refresh too', () => {
        vi.useFakeTimers();
        service.clearSession();
        document.cookie = `${SESSION_RESUME_COOKIE}=session.; Path=/`;
        holdLease();
        let resumed: boolean | undefined;
        service.restoreSession().subscribe((value) => (resumed = value));
        vi.advanceTimersByTime(REFRESH_LEASE_POLL_MS * 2);
        http.expectNone(REFRESH_URL);

        localStorage.removeItem(STORAGE_KEYS.refreshLease);
        vi.advanceTimersByTime(REFRESH_LEASE_POLL_MS);
        http.expectOne(REFRESH_URL).flush(refreshResponse());
        expect(resumed).toBe(true);
        document.cookie = `${SESSION_RESUME_COOKIE}=; Path=/; Max-Age=0`;
      });
    });

    // CHANGED: the refresh token stays in the backend's HttpOnly cookie. One in the JSON is never kept or sent back, so
    // script on the page cannot read a 7-day credential (was: kept per tab and sent in the refresh body).
    describe('refresh token in the JSON (REFRESHTOKEN)', () => {
      const storedValues = (): string[] =>
        [sessionStorage, localStorage].flatMap((storage) =>
          Array.from({ length: storage.length }, (_, index) => storage.getItem(storage.key(index) ?? '') ?? ''),
        );

      it('is never stored, and refresh and logout send an empty body (the cookie carries it)', () => {
        service.clearSession();
        loginWith({
          success: true, USER_ID: 60, USER_NAME: 'rahul_ocean', USER_TYPE: 'SELLER', USER_TYPE_ID: 1, SELLER_ID: 24,
          ACCESSTOKEN: OLD_TOKEN, REFRESHTOKEN: 'rt-login',
        });
        expect(service.isAuthenticated()).toBe(true);
        expect(storedValues().some((value) => value.includes('rt-login'))).toBe(false);

        get('/products/get');
        http.expectOne(`${API}/products/get`).flush({}, UNAUTHORIZED);
        const refresh = http.expectOne(REFRESH_URL);
        expect(refresh.request.body).toBeNull();
        expect(refresh.request.withCredentials).toBe(true);
        refresh.flush({ ...refreshResponse(), REFRESHTOKEN: 'rt-rotated' });
        http.expectOne(`${API}/products/get`).flush({});
        expect(service.token()).toBe(NEW_TOKEN);
        expect(storedValues().some((value) => value.includes('rt-'))).toBe(false);

        service.logout();
        const logout = http.expectOne(`${AUTH_API}/user/logout`);
        expect(logout.request.body).toBeNull();
        logout.flush({ success: true });
      });
    });
  });

  // CHANGED (new): in development (ng serve), each login names its account so the proxy keeps a refresh cookie per
  // account: an Admin tab and a Seller tab renew independently, and tabs of one account share a cookie as before.
  describe('per-tab refresh cookie (development proxy)', () => {
    const SAME_ORIGIN_AUTH = '/api';
    const SELLER_LOGIN = {
      success: true, USER_ID: 60, USER_NAME: 'rahul_ocean', USER_TYPE: 'SELLER', USER_TYPE_ID: 1, SELLER_ID: 24,
      ACCESSTOKEN: tokenWithClaims({ USER_ID: 60, SELLER_ID: 24, iat: 1 }),
    };
    const ADMIN_LOGIN = {
      success: true, USER_ID: 12, USER_NAME: 'Shilpa123', USER_TYPE: 'ADMIN', USER_TYPE_ID: 3, ADMIN_ID: 2,
      ACCESSTOKEN: tokenWithClaims({ USER_ID: 12, ADMIN_ID: 2, iat: 1 }),
    };
    const SELLER_USER = {
      id: '60', email: '', firstName: 'rahul_ocean', lastName: '', userName: 'rahul_ocean', userType: 'SELLER', userTypeId: 1,
    };

    function configureWith(authApi: string, tabCookies: boolean): void {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          provideHttpClient(withInterceptors([authInterceptor, errorInterceptor])),
          provideHttpClientTesting(),
          { provide: API_BASE_URL, useValue: API },
          { provide: AUTH_API_BASE_URL, useValue: authApi },
          { provide: AUTH_TAB_COOKIES, useValue: tabCookies },
          { provide: Router, useValue: { url: '/admin/products/all', navigate: vi.fn() } },
        ],
      });
      service = TestBed.inject(AuthService);
      http = TestBed.inject(HttpTestingController);
    }

    function signIn(
      authApi: string, userName = 'rahul_ocean', response: Record<string, unknown> = SELLER_LOGIN,
    ): { tabHeader: string | null } {
      service.login(userName, 'Secret@123').subscribe();
      const login = http.expectOne(`${authApi}/user/login`);
      const tabHeader = login.request.headers.get(AUTH_TAB_HEADER);
      login.flush(response);
      return { tabHeader };
    }

    function refreshTabHeader(authApi: string, response: Record<string, unknown> = SELLER_LOGIN): string | null {
      TestBed.inject(ApiService).get('/products/get').subscribe({ error: () => undefined });
      http.expectOne(`${API}/products/get`).flush({}, { status: 401, statusText: 'Unauthorized' });
      const refresh = http.expectOne(`${authApi}/user/refresh`);
      const header = refresh.request.headers.get(AUTH_TAB_HEADER);
      const claims = claimsOf(response['ACCESSTOKEN'] as string);
      refresh.flush({ ...response, ACCESSTOKEN: tokenWithClaims({ ...claims, iat: 2 }) });
      http.expectOne(`${API}/products/get`).flush({});
      return header;
    }

    function claimsOf(token: string): Record<string, unknown> {
      return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as Record<string, unknown>;
    }

    it('names each login by its account, stores the key for this tab, and sends it with the refresh', () => {
      configureWith(SAME_ORIGIN_AUTH, true);
      const seller = signIn(SAME_ORIGIN_AUTH).tabHeader;
      expect(seller).toMatch(/^[0-9a-f]{16}$/);
      expect(sessionStorage.getItem(STORAGE_KEYS.authTab)).toBe(JSON.stringify(seller));
      expect(refreshTabHeader(SAME_ORIGIN_AUTH)).toBe(seller);

      // The same account again (in this tab or another; any case, spaces trimmed): the same cookie, so a newer login or
      // renewal of it never leaves another of its tabs with an older refresh token.
      expect(signIn(SAME_ORIGIN_AUTH, '  Rahul_Ocean ').tabHeader).toBe(seller);

      // Another account gets a cookie of its own, so the Seller's tabs keep theirs.
      const admin = signIn(SAME_ORIGIN_AUTH, 'Shilpa123', ADMIN_LOGIN).tabHeader;
      expect(admin).toMatch(/^[0-9a-f]{16}$/);
      expect(admin).not.toBe(seller);
      expect(refreshTabHeader(SAME_ORIGIN_AUTH, ADMIN_LOGIN)).toBe(admin);

      service.clearSession();
      expect(sessionStorage.getItem(STORAGE_KEYS.authTab)).toBeNull();
    });

    it('keeps the key after a page reload', () => {
      configureWith(SAME_ORIGIN_AUTH, true);
      const key = signIn(SAME_ORIGIN_AUTH).tabHeader;
      configureWith(SAME_ORIGIN_AUTH, true);
      expect(service.isAuthenticated()).toBe(true);
      expect(refreshTabHeader(SAME_ORIGIN_AUTH)).toBe(key);
    });

    // CHANGED: a cross-origin auth URL gets the key too when per-account cookies are on (the backend, once it does what
    // the proxy does); was never sent there.
    it('sends the key to the backend directly when per-account cookies are on, and no key when they are off', () => {
      configureWith(AUTH_API, true);
      const key = signIn(AUTH_API).tabHeader;
      expect(key).toMatch(/^[0-9a-f]{16}$/);
      expect(refreshTabHeader(AUTH_API)).toBe(key);
      expect(sessionStorage.getItem(STORAGE_KEYS.authTab)).toBe(JSON.stringify(key));

      configureWith(AUTH_API, false);
      service.clearSession();
      expect(signIn(AUTH_API).tabHeader).toBeNull();
      expect(refreshTabHeader(AUTH_API)).toBeNull();
      expect(sessionStorage.getItem(STORAGE_KEYS.authTab)).toBeNull();

      configureWith(SAME_ORIGIN_AUTH, false);
      expect(signIn(SAME_ORIGIN_AUTH).tabHeader).toBeNull();
      expect(refreshTabHeader(SAME_ORIGIN_AUTH)).toBeNull();
    });

    // CHANGED (new): a resumed login (new tab, browser restart after Remember me) and Logout name the account's cookie.
    it("resumes a remembered login and logs out with that account's key", () => {
      document.cookie = 'milex_resume=; Path=/; Max-Age=0';
      configureWith(SAME_ORIGIN_AUTH, true);
      service.login('rahul_ocean', 'Secret@123', true).subscribe();
      const login = http.expectOne(`${SAME_ORIGIN_AUTH}/user/login`);
      const key = login.request.headers.get(AUTH_TAB_HEADER);
      login.flush(SELLER_LOGIN);
      expect(document.cookie).toContain(`milex_resume=remember.${key}`);

      sessionStorage.clear();
      configureWith(SAME_ORIGIN_AUTH, true);
      let restored: boolean | undefined;
      service.restoreSession().subscribe((value) => (restored = value));
      const refresh = http.expectOne(`${SAME_ORIGIN_AUTH}/user/refresh`);
      expect(refresh.request.headers.get(AUTH_TAB_HEADER)).toBe(key);
      refresh.flush(SELLER_LOGIN);
      expect(restored).toBe(true);
      expect(sessionStorage.getItem(STORAGE_KEYS.authTab)).toBe(JSON.stringify(key));

      service.logout();
      const logout = http.expectOne(`${SAME_ORIGIN_AUTH}/user/logout`);
      expect(logout.request.headers.get(AUTH_TAB_HEADER)).toBe(key);
      logout.flush({ success: true });
      expect(document.cookie).not.toContain('milex_resume=');
    });

    it('refreshes a tab signed in before this change with the key its account gets at login', () => {
      configureWith(SAME_ORIGIN_AUTH, true);
      const key = signIn(SAME_ORIGIN_AUTH).tabHeader;
      service.clearSession();

      service.setSession(SELLER_USER, tokenWithClaims({ USER_ID: 60, SELLER_ID: 24, iat: 1 }));
      expect(sessionStorage.getItem(STORAGE_KEYS.authTab)).toBeNull();
      expect(refreshTabHeader(SAME_ORIGIN_AUTH)).toBe(key);
    });
  });

  // CHANGED (new): "Remember me on this device", resuming a login in a tab without a session, Logout, and the tabs.
  describe('Remember me, resuming a login and Logout', () => {
    const REFRESH_URL = `${AUTH_API}/user/refresh`;
    const LOGOUT_URL = `${AUTH_API}/user/logout`;
    const UNAUTHORIZED = { status: 401, statusText: 'Unauthorized' };
    const customerToken = (claims: Record<string, unknown> = {}): string =>
      tokenWithClaims({ USER_ID: 3, CUSTOMER_ID: 1, iat: 1, ...claims });
    const CUSTOMER_LOGIN = {
      success: true, message: 'Login successful',
      USER_ID: 3, USER_NAME: 'john123', USER_TYPE: 'CUSTOMER', USER_TYPE_ID: 2, CUSTOMER_ID: 1,
      ACCESSTOKEN: customerToken(),
    };

    const resumeCookie = (): string | undefined =>
      document.cookie.split(';').map((part) => part.trim())
        .find((part) => part.startsWith(`${SESSION_RESUME_COOKIE}=`))?.slice(SESSION_RESUME_COOKIE.length + 1);
    const clearResumeCookie = (): void => {
      document.cookie = `${SESSION_RESUME_COOKIE}=; Path=/; Max-Age=0`;
    };

    /** Signs in through the login API; returns the request body the backend got. */
    function signIn(rememberMe: boolean): unknown {
      service.login(' john123 ', 'John@123', rememberMe).subscribe();
      const login = http.expectOne(LOGIN_URL);
      login.flush(CUSTOMER_LOGIN);
      return login.request.body;
    }

    /** A new tab, or the browser opened again: this tab's session (sessionStorage) is gone, cookies are not. */
    function openNewTab(): void {
      http.verify();
      sessionStorage.clear();
      TestBed.resetTestingModule();
      configure();
    }

    function restore(): { restored?: boolean } {
      const outcome: { restored?: boolean } = {};
      service.restoreSession().subscribe((restored) => (outcome.restored = restored));
      return outcome;
    }

    beforeEach(clearResumeCookie);
    afterEach(clearResumeCookie);

    it('sends REMEMBER_ME to the login API only when Remember me is ticked', () => {
      expect(signIn(true)).toEqual({ USER_NAME: 'john123', USER_PASSWORD: 'John@123', REMEMBER_ME: true });
      service.clearSession();
      expect(signIn(false)).toEqual({ USER_NAME: 'john123', USER_PASSWORD: 'John@123' });
    });

    // CHANGED: 7 days, the backend's refresh-token lifetime (was 30).
    it('keeps a remembered login resumable for 7 days, and an unremembered one for this browser session only', () => {
      const written = vi.spyOn(document, 'cookie', 'set');

      signIn(true);
      expect(REMEMBERED_LOGIN_DAYS).toBe(7);
      expect(written).toHaveBeenLastCalledWith(`${SESSION_RESUME_COOKIE}=remember.; Path=/; SameSite=Lax; Max-Age=604800`);
      expect(resumeCookie()).toBe('remember.');

      signIn(false);
      // No Max-Age / Expires: the browser drops it when it is closed, so a restart never resumes this login.
      expect(written).toHaveBeenLastCalledWith(`${SESSION_RESUME_COOKIE}=session.; Path=/; SameSite=Lax`);
      expect(resumeCookie()).toBe('session.');
      written.mockRestore();
    });

    it('resumes the login in a new tab or after a browser restart, with the account and role the refresh names', () => {
      signIn(true);
      openNewTab();
      expect(service.isAuthenticated()).toBe(false);

      const outcome = restore();
      const refresh = http.expectOne(REFRESH_URL);
      expect(refresh.request.method).toBe('POST');
      expect(refresh.request.body).toBeNull();
      expect(refresh.request.withCredentials).toBe(true);
      expect(refresh.request.headers.has('Authorization')).toBe(false);
      refresh.flush({ ...CUSTOMER_LOGIN, message: 'Token refreshed successfully', ACCESSTOKEN: customerToken({ iat: 2 }) });

      expect(outcome.restored).toBe(true);
      expect(service.user()).toMatchObject({ id: '3', userName: 'john123', userType: 'CUSTOMER', userTypeId: 2 });
      expect(service.customerId()).toBe(1);
      expect(service.token()).toBe(customerToken({ iat: 2 }));
      expect(sessionStorage.getItem(STORAGE_KEYS.accessToken)).toBe(JSON.stringify(customerToken({ iat: 2 })));
      expect(resumeCookie()).toBe('remember.');
    });

    it('never resumes for a guest who never signed in, or after Logout', () => {
      expect(restore().restored).toBe(false);
      http.expectNone(REFRESH_URL);

      signIn(true);
      service.logout();
      http.expectOne(LOGOUT_URL).flush({ success: true });
      openNewTab();
      expect(restore().restored).toBe(false);
      http.expectNone(REFRESH_URL);
      expect(service.isAuthenticated()).toBe(false);
    });

    it('forgets the login when the backend rejects the refresh session, and keeps it after a network failure', () => {
      signIn(true);
      openNewTab();

      const offline = restore();
      http.expectOne(REFRESH_URL).error(new ProgressEvent('error'));
      expect(offline.restored).toBe(false);
      expect(resumeCookie()).toBe('remember.');

      const expired = restore();
      http.expectOne(REFRESH_URL).flush({ success: false, message: 'Invalid or expired refresh token' }, UNAUTHORIZED);
      expect(expired.restored).toBe(false);
      expect(resumeCookie()).toBeUndefined();
      expect(restore().restored).toBe(false);
      http.expectNone(REFRESH_URL);
    });

    it('sends one resume request for callers that ask at the same time', () => {
      signIn(false);
      openNewTab();
      const first = restore();
      const second = restore();
      http.expectOne(REFRESH_URL).flush({ ...CUSTOMER_LOGIN, ACCESSTOKEN: customerToken({ iat: 2 }) });
      expect([first.restored, second.restored]).toEqual([true, true]);
    });

    it('Logout asks the backend to end the refresh cookie, forgets the login and tells the other tabs', () => {
      signIn(true);
      const identity = service.identity();
      expect(identity).toBe('3|1|||CUSTOMER|2');
      const events: AuthSessionEvent[] = [];
      service.sessionEvents.subscribe((event) => events.push(event));

      service.logout();
      const logout = http.expectOne(LOGOUT_URL);
      expect(logout.request.method).toBe('POST');
      expect(logout.request.withCredentials).toBe(true);
      expect(logout.request.headers.has('Authorization')).toBe(false);
      // The backend has no logout route yet: the session still ends here.
      logout.flush('Cannot POST /api/user/logout', { status: 404, statusText: 'Not Found' });

      expect(service.isAuthenticated()).toBe(false);
      expect(sessionStorage.getItem(STORAGE_KEYS.accessToken)).toBeNull();
      expect(resumeCookie()).toBeUndefined();
      expect(events).toEqual([{ type: 'logout', identity }]);
      http.expectNone(REFRESH_URL);
      expect((TestBed.inject(Router).navigate as unknown as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled();
    });

    // CHANGED: the login event is for this tab's services only (SessionKeeperService no longer posts it).
    it("announces a login (to this tab's services) and a renewed token, and renews a remembered login", () => {
      const events: AuthSessionEvent[] = [];
      service.sessionEvents.subscribe((event) => events.push(event));
      signIn(true);
      expect(events).toEqual([{ type: 'login', user: service.user(), token: customerToken() }]);

      const written = vi.spyOn(document, 'cookie', 'set');
      TestBed.inject(ApiService).get('/orders').subscribe();
      http.expectOne(`${API}/orders`).flush({}, UNAUTHORIZED);
      http.expectOne(REFRESH_URL).flush({ ...CUSTOMER_LOGIN, ACCESSTOKEN: customerToken({ iat: 2 }) });
      http.expectOne(`${API}/orders`).flush({});

      expect(events[1]).toEqual({ type: 'token', identity: '3|1|||CUSTOMER|2', token: customerToken({ iat: 2 }) });
      expect(written).toHaveBeenCalledWith(
        `${SESSION_RESUME_COOKIE}=remember.; Path=/; SameSite=Lax; Max-Age=${REMEMBERED_LOGIN_DAYS * 86400}`,
      );
      written.mockRestore();
    });

    // CHANGED (new): replaces adoptSession (a tab no longer takes over another tab's login).
    it('says whether there is a login to resume: after a login, not after Logout', () => {
      expect(service.hasResumableLogin()).toBe(false);
      signIn(false);
      expect(service.hasResumableLogin()).toBe(true);
      service.logout();
      http.expectOne(LOGOUT_URL).flush({ success: true });
      expect(service.hasResumableLogin()).toBe(false);
    });

    it("takes another tab's renewed token only for the same account and role, and never a shorter one", () => {
      signIn(false);
      const identity = service.identity() ?? '';
      const later = customerToken({ iat: 2, exp: 2_000_000_000 });

      expect(service.adoptRenewedToken('60|||24|SELLER|1', later)).toBe(false);
      expect(service.adoptRenewedToken(identity, tokenWithClaims({ USER_ID: 4, CUSTOMER_ID: 9 }))).toBe(false);
      expect(service.adoptRenewedToken(identity, later)).toBe(true);
      expect(service.token()).toBe(later);
      expect(sessionStorage.getItem(STORAGE_KEYS.accessToken)).toBe(JSON.stringify(later));

      expect(service.adoptRenewedToken(identity, customerToken({ iat: 3, exp: 1_900_000_000 }))).toBe(false);
      expect(service.token()).toBe(later);
    });

    it("reads the access token's expiry from its exp claim", () => {
      const now = Math.floor(Date.now() / 1000);
      expect(service.accessTokenExpiresWithin()).toBe(false);
      const user = { id: '3', email: '', firstName: 'john123', lastName: '', userType: 'CUSTOMER', userTypeId: 2 };

      service.setSession(user, customerToken({ exp: now - 5 }));
      expect(service.accessTokenExpiresWithin()).toBe(true);
      service.setSession(user, customerToken({ exp: now + 600 }));
      expect(service.accessTokenExpiresWithin()).toBe(false);
      expect(service.accessTokenExpiresWithin(700_000)).toBe(true);
      service.setSession(user, customerToken());
      expect(service.accessTokenExpiresWithin(700_000)).toBe(false);
    });

    it("leaves Login's session-expired note once, never for a signed-in user, and never after Logout", () => {
      signIn(true);
      service.expireSession();
      expect(resumeCookie()).toBeUndefined();
      expect(service.takeSessionExpiredNotice()).toBe(true);
      expect(service.takeSessionExpiredNotice()).toBe(false);

      signIn(true);
      service.expireSession({ keepResume: true });
      expect(resumeCookie()).toBe('remember.');
      signIn(true);
      expect(service.takeSessionExpiredNotice()).toBe(false);

      service.expireSession();
      service.logout();
      expect(service.takeSessionExpiredNotice()).toBe(false);
    });
  });

  it('posts the typed customer payload to the registration endpoint', () => {
    let message: string | undefined;
    service.registerCustomer(payload).subscribe((result) => (message = result));

    const request = http.expectOne(
      'https://api.example.test/api/customer_registration/insert',
    );
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual(payload);
    request.flush({ STATUS: 'SUCCESS', MESSAGE: 'Customer registered.' });

    expect(message).toBe('Customer registered.');
  });

  it('rejects backend-declared registration failures returned with HTTP success', () => {
    let error: unknown;
    service.registerCustomer(payload).subscribe({
      error: (result: unknown) => (error = result),
    });

    http
      .expectOne((request) => request.url.endsWith('/customer_registration/insert'))
      .flush({ STATUS: 'FAILURE', MESSAGE: 'Email is already registered.' });

    expect(error).toEqual(new Error('Email is already registered.'));
  });

  it('uses a fallback success message when the endpoint returns an empty success body', () => {
    let message: string | undefined;
    service.registerCustomer(payload).subscribe((result) => (message = result));
    http
      .expectOne((request) => request.url.endsWith('/customer_registration/insert'))
      .flush(null);

    expect(message).toBe('Your account was created successfully.');
  });

  it('extracts backend validation messages from HTTP error responses', () => {
    const error = new HttpErrorResponse({
      status: 409,
      error: {
        errors: {
          EMAIL: ['Email is already registered.'],
          USER_NAME: ['Username is taken.'],
        },
      },
    });

    expect(service.getErrorMessage(error)).toBe(
      'Email is already registered. Username is taken.',
    );
  });
});
