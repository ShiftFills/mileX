import { TestBed } from '@angular/core/testing';
import { STORAGE_KEYS } from '@core/constants/storage-keys';
import { CartItem } from '@shared/models';
import { CartImageChoiceService, cartImageChoice, withCartImage } from './cart-image-choice.service';

// CHANGED (new): the image each cart line was added with (the Product View's big image).
function row(productId: string, variantId?: string, sizeId?: number, image: Partial<CartItem['product']> = {}): CartItem {
  return {
    product: {
      id: productId, name: `Product ${productId}`, description: '', price: 100, currency: 'INR', category: '',
      inStock: true, imageUrl: './images/latest-gadgets.svg', imageKey: `variants/v${variantId ?? 0}.png`, ...image,
    },
    quantity: 1,
    apiDetails: {
      cartId: `${productId}${variantId ?? ''}`, sellerId: 1, customerId: 4, originalQuantity: 1, unitPrice: 100,
      cartDiscount: 0, productDiscount: 0, tax: 0, totalAmount: 100, saveForLater: false,
      ...(variantId ? { variant: { id: variantId, ...(sizeId ? { sizeId } : {}) } } : {}),
    },
  };
}

describe('CartImageChoiceService', () => {
  let service: CartImageChoiceService;

  beforeEach(() => {
    localStorage.clear();
    service = TestBed.inject(CartImageChoiceService);
  });

  afterEach(() => localStorage.clear());

  const images = (items: CartItem[]) =>
    items.map(({ product }) => ({ imageKey: product.imageKey, imagePath: product.imagePath, imageUrl: product.imageUrl }));

  it('shows the image each line was added with, by customer, product, variant and size', () => {
    service.remember(4, { productId: 7, variantId: 71, sizeId: 2 }, { imageKey: 'products/main.png', imageUrl: './images/latest-gadgets.svg' });
    service.remember(4, { productId: 7, variantId: 72, sizeId: null }, { imageUrl: '/uploads/white.png' });
    service.remember(9, { productId: 8, variantId: 81, sizeId: null }, { imageKey: 'products/other.png' });

    const items = [row('7', '71', 2), row('7', '72'), row('7', '71', 3), row('8', '81')];
    expect(images(service.apply(4, items))).toEqual([
      { imageKey: 'products/main.png', imagePath: undefined, imageUrl: './images/latest-gadgets.svg' },
      { imageKey: undefined, imagePath: undefined, imageUrl: '/uploads/white.png' },
      // Another size of the same variant, and another customer's line: as shopping_cart/get sent them.
      { imageKey: 'variants/v71.png', imagePath: undefined, imageUrl: './images/latest-gadgets.svg' },
      { imageKey: 'variants/v81.png', imagePath: undefined, imageUrl: './images/latest-gadgets.svg' },
    ]);
    // Only the S3 key is kept, never a signed URL.
    expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.cartImages) ?? '{}')['4:7:71:2']).toMatchObject({ imageKey: 'products/main.png' });
  });

  it('replaces a line\'s image when it is added again, and drops it when the line leaves the cart', () => {
    service.remember(4, { productId: 7, variantId: 71 }, { imageKey: 'products/main.png' });
    service.remember(4, { productId: 7, variantId: 71 }, { imageKey: 'variants/blue.png' });
    expect(service.apply(4, [row('7', '71')])[0].product.imageKey).toBe('variants/blue.png');

    service.forget(4, { productId: '7', variantId: '71', sizeId: null });
    expect(service.apply(4, [row('7', '71')])[0].product.imageKey).toBe('variants/v71.png');
  });

  // CHANGED (new): a variant whose images are only in product_variant/get IMAGES has no image in its cart row.
  it('shows the chosen image on a variant line whose row has no image of its own', () => {
    const WHITE = 'https://bucket.example/products/7/variants/71/images/white.png';
    service.remember(4, { productId: 7, variantId: 71 }, { imageUrl: WHITE, imagePath: WHITE });
    const bare = row('7', '71', undefined, { imageKey: undefined });
    expect(images(service.apply(4, [bare]))).toEqual([{ imageKey: undefined, imagePath: WHITE, imageUrl: WHITE }]);
  });

  it('keeps the newest 200 choices', () => {
    for (let id = 1; id <= 201; id++) service.remember(4, { productId: id, variantId: 1 }, { imageKey: `products/${id}.png` });
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEYS.cartImages) ?? '{}') as Record<string, unknown>;
    expect(Object.keys(stored)).toHaveLength(200);
    expect(stored['4:201:1:']).toBeDefined();
  });

  it('ignores stored values that are not image choices', () => {
    localStorage.setItem(STORAGE_KEYS.cartImages, JSON.stringify({
      '4:7:71:': { imageKey: 'not-a-key', savedAt: 1 },
      '4:7:72:': { imageKey: 'products/a.png' },
      '4:7:73:': 'products/b.png',
    }));
    const items = [row('7', '71'), row('7', '72'), row('7', '73')];
    expect(service.apply(4, items)).toEqual(items);

    localStorage.setItem(STORAGE_KEYS.cartImages, '[1, 2]');
    expect(service.apply(4, items)).toEqual(items);
  });

  it('reads an image choice from a product, without the catalog\'s stock image', () => {
    expect(cartImageChoice({ imageKey: 'products/a.png', imageUrl: './images/latest-gadgets.svg', name: 'x' })).toEqual({ imageKey: 'products/a.png' });
    expect(cartImageChoice({ imagePath: 'uploads/products/a.png' })).toEqual({ imagePath: 'uploads/products/a.png' });
    expect(cartImageChoice({ imageUrl: './images/latest-gadgets.svg' })).toBeNull();
    expect(cartImageChoice(null)).toBeNull();

    const shown = withCartImage(row('7', '71').product, { imagePath: 'uploads/products/a.png' });
    expect([shown.imageKey, shown.imagePath, shown.imageUrl]).toEqual([undefined, 'uploads/products/a.png', './images/latest-gadgets.svg']);
    expect('imageKey' in shown).toBe(false);
  });
});
