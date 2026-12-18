import { DOCUMENT } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import {
  Observable, Subject, catchError, defer, finalize, first, firstValueFrom, from, map, of, shareReplay, switchMap,
  throwError, timer,
} from 'rxjs';
import { User } from '@shared/models';
import { environment } from '@env/environment';
import { API_ENDPOINTS } from '../constants/api-endpoints';
import { STORAGE_KEYS } from '../constants/storage-keys';
import { AUTH_API_BASE_URL, AUTH_TAB_COOKIES, AUTH_TAB_HEADER } from '../config/api.config';
import { ApiService } from './api.service';
import { StorageService } from './storage.service';

export interface LoginPayload {
  USER_NAME: string;
  USER_PASSWORD: string;
  /**
   * Sent (true) only when "Remember me on this device" is ticked: the backend is to make the refresh cookie persistent
   * (Max-Age) for it, and a browser-session cookie (no Max-Age / Expires) when it is missing.
   */
  // CHANGED (new)
  REMEMBER_ME?: true;
}

/**
 * The cookie that tells this browser's tabs that a login may be resumed from the backend's HttpOnly refresh cookie
 * (AuthService.restoreSession). Set at login, removed at Logout and when the refresh session is rejected. "Remember me"
 * gives it the lifetime it asks the backend to give the refresh cookie: ticked → REMEMBERED_LOGIN_DAYS (renewed at each
 * token refresh), so the login is resumed after the browser is closed and opened again; not ticked → a browser-session
 * cookie, gone when the browser closes, so a restart never resumes that login even if the refresh cookie outlived it.
 * It holds no secret: "remember." or "session.", then the login's key for the development proxy (AUTH_TAB_HEADER).
 */
// CHANGED (new)
export const SESSION_RESUME_COOKIE = 'milex_resume';
/**
 * The backend's refresh-token lifetime (environment.refreshTokenDays: 7 days). The backend alone decides whether a
 * refresh session is still valid; this only keeps the resume cookie from promising more. Renewed at each successful
 * refresh, it never ends before the backend's own expiry, whether that is counted from the login (fixed) or from the
 * last refresh (sliding).
 */
// CHANGED: 7 (was 30, set before the backend's policy was known), so a remembered login is no longer tried for 23 days
// after its refresh token has expired.
// CHANGED: read from the environment (was the constant 7 here).
export const REMEMBERED_LOGIN_DAYS = environment.refreshTokenDays;

/** Several tabs renew one after another (Web Locks, where the browser offers them: https and localhost). */
const REFRESH_LOCK = 'milex.auth.refresh';
/**
 * Without Web Locks (plain http, as the live site is served) a lease in localStorage (STORAGE_KEYS.refreshLease) does
 * that job. It lapses after this long, so a tab closed during its refresh never blocks the others for longer.
 */
// CHANGED (new)
export const REFRESH_LEASE_MS = 15_000;
/** How often a tab waiting for another tab's refresh looks at the lease again. */
// CHANGED (new)
export const REFRESH_LEASE_POLL_MS = 100;

/** Who holds the refresh lease (one refresh of one tab), and until when. */
// CHANGED (new)
interface RefreshLease {
  owner: string;
  until: number;
}

/** A random lease owner (crypto.randomUUID needs a secure context, which plain http is not). */
// CHANGED (new)
function newLeaseOwner(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}
/** The login key the development proxy accepts (proxy.conf.mjs TAB_ID). */
const LOGIN_KEY = /^[A-Za-z0-9]{8,64}$/;

/** What the resume cookie says (SESSION_RESUME_COOKIE). */
interface ResumeMarker {
  remember: boolean;
  tabId?: string;
}

/**
 * What this tab's AuthService did. A login is for this tab's own services (WishlistService); every tab keeps its own
 * login, so no other tab takes it over. A renewed access token and a Logout also reach the app's other tabs
 * (SessionKeeperService posts them on a BroadcastChannel), where only tabs of the same account act on them: those share
 * that account's refresh cookie, so they use the new token instead of renewing again, and sign out with it.
 * `identity` is AuthService.identity.
 */
// CHANGED (new)
// CHANGED: no refresh token in the events (none is kept in JavaScript any more); a login no longer reaches other tabs.
export type AuthSessionEvent =
  | { type: 'login'; user: User; token: string }
  | { type: 'token'; identity: string; token: string }
  | { type: 'logout'; identity: string };

/**
 * True only when the backend definitely rejected the refresh session: HTTP 401 / 403 (the backend answers
 * "Refresh token is missing" or "Invalid or expired refresh token"), or a message that says the refresh token or
 * session is expired, invalid, revoked or rejected. Network and server errors, malformed responses and a refresh
 * answered for another account are not: they leave the session as it is.
 */
// CHANGED: moved here from the error interceptor (where it was isInvalidRefreshSession, unchanged), so the session
// check at start-up and on return to a tab (SessionKeeperService) and restoreSession use it too.
export function isRefreshSessionRejected(error: unknown): boolean {
  if (error instanceof HttpErrorResponse && (error.status === 401 || error.status === 403)) return true;

  const message = error instanceof HttpErrorResponse
    ? (() => {
        const body = error.error;
        if (typeof body === 'string') return body;
        if (typeof body === 'object' && body !== null) {
          const record = body as Record<string, unknown>;
          const value = record['MESSAGE'] ?? record['message'] ?? record['ERROR'] ?? record['error'];
          return typeof value === 'string' ? value : '';
        }
        return '';
      })()
    : error instanceof Error ? error.message : '';

  return /(?:refresh[\s_-]*token|session).*(?:expired|invalid|revoked|rejected)|(?:expired|invalid|revoked|rejected).*(?:refresh[\s_-]*token|session)/i
    .test(message);
}

// CHANGED: no refreshToken. The refresh token stays in its HttpOnly cookie: a token in the JSON is never read or kept,
// so script on the page (an XSS) cannot take a 7-day credential away. Each tab's own cookie comes from AUTH_TAB_HEADER.
interface LoginResult {
  user: User;
  token: string;
  message: string;
}

/** What else a login gives this tab's session besides the user and access token (see setSession). */
// CHANGED (new)
// CHANGED: no refreshToken (see LoginResult).
export interface SessionCredentials {
  /** The key of this tab's login for its refresh cookie (AUTH_TAB_HEADER; see authLoginKey). */
  tabId?: string;
}

/**
 * The key that names a login's refresh cookie (AUTH_TAB_HEADER): 16 hex characters from the user name (trimmed, any
 * case). It is the same in every tab of one account, so those tabs share one cookie, as they did before: a login or
 * a renewal in one of them never leaves another holding an older refresh token that the backend no longer accepts.
 * Another account gets another key, so a Customer tab, a Seller tab and an Admin tab each keep their own.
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
 * One account and role, as tabs compare them (AuthSessionEvent): USER_ID and the role IDs from the token, the role from
 * the user. Undefined without a user or a USER_ID claim.
 */
// CHANGED (new)
function identityOf(user: User | null, claims: Record<string, unknown> | undefined): string | undefined {
  const userId = idFromClaims(claims, USER_ID_CLAIMS);
  if (!user || userId === undefined) return undefined;
  return [
    userId,
    idFromClaims(claims, CUSTOMER_ID_CLAIMS) ?? '',
    idFromClaims(claims, SELLER_ID_CLAIMS) ?? '',
    idFromClaims(claims, ADMIN_ID_CLAIMS) ?? '',
    user.userType?.trim().toUpperCase() ?? '',
    user.userTypeId ?? '',
  ].join('|');
}

/** The token's `exp` claim in milliseconds, or undefined when it has none. */
// CHANGED (new)
function expiresAt(claims: Record<string, unknown> | undefined): number | undefined {
  const exp = claims?.['exp'];
  const seconds = typeof exp === 'number' ? exp : typeof exp === 'string' && exp.trim() ? Number(exp) : NaN;
  return Number.isFinite(seconds) ? seconds * 1000 : undefined;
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
  // CHANGED: a refresh token in the JSON (REFRESHTOKEN) is no longer read: it stays in the backend's HttpOnly cookie.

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
  // CHANGED (new): the resume cookie (SESSION_RESUME_COOKIE).
  private readonly document = inject(DOCUMENT);
  private readonly authApiBaseUrl = inject(AUTH_API_BASE_URL);
  /**
   * The auth API keeps one refresh cookie per account, chosen by AUTH_TAB_HEADER (see AUTH_TAB_COOKIES): ng serve's
   * proxy today, the backend once it does the same.
   */
  // CHANGED (new): no longer limited to a same-origin auth URL, so production can turn it on with the backend.
  private readonly tabCookies = inject(AUTH_TAB_COOKIES);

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
  /** This session's account and role, as the app's tabs compare them (see AuthSessionEvent); null for a guest. */
  // CHANGED (new)
  readonly identity = computed(() => identityOf(this._user(), this.claims()) ?? null);
  // CHANGED (new): what this tab did, for the other tabs (SessionKeeperService).
  private readonly events = new Subject<AuthSessionEvent>();
  readonly sessionEvents: Observable<AuthSessionEvent> = this.events.asObservable();
  /** The resume in progress (restoreSession), shared by its callers. */
  // CHANGED (new)
  private restoreRequest: Observable<boolean> | null = null;
  /** Set by expireSession, read once by Login (takeSessionExpiredNotice). */
  // CHANGED (new): Login no longer trusts a `sessionExpired` URL parameter, which a reload, Back or a saved link kept.
  private expiredNotice = false;

  sessionVersion(): number {
    return this.sessionGeneration;
  }

  /**
   * True when the access token's `exp` claim says it has expired, or will within `marginMs`. A token without `exp` is
   * never taken as expired here (the API's 401 still starts a refresh). False without a session.
   */
  // CHANGED (new): the session check at start-up and on return to a tab renews such a token before pages use it.
  accessTokenExpiresWithin(marginMs = 0): boolean {
    const expiry = expiresAt(this.claims());
    return expiry !== undefined && expiry - marginMs <= Date.now();
  }

  // CHANGED: `rememberMe`, the "Remember me on this device" checkbox (it was not used): it is sent to the backend
  // (REMEMBER_ME, which decides the refresh cookie's lifetime) and gives the resume cookie the same lifetime.
  login(userName: string, password: string, rememberMe = false): Observable<string> {
    const payload: LoginPayload = {
      USER_NAME: userName.trim(),
      USER_PASSWORD: password,
      ...(rememberMe ? { REMEMBER_ME: true as const } : {}),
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
          this.setSession(result.user, result.token, { tabId });
          // CHANGED (new): this login may be resumed by the first tab opened when no other is (SessionKeeperService),
          // and after a browser restart only when remembered.
          this.writeResumeMarker({ remember: rememberMe, tabId });
          this.events.next({ type: 'login', user: result.user, token: result.token });
          return result.message;
        }),
      );
  }

  /**
   * Gets a new access token for the signed-in user: `POST user/refresh` with no body. The backend reads
   * the HttpOnly `refreshToken` cookie set at login (the app never sees or stores it). The response has
   * the login fields; only its ACCESSTOKEN is used, so the signed-in user and role stay as they are.
   *
   * CHANGED: each tab renews its own login. Where the auth API keeps a refresh cookie per account (AUTH_TAB_COOKIES:
   * ng serve's proxy today), the request names this tab's account (AUTH_TAB_HEADER), so only that account's cookie is
   * used. The body stays empty: the refresh token is never in JavaScript.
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

    // CHANGED (new): this tab's login key (AUTH_TAB_HEADER).
    // A tab signed in before the per-tab proxy has no stored key: its user name gives the same one a login would.
    const tabId = this.tabCookies ? this.refreshCookieKey() : undefined;

    // CHANGED: one tab renews at a time (withRefreshLock); a tab that waited uses the token another tab of this account
    // got meanwhile (adoptRenewedToken) instead of sending its own refresh.
    this.refreshRequest = this.withRefreshLock(() => {
      const current = this.token();
      if (current && current !== sessionToken && this.sessionVersion() === sessionVersion) return of(current);
      return this.api
        .post<unknown>(API_ENDPOINTS.user.refresh, null, {
          baseUrl: this.authApiBaseUrl,
          withCredentials: true,
          ...(tabId ? { headers: { [AUTH_TAB_HEADER]: tabId } } : {}),
        })
        .pipe(
          // The refresh response has the same fields as the login response, so it is checked the same way.
          map(mapLoginResponse),
          map(({ token, user: refreshedUser }) => {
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
            // CHANGED (new): a remembered login stays resumable for REMEMBERED_LOGIN_DAYS from its last use; this
            // account's other tabs take the new token.
            this.renewResumeMarker(tabId);
            const identity = this.identity();
            if (identity) this.events.next({ type: 'token', identity, token });
            return token;
          }),
        );
    }).pipe(
      finalize(() => (this.refreshRequest = null)),
      shareReplay({ bufferSize: 1, refCount: false }),
    );
    return this.refreshRequest;
  }

  /** True while this browser has a login restoreSession could resume (its resume cookie is there). */
  // CHANGED (new): SessionKeeperService asks the other tabs only then.
  hasResumableLogin(): boolean {
    return this.readResumeMarker() !== null;
  }

  /**
   * Resumes this browser's latest login in a tab without a session of its own. SessionKeeperService calls it only for
   * the first tab opened while no other MileX tab is open (after a browser restart, or once every tab was closed): a
   * tab opened beside others starts signed out, so each tab can sign in to its own account. `POST user/refresh` with
   * the backend's HttpOnly refresh cookie; its answer (the login fields) becomes this tab's session, with the account
   * and role it names. Only while the resume cookie (SESSION_RESUME_COOKIE) is there: never after Logout, and never
   * after a browser restart when "Remember me" was not ticked.
   *
   * Emits true when the tab is signed in afterwards; never errors. A rejected refresh session (the cookie expired, was
   * revoked or never reached the browser) removes the resume cookie; any other failure keeps it for the next start.
   */
  // CHANGED (new)
  restoreSession(): Observable<boolean> {
    if (this.isAuthenticated()) return of(true);
    if (this.restoreRequest) return this.restoreRequest;
    const marker = this.readResumeMarker();
    if (!marker) return of(false);
    const sessionVersion = this.sessionVersion();
    const tabId = this.tabCookies ? marker.tabId : undefined;

    this.restoreRequest = this.withRefreshLock(() => {
      // Someone signed in in this tab while it waited.
      if (this.isAuthenticated()) return of(true);
      return this.api
        .post<unknown>(API_ENDPOINTS.user.refresh, null, {
          baseUrl: this.authApiBaseUrl,
          withCredentials: true,
          ...(tabId ? { headers: { [AUTH_TAB_HEADER]: tabId } } : {}),
        })
        .pipe(
          map(mapLoginResponse),
          map(({ user, token }) => {
            // A login or sign-out in this tab while the request ran wins.
            if (this.isAuthenticated() || this.sessionVersion() !== sessionVersion) return this.isAuthenticated();
            this.setSession(user, token, { tabId });
            this.writeResumeMarker(marker);
            return true;
          }),
        );
    }).pipe(
      catchError((error: unknown) => {
        if (isRefreshSessionRejected(error)) this.forgetResume(marker.tabId);
        return of(false);
      }),
      finalize(() => (this.restoreRequest = null)),
      shareReplay({ bufferSize: 1, refCount: false }),
    );
    return this.restoreRequest;
  }

  /**
   * Explicit Logout, which "Remember me" never outlasts. Asks the backend to revoke the refresh token and clear its
   * HttpOnly cookie (`POST user/logout`, not awaited: a failure changes nothing here), removes the resume cookie so no
   * new tab or later visit resumes this login, tells this account's other tabs (they sign out too), and clears this
   * tab's session as clearSession does.
   */
  // CHANGED (new): the Logout buttons called clearSession, which left the login resumable from its cookie.
  logout(): void {
    const identity = this.identity();
    const tabId = this.tabCookies ? this.refreshCookieKey() : undefined;
    if (this.isAuthenticated()) {
      this.api
        .post<unknown>(API_ENDPOINTS.user.logout, null, {
          baseUrl: this.authApiBaseUrl,
          withCredentials: true,
          ...(tabId ? { headers: { [AUTH_TAB_HEADER]: tabId } } : {}),
        })
        .subscribe({ error: () => undefined });
    }
    this.forgetResume(tabId);
    if (identity) this.events.next({ type: 'logout', identity });
    this.clearSession();
  }

  /**
   * Ends a session whose refresh the backend rejected (the refresh token expired or was revoked): clears it as
   * clearSession does and leaves a one-time note for Login to say the session expired (takeSessionExpiredNotice).
   * The resume cookie goes too (that login cannot be resumed), unless `keepResume`: "Sign in again" for a tab whose
   * cookie now belongs to another account keeps that account's login resumable.
   */
  // CHANGED (new)
  expireSession(options: { keepResume?: boolean } = {}): void {
    if (!options.keepResume) this.forgetResume(this.tabCookies ? this.refreshCookieKey() : undefined);
    this.clearSession();
    this.expiredNotice = true;
  }

  /**
   * True once after expireSession, while nobody is signed in in this tab: Login says "Your session expired" for it.
   * A reload, Back, a saved link or a later visit to Login no longer does.
   */
  // CHANGED (new)
  takeSessionExpiredNotice(): boolean {
    const notice = this.expiredNotice && !this.isAuthenticated();
    this.expiredNotice = false;
    return notice;
  }

  /**
   * Another tab of this account renewed the access token: this tab uses it too (no second refresh), unless this tab is
   * signed in to another account or role, or already holds a token that lasts longer. True when it did.
   * (A tab never takes another tab's login: each tab signs in on its own.)
   */
  // CHANGED (new)
  adoptRenewedToken(identity: string, token: string): boolean {
    const user = this._user();
    const current = this._token();
    if (!user || !current || current === token || this.identity() !== identity) return false;
    if (identityOf(user, claimsFromToken(token)) !== identity) return false;
    const incomingExpiry = expiresAt(claimsFromToken(token));
    const currentExpiry = expiresAt(this.claims());
    if (incomingExpiry !== undefined && currentExpiry !== undefined && incomingExpiry < currentExpiry) return false;
    this._renewalBlocked.set(null);
    this._token.set(token);
    this.storage.setSession(STORAGE_KEYS.accessToken, token);
    return true;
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

  // CHANGED: `credentials`, this login's refresh-cookie key (each tab keeps its own; a session set without one has
  // none, so an older login's is dropped).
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
    // CHANGED (new): an earlier session's expiry is no news to a signed-in user.
    this.expiredNotice = false;
    this._user.set(user);
    this._token.set(token);
    this.storage.setSession(STORAGE_KEYS.user, user);
    this.storage.setSession(STORAGE_KEYS.accessToken, token);
    // CHANGED (new)
    this.storeSessionValue(STORAGE_KEYS.authTab, credentials.tabId);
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
    // CHANGED (new): only expireSession leaves the note for Login (it sets it again after this).
    this.expiredNotice = false;
    this._user.set(null);
    this._token.set(null);
    this.storage.removeSession(STORAGE_KEYS.user);
    this.storage.removeSession(STORAGE_KEYS.accessToken);
    // CHANGED (new): this tab's login key goes with the session.
    this.storage.removeSession(STORAGE_KEYS.authTab);
    this.clearUserData(KEPT_AT_SIGN_OUT);
  }

  // CHANGED (new)
  private storeSessionValue(key: string, value: string | undefined): void {
    if (value) this.storage.setSession(key, value);
    else this.storage.removeSession(key);
  }

  /**
   * This tab's login key for the development proxy's refresh cookie: the stored one, or for a tab signed in before
   * the per-tab proxy the one its user name gives (as a login would).
   */
  // CHANGED (new): was inline in refreshAccessToken.
  private refreshCookieKey(): string | undefined {
    return this.storage.getSession<string>(STORAGE_KEYS.authTab) ?? authLoginKey(this._user()?.userName);
  }

  /**
   * Runs `work` (a token refresh) while no other tab of this browser runs one, so tabs renew one after another and each
   * sends the refresh cookie the one before it got (a backend that replaces the refresh token at every refresh would
   * otherwise reject the second tab's, and sign it out). Web Locks where the browser offers them (https, localhost);
   * else the refresh lease in localStorage (withRefreshLease).
   */
  // CHANGED (new)
  // CHANGED: the lease where there are no Web Locks (it ran `work` at once): the live site is plain http.
  private withRefreshLock<T>(work: () => Observable<T>): Observable<T> {
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
    if (typeof locks?.request !== 'function') return this.withRefreshLease(work);
    return defer(() => from(locks.request(REFRESH_LOCK, () => firstValueFrom(work()))));
  }

  /**
   * Runs `work` holding the refresh lease (STORAGE_KEYS.refreshLease): at once when no other refresh holds it; else
   * once that one released it or its lease lapsed (REFRESH_LEASE_MS), looking every REFRESH_LEASE_POLL_MS. The lease
   * goes when `work` ends, whether it succeeded or failed. Where localStorage cannot keep it, `work` runs at once.
   */
  // CHANGED (new)
  private withRefreshLease<T>(work: () => Observable<T>): Observable<T> {
    return defer(() => {
      const owner = newLeaseOwner();
      const taken = this.takeRefreshLease(owner);
      const turn$ = taken !== 'busy'
        ? of(taken)
        : timer(REFRESH_LEASE_POLL_MS, REFRESH_LEASE_POLL_MS).pipe(
            map(() => this.takeRefreshLease(owner)),
            first((state) => state !== 'busy'),
          );
      return turn$.pipe(
        switchMap((state) =>
          defer(work).pipe(finalize(() => {
            if (state === 'taken') this.releaseRefreshLease(owner);
          })),
        ),
      );
    });
  }

  /** Takes the refresh lease for `owner` unless another refresh holds it ('busy'); 'unavailable' without storage. */
  // CHANGED (new)
  private takeRefreshLease(owner: string): 'taken' | 'busy' | 'unavailable' {
    const now = Date.now();
    const current = this.readRefreshLease();
    if (current && current.owner !== owner && current.until > now) return 'busy';
    this.storage.set(STORAGE_KEYS.refreshLease, { owner, until: now + REFRESH_LEASE_MS } satisfies RefreshLease);
    return this.readRefreshLease()?.owner === owner ? 'taken' : 'unavailable';
  }

  // CHANGED (new)
  private releaseRefreshLease(owner: string): void {
    if (this.readRefreshLease()?.owner === owner) this.storage.remove(STORAGE_KEYS.refreshLease);
  }

  // CHANGED (new)
  private readRefreshLease(): RefreshLease | null {
    const lease = this.storage.get<unknown>(STORAGE_KEYS.refreshLease);
    if (!isRecord(lease) || typeof lease['owner'] !== 'string' || typeof lease['until'] !== 'number') return null;
    return { owner: lease['owner'], until: lease['until'] };
  }

  // CHANGED (new): the resume cookie (SESSION_RESUME_COOKIE).
  private readResumeMarker(): ResumeMarker | null {
    let cookies: string;
    try {
      cookies = this.document.cookie;
    } catch {
      return null;
    }
    const value = cookies
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${SESSION_RESUME_COOKIE}=`))
      ?.slice(SESSION_RESUME_COOKIE.length + 1);
    const match = value?.match(/^(remember|session)\.([A-Za-z0-9]*)$/);
    if (!match) return null;
    const tabId = LOGIN_KEY.test(match[2]) ? match[2] : undefined;
    return { remember: match[1] === 'remember', ...(tabId ? { tabId } : {}) };
  }

  /** Remembered: lasts REMEMBERED_LOGIN_DAYS. Not remembered: no Max-Age, so it ends with the browser session. */
  // CHANGED (new)
  private writeResumeMarker({ remember, tabId }: ResumeMarker): void {
    const key = tabId && LOGIN_KEY.test(tabId) ? tabId : '';
    const lifetime = remember ? `; Max-Age=${REMEMBERED_LOGIN_DAYS * 24 * 60 * 60}` : '';
    try {
      this.document.cookie =
        `${SESSION_RESUME_COOKIE}=${remember ? 'remember' : 'session'}.${key}; Path=/; SameSite=Lax${lifetime}`;
    } catch {
      /* cookies unavailable: the login is not resumed in other tabs or after a restart */
    }
  }

  /** After a token refresh: a remembered login of this tab's account lasts REMEMBERED_LOGIN_DAYS from now. */
  // CHANGED (new)
  private renewResumeMarker(tabId: string | undefined): void {
    const marker = this.readResumeMarker();
    if (marker?.remember && this.isOwnMarker(marker, tabId)) this.writeResumeMarker(marker);
  }

  /** Removes the resume cookie, unless (development) it names another account's login, which stays resumable. */
  // CHANGED (new)
  private forgetResume(tabId: string | undefined): void {
    const marker = this.readResumeMarker();
    if (!marker || !this.isOwnMarker(marker, tabId)) return;
    try {
      this.document.cookie = `${SESSION_RESUME_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
    } catch {
      /* cookies unavailable */
    }
  }

  /** With one refresh cookie per browser (production) the resume cookie is always this tab's; per account in development. */
  private isOwnMarker(marker: ResumeMarker, tabId: string | undefined): boolean {
    return !this.tabCookies || !marker.tabId || !tabId || marker.tabId === tabId;
  }

  // CHANGED: `keep` (keys left as they are).
  private clearUserData(keep: ReadonlySet<string> = new Set()): void {
    for (const key of USER_DATA_KEYS) {
      if (!keep.has(key)) this.storage.remove(key);
    }
  }
}
