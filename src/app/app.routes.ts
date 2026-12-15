import { Routes } from '@angular/router';
import { authGuard } from '@core/guards/auth.guard';
import { guestCartCheckoutGuard } from '@core/guards/guest-cart-checkout.guard';
import { guestGuard } from '@core/guards/guest.guard';
import { roleMatchGuard, storefrontHomeGuard } from '@core/guards/role-match.guard';
import { publicSellerOnboardingGuard } from '@core/guards/seller-account.guard';
import { AccountLayout } from '@layouts/account-layout/account-layout';
import { AdminLayout } from '@layouts/admin-layout/admin-layout';
import { AuthLayout } from '@layouts/auth-layout/auth-layout';
import { MainLayout } from '@layouts/main-layout/main-layout';

export const routes: Routes = [
  {
    path: 'admin',
    canMatch: [roleMatchGuard],
    data: { userType: 'ADMIN' },
    loadChildren: () => import('@features/admin/admin.routes').then((m) => m.ADMIN_ROUTES),
  },
  {
    path: 'seller',
    canMatch: [roleMatchGuard],
    data: { userType: 'SELLER' },
    loadChildren: () => import('@features/seller/seller.routes').then((m) => m.SELLER_ROUTES),
  },
  // Delivery address step uses the storefront shell (header + footer); declared before the
  // `checkout` shell so `/checkout/address` is matched here.
  {
    path: 'checkout/address',
    component: MainLayout,
    // CHANGED (new): a guest's cart rows are moved into the customer's cart (through Login) before checkout.
    canActivate: [guestCartCheckoutGuard],
    children: [
      {
        path: '',
        title: 'Delivery Address',
        loadComponent: () =>
          import('@features/checkout/pages/delivery-address/delivery-address').then(
            (m) => m.DeliveryAddressPage,
          ),
      },
    ],
  },
  // Payment step (checkout step 3) also uses the storefront shell; declared before `checkout`
  // so `/checkout/payment` is matched here.
  {
    path: 'checkout/payment',
    component: MainLayout,
    // CHANGED (new): as Delivery Address.
    canActivate: [guestCartCheckoutGuard],
    children: [
      {
        path: '',
        title: 'Payment',
        loadComponent: () => import('@features/checkout/pages/payment/payment').then((m) => m.PaymentPage),
      },
    ],
  },
  {
    path: 'checkout',
    component: AdminLayout,
    loadChildren: () => import('@features/checkout/checkout.routes').then((m) => m.CHECKOUT_ROUTES),
  },
  {
    path: 'sell',
    title: 'Sell on MileX',
    canActivate: [publicSellerOnboardingGuard],
    loadComponent: () =>
      import('@features/seller/pages/seller-onboarding/seller-onboarding').then(
        (m) => m.SellerOnboarding,
      ),
  },
  { path: 'register', pathMatch: 'full', redirectTo: 'auth/register' },
  // Storefront shell (header + footer)
  {
    path: '',
    component: MainLayout,
    children: [
      {
        path: '',
        pathMatch: 'full',
        title: 'MileX',
        // CHANGED: a signed-in Admin is sent to the Admin landing page instead of the storefront Home.
        // CHANGED: a signed-in Seller is sent to All Products (Home is never shown to a Seller).
        canActivate: [storefrontHomeGuard],
        loadChildren: () => import('@features/home/home.routes').then((m) => m.HOME_ROUTES),
      },
      {
        path: 'help',
        title: 'Help & Support',
        // CHANGED: the Help & Support screen (it was the StorefrontInfo "coming soon" placeholder).
        loadComponent: () =>
          import('@features/support/pages/help-support/help-support').then((m) => m.HelpSupport),
      },
      {
        path: 'products',
        loadChildren: () =>
          import('@features/products/products.routes').then((m) => m.PRODUCT_ROUTES),
      },
      {
        path: 'wishlist',
        title: 'Wishlist',
        loadComponent: () =>
          import('@features/products/pages/wishlist/wishlist').then((m) => m.Wishlist),
      },
      {
        path: 'offers',
        loadChildren: () => import('@features/offers/offers.routes').then((m) => m.OFFER_ROUTES),
      },
      {
        path: 'cart',
        loadChildren: () => import('@features/cart/cart.routes').then((m) => m.CART_ROUTES),
      },
      // CHANGED: the Refund screen reads the signed-in customer's refunds, so it is for customer logins only, as My
      // Orders is (a visitor is sent to Login and back; an Admin to the Admin dashboard, a Seller to All Products).
      {
        path: 'refund',
        canMatch: [roleMatchGuard],
        data: { userType: 'CUSTOMER' },
        loadChildren: () => import('@features/refund/refund.routes').then((m) => m.REFUND_ROUTES),
      },
      // Full-width order history (no account sidebar).
      // CHANGED: My Orders (the list, order details and shipment tracking) is for customer logins only. A visitor
      // is sent to Login (and back here after it); an Admin to the Admin dashboard, a Seller to All Products.
      {
        path: 'orders',
        canMatch: [roleMatchGuard],
        data: { userType: 'CUSTOMER' },
        loadChildren: () => import('@features/orders/orders.routes').then((m) => m.ORDER_ROUTES),
      },
      // Signed-in area with sidebar (account)
      {
        path: '',
        component: AccountLayout,
        canActivate: [authGuard],
        children: [
          {
            path: 'account',
            loadChildren: () =>
              import('@features/account/account.routes').then((m) => m.ACCOUNT_ROUTES),
          },
        ],
      },
    ],
  },

  // Auth shell (no header/footer)
  {
    path: 'auth',
    component: AuthLayout,
    canActivate: [guestGuard],
    loadChildren: () => import('@features/auth/auth.routes').then((m) => m.AUTH_ROUTES),
  },

  {
    path: '**',
    title: 'Page not found',
    loadComponent: () =>
      import('@features/not-found/pages/not-found/not-found').then((m) => m.NotFound),
  },
];
