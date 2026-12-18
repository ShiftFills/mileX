import { BACKEND_API_URL, sameSiteAuthApiUrl } from './auth-api-url';

/**
 * Where login, token refresh and logout go (AUTH_API_BASE_URL): always on the page's own site, so the browser keeps
 * the backend's HttpOnly refresh cookie (SameSite=Lax). See sameSiteAuthApiUrl.
 *
 * CHANGED (new): http://13.204.86.56:81 is another site than http://mymilex.com: the cookie the login set was dropped,
 * every token refresh failed with "Refresh token is missing", and the session ended ("Your session expired") as soon
 * as the access token expired. A page served from mymilex.com signs in through http://mymilex.com:81.
 * CHANGED: a page served from localhost (test-build.bat, http://localhost:8081) signs in through its own origin
 * ("/api", passed on to the backend by that server); it used to go to the IP, another site, with the same 401.
 */
export const environment = {
  production: true,
  apiUrl: 'http://13.204.86.56:81/api',
  // CHANGED: on the page's own site (was always 'http://13.204.86.56:81/api'; see sameSiteAuthApiUrl).
  authApiUrl: typeof location === 'undefined' ? BACKEND_API_URL : sameSiteAuthApiUrl(location.hostname),
  // CHANGED (new): no dev proxy here, so one refresh cookie per browser (see AUTH_TAB_COOKIES). Set true once the
  // backend names its refresh cookie per X-Milex-Auth-Tab on user/login, user/refresh and user/logout, as proxy.conf.mjs
  // does, and allows that header in CORS: then different accounts in different tabs each keep renewing.
  authCookiePerTab: false,
  /**
   * How long the backend keeps a refresh token valid, in days (its setting; 7 on 2026-12-17). Only bounds the
   * "Remember me" resume cookie (REMEMBERED_LOGIN_DAYS): never set it longer than the backend's.
   */
  // CHANGED (new): was the constant REMEMBERED_LOGIN_DAYS = 7 in auth.service.ts.
  refreshTokenDays: 7,
  s3ApiUrl: 'http://13.204.86.56:81/api',
  uploadsBaseUrl: 'http://13.204.86.56:81',
};
