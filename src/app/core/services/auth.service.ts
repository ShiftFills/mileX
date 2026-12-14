import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, finalize, map, shareReplay, throwError } from 'rxjs';
import { User } from '@shared/models';
import { API_ENDPOINTS } from '../constants/api-endpoints';
import { STORAGE_KEYS } from '../constants/storage-keys';
import { AUTH_API_BASE_URL, AUTH_TAB_COOKIES, AUTH_TAB_HEADER } from '../config/api.config';
import { ApiService } from './api.service';
import { StorageService } from './storage.service';

export interface LoginPayload {
  USER_NAME: string;
  USER_PASSWORD: string;
}

interface LoginResult {
  user: User;
  token: string;
  message: string;
  /** The refresh token, when the backend returns it in the JSON (REFRESHTOKEN); otherwise only its HttpOnly cookie. */
  // CHANGED (new)
  refreshToken?: string;
}

/** What else a login gives this tab's session besides the user and access token (see setSession). */
// CHANGED (new)
export interface SessionCredentials {
  /** The key of this tab's login for the development proxy's refresh cookie (AUTH_TAB_HEADER; see authLoginKey). */
  tabId?: string;
  /** The refresh token from the login JSON, sent back in the user/refresh body. */
  refreshToken?: string;
}

/**
 * The key that names a login's refresh cookie in the development proxy: 16 hex characters from the user name (trimmed,
 * any case). It is the same in every tab of one account, so those tabs share one cookie, as they did before: a login or
 * a renewal in one of them never leaves another holding an older refresh token that the backend no longer accepts.
 * Another account gets another key, so an Admin tab and a Seller tab each keep their own.
 */
// CHANGED (new): was a random ID per login, which let two tabs of one account invalidate each other's refresh token.
function authLoginKey(userName: string | undefined): string | undefined {
  const name = userName?.trim().toLowerCase();
  if (!name) return undefined;
  // Two 32-bit FNV-1a hashes: a short, stable name for a cookie (not a secret).
  let first = 0x811c9dc5;
  let second = 0x050c5d1f;
  for (let i = 0; i < name.length; i++) {
    const code = name.charCodeAt(i);
    first = Math.imul(first ^ code, 0x01000193);
    second = Math.imul(second ^ code, 0x01000193) ^ (second >>> 15);
  }
  return [first, second].map((hash) => (hash >>> 0).toString(16).padStart(8, '0')).join('');
}

export interface CustomerRegistrationPayload {
  FIRST_NAME: string;
  LAST_NAME: string;
  EMAIL: string;
  MOBILE_NUMBER: string;
  USER_NAME: string;
  USER_PASSWORD: string;
  CONFIRM_PASSWORD: string;
  CREATED_BY?: number;
}

/**
 * JWT claim names for each ID. The access token is the single source of these values.
 * Role-specific IDs deliberately have no 'id' / 'sub' fallback: a missing CUSTOMER_ID,
 * SELLER_ID or ADMIN_ID claim stays undefined and never becomes the USER_ID.
 */
const USER_ID_CLAIMS = ['USER_ID', 'user_id', 'userId', 'id', 'sub'] as const;
const CUSTOMER_ID_CLAIMS = ['CUSTOMER_ID', 'customer_id', 'customerId'] as const;
const SELLER_ID_CLAIMS = ['SELLER_ID', 'seller_id', 'sellerId'] as const;
const ADMIN_ID_CLAIMS = ['ADMIN_ID', 'admin_id', 'adminId'] as const;

/** Login response fields that are compared with the matching access-token claim. */
const LOGIN_BODY_ID_CHECKS = [
  { field: 'USER_ID', claims: USER_ID_CLAIMS },
  { field: 'CUSTOMER_ID', claims: CUSTOMER_ID_CLAIMS },
  { field: 'SELLER_ID', claims: SELLER_ID_CLAIMS },
  { field: 'ADMIN_ID', claims: ADMIN_ID_CLAIMS },
] as const;

/** Browser storage that belongs to one signed-in person and must never reach the next account. */
const USER_DATA_KEYS = [
  STORAGE_KEYS.cart,
  STORAGE_KEYS.wishlist,
  STORAGE_KEYS.addresses,
  STORAGE_KEYS.selectedAddress,
  // CHANGED (new): a Buy Now waiting for sign-in is never carried on by the next account.
  STORAGE_KEYS.buyNow,
  // CHANGED (new): a guest's cart is kept when they sign in (it is moved into their cart), never for another account.
  STORAGE_KEYS.guestCart,
] as const;

/**
 * Kept at sign-out: CartService keeps the customer's cart on this device as guest rows (STORAGE_KEYS.guestCart), so it
 * is still there after a reload and goes back into their cart when they sign in again. Cleared only when another
 * account signs in (setSession).
 */
// CHANGED (new): logout no longer empties the cart.
const KEPT_AT_SIGN_OUT: ReadonlySet<string> = new Set([STORAGE_KEYS.cart, STORAGE_KEYS.guestCart]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function responseMessage(response: Record<string, unknown>): string | undefined {
  const message = response['MESSAGE'] ?? response['message'];
  if (typeof message === 'string' && message.trim()) return message.trim();
  const error = response['error'] ?? response['ERROR'];
  if (typeof error === 'string' && error.trim()) return error.trim();
  const errors = response['errors'] ?? response['ERRORS'];
  const messages = Array.isArray(errors)
    ? errors.filter((entry): entry is string => typeof entry === 'string' && !!entry.trim())
    : isRecord(errors)
      ? Object.values(errors)
          .flatMap((value) => Array.isArray(value) ? value : [value])
          .filter((entry): entry is string => typeof entry === 'string' && !!entry.trim())
      : [];
  return messages.length ? messages.join(' ') : undefined;
}

function requiredText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** A positive whole number, or undefined for null, missing, zero, negative or non-numeric values. */
function positiveInteger(value: unknown): number | undefined {
  if (typeof value !== 'number' && typeof value !== 'string') return undefined;
  if (typeof value === 'string' && !value.trim()) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function claimsFromToken(token: string | null): Record<string, unknown> | undefined {
  if (!token) return undefined;
  const payload = token.split('.')[1];
  if (!payload) return undefined;

  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const decoded = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='));
    const bytes = Uint8Array.from(decoded, (character) => character.charCodeAt(0));
    const claims: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return isRecord(claims) ? claims : undefined;
  } catch {
    return undefined;
  }
}

function idFromClaims(
  claims: Record<string, unknown> | undefined,

  
  keys: readonly string[],
): number | undefined {
  if (!claims) return undefined;
  for (const key of keys) {
    const id = positiveInteger(claims[key]);
    if (id !== undefined) return id;
  }
  return undefined;
}

function hasRole(userType: string | undefined, role: string): boolean {
  return userType?.trim().toUpperCase() === role;
}

/**
 * A token refresh answered for another account than this tab's session. The backend keeps ONE HttpOnly refresh cookie
 * per browser and every Login replaces it, while each tab keeps its own session (sessionStorage): after someone signs
 * in to another account on another tab or window of this browser, this tab's refresh returns that account. The tab's
 * session is kept (never switched to the other account) and cannot be renewed until the user signs in again.
 */
// CHANGED (new)
export class SessionAccountMismatchError extends Error {
  constructor(readonly otherUserName: string | undefined) {
    super('The refreshed access token does not match the signed-in session.');
    this.name = 'SessionAccountMismatchError';
  }
}

/** Why this tab's session cannot be renewed (see SessionAccountMismatchError). */
// CHANGED (new)
export interface SessionRenewalBlock {
  /** USER_NAME of the account the browser's refresh cookie now belongs to, when the refresh response gave one. */
  otherUserName?: string;
}

/**
 * When the login response body and the access token both carry the same ID, they must agree.
 * A disagreement rejects the login instead of silently trusting one of them.
 */
function assertBodyMatchesToken(
  data: Record<string, unknown>,
  claims: Record<string, unknown> | undefined,
): void {
  for (const { field, claims: keys } of LOGIN_BODY_ID_CHECKS) {
    const bodyId = positiveInteger(data[field]);
    const tokenId = idFromClaims(claims, keys);
    if (bodyId !== undefined && tokenId !== undefined && bodyId !== tokenId) {
      throw new Error(
        `Login was rejected: the ${field} in the response does not match the access token.`,
      );
    }
  }
}

function mapLoginResponse(response: unknown): LoginResult {
  if (!isRecord(response)) {
    throw new Error('The login API returned an invalid response.');
  }

  const status = response['status'] ?? response['STATUS'];
  const success = response['success'] ?? response['SUCCESS'];
  const message = responseMessage(response);
  const normalizedStatus =
    typeof status === 'string' ? status.trim().toUpperCase() : undefined;
  const hasSuccessfulStatus =
    normalizedStatus !== undefined && ['SUCCESS', 'OK', '200', '201'].includes(normalizedStatus);
  const hasSuccessFlag =
    success === true ||
    success === 1 ||
    (typeof success === 'string' &&
      ['TRUE', '1', 'SUCCESS'].includes(success.trim().toUpperCase()));
  if (
    (status !== undefined && status !== null && !hasSuccessfulStatus) ||
    success === false ||
    success === 0 ||
    (success !== undefined && !hasSuccessFlag) ||
    (!hasSuccessfulStatus && !hasSuccessFlag)
  ) {
    throw new Error(message ?? 'Login failed. Check your username and password.');
  }

  const responseData = response['data'] ?? response['DATA'];
  if (responseData !== undefined && responseData !== null && !isRecord(responseData)) {
    throw new Error('The login API returned incomplete user details.');
  }
  const data = isRecord(responseData) ? responseData : response;

  const userName = requiredText(data['USER_NAME']);
  const userType = requiredText(data['USER_TYPE']);
  const userTypeId = positiveInteger(data['USER_TYPE_ID']);
  const token = requiredText(data['ACCESSTOKEN']);
  const claims = token ? claimsFromToken(token) : undefined;
  const userId = idFromClaims(claims, USER_ID_CLAIMS);
  if (!userId || !userName || !userType || !userTypeId || !token) {
    throw new Error('The login API returned incomplete user details or access token.');
  }
  assertBodyMatchesToken(data, claims);
  // CHANGED (new): not sent by the backend yet (it uses an HttpOnly cookie); used when it is, so each tab renews its own login.
  const refreshToken = requiredText(
    data['REFRESHTOKEN'] ?? data['REFRESH_TOKEN'] ?? data['refreshToken'] ?? data['refresh_token'],
  );

  return {
    user: {
      id: String(userId),
      email: '',
      firstName: userName,
      lastName: '',
      userName,
      userType,
      userTypeId,
    },
    token,
    message: message ?? 'Login successful.',
    ...(refreshToken ? { refreshToken } : {}),
  };
}

function validateRegistrationResponse(response: unknown): string {
  if (!isRecord(response)) {
    if (typeof response === 'string' && /^(FAILURE|FAILED|ERROR)\b/i.test(response.trim())) {
      throw new Error(response.trim());
    }
    return typeof response === 'string' && response.trim()
      ? response.trim()
      : 'Your account was created successfully.';
  }

  const status = response['STATUS'] ?? response['status'];
  const normalizedStatus =
    typeof status === 'string' || typeof status === 'number'
      ? String(status).trim().toUpperCase()
      : undefined;
  const message = responseMessage(response);
  if (
    (status !== undefined &&
      status !== null &&
      !['SUCCESS', 'OK', '200', '201'].includes(normalizedStatus ?? '')) ||
    response['SUCCESS'] === false ||
    response['success'] === false ||
    response['ERROR'] === true ||
    (typeof response['error'] === 'string' && response['error'].trim() !== '')
  ) {
    throw new Error(message ?? 'Registration could not be completed.');
  }
  return message ?? 'Your account was created successfully.';
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly storage = inject(StorageService);
  private readonly api = inject(ApiService);
  private readonly authApiBaseUrl = inject(AUTH_API_BASE_URL);
  /** Per-tab refresh cookies through the development proxy (only to a same-origin auth URL; see AUTH_TAB_COOKIES). */
  // CHANGED (new)
  private readonly tabCookies = inject(AUTH_TAB_COOKIES) && this.authApiBaseUrl.startsWith('/') &&
    !this.authApiBaseUrl.startsWith('//');

  private readonly _user = signal<User | null>(this.storage.getSession<User>(STORAGE_KEYS.user));
  private readonly _token = signal<string | null>(
    this.storage.getSession<string>(STORAGE_KEYS.accessToken),
  );
  /** The access token's claims, decoded once per token. The single source of every ID below. */
  private readonly claims = computed(() => claimsFromToken(this._token()));

  readonly user = this._user.asReadonly();
  readonly token = this._token.asReadonly();
  readonly userType = computed(() => this._user()?.userType?.trim() || undefined);
  readonly userTypeId = computed(() => this._user()?.userTypeId);
  /** USER_ID: the actual user. Use it for audit fields such as CREATED_BY and UPDATED_BY. */
  readonly userId = computed(() => idFromClaims(this.claims(), USER_ID_CLAIMS));
  /** CUSTOMER_ID: only for CUSTOMER sessions. Undefined when missing; never falls back to USER_ID. */
  readonly customerId = computed(() =>
    hasRole(this.userType(), 'CUSTOMER') ? idFromClaims(this.claims(), CUSTOMER_ID_CLAIMS) : undefined,
  );
  /** SELLER_ID: only for SELLER sessions. Undefined for a seller who has no seller record yet. */
  readonly sellerId = computed(() =>
    hasRole(this.userType(), 'SELLER') ? idFromClaims(this.claims(), SELLER_ID_CLAIMS) : undefined,
  );
  /** ADMIN_ID: only for ADMIN sessions. */
  readonly adminId = computed(() =>
    hasRole(this.userType(), 'ADMIN') ? idFromClaims(this.claims(), ADMIN_ID_CLAIMS) : undefined,
  );
  readonly isAuthenticated = computed(() => !!this._token() && !!this._user());
  /** The refresh in progress; every request that failed with 401 meanwhile waits for this one. */
  private refreshRequest: Observable<string> | null = null;
  /** Changes only on login / sign-out, so an old refresh cannot affect a newer session. */
  private sessionGeneration = 0;
  /**
   * Set while this tab's session cannot be renewed because the browser's refresh cookie belongs to another account
   * (SessionAccountMismatchError). The tab stays signed in; the app shows a "Sign in again" prompt. Cleared by a
   * successful refresh, a login, a sign-out or dismissRenewalNotice.
   */
  // CHANGED (new)
  private readonly _renewalBlocked = signal<SessionRenewalBlock | null>(null);
  readonly renewalBlocked = this._renewalBlocked.asReadonly();

  sessionVersion(): number {
    return this.sessionGeneration;
  }

  login(userName: string, password: string): Observable<string> {
    const payload: LoginPayload = {
      USER_NAME: userName.trim(),
      USER_PASSWORD: password,
    };
    if (!payload.USER_NAME || !payload.USER_PASSWORD) {
      throw new RangeError('Username and password are required.');
    }

    // CHANGED (new): the login names its account (dev proxy), so another account's login never replaces its refresh cookie.
    const tabId = this.tabCookies ? authLoginKey(payload.USER_NAME) : undefined;
    return this.api
      // CHANGED: withCredentials so the browser keeps the HttpOnly refresh-token cookie the login sets
      // (needed when the API is on another origin; same-origin requests store it either way).
      .post<unknown>(API_ENDPOINTS.user.login, payload, {
        baseUrl: this.authApiBaseUrl,
        withCredentials: true,
        ...(tabId ? { headers: { [AUTH_TAB_HEADER]: tabId } } : {}),
      })
      .pipe(
        map(mapLoginResponse),
        map((result) => {
          this.setSession(result.user, result.token, { tabId, refreshToken: result.refreshToken });
          return result.message;
        }),
      );
  }

  /**
   * Gets a new access token for the signed-in user: `POST user/refresh` with no body. The backend reads
   * the HttpOnly `refreshToken` cookie set at login (the app never sees or stores it). The response has
   * the login fields; only its ACCESSTOKEN is used, so the signed-in user and role stay as they are.
   *
   * CHANGED: each tab renews its own login. In development the request names this tab's account (AUTH_TAB_HEADER), so
   * the proxy sends only that account's refresh cookie. When the login gave a refresh token in its JSON, it is sent as
   * `{ REFRESHTOKEN }` (and a new one in the answer replaces it); without one the body stays empty, as before.
   *
   * Callers share one request while it runs. Errors (and nothing is stored) when there is no session,
   * the refresh session is invalid or expired, the response has no valid token, or the token belongs to
   * another user (or the session changed, e.g. logout, while the request was running).
   */
  // CHANGED (new): used by the error interceptor when an API request returns 401.
  refreshAccessToken(): Observable<string> {
    if (this.refreshRequest) return this.refreshRequest;
    const userId = this.userId();
    const sessionToken = this.token();
    const sessionVersion = this.sessionVersion();
    const user = this._user();
    const currentClaims = claimsFromToken(sessionToken);
    if (!this.isAuthenticated() || userId === undefined || !sessionToken || !user) {
      return throwError(() => new Error('There is no signed-in session to refresh.'));
    }
    const customerId = idFromClaims(currentClaims, CUSTOMER_ID_CLAIMS);
    const sellerId = idFromClaims(currentClaims, SELLER_ID_CLAIMS);
    const adminId = idFromClaims(currentClaims, ADMIN_ID_CLAIMS);

    // CHANGED (new): this tab's login key (dev proxy) and refresh token (when the backend sends one).
    // A tab signed in before the per-tab proxy has no stored key: its user name gives the same one a login would.
    const tabId = this.tabCookies
      ? this.storage.getSession<string>(STORAGE_KEYS.authTab) ?? authLoginKey(user.userName)
      : undefined;
    const storedRefreshToken = this.storage.getSession<string>(STORAGE_KEYS.refreshToken) ?? undefined;

    this.refreshRequest = this.api
      .post<unknown>(API_ENDPOINTS.user.refresh, storedRefreshToken ? { REFRESHTOKEN: storedRefreshToken } : null, {
        baseUrl: this.authApiBaseUrl,
        withCredentials: true,
        ...(tabId ? { headers: { [AUTH_TAB_HEADER]: tabId } } : {}),
      })
      .pipe(
        // The refresh response has the same fields as the login response, so it is checked the same way.
        map(mapLoginResponse),
        map(({ token, user: refreshedUser, refreshToken }) => {
          const refreshedClaims = claimsFromToken(token);
          const currentUser = this._user();
          // This tab's session changed while the request ran (sign-out, or another login in this tab): nothing is stored.
          if (
            this.sessionVersion() !== sessionVersion || this.token() !== sessionToken || this.userId() !== userId ||
            !currentUser || currentUser.id !== user.id ||
            currentUser.userType?.trim().toUpperCase() !== user.userType?.trim().toUpperCase() ||
            currentUser.userTypeId !== user.userTypeId
          ) {
            throw new Error('The refreshed access token does not match the signed-in session.');
          }
          // CHANGED: the token is for another account (the browser's refresh cookie belongs to it): the session is kept,
          // nothing is stored, and the app is told so it can ask the user to sign in again.
          if (
            idFromClaims(refreshedClaims, USER_ID_CLAIMS) !== userId ||
            idFromClaims(refreshedClaims, CUSTOMER_ID_CLAIMS) !== customerId ||
            idFromClaims(refreshedClaims, SELLER_ID_CLAIMS) !== sellerId ||
            idFromClaims(refreshedClaims, ADMIN_ID_CLAIMS) !== adminId ||
            refreshedUser.id !== user.id ||
            refreshedUser.userType?.trim().toUpperCase() !== user.userType?.trim().toUpperCase() ||
            refreshedUser.userTypeId !== user.userTypeId
          ) {
            const otherUserName = refreshedUser.userName?.trim() || undefined;
            this._renewalBlocked.set(otherUserName ? { otherUserName } : {});
            throw new SessionAccountMismatchError(otherUserName);
          }
          this._renewalBlocked.set(null);
          this._token.set(token);
          this.storage.setSession(STORAGE_KEYS.accessToken, token);
          // CHANGED (new): a rotated refresh token replaces the stored one.
          if (refreshToken) this.storage.setSession(STORAGE_KEYS.refreshToken, refreshToken);
          return token;
        }),
        finalize(() => (this.refreshRequest = null)),
        shareReplay({ bufferSize: 1, refCount: false }),
      );
    return this.refreshRequest;
  }

  registerCustomer(payload: CustomerRegistrationPayload): Observable<string> {
    return this.api
      .post<unknown>(API_ENDPOINTS.customerRegistration.insert, payload)
      .pipe(map(validateRegistrationResponse));
  }

  getErrorMessage(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      const body = error.error;
      if (isRecord(body)) {
        const message = responseMessage(body);
        if (message) return message;
      } else if (typeof body === 'string' && body.trim()) {
        return body.trim();
      }
      return error.status
        ? `Registration failed (HTTP ${error.status}).`
        : 'Registration failed. Check your connection and try again.';
    }
    return error instanceof Error ? error.message : 'Registration failed. Please try again.';
  }

  getLoginErrorMessage(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      const body = error.error;
      if (isRecord(body)) {
        const message = responseMessage(body);
        if (message) return message;
      } else if (typeof body === 'string' && body.trim()) {
        return body.trim();
      }
      return error.status
        ? `Login failed (HTTP ${error.status}).`
        : 'Login failed. Check your connection and try again.';
    }
    return error instanceof Error ? error.message : 'Login failed. Please try again.';
  }

  // CHANGED: `credentials`, this login's cookie key and refresh token (each tab keeps its own; a session set without them
  // has none, so an older login's are dropped).
  setSession(user: User, token: string, credentials: SessionCredentials = {}): void {
    // A different user or customer account is signing in: drop the previous account's personal data.
    const previousUserId = this.userId();
    const previousCustomerId = this.customerId();
    const nextUserId = idFromClaims(claimsFromToken(token), USER_ID_CLAIMS);
    const nextCustomerId = idFromClaims(claimsFromToken(token), CUSTOMER_ID_CLAIMS);
    if (
      (previousUserId !== undefined && previousUserId !== nextUserId) ||
      (previousCustomerId !== undefined && previousCustomerId !== nextCustomerId)
    ) {
      this.clearUserData();
    }

    this.sessionGeneration++;
    // CHANGED (new): a new login sets the browser's refresh cookie to this account.
    this._renewalBlocked.set(null);
    this._user.set(user);
    this._token.set(token);
    this.storage.setSession(STORAGE_KEYS.user, user);
    this.storage.setSession(STORAGE_KEYS.accessToken, token);
    // CHANGED (new)
    this.storeSessionValue(STORAGE_KEYS.authTab, credentials.tabId);
    this.storeSessionValue(STORAGE_KEYS.refreshToken, credentials.refreshToken);
  }

  /** Hides the "Sign in again" prompt; it shows again when the next refresh is answered for another account. */
  // CHANGED (new)
  dismissRenewalNotice(): void {
    this._renewalBlocked.set(null);
  }

  // CHANGED: the cart stays on this device (KEPT_AT_SIGN_OUT).
  clearSession(): void {
    this.sessionGeneration++;
    this._renewalBlocked.set(null);
    this._user.set(null);
    this._token.set(null);
    this.storage.removeSession(STORAGE_KEYS.user);
    this.storage.removeSession(STORAGE_KEYS.accessToken);
    // CHANGED (new): this tab's login key and refresh token go with the session.
    this.storage.removeSession(STORAGE_KEYS.authTab);
    this.storage.removeSession(STORAGE_KEYS.refreshToken);
    this.clearUserData(KEPT_AT_SIGN_OUT);
  }

  // CHANGED (new)
  private storeSessionValue(key: string, value: string | undefined): void {
    if (value) this.storage.setSession(key, value);
    else this.storage.removeSession(key);
  }

  // CHANGED: `keep` (keys left as they are).
  private clearUserData(keep: ReadonlySet<string> = new Set()): void {
    for (const key of USER_DATA_KEYS) {
      if (!keep.has(key)) this.storage.remove(key);
    }
  }
}
