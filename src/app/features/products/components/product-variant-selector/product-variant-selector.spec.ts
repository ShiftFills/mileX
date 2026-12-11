import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ProductVariant } from '@features/admin/services/product-variant.service';
import {
  ProductVariantSelector,
  VariantChoice,
  isClothingCategory,
  needsSizeName,
  productIsClothing,
  variantHasSize,
  variantOptionValue,
  variantOptionsLabel,
  variantStockStatus,
  withSizeNames,
  withoutSize,
} from './product-variant-selector';

// CHANGED (new): the Product View's variant picker (swatches, chips and cards).
function variant(id: string, overrides: Partial<ProductVariant> = {}): ProductVariant {
  return {
    id, productId: 1, name: `Variant ${id}`, imageUrl: './images/latest-gadgets.svg', imagePath: '', sku: '—',
    barcode: '', color: '', material: '', size: '', weight: '', stock: 5, price: 100, sellerId: null,
    sellerName: '', createdBy: null, status: 'ACTIVE', sizeName: '', colorName: '', materialName: '', sizeId: null,
    ...overrides,
  };
}

describe('ProductVariantSelector', () => {
  let fixture: ComponentFixture<ProductVariantSelector>;
  // CHANGED: the selector emits the variant and whether its size was chosen.
  let emitted: VariantChoice[];

  beforeEach(() => {
    fixture = TestBed.createComponent(ProductVariantSelector);
    emitted = [];
    fixture.componentInstance.selectedChange.subscribe((choice) => emitted.push(choice));
  });

  // CHANGED: optional sizeChosen (the input defaults to true).
  function render(
    variants: ProductVariant[],
    selectedId: string | null,
    sizeChosen = true,
    mainImage = '',
    mainProduct: { name: string; price: number; inStock: boolean; stockLeft?: number } | null = null,
  ): void {
    fixture.componentRef.setInput('variants', variants);
    fixture.componentRef.setInput('selectedId', selectedId);
    fixture.componentRef.setInput('sizeChosen', sizeChosen);
    fixture.componentRef.setInput('mainImage', mainImage);
    fixture.componentRef.setInput('mainProduct', mainProduct);
    fixture.detectChanges();
  }
  /** [value, state classes] of each choice of a group ('' when available). */
  const states = (key: string): [string, string][] =>
    buttons(key).map((button) => [
      (button.querySelector('.variant-selector__swatch-name') ?? button).textContent?.replace('(out of stock)', '').trim() ?? '',
      (button.className.match(/is-(active|out|unavailable)/g) ?? []).join(' '),
    ]);
  const cardButtons = (): HTMLButtonElement[] =>
    Array.from(fixture.nativeElement.querySelectorAll('.variant-selector__card'));
  const mainImageCard = (): HTMLButtonElement | null =>
    fixture.nativeElement.querySelector('.variant-selector__card--main');

  const labels = (): string[] =>
    Array.from(fixture.nativeElement.querySelectorAll('.variant-selector__label') as NodeListOf<HTMLElement>, (label) =>
      (label.textContent ?? '').replace(/\s+/g, ' ').trim(),
    );
  const buttons = (key: string): HTMLButtonElement[] =>
    Array.from(fixture.nativeElement.querySelectorAll(`[aria-labelledby="variant-option-${key}"] button`));
  const click = (key: string, value: string): void => {
    buttons(key).find((button) => button.textContent?.includes(value))?.click();
  };

  it('reads attribute names, ignores numeric lookup IDs and empty values, and labels stock', () => {
    expect(variantOptionValue(variant('1', { colorName: ' Navy Blue ', color: '7' }), 'colour')).toBe('Navy Blue');
    expect(variantOptionValue(variant('1', { size: 'XL' }), 'size')).toBe('XL');
    expect(variantOptionValue(variant('1', { size: '12' }), 'size')).toBe('');
    expect(variantOptionValue(variant('1', { materialName: '—' }), 'material')).toBe('');
    expect(variantOptionsLabel(variant('1', { colorName: 'Red', materialName: 'Cotton' }))).toBe('Red / Cotton');
    expect([0, 3, 5, 6].map((stock) => variantStockStatus(stock))).toEqual([
      { label: 'Out of stock', tone: 'danger' },
      { label: 'Only 3 left', tone: 'warning' },
      { label: 'Only 5 left', tone: 'warning' },
      { label: 'In stock', tone: 'success' },
    ]);
  });

  // CHANGED (new): a size sent only as an ID.
  it('treats a size ID as a size, and names it from the size list, else by the variant\'s name', () => {
    const idOnly = variant('6', { name: 'Charcoal S', size: '1', sizeId: 1 });
    expect(variantHasSize(idOnly)).toBe(true);
    expect(variantHasSize(variant('7'))).toBe(false);
    expect(needsSizeName(idOnly)).toBe(true);
    expect(needsSizeName(variant('8', { sizeName: 'M', sizeId: 2 }))).toBe(false);

    const named = withSizeNames(
      [idOnly, variant('9', { name: 'Charcoal XL', sizeId: 9 }), variant('8', { sizeName: 'M', sizeId: 2 }), variant('7')],
      new Map([[1, 'S']]),
    );
    expect(named.map((option) => variantOptionValue(option, 'size'))).toEqual(['S', 'Charcoal XL', 'M', '']);
  });

  // CHANGED (new): sizes are for clothing only.
  it('tells clothing by its category\'s name, and drops a variant\'s size', () => {
    expect(['Fashion', "Men's Clothing", 'Apparel', 'Garments', 'Electronics', 'Kitchen', ''].map(isClothingCategory))
      .toEqual([true, true, true, true, false, false, false]);
    const categories = [{ id: '1', label: 'Electronics' }, { id: '2', label: 'Fashion' }];
    expect([
      productIsClothing({ category: 'category-2' }, categories),
      productIsClothing({ category: 'category-1' }, categories),
      productIsClothing({ category: 'category-9' }, categories),
      productIsClothing({ category: 'category-1', categoryName: 'Fashion' }, categories),
    ]).toEqual([true, false, null, true]);

    const sized = variant('1', { sizeName: 'M', size: '2', sizeId: 2 });
    expect(variantHasSize(withoutSize(sized))).toBe(false);
    expect(withoutSize(sized)).toMatchObject({ sizeName: '', size: '', sizeId: null });
  });

  it('keeps a clothing product\'s Size section, saying no sizes are available, when its colour has none', () => {
    fixture.componentRef.setInput('sizeRequired', true);
    render([variant('6', { name: 'Charcoal S' })], '6');

    // CHANGED: the single variant has its card too.
    expect(labels()).toEqual(['Size: -', 'Variant: Charcoal S (1 available)']);
    expect(buttons('size')).toHaveLength(0);
    expect(fixture.nativeElement.querySelector('.variant-selector__note')?.textContent?.trim()).toBe('No sizes available right now.');

    // The page's message replaces the note.
    fixture.componentRef.setInput('sizeError', 'No sizes are available for this product right now.');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.variant-selector__note')).toBeNull();
    expect(fixture.nativeElement.querySelector('.variant-selector__error')?.textContent?.trim())
      .toBe('No sizes are available for this product right now.');
  });

  // CHANGED (new): sizes from Size Management (sizes/get) for a colour saved without a size.
  describe('size list', () => {
    const SIZES = [{ id: 1, name: 'S' }, { id: 2, name: 'M' }, { id: 9, name: 'XXL' }];
    let sizeIds: number[];

    beforeEach(() => {
      sizeIds = [];
      fixture.componentInstance.sizeIdChange.subscribe((id) => sizeIds.push(id));
      fixture.componentRef.setInput('sizeRequired', true);
      fixture.componentRef.setInput('sizeOptions', SIZES);
    });

    it('offers the listed sizes when the colour has none of its own, and emits the SIZE_ID clicked', () => {
      render([variant('6', { name: 'Charcoal', colorName: 'Charcoal' }), variant('7', { name: 'Navy', colorName: 'Navy' })], '6');

      expect(labels()).toEqual(['Colour: Charcoal', 'Size: -', 'Variant: Charcoal (2 available)']);
      expect(states('size')).toEqual([['S', ''], ['M', ''], ['XXL', '']]);
      expect(fixture.nativeElement.querySelector('.variant-selector__note')).toBeNull();

      click('size', 'XXL');
      click('size', 'M');
      expect(sizeIds).toEqual([9, 2]);
      // A listed size picks no variant.
      expect(emitted).toEqual([]);
    });

    it('highlights the chosen size, and does not emit it again', () => {
      fixture.componentRef.setInput('chosenSizeId', 2);
      render([variant('6', { name: 'Charcoal S' })], '6');

      // CHANGED: the single variant has its card too.
      expect(labels()).toEqual(['Size: M', 'Variant: Charcoal S (1 available)']);
      expect(states('size')).toEqual([['S', ''], ['M', 'is-active'], ['XXL', '']]);
      expect(buttons('size')[1].getAttribute('aria-checked')).toBe('true');
      click('size', 'M');
      expect(sizeIds).toEqual([]);
    });

    it('cannot choose a size while the colour is out of stock', () => {
      render([variant('6', { name: 'Charcoal S', stock: 0 })], '6');

      expect(states('size')).toEqual([['S', 'is-out'], ['M', 'is-out'], ['XXL', 'is-out']]);
      expect(buttons('size').every((button) => button.disabled)).toBe(true);
    });

    it('keeps a colour\'s own sizes when it has them', () => {
      render([variant('1', { colorName: 'White', sizeName: 'L', sizeId: 3 })], '1', false);

      expect(states('size')).toEqual([['L', '']]);
    });

    it('shows the page\'s note when there is nothing to choose', () => {
      fixture.componentRef.setInput('sizeOptions', []);
      fixture.componentRef.setInput('sizeNote', 'Sign in to choose your size.');
      render([variant('6', { name: 'Charcoal S' })], '6');

      expect(buttons('size')).toHaveLength(0);
      expect(fixture.nativeElement.querySelector('.variant-selector__note')?.textContent?.trim()).toBe('Sign in to choose your size.');
    });
  });

  // CHANGED: a single variant has its card too (it showed only its values).
  it('shows a single variant\'s values and its card', () => {
    render([variant('1', { colorName: 'Red', sizeName: 'M' })], '1');

    expect(labels()).toEqual(['Colour: Red', 'Size: M', 'Variant: Variant 1 (1 available)']);
    expect(cardButtons().map((card) => card.getAttribute('aria-checked'))).toEqual(['true']);
  });

  // CHANGED: it rendered nothing, so a product with one variant showed no variant.
  it('shows the card of a single variant without colour, size or material, and emits it when clicked', () => {
    render([variant('1', { name: '128 GB', price: 80999, imagePath: 'phone.png' })], '1');

    expect(labels()).toEqual(['Variant: 128 GB (1 available)']);
    const [card] = cardButtons();
    expect(card.querySelector('.variant-selector__card-name')?.textContent?.trim()).toBe('128 GB');
    expect(card.querySelector('.variant-selector__card-price')?.textContent?.trim()).toBe('₹80,999');
    expect(card.querySelector('.variant-selector__card-stock')?.textContent?.trim()).toBe('Only 5 left');
    expect(card.querySelector('img')?.getAttribute('src')).toBe('/uploads/phone.png');
    expect(card.classList.contains('is-active')).toBe(true);

    // Already selected by default: clicking it is still the customer's pick.
    card.click();
    expect(emitted).toEqual([{ id: '1', sizeChosen: true }]);
  });

  it('shows only variant cards when the variants have no attributes, and emits the clicked one', () => {
    render([variant('1', { name: 'Basic' }), variant('2', { name: 'Pro', stock: 0, imagePath: 'pro.png' })], '1');

    expect(labels()).toEqual(['Variant: Basic (2 available)']);
    const cards: HTMLButtonElement[] = Array.from(fixture.nativeElement.querySelectorAll('.variant-selector__card'));
    expect(cards.map((card) => card.querySelector('img')?.getAttribute('src') ?? null)).toEqual([null, '/uploads/pro.png']);
    expect(cards[0].querySelector('.variant-selector__card-image[role="img"]')?.getAttribute('aria-label'))
      .toBe('No image for Basic');
    expect(cards[1].classList.contains('is-out')).toBe(true);

    cards[0].click();
    cards[1].click();
    // CHANGED: with sizeChosen (a variant without a size is chosen completely).
    // CHANGED: the selected card emits too (the customer's pick).
    expect(emitted).toEqual([{ id: '1', sizeChosen: true }, { id: '2', sizeChosen: true }]);
  });

  it('collapses visually identical variant records but keeps cards with different options, images, price or stock', () => {
    const variants = [
      variant('1', { name: 'Lenovo Laptop', imagePath: 'variants/laptop.png', price: 65000 }),
      variant('2', { name: ' Lenovo   Laptop ', imagePath: 'variants/laptop.png', price: 65000 }),
      variant('3', { name: 'Lenovo Laptop', imagePath: 'variants/laptop.png', sizeName: 'M', price: 65000 }),
      variant('4', { name: 'Lenovo Laptop', imagePath: 'variants/laptop-red.png', price: 65000 }),
      variant('5', { name: 'Lenovo Laptop', imagePath: 'variants/laptop.png', price: 70000 }),
      variant('6', { name: 'Lenovo Laptop', imagePath: 'variants/laptop.png', price: 65000, stock: 2 }),
    ];
    render(variants, '1');

    expect(labels()).toEqual(['Size: -', 'Variant: Lenovo Laptop (5 available)']);
    expect(cardButtons()).toHaveLength(5);
    expect(cardButtons()[0].classList.contains('is-active')).toBe(true);
    expect(cardButtons().map((card) => card.querySelector('.variant-selector__card-price')?.textContent?.trim()))
      .toEqual(['₹65,000', '₹65,000', '₹65,000', '₹70,000', '₹65,000']);

    render(variants, '2');
    expect(cardButtons()[0].getAttribute('aria-checked')).toBe('true');
  });

  it('shows the main product image and details once beside variants, and selects it when clicked', () => {
    let mainSelected = 0;
    fixture.componentInstance.mainSelected.subscribe(() => mainSelected++);
    const variants = [variant('1', { name: 'Purple' }), variant('2', { name: 'Black' })];

    const mainProduct = { name: 'Main product', price: 999, inStock: true, stockLeft: 3 };
    render(variants, null, true, '/images/main-product.png', mainProduct);
    expect(labels()).toEqual(['Variant: - (2 available)']);
    const mainCard = mainImageCard();
    expect(mainCard).not.toBeNull();
    expect(mainCard?.getAttribute('aria-checked')).toBe('true');
    expect(mainCard?.querySelector('img')?.getAttribute('src')).toBe('/images/main-product.png');
    expect(mainCard?.querySelector('.variant-selector__card-name')?.textContent?.trim()).toBe('Main product');
    expect(mainCard?.querySelector('.variant-selector__card-price')?.textContent?.trim()).toBe('₹999');
    expect(mainCard?.querySelector('.variant-selector__card-stock')?.textContent?.trim()).toBe('Only 3 left');
    expect(cardButtons()).toHaveLength(3);
    expect(cardButtons().filter((card) => !card.classList.contains('variant-selector__card--main'))
      .map((card) => card.querySelector('.variant-selector__card-name')?.textContent?.trim()))
      .toEqual(['Purple', 'Black']);

    render(variants, '2', true, '/images/main-product.png', mainProduct);
    expect(labels()).toEqual(['Variant: Black (2 available)']);
    expect(mainImageCard()?.getAttribute('aria-checked')).toBe('false');
    mainImageCard()?.click();
    expect(mainSelected).toBe(1);
  });

  // CHANGED: colour and material (it used size, which is now chosen within the colour; see 'sizes' below).
  it('keeps the other selected values when choosing, preferring a variant in stock for an equal match', () => {
    const variants = [
      variant('1', { colorName: 'Red', materialName: 'Cotton', stock: 0 }),
      variant('2', { colorName: 'Red', materialName: 'Silk' }),
      variant('3', { colorName: 'Blue', materialName: 'Cotton' }),
      variant('4', { colorName: 'Green', materialName: 'Cotton', stock: 0 }),
      variant('5', { colorName: 'Green', materialName: 'Cotton', stock: 4 }),
    ];
    render(variants, '3');

    // Red in Cotton exists but is out of stock; Silk only comes in Red.
    expect(states('colour')).toEqual([['Red', 'is-out'], ['Blue', 'is-active'], ['Green', '']]);
    expect(states('material')).toEqual([['Cotton', 'is-active'], ['Silk', 'is-unavailable']]);

    click('colour', 'Red');
    click('colour', 'Green');
    click('material', 'Silk');
    expect(emitted.map(({ id }) => id)).toEqual(['1', '5', '2']);
  });

  // CHANGED (new): sizes are chosen within the selected colour, and only when in stock.
  describe('sizes', () => {
    const SHIRTS = [
      variant('1', { name: 'White S', colorName: 'White', sizeName: 'S', stock: 2 }),
      variant('2', { name: 'White M', colorName: 'White', sizeName: 'M', stock: 0 }),
      variant('3', { name: 'White L', colorName: 'White', sizeName: 'L', stock: 5 }),
      variant('4', { name: 'Blue M', colorName: 'Blue', sizeName: 'M', stock: 3 }),
      variant('5', { name: 'Blue L', colorName: 'Blue', sizeName: 'L', stock: 4 }),
    ];

    it('lists only the selected colour\'s sizes, none selected until one is chosen, and not one out of stock', () => {
      render(SHIRTS, '1', false);

      expect(labels()).toEqual(['Colour: White', 'Size: -', 'Variant: - (5 available)']);
      expect(states('colour')).toEqual([['White', 'is-active'], ['Blue', '']]);
      expect(states('size')).toEqual([['S', ''], ['M', 'is-out'], ['L', '']]);
      expect(buttons('size').map((button) => button.disabled)).toEqual([false, true, false]);
      expect(cardButtons().map((card) => card.getAttribute('aria-checked'))).toEqual(['false', 'false', 'false', 'false', 'false']);

      click('size', 'M');
      expect(emitted).toEqual([]);
      click('size', 'S');
      click('size', 'L');
      expect(emitted).toEqual([{ id: '1', sizeChosen: true }, { id: '3', sizeChosen: true }]);
    });

    it('shows the chosen size, its colour\'s sizes only, and the message under them', () => {
      render(SHIRTS, '4');
      expect(labels()).toEqual(['Colour: Blue', 'Size: M', 'Variant: Blue M (5 available)']);
      expect(states('size')).toEqual([['M', 'is-active'], ['L', '']]);
      expect(fixture.nativeElement.querySelector('.variant-selector__error')).toBeNull();

      fixture.componentRef.setInput('sizeError', 'Please select a size.');
      fixture.detectChanges();
      const error = fixture.nativeElement.querySelector('[aria-labelledby="variant-option-size"] .variant-selector__error');
      expect(error?.textContent?.trim()).toBe('Please select a size.');
      expect(error?.getAttribute('role')).toBe('alert');
    });

    it('resets the size when another colour is chosen, and keeps it when the same colour is clicked again', () => {
      // White L chosen -> Blue: Blue's first size in stock is shown, with no size chosen (Blue has L too).
      render(SHIRTS, '3');
      click('colour', 'Blue');
      // Blue M chosen -> White: likewise.
      render(SHIRTS, '4');
      click('colour', 'White');
      // Blue M chosen -> Blue again: nothing changes.
      render(SHIRTS, '4');
      click('colour', 'Blue');

      expect(emitted).toEqual([{ id: '4', sizeChosen: false }, { id: '1', sizeChosen: false }]);
    });

    it('brings the sizes into view with the first size that can be chosen focused', () => {
      render([
        variant('7', { colorName: 'White', sizeName: 'XS', stock: 0 }),
        variant('8', { colorName: 'White', sizeName: 'S', stock: 2 }),
      ], '8', false);

      fixture.componentInstance.focusSizes();
      expect(document.activeElement).toBe(buttons('size')[1]);
    });

    it('chooses a card\'s colour and size, or only its colour when that size is out of stock', () => {
      render(SHIRTS, '1', false);

      cardButtons()[4].click();
      cardButtons()[1].click();
      expect(emitted).toEqual([{ id: '5', sizeChosen: true }, { id: '2', sizeChosen: false }]);
    });
  });

  it('uses a hex COLOR for the swatch and the initial when the colour is unknown', () => {
    render([variant('1', { colorName: 'Signal', color: '#ff0000' }), variant('2', { colorName: 'Mystery' })], '1');

    const dots: HTMLElement[] = Array.from(fixture.nativeElement.querySelectorAll('.variant-selector__dot'));
    expect(dots[0].style.getPropertyValue('--swatch')).toBe('#ff0000');
    expect(dots[1].textContent?.trim()).toBe('M');
  });
});
