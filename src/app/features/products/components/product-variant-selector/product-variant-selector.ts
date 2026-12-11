import { CurrencyPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, ElementRef, afterRenderEffect, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { ProductVariant } from '@features/admin/services/product-variant.service';
import { ProductImageSource } from '@core/services/product-image-display.service';
import { isS3ImageKey } from '@core/services/s3-image.service';
import { BadgeTone } from '@shared/components/badge/badge';
import { uploadsUrl } from '@shared/utils/product-image-url';

/**
 * Storefront URL of a variant image. A legacy VARIANT_IMAGE is only a file name, so it is served from
 * /uploads/<file name> (the same rule the project uses for return images and seller documents).
 * Full URLs and absolute paths are kept as they are. Returns '' when the variant has no image, and for an S3 image
 * key ("variants/<file name>"), whose URL comes from the S3 API (see variantImageSource).
 */
// CHANGED (new): storefront only; the shared variant reader keeps VARIANT_IMAGE as sent.
// CHANGED: '' for an S3 key (it used to become a broken "/uploads/variants/..." URL).
type VariantImageLike = Pick<ProductVariant, 'imagePath'> & { images?: ProductVariant['images'] };

export function variantImageUrl(variant: VariantImageLike): string {
  const path = variant.imagePath.trim() || variant.images?.find((image) => image.imageUrl || image.imagePath)?.imageUrl ||
    variant.images?.find((image) => image.imagePath)?.imagePath || '';
  if (!path || isS3ImageKey(path)) return '';
  if (/^(?:https?:|blob:|data:)/i.test(path)) return path;
  if (path.startsWith('/')) return uploadsUrl(path);
  const uploadPath = path.startsWith('uploads/') ? path : `uploads/${path}`;
  return uploadsUrl(`/${uploadPath
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/')}`);
}

/**
 * A variant's image as ProductImageDisplayService reads it: its S3 key, or the legacy /uploads URL.
 * Empty when the variant has no image.
 */
// CHANGED (new): used by the Product Variants page and the All Products Variants dialog.
export function variantImageSource(variant: VariantImageLike): ProductImageSource {
  const firstImage = variant.images?.find((image) => image.imageKey || image.imagePath || image.imageUrl);
  if (!variant.imagePath.trim() && firstImage) return firstImage;
  const path = variant.imagePath.trim();
  if (isS3ImageKey(path)) return { imageKey: path };
  const url = variantImageUrl(variant);
  return url ? { imageUrl: url } : {};
}

// CHANGED (new): variant display helpers shared by the selector and the selected-variant card.

/** The variant attributes a customer can choose by, in display order. */
export type VariantOptionKey = 'colour' | 'size' | 'material';

export const VARIANT_OPTIONS: readonly { key: VariantOptionKey; label: string }[] = [
  { key: 'colour', label: 'Colour' },
  { key: 'size', label: 'Size' },
  { key: 'material', label: 'Material' },
];

/** Products with this many units or fewer show "Only N left" (same limit as the Product View's stock badge). */
const LOW_STOCK_LIMIT = 5;

/** Trimmed text, or '' for null, empty or the variant reader's '—' placeholder. */
export function variantText(value: string | null | undefined): string {
  const text = value?.trim() ?? '';
  return text === '—' ? '' : text;
}

/**
 * The display value of one variant attribute: COLOUR_NAME / SIZE_NAME / MATERIAL_NAME, else
 * COLOR / SIZE / MATERIAL when that is text rather than a numeric lookup ID. '' when neither is set.
 */
export function variantOptionValue(variant: ProductVariant, key: VariantOptionKey): string {
  const [name, raw] =
    key === 'colour'
      ? [variant.colorName, variant.color]
      : key === 'size'
        ? [variant.sizeName, variant.size]
        : [variant.materialName, variant.material];
  const fallback = variantText(raw);
  return variantText(name) || (/^\d+$/.test(fallback) ? '' : fallback);
}

/** The variant's attribute values joined like "Brown / M / Leather" ('' when it has none). */
export function variantOptionsLabel(variant: ProductVariant): string {
  return VARIANT_OPTIONS.map(({ key }) => variantOptionValue(variant, key))
    .filter(Boolean)
    .join(' / ');
}

function variantCardIdentity(variant: ProductVariant): string {
  const imageSource = variantImageSource(variant);
  return JSON.stringify([
    variant.name.trim().replace(/\s+/g, ' ').toLowerCase(),
    variantOptionsLabel(variant).trim().replace(/\s+/g, ' ').toLowerCase(),
    variant.price,
    variant.stock,
    imageSource.imageKey ?? imageSource.imageUrl ?? imageSource.imagePath ?? '',
  ]);
}

/**
 * True when the variant has a size (SIZE_NAME, SIZE as text, or a size ID): the customer has to choose it before
 * buying.
 */
// CHANGED (new)
// CHANGED: a size ID alone counts too (its name comes from withSizeNames).
export function variantHasSize(variant: ProductVariant): boolean {
  return variantOptionValue(variant, 'size') !== '' || variant.sizeId !== null;
}

// ---- CHANGED (new): sizes are for clothing only ----

/**
 * Category names of clothing / apparel, whose products are bought by size. The store's category list (public
 * all_category/get) has "Fashion" for clothing and "Electronics"; matched by name, not by CATEGORY_ID.
 */
const CLOTHING_CATEGORY = /\b(?:fashion|clothing|clothes|apparel|garments?)\b/i;

/** True when a category with this name is clothing, so its products need a size. */
export function isClothingCategory(name: string): boolean {
  return CLOTHING_CATEGORY.test(name);
}

/**
 * Whether `product` is clothing: from its CATEGORY_NAME, else the name its CATEGORY_ID ("category-2") has in
 * `categories` (the category list). Null when its category's name is not known.
 */
export function productIsClothing(
  product: { category: string; categoryName?: string },
  categories: readonly { id: string; label: string }[],
): boolean | null {
  const name =
    product.categoryName?.trim() ||
    categories.find((category) => `category-${category.id}` === product.category)?.label.trim() ||
    '';
  return name ? isClothingCategory(name) : null;
}

/** The variant without its size: a product that is not clothing shows no sizes and sends none (SIZE null). */
export function withoutSize(variant: ProductVariant): ProductVariant {
  return variantHasSize(variant) ? { ...variant, size: '', sizeName: '', sizeId: null } : variant;
}

/** True when a variant has a size ID but no size name (no SIZE_NAME, and SIZE is the ID). */
// CHANGED (new)
export function needsSizeName(variant: ProductVariant): boolean {
  return variant.sizeId !== null && variantOptionValue(variant, 'size') === '';
}

/**
 * Names the sizes of variants that have a size ID but no size name: the name from `names` (SIZE_ID → SIZE_NAME of
 * sizes/get), else the variant's own name ("Charcoal S"), so every size has a button.
 */
// CHANGED (new)
export function withSizeNames(
  variants: readonly ProductVariant[],
  names: ReadonlyMap<number, string>,
): ProductVariant[] {
  return variants.map((variant) =>
    variant.sizeId !== null && needsSizeName(variant)
      ? { ...variant, sizeName: names.get(variant.sizeId) ?? variant.name }
      : variant,
  );
}

/**
 * True when `variant` has `selected`'s colour and material (its size aside): one of the sizes offered with the
 * selected colour. Null `selected`: every variant.
 */
// CHANGED (new)
export function sameExceptSize(variant: ProductVariant, selected: ProductVariant | null): boolean {
  return !selected || VARIANT_OPTIONS.every(({ key }) => key === 'size' || sameOption(variant, selected, key));
}

/**
 * What the selector emits: the variant chosen, and whether the customer chose its size (a size chip, a variant card, or
 * a colour that keeps the size they had chosen and is in stock in it). False means only its colour was chosen: the page
 * shows that colour (image, price) and waits for a size before Add to Cart / Buy Now.
 */
// CHANGED (new)
export interface VariantChoice {
  id: string;
  sizeChosen: boolean;
}

export interface MainProductDetails {
  name: string;
  price: number;
  inStock: boolean;
  stockLeft?: number;
}

export function variantStockStatus(stock: number): { label: string; tone: BadgeTone } {
  if (stock <= 0) return { label: 'Out of stock', tone: 'danger' };
  if (stock <= LOW_STOCK_LIMIT) return { label: `Only ${stock} left`, tone: 'warning' };
  return { label: 'In stock', tone: 'success' };
}

const CSS_WIDE_KEYWORDS = new Set(['inherit', 'initial', 'unset', 'revert', 'currentcolor']);

/** A CSS colour for a colour swatch: a hex COLOR, else the colour name (or its last word, "Navy Blue" -> blue). */
function swatchColor(variant: ProductVariant, label: string): string {
  for (const candidate of [variant.color, label, label.split(/\s+/).pop() ?? '']) {
    const text = variantText(candidate);
    if (/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(text)) return text;
    const name = text.toLowerCase().replace(/[^a-z]/g, '');
    if (name && !CSS_WIDE_KEYWORDS.has(name) && typeof CSS !== 'undefined' && CSS.supports?.('color', name)) {
      return name;
    }
  }
  return '';
}

/**
 * - available: a variant with this value and the other selected values is in stock
 * - out: such a variant exists but is out of stock
 * - unavailable: no variant has this value with the other selected values (choosing it changes them)
 * CHANGED: the selected size is not one of the "other selected values" of a colour or material (the size is chosen
 * after them), and a size is only listed when it comes in the selected colour and material.
 */
type ChoiceStatus = 'available' | 'out' | 'unavailable';

interface OptionChoice {
  value: string;
  selected: boolean;
  status: ChoiceStatus;
  /** CSS colour of a colour swatch ('' shows the colour's initial instead). */
  swatch: string;
  /** A size of the size list (sizeOptions): its SIZE_ID. Absent for a variant's own value. */
  // CHANGED (new)
  sizeId?: number;
}

/** One size of the size list (Admin → Size Management, sizes/get): SIZE_ID and SIZE_NAME. */
// CHANGED (new)
export interface SizeOption {
  id: number;
  name: string;
}

interface OptionGroup {
  key: VariantOptionKey;
  label: string;
  /** The selected variant's value ('' when it has none). */
  selected: string;
  choices: readonly OptionChoice[];
}

/**
 * True when two variants do not contradict each other on the given attribute:
 * an attribute only one of them has (or neither) does not count against the match.
 */
function sameOption(a: ProductVariant, b: ProductVariant, key: VariantOptionKey): boolean {
  const first = variantOptionValue(a, key);
  const second = variantOptionValue(b, key);
  return !first || !second || first === second;
}

/**
 * Variant selection on the Product View, above Quantity and Add to Cart: colour swatches,
 * size and material chips (only for attributes the product's variants have), and one card per
 * variant with its image, price and stock.
 */
// CHANGED: was a row of variant chips. Its own component so its styles stay out of product-detail.scss (style budget).
@Component({
  selector: 'app-product-variant-selector',
  imports: [CurrencyPipe],
  templateUrl: './product-variant-selector.html',
  styleUrl: './product-variant-selector.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProductVariantSelector {
  /** The variants a customer can choose; the page passes only this product's ACTIVE ones. */
  readonly variants = input.required<readonly ProductVariant[]>();
  readonly selectedId = input<string | null>(null);
  /** Shown on a card whose variant has no image or whose image fails to load (the product image). */
  // CHANGED (new)
  readonly fallbackImage = input('');
  /** Image URLs the page resolved, by variant ID (signed S3 URLs); used before the variant's own legacy URL. */
  // CHANGED (new)
  readonly imageUrls = input<ReadonlyMap<string, string>>(new Map());
  /**
   * False while the customer has not chosen a size for the selected variant's colour: no size, card or variant name is
   * shown as selected. Only read when the selected variant has a size.
   */
  // CHANGED (new)
  readonly sizeChosen = input(true);
  /** Shown under the sizes (e.g. "Please select a size." after Add to Cart without one). */
  // CHANGED (new)
  readonly sizeError = input('');
  /**
   * A clothing product: its Size section is always shown, with "No sizes available" when the selected colour has
   * none (its variants were saved without a size).
   */
  // CHANGED (new)
  readonly sizeRequired = input(false);
  /**
   * The sizes to offer when the selected colour's variants have none of their own (a clothing product whose variants
   * were saved without a size): the size list's active sizes. A choice emits sizeIdChange; the variant stays as it is.
   */
  // CHANGED (new)
  readonly sizeOptions = input<readonly SizeOption[]>([]);
  /** The SIZE_ID chosen from sizeOptions (null: none yet). */
  // CHANGED (new)
  readonly chosenSizeId = input<number | null>(null);
  /** Shown under Size when there are no sizes to choose (e.g. "No sizes available right now."). */
  // CHANGED (new)
  readonly sizeNote = input('No sizes available right now.');
  /** The main product's image, shown once beside its variant cards. */
  readonly mainImage = input('');
  /** Details shown on the main product choice, matching the variant cards. */
  readonly mainProduct = input<MainProductDetails | null>(null);
  /** Emits the VARIANT_ID the customer chose, and whether they chose its size. */
  // CHANGED: was the VARIANT_ID alone.
  readonly selectedChange = output<VariantChoice>();
  /** Emits the SIZE_ID chosen from sizeOptions. */
  // CHANGED (new)
  readonly sizeIdChange = output<number>();
  /** The customer returned to the main product without a variant. */
  readonly mainSelected = output<void>();

  protected readonly selected = computed(
    () => this.variants().find((variant) => variant.id === this.selectedId()) ?? null,
  );
  /** The selected variant once the customer chose it completely (its size too, when it has one); else null. */
  // CHANGED (new)
  protected readonly chosen = computed(() => {
    const selected = this.selected();
    return selected && (this.sizeChosen() || !variantHasSize(selected)) ? selected : null;
  });

  // CHANGED (new): one group per attribute that at least one variant has, with each distinct value once.
  // CHANGED: sizes are only those of the selected colour and material, and none is selected until the customer
  // chooses one; a colour or material is offered whatever the selected size.
  protected readonly groups = computed<readonly OptionGroup[]>(() => {
    const variants = this.variants();
    const selected = this.selected();
    const chosen = this.chosen();
    return VARIANT_OPTIONS.map(({ key, label }) => {
      const offered = key === 'size' ? variants.filter((variant) => sameExceptSize(variant, selected)) : variants;
      const values = new Map<string, ProductVariant>();
      for (const variant of offered) {
        const value = variantOptionValue(variant, key);
        if (value && !values.has(value)) values.set(value, variant);
      }
      const shown = key === 'size' ? chosen : selected;
      const choices = [...values].map(([value, first]): OptionChoice => {
        const matching = offered.filter(
          (variant) =>
            variantOptionValue(variant, key) === value &&
            (!selected ||
              VARIANT_OPTIONS.every((other) => other.key === key || other.key === 'size' || sameOption(variant, selected, other.key))),
        );
        return {
          value,
          selected: !!shown && variantOptionValue(shown, key) === value,
          status: !matching.length ? 'unavailable' : matching.some((variant) => variant.stock > 0) ? 'available' : 'out',
          swatch: key === 'colour' ? swatchColor(first, value) : '',
        };
      });
      // CHANGED: the size list's sizes when the selected colour has none of its own.
      if (key === 'size' && !choices.length && this.sizeOptions().length) return this.listedSizeGroup(label);
      return { key, label, selected: shown ? variantOptionValue(shown, key) : '', choices };
      // CHANGED: a clothing product keeps its Size section even without sizes.
    }).filter((group) => group.choices.length > 0 || (group.key === 'size' && this.sizeRequired()));
  });

  // CHANGED (new): variant cards, with visually duplicate API rows collapsed to one choice.
  // CHANGED: shown for a single variant too (they were hidden unless there were two or more, so a product with one
  // variant showed no variant at all).
  protected readonly cards = computed(() => {
    const seen = new Set<string>();
    const chosen = this.chosen();
    const chosenIdentity = chosen ? variantCardIdentity(chosen) : null;
    return this.variants().flatMap((variant) => {
      const options = variantOptionsLabel(variant);
      const identity = variantCardIdentity(variant);
      if (seen.has(identity)) return [];
      seen.add(identity);
      return [{
        variant,
        image: this.imageFor(variant),
        options,
        stock: variantStockStatus(variant.stock),
        selected: identity === chosenIdentity,
      }];
    });
  });
  protected readonly chosenName = computed(() => this.chosen()?.name ?? '');
  protected readonly mainProductStock = computed(() => {
    const product = this.mainProduct();
    if (!product) return null;
    if (product.stockLeft !== undefined) return variantStockStatus(product.stockLeft);
    return product.inStock
      ? { label: 'In stock', tone: 'success' as const }
      : { label: 'Out of stock', tone: 'danger' as const };
  });

  /** Variants whose image failed to load; their cards show the fallback image. */
  private readonly brokenImages = signal<ReadonlySet<string>>(new Set());

  private readonly cardStrip = viewChild<ElementRef<HTMLElement>>('cardStrip');
  // CHANGED (new): for focusSizes.
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    // CHANGED (new): keeps the selected card visible in the sideways-scrolling strip (e.g. after choosing a colour).
    // Only the strip scrolls; the page itself never moves.
    afterRenderEffect(() => {
      this.selectedId();
      const strip = this.cardStrip()?.nativeElement;
      const card = strip?.querySelector<HTMLElement>('.variant-selector__card.is-active');
      if (!strip || !card) return;
      if (card.offsetLeft < strip.scrollLeft) {
        strip.scrollLeft = card.offsetLeft;
      } else if (card.offsetLeft + card.offsetWidth > strip.scrollLeft + strip.clientWidth) {
        strip.scrollLeft = card.offsetLeft + card.offsetWidth - strip.clientWidth;
      }
    });
  }

  /** A size choice was clicked: a listed size emits its SIZE_ID; a variant's own size picks that variant. */
  // CHANGED (new)
  protected pick(key: VariantOptionKey, choice: OptionChoice): void {
    if (choice.sizeId !== undefined) {
      if (choice.status === 'available' && choice.sizeId !== this.chosenSizeId()) this.sizeIdChange.emit(choice.sizeId);
      return;
    }
    this.choose(key, choice.value);
  }

  /**
   * The Size group from the size list: every listed size, available while the selected variant is in stock (its stock
   * is the same whatever the size), the chosen one selected.
   */
  // CHANGED (new)
  private listedSizeGroup(label: string): OptionGroup {
    const inStock = (this.selected()?.stock ?? 1) > 0;
    const chosenId = this.chosenSizeId();
    const choices = this.sizeOptions().map((size): OptionChoice => ({
      value: size.name,
      selected: size.id === chosenId,
      status: inStock ? 'available' : 'out',
      swatch: '',
      sizeId: size.id,
    }));
    return { key: 'size', label, selected: choices.find((choice) => choice.selected)?.value ?? '', choices };
  }

  protected hideImage(variantId: string): void {
    if (!this.brokenImages().has(variantId)) {
      this.brokenImages.update((ids) => new Set(ids).add(variantId));
    }
  }

  /**
   * A variant card was clicked: that variant, with its size, unless it is out of stock (a size that is out of stock
   * cannot be chosen, so only its colour is).
   */
  // CHANGED: also says whether its size was chosen.
  // CHANGED: emits even for the selected card (the page ignores a selection that changes nothing).
  protected select(variant: ProductVariant): void {
    this.selectedChange.emit({ id: variant.id, sizeChosen: !variantHasSize(variant) || variant.stock > 0 });
  }

  /**
   * A colour / size / material value was chosen. Picks the variant with that value that keeps most of
   * the other selected values, preferring one in stock when the match is equally good.
   * CHANGED: a size keeps the selected colour and material (only their sizes are listed) and is chosen only when in
   * stock. Another colour or material resets the size: a variant of it in stock is shown (its image and price) and
   * the customer chooses the size again from its sizes. The colour / material already selected changes nothing.
   */
  // CHANGED (new)
  protected choose(key: VariantOptionKey, value: string): void {
    const selected = this.selected();
    if (key !== 'size' && selected && variantOptionValue(selected, key) === value) return;
    const score = (variant: ProductVariant): number => {
      const kept = VARIANT_OPTIONS.filter(
        (other) =>
          other.key !== key &&
          other.key !== 'size' &&
          !!selected &&
          variantOptionValue(selected, other.key) !== '' &&
          variantOptionValue(variant, other.key) === variantOptionValue(selected, other.key),
      ).length;
      return kept * 2 + (variant.stock > 0 ? 1 : 0);
    };
    let best: ProductVariant | null = null;
    for (const variant of this.variants()) {
      if (
        variantOptionValue(variant, key) === value &&
        (key !== 'size' || sameExceptSize(variant, selected)) &&
        (!best || score(variant) > score(best))
      ) {
        best = variant;
      }
    }
    if (!best) return;
    if (key === 'size') {
      if (best.stock > 0) this.emit(best, true);
      return;
    }
    // A variant without a size is chosen as it is; one with a size waits for the customer's size.
    this.emit(best, !variantHasSize(best));
  }

  /**
   * Brings the sizes into view and focuses the first one that can be chosen (Add to Cart / Buy Now was pressed before
   * a size was chosen, and the size buttons may be off screen, e.g. above the buttons on a phone).
   */
  // CHANGED (new)
  focusSizes(): void {
    const group = this.host.nativeElement.querySelector<HTMLElement>('[aria-labelledby="variant-option-size"]');
    if (!group) return;
    group.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    group.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }

  // CHANGED (new): emits only a change (another variant, or its size chosen / no longer chosen). Colour, size and
  // material choices use it; a card click emits directly (select).
  private emit(variant: ProductVariant, sizeChosen: boolean): void {
    const unchanged =
      variant.id === this.selectedId() && (!variantHasSize(variant) || sizeChosen === this.sizeChosen());
    if (!unchanged) this.selectedChange.emit({ id: variant.id, sizeChosen });
  }

  // CHANGED: a URL resolved by the page (signed S3 URL) comes first.
  private imageFor(variant: ProductVariant): string {
    const own = this.imageUrls().get(variant.id) || variantImageUrl(variant);
    return (!this.brokenImages().has(variant.id) && own) || this.fallbackImage();
  }
}
