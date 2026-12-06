import type { StepperStep } from '@shared/components/stepper/stepper';

/** Orders above this subtotal ship free (matches the storefront header banner). */
export const FREE_SHIPPING_THRESHOLD = 999;

/**
 * Query parameter of a single-product checkout (Buy Now): `?cartId=<CART_ID>` on Delivery Address and Payment orders
 * only that cart row. Without it the whole cart is ordered (Cart → Proceed to Checkout).
 */
// CHANGED (new)
export const CHECKOUT_CART_ID_PARAM = 'cartId';

/**
 * Query parameter of the cart URL a guest returns to after Login from Proceed to Checkout (`/cart?checkout=1`): the
 * rows they added as a guest are moved into their cart, then checkout continues.
 */
// CHANGED (new)
export const CART_CHECKOUT_PARAM = 'checkout';

/** A CART_ID in the checkout URL must be a positive whole number. */
// CHANGED: moved here from the Payment page, so Delivery Address checks it the same way.
export const CART_ID_PATTERN = /^[1-9]\d{0,14}$/;

/** Indian PIN code: six digits, not starting with 0. */
export const PINCODE_PATTERN = /^[1-9]\d{5}$/;

/** Indian mobile number: ten digits starting with 6-9. */
export const MOBILE_PATTERN = /^[6-9]\d{9}$/;

/** Steps shown in the cart / address page headers. */
export const CHECKOUT_STEPS: readonly StepperStep[] = [
  { label: 'Cart' },
  { label: 'Address' },
  { label: 'Payment' },
];
