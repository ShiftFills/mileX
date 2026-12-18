/** Single source of truth for URLs, so links and redirects never drift. */
export const APP_ROUTES = {
  home: '/',
  products: '/products',
  cart: '/cart',
  deliveryAddress: '/checkout/address',
  payment: '/checkout/payment',
  checkout: '/checkout',
  orders: '/orders',
  refund: '/refund',
  account: '/account',
  addresses: '/account/addresses',
  offers: '/offers',
  login: '/auth/login',
  register: '/auth/register',
  adminDashboard: '/admin/dashboard',
  addProduct: '/admin/products/new',
  allProducts: '/admin/products/all',
  sellerDashboard: '/seller/dashboard',
  sellerVerificationPending: '/seller/verification-pending',
  sellerRejected: '/seller/rejected',
  sellerOnboarding: '/seller/onboarding',
  sellerStatusUnavailable: '/seller/status-unavailable',
  wishlist: '/wishlist',
  support: '/help',
  sell: '/sell',
} as const;

/**
 * Query-string marker that opens the shared Login page in its seller variant
 * (`/auth/login?audience=seller`). It only changes the page copy and the register link;
 * authentication and role-based redirects are unchanged.
 */
export const SELLER_LOGIN_QUERY = { audience: 'seller' } as const;

/**
 * Areas whose pages only make sense for a signed-in user. A 401 while the user is on one of
 * these sends them to Login; a 401 on a public page (Home, products, cart...) never does.
 */
// CHANGED: moved here from the error interceptor (unchanged), so the session keeper uses the same list.
export const PROTECTED_AREAS = ['/admin', '/seller', '/account', '/checkout', '/orders', '/refund'] as const;

export function isProtectedUrl(url: string): boolean {
  const path = url.split(/[?#]/)[0];
  return PROTECTED_AREAS.some((area) => path === area || path.startsWith(`${area}/`));
}

/** True for the Login page, with or without query parameters. */
// CHANGED (new)
export function isLoginUrl(url: string): boolean {
  return url.split(/[?#]/)[0] === APP_ROUTES.login;
}

/**
 * Where a user goes once signed in: an Admin to the Admin dashboard, a Seller to All Products, anyone else to the page
 * that sent them to Login (`returnUrl`, an app path only) or Home.
 */
// CHANGED (new): Login's own rule, moved here.
export function landingAfterSignIn(userType: string | undefined, returnUrl: string | null | undefined): string {
  switch (userType?.trim().toUpperCase()) {
    case 'ADMIN':
      return APP_ROUTES.adminDashboard;
    case 'SELLER':
      return APP_ROUTES.allProducts;
    default:
      return returnUrl?.startsWith('/') && !returnUrl.startsWith('//') ? returnUrl : APP_ROUTES.home;
  }
}