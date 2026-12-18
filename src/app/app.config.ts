import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import {
  PreloadAllModules,
  provideRouter,
  withComponentInputBinding,
  withHashLocation,
  withInMemoryScrolling,
  withPreloading,
} from '@angular/router';
import { authInterceptor } from '@core/interceptors/auth.interceptor';
import { errorInterceptor } from '@core/interceptors/error.interceptor';
import { provideDemoSession } from '@core/demo-session';
import { provideSessionKeeper } from '@core/services/session-keeper.service';
import { routes } from './app.routes';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(
      routes,
      withComponentInputBinding(), // route params -> component inputs (e.g. :id)
      withInMemoryScrolling({ scrollPositionRestoration: 'enabled' }),
      withPreloading(PreloadAllModules),
      // CHANGED (new): hash URLs (/milex/#/admin/dashboard). The server only ever serves /milex/ (index.html), so a
      // refresh or a direct link opens the same screen without any server rewrite rule.
      withHashLocation(),
    ),
    provideDemoSession(),
    // CHANGED (new): before the first navigation, resumes this browser's login in a tab without one ("Remember me",
    // new tabs) and renews an expired access token; then keeps the session in step on return to the tab and across tabs.
    provideSessionKeeper(),
    provideHttpClient(withFetch(), withInterceptors([authInterceptor, errorInterceptor])),
  ],
};
