import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Router } from '@angular/router';
import { APP_ROUTES } from '@core/constants/app-routes';
import { AuthService } from '@core/services/auth.service';
import { Button } from '@shared/components/button/button';

/**
 * Shown while this tab's session cannot be renewed because the browser's refresh cookie belongs to another account
 * (someone signed in to it on another tab or window of this browser). The tab stays signed in, as before; this says
 * why its requests fail and offers "Sign in again", which signs this tab out and opens Login. × hides it until the next
 * request fails the same way.
 */
// CHANGED (new)
@Component({
  selector: 'app-session-prompt',
  imports: [Button],
  templateUrl: './session-prompt.html',
  styleUrl: './session-prompt.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SessionPrompt {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected readonly blocked = this.auth.renewalBlocked;
  /** This tab's own account name, to say which account to sign in with. */
  protected readonly userName = computed(() => {
    const user = this.auth.user();
    return user?.userName?.trim() || user?.firstName?.trim() || '';
  });

  /** Signs this tab out and opens Login (with the session-expired note and a way back to this page). */
  protected signInAgain(): void {
    const returnUrl = this.router.url;
    this.auth.clearSession();
    const queryParams: Record<string, string> = { sessionExpired: 'true' };
    if (returnUrl && returnUrl !== APP_ROUTES.login) queryParams['returnUrl'] = returnUrl;
    void this.router.navigate([APP_ROUTES.login], { queryParams });
  }

  protected dismiss(): void {
    this.auth.dismissRenewalNotice();
  }
}
