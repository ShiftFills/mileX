import { Injectable, inject } from '@angular/core';
// CHANGED: CartQuantityAction and CartQuantityPayload (PUT quantity).
import {
  CartApiDetails, CartInsertPayload, CartItem, CartQuantityAction, CartQuantityPayload, CartVariantDetails, Product,
} from '@shared/models';
import { Observable, map, tap, throwError } from 'rxjs';
import { API_ENDPOINTS } from '@core/constants/api-endpoints';
import { ApiService } from '@core/services/api.service';
import { AuthService } from '@core/services/auth.service';
// CHANGED (new): PRODUCT_IMAGE can be an S3 key ("products/<file>"), shown through the S3 image API.
import { isS3ImageKey } from '@core/services/s3-image.service';
// CHANGED (new): which PRODUCT_IMAGE values a row can show by itself.
import { isDisplayableImagePath } from '@core/services/product-catalog.service';
// CHANGED (new): a row's VARIANT_IMAGE is read like the product page reads it (S3 key, or a legacy file name).
import { variantImageSource } from '@features/products/components/product-variant-selector/product-variant-selector';
// CHANGED (new): the image the customer added each line with (the Product View's big image).
import { CartImageChoice, CartImageChoiceService, cartItemLine } from './cart-image-choice.service';
const FALLBACK_IMAGE = './images/latest-gadgets.svg';
/** API name used in shopping cart error messages. */
const SHOPPING_CART = 'shopping cart';
// CHANGED: the wishlist requests (move_to_cart/get, move_to_cart/update, wishlist/save_for_later and the saved-row
// delete) are gone from here: the wishlist has its own APIs, in WishlistService (wishlist/get, wishlist/manage).

/** Request body for DELETE shopping_cart/delete: every ID comes from the cart row itself. */
interface CartDeletePayload {
  CART_ID: number;
  PRODUCT_ID: number;
  /** Sent for a row with a seller; left out for a row without one (SELLER_ID null). */
  // CHANGED: optional.
  SELLER_ID?: number;
  CUSTOMER_ID: number;
  /** Sent for a row with a variant; left out for a row without one (VARIANT_ID null). */
  PRODUCT_VARIANT_ID?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
  if ((typeof value !== 'string' && typeof value !== 'number') || !String(value).trim()) {
    return undefined;
  }
  return String(value).trim();
}

// CHANGED: `subject` names the API in the error (default: the shopping cart, as before).
function requiredId(value: unknown, label: string, subject = SHOPPING_CART): number {
  const parsed = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN;
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`The ${subject} API returned an invalid ${label}.`);
  }
  return parsed;
}

function optionalNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const parsed = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
}

// CHANGED: `subject` names the API in the error (default: the shopping cart, as before).
function amount(value: unknown, label: string, optional = false, subject = SHOPPING_CART): number {
  if (optional && (value === null || value === undefined || value === '')) return 0;
  const parsed = optionalNumber(value);
  if (parsed === undefined || parsed < 0) {
    throw new Error(`The ${subject} API returned an invalid ${label}.`);
  }
  return parsed;
}

function imageUrl(value: unknown): string {
  const path = text(value);
  if (!path) return FALLBACK_IMAGE;
  if (/^(?:https?:|blob:|data:)/i.test(path)) return path;
  return `/${path.replace(/^\/+/, '')}`;
}

/**
 * The image of a cart row: a variant's own VARIANT_IMAGE when it has one, else the product's primary image
 * (PRODUCT_IMAGE), which is also the image of a main-product row. An S3 key is kept as `imageKey` (the page loads its
 * signed URL; `imageUrl` is then the "no image" value, which is never shown); a full URL or a legacy "uploads/..." path
 * is a storefront URL. A PRODUCT_IMAGE no screen can show by itself (the backend's "products/<id>/images/<file>" paths,
 * see isDisplayableImagePath) is returned as `productImagePath`: CartService shows that product's products/get image
 * instead. A row with no image at all keeps its empty image box.
 */
// CHANGED (new): the rows showed PRODUCT_IMAGE only, so every variant of a product showed the product's image.
// CHANGED: a variant without its own image shows the product's primary image (it showed an empty box), and a
// "products/<id>/images/<file>" PRODUCT_IMAGE is no longer turned into a broken "/products/<id>/images/…" URL.
function rowImage(
  record: Record<string, unknown>,
  hasVariant: boolean,
): { imageKey?: string; imageUrl: string; productImagePath?: string } {
  if (hasVariant) {
    const variantImage = variantImageSource({ imagePath: text(record['VARIANT_IMAGE']) ?? '' });
    if (variantImage.imageKey) return { imageKey: variantImage.imageKey, imageUrl: FALLBACK_IMAGE };
    if (variantImage.imageUrl) return { imageUrl: variantImage.imageUrl };
  }
  // An S3 key is kept as imageKey (the page loads its signed URL) instead of being turned into the broken relative URL
  // "/products/<file>". Legacy paths ("uploads/products/...") keep their URL as before.
  const productImage = text(record['PRODUCT_IMAGE']);
  if (!productImage) return { imageUrl: FALLBACK_IMAGE };
  if (isS3ImageKey(productImage)) return { imageKey: productImage, imageUrl: FALLBACK_IMAGE };
  return isDisplayableImagePath(productImage)
    ? { imageUrl: imageUrl(productImage) }
    : { imageUrl: FALLBACK_IMAGE, productImagePath: productImage };
}

function optionalVariant(record: Record<string, unknown>): CartVariantDetails | undefined {
  // CHANGED: also PRODUCT_VARIANT_ID, the column shopping_cart/insert writes (shopping_cart/get sends both keys), so a
  // row whose VARIANT_ID is empty still has its variant (the wishlist heart finds the row it inserted by it).
  const id = text(record['VARIANT_ID']) ?? text(record['PRODUCT_VARIANT_ID']);
  const name = text(record['VARIANT_NAME']);
  const sku = text(record['VARIANT_SKU']);
  const barcode = text(record['BARCODE']);
  const color = text(record['COLOUR_NAME']);
  const size = text(record['SIZE_NAME']);
  // CHANGED (new): the size's ID, to tell this row from a guest's row of the same variant in another size.
  const sizeId = optionalNumber(record['SIZE_ID']);
  const material = text(record['MATERIAL_NAME']);
  if (!id && !name && !sku && !barcode && !color && !size && !material) return undefined;
  return {
    ...(id ? { id } : {}),
    ...(name ? { name } : {}),
    ...(sku ? { sku } : {}),
    ...(barcode ? { barcode } : {}),
    ...(color ? { color } : {}),
    ...(size ? { size } : {}),
    ...(sizeId !== undefined && Number.isSafeInteger(sizeId) && sizeId > 0 ? { sizeId } : {}),
    ...(material ? { material } : {}),
  };
}

function isSuccessFlag(value: unknown): boolean {
  return value === true || value === 1 ||
    (typeof value === 'string' && ['TRUE', '1', 'SUCCESS'].includes(value.trim().toUpperCase()));
}

function mapCartItem(value: unknown): CartItem {
  if (!isRecord(value)) {
    throw new Error('The shopping cart API returned an invalid cart item.');
  }

  const cartId = text(value['CART_ID']);
  const productId = requiredId(value['PRODUCT_ID'], 'product ID');
  // CHANGED: a row without a seller (the main product of a product the Admin created, which has none) is kept; an
  // invalid one is still an error.
  const rawSellerId = value['SELLER_ID'];
  const sellerId = rawSellerId === null || rawSellerId === undefined || rawSellerId === ''
    ? undefined
    : requiredId(rawSellerId, 'seller ID');
  const customerId = requiredId(value['CUSTOMER_ID'], 'customer ID');
  const quantity = requiredId(value['CART_QUANTITY'], 'cart quantity');
  const name = text(value['PRODUCT_NAME']);
  if (!cartId || !name) {
    throw new Error('The shopping cart API returned an item without a cart ID or product name.');
  }

  const unitPrice = amount(value['UNIT_PRICE'], 'unit price');
  const hasTotalAmount =
    value['TOTAL_AMOUNT'] !== undefined &&
    value['TOTAL_AMOUNT'] !== null &&
    value['TOTAL_AMOUNT'] !== '';
  const totalAmount = hasTotalAmount
    ? amount(value['TOTAL_AMOUNT'], 'total amount')
    : unitPrice * quantity;
  const mrp = amount(value['MRP'], 'MRP', true);
  const stock = optionalNumber(value['PRODUCT_STOCK_QUANTITY']);
  const maxOrderQuantity = optionalNumber(value['MAXIMUM_ORDER_QUANTITY']);
  const variant = optionalVariant(value);
  const productSku = text(value['PRODUCT_CODE_SKU']);
  const cartSku = text(value['SKU']);
  const variantText = [
    variant?.name,
    variant?.color,
    variant?.size ? `Size ${variant.size}` : undefined,
    variant?.material,
  ].filter(Boolean).join(' · ');
  const description = text(value['PRODUCT_DESCRIPTION']);
  // CHANGED: a variant row shows its variant image, else the product's primary image (see rowImage).
  const { imageKey, imageUrl: rowImageUrl, productImagePath } = rowImage(value, variant !== undefined);
  const product: Product = {
    id: String(productId),
    name,
    description: description ?? 'Product description is not available.',
    price: unitPrice,
    currency: 'INR',
    // CHANGED: the stock image for an S3 key; screens that load S3 images use imageKey instead.
    imageUrl: rowImageUrl,
    ...(imageKey ? { imageKey } : {}),
    category: 'uncategorized',
    inStock: stock === undefined || stock > 0,
    ...(productSku ? { sku: productSku } : cartSku ? { sku: cartSku } : {}),
    ...(mrp > 0 ? { originalPrice: mrp } : {}),
    ...(variantText ? { variantDetails: variantText } : {}),
    ...(stock !== undefined ? { stockLeft: stock } : {}),
    ...(maxOrderQuantity !== undefined && maxOrderQuantity > 0
      ? { maxOrderQuantity }
      : {}),
  };
  const apiDetails: CartApiDetails = {
    cartId,
    ...(sellerId !== undefined ? { sellerId } : {}),
    customerId,
    ...(cartSku ? { cartSku } : {}),
    ...(productSku ? { productSku } : {}),
    originalQuantity: quantity,
    unitPrice,
    cartDiscount: amount(value['CART_DISCOUNT'], 'cart discount', true),
    // The product's DISCOUNT column (a per-unit amount, often 0.00 even below MRP): kept as returned, but the cart
    // shows MRP − UNIT_PRICE instead (Cart.lineProductDiscount).
    productDiscount: amount(value['PRODUCT_DISCOUNT'], 'product discount', true),
    tax: amount(value['TAX'], 'tax', true),
    totalAmount,
    saveForLater: isSuccessFlag(value['SAVE_FOR_LATER']),
    ...(variant ? { variant } : {}),
    // CHANGED (new): a PRODUCT_IMAGE the row cannot show by itself; CartService shows its products/get image.
    ...(productImagePath ? { productImagePath } : {}),
  };

  return { product, quantity, apiDetails };
}

/**
 * Checks the `status` / `success` envelope of an answer and returns it. A failure it reports is thrown with its
 * `message`, else with `failure`. `subject` names the API in the errors.
 */
// CHANGED (new): split from responseRows (unchanged), for the quantity answer too.
function successfulEnvelope(response: unknown, subject: string, failure: string): Record<string, unknown> {
  if (!isRecord(response)) {
    throw new Error(`The ${subject} API returned an invalid response.`);
  }
  const status = response['status'] ?? response['STATUS'];
  const success = response['success'] ?? response['SUCCESS'];
  const message = text(response['message'] ?? response['MESSAGE']);
  const successfulStatus =
    status === undefined ||
    status === true ||
    status === 1 ||
    status === 200 ||
    status === 201 ||
    (typeof status === 'string' &&
      ['SUCCESS', 'OK', '200', '201', 'TRUE', '1'].includes(status.trim().toUpperCase()));
  if (status === undefined && success === undefined) {
    throw new Error(`The ${subject} API returned an invalid response.`);
  }
  if (
    !successfulStatus ||
    (success !== undefined && !isSuccessFlag(success))
  ) {
    throw new Error(message ?? failure);
  }
  return response;
}

/**
 * Checks the `status` / `success` envelope of a list of cart rows (shopping_cart/get) and returns its `data` rows
 * (none for `data: null`). `subject` names the API in the errors.
 */
function responseRows(response: unknown, subject: string): unknown[] {
  const envelope = successfulEnvelope(response, subject, `The ${subject} could not be loaded.`);
  const data = envelope['data'] ?? envelope['DATA'];
  if (data === null) return [];
  if (!Array.isArray(data)) {
    throw new Error(`The ${subject} API returned an invalid item list.`);
  }
  return data;
}

function mapCartResponse(response: unknown, requestedCustomerId: number): CartItem[] {
  const items = responseRows(response, SHOPPING_CART).map((item) => mapCartItem(item));
  // Verify rows match the customer ID used to request the cart.
  if (items.some((item) => item.apiDetails?.customerId !== requestedCustomerId)) {
    throw new Error('The shopping cart API returned an item for a different customer.');
  }
  return items;
}

/** API name used in the quantity answer's errors (CHANGED (new)). */
const CART_QUANTITY = 'cart quantity';

/**
 * The row's new QUANTITY in a PUT quantity answer: `{ success, message, data: { CART_ID, PRODUCT_ID, QUANTITY } }`.
 * Throws a failure the answer reports (with its message), and an answer whose data is missing, names another CART_ID
 * or PRODUCT_ID than the row's, or has no positive whole QUANTITY.
 */
// CHANGED (new)
function updatedQuantity(response: unknown, cartId: number, productId: number): number {
  const envelope = successfulEnvelope(response, CART_QUANTITY, 'The cart did not accept the new quantity.');
  const data = envelope['data'] ?? envelope['DATA'];
  if (!isRecord(data)) {
    throw new Error(`The ${CART_QUANTITY} API returned an invalid response.`);
  }
  const answeredCartId = data['CART_ID'];
  if (answeredCartId !== undefined && answeredCartId !== null && Number(answeredCartId) !== cartId) {
    throw new Error(`The ${CART_QUANTITY} API returned another cart item.`);
  }
  const answeredProductId = data['PRODUCT_ID'];
  if (answeredProductId !== undefined && answeredProductId !== null && Number(answeredProductId) !== productId) {
    throw new Error(`The ${CART_QUANTITY} API returned another product.`);
  }
  return requiredId(data['QUANTITY'], 'quantity', CART_QUANTITY);
}

const CART_ACTION_FAILURE = /\b(?:failure|failed|error|could not|unable|invalid|not found)\b/i;

/**
 * The save-for-later and delete endpoints' bodies are not documented, so accept plain text or a
 * JSON envelope. A non-2xx HTTP status already errors in HttpClient; this only catches a 2xx
 * response that reports failure.
 */
function assertCartActionSucceeded(response: string, defaultError: string): void {
  const body = response.trim();
  if (!body) return;

  if (body.startsWith('{') || body.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      parsed = undefined;
    }
    if (parsed !== undefined) {
      if (!isRecord(parsed)) return;
      const status = parsed['status'] ?? parsed['STATUS'];
      const success = parsed['success'] ?? parsed['SUCCESS'];
      const error = parsed['error'] ?? parsed['ERROR'];
      const message = text(parsed['message'] ?? parsed['MESSAGE'] ?? error);
      const failedStatus =
        status !== undefined &&
        status !== null &&
        status !== true &&
        status !== 1 &&
        status !== 200 &&
        status !== 201 &&
        !(
          typeof status === 'string' &&
          ['SUCCESS', 'OK', '200', '201', 'TRUE', '1'].includes(status.trim().toUpperCase())
        );
      const failedFlag = success !== undefined && success !== null && !isSuccessFlag(success);
      const reportedError = error === true || (typeof error === 'string' && error.trim() !== '');
      if (failedStatus || failedFlag || reportedError) {
        throw new Error(message ?? defaultError);
      }
      return;
    }
  }

  if (CART_ACTION_FAILURE.test(body)) throw new Error(body);
}

@Injectable({ providedIn: 'root' })
export class ShoppingCartService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  // CHANGED (new)
  private readonly imageChoices = inject(CartImageChoiceService);

  // CHANGED: a line added with a chosen image (addItem's `image`) shows it instead of VARIANT_IMAGE / PRODUCT_IMAGE.
  getCart(customerId: number): Observable<CartItem[]> {
    if (!Number.isSafeInteger(customerId) || customerId <= 0) {
      throw new RangeError('Customer ID must be a positive safe integer.');
    }
    return this.api
      .get<unknown>(API_ENDPOINTS.shoppingCart.get, { CUSTOMER_ID: customerId })
      .pipe(map((response) => this.imageChoices.apply(customerId, mapCartResponse(response, customerId))));
  }

  /**
   * Adds a product to the logged-in customer's cart (POST shopping_cart/insert).
   * CUSTOMER_ID is the customer ID (auth.customerId()) and CREATED_BY is the user ID
   * (auth.userId()); they are different values and are never substituted for each other.
   * The caller supplies the rest, including DISCOUNT, TAX and TOTAL_AMOUNT: no pricing rules
   * are applied here.
   * With `image` (the image the customer had on the Product View), the line shows it in the cart once it is added; the
   * insert body has no image field, so it is kept on this device (CartImageChoiceService).
   */
  // CHANGED: optional `image`.
  addItem(item: Omit<CartInsertPayload, 'CUSTOMER_ID' | 'CREATED_BY'>, image?: CartImageChoice | null): Observable<void> {
    const customerId = this.auth.customerId();
    const createdBy = this.auth.userId();
    if (customerId === undefined || createdBy === undefined) {
      return throwError(() => new Error('Sign in as a customer to add items to your cart.'));
    }

    const payload: CartInsertPayload = {
      ...item,
      CUSTOMER_ID: customerId,
      CREATED_BY: createdBy,
    };

    // CHANGED: SELLER_ID and PRODUCT_VARIANT_ID are checked when they have a value: the main product has no variant
    // (PRODUCT_VARIANT_ID null), and a product the Admin created has no seller (SELLER_ID left out).
    const ids = [
      payload.PRODUCT_ID,
      ...(payload.SELLER_ID !== undefined ? [payload.SELLER_ID] : []),
      ...(payload.PRODUCT_VARIANT_ID !== null ? [payload.PRODUCT_VARIANT_ID] : []),
      payload.QUANTITY,
      payload.CUSTOMER_ID,
      payload.CREATED_BY,
    ];
    if (ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
      return throwError(
        () => new RangeError('Product, seller, variant, quantity, customer and user IDs must be positive whole numbers.'),
      );
    }
    // CHANGED (new): SIZE is the chosen size's ID, or null for a product without sizes.
    if (payload.SIZE !== null && (!Number.isSafeInteger(payload.SIZE) || payload.SIZE <= 0)) {
      return throwError(() => new RangeError('The size ID must be a positive whole number.'));
    }

    const amounts = [payload.UNIT_PRICE, payload.DISCOUNT, payload.TAX, payload.TOTAL_AMOUNT];
    if (amounts.some((value) => !Number.isFinite(value) || value < 0)) {
      return throwError(() => new RangeError('Price, discount, tax and total amount must be valid numbers.'));
    }

    return this.api
      .postText(API_ENDPOINTS.shoppingCart.insert, payload)
      .pipe(
        map((response) => assertCartActionSucceeded(response, 'The item could not be added to the cart.')),
        // CHANGED (new): the line's image, once the row is in the cart.
        tap(() => {
          if (image) {
            this.imageChoices.remember(
              customerId,
              { productId: payload.PRODUCT_ID, variantId: payload.PRODUCT_VARIANT_ID, sizeId: payload.SIZE },
              image,
            );
          }
        }),
      );
  }

  /**
   * Deletes one cart row (DELETE shopping_cart/delete). All four IDs come from the row itself:
   * CART_ID, SELLER_ID and CUSTOMER_ID from the shopping_cart/get response, PRODUCT_ID from the product.
   */
  // CHANGED: the request is sent by deleteCartRow; payload, checks and messages are unchanged.
  removeItem(item: CartItem): Observable<void> {
    const details = item.apiDetails;
    if (!details) {
      return throwError(() => new Error('This item is not in the saved shopping cart, so it cannot be deleted through the API.'));
    }
    if (this.auth.customerId() !== details.customerId) {
      return throwError(() => new Error('This cart item does not belong to the signed-in customer.'));
    }
    // CHANGED: PRODUCT_VARIANT_ID only for a row with a variant. It was always sent, so a row without one sent NaN and
    // Remove failed with "Cart, product, seller and customer IDs must be positive safe integers." before any request.
    const variantId = details.variant?.id;
    // CHANGED: SELLER_ID only for a row with a seller, as PRODUCT_VARIANT_ID.
    return this.deleteCartRow({
      CART_ID: Number(details.cartId),
      PRODUCT_ID: Number(item.product.id),
      ...(details.sellerId !== undefined ? { SELLER_ID: details.sellerId } : {}),
      CUSTOMER_ID: details.customerId,
      ...(variantId !== undefined ? { PRODUCT_VARIANT_ID: Number(variantId) } : {}),
    }, 'The item could not be removed from the cart.').pipe(
      // CHANGED (new): a line that left the cart no longer keeps its image (added again, it gets the new one).
      tap(() => this.imageChoices.forget(details.customerId, cartItemLine(item))),
    );
  }

  /**
   * Changes one cart row's quantity by one unit (PUT quantity `{ CART_ID, ACTION }`, ACTION "INCREASE" or "DECREASE")
   * and emits the row's new QUANTITY as the backend answers it. The CART_ID is the row's own (shopping_cart/get), never
   * its PRODUCT_ID. Nothing is sent for a row that is not in the saved cart (no CART_ID) or that belongs to another
   * customer; an answer that reports a failure, names another cart row or product, or has no valid QUANTITY is an error.
   */
  // CHANGED (new)
  changeQuantity(item: CartItem, action: CartQuantityAction): Observable<number> {
    const details = item.apiDetails;
    if (!details) {
      return throwError(() => new Error('This item is not in the saved shopping cart, so its quantity cannot be changed through the API.'));
    }
    if (this.auth.customerId() !== details.customerId) {
      return throwError(() => new Error('This cart item does not belong to the signed-in customer.'));
    }
    const payload: CartQuantityPayload = { CART_ID: Number(details.cartId), ACTION: action };
    if (!Number.isSafeInteger(payload.CART_ID) || payload.CART_ID <= 0) {
      return throwError(() => new RangeError('The cart ID must be a positive whole number.'));
    }
    return this.api
      .put<unknown>(API_ENDPOINTS.shoppingCart.quantity, payload)
      .pipe(map((response) => updatedQuantity(response, payload.CART_ID, Number(item.product.id))));
  }

  private deleteCartRow(payload: CartDeletePayload, defaultError: string): Observable<void> {
    if (Object.values(payload).some((id) => !Number.isSafeInteger(id) || id <= 0)) {
      return throwError(() => new RangeError('Cart, product, seller and customer IDs must be positive safe integers.'));
    }
    return this.api
      .deleteText(API_ENDPOINTS.shoppingCart.delete, payload)
      .pipe(map((response) => assertCartActionSucceeded(response, defaultError)));
  }
}
