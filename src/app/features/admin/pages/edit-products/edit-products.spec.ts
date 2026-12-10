// CHANGED (new): Edit Products (several products at once, each updated with its own requests).
import { Location } from '@angular/common';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Router, provideRouter } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { AuthService } from '@core/services/auth.service';
import {
  ProductCatalogService, ProductDetails, ProductImageRecord, ProductUpdatePayload, ProductVideoRecord,
} from '@core/services/product-catalog.service';
import { S3ImageService } from '@core/services/s3-image.service';
import { SearchService } from '@core/services/search.service';
import { ToastService } from '@core/services/toast.service';
import { SellerOnboardingService } from '@features/seller/services/seller-onboarding.service';
import { EditProduct } from '../edit-product/edit-product';
import { EditProducts } from './edit-products';
import { navigationProductNames, parseProductIds } from './edit-products.model';

/** The parts of one product's Edit Product form these tests use. */
interface Editor {
  id(): string;
  valueFor(name: string): string;
  updateValue(name: string, event: Event): void;
  pickReplacement(kind: 'image' | 'video', media: ProductImageRecord | ProductVideoRecord, event: Event): void;
  savedImages(): ProductImageRecord[];
  savedVideos(): ProductVideoRecord[];
  fieldError(name: string): string | null;
  hasChanges(): boolean;
}

const image = (id: number, name: string): ProductImageRecord => ({
  id, path: `products/x/images/${name}`, imageUrl: `https://cdn.test/${name}`, imagePath: `products/x/images/${name}`,
});
const video = (id: number, name: string): ProductVideoRecord => ({ id, path: `products/x/videos/${name}`, url: `https://cdn.test/${name}` });

/** Three products, each with its own image and video records. */
const PRODUCTS: Record<number, { name: string; images: ProductImageRecord[]; videos: ProductVideoRecord[] }> = {
  1: { name: 'Wireless Earbuds', images: [image(10, 'e-front.png'), image(11, 'e-side.png')], videos: [video(5, 'e-demo.mp4')] },
  2: {
    name: 'Bluetooth Speaker',
    images: [image(20, 's-front.png'), image(21, 's-side.png'), image(22, 's-back.png')],
    videos: [video(8, 's-demo.mp4'), video(9, 's-clip.mp4')],
  },
  3: { name: 'Smart Watch', images: [image(30, 'w-front.png')], videos: [] },
};

function details(id: number): ProductDetails {
  const product = PRODUCTS[id];
  return {
    PRODUCT_ID: id, PRODUCT_NAME: product.name, CATEGORY_ID: '3', SUB_CATEGORY_ID: '5', BRAND_ID: '4',
    PRODUCT_CODE_SKU: `SKU000${id}`, PRODUCT_IMAGE: product.images[0].path, PRODUCT_VIDEO: product.videos[0]?.path ?? null,
    PRODUCT_DESCRIPTION: `${product.name} description`, HSN_CODE: '851762', TAX_RATE: '5.00', SELLING_PRICE: '2500',
    PRICE: '4999', DISCOUNT: '50', STOCK_QUANTITY: '120', MINIMUM_ORDER_QUANTITY: '1', MAXIMUM_ORDER_QUANTITY: '10',
    WEIGHT: '0.25', LENGTH: '5', WIDTH: '5', HEIGHT: '3', HAS_VARIANTS: false,
    IMAGE_RECORDS: product.images, VIDEO_RECORDS: product.videos,
  };
}

function inputEvent(value: string): Event {
  const input = document.createElement('input');
  input.value = value;
  return { target: input } as unknown as Event;
}

function fileEvent(...files: File[]): Event {
  const input = document.createElement('input');
  input.type = 'file';
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  return { target: input } as unknown as Event;
}

const png = (name: string) => new File([name], name, { type: 'image/png' });
const mp4 = (name: string) => new File([name], name, { type: 'video/mp4' });

describe('EditProducts', () => {
  let fixture: ComponentFixture<EditProducts>;
  let catalog: Record<string, ReturnType<typeof vi.fn>>;
  let toast: { showError: ReturnType<typeof vi.fn>; showSuccess: ReturnType<typeof vi.fn> };
  let sellerOnboarding: { getSellerIdIfSeller: ReturnType<typeof vi.fn> };
  let search: { clearCache: ReturnType<typeof vi.fn> };
  /** The requests in the order they were sent: "details:1", "images:1:10,11", "videos:2:8". */
  let sent: string[];

  const el = () => fixture.nativeElement as HTMLElement;
  const settle = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const editors = () => fixture.debugElement.queryAll(By.directive(EditProduct)).map((debug) => debug.componentInstance as Editor);
  const editor = (id: number) => editors().find((form) => form.id() === String(id))!;
  const tabs = () => [...el().querySelectorAll<HTMLButtonElement>('.edit-products__tab')];
  const tabNames = () => tabs().map((tab) => tab.querySelector('.edit-products__tab-name')?.textContent?.trim());
  const tabStatuses = () => tabs().map((tab) => tab.querySelector('.edit-products__status')?.textContent?.trim() ?? null);
  const openTab = async (id: number) => {
    el().querySelector<HTMLButtonElement>(`#edit-products-tab-${id}`)!.click();
    await settle();
  };
  const updateButton = () => [...el().querySelectorAll<HTMLButtonElement>('.edit-products__actions button')]
    .find((button) => /Updat/.test(button.textContent ?? ''))!;
  const summary = () => el().querySelector('.edit-products__summary')?.textContent?.trim();
  /** The results listed after an Update all that left a product not updated: "Name #id: Status — message". */
  const results = () => [...el().querySelectorAll('.edit-products__result')].map((row) => {
    const text = (selector: string) => row.querySelector(selector)?.textContent?.trim();
    return `${text('.edit-products__result-name')} ${text('.edit-products__result-id')}: ${text('.edit-products__status')} — ${text('.edit-products__result-message')}`;
  });
  const resultsSummary = () => el().querySelector('.edit-products__results-summary')?.textContent?.trim();
  const navigate = () => TestBed.inject(Router).navigateByUrl;
  const updateAll = async () => {
    updateButton().click();
    await settle();
  };

  beforeEach(() => {
    sent = [];
    Object.assign(URL, { createObjectURL: vi.fn((file: File) => `blob:${file.name}`), revokeObjectURL: vi.fn() });
    toast = { showError: vi.fn(), showSuccess: vi.fn() };
    sellerOnboarding = { getSellerIdIfSeller: vi.fn(() => of(undefined)) };
    search = { clearCache: vi.fn() };
    catalog = {
      loadCategories: vi.fn(() => of([{ id: '3', label: 'Electronics' }])),
      loadSubCategories: vi.fn(() => of([{ id: '5', label: 'Audio' }])),
      loadBrands: vi.fn(() => of([{ id: '4', label: 'Samsung' }])),
      loadTaxRates: vi.fn(() => of([{ id: '2', label: '5%' }])),
      loadProductCodes: vi.fn((productId: string | number) => of(
        String(productId) === '-1'
          ? [{ id: '1', label: 'SKU0001' }]
          : [{ id: String(productId), label: `SKU000${productId}` }],
      )),
      loadProductById: vi.fn((productId: string | number) => of(PRODUCTS[Number(productId)] ? details(Number(productId)) : null)),
      updateProduct: vi.fn((payload: ProductUpdatePayload) => {
        sent.push(`details:${payload.PRODUCT_ID}`);
        return of('Product updated successfully');
      }),
      replaceProductMedia: vi.fn((kind: string, productId: number, items: { mediaId: number }[]) => {
        sent.push(`${kind}s:${productId}:${items.map(({ mediaId }) => mediaId).join(',')}`);
        return of(`The product ${kind}s were replaced successfully.`);
      }),
      deleteProductMedia: vi.fn(() => of('Deleted')),
      insertProduct: vi.fn(() => of('Product added successfully.')),
      insertProductWithMedia: vi.fn(() => of({ message: 'Product added successfully.', images: [], videos: [] })),
      getErrorMessage: vi.fn((error: unknown) => (error as Error).message),
    };
  });

  async function createPage(ids: string, userType: 'ADMIN' | 'SELLER' = 'ADMIN'): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [EditProducts],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { user: signal({ userType }) } },
        { provide: ProductCatalogService, useValue: catalog },
        { provide: SellerOnboardingService, useValue: sellerOnboarding },
        { provide: ToastService, useValue: toast },
        { provide: SearchService, useValue: search },
        {
          provide: S3ImageService,
          useValue: { imageUrl: vi.fn(() => of('')), uploadImage: vi.fn(), uploadErrorMessage: vi.fn(), hasFreshUrl: vi.fn(() => true) },
        },
      ],
    }).compileComponents();
    // The names All Products passes for the tabs (the products not read yet).
    vi.spyOn(TestBed.inject(Location), 'getState').mockReturnValue({
      productNames: { '1': 'Wireless Earbuds', '2': 'Bluetooth Speaker', '3': 'Smart Watch' },
    });
    vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    fixture = TestBed.createComponent(EditProducts);
    fixture.componentRef.setInput('ids', ids);
    await settle();
  }

  /** Product 1: a new stock and 2 images + 1 video; product 2: a new price and 3 images + 2 videos. */
  async function editTwoProducts(): Promise<void> {
    editor(1).updateValue('stockQuantity', inputEvent('80'));
    editor(1).pickReplacement('image', PRODUCTS[1].images[0], fileEvent(png('e-front-2.png')));
    editor(1).pickReplacement('image', PRODUCTS[1].images[1], fileEvent(png('e-side-2.png')));
    editor(1).pickReplacement('video', PRODUCTS[1].videos[0], fileEvent(mp4('e-demo-2.mp4')));
    await openTab(2);
    editor(2).updateValue('sellingPrice', inputEvent('2200'));
    for (const [index, record] of PRODUCTS[2].images.entries()) {
      editor(2).pickReplacement('image', record, fileEvent(png(`s-${index}-new.png`)));
    }
    for (const [index, record] of PRODUCTS[2].videos.entries()) {
      editor(2).pickReplacement('video', record, fileEvent(mp4(`s-${index}-new.mp4`)));
    }
    await settle();
  }

  describe('Admin login', () => {
    beforeEach(() => createPage('1,2,3'));

    it('opens a tab per selected product and creates only the shown product\'s form', () => {
      expect(tabNames()).toEqual(['Wireless Earbuds', 'Bluetooth Speaker', 'Smart Watch']);
      expect(tabs()[0].getAttribute('aria-selected')).toBe('true');
      expect(editors().map((form) => form.id())).toEqual(['1']);
      expect(catalog['loadProductById']).toHaveBeenCalledTimes(1);
      expect(catalog['loadProductById']).toHaveBeenCalledWith('1');
      expect(editor(1).savedImages().map(({ id }) => id)).toEqual([10, 11]);
      // The single-product screen's own heading, Cancel and Update Product are not shown.
      expect(el().querySelectorAll('main').length).toBe(1);
      expect(el().querySelector('.product-actions')).toBeNull();
      expect(updateButton().textContent?.trim()).toBe('Update all');
      expect(updateButton().disabled).toBe(true);
      expect(summary()).toBe('No changes to send yet.');
    });

    it('keeps each product\'s own edits and media while another tab is shown', async () => {
      editor(1).updateValue('productName', inputEvent('Earbuds Pro'));
      await openTab(2);

      expect(editors().map((form) => form.id())).toEqual(['1', '2']);
      expect(el().querySelector<HTMLElement>('#edit-products-panel-1')?.hidden).toBe(true);
      expect(el().querySelector<HTMLElement>('#edit-products-panel-2')?.hidden).toBe(false);
      expect(editor(1).valueFor('productName')).toBe('Earbuds Pro');
      expect(editor(2).valueFor('productName')).toBe('Bluetooth Speaker');
      expect(editor(2).savedImages().map(({ id }) => id)).toEqual([20, 21, 22]);
      expect(editor(2).savedVideos().map(({ id }) => id)).toEqual([8, 9]);
      expect(tabStatuses()).toEqual(['Edited', null, null]);
      expect(updateButton().textContent?.trim()).toBe('Update 1 product');
      expect(summary()).toBe('1 of 3 products have changes to send.');

      await openTab(1);
      expect(editor(1).valueFor('productName')).toBe('Earbuds Pro');
    });

    it('updates each edited product on its own: its details, then its images, then its videos, with its own IDs', async () => {
      await editTwoProducts();
      await openTab(3);
      expect(updateButton().textContent?.trim()).toBe('Update 2 products');

      await updateAll();

      expect(sent).toEqual([
        'details:1', 'images:1:10,11', 'videos:1:5',
        'details:2', 'images:2:20,21,22', 'videos:2:8,9',
      ]);
      const [first, second] = catalog['updateProduct'].mock.calls.map(([payload]) => payload as ProductUpdatePayload);
      expect(first).toMatchObject({ PRODUCT_ID: 1, PRODUCT_NAME: 'Wireless Earbuds', STOCK_QUANTITY: 80, SELLING_PRICE: 2500 });
      expect(second).toMatchObject({ PRODUCT_ID: 2, PRODUCT_NAME: 'Bluetooth Speaker', STOCK_QUANTITY: 120, SELLING_PRICE: 2200 });
      expect(first).not.toHaveProperty('SELLER_ID');
      expect(second).not.toHaveProperty('SELLER_ID');
      const files = catalog['replaceProductMedia'].mock.calls.map(([kind, productId, items]) =>
        [kind, productId, (items as { file: File }[]).map(({ file }) => file.name)]);
      expect(files).toEqual([
        ['image', 1, ['e-front-2.png', 'e-side-2.png']],
        ['video', 1, ['e-demo-2.mp4']],
        ['image', 2, ['s-0-new.png', 's-1-new.png', 's-2-new.png']],
        ['video', 2, ['s-0-new.mp4', 's-1-new.mp4']],
      ]);
      // Product 3 was opened but not changed: nothing is sent for it. Nothing creates a product.
      expect(sent.some((request) => request.endsWith(':3') || request.includes(':3:'))).toBe(false);
      expect(catalog['insertProduct']).not.toHaveBeenCalled();
      expect(catalog['insertProductWithMedia']).not.toHaveBeenCalled();

      // Every product was updated: a message naming each selected product, then All Products (read again).
      expect(toast.showSuccess).toHaveBeenCalledWith(
        '2 products were updated: “Wireless Earbuds” and “Bluetooth Speaker”. “Smart Watch” had no changes.',
      );
      expect(toast.showError).not.toHaveBeenCalled();
      expect(navigate()).toHaveBeenCalledWith('/admin/products/all');
      expect(search.clearCache).toHaveBeenCalledTimes(1);
      expect(el().querySelector('.edit-products__results')).toBeNull();
      expect(tabStatuses()).toEqual(['Updated', 'Updated', null]);
      expect(updateButton().disabled).toBe(true);
    });

    it('updates three different product IDs independently', async () => {
      editor(1).updateValue('stockQuantity', inputEvent('81'));
      editor(1).pickReplacement('image', PRODUCTS[1].images[0], fileEvent(png('three-1.png')));
      await openTab(2);
      editor(2).updateValue('sellingPrice', inputEvent('2201'));
      editor(2).pickReplacement('video', PRODUCTS[2].videos[1], fileEvent(mp4('three-2.mp4')));
      await openTab(3);
      editor(3).updateValue('stockQuantity', inputEvent('45'));
      editor(3).pickReplacement('image', PRODUCTS[3].images[0], fileEvent(png('three-3.png')));
      await updateAll();

      expect(sent).toEqual([
        'details:1', 'images:1:10',
        'details:2', 'videos:2:9',
        'details:3', 'images:3:30',
      ]);
      expect(catalog['updateProduct'].mock.calls.map(([payload]) => [
        (payload as ProductUpdatePayload).PRODUCT_ID,
        (payload as ProductUpdatePayload).STOCK_QUANTITY,
        (payload as ProductUpdatePayload).SELLING_PRICE,
      ])).toEqual([[1, 81, 2500], [2, 120, 2201], [3, 45, 2500]]);
      expect(catalog['replaceProductMedia'].mock.calls.map(([kind, productId, items]) =>
        [kind, productId, (items as { mediaId: number; file: File }[]).map(({ mediaId, file }) =>
          [mediaId, file.name])])).toEqual([
        ['image', 1, [[10, 'three-1.png']]],
        ['video', 2, [[9, 'three-2.mp4']]],
        ['image', 3, [[30, 'three-3.png']]],
      ]);
      expect(toast.showSuccess).toHaveBeenCalledWith(
        '3 products were updated: “Wireless Earbuds”, “Bluetooth Speaker” and “Smart Watch”.',
      );
      expect(navigate()).toHaveBeenCalledWith('/admin/products/all');
    });

    it('updates one product at a time, locking the forms meanwhile', async () => {
      const first = new Subject<string>();
      catalog['updateProduct'].mockImplementation((payload: ProductUpdatePayload) => {
        sent.push(`details:${payload.PRODUCT_ID}`);
        return payload.PRODUCT_ID === 1 ? first : of('Product updated successfully');
      });
      editor(1).updateValue('stockQuantity', inputEvent('80'));
      await openTab(2);
      editor(2).updateValue('stockQuantity', inputEvent('60'));
      await updateAll();

      expect(sent).toEqual(['details:1']);
      expect(summary()).toBe('Updating Wireless Earbuds (1 of 2)…');
      expect(tabStatuses()).toEqual(['Updating…', 'Edited', null]);
      expect(el().querySelector('.edit-products__panels')?.hasAttribute('inert')).toBe(true);
      expect(updateButton().disabled).toBe(true);

      first.next('Product updated successfully');
      first.complete();
      await settle();
      expect(sent).toEqual(['details:1', 'details:2']);
      expect(el().querySelector('.edit-products__panels')?.hasAttribute('inert')).toBe(false);
      expect(toast.showSuccess).toHaveBeenCalledWith(
        '2 products were updated: “Wireless Earbuds” and “Bluetooth Speaker”. “Smart Watch” had no changes.',
      );
    });

    it('goes on after a product fails, keeps that product\'s changes and retries only it', async () => {
      catalog['updateProduct'].mockImplementation((payload: ProductUpdatePayload) => {
        sent.push(`details:${payload.PRODUCT_ID}`);
        return payload.PRODUCT_ID === 1 ? throwError(() => new Error('Update rejected')) : of('Product updated successfully');
      });
      await editTwoProducts();
      await updateAll();

      // Product 1's details failed, so its files were not sent; product 2 was still updated in full.
      expect(sent).toEqual(['details:1', 'details:2', 'images:2:20,21,22', 'videos:2:8,9']);
      expect(toast.showError).toHaveBeenCalledWith('1 product was updated. “Wireless Earbuds”: Update rejected.');
      expect(toast.showSuccess).not.toHaveBeenCalled();
      // The page stays, listing every selected product's own result; its edits are kept for another try.
      expect(navigate()).not.toHaveBeenCalled();
      expect(el().querySelector('.edit-products__results h2')?.textContent?.trim()).toBe('Update results');
      expect(resultsSummary()).toBe('1 of 3 products updated. 1 not updated (its changes are kept to update again). 1 had no changes.');
      expect(results()).toEqual([
        'Wireless Earbuds #1: Not updated — Update rejected.',
        'Bluetooth Speaker #2: Updated — Product updated successfully. 3 images and 2 videos replaced.',
        'Smart Watch #3: No changes — Nothing was sent for it.',
      ]);
      expect(search.clearCache).toHaveBeenCalledTimes(1);
      expect(tabStatuses()).toEqual(['Not updated', 'Updated', null]);
      expect(tabs()[0].getAttribute('aria-selected')).toBe('true');
      expect(editor(1).hasChanges()).toBe(true);
      expect(editor(2).hasChanges()).toBe(false);

      catalog['updateProduct'].mockImplementation((payload: ProductUpdatePayload) => {
        sent.push(`details:${payload.PRODUCT_ID}`);
        return of('Product updated successfully');
      });
      sent = [];
      await updateAll();
      // Only product 1 is sent again; product 2 (updated before) is not named as unchanged.
      expect(sent).toEqual(['details:1', 'images:1:10,11', 'videos:1:5']);
      expect(toast.showSuccess).toHaveBeenCalledWith(
        '“Wireless Earbuds”: Product updated successfully. 2 images and 1 video replaced. “Smart Watch” had no changes.',
      );
      expect(navigate()).toHaveBeenCalledWith('/admin/products/all');
      expect(el().querySelector('.edit-products__results')).toBeNull();
      expect(tabStatuses()).toEqual(['Updated', 'Updated', null]);
    });

    it('lists each product\'s result after a run where none was updated, and shows a product from its line', async () => {
      catalog['updateProduct'].mockImplementation((payload: ProductUpdatePayload) => {
        sent.push(`details:${payload.PRODUCT_ID}`);
        return throwError(() => new Error(`Product ${payload.PRODUCT_ID} rejected`));
      });
      editor(1).updateValue('stockQuantity', inputEvent('80'));
      await openTab(3);
      editor(3).updateValue('stockQuantity', inputEvent('30'));
      await updateAll();

      expect(sent).toEqual(['details:1', 'details:3']);
      expect(toast.showError).toHaveBeenCalledWith('“Wireless Earbuds”: Product 1 rejected. “Smart Watch”: Product 3 rejected.');
      expect(search.clearCache).not.toHaveBeenCalled();
      expect(resultsSummary()).toBe('0 of 3 products updated. 2 not updated (their changes are kept to update again). 1 had no changes.');
      expect(results()).toEqual([
        'Wireless Earbuds #1: Not updated — Product 1 rejected.',
        'Bluetooth Speaker #2: No changes — Nothing was sent for it.',
        'Smart Watch #3: Not updated — Product 3 rejected.',
      ]);
      expect(tabs()[0].getAttribute('aria-selected')).toBe('true');

      el().querySelectorAll<HTMLButtonElement>('.edit-products__result-name')[2].click();
      await settle();
      expect(tabs()[2].getAttribute('aria-selected')).toBe('true');
      expect(el().querySelector<HTMLElement>('#edit-products-panel-3')?.hidden).toBe(false);

      // The next Update all replaces the list (it is hidden while products are sent).
      const pending = new Subject<string>();
      catalog['updateProduct'].mockImplementation(() => pending);
      await updateAll();
      expect(el().querySelector('.edit-products__results')).toBeNull();
    });

    it('sends nothing for a product with fields to correct, and still updates the others', async () => {
      editor(1).updateValue('stockQuantity', inputEvent('80'));
      await openTab(2);
      editor(2).updateValue('sellingPrice', inputEvent('9999'));
      await updateAll();

      expect(sent).toEqual(['details:1']);
      expect(toast.showError).toHaveBeenCalledWith(
        '1 product was updated. “Bluetooth Speaker”: Some fields need to be corrected.',
      );
      expect(tabStatuses()).toEqual(['Updated', 'Check fields', null]);
      expect(editor(2).fieldError('sellingPrice')).toBe('Selling price cannot exceed MRP.');
      expect(results()).toEqual([
        'Wireless Earbuds #1: Updated — Product updated successfully.',
        'Bluetooth Speaker #2: Check fields — Some fields need to be corrected.',
        'Smart Watch #3: No changes — Nothing was sent for it.',
      ]);
      expect(navigate()).not.toHaveBeenCalled();
    });

    it('names a renamed product by its saved new name (tab and message)', async () => {
      const pending = new Subject<string>();
      catalog['updateProduct'].mockImplementation(() => pending);
      editor(1).updateValue('productName', inputEvent('Earbuds Pro'));
      await settle();
      await updateAll();
      // Not saved yet: the tab keeps the product's name.
      expect(tabNames()[0]).toBe('Wireless Earbuds');

      pending.next('Product updated successfully');
      pending.complete();
      await settle();
      expect(toast.showSuccess).toHaveBeenCalledWith(
        '“Earbuds Pro”: Product updated successfully. “Bluetooth Speaker” and “Smart Watch” had no changes.',
      );
      expect((editor(1) as unknown as { productName(): string }).productName()).toBe('Earbuds Pro');
      expect(tabNames()[0]).toBe('Earbuds Pro');
    });

    it('moves between the tabs with the arrow keys', async () => {
      el().querySelector('.edit-products__tabs')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
      await settle();
      expect(tabs()[1].getAttribute('aria-selected')).toBe('true');
      el().querySelector('.edit-products__tabs')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }));
      await settle();
      expect(tabs()[2].getAttribute('aria-selected')).toBe('true');
      expect(editors().map((form) => form.id())).toEqual(['1', '2', '3']);
    });

    it('goes back to All Products with Cancel', () => {
      [...el().querySelectorAll<HTMLButtonElement>('.edit-products__actions button')]
        .find((button) => button.textContent?.trim() === 'Cancel')!.click();
      expect(TestBed.inject(Router).navigateByUrl).toHaveBeenCalledWith('/admin/products/all');
    });
  });

  it("sends a Seller's own SELLER_ID with each product's details", async () => {
    sellerOnboarding.getSellerIdIfSeller.mockReturnValue(of(42));
    await createPage('1,2', 'SELLER');
    editor(1).updateValue('stockQuantity', inputEvent('80'));
    await openTab(2);
    editor(2).updateValue('stockQuantity', inputEvent('60'));
    editor(2).pickReplacement('image', PRODUCTS[2].images[1], fileEvent(png('s-side-2.png')));
    await updateAll();

    expect(sent).toEqual(['details:1', 'details:2', 'images:2:21']);
    expect(catalog['updateProduct'].mock.calls.map(([payload]) => [payload.PRODUCT_ID, payload.SELLER_ID]))
      .toEqual([[1, 42], [2, 42]]);
    expect(toast.showSuccess).toHaveBeenCalledWith('2 products were updated: “Wireless Earbuds” and “Bluetooth Speaker”.');
    expect(TestBed.inject(Router).navigateByUrl).toHaveBeenCalledWith('/admin/products/all');
  });

  it('opens the valid IDs once each, and says when more than 10 were asked for', async () => {
    await createPage('3, x, 3, 0, 2, 1, 4, 5, 6, 7, 8, 9, 10, 11, 12');

    expect(tabs().length).toBe(10);
    expect(tabNames().slice(0, 3)).toEqual(['Smart Watch', 'Bluetooth Speaker', 'Wireless Earbuds']);
    expect(tabNames()[3]).toBe('Product #4');
    expect(el().querySelector('.edit-products__note')?.textContent).toContain('Only the first 10 selected products are open here (2 more were left out).');
    expect(catalog['loadProductById']).toHaveBeenCalledWith('3');
  });

  it('says so when no product is selected', async () => {
    await createPage('');

    expect(el().querySelector('.edit-products__empty')?.textContent).toContain('No products selected');
    expect(el().querySelector('.edit-products__empty a')?.getAttribute('href')).toBe('/admin/products/all');
    expect(editors()).toEqual([]);
  });

  describe('helpers', () => {
    it('reads the product IDs of the URL', () => {
      expect(parseProductIds('4,7, 12')).toEqual([4, 7, 12]);
      expect(parseProductIds('4,4,-1,0,1.5,abc,,7')).toEqual([4, 7]);
      expect(parseProductIds(undefined)).toEqual([]);
    });

    it('reads the names passed with the navigation', () => {
      expect(navigationProductNames({ productNames: { '4': 'Mouse', '5': ' ', '6': 7 } })).toEqual({ '4': 'Mouse' });
      expect(navigationProductNames(null)).toEqual({});
      expect(navigationProductNames({ navigationId: 1 })).toEqual({});
    });
  });
});
