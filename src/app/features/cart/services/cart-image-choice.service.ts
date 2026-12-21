import { Injectable, inject } from '@angular/core';
import { STORAGE_KEYS } from '@core/constants/storage-keys';
import { PRODUCT_FALLBACK_IMAGE } from '@core/services/product-catalog.service';
import { ProductImageSource } from '@core/services/product-image-display.service';
import { isS3ImageKey } from '@core/services/s3-image.service';
import { StorageService } from '@core/services/storage.service';
import { CartItem, Product } from '@shared/models';

// CHANGED (new): a cart row shows the image the customer had in the Product View's big image when they added it.

/**
 * The image a cart row shows: an S3 key (its signed URL expires, so it is never kept), else a legacy path or URL.
 * Shown through ProductImageDisplayService like any product image.
 */
export type CartImageChoice = Pick<ProductImageSource, 'imageKey' | 'imagePath' | 'imageUrl'>;

/** One cart line: a product, its variant and size (shopping_cart keeps one row per line). */
export interface CartLine {
  productId: number | string;
  variantId?: number | string | null;
  sizeId?: number | null;
}

interface StoredChoice extends CartImageChoice {
  /** Date.now() when it was saved. */
  savedAt: number;
}

/** The newest choices kept (one per line the customer added); older ones are dropped. */
const MAX_CHOICES = 200;

function lineKey(customerId: number, line: CartLine): string {
  return `${customerId}:${line.productId}:${line.variantId ?? ''}:${line.sizeId ?? ''}`;
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/**
 * The usable image fields of `value` (an S3 key, a legacy path, an image URL other than the catalog's stock image),
 * or null when it has none.
 */
export function cartImageChoice(value: unknown): CartImageChoice | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  const imageKey = nonEmpty(record['imageKey']);
  const imagePath = nonEmpty(record['imagePath']);
  const imageUrl = nonEmpty(record['imageUrl']);
  const choice: CartImageChoice = {
    ...(imageKey && isS3ImageKey(imageKey) ? { imageKey } : {}),
    ...(imagePath ? { imagePath } : {}),
    ...(imageUrl && imageUrl !== PRODUCT_FALLBACK_IMAGE ? { imageUrl } : {}),
  };
  return Object.keys(choice).length ? choice : null;
}

/** `product` showing `image` instead of its own image. */
export function withCartImage<T extends Product>(product: T, image: CartImageChoice): T {
  const shown: T = { ...product, imageUrl: image.imageUrl ?? PRODUCT_FALLBACK_IMAGE };
  delete shown.imageKey;
  delete shown.imagePath;
  if (image.imageKey) shown.imageKey = image.imageKey;
  if (image.imagePath) shown.imagePath = image.imagePath;
  return shown;
}

/**
 * The image each of a customer's cart lines shows, as chosen on the Product View. shopping_cart/insert has no image
 * field (shopping_cart/get sends PRODUCT_IMAGE and VARIANT_IMAGE only), so the choice is kept on this device
 * (STORAGE_KEYS.cartImages), per customer and line, and put on the rows each time the cart is read. A line without a
 * choice (added elsewhere, or before choices were kept) shows the image shopping_cart/get gives it.
 */
@Injectable({ providedIn: 'root' })
export class CartImageChoiceService {
  private readonly storage = inject(StorageService);

  /** Keeps `image` as the image of this customer's line (replacing an earlier choice for it). */
  remember(customerId: number, line: CartLine, image: CartImageChoice): void {
    const choice = cartImageChoice(image);
    if (!choice) return;
    const choices = { ...this.read(), [lineKey(customerId, line)]: { ...choice, savedAt: Date.now() } };
    const newest = Object.entries(choices)
      .sort(([, a], [, b]) => b.savedAt - a.savedAt)
      .slice(0, MAX_CHOICES);
    this.storage.setSession(STORAGE_KEYS.cartImages, Object.fromEntries(newest));
  }

  /** Drops the choice for this customer's line (it left the cart). */
  forget(customerId: number, line: CartLine): void {
    const choices = this.read();
    const key = lineKey(customerId, line);
    if (!(key in choices)) return;
    delete choices[key];
    this.storage.setSession(STORAGE_KEYS.cartImages, choices);
  }

  /** The customer's rows, each line with a kept choice showing that image. */
  // CHANGED: also a variant row whose shopping_cart/get row has no image of its own (VARIANT_IMAGE null): a variant
  // whose images are only in product_variant/get's IMAGES list lost the image it was added with and showed an empty box.
  apply(customerId: number, items: CartItem[]): CartItem[] {
    const choices = this.read();
    if (!Object.keys(choices).length) return items;
    return items.map((item) => {
      const choice = choices[lineKey(customerId, cartItemLine(item))];
      return choice ? { ...item, product: withCartImage(item.product, choice) } : item;
    });
  }

  private read(): Record<string, StoredChoice> {
    const stored = this.storage.getSession<unknown>(STORAGE_KEYS.cartImages);
    if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return {};
    const choices: Record<string, StoredChoice> = {};
    for (const [key, value] of Object.entries(stored as Record<string, unknown>)) {
      const choice = cartImageChoice(value);
      const savedAt = (value as Record<string, unknown>)['savedAt'];
      if (choice && typeof savedAt === 'number') choices[key] = { ...choice, savedAt };
    }
    return choices;
  }
}

/** The line of a customer's cart row (shopping_cart/get): its product, VARIANT_ID and SIZE_ID. */
export function cartItemLine(item: CartItem): CartLine {
  const variant = item.apiDetails?.variant;
  return { productId: item.product.id, variantId: variant?.id ?? null, sizeId: variant?.sizeId ?? null };
}
