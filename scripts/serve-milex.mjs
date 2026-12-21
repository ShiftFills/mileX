/**
 * Serves the production build (test-build.bat, `npm run serve:milex`) at http://localhost:8081/milex/, the way the app
 * needs it:
 *  - /milex/**  the build's files. A GET for a page path that is no file gets the app's index.html (an asset that is
 *               missing stays a 404). The app uses hash routing, so this only matters for old path links.
 *  - /api/**, /uploads/**  passed on to the backend (MILEX_API_TARGET, default http://13.204.86.56:81). On localhost the
 *               app signs in, renews its token and logs out through this origin (src/environments/auth-api-url.ts), so
 *               the backend's SameSite=Lax refresh cookie belongs to the page's site and is kept.
 *  - nothing else is passed on, and never to this server itself. The command this replaces,
 *    `http-server test-server -p 8081 --proxy "http://localhost:8081/milex/index.html?"`, passed every request it had
 *    no file for to itself: a login POST went round about 900 times, each pass putting "/milex/index.html?" in front of
 *    the URL, until Node refused the 16 KB request line with HTTP 431 ("Login failed (HTTP 431)").
 *
 * user/** refresh cookies are isolated per tab; only the backend's own cookie goes upstream. Other cookies of localhost
 * (shared by other apps on this computer) are never sent. A Cookie header over 4 KB is reported.
 *
 * usage: node scripts/serve-milex.mjs [directory=test-server] [port=8081]
 */
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { createCookieHeaderCheck } from './cookie-header-check.mjs';
import { AUTH_TAB_HEADER, authTabId, tabRequestCookies, tabResponseCookies } from './tab-refresh-cookies.mjs';

const root = path.resolve(process.argv[2] ?? 'test-server');
const port = Number(process.argv[3] ?? process.env.PORT ?? 8081);
const target = new URL(process.env.MILEX_API_TARGET || 'http://13.204.86.56:81');
const BASE = '/milex/';
const PROXIED_PATHS = ['/api/', '/uploads/'];
/** The cookies the backend reads (user/refresh and user/logout read only refreshToken). */
const BACKEND_COOKIES = new Set(['refreshToken']);
/** Marks a request this server passed on; one that comes back with it is a loop (508). */
const HOP_HEADER = 'x-milex-serve-hop';
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1', '0.0.0.0', '[::]']);
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.mp4': 'video/mp4',
};

if (!['http:', 'https:'].includes(target.protocol)) {
  console.error(`MILEX_API_TARGET must be an http(s) URL of the backend, not ${target.href}`);
  process.exit(1);
}
const targetPort = Number(target.port || (target.protocol === 'https:' ? 443 : 80));
if (LOOPBACK_HOSTS.has(target.hostname) && targetPort === port) {
  console.error(`MILEX_API_TARGET (${target.origin}) is this server itself: every /api request would go round in a loop.`);
  process.exit(1);
}
if (!fs.existsSync(path.join(root, 'milex', 'index.html'))) {
  console.error(`No build in ${path.join(root, 'milex')}: run test-build.bat (or npm run build:milex and copy it there).`);
  process.exit(1);
}

const checkCookieHeader = createCookieHeaderCheck('serve-milex');

/** The Cookie header for the backend: only its own cookies, or undefined when there are none. */
function backendCookieHeader(header = '') {
  const kept = header
    .split(';')
    .map((part) => part.trim())
    .filter((pair) => BACKEND_COOKIES.has(pair.slice(0, pair.indexOf('=') === -1 ? pair.length : pair.indexOf('='))));
  return kept.length ? kept.join('; ') : undefined;
}

function sendText(res, status, text, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(text);
}

/** Passes the request on with only backend cookies, restoring the calling tab's refresh cookie for user/**. */
function forward(req, res) {
  const headers = { ...req.headers, host: target.host, [HOP_HEADER]: '1' };
  const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
  const authTabRequest = pathname.startsWith('/api/user/');
  const tabId = authTabRequest ? authTabId(req) : undefined;
  if (authTabRequest) delete headers[AUTH_TAB_HEADER];
  const cookies = tabId ? tabRequestCookies(req.headers.cookie ?? '', tabId) : req.headers.cookie;
  const cookie = backendCookieHeader(cookies);
  if (cookie) headers.cookie = cookie;
  else delete headers.cookie;
  const client = target.protocol === 'https:' ? https : http;
  const upstream = client.request(
    { hostname: target.hostname, port: targetPort, method: req.method, path: req.url, headers },
    (answer) => {
      const responseHeaders = { ...answer.headers };
      if (tabId && responseHeaders['set-cookie']) {
        responseHeaders['set-cookie'] = tabResponseCookies(responseHeaders['set-cookie'], tabId);
      }
      res.writeHead(answer.statusCode ?? 502, answer.statusMessage, responseHeaders);
      answer.pipe(res);
    },
  );
  upstream.on('error', (error) => {
    if (res.headersSent) return void res.destroy();
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ success: false, message: `The backend ${target.origin} could not be reached (${error.code ?? error.message}).` }));
  });
  req.pipe(upstream);
}

/** A file of the build; a page path under /milex/ that is no file gets the app's index.html. */
function serveFile(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
  let file = path.resolve(root, `.${pathname}`);
  if (file !== root && !file.startsWith(root + path.sep)) return sendText(res, 403, 'Forbidden');
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) {
    if (!pathname.startsWith(BASE) || path.extname(pathname)) return sendText(res, 404, 'Not Found');
    file = path.join(root, 'milex', 'index.html');
  }
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': fs.statSync(file).size,
    'Cache-Control': 'no-store',
  });
  if (req.method === 'HEAD') return void res.end();
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer((req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
  } catch {
    return sendText(res, 400, 'Bad Request');
  }
  if (req.headers[HOP_HEADER]) return sendText(res, 508, 'Loop Detected: MILEX_API_TARGET leads back to this server.');
  if (PROXIED_PATHS.some((prefix) => pathname.startsWith(prefix))) {
    checkCookieHeader(req);
    return forward(req, res);
  }
  if (pathname === '/' || pathname === '/milex') return sendText(res, 302, '', { Location: BASE });
  serveFile(req, res, pathname);
});

// Node answers requests whose headers are over its limit (16 KB) with 431 before they reach the handler above.
server.on('clientError', (error, socket) => {
  if (error.code === 'HPE_HEADER_OVERFLOW' && socket.writable) {
    console.warn(
      `[serve-milex] refused a request with more than ${http.maxHeaderSize} bytes of headers (HTTP 431). ` +
        'On localhost this is usually the Cookie header: every app on this computer shares the cookies of localhost ' +
        '(DevTools > Application > Cookies > http://localhost:' + port + ').',
    );
    socket.end('HTTP/1.1 431 Request Header Fields Too Large\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    return;
  }
  socket.destroy();
});
server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${port} is in use: stop the server running there first.` : error);
  process.exit(1);
});
server.listen(port, () => {
  console.log(`MileX build: http://localhost:${port}${BASE}`);
  console.log(`  ${PROXIED_PATHS.join('** and ')}** -> ${target.origin} (only the ${[...BACKEND_COOKIES].join(', ')} cookie)`);
});
