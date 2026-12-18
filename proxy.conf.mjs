/**
 * Development proxy for `ng serve` (angular.json → serve → options.proxyConfig).
 *
 * CHANGED: JavaScript (was proxy.conf.json, same four routes and targets) for per-tab logins. The backend keeps ONE
 * HttpOnly refresh cookie per browser and every login replaces it, while each tab of the app keeps its own login. So an
 * Admin tab and a Seller tab of one browser could not both renew their access token. Here each login is named by its
 * account (the X-Milex-Auth-Tab header AuthService sends on user/login and user/refresh: a key of the user name, the
 * same in every tab of one account, so those tabs share one cookie as before):
 *  - the cookies a user/** answer sets are renamed for that key (`refreshToken` → `refreshToken__tab_<key>`);
 *  - a user/** request sends the backend only that key's cookies, under their own names (another account's never go).
 * A request without the header is passed on as it was.
 * Production builds talk to the backend directly and are not affected; per-account refresh cookies there need the
 * backend to do what this proxy does (and allow the header in CORS), then `authCookiePerTab: true` in environment.ts.
 * The refresh token never reaches JavaScript either way.
 *
 * MILEX_API_TARGET overrides the backend (e.g. a local mock); the default is the dev server.
 *
 * CHANGED: every proxied request's Cookie header is checked: over about 4 KB the console says so, with the largest
 * cookies (scripts/cookie-header-check.mjs). Cookies of localhost are shared by every port and app on this computer.
 */
import { createCookieHeaderCheck } from './scripts/cookie-header-check.mjs';

const target = process.env['MILEX_API_TARGET'] || 'http://13.204.86.56:81';
const checkCookieHeader = createCookieHeaderCheck('ng serve proxy');

/** Vite proxy `configure` hook: the Cookie header check (above) for every request a route passes on. */
function cookieHeaderCheck(proxy) {
  proxy.on('proxyReq', (_proxyReq, req) => checkCookieHeader(req));
}

/** AUTH_TAB_HEADER (src/app/core/config/api.config.ts), as Node sees it. */
export const AUTH_TAB_HEADER = 'x-milex-auth-tab';
const TAB_MARKER = '__tab_';
/** AuthService sends 16 hex characters; anything else is ignored (it becomes part of a cookie name). */
const TAB_ID = /^[A-Za-z0-9]{8,64}$/;

/** The login key a request names, or undefined. */
export function authTabId(req) {
  const value = req.headers[AUTH_TAB_HEADER];
  const id = Array.isArray(value) ? value[0] : value;
  return typeof id === 'string' && TAB_ID.test(id) ? id : undefined;
}

/** Set-Cookie values from the backend, renamed for one login key (attributes such as Path, Max-Age, HttpOnly kept). */
export function tabResponseCookies(setCookies, tabId) {
  return setCookies.map((cookie) => {
    const eq = cookie.indexOf('=');
    if (eq <= 0) return cookie;
    const name = cookie.slice(0, eq).trim();
    if (name.includes(TAB_MARKER)) return cookie;
    return `${name}${TAB_MARKER}${tabId}${cookie.slice(eq)}`;
  });
}

/**
 * The Cookie header the backend gets for one login key: that key's cookies under their own names, then the browser's
 * shared cookies it has no own copy of (a login from before this change), never another key's.
 */
export function tabRequestCookies(cookieHeader, tabId) {
  const own = new Map();
  const shared = [];
  for (const part of cookieHeader.split(';')) {
    const pair = part.trim();
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const name = eq === -1 ? pair : pair.slice(0, eq);
    const marker = name.lastIndexOf(TAB_MARKER);
    if (marker === -1) shared.push({ name, pair });
    else if (name.slice(marker + TAB_MARKER.length) === tabId) {
      own.set(name.slice(0, marker), eq === -1 ? '' : pair.slice(eq + 1));
    }
  }
  return [
    ...[...own].map(([name, value]) => `${name}=${value}`),
    ...shared.filter(({ name }) => !own.has(name)).map(({ pair }) => pair),
  ].join('; ');
}

/** Vite proxy `configure` hook for user/**: a refresh cookie per account (see above). */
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
