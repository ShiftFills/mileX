export const environment = {
  production: true,
  apiUrl: 'http://13.204.86.56:81/api',
  authApiUrl: 'http://13.204.86.56:81/api',
  // CHANGED (new): no dev proxy here, so no per-tab refresh cookie (see environment.development.ts). Per-tab logins in
  // production need the backend to return REFRESHTOKEN (AuthService uses it when present).
  authCookiePerTab: false,
  s3ApiUrl: 'http://13.204.86.56:81/api',
  uploadsBaseUrl: 'http://13.204.86.56:81',
};