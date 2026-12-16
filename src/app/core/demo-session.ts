import { inject, provideAppInitializer } from '@angular/core';
import { environment } from '@env/environment';
import { AuthService } from './services/auth.service';

const DEMO_USER = { id: 'demo', email: 'sujansaha@gmail.com', firstName: 'Sujan', lastName: 'saha' };

/**
 * The `demo` query parameter. With hash routing the app's query string is inside the hash (`/#/?demo=login`), so it
 * is read from there first; a query string before the hash (`/?demo=login`) still works too. Read from the URL here
 * because this runs before the router's first navigation.
 */
// CHANGED (new): hash routing (window.location.search alone no longer has the app's query parameters).
function demoAction(): string | null {
  const { hash, search } = window.location;
  const query = hash.indexOf('?');
  const hashQuery = query >= 0 ? hash.slice(query + 1).split('#')[0] : '';
  return new URLSearchParams(hashQuery).get('demo') ?? new URLSearchParams(search).get('demo');
}

/**
 * Development-only shortcut while no auth API exists:
 *   /#/?demo=login   signs in a demo user (shows the signed-in header menu, unlocks guarded routes)
 *   /#/?demo=logout  signs out again
 * Does nothing in production builds.
 */
export function provideDemoSession() {
  return provideAppInitializer(() => {
    if (environment.production) return;
    const action = demoAction();
    const auth = inject(AuthService);
    if (action === 'login') auth.setSession(DEMO_USER, 'demo-token');
    if (action === 'logout') auth.clearSession();
  });
}
