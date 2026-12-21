// Tests for the development server scripts: npm run test:scripts (node --test).
// serve-milex.mjs runs as a child process against a small backend stand-in, over real HTTP.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { COOKIE_HEADER_WARN_BYTES, cookieSizes, createCookieHeaderCheck } from './cookie-header-check.mjs';

const SERVE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'serve-milex.mjs');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A free TCP port on this computer. */
async function freePort() {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** A backend stand-in: records each request and answers with it. */
async function startBackend() {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      requests.push({
        method: req.method,
        url: req.url,
        body,
        cookie: req.headers.cookie ?? null,
        authTabHeader: req.headers['x-milex-auth-tab'] ?? null,
      });
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Set-Cookie': 'refreshToken=rt-1; Path=/api/user; HttpOnly; SameSite=Lax',
      });
      res.end(JSON.stringify({ success: true, url: req.url }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { requests, origin: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

/** A build folder like test-build.bat's (test-server/milex/...). */
function buildFolder() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'serve-milex-'));
  fs.mkdirSync(path.join(root, 'milex'));
  fs.writeFileSync(path.join(root, 'milex', 'index.html'), '<!doctype html><title>MileX</title>');
  fs.writeFileSync(path.join(root, 'milex', 'main.js'), 'console.log(1)');
  return root;
}

/** Starts serve-milex.mjs; resolves once it listens (or exits). */
async function startServe(root, port, apiTarget) {
  const child = spawn(process.execPath, [SERVE, root, String(port)], {
    env: { ...process.env, MILEX_API_TARGET: apiTarget },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  const exited = new Promise((resolve) => child.once('exit', resolve));
  for (let i = 0; i < 100 && !output.includes('MileX build:') && child.exitCode === null; i++) await sleep(50);
  return { child, exited, output: () => output, stop: () => child.kill() };
}

/** One raw HTTP request (Node's fetch would refuse a 20 KB header itself). */
function request(port, { method = 'GET', path: url = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: url, headers }, (res) => {
      let text = '';
      res.on('data', (chunk) => (text += chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('cookieSizes lists each cookie\'s name and size, largest first, without values', () => {
  assert.deepEqual(cookieSizes('a=1; refreshToken=abcdef; ; b'), [
    { name: 'refreshToken', bytes: 19 },
    { name: 'a', bytes: 3 },
    { name: 'b', bytes: 1 },
  ]);
});

test('the Cookie header check warns above about 4 KB, at most once a minute, naming cookies but never values', () => {
  const warnings = [];
  let clock = 0;
  const check = createCookieHeaderCheck('test', (message) => warnings.push(message), () => clock);
  const small = { method: 'POST', url: '/api/user/login', headers: { cookie: `refreshToken=${'r'.repeat(300)}` } };
  const big = { ...small, headers: { cookie: `other_app=${'x'.repeat(COOKIE_HEADER_WARN_BYTES)}; refreshToken=secret-value` } };

  assert.equal(check(small), false);
  assert.equal(check(big), true);
  assert.equal(check(big), true);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /\[test\] POST \/api\/user\/login: the Cookie header is \d+ bytes in 2 cookies/);
  assert.match(warnings[0], /other_app \(\d+ B\), refreshToken \(25 B\)/);
  assert.doesNotMatch(warnings[0], /secret-value|xxxx/);

  clock += 60_000;
  check(big);
  assert.equal(warnings.length, 2);
});

test('serve-milex passes a login to the backend once (no loop), with only the backend\'s cookie', async (t) => {
  const backend = await startBackend();
  const port = await freePort();
  const serve = await startServe(buildFolder(), port, backend.origin);
  t.after(() => { serve.stop(); backend.close(); });

  const login = await request(port, {
    method: 'POST', path: '/api/user/login',
    headers: { 'Content-Type': 'application/json', Cookie: 'other_app=1; refreshToken=rt-0; milex_resume=session.' },
    body: '{"USER_NAME":"a","PASSWORD":"b"}',
  });

  assert.equal(login.status, 200);
  assert.deepEqual(backend.requests, [
    {
      method: 'POST', url: '/api/user/login', body: '{"USER_NAME":"a","PASSWORD":"b"}',
      cookie: 'refreshToken=rt-0', authTabHeader: null,
    },
  ]);
  assert.deepEqual(login.headers['set-cookie'], ['refreshToken=rt-1; Path=/api/user; HttpOnly; SameSite=Lax']);

  // A request with no backend cookie reaches it with no Cookie header at all.
  await request(port, { method: 'POST', path: '/api/user/refresh', headers: { Cookie: 'other_app=1' } });
  assert.equal(backend.requests[1].cookie, null);
});

test('serve-milex isolates refresh cookies by tab for login, refresh, and logout', async (t) => {
  const backend = await startBackend();
  const port = await freePort();
  const serve = await startServe(buildFolder(), port, backend.origin);
  t.after(() => { serve.stop(); backend.close(); });

  const tabA = 'customerTab0001';
  const tabB = 'customerTab0002';
  const loginA = await request(port, {
    method: 'POST',
    path: '/api/user/login',
    headers: { 'X-Milex-Auth-Tab': tabA, Cookie: 'other_app=1; refreshToken=legacy' },
    body: '{}',
  });
  const loginB = await request(port, {
    method: 'POST',
    path: '/api/user/login',
    headers: { 'X-Milex-Auth-Tab': tabB, Cookie: 'other_app=1; refreshToken=legacy' },
    body: '{}',
  });

  assert.equal(backend.requests[0].cookie, null, 'unscoped refresh cookies are not forwarded');
  assert.equal(backend.requests[1].cookie, null, 'a second tab cannot use an unscoped refresh cookie');
  assert.equal(backend.requests[0].authTabHeader, null, 'the tab identifier is consumed by the local proxy');
  assert.equal(backend.requests[1].authTabHeader, null);
  assert.match(loginA.headers['set-cookie'][0], new RegExp(`^refreshToken__tab_${tabA}=`));
  assert.match(loginB.headers['set-cookie'][0], new RegExp(`^refreshToken__tab_${tabB}=`));

  const bothTabCookies =
    `refreshToken__tab_${tabA}=refresh-a; refreshToken__tab_${tabB}=refresh-b; refreshToken=legacy; other_app=1`;
  await request(port, {
    method: 'POST',
    path: '/api/user/refresh',
    headers: { 'X-Milex-Auth-Tab': tabA, Cookie: bothTabCookies },
    body: '{}',
  });
  await request(port, {
    method: 'POST',
    path: '/api/user/refresh',
    headers: { 'X-Milex-Auth-Tab': tabB, Cookie: bothTabCookies },
    body: '{}',
  });
  const logoutA = await request(port, {
    method: 'POST',
    path: '/api/user/logout',
    headers: { 'X-Milex-Auth-Tab': tabA, Cookie: bothTabCookies },
    body: '{}',
  });

  assert.equal(backend.requests[2].cookie, 'refreshToken=refresh-a');
  assert.equal(backend.requests[3].cookie, 'refreshToken=refresh-b');
  assert.equal(backend.requests[4].cookie, 'refreshToken=refresh-a');
  assert.match(logoutA.headers['set-cookie'][0], new RegExp(`^refreshToken__tab_${tabA}=`));
  assert.match((await request(port, {
    method: 'POST',
    path: '/api/user/refresh',
    headers: { 'X-Milex-Auth-Tab': tabB, Cookie: bothTabCookies },
    body: '{}',
  })).headers['set-cookie'][0], new RegExp(`^refreshToken__tab_${tabB}=`));
});

test('serve-milex serves the build, the app for page paths, and 404 for a missing file', async (t) => {
  const backend = await startBackend();
  const port = await freePort();
  const serve = await startServe(buildFolder(), port, backend.origin);
  t.after(() => { serve.stop(); backend.close(); });

  assert.match((await request(port, { path: '/milex/' })).text, /<title>MileX<\/title>/);
  assert.match((await request(port, { path: '/milex/admin/sizes' })).text, /<title>MileX<\/title>/);
  assert.equal((await request(port, { path: '/milex/main.js' })).text, 'console.log(1)');
  assert.equal((await request(port, { path: '/milex/missing.js' })).status, 404);
  assert.equal((await request(port, { path: '/' })).headers.location, '/milex/');
  assert.equal((await request(port, { method: 'POST', path: '/milex/' })).status, 405);
  assert.equal(backend.requests.length, 0, 'nothing but /api and /uploads goes to the backend');
});

test('serve-milex refuses to start with itself as the backend, and stops a loop through another name', async (t) => {
  const port = await freePort();
  const self = await startServe(buildFolder(), port, `http://localhost:${port}/milex/index.html?`);
  assert.equal(await self.exited, 1);
  assert.match(self.output(), /is this server itself/);

  // A backend address that leads back here under another name: the second pass is turned away (508).
  const loopPort = await freePort();
  const loop = await startServe(buildFolder(), loopPort, `http://127.0.0.2:${loopPort}`);
  t.after(() => loop.stop());
  const answer = await request(loopPort, { method: 'POST', path: '/api/user/login', body: '{}' });
  assert.equal(answer.status, 508);
});

test('serve-milex warns about a Cookie header over 4 KB, and explains a 431 for one over 16 KB', async (t) => {
  const backend = await startBackend();
  const port = await freePort();
  const serve = await startServe(buildFolder(), port, backend.origin);
  t.after(() => { serve.stop(); backend.close(); });

  const big = await request(port, {
    method: 'POST', path: '/api/user/login', headers: { Cookie: `other_app=${'x'.repeat(5000)}; refreshToken=rt-0` }, body: '{}',
  });
  assert.equal(big.status, 200);
  await sleep(100);
  assert.match(serve.output(), /\[serve-milex\] POST \/api\/user\/login: the Cookie header is \d+ bytes in 2 cookies/);
  assert.match(serve.output(), /other_app \(5010 B\)/);

  const huge = await request(port, { method: 'POST', path: '/api/user/login', headers: { Cookie: `x=${'y'.repeat(20_000)}` } });
  assert.equal(huge.status, 431);
  await sleep(100);
  assert.match(serve.output(), /refused a request with more than \d+ bytes of headers \(HTTP 431\)/);
  assert.equal(backend.requests.length, 1);
});
