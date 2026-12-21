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
 * Random tab ID sent on `user/login`, `user/refresh` and `user/logout` where the backend supports per-tab HttpOnly
 * refresh-cookie namespaces. The ID is not a credential. Node sees this header in lower case.
 */
// CHANGED (new)
export const AUTH_TAB_HEADER = 'X-Milex-Auth-Tab';

/**
 * True when the auth API keeps a refresh cookie per tab named by AUTH_TAB_HEADER: the development proxy and local
 * production-build server do this. AuthService sends the header only then. For live production, set
 * `environment.authCookiePerTab` once the backend does the same as that proxy and allows the header in CORS
 * (Access-Control-Allow-Headers); until then production has one refresh cookie per browser, so independent refresh
 * sessions cannot be guaranteed there.
 */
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
