/**
 * Development proxy for `ng serve` (angular.json → serve → options.proxyConfig).
 *
 * Development-only per-tab refresh cookies. Each tab sends a random X-Milex-Auth-Tab ID on user/login, user/refresh and
 * user/logout:
 *  - cookies set by user/** are renamed for that tab (`refreshToken` → `refreshToken__tab_<id>`);
 *  - a user/** request restores only that tab's namespaced cookie under its original name.
 * Unscoped legacy refresh cookies are never used as a fallback, as they may belong to another tab.
 * A request without the header is passed on as it was.
 * Production deployments talk to the backend directly and need it to do what these local proxies do (and allow the
 * header in CORS) before per-tab refresh cookies can be enabled there. Local production builds use serve-milex.mjs.
 * The refresh token never reaches JavaScript either way.
 *
 * MILEX_API_TARGET overrides the backend (e.g. a local mock); the default is the dev server.
 *
 * CHANGED: every proxied request's Cookie header is checked: over about 4 KB the console says so, with the largest
 * cookies (scripts/cookie-header-check.mjs). Cookies of localhost are shared by every port and app on this computer.
 */
import { createCookieHeaderCheck } from './scripts/cookie-header-check.mjs';
import { AUTH_TAB_HEADER, authTabId, tabRequestCookies, tabResponseCookies } from './scripts/tab-refresh-cookies.mjs';
export { AUTH_TAB_HEADER, authTabId, tabRequestCookies, tabResponseCookies } from './scripts/tab-refresh-cookies.mjs';

const target = process.env['MILEX_API_TARGET'] || 'https://api.mymilex.com';
const checkCookieHeader = createCookieHeaderCheck('ng serve proxy');

/** Vite proxy `configure` hook: the Cookie header check (above) for every request a route passes on. */
function cookieHeaderCheck(proxy) {
  proxy.on('proxyReq', (_proxyReq, req) => checkCookieHeader(req));
}

/** Vite proxy `configure` hook for user/**: a refresh cookie per tab (see above). */
function perTabRefreshCookies(proxy) {
  cookieHeaderCheck(proxy);
  proxy.on('proxyReq', (proxyReq, req) => {
    const tabId = authTabId(req);
    if (!tabId) return;
    proxyReq.removeHeader(AUTH_TAB_HEADER);
    const cookie = req.headers.cookie;
    if (!cookie) return;
    const scoped = tabRequestCookies(cookie, tabId);
    if (scoped) proxyReq.setHeader('cookie', scoped);
    else proxyReq.removeHeader('cookie');
  });
  proxy.on('proxyRes', (proxyRes, req) => {
    const tabId = authTabId(req);
    const setCookies = proxyRes.headers['set-cookie'];
    if (tabId && setCookies?.length) proxyRes.headers['set-cookie'] = tabResponseCookies(setCookies, tabId);
  });
}

export default {
  '/api/user/**': {
    target,
    secure: false,
    changeOrigin: true,
    cookieDomainRewrite: '',
    configure: perTabRefreshCookies,
  },
  '/api/s3/**': {
    target,
    secure: false,
    changeOrigin: true,
    configure: cookieHeaderCheck,
  },
  '/api/**': {
    target,
    secure: false,
    changeOrigin: true,
    configure: cookieHeaderCheck,
  },
  '/uploads/**': {
    target,
    secure: false,
    changeOrigin: true,
    configure: cookieHeaderCheck,
  },
};
