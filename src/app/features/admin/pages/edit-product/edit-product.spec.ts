import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { Observable, of, Subject, throwError } from 'rxjs';
import { AuthService } from '@core/services/auth.service';
import {
  ProductCatalogService, ProductDetails, ProductImageRecord, ProductVideoRecord,
} from '@core/services/product-catalog.service';
import { S3ImageService } from '@core/services/s3-image.service';
import { ToastService } from '@core/services/toast.service';
import { SellerOnboardingService } from '@features/seller/services/seller-onboarding.service';
import { productImageUrl } from '@shared/utils/product-image-url';
import { EditProduct, ProductUpdateOutcome } from './edit-product';

// CHANGED (new): S3 product images.
const SAVED_KEY = 'products/earbuds-1.png';
const NEW_KEY = 'products/9b2e.png';
const SIGNED_URL = 'https://bucket.s3.ap-south-1.amazonaws.com/products/earbuds-1.png?X-Amz-Signature=abc';

// CHANGED (new): a product saved before the image and video records existed (PRODUCT_IMAGE / PRODUCT_VIDEO only), as
// products/get maps it: one image and one video without an ID.
const LEGACY_IMAGE = 'uploads/products/earbuds.png';
const LEGACY_VIDEO = 'uploads/videos/earbuds.mp4';
const LEGACY_IMAGE_RECORD: ProductImageRecord = { id: null, path: LEGACY_IMAGE, imagePath: LEGACY_IMAGE };
const LEGACY_VIDEO_RECORD: ProductVideoRecord = { id: null, path: LEGACY_VIDEO, url: productImageUrl(LEGACY_VIDEO) ?? null };

interface Replacement {
  key: string;
  kind: 'image' | 'video';
  mediaId: number | null;
  file: File;
  preview: string;
  error?: string;
}

interface EditProductHarness {
  valueFor(name: string): string;
  updateValue(name: string, event: Event): void;
  updateCategory(event: Event): void;
  updateSubcategory(event: Event): void;
  productCodeLookup(): { status: string; options: { id: string; label: string }[] };
  productDetailsStatus(): string;
  fieldError(name: string): string | null;
  hasVariants(): boolean;
  saved(): boolean;
  isSubmitting(): boolean;
  attemptedSave(): boolean;
  saveProduct(): void;
  imageError(): string;
  saveStage(): string;
  // CHANGED (new): the saved images and videos (both logins).
  savedImages(): ProductImageRecord[];
  savedVideos(): ProductVideoRecord[];
  activeImage(): { src: string; alt: string; isNew: boolean } | null;
  canDeleteImage(): boolean;
  // CHANGED: Replace picks a file (sent by saveProduct); it used to be replaceSavedMedia, which sent it at once.
  pickReplacement(kind: 'image' | 'video', media: ProductImageRecord | ProductVideoRecord, event: Event): void;
  undoReplacement(kind: 'image' | 'video', media: ProductImageRecord | ProductVideoRecord): void;
  replacementFor(kind: 'image' | 'video', media: ProductImageRecord | ProductVideoRecord): Replacement | null;
  failedReplacementCount(): number;
  askDeleteMedia(kind: 'image' | 'video', media: ProductImageRecord | ProductVideoRecord, index: number): void;
  cancelDeleteMedia(): void;
  confirmDeleteMedia(): void;
  mediaToDelete(): { kind: string; id: number } | null;
  mediaDeleteError(): string;
  mediaRefresh(): string;
  mediaLocked(): boolean;
  // CHANGED: a set (one request sends several files).
  busyMedia(): ReadonlySet<string>;
  updateLabel(): string;
  // CHANGED (new): ticks and "Replace selected".
  isSelected(kind: 'image' | 'video', media: ProductImageRecord | ProductVideoRecord): boolean;
  toggleSelected(kind: 'image' | 'video', media: ProductImageRecord | ProductVideoRecord, event: Event): void;
  pickSelectedReplacements(kind: 'image' | 'video', event: Event): void;
  selectedImageCount(): number;
  selectedVideoCount(): number;
  // CHANGED (new): for Edit Products (several products).
  hasChanges(): boolean;
  productName(): string | null;
  updateForBatch(): Observable<ProductUpdateOutcome>;
  videoError(): string;
}

function inputEvent(value: string): Event {
  const input = document.createElement('input');
  input.value = value;
  return { target: input } as unknown as Event;
}

function selectEvent(value: string): Event {
  const select = document.createElement('select');
  const option = document.createElement('option');
  option.value = value;
  select.append(option);
  select.value = value;
  return { target: select } as unknown as Event;
}

/** A file input's change event with `files` picked. */
// CHANGED (new)
// CHANGED: one file or several (a `multiple` input).
function fileEvent(...files: File[]): Event {
  const input = document.createElement('input');
  input.type = 'file';
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  return { target: input } as unknown as Event;
}

/** A checkbox's change event, ticked or not. */
// CHANGED (new)
function checkEvent(checked: boolean): Event {
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = checked;
  return { target: input } as unknown as Event;
}

/** Picks `files` in a real file input of the page (as the browser's file dialog does). */
// CHANGED (new)
function pickFiles(input: HTMLInputElement, ...files: File[]): void {
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  input.dispatchEvent(new Event('change'));
}

const png = (name: string) => new File([name], name, { type: 'image/png' });
const mp4 = (name: string) => new File([name], name, { type: 'video/mp4' });

function productDetails(productId: number): ProductDetails {
  return {
    PRODUCT_ID: productId,
    PRODUCT_NAME: 'Wireless Earbuds',
    CATEGORY_ID: '3',
    SUB_CATEGORY_ID: '5',
    BRAND_ID: '4',
    PRODUCT_CODE_SKU: productId === 21 ? 'SKU0014' : 'SKU0001',
    PRODUCT_IMAGE: LEGACY_IMAGE,
    PRODUCT_VIDEO: LEGACY_VIDEO,
    PRODUCT_DESCRIPTION: 'Noise cancelling earbuds',
    HSN_CODE: '851762',
    TAX_RATE: '5.00',
    SELLING_PRICE: '2500',
    PRICE: '4999',
    DISCOUNT: '50',
    STOCK_QUANTITY: '120',
    MINIMUM_ORDER_QUANTITY: '1',
    MAXIMUM_ORDER_QUANTITY: '10',
    WEIGHT: '0.25',
    LENGTH: '5',
    WIDTH: '5',
    HEIGHT: '3',
    HAS_VARIANTS: true,
    // CHANGED (new)
    IMAGE_RECORDS: [LEGACY_IMAGE_RECORD],
    VIDEO_RECORDS: [LEGACY_VIDEO_RECORD],
  };
}

// CHANGED (new): a product added with several images and videos (IMAGES / VIDEOS records with their IDs).
const FRONT: ProductImageRecord = {
  id: 10, path: 'products/1/images/front.png', imageUrl: 'https://cdn.test/products/1/images/front.png',
  imagePath: 'products/1/images/front.png',
};
const SIDE: ProductImageRecord = {
  id: 11, path: 'products/1/images/side.png', imageUrl: 'https://cdn.test/products/1/images/side.png',
  imagePath: 'products/1/images/side.png',
};
const DEMO: ProductVideoRecord = { id: 5, path: 'products/1/videos/demo.mp4', url: 'https://cdn.test/products/1/videos/demo.mp4' };
// CHANGED (new): a third image and a second video, for replacing several at once.
const BACK: ProductImageRecord = {
  id: 12, path: 'products/1/images/back.png', imageUrl: 'https://cdn.test/products/1/images/back.png',
  imagePath: 'products/1/images/back.png',
};
const CLIP: ProductVideoRecord = { id: 6, path: 'products/1/videos/clip.mp4', url: 'https://cdn.test/products/1/videos/clip.mp4' };

function recordProduct(productId: number, changes: Partial<ProductDetails> = {}): ProductDetails {
  return {
    ...productDetails(productId),
    PRODUCT_IMAGE: FRONT.path,
    PRODUCT_VIDEO: DEMO.path,
    IMAGE_RECORDS: [FRONT, SIDE],
    VIDEO_RECORDS: [DEMO],
    ...changes,
  };
}

describe('EditProduct', () => {
  let fixture: ComponentFixture<EditProduct>;
  let component: EditProductHarness;
  let catalog: {
    loadCategories: ReturnType<typeof vi.fn>;
    loadSubCategories: ReturnType<typeof vi.fn>;
    loadBrands: ReturnType<typeof vi.fn>;
    loadTaxRates: ReturnType<typeof vi.fn>;
    loadProductCodes: ReturnType<typeof vi.fn>;
    loadProductById: ReturnType<typeof vi.fn>;
    updateProduct: ReturnType<typeof vi.fn>;
    getErrorMessage: ReturnType<typeof vi.fn>;
    // CHANGED (new): the create requests, which Edit must never send.
    insertProduct: ReturnType<typeof vi.fn>;
    insertProductWithMedia: ReturnType<typeof vi.fn>;
    // CHANGED (new)
    replaceProductMedia: ReturnType<typeof vi.fn>;
    deleteProductMedia: ReturnType<typeof vi.fn>;
  };
  let toast: { showError: ReturnType<typeof vi.fn>; showSuccess: ReturnType<typeof vi.fn> };
  // CHANGED (new): undefined = an Admin login (no SELLER_ID); a number = a Seller login's own SELLER_ID.
  let sellerOnboarding: { getSellerIdIfSeller: ReturnType<typeof vi.fn> };
  let s3Images: {
    imageUrl: ReturnType<typeof vi.fn>;
    uploadImage: ReturnType<typeof vi.fn>;
    uploadErrorMessage: ReturnType<typeof vi.fn>;
    hasFreshUrl: ReturnType<typeof vi.fn>;
  };
  const revokeObjectURL = vi.fn();
  // CHANGED (new)
  const el = () => fixture.nativeElement as HTMLElement;
  const render = () => fixture.detectChanges();
  const navigate = () => TestBed.inject(Router).navigateByUrl;
  /** A successful Update Product: its message shows first (a toast, kept across screens), then All Products opens. */
  // CHANGED (new)
  const expectListingAfter = (message: string) => {
    expect(toast.showSuccess).toHaveBeenCalledWith(message);
    expect(toast.showError).not.toHaveBeenCalled();
    expect(navigate()).toHaveBeenCalledTimes(1);
    expect(navigate()).toHaveBeenCalledWith('/admin/products/all');
    expect(toast.showSuccess.mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(navigate()).mock.invocationCallOrder[0]);
  };
  const tileImages = () => [...el().querySelectorAll('.saved-grid__item .saved-grid__preview img')].map((img) => img.getAttribute('src'));
  /** Every products/images|videos/update request: its kind, PRODUCT_ID and each [record ID, file name] in order. */
  // CHANGED (new): file names, as toEqual finds any two File objects equal.
  const sentFiles = () => catalog.replaceProductMedia.mock.calls.map((call) => {
    const [kind, productId, items] = call as [string, number, { mediaId: number; file: File }[]];
    return [kind, productId, items.map(({ mediaId, file }) => [mediaId, file.name])];
  });

  beforeEach(() => {
    Object.assign(URL, { createObjectURL: vi.fn((file: File) => `blob:${file.name}`), revokeObjectURL });
    revokeObjectURL.mockClear();
    s3Images = {
      imageUrl: vi.fn(() => of(SIGNED_URL)),
      uploadImage: vi.fn(() => of(NEW_KEY)),
      uploadErrorMessage: vi.fn(() => 'The product image could not be uploaded. Bucket unavailable.'),
      hasFreshUrl: vi.fn(() => true),
    };
    toast = { showError: vi.fn(), showSuccess: vi.fn() };
    catalog = {
      loadCategories: vi.fn(() => of([
        { id: '3', label: 'Electronics' },
        { id: '9', label: 'Fashion' },
      ])),
      loadSubCategories: vi.fn((categoryId: string | number) => of(
        String(categoryId) === '3'
          ? [{ id: '5', label: 'Audio' }]
          : [{ id: '10', label: 'Clothing' }],
      )),
      loadBrands: vi.fn((_categoryId: string | number, subcategoryId: string | number) => of(
        String(subcategoryId) === '5'
          ? [{ id: '4', label: 'Samsung' }]
          : [{ id: '11', label: 'MileX' }],
      )),
      loadTaxRates: vi.fn(() => of([
        { id: '2', label: '5%' },
        { id: '4', label: '18%' },
      ])),
      loadProductCodes: vi.fn((productId: string | number) => of(
        String(productId) === '-1'
          ? [
            { id: '1', label: 'SKU0001' },
            { id: '14', label: 'SKU0014' },
          ]
          : String(productId) === '21'
            ? [{ id: '14', label: 'SKU0014' }]
            : [{ id: String(productId), label: `SKU${String(productId).padStart(4, '0')}` }],
      )),
      loadProductById: vi.fn((productId: string | number) => of(
        Number(productId) === 99999 ? null : productDetails(Number(productId)),
      )),
      updateProduct: vi.fn(() => of('Product updated successfully')),
      getErrorMessage: vi.fn(() => 'Lookup failed'),
      insertProduct: vi.fn(() => of('Product added successfully.')),
      insertProductWithMedia: vi.fn(() => of({ message: 'Product added successfully.', images: [], videos: [] })),
      // CHANGED: every file of one kind in one request.
      replaceProductMedia: vi.fn((kind: string, _productId: number, items: readonly unknown[]) => of(
        items.length > 1 ? `The product ${kind}s were replaced successfully.` : `The product ${kind} was replaced successfully.`,
      )),
      deleteProductMedia: vi.fn((kind: string) => of(`The product ${kind} was deleted successfully.`)),
    };
    sellerOnboarding = { getSellerIdIfSeller: vi.fn(() => of(undefined)) };
  });

  // CHANGED (new): the screen is created for one login type (AddProduct, its base, reads the user type).
  async function createScreen(userType: 'ADMIN' | 'SELLER'): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [EditProduct],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { user: signal({ userType }) } },
        { provide: ProductCatalogService, useValue: catalog },
        { provide: SellerOnboardingService, useValue: sellerOnboarding },
        { provide: ToastService, useValue: toast },
        { provide: S3ImageService, useValue: s3Images },
      ],
    }).compileComponents();
    vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    fixture = TestBed.createComponent(EditProduct);
    fixture.componentRef.setInput('id', '1');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    component = fixture.componentInstance as unknown as EditProductHarness;
  }

  /** Opens another product (products/get answers `details` for it). */
  // CHANGED (new)
  async function openProduct(id: string, details: (id: number) => ProductDetails): Promise<void> {
    catalog.loadProductById.mockImplementation((productId: string | number) => of(details(Number(productId))));
    fixture.componentRef.setInput('id', id);
    render();
    await fixture.whenStable();
    render();
  }

  // CHANGED: a Seller login sees the same image and video list as an Admin (it used to see one image and one video).
  describe('Seller login', () => {
    beforeEach(() => createScreen('SELLER'));

    it('prefills the form from the selected product', () => {
      expect(catalog.loadProductCodes).toHaveBeenCalledTimes(2);
      expect(catalog.loadProductCodes).toHaveBeenNthCalledWith(1, -1);
      expect(catalog.loadProductCodes).toHaveBeenNthCalledWith(2, 1);
      expect(catalog.loadProductById).toHaveBeenCalledWith('1');
      expect(component.productDetailsStatus()).toBe('success');
      expect(component.valueFor('productName')).toBe('Wireless Earbuds');
      expect(component.valueFor('sku')).toBe('1');
      expect(component.hasVariants()).toBe(true);
      expect(component.valueFor('category')).toBe('3');
      expect(component.valueFor('subcategory')).toBe('5');
      expect(component.valueFor('brand')).toBe('4');
      expect(component.valueFor('taxRate')).toBe('2');
      expect(fixture.nativeElement.querySelector('#product-tax').value).toBe('2');
      expect(component.valueFor('description')).toBe('Noise cancelling earbuds');
      expect(component.valueFor('hsnCode')).toBe('851762');
      expect(component.valueFor('sellingPrice')).toBe('2500');
      expect(component.valueFor('mrp')).toBe('4999');
      expect(component.valueFor('discount')).toBe('50');
      expect(component.valueFor('stockQuantity')).toBe('120');
      expect(component.valueFor('minimumOrderQuantity')).toBe('1');
      expect(component.valueFor('maximumOrderQuantity')).toBe('10');
      expect(component.valueFor('weight')).toBe('0.25');
      expect(component.valueFor('length')).toBe('5');
      expect(component.valueFor('width')).toBe('5');
      expect(component.valueFor('height')).toBe('3');
      expect(component.productCodeLookup()).toMatchObject({
        status: 'success', options: [
          { id: '1', label: 'SKU0001' },
          { id: '14', label: 'SKU0014' },
        ],
      });
      expect(catalog.loadSubCategories).toHaveBeenCalledWith('3');
      expect(catalog.loadBrands).toHaveBeenCalledWith('3', '5');
    });

    // CHANGED (new): the saved image and video are listed like an Admin's.
    // CHANGED: no Delete here because neither has a record ID (as for an Admin), not because of the Seller login.
    it('shows the saved image and video; its PRODUCT_IMAGE can be replaced, nothing without a record ID can be deleted', () => {
      const imageUrl = productImageUrl(LEGACY_IMAGE);
      expect(component.savedImages()).toEqual([LEGACY_IMAGE_RECORD]);
      expect(component.savedVideos()).toEqual([LEGACY_VIDEO_RECORD]);
      expect(el().querySelector('.gallery-main img')?.getAttribute('src')).toBe(imageUrl);
      const tile = el().querySelector('.saved-grid__item') as HTMLElement;
      expect(tile.querySelector('img')?.getAttribute('src')).toBe(imageUrl);
      expect(tile.querySelector('input[type=file]')?.getAttribute('aria-label')).toBe('Replace product image 1');
      expect(el().querySelector('.saved-videos video')?.getAttribute('src')).toBe(LEGACY_VIDEO_RECORD.url);
      expect(el().querySelector('.saved-videos .saved-grid__note')?.textContent).toContain('Main video');
      expect(el().querySelector('.saved-grid__action--danger')).toBeNull();
      expect(el().querySelector('.edit-media .media-hint')?.textContent).not.toContain('The only image cannot be deleted.');
      component.askDeleteMedia('video', LEGACY_VIDEO_RECORD, 0);
      expect(component.mediaToDelete()).toBeNull();
    });

    // CHANGED (new): DISCOUNT is an amount, like on Add Product (the label said "%").
    it('labels the discount as an amount', () => {
      const label = fixture.nativeElement.querySelector('label[for="product-discount"]') as HTMLElement;
      expect(label.textContent?.trim()).toBe('Discount Amount');
      expect(fixture.nativeElement.querySelector('#product-discount')?.getAttribute('max')).toBeNull();
    });

    it('reloads dependent options and clears previous IDs when selections change', () => {
      component.updateCategory(selectEvent('9'));
      expect(component.valueFor('category')).toBe('9');
      expect(component.valueFor('subcategory')).toBe('');
      expect(component.valueFor('brand')).toBe('');
      expect(catalog.loadSubCategories).toHaveBeenLastCalledWith('9');

      component.updateSubcategory(selectEvent('10'));
      expect(component.valueFor('subcategory')).toBe('10');
      expect(component.valueFor('brand')).toBe('');
      expect(catalog.loadBrands).toHaveBeenLastCalledWith('9', '10');
    });

    it('loads product-code options again for the newly selected product record', async () => {
      fixture.componentRef.setInput('id', '21');
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(catalog.loadProductCodes).toHaveBeenCalledTimes(4);
      expect(catalog.loadProductCodes).toHaveBeenNthCalledWith(3, -1);
      expect(catalog.loadProductCodes).toHaveBeenNthCalledWith(4, 21);
      expect(component.valueFor('sku')).toBe('14');
      expect(catalog.loadProductById).toHaveBeenLastCalledWith('21');
    });

    it('shows a not-found state for an unknown product id', () => {
      fixture.componentRef.setInput('id', '99999');
      fixture.detectChanges();
      expect(catalog.loadProductById).toHaveBeenLastCalledWith('99999');
      expect(fixture.nativeElement.textContent).toContain('Product not found');
    });

    it('does not submit when both order quantities are empty', () => {
      component.updateValue('minimumOrderQuantity', inputEvent(''));
      component.updateValue('maximumOrderQuantity', inputEvent(''));
      component.updateValue('productName', inputEvent('Updated earbuds'));

      component.saveProduct();

      expect(catalog.updateProduct).not.toHaveBeenCalled();
      expect(component.fieldError('minimumOrderQuantity')).toBe('This field is required.');
      expect(component.fieldError('maximumOrderQuantity')).toBe('This field is required.');
    });

    it('does not submit when minimum order quantity is empty', () => {
      component.updateValue('minimumOrderQuantity', inputEvent(''));
      component.updateValue('maximumOrderQuantity', inputEvent('8'));

      component.saveProduct();

      expect(catalog.updateProduct).not.toHaveBeenCalled();
      expect(component.fieldError('minimumOrderQuantity')).toBe('This field is required.');
    });

    it('does not submit when maximum order quantity is empty', () => {
      component.updateValue('minimumOrderQuantity', inputEvent('2'));
      component.updateValue('maximumOrderQuantity', inputEvent(''));

      component.saveProduct();

      expect(catalog.updateProduct).not.toHaveBeenCalled();
      expect(component.fieldError('maximumOrderQuantity')).toBe('This field is required.');
    });

    it('updates successfully when both order quantities are valid', () => {
      component.updateValue('minimumOrderQuantity', inputEvent('2'));
      component.updateValue('maximumOrderQuantity', inputEvent('8'));
      component.updateValue('productName', inputEvent('Updated earbuds'));

      component.saveProduct();

      expect(catalog.updateProduct).toHaveBeenCalledTimes(1);
      expect(catalog.updateProduct.mock.calls[0][0]).toMatchObject({
        MINIMUM_ORDER_QUANTITY: 2,
        MAXIMUM_ORDER_QUANTITY: 8,
      });
      expect(toast.showSuccess).toHaveBeenCalledWith('Product updated successfully');
    });

    it('displays both order quantity labels as required', () => {
      const labels = [...fixture.nativeElement.querySelectorAll('label.product-label')]
        .filter((label: HTMLLabelElement) => /^(Minimum|Maximum) Order Qty/.test(label.textContent?.trim() ?? ''));
      expect(labels).toHaveLength(2);
      expect(labels.every((label: HTMLLabelElement) => !!label.querySelector('b'))).toBe(true);
      expect(fixture.nativeElement.querySelector('app-input[name="minimumOrderQuantity"] input')?.hasAttribute('required')).toBe(true);
      expect(fixture.nativeElement.querySelector('app-input[name="maximumOrderQuantity"] input')?.hasAttribute('required')).toBe(true);
    });

    // Scenario 1 and 7: only the details, with the stored image and video kept.
    it('sends the selected product ID and retained media with updated form fields', () => {
      component.updateValue('productName', inputEvent('Updated earbuds'));
      component.updateValue('sellingPrice', inputEvent('2300'));
      component.updateValue('stockQuantity', inputEvent('64'));
      component.saveProduct();
      expect(component.saved()).toBe(true);
      expect(catalog.updateProduct).toHaveBeenCalledWith({
        PRODUCT_ID: 1,
        PRODUCT_NAME: 'Updated earbuds',
        CATEGORY_ID: 3,
        SUB_CATEGORY_ID: 5,
        BRAND_ID: 4,
        PRODUCT_IMAGE: LEGACY_IMAGE,
        PRODUCT_VIDEO: LEGACY_VIDEO,
        PRODUCT_DESCRIPTION: 'Noise cancelling earbuds',
        HSN_CODE: '851762',
        TAX_RATE: 5,
        SELLING_PRICE: 2300,
        PRICE: 4999,
        DISCOUNT: 50,
        STOCK_QUANTITY: 64,
        MINIMUM_ORDER_QUANTITY: 1,
        MAXIMUM_ORDER_QUANTITY: 10,
        WEIGHT: 0.25,
        LENGTH: 5,
        WIDTH: 5,
        HEIGHT: 3,
      });
      expect(toast.showSuccess).toHaveBeenCalledWith('Product updated successfully');
      expect(navigate()).toHaveBeenCalledWith('/admin/products/all');
      // CHANGED (new): no media request without a picked file, and never products/insert.
      expect(s3Images.uploadImage).not.toHaveBeenCalled();
      expect(catalog.replaceProductMedia).not.toHaveBeenCalled();
      expect(catalog.insertProduct).not.toHaveBeenCalled();
      expect(catalog.insertProductWithMedia).not.toHaveBeenCalled();
    });

    // CHANGED (new)
    it("sends the Seller login's own SELLER_ID with the update", () => {
      sellerOnboarding.getSellerIdIfSeller.mockReturnValue(of(42));
      component.updateValue('stockQuantity', inputEvent('64'));
      component.saveProduct();

      expect(sellerOnboarding.getSellerIdIfSeller).toHaveBeenCalledTimes(1);
      expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({
        PRODUCT_ID: 1, PRODUCT_NAME: 'Wireless Earbuds', STOCK_QUANTITY: 64,
        PRODUCT_IMAGE: LEGACY_IMAGE, SELLER_ID: 42,
      }));
      // CHANGED: then All Products, after the message.
      expectListingAfter('Product updated successfully');
    });

    // CHANGED (new)
    it('updates nothing when the Seller login has no seller account', () => {
      sellerOnboarding.getSellerIdIfSeller.mockReturnValue(
        throwError(() => new Error('The authenticated user does not have a valid seller account.')),
      );
      catalog.getErrorMessage.mockImplementation((error: unknown) => (error as Error).message);
      component.saveProduct();

      expect(catalog.updateProduct).not.toHaveBeenCalled();
      expect(toast.showError).toHaveBeenCalledWith('The authenticated user does not have a valid seller account.');
      expect(component.isSubmitting()).toBe(false);
    });

    it('prevents a second update while the first request is processing', () => {
      const response = new Subject<string>();
      catalog.updateProduct.mockReturnValue(response);

      component.saveProduct();
      component.saveProduct();

      expect(catalog.updateProduct).toHaveBeenCalledTimes(1);
      expect(component.isSubmitting()).toBe(true);
      response.next('Product updated successfully');
      response.complete();
      expect(component.isSubmitting()).toBe(false);
    });

    // CHANGED: the PRODUCT_IMAGE (no image record, so no PRODUCT_IMAGE_ID) is replaced with Replace, still through S3
    // and products/update.
    it('replaces a PRODUCT_IMAGE without an image record through S3 and products/update, as before', () => {
      const image = png('replacement.png');
      component.pickReplacement('image', LEGACY_IMAGE_RECORD, fileEvent(image));
      render();

      expect(s3Images.uploadImage).not.toHaveBeenCalled();
      expect(el().querySelector('.gallery-main img')?.getAttribute('src')).toBe('blob:replacement.png');
      expect(el().querySelector('.saved-grid__badge')?.textContent?.trim()).toBe('New');

      component.saveProduct();
      // Uploaded to the "products" folder under the unique file name generated when it was picked.
      expect(s3Images.uploadImage).toHaveBeenCalledWith(image, expect.stringMatching(/^[0-9a-f]{32}\.png$/), 'products');
      expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({
        PRODUCT_ID: 1, PRODUCT_IMAGE: NEW_KEY, PRODUCT_VIDEO: LEGACY_VIDEO,
      }));
      expect(catalog.replaceProductMedia).not.toHaveBeenCalled();
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:replacement.png');
      expect(navigate()).toHaveBeenCalledWith('/admin/products/all');
    });

    it('keeps the saved image and uploads nothing when no new image is selected', () => {
      component.saveProduct();

      expect(s3Images.uploadImage).not.toHaveBeenCalled();
      expect(s3Images.imageUrl).not.toHaveBeenCalled(); // a legacy path is not an S3 key
      expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({
        PRODUCT_IMAGE: LEGACY_IMAGE,
      }));
    });

    it('sends the selected tax percentage when the tax-rate dropdown changes', () => {
      component.updateValue('taxRate', selectEvent('4'));
      component.saveProduct();

      expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({
        TAX_RATE: 18,
      }));
    });

    it('notifies on update failure and leaves the form available for retry', () => {
      catalog.updateProduct.mockReturnValue(throwError(() => new Error('Update rejected')));
      component.saveProduct();

      expect(toast.showError).toHaveBeenCalledWith('Lookup failed');
      expect(component.saved()).toBe(false);
      expect(component.isSubmitting()).toBe(false);
      expect(navigate()).not.toHaveBeenCalled();
    });

    it('keeps the selected product ID dynamic when the route changes', async () => {
      fixture.componentRef.setInput('id', '21');
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      component.saveProduct();
      expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({ PRODUCT_ID: 21 }));
    });

    it('rejects an invalid selling price but allows missing weight and length', () => {
      component.updateValue('sellingPrice', inputEvent('9999'));
      component.updateValue('weight', inputEvent(''));
      component.updateValue('length', inputEvent(''));
      component.saveProduct();
      expect(component.attemptedSave()).toBe(true);
      expect(component.fieldError('sellingPrice')).toBe('Selling price cannot exceed MRP.');
      expect(component.fieldError('weight')).toBeNull();
      expect(component.fieldError('length')).toBeNull();
      expect(component.saved()).toBe(false);
      expect(catalog.updateProduct).not.toHaveBeenCalled();
    });

    it('updates successfully when weight and length are empty', () => {
      component.updateValue('weight', inputEvent(''));
      component.updateValue('length', inputEvent(''));
      component.updateValue('productName', inputEvent('Updated earbuds'));

      component.saveProduct();

      expect(catalog.updateProduct).toHaveBeenCalledTimes(1);
      expect(catalog.updateProduct.mock.calls[0][0]).toMatchObject({
        WEIGHT: null,
        LENGTH: null,
      });
      expect(toast.showSuccess).toHaveBeenCalledWith('Product updated successfully');
    });

    // CHANGED (new): a Seller's product with image and video records (scenarios 2–6 and 9).
    describe('with image and video records', () => {
      const dialog = () => el().querySelector('.media-delete-dialog') as HTMLElement | null;

      beforeEach(() => openProduct('11', (id) => recordProduct(id)));

      // CHANGED: a Seller deletes saved media too (the user's requirement, 2026-12-12); it had no Delete.
      it('lists every saved image and video with Replace and Delete', () => {
        expect(tileImages()).toEqual([FRONT.imageUrl, SIDE.imageUrl]);
        expect([...el().querySelectorAll('.saved-grid input[type=file]')].map((input) => input.getAttribute('aria-label')))
          .toEqual(['Replace product image 1', 'Replace product image 2']);
        expect(el().querySelector('.saved-videos input[type=file]')?.getAttribute('aria-label')).toBe('Replace product video 1');
        expect([...el().querySelectorAll('.saved-grid__action--danger')].map((button) => button.getAttribute('aria-label')))
          .toEqual(['Delete product image 1', 'Delete product image 2', 'Delete product video 1']);
      });

      // CHANGED (new): the Seller's Delete opens the same confirmation and sends the same request as the Admin's.
      it('deletes one image only after the confirmation, then drops it and reads the list again', () => {
        catalog.loadProductById.mockImplementation((id: string | number) => of(recordProduct(Number(id), { IMAGE_RECORDS: [SIDE] })));
        (el().querySelectorAll<HTMLButtonElement>('.saved-grid .saved-grid__action--danger')[0]).click();
        render();

        expect(component.mediaToDelete()).toMatchObject({ kind: 'image', id: 10 });
        expect(dialog()?.textContent).toContain('Delete Image 1 of “Wireless Earbuds”?');
        expect(catalog.deleteProductMedia).not.toHaveBeenCalled();

        component.confirmDeleteMedia();
        render();
        expect(catalog.deleteProductMedia).toHaveBeenCalledTimes(1);
        expect(catalog.deleteProductMedia).toHaveBeenCalledWith('image', 11, 10);
        expect(toast.showSuccess).toHaveBeenCalledWith('The product image was deleted successfully.');
        expect(dialog()).toBeNull();
        expect(component.savedImages()).toEqual([SIDE]);
        expect(component.savedVideos()).toEqual([DEMO]);
      });

      // CHANGED (new)
      it('deletes one video with its video ID', () => {
        catalog.loadProductById.mockImplementation((id: string | number) => of(recordProduct(Number(id), { VIDEO_RECORDS: [] })));
        (el().querySelector<HTMLButtonElement>('.saved-videos .saved-grid__action--danger'))!.click();
        render();
        expect(component.mediaToDelete()).toMatchObject({ kind: 'video', id: 5 });

        component.confirmDeleteMedia();
        expect(catalog.deleteProductMedia).toHaveBeenCalledWith('video', 11, 5);
        expect(component.savedVideos()).toEqual([]);
        expect(component.savedImages()).toEqual([FRONT, SIDE]);
      });

      // CHANGED (new): as for an Admin, the product's only image keeps a disabled Delete.
      it("keeps the product's only image: its Delete is disabled and asks nothing", async () => {
        await openProduct('12', (id) => recordProduct(id, { IMAGE_RECORDS: [FRONT] }));
        expect(component.savedImages()).toEqual([FRONT]);
        const deleteButton = el().querySelector<HTMLButtonElement>('.saved-grid .saved-grid__action--danger');
        expect(deleteButton?.disabled).toBe(true);

        component.askDeleteMedia('image', FRONT, 0);
        expect(component.mediaToDelete()).toBeNull();
        expect(catalog.deleteProductMedia).not.toHaveBeenCalled();
      });

      // CHANGED: all the images in one request and the video in another (it was one request per file).
      it('sends only the picked images and video, each ID with its file, and no details or SELLER_ID', () => {
        sellerOnboarding.getSellerIdIfSeller.mockReturnValue(of(42));
        component.pickReplacement('image', FRONT, fileEvent(png('front-2.png')));
        component.pickReplacement('image', SIDE, fileEvent(png('side-2.png')));
        component.pickReplacement('video', DEMO, fileEvent(mp4('demo-2.mp4')));
        component.saveProduct();

        expect(sentFiles()).toEqual([
          ['image', 11, [[10, 'front-2.png'], [11, 'side-2.png']]],
          ['video', 11, [[5, 'demo-2.mp4']]],
        ]);
        expect(catalog.updateProduct).not.toHaveBeenCalled();
        expect(sellerOnboarding.getSellerIdIfSeller).not.toHaveBeenCalled();
        expect(toast.showSuccess).toHaveBeenCalledWith('2 images and 1 video were replaced successfully.');
      });

      // CHANGED (new): a Seller ticks several images and picks their files at once, like an Admin.
      it('replaces the ticked images with one pick, in one request', () => {
        component.toggleSelected('image', FRONT, checkEvent(true));
        component.toggleSelected('image', SIDE, checkEvent(true));
        render();
        expect(el().querySelector('.edit-media__bulk label')?.textContent?.trim()).toBe('Replace selected (2)');

        component.pickSelectedReplacements('image', fileEvent(png('2.png'), png('1.png')));
        component.saveProduct();

        expect(sentFiles()).toEqual([['image', 11, [[10, '1.png'], [11, '2.png']]]]);
        expect(toast.showSuccess).toHaveBeenCalledWith('The product images were replaced successfully.');
      });

      it('sends the edited details with its SELLER_ID first, then the picked image', () => {
        sellerOnboarding.getSellerIdIfSeller.mockReturnValue(of(42));
        const order: string[] = [];
        catalog.updateProduct.mockImplementation(() => {
          order.push('details');
          return of('Product updated successfully');
        });
        catalog.replaceProductMedia.mockImplementation((kind: string, _productId: number, items: { mediaId: number }[]) => {
          order.push(`${kind}:${items.map(({ mediaId }) => mediaId).join(',')}`);
          return of(`The product ${kind} was replaced successfully.`);
        });
        component.updateValue('stockQuantity', inputEvent('70'));
        component.pickReplacement('image', SIDE, fileEvent(png('side-2.png')));
        component.saveProduct();

        expect(order).toEqual(['details', 'image:11']);
        expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({
          PRODUCT_ID: 11, STOCK_QUANTITY: 70, PRODUCT_IMAGE: FRONT.path, PRODUCT_VIDEO: DEMO.path, SELLER_ID: 42,
        }));
        // CHANGED: then All Products, after the message (the screen used to stay when files were sent).
        expectListingAfter('Product updated successfully. 1 image replaced.');
      });

      // CHANGED (new)
      it('opens All Products after the files alone were replaced too', () => {
        component.pickReplacement('video', DEMO, fileEvent(mp4('demo-2.mp4')));
        component.saveProduct();

        expect(sentFiles()).toEqual([['video', 11, [[5, 'demo-2.mp4']]]]);
        expectListingAfter('The product video was replaced successfully.');
      });

      // CHANGED (new)
      it('stays for another try when a file request fails, even after the details were saved', () => {
        catalog.replaceProductMedia.mockReturnValue(throwError(() => new Error('Image not found')));
        catalog.getErrorMessage.mockReturnValue('Image not found');
        component.updateValue('stockQuantity', inputEvent('70'));
        component.pickReplacement('image', SIDE, fileEvent(png('side-2.png')));
        component.saveProduct();

        expect(catalog.updateProduct).toHaveBeenCalledTimes(1);
        expect(toast.showError).toHaveBeenCalledWith(
          'Product updated successfully. 1 image could not be replaced. Image 2: Image not found. Update the product again to retry.',
        );
        expect(toast.showSuccess).not.toHaveBeenCalled();
        expect(component.replacementFor('image', SIDE)).toMatchObject({ error: 'Image not found' });
        expect(navigate()).not.toHaveBeenCalled();
      });

      // CHANGED (new): no Add images / Add videos for a Seller either (no products/images|videos/insert).
      it('offers no Add images / Add videos', () => {
        expect(el().querySelector('input[aria-label="Add new product images"]')).toBeNull();
        expect(el().querySelector('input[aria-label="Add new product videos"]')).toBeNull();
        expect(el().querySelector('.media-panel')?.textContent).not.toContain('Add images');
      });
    });

    // CHANGED (new): products whose PRODUCT_IMAGE is an S3 key (no image record).
    describe('with an image stored in S3', () => {
      const S3_RECORD: ProductImageRecord = { id: null, path: SAVED_KEY, imageKey: SAVED_KEY };
      const loadS3Product = () => openProduct('7', (id) => ({
        ...productDetails(id), PRODUCT_IMAGE: SAVED_KEY, IMAGE_RECORDS: [S3_RECORD],
      }));
      const mainImage = () => el().querySelector('.gallery-main img') as HTMLImageElement | null;

      it('shows the saved image from its signed URL', async () => {
        await loadS3Product();

        expect(s3Images.imageUrl).toHaveBeenCalledWith(SAVED_KEY, { refresh: false });
        expect(mainImage()?.getAttribute('src')).toBe(SIGNED_URL);
        expect(el().querySelector('.saved-grid img')?.getAttribute('src')).toBe(SIGNED_URL);
      });

      it('shows a loading state until the URL arrives, and the key is still saved meanwhile', async () => {
        s3Images.imageUrl.mockReturnValue(new Subject<string>());
        await loadS3Product();

        expect(el().querySelector('.gallery-main')?.textContent).toContain('Loading image…');
        component.saveProduct();
        expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({ PRODUCT_IMAGE: SAVED_KEY }));
      });

      it('explains when the saved image cannot be displayed and keeps it on update', async () => {
        s3Images.imageUrl.mockReturnValue(throwError(() => new Error('Not found')));
        await loadS3Product();

        expect(el().querySelector('.gallery-main')?.textContent)
          .toContain('The saved image could not be displayed. It is kept unless you change it.');
        component.saveProduct();
        expect(s3Images.uploadImage).not.toHaveBeenCalled();
        expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({ PRODUCT_IMAGE: SAVED_KEY }));
      });

      it('previews a new image in place of the saved one, and Undo shows the saved image again', async () => {
        await loadS3Product();
        component.pickReplacement('image', S3_RECORD, fileEvent(new File(['new'], 'new-look.jpg', { type: 'image/jpeg' })));
        render();

        expect(mainImage()?.getAttribute('src')).toBe('blob:new-look.jpg');
        expect(el().querySelector('.gallery-caption')?.textContent).toContain('It is uploaded when you update the product.');
        expect(s3Images.uploadImage).not.toHaveBeenCalled();

        (el().querySelector('.saved-grid__actions button') as HTMLButtonElement).click();
        render();
        expect(revokeObjectURL).toHaveBeenCalledWith('blob:new-look.jpg');
        expect(mainImage()?.getAttribute('src')).toBe(SIGNED_URL);
        expect(component.replacementFor('image', S3_RECORD)).toBeNull();
      });

      it('replaces the saved image with the uploaded one', async () => {
        await loadS3Product();
        const image = new File(['new'], 'new-look.jpg', { type: 'image/jpeg' });
        component.pickReplacement('image', S3_RECORD, fileEvent(image));
        component.saveProduct();

        expect(s3Images.uploadImage).toHaveBeenCalledWith(image, expect.stringMatching(/^[0-9a-f]{32}\.jpg$/), 'products');
        expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({ PRODUCT_ID: 7, PRODUCT_IMAGE: NEW_KEY }));
        expect(navigate()).toHaveBeenCalledWith('/admin/products/all');
      });

      it('does not update the product when the new image fails to upload, and keeps it for a retry', async () => {
        s3Images.uploadImage.mockReturnValue(throwError(() => new Error('Bucket unavailable')));
        await loadS3Product();
        component.pickReplacement('image', S3_RECORD, fileEvent(new File(['new'], 'new-look.jpg', { type: 'image/jpeg' })));
        component.saveProduct();
        render();

        expect(catalog.updateProduct).not.toHaveBeenCalled();
        expect(component.imageError()).toBe('The product image could not be uploaded. Bucket unavailable.');
        expect(el().querySelector('.edit-media')?.textContent).toContain('The product image could not be uploaded.');
        expect(toast.showError).toHaveBeenCalled();
        expect(component.saveStage()).toBe('idle');
        expect(component.replacementFor('image', S3_RECORD)).not.toBeNull();
        expect(navigate()).not.toHaveBeenCalled();
      });
    });
  });

  // CHANGED (new): an Admin edits every saved image and video.
  // CHANGED: Replace picks a file and Update Product sends it (it used to be sent at once); the details are sent only
  // when a field was changed (or nothing else is to be sent).
  describe('Admin login', () => {
    const dialog = () => el().querySelector('.media-delete-dialog') as HTMLElement | null;

    beforeEach(async () => {
      catalog.loadProductById.mockImplementation((id: string | number) => of(recordProduct(Number(id))));
      await createScreen('ADMIN');
    });

    it('loads every saved image and video with its own Replace and Delete, the first image shown large', () => {
      expect(catalog.loadProductById).toHaveBeenCalledWith('1');
      expect(component.valueFor('productName')).toBe('Wireless Earbuds');
      expect(component.valueFor('brand')).toBe('4');
      expect(component.savedImages()).toEqual([FRONT, SIDE]);
      expect(component.savedVideos()).toEqual([DEMO]);

      const tiles = [...el().querySelectorAll('.saved-grid__item')];
      expect(tileImages()).toEqual([FRONT.imageUrl, SIDE.imageUrl]);
      expect(tiles.map((tile) => tile.querySelector('input[type=file]')?.getAttribute('aria-label')))
        .toEqual(['Replace product image 1', 'Replace product image 2']);
      expect(tiles.map((tile) => tile.querySelector('button')?.textContent?.trim())).toEqual(['Delete', 'Delete']);
      expect(el().querySelector('.saved-videos video')?.getAttribute('src')).toBe(DEMO.url);
      expect(el().querySelector('.saved-videos__name')?.textContent).toContain('demo.mp4');
      expect(el().querySelector('.gallery-main img')?.getAttribute('src')).toBe(FRONT.imageUrl);
    });

    // CHANGED: an Admin replaces it too, through S3 and products/update (the user's choice, 2026-12-10); it had no
    // Replace. Still no Delete: it has no PRODUCT_IMAGE_ID.
    it('replaces a PRODUCT_IMAGE without an image ID through S3 and products/update, with no SELLER_ID and no Delete', async () => {
      const S3_RECORD: ProductImageRecord = { id: null, path: SAVED_KEY, imageKey: SAVED_KEY };
      await openProduct('7', (id) => recordProduct(id, {
        PRODUCT_IMAGE: SAVED_KEY, IMAGE_RECORDS: [S3_RECORD], VIDEO_RECORDS: [],
      }));

      const tile = el().querySelector('.saved-grid__item') as HTMLElement;
      expect(s3Images.imageUrl).toHaveBeenCalledWith(SAVED_KEY, { refresh: false });
      expect(tile.querySelector('img')?.getAttribute('src')).toBe(SIGNED_URL);
      expect(tile.querySelector('input[type=file]')?.getAttribute('aria-label')).toBe('Replace product image 1');
      expect(tile.querySelector('input[type=checkbox]')?.getAttribute('aria-label')).toBe('Select product image 1');
      expect(tile.querySelector('.saved-grid__action--danger')).toBeNull();
      expect(tile.querySelector('.saved-grid__note')).toBeNull();
      expect(el().textContent).toContain('No saved videos.');

      const image = png('new-main.png');
      pickFiles(tile.querySelector('input[type=file]') as HTMLInputElement, image);
      render();
      expect(el().querySelector('.gallery-main img')?.getAttribute('src')).toBe('blob:new-main.png');
      component.saveProduct();

      expect(s3Images.uploadImage).toHaveBeenCalledWith(image, expect.stringMatching(/^[0-9a-f]{32}\.png$/), 'products');
      expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({ PRODUCT_ID: 7, PRODUCT_IMAGE: NEW_KEY }));
      expect(catalog.updateProduct.mock.calls[0][0]).not.toHaveProperty('SELLER_ID');
      expect(catalog.replaceProductMedia).not.toHaveBeenCalled();
      expect(catalog.insertProduct).not.toHaveBeenCalled();
      expect(navigate()).toHaveBeenCalledWith('/admin/products/all');
    });

    // Scenario 1 and 7.
    it('updates the details as JSON with the stored image and video, CREATED_BY from the service, and no SELLER_ID', () => {
      component.updateValue('productName', inputEvent('lenovo 110'));
      component.updateValue('sellingPrice', inputEvent('2300'));
      component.updateValue('discount', inputEvent('2699'));
      component.saveProduct();

      expect(catalog.updateProduct).toHaveBeenCalledTimes(1);
      expect(catalog.updateProduct).toHaveBeenCalledWith({
        PRODUCT_ID: 1,
        PRODUCT_NAME: 'lenovo 110',
        CATEGORY_ID: 3,
        SUB_CATEGORY_ID: 5,
        BRAND_ID: 4,
        PRODUCT_IMAGE: FRONT.path,
        PRODUCT_VIDEO: DEMO.path,
        PRODUCT_DESCRIPTION: 'Noise cancelling earbuds',
        HSN_CODE: '851762',
        TAX_RATE: 5,
        SELLING_PRICE: 2300,
        PRICE: 4999,
        DISCOUNT: 2699,
        STOCK_QUANTITY: 120,
        MINIMUM_ORDER_QUANTITY: 1,
        MAXIMUM_ORDER_QUANTITY: 10,
        WEIGHT: 0.25,
        LENGTH: 5,
        WIDTH: 5,
        HEIGHT: 3,
      });
      expect(catalog.updateProduct.mock.calls[0][0]).not.toHaveProperty('SELLER_ID');
      // Only products/update: never products/insert (a second product), and no media request.
      expect(catalog.insertProduct).not.toHaveBeenCalled();
      expect(catalog.insertProductWithMedia).not.toHaveBeenCalled();
      expect(catalog.replaceProductMedia).not.toHaveBeenCalled();
      expect(catalog.deleteProductMedia).not.toHaveBeenCalled();
      expect(toast.showSuccess).toHaveBeenCalledWith('Product updated successfully');
      expect(navigate()).toHaveBeenCalledWith('/admin/products/all');
    });

    // Scenario 2 and 8.
    it('keeps a picked image until Update Product, then sends only it with its PRODUCT_IMAGE_ID and reads the list again', () => {
      const replacement = png('new-side.png');
      const newSide = { ...SIDE, id: 12, imageUrl: 'https://cdn.test/products/1/images/new-side.png' };
      catalog.loadProductById.mockImplementation((id: string | number) => of(recordProduct(Number(id), {
        IMAGE_RECORDS: [FRONT, newSide],
      })));
      component.pickReplacement('image', SIDE, fileEvent(replacement));
      render();

      expect(catalog.replaceProductMedia).not.toHaveBeenCalled();
      expect(tileImages()).toEqual([FRONT.imageUrl, 'blob:new-side.png']);
      const tile = el().querySelectorAll('.saved-grid__item')[1] as HTMLElement;
      expect(tile.querySelector('.saved-grid__badge')?.textContent?.trim()).toBe('New');
      expect(tile.querySelector('button')?.getAttribute('aria-label')).toBe('Undo the new file for product image 2');
      expect(el().querySelector('.edit-media__head small')?.textContent?.trim()).toBe('2 saved · 1 to replace');

      component.saveProduct();
      render();
      expect(catalog.replaceProductMedia).toHaveBeenCalledTimes(1);
      expect(catalog.replaceProductMedia.mock.calls[0][2][0].file).toBe(replacement);
      expect(sentFiles()).toEqual([['image', 1, [[11, 'new-side.png']]]]);
      expect(catalog.updateProduct).not.toHaveBeenCalled();
      expect(toast.showSuccess).toHaveBeenCalledWith('The product image was replaced successfully.');
      expect(catalog.loadProductById).toHaveBeenCalledTimes(2);
      expect(component.savedImages().map((image) => image.id)).toEqual([10, 12]);
      expect(tileImages()).toEqual([FRONT.imageUrl, newSide.imageUrl]);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:new-side.png');
      expect(component.mediaRefresh()).toBe('idle');
      expect(component.saved()).toBe(true);
      // CHANGED: then All Products, after the message (the screen used to stay, showing the new image).
      expectListingAfter('The product image was replaced successfully.');
    });

    // Scenario 3.
    // CHANGED: one request with both IDs and both files, in the list's order (it was one request per file).
    it('sends several picked images in one request, in the list order, leaving the rest as they are', () => {
      component.pickReplacement('image', SIDE, fileEvent(png('second.png')));
      component.pickReplacement('image', FRONT, fileEvent(png('first.png')));
      render();
      expect(el().querySelector('.gallery-main img')?.getAttribute('src')).toBe('blob:first.png');
      expect(el().querySelector('.gallery-caption')?.textContent).toContain('New image.');

      component.saveProduct();
      expect(sentFiles()).toEqual([['image', 1, [[10, 'first.png'], [11, 'second.png']]]]);
      expect(catalog.updateProduct).not.toHaveBeenCalled();
      expect(catalog.deleteProductMedia).not.toHaveBeenCalled();
      expect(toast.showSuccess).toHaveBeenCalledWith('The product images were replaced successfully.');
      expect(component.savedVideos()).toEqual([DEMO]);
    });

    // Scenario 4.
    it('sends a picked video with its video ID', () => {
      component.pickReplacement('video', DEMO, fileEvent(mp4('new-demo.mp4')));
      render();
      expect(el().querySelector('.saved-videos video')?.getAttribute('src')).toBe('blob:new-demo.mp4');
      expect(el().querySelector('.saved-videos__name')?.textContent).toContain('new-demo.mp4');

      component.saveProduct();
      expect(sentFiles()).toEqual([['video', 1, [[5, 'new-demo.mp4']]]]);
      expect(toast.showSuccess).toHaveBeenCalledWith('The product video was replaced successfully.');
    });

    // Scenario 5.
    it('sends several picked videos in one request, each ID with its file', async () => {
      await openProduct('4', (id) => recordProduct(id, { VIDEO_RECORDS: [DEMO, CLIP] }));
      component.pickReplacement('video', DEMO, fileEvent(mp4('demo-2.mp4')));
      component.pickReplacement('video', CLIP, fileEvent(mp4('clip-2.mp4')));
      component.saveProduct();

      expect(sentFiles()).toEqual([['video', 4, [[5, 'demo-2.mp4'], [6, 'clip-2.mp4']]]]);
      expect(toast.showSuccess).toHaveBeenCalledWith('The product videos were replaced successfully.');
    });

    // Scenario 6 and 8.
    it('sends the edited details first, then the picked images and video, each with the right IDs', () => {
      const order: string[] = [];
      catalog.updateProduct.mockImplementation(() => {
        order.push('details');
        return of('Product updated successfully');
      });
      catalog.replaceProductMedia.mockImplementation((kind: string, productId: number, items: { mediaId: number }[]) => {
        order.push(`${kind}:${productId}:${items.map(({ mediaId }) => mediaId).join(',')}`);
        return of(`The product ${kind} was replaced successfully.`);
      });
      component.updateValue('stockQuantity', inputEvent('80'));
      component.pickReplacement('video', DEMO, fileEvent(mp4('demo-2.mp4')));
      component.pickReplacement('image', SIDE, fileEvent(png('side-2.png')));
      component.pickReplacement('image', FRONT, fileEvent(png('front-2.png')));
      component.saveProduct();

      expect(order).toEqual(['details', 'image:1:10,11', 'video:1:5']);
      expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({
        PRODUCT_ID: 1, STOCK_QUANTITY: 80, PRODUCT_IMAGE: FRONT.path, PRODUCT_VIDEO: DEMO.path,
      }));
      expect(catalog.updateProduct.mock.calls[0][0]).not.toHaveProperty('SELLER_ID');
      expect(catalog.loadProductById).toHaveBeenCalledTimes(2);
      expect(component.saved()).toBe(true);
      // CHANGED: then All Products, after the message (the screen used to stay when files were sent).
      expectListingAfter('Product updated successfully. 2 images and 1 video replaced.');
      expect(catalog.insertProduct).not.toHaveBeenCalled();
      expect(catalog.insertProductWithMedia).not.toHaveBeenCalled();
    });

    it('sends no file when the details update fails, and keeps the picked files', () => {
      catalog.updateProduct.mockReturnValue(throwError(() => new Error('Update rejected')));
      component.updateValue('productName', inputEvent('Renamed'));
      component.pickReplacement('image', SIDE, fileEvent(png('side-2.png')));
      component.saveProduct();

      expect(catalog.replaceProductMedia).not.toHaveBeenCalled();
      expect(toast.showError).toHaveBeenCalledWith('Lookup failed');
      expect(component.replacementFor('image', SIDE)).not.toBeNull();
      expect(component.isSubmitting()).toBe(false);
      expect(navigate()).not.toHaveBeenCalled();
    });

    // CHANGED: a failed request keeps all its files (the images' request here); the other request still goes.
    it('keeps the files of a request that failed, marked, still sends the other request, and retries only them', () => {
      const front = png('front-2.png');
      catalog.replaceProductMedia.mockImplementation((kind: string) =>
        kind === 'image' ? throwError(() => new Error('Image not found')) : of(`The product ${kind} was replaced successfully.`));
      catalog.getErrorMessage.mockReturnValue('Image not found');
      component.pickReplacement('image', FRONT, fileEvent(front));
      component.pickReplacement('image', SIDE, fileEvent(png('side-2.png')));
      component.pickReplacement('video', DEMO, fileEvent(mp4('demo-2.mp4')));
      component.saveProduct();
      render();

      expect(catalog.replaceProductMedia).toHaveBeenCalledTimes(2);
      expect(toast.showError).toHaveBeenCalledWith(
        '1 video replaced. 2 images could not be replaced. Images 1 and 2: Image not found. Update the product again to retry.',
      );
      expect(component.replacementFor('image', FRONT)).toMatchObject({ file: front, error: 'Image not found' });
      expect(component.replacementFor('image', SIDE)).toMatchObject({ error: 'Image not found' });
      expect(component.replacementFor('video', DEMO)).toBeNull();
      expect(component.failedReplacementCount()).toBe(2);
      expect([...el().querySelectorAll('.saved-grid__badge')].map((badge) => badge.textContent?.trim()))
        .toEqual(['Not replaced', 'Not replaced']);
      expect(el().querySelector('.edit-media')?.textContent).toContain('2 new files were not uploaded');
      expect(component.busyMedia().size).toBe(0);
      expect(component.isSubmitting()).toBe(false);
      expect(navigate()).not.toHaveBeenCalled();

      catalog.replaceProductMedia.mockReturnValue(of('The product images were replaced successfully.'));
      component.saveProduct();
      expect(catalog.replaceProductMedia).toHaveBeenCalledTimes(3);
      expect(sentFiles()[2]).toEqual(['image', 1, [[10, 'front-2.png'], [11, 'side-2.png']]]);
      expect(catalog.updateProduct).not.toHaveBeenCalled();
      expect(component.failedReplacementCount()).toBe(0);
    });

    it('drops a picked file with Undo: nothing is sent for it', () => {
      component.pickReplacement('image', SIDE, fileEvent(png('side-2.png')));
      render();
      (el().querySelectorAll('.saved-grid__item')[1].querySelector('button') as HTMLButtonElement).click();
      render();

      expect(revokeObjectURL).toHaveBeenCalledWith('blob:side-2.png');
      expect(tileImages()).toEqual([FRONT.imageUrl, SIDE.imageUrl]);
      expect(el().querySelectorAll('.saved-grid__item')[1].querySelector('button')?.textContent?.trim()).toBe('Delete');
      component.saveProduct();
      expect(catalog.replaceProductMedia).not.toHaveBeenCalled();
      // Nothing else to send: the details, as before.
      expect(catalog.updateProduct).toHaveBeenCalledTimes(1);
      expect(navigate()).toHaveBeenCalledWith('/admin/products/all');
    });

    it('refuses a replacement file that breaks the image rules, keeping nothing', () => {
      component.pickReplacement('image', FRONT, fileEvent(new File(['x'], 'notes.txt', { type: 'text/plain' })));

      expect(component.replacementFor('image', FRONT)).toBeNull();
      expect(toast.showError).toHaveBeenCalledWith('notes.txt: Choose a PNG, JPG, or WEBP image.');
    });

    it('refuses a replacement video that is not MP4 / MOV or is larger than 20 MB', () => {
      const large = mp4('long.mp4');
      Object.defineProperty(large, 'size', { value: 21 * 1024 * 1024 });
      component.pickReplacement('video', DEMO, fileEvent(png('poster.png')));
      component.pickReplacement('video', DEMO, fileEvent(large));

      expect(component.replacementFor('video', DEMO)).toBeNull();
      expect(toast.showError.mock.calls).toEqual([
        ['poster.png: Choose an MP4 or MOV video.'],
        ['long.mp4: The video must be 20 MB or smaller.'],
      ]);
    });

    it('drops a picked image the browser cannot show, with the reason', () => {
      component.pickReplacement('image', SIDE, fileEvent(png('broken.png')));
      render();
      el().querySelectorAll('.saved-grid__item img')[1].dispatchEvent(new Event('error'));
      render();

      expect(component.replacementFor('image', SIDE)).toBeNull();
      expect(toast.showError).toHaveBeenCalledWith('broken.png: This file could not be read as an image. Choose another file.');
      expect(tileImages()).toEqual([FRONT.imageUrl, SIDE.imageUrl]);
    });

    // CHANGED: the spinner is on every file of the request running (all the images, then all the videos).
    it('shows the spinner on the files being sent, names them and locks the other actions', () => {
      const images = new Subject<string>();
      const videos = new Subject<string>();
      catalog.replaceProductMedia.mockImplementation((kind: string) => (kind === 'image' ? images : videos));
      const demo = mp4('new.mp4');
      component.pickReplacement('image', FRONT, fileEvent(png('front-2.png')));
      component.pickReplacement('image', SIDE, fileEvent(png('side-2.png')));
      component.pickReplacement('video', DEMO, fileEvent(demo));
      component.saveProduct();
      render();

      expect([...component.busyMedia()]).toEqual(['image:10', 'image:11']);
      expect(component.updateLabel()).toBe('Uploading 2 images…');
      expect(el().querySelectorAll('.saved-grid__busy').length).toBe(2);
      expect([...el().querySelectorAll<HTMLInputElement>('.edit-media input')].every((input) => input.disabled)).toBe(true);
      expect([...el().querySelectorAll<HTMLButtonElement>('.saved-grid__action--danger')].every((button) => button.disabled)).toBe(true);
      component.pickReplacement('video', DEMO, fileEvent(mp4('again.mp4')));
      component.toggleSelected('video', DEMO, checkEvent(true));
      component.askDeleteMedia('image', SIDE, 1);
      component.saveProduct();
      expect(component.replacementFor('video', DEMO)?.file).toBe(demo);
      expect(component.isSelected('video', DEMO)).toBe(false);
      expect(component.mediaToDelete()).toBeNull();
      expect(catalog.replaceProductMedia).toHaveBeenCalledTimes(1);

      images.next('Product images updated successfully');
      images.complete();
      render();
      expect([...component.busyMedia()]).toEqual(['video:5']);
      expect(component.updateLabel()).toBe('Uploading 1 video…');
      expect(el().querySelector('.saved-grid__busy')).toBeNull();
      expect(el().querySelector('.saved-videos__busy')).not.toBeNull();

      videos.next('Product video updated successfully');
      videos.complete();
      render();
      expect(el().querySelector('.saved-videos__busy')).toBeNull();
      expect(component.updateLabel()).toBe('Update Product');
      expect(toast.showSuccess).toHaveBeenCalledWith('2 images and 1 video were replaced successfully.');
    });

    // CHANGED (new): ticks and "Replace selected" (several images and videos in one editing session).
    describe('Replace selected', () => {
      const bulk = (section: 0 | 1) => el().querySelectorAll('.edit-media__bulk')[section] as HTMLElement;
      const bulkPicker = (section: 0 | 1) => bulk(section).querySelector('input[type=file]') as HTMLInputElement;
      const imageTicks = () => [...el().querySelectorAll<HTMLInputElement>('.saved-grid__select')];
      const videoTicks = () => [...el().querySelectorAll<HTMLInputElement>('.saved-videos__select')];

      beforeEach(() => openProduct('4', (id) => recordProduct(id, {
        IMAGE_RECORDS: [FRONT, SIDE, BACK], VIDEO_RECORDS: [DEMO, CLIP],
      })));

      it('puts a tick on every image and video, and Replace selected waits for a tick', () => {
        expect(imageTicks().map((tick) => tick.getAttribute('aria-label')))
          .toEqual(['Select product image 1', 'Select product image 2', 'Select product image 3']);
        expect(videoTicks().map((tick) => tick.getAttribute('aria-label')))
          .toEqual(['Select product video 1', 'Select product video 2']);
        // CHANGED: Replace selected alone (no Add images).
        expect([...bulk(0).querySelectorAll('label')].map((label) => label.textContent?.trim()))
          .toEqual(['Replace selected (0)']);
        expect(bulkPicker(0).multiple).toBe(true);
        expect(bulkPicker(0).disabled).toBe(true);
        expect(bulkPicker(1).accept).toContain('video/mp4');
        expect(bulk(0).querySelector('button')).toBeNull();
      });

      it('replaces the ticked images with one pick, in file-name order, and sends them in one request', () => {
        imageTicks()[0].click();
        imageTicks()[2].click();
        render();
        expect(component.selectedImageCount()).toBe(2);
        expect(el().querySelectorAll('.saved-grid__item.is-selected').length).toBe(2);
        expect(bulk(0).querySelector('label')?.textContent?.trim()).toBe('Replace selected (2)');
        expect(bulkPicker(0).disabled).toBe(false);

        pickFiles(bulkPicker(0), png('back-new.png'), png('a-front-new.png'));
        render();
        expect(tileImages()).toEqual(['blob:a-front-new.png', SIDE.imageUrl, 'blob:back-new.png']);
        expect(component.replacementFor('image', SIDE)).toBeNull();
        expect(component.selectedImageCount()).toBe(0);
        expect(el().querySelector('.edit-media__head small')?.textContent?.trim()).toBe('3 saved · 2 to replace');
        expect(catalog.replaceProductMedia).not.toHaveBeenCalled();

        component.saveProduct();
        expect(sentFiles()).toEqual([['image', 4, [[10, 'a-front-new.png'], [12, 'back-new.png']]]]);
        expect(catalog.updateProduct).not.toHaveBeenCalled();
        expect(toast.showSuccess).toHaveBeenCalledWith('The product images were replaced successfully.');
      });

      it('replaces three images and two videos in the same session: one images request and one videos request', () => {
        imageTicks().forEach((tick) => tick.click());
        videoTicks().forEach((tick) => tick.click());
        render();
        pickFiles(bulkPicker(0), png('3.png'), png('1.png'), png('2.png'));
        pickFiles(bulkPicker(1), mp4('clip-2.mp4'), mp4('demo-2.mp4'));
        component.saveProduct();

        expect(sentFiles()).toEqual([
          ['image', 4, [[10, '1.png'], [11, '2.png'], [12, '3.png']]],
          ['video', 4, [[5, 'clip-2.mp4'], [6, 'demo-2.mp4']]],
        ]);
        // CHANGED: then All Products, after the message.
        expectListingAfter('3 images and 2 videos were replaced successfully.');
        expect(catalog.insertProduct).not.toHaveBeenCalled();
      });

      it('keeps a file picked with Replace beside the ones of Replace selected, and the ticked one gets the new pick', () => {
        component.pickReplacement('image', SIDE, fileEvent(png('side-by-hand.png')));
        component.pickReplacement('image', FRONT, fileEvent(png('front-by-hand.png')));
        component.toggleSelected('image', FRONT, checkEvent(true));
        component.toggleSelected('image', BACK, checkEvent(true));
        component.pickSelectedReplacements('image', fileEvent(png('x.png'), png('y.png')));
        component.saveProduct();

        expect(sentFiles()).toEqual([['image', 4, [[10, 'x.png'], [11, 'side-by-hand.png'], [12, 'y.png']]]]);
        expect(revokeObjectURL).toHaveBeenCalledWith('blob:front-by-hand.png');
      });

      it('refuses a pick whose number of files is not the number of ticked images, keeping the ticks', () => {
        component.toggleSelected('image', FRONT, checkEvent(true));
        component.toggleSelected('image', SIDE, checkEvent(true));
        component.pickSelectedReplacements('image', fileEvent(png('only-one.png')));

        expect(toast.showError).toHaveBeenCalledWith('Choose 2 images: one new file for each selected image (you chose 1).');
        expect(component.replacementFor('image', FRONT)).toBeNull();
        expect(component.selectedImageCount()).toBe(2);
      });

      it('refuses the whole pick when a file breaks the rules', () => {
        component.toggleSelected('video', DEMO, checkEvent(true));
        component.toggleSelected('video', CLIP, checkEvent(true));
        component.pickSelectedReplacements('video', fileEvent(mp4('good.mp4'), png('poster.png')));

        expect(toast.showError).toHaveBeenCalledWith('poster.png: Choose an MP4 or MOV video.');
        expect(component.replacementFor('video', DEMO)).toBeNull();
        expect(component.replacementFor('video', CLIP)).toBeNull();
        expect(component.selectedVideoCount()).toBe(2);
      });

      it('Clear selection unticks the images; then only the details are sent', () => {
        imageTicks()[1].click();
        render();
        (bulk(0).querySelector('button') as HTMLButtonElement).click();
        render();

        expect(component.selectedImageCount()).toBe(0);
        expect(imageTicks().some((tick) => tick.checked)).toBe(false);
        component.saveProduct();
        expect(catalog.replaceProductMedia).not.toHaveBeenCalled();
        expect(catalog.updateProduct).toHaveBeenCalledTimes(1);
      });

      it('unticks a deleted image, and drops the ticks when another product is opened', async () => {
        component.toggleSelected('image', SIDE, checkEvent(true));
        component.toggleSelected('video', DEMO, checkEvent(true));
        catalog.loadProductById.mockImplementation((id: string | number) => of(recordProduct(Number(id), {
          IMAGE_RECORDS: [FRONT, BACK], VIDEO_RECORDS: [DEMO, CLIP],
        })));
        component.askDeleteMedia('image', SIDE, 1);
        component.confirmDeleteMedia();
        expect(component.selectedImageCount()).toBe(0);
        expect(component.selectedVideoCount()).toBe(1);

        await openProduct('5', (id) => recordProduct(id, { VIDEO_RECORDS: [DEMO] }));
        expect(component.selectedVideoCount()).toBe(0);
      });
    });

    it('deletes one image only after the confirmation, then drops it and reads the list again', () => {
      catalog.loadProductById.mockImplementation((id: string | number) => of(recordProduct(Number(id), { IMAGE_RECORDS: [SIDE] })));
      (el().querySelectorAll<HTMLButtonElement>('.saved-grid__action--danger')[0]).click();
      render();

      expect(component.mediaToDelete()).toMatchObject({ kind: 'image', id: 10 });
      expect(dialog()?.textContent).toContain('Delete Image');
      expect(dialog()?.textContent).toContain('Delete Image 1 of “Wireless Earbuds”?');
      expect(dialog()?.textContent).toContain('Only this image is deleted.');
      expect(catalog.deleteProductMedia).not.toHaveBeenCalled();

      component.confirmDeleteMedia();
      render();
      expect(catalog.deleteProductMedia).toHaveBeenCalledTimes(1);
      expect(catalog.deleteProductMedia).toHaveBeenCalledWith('image', 1, 10);
      expect(toast.showSuccess).toHaveBeenCalledWith('The product image was deleted successfully.');
      expect(component.mediaToDelete()).toBeNull();
      expect(dialog()).toBeNull();
      expect(component.savedImages()).toEqual([SIDE]);
      expect(component.savedVideos()).toEqual([DEMO]);
      expect(catalog.loadProductById).toHaveBeenCalledTimes(2);
    });

    it('sends nothing when the delete is cancelled', () => {
      component.askDeleteMedia('video', DEMO, 0);
      render();
      expect(dialog()?.textContent).toContain('Delete Video');
      component.cancelDeleteMedia();
      render();

      expect(dialog()).toBeNull();
      expect(catalog.deleteProductMedia).not.toHaveBeenCalled();
    });

    it('deletes one video with its PRODUCT_VIDEO_ID', () => {
      component.askDeleteMedia('video', DEMO, 0);
      component.confirmDeleteMedia();

      expect(catalog.deleteProductMedia).toHaveBeenCalledWith('video', 1, 5);
      expect(component.savedImages()).toEqual([FRONT, SIDE]);
    });

    it('keeps the confirmation open with the reason when the delete fails', () => {
      catalog.deleteProductMedia.mockReturnValue(throwError(() => new Error('Image is in use')));
      catalog.getErrorMessage.mockReturnValue('Image is in use');
      component.askDeleteMedia('image', SIDE, 1);
      component.confirmDeleteMedia();
      render();

      expect(toast.showError).toHaveBeenCalledWith('Image is in use');
      expect(component.mediaToDelete()).toMatchObject({ id: 11 });
      expect(component.mediaDeleteError()).toBe('Image is in use');
      expect(dialog()?.textContent).toContain('Image is in use');
      expect(component.savedImages()).toEqual([FRONT, SIDE]);
      expect(catalog.loadProductById).toHaveBeenCalledTimes(1);
    });

    it('offers a retry when the list cannot be read again', () => {
      catalog.loadProductById.mockReturnValue(throwError(() => new Error('offline')));
      component.pickReplacement('image', FRONT, fileEvent(png('a.png')));
      component.saveProduct();
      render();

      expect(component.mediaRefresh()).toBe('error');
      expect(el().textContent).toContain('The images and videos could not be refreshed.');
      catalog.loadProductById.mockImplementation((id: string | number) => of(recordProduct(Number(id))));
      (el().querySelector('.edit-media__status .product-lookup-retry') as HTMLButtonElement).click();
      expect(component.mediaRefresh()).toBe('idle');
    });

    // CHANGED (new): no Add images / Add videos (the backend has no products/images|videos/insert: a 404; removed
    // 2026-12-10). Edit replaces and deletes saved media only.
    it('offers no Add images / Add videos, and says how to replace', () => {
      expect(el().querySelector('input[aria-label="Add new product images"]')).toBeNull();
      expect(el().querySelector('input[aria-label="Add new product videos"]')).toBeNull();
      expect(el().querySelector('ul[aria-label="New product images to add"]')).toBeNull();
      const hints = [...el().querySelectorAll('.edit-media .media-hint')].map((hint) => hint.textContent?.trim());
      expect(hints).toEqual([
        'Replace changes one image. To change several at once, tick them, then Replace selected and choose one file for ' +
          'each (matched in file-name order). PNG, JPG or WEBP, max 5 MB each; uploaded when you update the product.',
        'Replace changes one video. To change several at once, tick them, then Replace selected and choose one file for ' +
          'each (matched in file-name order). MP4 or MOV, max 20 MB each; uploaded when you update the product.',
      ]);
      expect(el().querySelector('.edit-media__head small')?.textContent?.trim()).toBe('2 saved');
    });

    // CHANGED (new): details, images and videos each go to their own API, and nothing else.
    it('sends the details to products/update and the picked files to images/update and videos/update only', () => {
      component.updateValue('stockQuantity', inputEvent('80'));
      component.pickReplacement('image', SIDE, fileEvent(png('side-2.png')));
      component.pickReplacement('video', DEMO, fileEvent(mp4('demo-2.mp4')));
      component.saveProduct();

      expect(catalog.updateProduct).toHaveBeenCalledTimes(1);
      expect(sentFiles()).toEqual([['image', 1, [[11, 'side-2.png']]], ['video', 1, [[5, 'demo-2.mp4']]]]);
      expect(Object.keys(catalog)).not.toContain('addProductMedia');
      expect(catalog.insertProduct).not.toHaveBeenCalled();
      expect(catalog.insertProductWithMedia).not.toHaveBeenCalled();
      expect(toast.showSuccess).toHaveBeenCalledWith('Product updated successfully. 1 image and 1 video replaced.');
    });

    // CHANGED (new)
    it('shows the reason a replacement was not uploaded in the alert, from an HTML error page too', () => {
      catalog.replaceProductMedia.mockReturnValue(throwError(() => new HttpErrorResponse({
        status: 502, statusText: 'Bad Gateway',
        error: '<html><head><title>502 Bad Gateway</title></head><body><h1>502 Bad Gateway</h1></body></html>',
      })));
      component.pickReplacement('image', FRONT, fileEvent(png('front-2.png')));
      component.saveProduct();
      render();

      const reason = 'The server answered HTTP 502: “502 Bad Gateway”.';
      expect(toast.showError).toHaveBeenCalledWith(`1 image could not be replaced. Image 1: ${reason} Update the product again to retry.`);
      expect(el().querySelector('.edit-media [role=alert]')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
        `1 new file was not uploaded (marked “Not replaced”). ${reason} Update the product again to retry, or use Undo ` +
          'to keep the saved file.',
      );
    });

    it('never sends products/insert, whatever the Admin changes', () => {
      component.pickReplacement('image', FRONT, fileEvent(png('new-front.png')));
      component.pickReplacement('video', DEMO, fileEvent(mp4('new-demo.mp4')));
      component.askDeleteMedia('image', SIDE, 1);
      component.confirmDeleteMedia();
      component.updateValue('stockQuantity', inputEvent('80'));
      component.saveProduct();

      expect(catalog.replaceProductMedia).toHaveBeenCalledTimes(2);
      expect(catalog.deleteProductMedia).toHaveBeenCalledTimes(1);
      expect(catalog.updateProduct).toHaveBeenCalledTimes(1);
      expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({ PRODUCT_ID: 1, STOCK_QUANTITY: 80 }));
      expect(catalog.insertProduct).not.toHaveBeenCalled();
      expect(catalog.insertProductWithMedia).not.toHaveBeenCalled();
    });

    it("keeps the product's only image: its Delete is disabled and asks nothing", async () => {
      await openProduct('3', (id) => recordProduct(id, { IMAGE_RECORDS: [FRONT] }));

      expect(component.canDeleteImage()).toBe(false);
      const deleteButton = el().querySelector<HTMLButtonElement>('.saved-grid .saved-grid__action--danger');
      expect(deleteButton?.disabled).toBe(true);
      expect(deleteButton?.title).toBe('The only image cannot be deleted. Use Replace to change it.');
      expect(el().querySelector('.saved-grid input[type=file]')?.hasAttribute('disabled')).toBe(false);
      expect(el().querySelector('.edit-media .media-hint')?.textContent).toContain('The only image cannot be deleted.');
      component.askDeleteMedia('image', FRONT, 0);
      render();
      expect(dialog()).toBeNull();
      expect(catalog.deleteProductMedia).not.toHaveBeenCalled();
      // The only video can still be deleted (videos are optional).
      component.askDeleteMedia('video', DEMO, 0);
      expect(component.mediaToDelete()).toMatchObject({ kind: 'video', id: 5 });
    });

    it('updates the details of a product that has no image', async () => {
      await openProduct('13', (id) => recordProduct(id, {
        PRODUCT_IMAGE: null, PRODUCT_VIDEO: null, IMAGE_RECORDS: [], VIDEO_RECORDS: [],
      }));

      expect(el().querySelector('.gallery-main')?.textContent).toContain('No image');
      expect(el().textContent).toContain('No saved images.');
      component.saveProduct();
      expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({
        PRODUCT_ID: 13, PRODUCT_IMAGE: null, PRODUCT_VIDEO: null,
      }));
    });

    it('says Updating… while the update runs and stays for another try when it fails', () => {
      const response = new Subject<string>();
      catalog.updateProduct.mockReturnValue(response);
      component.saveProduct();
      render();

      expect(component.updateLabel()).toBe('Updating…');
      expect(component.mediaLocked()).toBe(true);
      component.saveProduct();
      expect(catalog.updateProduct).toHaveBeenCalledTimes(1);

      response.error(new Error('Update rejected'));
      expect(toast.showError).toHaveBeenCalledWith('Lookup failed');
      expect(component.updateLabel()).toBe('Update Product');
      expect(component.isSubmitting()).toBe(false);
      expect(navigate()).not.toHaveBeenCalled();
    });

    it('sends the stored PRODUCT_IMAGE / PRODUCT_VIDEO as last read, after a media change', () => {
      catalog.loadProductById.mockImplementation((id: string | number) => of(recordProduct(Number(id), {
        PRODUCT_IMAGE: SIDE.path, IMAGE_RECORDS: [SIDE],
      })));
      component.askDeleteMedia('image', FRONT, 0);
      component.confirmDeleteMedia();
      component.saveProduct();

      expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({ PRODUCT_IMAGE: SIDE.path, PRODUCT_VIDEO: DEMO.path }));
    });

    it('drops the picked files and the ticks when another product is opened', async () => {
      component.pickReplacement('image', SIDE, fileEvent(png('side-2.png')));
      component.toggleSelected('image', FRONT, checkEvent(true));
      await openProduct('2', (id) => recordProduct(id));

      expect(revokeObjectURL).toHaveBeenCalledWith('blob:side-2.png');
      expect(component.replacementFor('image', SIDE)).toBeNull();
      expect(component.isSelected('image', FRONT)).toBe(false);
      component.saveProduct();
      expect(catalog.replaceProductMedia).not.toHaveBeenCalled();
    });

    // CHANGED (new): one of several products on Edit Products, which updates it with updateForBatch.
    describe('inside Edit Products', () => {
      beforeEach(() => {
        fixture.componentRef.setInput('embedded', true);
        render();
      });

      const batchUpdate = () => {
        let outcome: ProductUpdateOutcome | undefined;
        component.updateForBatch().subscribe((value) => (outcome = value));
        return outcome;
      };

      it('shows the form without the page heading, Cancel or Update Product; Enter in a field sends nothing', () => {
        expect(el().querySelector('main')).toBeNull();
        expect(el().querySelector('.edit-heading')).toBeNull();
        expect(el().querySelector('.product-actions')).toBeNull();
        expect(el().querySelector('.edit-product--embedded .product-form')).not.toBeNull();
        expect(el().querySelectorAll('.saved-grid__item').length).toBe(2);
        // Its own element IDs, so a label never points at another product's field on Edit Products.
        expect(el().querySelector('#product-name, #product-stock')).toBeNull();
        expect(el().querySelector('label[for="p1-product-name"]')).not.toBeNull();
        expect(el().querySelector('#p1-product-name')).not.toBeNull();
        expect(el().querySelector('#p1-product-weight')).not.toBeNull();
        expect(el().querySelector('[aria-labelledby="p1-product-images-label"] #p1-product-images-label')).not.toBeNull();

        component.updateValue('stockQuantity', inputEvent('80'));
        el().querySelector('form')!.dispatchEvent(new Event('submit'));
        expect(catalog.updateProduct).not.toHaveBeenCalled();
        expect(navigate()).not.toHaveBeenCalled();
      });

      it('has changes once a field is edited or a file is picked', () => {
        expect(component.hasChanges()).toBe(false);
        component.pickReplacement('image', SIDE, fileEvent(png('side-2.png')));
        expect(component.hasChanges()).toBe(true);
        component.undoReplacement('image', SIDE);
        expect(component.hasChanges()).toBe(false);
        component.updateValue('productName', inputEvent('Renamed'));
        expect(component.hasChanges()).toBe(true);
      });

      // CHANGED (new)
      it('sends its own details and files with its own PRODUCT_ID, and answers with the outcome (no message, no listing)', () => {
        component.updateValue('stockQuantity', inputEvent('80'));
        component.pickReplacement('image', SIDE, fileEvent(png('side-2.png')));
        component.pickReplacement('video', DEMO, fileEvent(mp4('demo-2.mp4')));

        expect(batchUpdate()).toEqual({
          productId: 1, name: 'Wireless Earbuds', status: 'updated',
          message: 'Product updated successfully. 1 image and 1 video replaced.', filesSent: true,
        });
        expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({ PRODUCT_ID: 1, STOCK_QUANTITY: 80 }));
        expect(catalog.updateProduct.mock.calls[0][0]).not.toHaveProperty('SELLER_ID');
        expect(sentFiles()).toEqual([['image', 1, [[11, 'side-2.png']]], ['video', 1, [[5, 'demo-2.mp4']]]]);
        expect(toast.showSuccess).not.toHaveBeenCalled();
        expect(toast.showError).not.toHaveBeenCalled();
        expect(navigate()).not.toHaveBeenCalled();
        expect(component.hasChanges()).toBe(false);
        expect(component.saved()).toBe(true);
      });

      it('answers a details-only update without opening the listing, under the saved new name', () => {
        component.updateValue('productName', inputEvent('  Renamed '));

        expect(batchUpdate()).toEqual({
          productId: 1, name: 'Renamed', status: 'updated', message: 'Product updated successfully', filesSent: false,
        });
        expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({ PRODUCT_ID: 1, PRODUCT_NAME: 'Renamed' }));
        // Its tab on Edit Products shows the saved name.
        expect(component.productName()).toBe('Renamed');
        expect(catalog.replaceProductMedia).not.toHaveBeenCalled();
        expect(navigate()).not.toHaveBeenCalled();
      });

      it('answers "invalid" and sends nothing when a field needs correcting', () => {
        component.updateValue('sellingPrice', inputEvent('9999'));
        component.pickReplacement('image', SIDE, fileEvent(png('side-2.png')));

        expect(batchUpdate()).toMatchObject({ productId: 1, status: 'invalid', message: 'Some fields need to be corrected.' });
        expect(component.fieldError('sellingPrice')).toBe('Selling price cannot exceed MRP.');
        expect(catalog.updateProduct).not.toHaveBeenCalled();
        expect(catalog.replaceProductMedia).not.toHaveBeenCalled();
        expect(component.hasChanges()).toBe(true);
      });

      it('answers "failed" with the reason and keeps its changes for another try', () => {
        catalog.updateProduct.mockReturnValue(throwError(() => new Error('Update rejected')));
        component.updateValue('productName', inputEvent('Renamed'));
        component.pickReplacement('image', SIDE, fileEvent(png('side-2.png')));

        // The new name was not saved, so the product keeps its name.
        expect(batchUpdate()).toMatchObject({
          productId: 1, name: 'Wireless Earbuds', status: 'failed', message: 'Lookup failed', filesSent: false,
        });
        expect(component.productName()).toBe('Wireless Earbuds');
        expect(catalog.replaceProductMedia).not.toHaveBeenCalled();
        expect(toast.showError).not.toHaveBeenCalled();
        expect(component.hasChanges()).toBe(true);
        expect(component.isSubmitting()).toBe(false);
      });

      it('answers "failed" while it is still busy, sending nothing more', () => {
        const response = new Subject<string>();
        catalog.updateProduct.mockReturnValue(response);
        component.updateValue('productName', inputEvent('Renamed'));
        component.updateForBatch().subscribe();

        expect(batchUpdate()).toMatchObject({ status: 'failed', message: 'This product is busy. Try again in a moment.' });
        expect(catalog.updateProduct).toHaveBeenCalledTimes(1);
      });
    });
  });
});
