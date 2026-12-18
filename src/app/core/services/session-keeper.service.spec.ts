import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { API_BASE_URL, AUTH_API_BASE_URL, AUTH_TAB_COOKIES, S3_API_BASE_URL } from '../config/api.config';
import { APP_ROUTES } from '../constants/app-routes';
import { authGuard } from '../guards/auth.guard';
import { authInterceptor } from '../interceptors/auth.interceptor';
import { errorInterceptor } from '../interceptors/error.interceptor';
import { AuthService, SESSION_RESUME_COOKIE } from './auth.service';
import { AUTH_CHANNEL, OTHER_TABS_WAIT_MS, SessionKeeperService } from './session-keeper.service';

@Component({ template: '' })
class Page {}

const REFRESH_URL = '/api/user/refresh';
const UNAUTHORIZED = { status: 401, statusText: 'Unauthorized' };
const now = (): number => Math.floor(Date.now() / 1000);
const token = (claims: Record<string, unknown>): string =>
  `header.${btoa(JSON.stringify(claims)).replace(/=/g, '')}.signature`;

const ADMIN = { id: '12', email: '', firstName: 'Shilpa123', lastName: '', userName: 'Shilpa123', userType: 'ADMIN', userTypeId: 3 };
const SELLER = { id: '60', email: '', firstName: 'rahul_ocean', lastName: '', userName: 'rahul_ocean', userType: 'SELLER', userTypeId: 1 };
const CUSTOMER = { id: '3', email: '', firstName: 'john123', lastName: '', userName: 'john123', userType: 'CUSTOMER', userTypeId: 2 };
const adminToken = (claims: Record<string, unknown> = {}): string => token({ USER_ID: 12, ADMIN_ID: 1, ...claims });
const sellerToken = (claims: Record<string, unknown> = {}): string => token({ USER_ID: 60, SELLER_ID: 24, ...claims });
const customerToken = (claims: Record<string, unknown> = {}): string => token({ USER_ID: 3, CUSTOMER_ID: 1, ...claims });

/** The refresh / login answer for a user and token. */
function answerFor(user: typeof ADMIN, accessToken: string): Record<string, unknown> {
  return {
    success: true, USER_ID: Number(user.id), USER_NAME: user.userName, USER_TYPE: user.userType,
    USER_TYPE_ID: user.userTypeId, ACCESSTOKEN: accessToken,
  };
}

// CHANGED (new)
describe('SessionKeeperService', () => {
  let http: HttpTestingController;
  let router: Router;
  let auth: AuthService;
  let keeper: SessionKeeperService;
  let otherTab: BroadcastChannel | null = null;

  function configure(): void {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: '', component: Page },
          { path: 'products/:id', component: Page },
          { path: 'admin/dashboard', component: Page, canActivate: [authGuard] },
          { path: 'admin/products/all', component: Page, canActivate: [authGuard] },
          { path: 'auth/login', component: Page },
        ]),
        provideHttpClient(withInterceptors([authInterceptor, errorInterceptor])),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: '/api' },
        { provide: AUTH_API_BASE_URL, useValue: '/api' },
        { provide: S3_API_BASE_URL, useValue: '/api' },
        { provide: AUTH_TAB_COOKIES, useValue: false },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    auth = TestBed.inject(AuthService);
    keeper = TestBed.inject(SessionKeeperService);
  }

  const clearResumeCookie = (): void => {
    document.cookie = `${SESSION_RESUME_COOKIE}=; Path=/; Max-Age=0`;
  };

  function setVisibility(state: DocumentVisibilityState): void {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  }

  /** The resuming refresh, sent once no other tab answered within OTHER_TABS_WAIT_MS. */
  // CHANGED (new)
  async function resumeRefresh(): Promise<TestRequest> {
    let request: TestRequest | undefined;
    await vi.waitFor(() => (request = http.expectOne(REFRESH_URL)), { timeout: OTHER_TABS_WAIT_MS * 4, interval: 25 });
    return request as TestRequest;
  }

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    clearResumeCookie();
    setVisibility('visible');
    configure();
  });

  afterEach(() => {
    otherTab?.close();
    otherTab = null;
    http.verify();
    TestBed.resetTestingModule();
    localStorage.clear();
    sessionStorage.clear();
    clearResumeCookie();
    delete (document as unknown as Record<string, unknown>)['visibilityState'];
  });

  describe('at start-up', () => {
    it('opens at once for a guest who never signed in on this browser', async () => {
      await keeper.start();
      http.expectNone(REFRESH_URL);
      expect(auth.isAuthenticated()).toBe(false);
    });

    // CHANGED: the first tab resumes after asking the other tabs (none answers here), so the refresh comes after
    // OTHER_TABS_WAIT_MS.
    it('resumes a remembered login before the first navigation, so a signed-in page opens signed in', async () => {
      document.cookie = `${SESSION_RESUME_COOKIE}=remember.; Path=/`;
      const started = keeper.start();
      http.expectNone(REFRESH_URL);
      (await resumeRefresh()).flush(answerFor(ADMIN, adminToken({ iat: 2 })));
      await started;
      expect(auth.user()).toMatchObject({ id: '12', userType: 'ADMIN' });

      await router.navigateByUrl('/admin/dashboard');
      expect(router.url).toBe('/admin/dashboard');
    });

    it('stays a guest, with no message, when the remembered login has expired at the backend', async () => {
      document.cookie = `${SESSION_RESUME_COOKIE}=remember.; Path=/`;
      const started = keeper.start();
      (await resumeRefresh()).flush({ success: false, message: 'Refresh token is missing' }, UNAUTHORIZED);
      await started;
      await router.navigateByUrl('/products/5');

      expect(auth.isAuthenticated()).toBe(false);
      expect(router.url).toBe('/products/5');
      expect(auth.takeSessionExpiredNotice()).toBe(false);
    });

    it("renews an expired access token before the pages use it (a tab left open, reloaded or restored)", async () => {
      auth.setSession(SELLER, sellerToken({ exp: now() - 3600 }));
      const started = keeper.start();
      const refresh = http.expectOne(REFRESH_URL);
      expect(refresh.request.withCredentials).toBe(true);
      refresh.flush(answerFor(SELLER, sellerToken({ exp: now() + 900 })));
      await started;

      expect(auth.token()).toBe(sellerToken({ exp: now() + 900 }));
      await router.navigateByUrl('/admin/products/all');
      expect(router.url).toBe('/admin/products/all');
    });

    it('sends no refresh for a token that is still valid', async () => {
      auth.setSession(SELLER, sellerToken({ exp: now() + 900 }));
      await keeper.start();
      http.expectNone(REFRESH_URL);
    });

    it('keeps the session when the refresh cannot reach the server', async () => {
      auth.setSession(SELLER, sellerToken({ exp: now() - 60 }));
      const started = keeper.start();
      http.expectOne(REFRESH_URL).error(new ProgressEvent('error'));
      await started;
      expect(auth.isAuthenticated()).toBe(true);
    });

    it('ends an expired session and opens Login with the note, after the first page, with a way back', async () => {
      auth.setSession(CUSTOMER, customerToken({ exp: now() - 3600 }));
      const started = keeper.start();
      http.expectOne(REFRESH_URL).flush({ success: false, message: 'Invalid or expired refresh token' }, UNAUTHORIZED);
      await started;
      expect(auth.isAuthenticated()).toBe(false);

      await router.navigateByUrl('/products/5');
      await vi.waitFor(() => expect(router.url).toBe('/auth/login?returnUrl=%2Fproducts%2F5'));
      expect(auth.takeSessionExpiredNotice()).toBe(true);
    });

    it("leaves a protected page's own redirect to Login as it is", async () => {
      auth.setSession(ADMIN, adminToken({ exp: now() - 3600 }));
      const started = keeper.start();
      http.expectOne(REFRESH_URL).flush({ success: false, message: 'Invalid or expired refresh token' }, UNAUTHORIZED);
      await started;
      const navigate = vi.spyOn(router, 'navigate');

      await router.navigateByUrl('/admin/dashboard');
      expect(router.url).toBe('/auth/login?returnUrl=%2Fadmin%2Fdashboard');
      expect(navigate).not.toHaveBeenCalled();
      expect(auth.takeSessionExpiredNotice()).toBe(true);
    });
  });

  describe('on return to the tab', () => {
    it('renews an expired access token when the tab is shown again', async () => {
      await keeper.start();
      auth.setSession(ADMIN, adminToken({ exp: now() - 10 }));

      setVisibility('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
      http.expectNone(REFRESH_URL);

      setVisibility('visible');
      document.dispatchEvent(new Event('visibilitychange'));
      http.expectOne(REFRESH_URL).flush(answerFor(ADMIN, adminToken({ exp: now() + 900 })));
      expect(auth.token()).toBe(adminToken({ exp: now() + 900 }));
    });

    it('sends a Seller whose refresh session expired to the Seller Login, with the note and a way back', async () => {
      await keeper.start();
      auth.setSession(SELLER, sellerToken({ exp: now() - 10 }));
      await router.navigateByUrl('/admin/products/all');
      const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);

      document.dispatchEvent(new Event('visibilitychange'));
      http.expectOne(REFRESH_URL).flush({ success: false, message: 'Invalid or expired refresh token' }, UNAUTHORIZED);

      expect(auth.isAuthenticated()).toBe(false);
      expect(navigate).toHaveBeenCalledOnce();
      expect(navigate).toHaveBeenCalledWith([APP_ROUTES.login], {
        queryParams: { audience: 'seller', returnUrl: '/admin/products/all' },
      });
      expect(auth.takeSessionExpiredNotice()).toBe(true);
    });

    it('does not renew while the tab waits for "Sign in again" (another account holds the cookie)', async () => {
      await keeper.start();
      auth.setSession(ADMIN, adminToken({ exp: now() - 10 }));
      (auth as unknown as { _renewalBlocked: { set(value: unknown): void } })._renewalBlocked.set({});
      document.dispatchEvent(new Event('visibilitychange'));
      http.expectNone(REFRESH_URL);
    });
  });

  it('ignores an expiry for a session that is already gone or newer', () => {
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    auth.setSession(ADMIN, adminToken());
    keeper.endExpiredSession('older-token', auth.sessionVersion());
    keeper.endExpiredSession(adminToken(), auth.sessionVersion() - 1);
    expect(auth.isAuthenticated()).toBe(true);
    expect(navigate).not.toHaveBeenCalled();
  });

  describe('across tabs', () => {
    const messages: unknown[] = [];

    function openOtherTab(): BroadcastChannel {
      messages.length = 0;
      otherTab = new BroadcastChannel(AUTH_CHANNEL);
      otherTab.addEventListener('message', (event: MessageEvent<unknown>) => messages.push(event.data));
      return otherTab;
    }

    /** Another open tab of the app: answers a starting tab's question as SessionKeeperService does. */
    // CHANGED (new)
    function openAnsweringTab(): BroadcastChannel {
      const tab = openOtherTab();
      tab.addEventListener('message', (event: MessageEvent<unknown>) => {
        const data = event.data as Record<string, unknown>;
        if (data['type'] === 'auth-presence' && data['kind'] === 'ask') {
          tab.postMessage({ type: 'auth-presence', source: 'other-tab', kind: 'here' });
        }
      });
      return tab;
    }

    // CHANGED: a login stays in its tab (was posted to every tab).
    it("tells the other tabs about this tab's Logout, never about its login", async () => {
      await keeper.start();
      openOtherTab();
      auth.login('john123', 'John@123').subscribe();
      http.expectOne('/api/user/login').flush(answerFor(CUSTOMER, customerToken()));
      expect(auth.isAuthenticated()).toBe(true);

      auth.logout();
      http.expectOne('/api/user/logout').flush({ success: true });
      // Messages arrive in order: a login message would have come first.
      await vi.waitFor(() => expect(messages).toHaveLength(1));
      expect(messages[0]).toMatchObject({ type: 'auth-session', event: { type: 'logout', identity: '3|1|||CUSTOMER|2' } });
    });

    // CHANGED: replaces "takes over a login from another tab when it has no session" (each tab signs in on its own).
    it("never takes over another tab's login: a guest tab stays on Login, free to sign in to another account", async () => {
      await keeper.start();
      await router.navigateByUrl('/auth/login?returnUrl=%2Fproducts%2F7');
      const tab = openOtherTab();
      tab.postMessage({ type: 'auth-session', source: 'other-tab', event: { type: 'login', user: CUSTOMER, token: customerToken() } });
      // A message this tab answers, to know the one before it was delivered.
      tab.postMessage({ type: 'auth-presence', source: 'other-tab', kind: 'ask' });
      await vi.waitFor(() => expect(messages).toContainEqual(expect.objectContaining({ type: 'auth-presence', kind: 'here' })));

      expect(auth.isAuthenticated()).toBe(false);
      expect(router.url).toBe('/auth/login?returnUrl=%2Fproducts%2F7');
      auth.login('rahul_ocean', 'Seller@123').subscribe();
      http.expectOne('/api/user/login').flush(answerFor(SELLER, sellerToken()));
      expect(auth.user()).toMatchObject({ id: '60', userType: 'SELLER' });
    });

    // CHANGED (new): a tab opened beside another starts signed out (the user's choice), so it can sign in to its own
    // account; only the first tab (after a restart, or once every tab was closed) resumes the browser's login.
    it('starts signed out while another tab of the app is open, and keeps the login resumable', async () => {
      document.cookie = `${SESSION_RESUME_COOKIE}=remember.; Path=/`;
      openAnsweringTab();
      await keeper.start();

      http.expectNone(REFRESH_URL);
      expect(auth.isAuthenticated()).toBe(false);
      expect(messages).toContainEqual(expect.objectContaining({ type: 'auth-presence', kind: 'ask' }));
      expect(auth.hasResumableLogin()).toBe(true);
    });

    it('asks the other tabs only when there is a login to resume', async () => {
      openAnsweringTab();
      await keeper.start();
      // A message this tab answers, to know whether it had asked before.
      otherTab?.postMessage({ type: 'auth-presence', source: 'other-tab', kind: 'ask' });
      await vi.waitFor(() => expect(messages).toContainEqual(expect.objectContaining({ kind: 'here' })));
      expect(messages).not.toContainEqual(expect.objectContaining({ kind: 'ask' }));
      http.expectNone(REFRESH_URL);
    });

    it('tells a starting tab that it is open, signed in or not', async () => {
      await keeper.start();
      const tab = openOtherTab();
      tab.postMessage({ type: 'auth-presence', source: 'other-tab', kind: 'ask' });
      await vi.waitFor(() => expect(messages).toHaveLength(1));
      expect(messages[0]).toEqual({ type: 'auth-presence', source: expect.any(String), kind: 'here' });
      expect((messages[0] as { source: string }).source).not.toBe('other-tab');

      auth.setSession(SELLER, sellerToken());
      tab.postMessage({ type: 'auth-presence', source: 'other-tab', kind: 'ask' });
      await vi.waitFor(() => expect(messages).toHaveLength(2));
      expect(messages[1]).toMatchObject({ type: 'auth-presence', kind: 'here' });
    });

    it('resumes when two tabs start together (neither answers while it asks itself)', async () => {
      document.cookie = `${SESSION_RESUME_COOKIE}=remember.; Path=/`;
      const tab = openOtherTab();
      const started = keeper.start();
      tab.postMessage({ type: 'auth-presence', source: 'other-tab', kind: 'ask' });

      (await resumeRefresh()).flush(answerFor(CUSTOMER, customerToken({ iat: 2 })));
      await started;
      expect(auth.user()).toMatchObject({ id: '3', userType: 'CUSTOMER' });
      expect(messages.filter((message) => (message as { kind?: string }).kind === 'here')).toEqual([]);
    });

    it("keeps this tab's own account when another tab signs in to another one", async () => {
      await keeper.start();
      auth.setSession(ADMIN, adminToken());
      const tab = openOtherTab();
      tab.postMessage({ type: 'auth-session', source: 'other-tab', event: { type: 'login', user: SELLER, token: sellerToken() } });
      tab.postMessage({ type: 'auth-session', source: 'other-tab', event: { type: 'logout', identity: '60||24||SELLER|1' } });
      // A message this tab handles, to know the two before it were delivered.
      tab.postMessage({
        type: 'auth-session', source: 'other-tab',
        event: { type: 'token', identity: auth.identity(), token: adminToken({ iat: 9 }) },
      });

      await vi.waitFor(() => expect(auth.token()).toBe(adminToken({ iat: 9 })));
      expect(auth.user()).toMatchObject({ id: '12', userType: 'ADMIN' });
    });

    it('signs out with a Logout in another tab of the same account, and leaves a signed-in page for Login', async () => {
      await keeper.start();
      await router.navigateByUrl('/products/5');
      auth.setSession(ADMIN, adminToken());
      vi.spyOn(router, 'url', 'get').mockReturnValue('/admin/dashboard');
      const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);

      openOtherTab().postMessage({ type: 'auth-session', source: 'other-tab', event: { type: 'logout', identity: auth.identity() } });

      await vi.waitFor(() => expect(auth.isAuthenticated()).toBe(false));
      expect(navigate).toHaveBeenCalledWith([APP_ROUTES.login], { queryParams: { returnUrl: '/admin/dashboard' } });
      expect(auth.takeSessionExpiredNotice()).toBe(false);
    });

    it('leaves a storefront page open, for a guest, after a Logout in another tab', async () => {
      await keeper.start();
      await router.navigateByUrl('/products/5');
      auth.setSession(CUSTOMER, customerToken());
      const navigate = vi.spyOn(router, 'navigate');

      openOtherTab().postMessage({ type: 'auth-session', source: 'other-tab', event: { type: 'logout', identity: auth.identity() } });

      await vi.waitFor(() => expect(auth.isAuthenticated()).toBe(false));
      expect(navigate).not.toHaveBeenCalled();
      expect(router.url).toBe('/products/5');
    });

    // CHANGED (new): three accounts in three tabs (Admin here, a Seller and a Customer elsewhere).
    it("leaves this tab's account alone when the other accounts' tabs renew or log out", async () => {
      await keeper.start();
      auth.setSession(ADMIN, adminToken());
      const tab = openOtherTab();
      const seller = '60|||24|SELLER|1';
      const customer = '3|1|||CUSTOMER|2';
      tab.postMessage({ type: 'auth-session', source: 'seller-tab', event: { type: 'token', identity: seller, token: sellerToken({ iat: 4 }) } });
      tab.postMessage({ type: 'auth-session', source: 'customer-tab', event: { type: 'logout', identity: customer } });
      tab.postMessage({ type: 'auth-session', source: 'seller-tab', event: { type: 'logout', identity: seller } });
      tab.postMessage({ type: 'auth-presence', source: 'customer-tab', kind: 'ask' });
      await vi.waitFor(() => expect(messages).toContainEqual(expect.objectContaining({ kind: 'here' })));

      expect(auth.user()).toMatchObject({ id: '12', userType: 'ADMIN' });
      expect(auth.token()).toBe(adminToken());
    });

    it('ignores anything else on the channel', async () => {
      await keeper.start();
      auth.setSession(CUSTOMER, customerToken());
      const tab = openOtherTab();
      tab.postMessage({ type: 'auth-session', source: 'other-tab', event: { type: 'login', user: { id: 3 }, token: 'x' } });
      tab.postMessage({ type: 'auth-session', source: 'other-tab', event: { type: 'unknown' } });
      tab.postMessage('logout');
      tab.postMessage({
        type: 'auth-session', source: 'other-tab',
        event: { type: 'token', identity: auth.identity(), token: customerToken({ iat: 5 }) },
      });

      await vi.waitFor(() => expect(auth.token()).toBe(customerToken({ iat: 5 })));
      expect(auth.user()).toMatchObject({ id: '3' });
    });
  });
});
