import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { APP_ROUTES } from '@core/constants/app-routes';
import { AuthService } from '@core/services/auth.service';
import { SessionPrompt } from './session-prompt';

// CHANGED (new): the "Sign in again" prompt for a tab whose refresh cookie belongs to another account.
describe('SessionPrompt', () => {
  let fixture: ComponentFixture<SessionPrompt>;
  let auth: AuthService;
  let navigate: ReturnType<typeof vi.spyOn>;
  const adminToken = `header.${btoa(JSON.stringify({ USER_ID: 12, ADMIN_ID: 1 })).replace(/=/g, '')}.signature`;
  const ADMIN = {
    id: '12', email: '', firstName: 'Shilpa123', lastName: '', userName: 'Shilpa123', userType: 'ADMIN', userTypeId: 3,
  };

  const el = () => fixture.nativeElement as HTMLElement;
  const prompt = () => el().querySelector('.session-prompt');
  const text = () => prompt()?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

  /** As AuthService does when a refresh is answered for another account. */
  function block(otherUserName?: string): void {
    (auth as unknown as { _renewalBlocked: { set(value: unknown): void } })._renewalBlocked.set(
      otherUserName ? { otherUserName } : {},
    );
    fixture.detectChanges();
  }

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({
      imports: [SessionPrompt],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    auth = TestBed.inject(AuthService);
    auth.setSession(ADMIN, adminToken);
    const router = TestBed.inject(Router);
    vi.spyOn(router, 'url', 'get').mockReturnValue('/admin/products/all');
    navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    fixture = TestBed.createComponent(SessionPrompt);
    fixture.detectChanges();
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('shows nothing while the session can be renewed', () => {
    expect(prompt()).toBeNull();
  });

  it('says which account the browser is signed in to now and which one to sign in with', () => {
    block('sanjay_maplecraft482');
    expect(prompt()?.getAttribute('role')).toBe('alert');
    expect(text()).toContain('Your session could not be renewed.');
    expect(text()).toContain('This browser is now signed in as sanjay_maplecraft482 in another tab or window.');
    expect(text()).toContain('Sign in again to continue as Shilpa123.');
    expect(prompt()?.querySelector('app-button')?.textContent?.trim()).toBe('Sign in again');
  });

  it('still explains itself when the other account has no name', () => {
    block();
    expect(text()).toContain('Another account signed in on this browser in another tab or window.');
  });

  it('keeps the tab signed in until Sign in again, which signs it out and opens Login with a way back', () => {
    block('sanjay_maplecraft482');
    expect(auth.isAuthenticated()).toBe(true);
    expect(navigate).not.toHaveBeenCalled();

    (prompt()!.querySelector('app-button button') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(auth.isAuthenticated()).toBe(false);
    // CHANGED: Login's "Your session expired" comes from a one-time note now, not from `sessionExpired=true`.
    expect(navigate).toHaveBeenCalledWith([APP_ROUTES.login], {
      queryParams: { returnUrl: '/admin/products/all' },
    });
    expect(auth.takeSessionExpiredNotice()).toBe(true);
    expect(prompt()).toBeNull();
  });

  it('hides with × and stays signed in', () => {
    block('sanjay_maplecraft482');
    (prompt()!.querySelector('.session-prompt__close') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(prompt()).toBeNull();
    expect(auth.isAuthenticated()).toBe(true);
    expect(navigate).not.toHaveBeenCalled();
  });
});
