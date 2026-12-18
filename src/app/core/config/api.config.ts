import { InjectionToken, inject } from '@angular/core';
import { environment } from '@env/environment';

/** Base URL of the backend API. Override per-environment or in tests via DI. */
export const API_BASE_URL = new InjectionToken<string>('API_BASE_URL', {
  providedIn: 'root',
  factory: () => environment.apiUrl,
});

/** Base URL for login and refresh so development can proxy the HttpOnly cookie same-origin. */
export const AUTH_API_BASE_URL = new InjectionToken<string>('AUTH_API_BASE_URL', {
  providedIn: 'root',
  factory: () => environment.authApiUrl ?? inject(API_BASE_URL),
});

/**
 * Request header that names this tab's login for `user/login`, `user/refresh` and `user/logout` (AuthService): a key of
 * its account (authLoginKey: 16 hex characters from the user name, not a secret), the same in every tab of that
 * account. The auth API keeps the HttpOnly refresh cookie apart per account with it (`refreshToken__tab_<key>`), so an
 * Admin tab, a Seller tab and a Customer tab of one browser each renew their own session, while tabs of one account
 * share a cookie as before. Node sees it in lower case.
 */
// CHANGED (new)
export const AUTH_TAB_HEADER = 'X-Milex-Auth-Tab';

/**
 * True when the auth API keeps a refresh cookie per account named by AUTH_TAB_HEADER: today only the development proxy
 * (ng serve with proxy.conf.mjs). AuthService sends the header only then. For production, set
 * `environment.authCookiePerTab` once the backend does the same as that proxy and allows the header in CORS
 * (Access-Control-Allow-Headers); until then production has one refresh cookie per browser.
 */
// CHANGED: no longer limited to a same-origin auth URL (AuthService), so production can turn it on with the backend.
// CHANGED (new)
export const AUTH_TAB_COOKIES = new InjectionToken<boolean>('AUTH_TAB_COOKIES', {
  providedIn: 'root',
  factory: () => environment.authCookiePerTab === true,
});

/**
 * Base URL of the AWS S3 file API (`s3/upload`, `s3/images/...`), used only by S3ImageService. Every other API keeps
 * API_BASE_URL. In development both are "/api" and the dev-server proxy sends "/api/s3/**" to the S3 server.
 * S3 requests get no Authorization header (the S3 API needs none, and the access token is not sent to another
 * server; see authInterceptor).
 */
// CHANGED (new)
export const S3_API_BASE_URL = new InjectionToken<string>('S3_API_BASE_URL', {
  providedIn: 'root',
  factory: () => environment.s3ApiUrl,
});
