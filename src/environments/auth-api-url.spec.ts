import {
  BACKEND_API_URL, LIVE_SITE_AUTH_API_URL, SAME_ORIGIN_AUTH_API_URL, sameSiteAuthApiUrl, usesPerTabAuthCookieProxy,
} from './auth-api-url';

// CHANGED (new): login and token refresh always go to the page's own site, so the backend's SameSite=Lax refresh
// cookie is kept and sent (a cross-site one was dropped: every refresh answered 401 "Refresh token is missing").
describe('sameSiteAuthApiUrl', () => {
  it('signs the live site in through mymilex.com, the same server under the page\'s own name', () => {
    expect(sameSiteAuthApiUrl('mymilex.com')).toBe(LIVE_SITE_AUTH_API_URL);
    expect(sameSiteAuthApiUrl('www.mymilex.com')).toBe(LIVE_SITE_AUTH_API_URL);
    expect(sameSiteAuthApiUrl('MyMilex.com')).toBe(LIVE_SITE_AUTH_API_URL);
    expect(LIVE_SITE_AUTH_API_URL).toBe('http://mymilex.com:81/api');
  });

  it('signs a build served from this computer (test-build.bat, localhost:8081) in through its own origin', () => {
    for (const host of ['localhost', '127.0.0.1', '[::1]']) {
      expect(sameSiteAuthApiUrl(host)).toBe(SAME_ORIGIN_AUTH_API_URL);
      expect(usesPerTabAuthCookieProxy(host)).toBe(true);
    }
    expect(SAME_ORIGIN_AUTH_API_URL).toBe('/api');
  });

  it('keeps the backend\'s own address for a page served from it, and for any other host', () => {
    expect(sameSiteAuthApiUrl('13.204.86.56')).toBe(BACKEND_API_URL);
    expect(sameSiteAuthApiUrl('notmymilex.com')).toBe(BACKEND_API_URL);
    expect(sameSiteAuthApiUrl('')).toBe(BACKEND_API_URL);
    expect(usesPerTabAuthCookieProxy('mymilex.com')).toBe(false);
    expect(BACKEND_API_URL).toBe('http://13.204.86.56:81/api');
  });
});
