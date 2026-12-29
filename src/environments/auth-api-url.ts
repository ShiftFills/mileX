/** The backend's address (apiUrl in environment.ts). */
export const BACKEND_API_URL = 'https://api.mymilex.com/api';
/** The same backend under the live site's name: mymilex.com resolves to 13.204.86.56, and the API answers on port 81. */
export const LIVE_SITE_AUTH_API_URL = 'https://api.mymilex.com/api';

// https://api.mymilex.com/api
/**
 * The page's own origin: the server that serves the page passes /api on to the backend. ng serve does this in
 * development (proxy.conf.mjs); test-build.bat does it for the production build (scripts/serve-milex.mjs).
 */
export const SAME_ORIGIN_AUTH_API_URL = '/api';

/** Hosts that only this computer reaches: a production build served here is test-build.bat's (http://localhost:8081). */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/**
 * Where login, token refresh and logout go (environment.authApiUrl → AUTH_API_BASE_URL) for a page served from `host`.
 *
 * The backend keeps the login's refresh token in an HttpOnly cookie: `refreshToken`, Path=/api/user, SameSite=Lax, no
 * Secure. A browser stores and sends that cookie only when the auth API is on the page's own site; from another site
 * the cookie the login sets is dropped. Then every `user/refresh` answers 401 `{"success":false,"message":"Refresh
 * token is missing"}`, and the session ends (Login, with the page as returnUrl) as soon as the access token expires.
 * SameSite=None would not help: it needs Secure, which a cookie from a plain-http API cannot have.
 *
 * So the auth API is always on the page's site:
 * - mymilex.com or a subdomain (the live site): LIVE_SITE_AUTH_API_URL, the same server under the page's own name;
 * - localhost, 127.0.0.1 or [::1] (test-build.bat, http://localhost:8081): SAME_ORIGIN_AUTH_API_URL, which that server
 *   passes on to the backend, as ng serve's proxy does in development;
 * - anything else (the page served from the backend's IP itself): BACKEND_API_URL, already the page's site.
 *
 * Every other API call keeps apiUrl: it is authenticated by the access token and needs no cookie.
 */
// CHANGED (new): was environment.ts's sameSiteAuthApiUrl(), which sent a page on localhost to the backend's IP, another
// site: the production build served by test-build.bat (http://localhost:8081) never kept its refresh cookie, and every
// token refresh there answered 401 "Refresh token is missing".
export function sameSiteAuthApiUrl(host: string): string {
  const name = host.trim().toLowerCase();
  if (name === 'mymilex.com' || name.endsWith('.mymilex.com')) return LIVE_SITE_AUTH_API_URL;
  if (LOOPBACK_HOSTS.has(name)) return SAME_ORIGIN_AUTH_API_URL;
  return BACKEND_API_URL;
}

/** True when localhost serves auth through the app's per-tab cookie proxy. */
export function usesPerTabAuthCookieProxy(host: string): boolean {
  return sameSiteAuthApiUrl(host) === SAME_ORIGIN_AUTH_API_URL;
}
