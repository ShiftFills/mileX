import { BACKEND_API_URL, sameSiteAuthApiUrl, usesPerTabAuthCookieProxy } from './auth-api-url';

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
  apiUrl: 'https://api.mymilex.com/api',
  // CHANGED: on the page's own site (was always 'http://13.204.86.56:81/api'; see sameSiteAuthApiUrl).
  authApiUrl: typeof location === 'undefined' ? BACKEND_API_URL : sameSiteAuthApiUrl(location.hostname),
  // The local production-build server isolates refresh cookies by X-Milex-Auth-Tab. The live backend must implement
  // the same contract before this is enabled there.
  authCookiePerTab: typeof location !== 'undefined' && usesPerTabAuthCookieProxy(location.hostname),
  /**
   * How long the backend keeps a refresh token valid, in days (its setting; 7 on 2026-12-17). Only bounds the
   * "Remember me" resume cookie (REMEMBERED_LOGIN_DAYS): never set it longer than the backend's.
   */
  // CHANGED (new): was the constant REMEMBERED_LOGIN_DAYS = 7 in auth.service.ts.
  refreshTokenDays: 7,
  s3ApiUrl: 'https://api.mymilex.com/api',
  uploadsBaseUrl: 'https://api.mymilex.com',
};
