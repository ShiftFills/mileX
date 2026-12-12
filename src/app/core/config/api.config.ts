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
 * Request header that names this tab's login for `user/login` and `user/refresh` (AuthService): a key of its account,
 * the same in every tab of that account. The development proxy (proxy.conf.mjs) keeps the backend's refresh cookie
 * apart per account with it, so an Admin tab and a Seller tab of one browser each renew their own session, while tabs
 * of one account share a cookie as before. Node sees it in lower case.
 */
// CHANGED (new)
export const AUTH_TAB_HEADER = 'X-Milex-Auth-Tab';

/**
 * True when the auth requests go through the development proxy that keeps a refresh cookie per tab (ng serve with
 * proxy.conf.mjs). AuthService sends AUTH_TAB_HEADER only then, and only to a same-origin (relative) auth URL, so a
 * production build or a direct cross-origin backend never gets the header.
 */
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
