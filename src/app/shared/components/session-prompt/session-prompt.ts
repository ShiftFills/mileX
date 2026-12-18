import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { AuthService } from '@core/services/auth.service';
import { SessionKeeperService } from '@core/services/session-keeper.service';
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
  // CHANGED: "Sign in again" goes through SessionKeeperService (was clearSession + Login with `sessionExpired=true`).
  private readonly sessionKeeper = inject(SessionKeeperService);

  protected readonly blocked = this.auth.renewalBlocked;
  /** This tab's own account name, to say which account to sign in with. */
  protected readonly userName = computed(() => {
    const user = this.auth.user();
    return user?.userName?.trim() || user?.firstName?.trim() || '';
  });

  /** Signs this tab out and opens Login (with the session-expired note and a way back to this page). */
  protected signInAgain(): void {
    this.sessionKeeper.signInAgain();
  }

  protected dismiss(): void {
    this.auth.dismissRenewalNotice();
  }
}
