/**
 * A check the development servers (ng serve's proxy.conf.mjs, scripts/serve-milex.mjs) run on every request they pass
 * to the backend: a warning when the browser's Cookie header is larger than about 4 KB.
 *
 * Cookies of "localhost" are shared by every port and every app on this computer, and a browser sends all of them that
 * match the path. Node refuses requests whose headers are over 16 KB (HTTP 431), and other servers have lower limits, so
 * a growing Cookie header is worth knowing about before it breaks a login. The warning names the largest cookies and
 * their sizes, never their values.
 */

/** Cookie headers larger than this (bytes) are reported. */
export const COOKIE_HEADER_WARN_BYTES = 4096;
/** At most one warning per check in this time (ms), so a page's many requests do not flood the console. */
export const COOKIE_WARNING_INTERVAL_MS = 60_000;

/** Each cookie of a Cookie header as its name and size in bytes ("name=value"), largest first. */
export function cookieSizes(header = '') {
  return header
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((pair) => {
      const eq = pair.indexOf('=');
      return { name: eq === -1 ? pair : pair.slice(0, eq), bytes: Buffer.byteLength(pair) };
    })
    .sort((a, b) => b.bytes - a.bytes);
}

/**
 * A check for one server (`label` names it in the warning). Called with a Node request, it returns true when the
 * request's Cookie header is over COOKIE_HEADER_WARN_BYTES, and logs a warning about it (at most once per interval).
 */
export function createCookieHeaderCheck(label, warn = console.warn, now = Date.now) {
  let lastWarning = Number.NEGATIVE_INFINITY;
  return (req) => {
    const header = req.headers.cookie ?? '';
    const bytes = Buffer.byteLength(header);
    if (bytes <= COOKIE_HEADER_WARN_BYTES) return false;
    if (now() - lastWarning < COOKIE_WARNING_INTERVAL_MS) return true;
    lastWarning = now();
    const cookies = cookieSizes(header);
    const largest = cookies.slice(0, 5).map(({ name, bytes: size }) => `${name} (${size} B)`).join(', ');
    warn(
      `[${label}] ${req.method} ${req.url}: the Cookie header is ${bytes} bytes in ${cookies.length} cookies ` +
        `(warning above ${COOKIE_HEADER_WARN_BYTES}; requests over 16 KB are refused with HTTP 431). Largest: ${largest}. ` +
        'Cookies of localhost are shared by every port and app on this computer: delete the ones you do not need ' +
        '(DevTools > Application > Cookies > http://localhost:<port>).',
    );
    return true;
  };
}
