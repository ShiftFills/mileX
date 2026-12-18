import { Product } from './product.model';

export interface CartVariantDetails {
  id?: string;
  name?: string;
  sku?: string;
  barcode?: string;
  color?: string;
  size?: string;
  /** The size's ID (SIZE_ID of shopping_cart/get; SIZE_ID of sizes/get for a guest's row). */
  // CHANGED (new): to tell a guest's row from a customer's row of the same variant in another size.
  sizeId?: number;
  material?: string;
}

/**
 * A guest's cart row (no account yet, so not in shopping_cart): what shopping_cart/insert needs once they sign in,
 * except CUSTOMER_ID and CREATED_BY, which only a signed-in customer has. The row's product (a copy of the product
 * page's values: name, image, the variant's price and stock) is kept with it, so the cart shows it after a reload.
 */
// CHANGED (new): a guest adds to the cart without signing in; Proceed to Checkout signs them in and moves these rows
// into their cart.
export interface GuestCartDetails {
  /** PRODUCT_VARIANT_ID; null for the main product (no variant selected). */
  // CHANGED: null for the main product.
  variantId: number | null;
  /** SELLER_ID; null when the product has none (one the Admin created). */
  // CHANGED: null when there is none.
  sellerId: number | null;
  /** SIZE: the chosen size's SIZE_ID; null for a product without sizes. */
  sizeId: number | null;
  /** UNIT_PRICE (the variant's price, else the product's). */
  unitPrice: number;
  /** What the cart shows under the name (variant, colour, size, material). */
  variant?: CartVariantDetails;
  /** Date.now() when it was first added. */
  addedAt: number;
  /**
   * CUSTOMER_ID of the cart this row was kept from at sign-out (CartService); absent for a row added as a guest. Only
   * that customer's account takes it back when they sign in again.
   */
  // CHANGED (new): signing out keeps the customer's cart on this device.
  fromCustomerId?: number;
}

export interface CartApiDetails {
  cartId: string;
  /** SELLER_ID; absent when the row has none (a main product the Admin created). */
  // CHANGED: optional.
  sellerId?: number;
  customerId: number;
  cartSku?: string;
  productSku?: string;
  originalQuantity: number;
  unitPrice: number;
  cartDiscount: number;
  productDiscount: number;
  tax: number;
  totalAmount: number;
  saveForLater: boolean;
  variant?: CartVariantDetails;
  /**
   * PRODUCT_IMAGE when the row cannot show it by itself (the backend's "products/<id>/images/<file>" paths, which
   * s3/images cannot sign): CartService shows the product's image from products/get (its IMAGES entry) instead.
   */
  // CHANGED (new)
  productImagePath?: string;
}

export interface CartItem {
  product: Product;
  quantity: number;
  apiDetails?: CartApiDetails;
  /** CUSTOMER_ID that owns an on-device row added while signed in (not yet saved through the cart API). */
  localCustomerId?: number;
  /** Set on a guest's row (never with apiDetails). */
  // CHANGED (new)
  guest?: GuestCartDetails;
}

// CHANGED: WishlistRow and WishlistPage (move_to_cart/get rows) are replaced by wishlist.model.ts (wishlist/get).

/**
 * Request body for POST shopping_cart/insert.
 * Field names match the backend exactly (note QUANTITY here, while shopping_cart/get
 * returns the same value as CART_QUANTITY).
 */
export interface CartInsertPayload {
  PRODUCT_ID: number;
  /** Left out when the product has no seller (one the Admin created). */
  // CHANGED: optional.
  SELLER_ID?: number;
  /** The variant the customer selected; null for the main product (no variant selected). */
  // CHANGED: null for the main product.
  PRODUCT_VARIANT_ID: number | null;
  // CHANGED (new): the chosen size's ID (SIZE_ID of sizes/get, sent on the variant row); null for a product without sizes.
  SIZE: number | null;
  QUANTITY: number;
  UNIT_PRICE: number;
  DISCOUNT: number;
  TAX: number;
  TOTAL_AMOUNT: number;
  CUSTOMER_ID: number;
  CREATED_BY: number;
}

/** What PUT quantity does to a cart row: one unit more, or one unit less. */
// CHANGED (new)
export type CartQuantityAction = 'INCREASE' | 'DECREASE';

/** Request body for PUT quantity: the cart row (its CART_ID from shopping_cart/get, never its PRODUCT_ID). */
// CHANGED (new)
export interface CartQuantityPayload {
  CART_ID: number;
  ACTION: CartQuantityAction;
}