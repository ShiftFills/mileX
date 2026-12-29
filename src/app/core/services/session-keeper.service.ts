import { DOCUMENT } from '@angular/common';
import { DestroyRef, Injectable, inject, provideAppInitializer } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { Observable, Subject, catchError, filter, firstValueFrom, map, of, switchMap, take, timeout } from 'rxjs';
import { User } from '@shared/models';
import { APP_ROUTES, SELLER_LOGIN_QUERY, isLoginUrl } from '../constants/app-routes';
import { AuthService, isRefreshSessionRejected } from './auth.service';

/** Keeps the signed-in session alive across long inactivity and browser restarts ("Remember me"). */
/** BroadcastChannel used only for startup presence checks, never auth state. */
export const AUTH_CHANNEL = 'milex.auth';
/** An access token this close to its `exp` is renewed before the pages use it (start-up, return to the tab). */
export const ACCESS_TOKEN_RENEW_MARGIN_MS = 30_000;
/** The longest the app waits at start-up for the session to be resumed or renewed; then it opens without. */
export const SESSION_STARTUP_WAIT_MS = 8_000;
/**
 * How long a starting tab without a session waits for another MileX tab to say it is open, before it resumes this
 * browser's login as the first tab. Only when there is a login to resume; an open tab answers within milliseconds.
 */
export const OTHER_TABS_WAIT_MS = 500;
const PRESENCE_TYPE = 'auth-presence';

/** A starting tab asks whether another tab is open ('ask'); every open tab answers 'here'. No personal details. */
interface TabPresenceMessage {
  type: typeof PRESENCE_TYPE;
  source: string;
  kind: 'ask' | 'here';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Another tab's presence message, or null. */
function receivedPresence(data: unknown, ownSource: string): TabPresenceMessage['kind'] | null {
  if (!isRecord(data) || data['type'] !== PRESENCE_TYPE) return null;
  if (typeof data['source'] !== 'string' || data['source'] === ownSource) return null;
  return data['kind'] === 'ask' || data['kind'] === 'here' ? data['kind'] : null;
}

function newTabId(): string {
  // randomUUID needs a secure context (https or localhost); any unique text will do.
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function isSeller(user: User | null): boolean {
  return user?.userType?.trim().toUpperCase() === 'SELLER';
}

/**
 * The session's life outside single requests (the error interceptor renews a token when an API answers 401):
 *
 * - **Start-up**: a tab with its own session renews an expired token. A tab without a session may restore a remembered
 *   login only when no other MileX tab is open, avoiding reuse of another tab's shared resume cookie.
 * - **Return to the tab** (shown again, back online, restored from the back/forward cache): an expired access token is
 *   renewed before the user acts.
 * - **Other tabs**: login, token and logout state is never synchronized. The channel carries only a startup presence
 *   check, preventing a newly opened tab from resuming another tab's remembered login.
 * - **Expired session** (endExpiredSession, also from the error interceptor): one way to Login, with the Seller Login
 *   for a Seller and a way back to the page.
 */
@Injectable({ providedIn: 'root' })
export class SessionKeeperService {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly source = newTabId();
  // Used for startup presence checks only, never for auth state.
  private channel: BroadcastChannel | null = null;
  private readonly otherTabHere = new Subject<void>();
  private started = false;
  private firstNavigationDone = false;
  /** Set when start-up found the session expired: Login opens after the first navigation (see start). */
  private loginAfterFirstNavigation: { seller: boolean } | null = null;

  /**
   * Prepares the session for the first navigation and starts watching (return to the tab, other tabs). Resolves when
   * the session is ready, or after SESSION_STARTUP_WAIT_MS at most; never rejects. Runs once.
   */
  start(): Promise<void> {
    if (this.started) return Promise.resolve();
    this.started = true;
    this.watchFirstNavigation();
    this.watchReturnToTab();
    this.watchOtherTabs();
    return firstValueFrom(
      this.auth.releaseCopiedSession().pipe(
        switchMap(() => this.prepareSession()),
        timeout({ first: SESSION_STARTUP_WAIT_MS }),
        catchError(() => of(undefined)),
      ),
      { defaultValue: undefined },
    );
  }

  /**
   * The backend rejected the refresh session of the session that sent `expectedToken`: ends it (AuthService
   * .expireSession) and opens Login with the session-expired note, the Seller Login for a Seller, and the page to
   * return to. Nothing happens when that session is gone already (another request, a sign-out or a newer login).
   */
  // CHANGED: was the error interceptor's endSession (it also passed `sessionExpired=true`, which Login no longer reads).
  endExpiredSession(expectedToken: string, expectedSessionVersion: number): void {
    if (
      !this.auth.isAuthenticated() || this.auth.token() !== expectedToken ||
      this.auth.sessionVersion() !== expectedSessionVersion
    ) return;
    const seller = isSeller(this.auth.user());
    const currentUrl = this.router.url;
    this.auth.expireSession();
    this.openLogin(seller, currentUrl);
  }

  /**
   * "Sign in again" for a tab whose refresh cookie now belongs to another account (SessionPrompt): signs this tab out,
   * keeps that other login resumable, and opens Login with the session-expired note and the way back.
   */
  signInAgain(): void {
    const seller = isSeller(this.auth.user());
    const currentUrl = this.router.url;
    this.auth.expireSession({ keepResume: true });
    this.openLogin(seller, currentUrl);
  }

  private prepareSession(): Observable<void> {
    // CHANGED: only the first MileX tab resumes the browser's login; one opened beside another starts signed out.
    if (!this.auth.isAuthenticated()) {
      if (!this.auth.hasResumableLogin()) return of(undefined);
      return this.otherTabOpen().pipe(
        switchMap((otherTab) => (otherTab ? of(false) : this.auth.restoreSession())),
        map(() => undefined),
      );
    }
    if (!this.auth.accessTokenExpiresWithin(ACCESS_TOKEN_RENEW_MARGIN_MS)) return of(undefined);
    const token = this.auth.token() ?? '';
    const sessionVersion = this.auth.sessionVersion();
    const seller = isSeller(this.auth.user());
    return this.auth.refreshAccessToken().pipe(
      map(() => undefined),
      catchError((error: unknown) => {
        if (!isRefreshSessionRejected(error)) return of(undefined);
        if (this.firstNavigationDone) {
          this.endExpiredSession(token, sessionVersion);
        } else if (this.auth.token() === token && this.auth.sessionVersion() === sessionVersion) {
          // Before the first navigation: a protected page's guard sends it to Login; any other page goes there after.
          this.auth.expireSession();
          this.loginAfterFirstNavigation = { seller };
        }
        return of(undefined);
      }),
    );
  }

  private watchFirstNavigation(): void {
    this.router.events
      .pipe(filter((event) => event instanceof NavigationEnd), take(1))
      .subscribe(() => {
        this.firstNavigationDone = true;
        const pending = this.loginAfterFirstNavigation;
        this.loginAfterFirstNavigation = null;
        if (pending && !this.auth.isAuthenticated() && !isLoginUrl(this.router.url)) {
          this.openLogin(pending.seller, this.router.url);
        }
      });
  }

  private watchReturnToTab(): void {
    const view = this.document.defaultView;
    const check = (): void => this.renewIfExpired();
    this.document.addEventListener('visibilitychange', check);
    view?.addEventListener('online', check);
    view?.addEventListener('pageshow', check);
    this.destroyRef.onDestroy(() => {
      this.document.removeEventListener('visibilitychange', check);
      view?.removeEventListener('online', check);
      view?.removeEventListener('pageshow', check);
    });
  }

  /** On return to a visible tab: renews an expired access token; a rejected refresh session ends the session. */
  private renewIfExpired(): void {
    if (this.document.visibilityState === 'hidden') return;
    if (!this.auth.isAuthenticated() || this.auth.renewalBlocked()) return;
    if (!this.auth.accessTokenExpiresWithin(ACCESS_TOKEN_RENEW_MARGIN_MS)) return;
    const token = this.auth.token() ?? '';
    const sessionVersion = this.auth.sessionVersion();
    this.auth.refreshAccessToken().subscribe({
      error: (error: unknown) => {
        if (isRefreshSessionRejected(error)) this.endExpiredSession(token, sessionVersion);
      },
    });
  }

  private watchOtherTabs(): void {
    if (typeof BroadcastChannel !== 'function') return;
    const channel = new BroadcastChannel(AUTH_CHANNEL);
    this.channel = channel;
    const onMessage = (message: MessageEvent<unknown>): void => {
      // A starting tab asks whether another is open; this tab answers unless it is asking itself.
      const presence = receivedPresence(message.data, this.source);
      if (presence === 'ask') {
        this.post({ type: PRESENCE_TYPE, source: this.source, kind: 'here' });
        return;
      }
      if (presence === 'here') {
        this.otherTabHere.next();
        return;
      }
    };
    channel.addEventListener('message', onMessage);
    this.destroyRef.onDestroy(() => {
      channel.removeEventListener('message', onMessage);
      this.channel = null;
      channel.close();
    });
  }

  private post(message: TabPresenceMessage): void {
    try {
      this.channel?.postMessage(message);
    } catch {
      // A closed channel (the app is being destroyed): there is no tab left to tell.
    }
  }

  /**
   * Emits true when another MileX tab of this browser answers within OTHER_TABS_WAIT_MS, false when none does (or the
   * browser has no BroadcastChannel, as before: the login is resumed). Two tabs starting together both resume.
   */
  // CHANGED (new)
  private otherTabOpen(): Observable<boolean> {
    return new Observable<boolean>((subscriber) => {
      if (!this.channel) {
        subscriber.next(false);
        subscriber.complete();
        return undefined;
      }
      const decide = (otherTab: boolean): void => {
        subscriber.next(otherTab);
        subscriber.complete();
      };
      const answer = this.otherTabHere.pipe(take(1)).subscribe(() => decide(true));
      const wait = setTimeout(() => decide(false), OTHER_TABS_WAIT_MS);
      this.post({ type: PRESENCE_TYPE, source: this.source, kind: 'ask' });
      return () => {
        answer.unsubscribe();
        clearTimeout(wait);
      };
    });
  }

  /** Opens Login (the Seller Login for a Seller), with the page to come back to unless that is Login itself. */
  private openLogin(seller: boolean, fromUrl: string): void {
    const queryParams: Record<string, string> = {};
    if (seller) queryParams['audience'] = SELLER_LOGIN_QUERY.audience;
    if (fromUrl && !isLoginUrl(fromUrl)) queryParams['returnUrl'] = fromUrl;
    void this.router.navigate([APP_ROUTES.login], { queryParams });
  }
}

/** Starts SessionKeeperService before the first navigation (see SessionKeeperService.start). */
export function provideSessionKeeper() {
  return provideAppInitializer(() => inject(SessionKeeperService).start());
}