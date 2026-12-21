/** Header sent by the app when the auth server can isolate refresh cookies per browser tab. */
export const AUTH_TAB_HEADER = 'x-milex-auth-tab';
const TAB_MARKER = '__tab_';
const TAB_ID = /^[A-Za-z0-9]{8,64}$/;

/** The valid tab ID on an incoming Node request, or undefined. */
export function authTabId(req) {
  const value = req.headers[AUTH_TAB_HEADER];
  const id = Array.isArray(value) ? value[0] : value;
  return typeof id === 'string' && TAB_ID.test(id) ? id : undefined;
}

/** Namespaces backend cookies for one tab while preserving their attributes. */
export function tabResponseCookies(setCookies, tabId) {
  return setCookies.map((cookie) => {
    const eq = cookie.indexOf('=');
    if (eq <= 0) return cookie;
    const name = cookie.slice(0, eq).trim();
    if (name.includes(TAB_MARKER)) return cookie;
    return `${name}${TAB_MARKER}${tabId}${cookie.slice(eq)}`;
  });
}

/** Selects one tab's namespaced cookies and restores their backend names. */
export function tabRequestCookies(cookieHeader, tabId) {
  const own = new Map();
  const shared = [];
  for (const part of cookieHeader.split(';')) {
    const pair = part.trim();
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const name = eq === -1 ? pair : pair.slice(0, eq);
    const marker = name.lastIndexOf(TAB_MARKER);
    if (marker === -1) {
      if (!/refresh.?token/i.test(name)) shared.push({ name, pair });
      continue;
    }
    if (name.slice(marker + TAB_MARKER.length) === tabId) {
      own.set(name.slice(0, marker), eq === -1 ? '' : pair.slice(eq + 1));
    }
  }
  return [
    ...[...own].map(([name, value]) => `${name}=${value}`),
    ...shared.filter(({ name }) => !own.has(name)).map(({ pair }) => pair),
  ].join('; ');
}
