import { inject } from '@angular/core';
import { CanActivateFn, CanMatchFn, Router } from '@angular/router';
import { APP_ROUTES } from '../constants/app-routes';
import { AuthService } from '../services/auth.service';

/**
 * Admin-area pages a Seller may open: product management (list, add, edit, variants), the
 * Order Management screen and the Return Request listing. Checked against the
 * path without its leading `admin/`.
 */
// CHANGED: Sellers may open the product pages (list, add, edit, variants), Order Management and
// Return Request under /admin. Everything else stays Admin-only, Seller Verification (`sellers`) included.
// CHANGED: also Edit Products (`products/edit`, several products at once).
const SELLER_ADMIN_PATH = /^(products(\/(all|new|variants|edit|[^/]+\/edit))?|orders|returns)$/;

function defaultRouteFor(userType: string | undefined): string {
  switch (userType?.trim().toUpperCase()) {
    case 'ADMIN':
      return APP_ROUTES.adminDashboard;
    case 'SELLER':
      return APP_ROUTES.sellerDashboard;
    default:
      return APP_ROUTES.home;
  }
}

/**
 * The storefront Home is for customers and visitors only. A signed-in Admin or Seller opening it (the URL, a reload
 * with a saved session, the logo or a Home link, a Cancel that goes to `/`) is sent to their own landing page
 * instead, before Home is shown: an Admin to the Admin dashboard, a Seller to the Seller Dashboard. Customers and
 * visitors see Home as before.
 */
// CHANGED (new)
// CHANGED: a signed-in Seller never sees Home either (the user's requirement, 2026-12-12); it goes to the Seller
// Dashboard, whose own guard then opens the page for the seller's account status.
export const storefrontHomeGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  const userType = auth.user()?.userType;
  const role = userType?.trim().toUpperCase();
  return auth.isAuthenticated() && (role === 'ADMIN' || role === 'SELLER')
    ? inject(Router).parseUrl(defaultRouteFor(userType))
    : true;
};

export const roleMatchGuard: CanMatchFn = (route, segments) => {
  const auth = inject(AuthService);
  const router = inject(Router);

  if (!auth.isAuthenticated()) {
    const returnUrl = `/${segments.map((segment) => segment.path).join('/')}`;
    return router.createUrlTree([APP_ROUTES.login], {
      queryParams: { returnUrl },
    });
  }

  const expectedType = route.data?.['userType'];
  const actualType = auth.user()?.userType;
  // For the top-level `admin` route, Angular passes ALL remaining segments to canMatch, so the
  // path looks like `admin/products/new`. The leading `admin/` is stripped so the relative form
  // (if this guard is ever attached to a nested route) is handled the same way.
  // CHANGED: compares the FULL path (`admin/products/new`), because Angular passes every remaining segment to canMatch.
  // The old check compared against `products/all` only, so Sellers were bounced to /seller/dashboard and then onboarding.
  const requestedPath = segments
    .map((segment) => segment.path)
    .join('/')
    .replace(/^admin\//, '');
  const isSellerAllowedRoute =
    expectedType === 'ADMIN' &&
    actualType?.trim().toUpperCase() === 'SELLER' &&
    SELLER_ADMIN_PATH.test(requestedPath);
  if (isSellerAllowedRoute) return true;

  if (
    typeof expectedType !== 'string' ||
    typeof actualType !== 'string' ||
    actualType.trim().toUpperCase() !== expectedType.toUpperCase()
  ) {
    return router.parseUrl(defaultRouteFor(actualType));
  }

  return true;
};