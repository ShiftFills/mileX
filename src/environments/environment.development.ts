export const environment = {
  production: false,
  // The backend allows localhost:4200 CORS. Bypass the Angular dev proxy for normal API calls because the proxy
  // returns 502 for authenticated multipart PUT requests; auth uses the same-origin proxy so its HttpOnly cookie
  // can be stored and sent reliably.
  apiUrl: 'https://api.mymilex.com/api',
  authApiUrl: '/api',
  // CHANGED (new): ng serve's proxy (proxy.conf.mjs) keeps the backend's one refresh cookie apart per account, so each
  // tab keeps its own login (an Admin tab and a Seller tab renew independently). Needs authApiUrl to stay "/api".
  authCookiePerTab: true,
  // CHANGED (new): the backend's refresh-token lifetime in days (see environment.ts).
  refreshTokenDays: 7,
  // CHANGED (new): AWS S3 file API (upload, image URL, list, delete), reached through the dev-server proxy. That
  // server sends no CORS headers, so the browser cannot call it directly from the app's origin.
  // CHANGED: "/api" (was "/s3-api"), so the upload is "/api/s3/upload". proxy.conf.mjs sends "/api/s3/**" to the
  // S3 server's own IP (that route is listed before "/api/**"); every other "/api" request still goes to the main backend.
  s3ApiUrl: '/api',
   uploadsBaseUrl: '',
};
