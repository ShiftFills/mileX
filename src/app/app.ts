import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { SessionPrompt } from '@shared/components/session-prompt/session-prompt';
import { Toast } from '@shared/components/toast/toast';

// CHANGED: the "Sign in again" prompt for a session that another account's login made impossible to renew.
@Component({
  selector: 'app-root',
  imports: [RouterOutlet, Toast, SessionPrompt],
  template: `<router-outlet /><app-toast /><app-session-prompt />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {}
