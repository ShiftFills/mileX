import { HttpErrorResponse, HttpEvent, HttpInterceptorFn, HttpRequest, HttpResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, catchError, mergeMap, of, switchMap, throwError } from 'rxjs';
import { API_ENDPOINTS } from '../constants/api-endpoints';
import { APP_ROUTES, isProtectedUrl } from '../constants/app-routes';
import { API_BASE_URL, AUTH_API_BASE_URL } from '../config/api.config';
import { AuthService, SessionAccountMismatchError, isRefreshSessionRejected } from '../services/auth.service';
import { SessionKeeperService } from '../services/session-keeper.service';

/**
 * What a page shows instead of "Access token is invalid or expired" when this tab's session cannot be renewed because
 * the browser's refresh cookie belongs to another account (signed in on another tab or window). The app also shows a
 * "Sign in again" prompt (SessionPrompt).
 */
// CHANGED (new)
export const SESSION_ACCOUNT_SWITCHED_MESSAGE =
  'Your session could not be renewed because another account signed in on this browser. Sign in again to continue.';

// CHANGED: the protected areas (isProtectedUrl) moved to app-routes, shared with SessionKeeperService.

/** The access token a request was sent with (added by the auth interceptor), if any. */
function sentAccessToken(req: HttpRequest<unknown>): string | undefined {
  return req.headers.get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
}

/** Some API handlers report expired access tokens in a 200 response instead of HTTP 401. */
function isExpiredAccessTokenResponse(event: HttpEvent<unknown>): event is HttpResponse<unknown> {
  if (!(event instanceof HttpResponse) || typeof event.body !== 'object' || event.body === null) return false;
  const body = event.body as Record<string, unknown>;
  const message = body['message'] ?? body['MESSAGE'] ?? body['error'] ?? body['ERROR'];
  return typeof message === 'string' && /access token.*(?:invalid|expired)|(?:invalid|expired).*access token/i.test(message);
}

// CHANGED: the check for a definite rejection of the refresh session (isInvalidRefreshSession) moved to AuthService
// (isRefreshSessionRejected, unchanged), shared with the session check at start-up and on return to a tab.

/** Central place for cross-cutting HTTP error handling. */
export const errorInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  // CHANGED (new): one way to end an expired session (also used at start-up and on return to a tab).
  const sessionKeeper = inject(SessionKeeperService);
  const baseUrl = inject(API_BASE_URL).replace(/\/+$/, '');
  const authBaseUrl = inject(AUTH_API_BASE_URL).replace(/\/+$/, '');
  const authBaseUrls = new Set([baseUrl, authBaseUrl]);
  const loginUrls = new Set([...authBaseUrls].map((url) => `${url}/${API_ENDPOINTS.user.login}`));
  const refreshUrls = new Set([...authBaseUrls].map((url) => `${url}/${API_ENDPOINTS.user.refresh}`));
  // CHANGED (new): Logout's own call is never renewed or redirected (it runs while the session is being cleared).
  const logoutUrls = new Set([...authBaseUrls].map((url) => `${url}/${API_ENDPOINTS.user.logout}`));
  const isAuthCall = (url: string): boolean => loginUrls.has(url) || refreshUrls.has(url) || logoutUrls.has(url);

  // A rejected refresh means the signed-in session is no longer usable. Check the token that
  // initiated it so an old in-flight request cannot clear a newer login. Concurrent failures
  // only navigate once: the first clears authentication and later handlers see no session.
  // CHANGED: SessionKeeperService.endExpiredSession, which also ends this browser's resumable login and opens the
  // Seller Login for a Seller. Login shows "Your session expired" from a one-time note instead of `sessionExpired=true`.
  const endSession = (expectedToken: string, expectedSessionVersion: number): void =>
    sessionKeeper.endExpiredSession(expectedToken, expectedSessionVersion);

  const redirectGuestFromProtectedPage = (): void => {
    const currentUrl = router.url;
    if (isProtectedUrl(currentUrl)) {
      void router.navigate([APP_ROUTES.login], { queryParams: { returnUrl: currentUrl } });
    }
  };

  /**
   * A signed-in request was rejected with 401 (normally an expired access token): get a new token and
   * send the request once more with it. Requests that fail together share one refresh. A request that
   * was sent with an older token than the current one (another request already refreshed it) is just
   * sent again with the current token.
   */
  // CHANGED (new): automatic access-token refresh.
  const refreshAndRetry = (error: HttpErrorResponse, sentToken: string): Observable<HttpEvent<unknown>> => {
    const sentSessionVersion = auth.sessionVersion();
    const currentToken = auth.token();
    const token$ = currentToken && currentToken !== sentToken ? of(currentToken) : auth.refreshAccessToken();

    return token$.pipe(
      catchError((refreshError: unknown) => {
        // CHANGED (new): the refresh answered for another account. The session is kept (no sign-out, no navigation);
        // the caller gets the same 401 with a message that says why and what to do, instead of the raw token error.
        if (refreshError instanceof SessionAccountMismatchError) {
          return throwError(() => new HttpErrorResponse({
            error: { success: false, message: SESSION_ACCOUNT_SWITCHED_MESSAGE },
            headers: error.headers,
            status: error.status,
            statusText: error.statusText,
            url: error.url ?? req.url,
          }));
        }
        // CHANGED (new): another tab of this account renewed the token meanwhile (this tab took it): send the request
        // with that one.
        const renewedToken = auth.token();
        if (renewedToken && renewedToken !== sentToken && auth.sessionVersion() === sentSessionVersion) {
          return of(renewedToken);
        }
        // Only a definite refresh-session rejection ends the session. Network/server errors and
        // malformed or unrelated responses leave it intact so the user can retry later.
        if (isRefreshSessionRejected(refreshError)) endSession(sentToken, sentSessionVersion);
        return throwError(() => error);
      }),
      // The retry goes straight to the backend (it does not pass through this interceptor again),
      // so a request is retried at most once and a refresh can never loop.
      switchMap((token) =>
        next(req.clone({ setHeaders: { Authorization: `Bearer ${token}` } })).pipe(
          catchError((retryError: unknown) => {
            // A successful refresh proves the refresh session is still valid. The retried API
            // may independently reject this operation; surface its 401 without signing the user out.
            return throwError(() => retryError);
          }),
        ),
      ),
    );
  };

  // Tracks the one retry across both HTTP 401 responses and APIs that encode token expiry in a 200 body.
  let retried = false;
  return next(req).pipe(
    catchError((error: HttpErrorResponse) => {
      // The refresh request reports its own failure to the request that started it (above).
      if (error.status !== 401 || isAuthCall(req.url)) {
        return throwError(() => error);
      }

      const sentToken = sentAccessToken(req);
      if (sentToken && auth.isAuthenticated()) {
        retried = true;
        return refreshAndRetry(error, sentToken);
      }

      // Requests intentionally sent without a bearer token (for example S3) cannot tell us that
      // the signed-in user's access token has expired.
      if (!auth.isAuthenticated()) redirectGuestFromProtectedPage();
      return throwError(() => error);
    }),
    mergeMap((event) => {
      if (retried || !isExpiredAccessTokenResponse(event) || isAuthCall(req.url)) return of(event);

      const sentToken = sentAccessToken(req);
      if (!sentToken || !auth.isAuthenticated()) return of(event);
      retried = true;
      return refreshAndRetry(
        new HttpErrorResponse({ status: 401, statusText: 'Unauthorized', url: req.url, error: event.body }),
        sentToken,
      );
    }),
  );
};
