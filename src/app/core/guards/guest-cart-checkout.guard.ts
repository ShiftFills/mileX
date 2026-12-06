import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { APP_ROUTES } from '../constants/app-routes';
import { CART_CHECKOUT_PARAM, CHECKOUT_CART_ID_PARAM } from '../constants/checkout';
import { AuthService } from '../services/auth.service';
import { CartService } from '../services/cart.service';

/**
 * Whole-cart checkout (Delivery Address and Payment without `?cartId=`) while the cart has rows a guest added: they
 * are not in the customer's cart yet, and place_order orders that cart. So the cart page moves them first
 * (`/cart?checkout=1`, which then continues to checkout), through Login when nobody is signed in. A single-product
 * order (`?cartId=`) and a cart without a guest's rows go on as before.
 */
// CHANGED (new)
export const guestCartCheckoutGuard: CanActivateFn = (route) => {
  if (!inject(CartService).guestItems().length || route.queryParamMap.has(CHECKOUT_CART_ID_PARAM)) return true;
  const router = inject(Router);
  const resume = `${APP_ROUTES.cart}?${CART_CHECKOUT_PARAM}=1`;
  return inject(AuthService).isAuthenticated()
    ? router.parseUrl(resume)
    : router.createUrlTree([APP_ROUTES.login], { queryParams: { returnUrl: resume } });
};
