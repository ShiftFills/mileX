import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { AuthService } from '@core/services/auth.service';
import {
  ProductCatalogService, ProductDetails, ProductImageRecord, ProductVideoRecord,
} from '@core/services/product-catalog.service';
import { S3ImageService } from '@core/services/s3-image.service';
import { ToastService } from '@core/services/toast.service';
import { SellerOnboardingService } from '@features/seller/services/seller-onboarding.service';
import { EditProduct } from './edit-product';

// CHANGED (new): S3 product images.
const SAVED_KEY = 'products/earbuds-1.png';
const NEW_KEY = 'products/9b2e.png';
const SIGNED_URL = 'https://bucket.s3.ap-south-1.amazonaws.com/products/earbuds-1.png?X-Amz-Signature=abc';

interface EditProductHarness {
  valueFor(name: string): string;
  updateValue(name: string, event: Event): void;
  updateCategory(event: Event): void;
  updateSubcategory(event: Event): void;
  productCodeLookup(): { status: string; options: { id: string; label: string }[] };
  productDetailsStatus(): string;
  existingVideoUrl(): string | null;
  fieldError(name: string): string | null;
  gallery(): { id: number }[];
  hasVariants(): boolean;
  hasVideo(): boolean;
  saved(): boolean;
  isSubmitting(): boolean;
  attemptedSave(): boolean;
  productImages: { set(files: File[]): void };
  productVideo: { set(file: File | null): void };
  saveProduct(): void;
  // CHANGED: one image, so no argument.
  removeImage(): void;
  removeVideo(): void;
  addProductImage(file: File): void;
  savedImage(): { path: string; src: string | null; status: string } | null;
  hasProductImage(): boolean;
  imageError(): string;
  videoError(): string;
  saveStage(): string;
  // CHANGED (new): the Admin's images and videos.
  savedImages(): ProductImageRecord[];
  savedVideos(): ProductVideoRecord[];
  canDeleteImage(): boolean;
  replaceSavedMedia(kind: 'image' | 'video', media: ProductImageRecord | ProductVideoRecord, event: Event): void;
  askDeleteMedia(kind: 'image' | 'video', media: ProductImageRecord | ProductVideoRecord, index: number): void;
  cancelDeleteMedia(): void;
  confirmDeleteMedia(): void;
  mediaToDelete(): { kind: string; id: number } | null;
  mediaDeleteError(): string;
  mediaRefresh(): string;
  mediaLocked(): boolean;
  busyMedia(): string | null;
  updateLabel(): string;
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

/** A file input's change event with `file` picked. */
// CHANGED (new)
function fileEvent(file: File): Event {
  const input = document.createElement('input');
  input.type = 'file';
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  return { target: input } as unknown as Event;
}

function productDetails(productId: number): ProductDetails {
  return {
    PRODUCT_ID: productId,
    PRODUCT_NAME: 'Wireless Earbuds',
    CATEGORY_ID: '3',
    SUB_CATEGORY_ID: '5',
    BRAND_ID: '4',
    PRODUCT_CODE_SKU: productId === 21 ? 'SKU0014' : 'SKU0001',
    PRODUCT_IMAGE: 'uploads/products/earbuds.png',
    PRODUCT_VIDEO: 'uploads/videos/earbuds.mp4',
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
  };
}

// CHANGED (new): a product added on Admin Add Product (IMAGES / VIDEOS records with their IDs).
const FRONT: ProductImageRecord = {
  id: 10, path: 'products/1/images/front.png', imageUrl: 'https://cdn.test/products/1/images/front.png',
  imagePath: 'products/1/images/front.png',
};
const SIDE: ProductImageRecord = {
  id: 11, path: 'products/1/images/side.png', imageUrl: 'https://cdn.test/products/1/images/side.png',
  imagePath: 'products/1/images/side.png',
};
const DEMO: ProductVideoRecord = { id: 5, path: 'products/1/videos/demo.mp4', url: 'https://cdn.test/products/1/videos/demo.mp4' };

function adminProduct(productId: number, changes: Partial<ProductDetails> = {}): ProductDetails {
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
      replaceProductMedia: vi.fn((kind: string) => of(`The product ${kind} was replaced successfully.`)),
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

  // CHANGED: these tests describe a Seller login's form (one image, one video); they used to run as an Admin.
  describe('Seller login (one image and one video)', () => {
    beforeEach(() => createScreen('SELLER'));

    it('prefills the form from the selected product', () => {
      expect(catalog.loadProductCodes).toHaveBeenCalledTimes(2);
      expect(catalog.loadProductCodes).toHaveBeenNthCalledWith(1, -1);
      expect(catalog.loadProductCodes).toHaveBeenNthCalledWith(2, 1);
      expect(catalog.loadProductById).toHaveBeenCalledWith('1');
      expect(component.productDetailsStatus()).toBe('success');
      expect(component.valueFor('productName')).toBe('Wireless Earbuds');
      expect(component.valueFor('sku')).toBe('1');
      expect(component.valueFor('sellingPrice')).toBe('2500');
      expect(component.valueFor('stockQuantity')).toBe('120');
      expect(component.gallery()).toEqual([{ id: expect.any(Number), src: '/uploads/products/earbuds.png', alt: 'Wireless Earbuds' }]);
      expect(component.existingVideoUrl()).toBe('/uploads/videos/earbuds.mp4');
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
      // CHANGED (new): no Admin image list for a Seller.
      expect(fixture.nativeElement.querySelector('.saved-grid')).toBeNull();
      expect(fixture.nativeElement.querySelector('.video-actions__change')?.textContent).toContain('Change image');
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

    // CHANGED: a Seller login whose seller ID is not found sends no SELLER_ID (an Admin's update is tested below).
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
        PRODUCT_IMAGE: 'uploads/products/earbuds.png',
        PRODUCT_VIDEO: 'uploads/videos/earbuds.mp4',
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
      expect(TestBed.inject(Router).navigateByUrl).toHaveBeenCalledWith('/admin/products/all');
      // CHANGED (new): a Seller's media go with the update, never to the Admin's media routes or to products/insert.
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
        PRODUCT_IMAGE: 'uploads/products/earbuds.png', SELLER_ID: 42,
      }));
      expect(toast.showSuccess).toHaveBeenCalledWith('Product updated successfully');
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

    // CHANGED: a new image is uploaded to S3 and its key is sent (was "uploads/products/<local file name>").
    it('uploads a newly selected image and sends its key with the new video path', () => {
      const image = new File(['image'], 'replacement.png', { type: 'image/png' });
      component.productImages.set([image]);
      component.productVideo.set(new File(['video'], 'replacement.mp4', { type: 'video/mp4' }));
      component.saveProduct();

      // CHANGED: uploaded to the "products" folder under a generated unique file name.
      expect(s3Images.uploadImage).toHaveBeenCalledWith(image, expect.stringMatching(/^[0-9a-f]{32}\.png$/), 'products');
      expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({
        PRODUCT_IMAGE: NEW_KEY,
        PRODUCT_VIDEO: 'uploads/videos/replacement.mp4',
      }));
    });

    it('keeps the saved image and uploads nothing when no new image is selected', () => {
      component.saveProduct();

      expect(s3Images.uploadImage).not.toHaveBeenCalled();
      expect(s3Images.imageUrl).not.toHaveBeenCalled(); // a legacy path is not an S3 key
      expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({
        PRODUCT_IMAGE: 'uploads/products/earbuds.png',
      }));
    });

    it('sends the selected tax percentage when the tax-rate dropdown changes', () => {
      component.updateValue('taxRate', selectEvent('4'));
      component.saveProduct();

      expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({
        TAX_RATE: 18,
      }));
    });

    it('clears the video path only when the user removes the existing video', () => {
      component.removeVideo();
      component.saveProduct();

      expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({
        PRODUCT_IMAGE: 'uploads/products/earbuds.png',
        PRODUCT_VIDEO: null,
      }));
    });

    it('notifies on update failure and leaves the form available for retry', () => {
      catalog.updateProduct.mockReturnValue(throwError(() => new Error('Update rejected')));
      component.saveProduct();

      expect(toast.showError).toHaveBeenCalledWith('Lookup failed');
      expect(component.saved()).toBe(false);
      expect(component.isSubmitting()).toBe(false);
      expect(TestBed.inject(Router).navigateByUrl).not.toHaveBeenCalled();
    });

    it('keeps the selected product ID dynamic when the route changes', async () => {
      fixture.componentRef.setInput('id', '21');
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      component.saveProduct();
      expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({ PRODUCT_ID: 21 }));
    });

    it('rejects an invalid selling price and missing dimensions', () => {
      component.updateValue('sellingPrice', inputEvent('9999'));
      component.updateValue('weight', inputEvent(''));
      component.saveProduct();
      expect(component.attemptedSave()).toBe(true);
      expect(component.fieldError('sellingPrice')).toBe('Selling price cannot exceed MRP.');
      expect(component.fieldError('weight')).toBe('This field is required.');
      expect(component.saved()).toBe(false);
    });

    it('requires at least one image but treats the video as optional', () => {
      component.removeImage();
      component.removeVideo();
      component.saveProduct();
      expect(component.hasVideo()).toBe(false);
      expect(component.saved()).toBe(false);
      // CHANGED (new)
      expect(catalog.updateProduct).not.toHaveBeenCalled();
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Please upload a product image.');
    });

    // CHANGED (new): products added on the Admin Add Product screen with several images and videos.
    describe('with IMAGES and VIDEOS', () => {
      const IMAGES = [
        { path: 'products/21/images/front.png', url: 'https://cdn.test/products/21/images/front.png' },
        { path: 'products/21/images/side.png', url: 'https://cdn.test/products/21/images/side.png' },
      ];
      const VIDEOS = [{ path: 'products/21/videos/demo.mp4', url: 'https://cdn.test/products/21/videos/demo.mp4' }];
      const loadProduct = async (changes: Partial<ProductDetails>) => {
        catalog.loadProductById.mockImplementation((id: string | number) =>
          of({ ...productDetails(Number(id)), ...changes }),
        );
        fixture.componentRef.setInput('id', '21');
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
      };

      it('shows the first image and video without a PRODUCT_IMAGE / PRODUCT_VIDEO, and keeps that image on update', async () => {
        await loadProduct({ PRODUCT_IMAGE: null, PRODUCT_VIDEO: null, IMAGES, VIDEOS });

        expect(s3Images.imageUrl).not.toHaveBeenCalledWith(IMAGES[0].path);
        expect(component.savedImage()).toEqual({ path: IMAGES[0].path, src: IMAGES[0].url, status: 'ready' });
        expect((fixture.nativeElement.querySelector('.gallery-main img') as HTMLImageElement).getAttribute('src')).toBe(IMAGES[0].url);
        expect(component.existingVideoUrl()).toBe(VIDEOS[0].url);
        expect(component.hasVideo()).toBe(true);

        component.saveProduct();
        expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({
          PRODUCT_IMAGE: IMAGES[0].path, PRODUCT_VIDEO: null,
        }));
      });

      it('shows a stored PRODUCT_IMAGE / PRODUCT_VIDEO path by its own IMAGES / VIDEOS URL', async () => {
        await loadProduct({ PRODUCT_IMAGE: IMAGES[1].path, PRODUCT_VIDEO: VIDEOS[0].path, IMAGES, VIDEOS });

        expect(component.savedImage()).toEqual({ path: IMAGES[1].path, src: IMAGES[1].url, status: 'ready' });
        expect(component.existingVideoUrl()).toBe(VIDEOS[0].url);
        component.saveProduct();
        expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({
          PRODUCT_IMAGE: IMAGES[1].path, PRODUCT_VIDEO: VIDEOS[0].path,
        }));
      });
    });

    // CHANGED (new): products whose PRODUCT_IMAGE is an S3 key.
    describe('with an image stored in S3', () => {
      const loadS3Product = async (productId = '7') => {
        catalog.loadProductById.mockImplementation((id: string | number) =>
          of({ ...productDetails(Number(id)), PRODUCT_IMAGE: SAVED_KEY }),
        );
        fixture.componentRef.setInput('id', productId);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
      };
      const mainImage = () => fixture.nativeElement.querySelector('.gallery-main img') as HTMLImageElement | null;

      it('shows the saved image from its signed URL', async () => {
        await loadS3Product();

        expect(s3Images.imageUrl).toHaveBeenCalledWith(SAVED_KEY);
        expect(component.savedImage()).toEqual({ path: SAVED_KEY, src: SIGNED_URL, status: 'ready' });
        expect(mainImage()?.getAttribute('src')).toBe(SIGNED_URL);
        expect(fixture.nativeElement.querySelector('.video-actions__change')?.textContent).toContain('Change image');
      });

      it('shows a loading state until the URL arrives, and the key is still saved meanwhile', async () => {
        s3Images.imageUrl.mockReturnValue(new Subject<string>());
        await loadS3Product();

        expect(fixture.nativeElement.querySelector('.gallery-main')?.textContent).toContain('Loading image…');
        component.saveProduct();
        expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({ PRODUCT_IMAGE: SAVED_KEY }));
      });

      it('explains when the saved image cannot be displayed and keeps it on update', async () => {
        s3Images.imageUrl.mockReturnValue(throwError(() => new Error('Not found')));
        await loadS3Product();

        expect(component.savedImage()?.status).toBe('error');
        expect(fixture.nativeElement.querySelector('.gallery-main')?.textContent)
          .toContain('The saved image could not be displayed. It is kept unless you change it.');
        component.saveProduct();
        expect(s3Images.uploadImage).not.toHaveBeenCalled();
        expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({ PRODUCT_IMAGE: SAVED_KEY }));
      });

      it('previews a new image in place of the saved one, and discarding it shows the saved image again', async () => {
        await loadS3Product();
        component.addProductImage(new File(['new'], 'new-look.jpg', { type: 'image/jpeg' }));
        fixture.detectChanges();

        expect(mainImage()?.getAttribute('src')).toBe('blob:new-look.jpg');
        expect(fixture.nativeElement.querySelector('.gallery-caption')?.textContent)
          .toContain('It is uploaded when you update the product.');
        expect(s3Images.uploadImage).not.toHaveBeenCalled();

        component.removeImage();
        fixture.detectChanges();
        expect(revokeObjectURL).toHaveBeenCalledWith('blob:new-look.jpg');
        expect(mainImage()?.getAttribute('src')).toBe(SIGNED_URL);
        expect(component.hasProductImage()).toBe(true);
      });

      it('replaces the saved image with the uploaded one', async () => {
        await loadS3Product();
        const image = new File(['new'], 'new-look.jpg', { type: 'image/jpeg' });
        component.addProductImage(image);
        component.saveProduct();

        // CHANGED: the file name generated when the image was selected, in the "products" folder.
        expect(s3Images.uploadImage).toHaveBeenCalledWith(image, expect.stringMatching(/^[0-9a-f]{32}\.jpg$/), 'products');
        expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({ PRODUCT_ID: 7, PRODUCT_IMAGE: NEW_KEY }));
        expect(TestBed.inject(Router).navigateByUrl).toHaveBeenCalledWith('/admin/products/all');
      });

      it('does not update the product when the new image fails to upload', async () => {
        s3Images.uploadImage.mockReturnValue(throwError(() => new Error('Bucket unavailable')));
        await loadS3Product();
        component.addProductImage(new File(['new'], 'new-look.jpg', { type: 'image/jpeg' }));
        component.saveProduct();
        fixture.detectChanges();

        expect(catalog.updateProduct).not.toHaveBeenCalled();
        expect(component.imageError()).toBe('The product image could not be uploaded. Bucket unavailable.');
        expect(toast.showError).toHaveBeenCalled();
        expect(component.saveStage()).toBe('idle');
        expect(TestBed.inject(Router).navigateByUrl).not.toHaveBeenCalled();
      });

      it('requires a new image after the saved one is removed', async () => {
        await loadS3Product();
        component.removeImage();
        component.saveProduct();

        expect(component.hasProductImage()).toBe(false);
        expect(catalog.updateProduct).not.toHaveBeenCalled();
      });
    });
  });

  // CHANGED (new): an Admin edits every saved image and video on its own.
  // CHANGED: no new media on Edit (the backend has no route for it); Update Product sends the details only.
  describe('Admin login (several images and videos)', () => {
    const png = (name: string) => new File([name], name, { type: 'image/png' });
    const mp4 = (name: string) => new File([name], name, { type: 'video/mp4' });
    const el = () => fixture.nativeElement as HTMLElement;
    const render = () => fixture.detectChanges();
    const dialog = () => el().querySelector('.media-delete-dialog') as HTMLElement | null;

    beforeEach(async () => {
      catalog.loadProductById.mockImplementation((id: string | number) => of(adminProduct(Number(id))));
      await createScreen('ADMIN');
    });

    it('loads every saved image and video with its own Replace and Delete, the first image shown large', () => {
      expect(catalog.loadProductById).toHaveBeenCalledWith('1');
      expect(component.valueFor('productName')).toBe('Wireless Earbuds');
      expect(component.valueFor('brand')).toBe('4');
      expect(component.savedImages()).toEqual([FRONT, SIDE]);
      expect(component.savedVideos()).toEqual([DEMO]);

      const tiles = [...el().querySelectorAll('.saved-grid__item')];
      expect(tiles.map((tile) => tile.querySelector('img')?.getAttribute('src'))).toEqual([FRONT.imageUrl, SIDE.imageUrl]);
      expect(tiles.map((tile) => tile.querySelector('input[type=file]')?.getAttribute('aria-label')))
        .toEqual(['Replace product image 1', 'Replace product image 2']);
      expect(tiles.map((tile) => tile.querySelector('button')?.textContent?.trim())).toEqual(['Delete', 'Delete']);
      expect(el().querySelector('.saved-videos video')?.getAttribute('src')).toBe(DEMO.url);
      expect(el().querySelector('.saved-videos__name')?.textContent).toContain('demo.mp4');
      expect(el().querySelector('.gallery-main img')?.getAttribute('src')).toBe(FRONT.imageUrl);
      // A Seller's single-image controls are not shown.
      expect(el().querySelector('.video-actions__change')).toBeNull();
    });

    it('shows a PRODUCT_IMAGE without an image ID, without Replace or Delete', async () => {
      catalog.loadProductById.mockImplementation((id: string | number) => of(adminProduct(Number(id), {
        PRODUCT_IMAGE: SAVED_KEY,
        IMAGE_RECORDS: [{ id: null, path: SAVED_KEY, imageKey: SAVED_KEY }],
        VIDEO_RECORDS: [],
      })));
      fixture.componentRef.setInput('id', '7');
      render();
      await fixture.whenStable();
      render();

      const tile = el().querySelector('.saved-grid__item') as HTMLElement;
      expect(s3Images.imageUrl).toHaveBeenCalledWith(SAVED_KEY, { refresh: false });
      expect(tile.querySelector('img')?.getAttribute('src')).toBe(SIGNED_URL);
      expect(tile.querySelector('.saved-grid__note')?.textContent).toContain('Main image');
      expect(tile.querySelector('input, button')).toBeNull();
      expect(el().textContent).toContain('No saved videos.');
    });

    it('updates the details as JSON with the stored image and video, CREATED_BY from the service, and no SELLER_ID', () => {
      component.updateValue('productName', inputEvent('lenovo 110'));
      component.updateValue('sellingPrice', inputEvent('2300'));
      component.updateValue('discount', inputEvent('2699'));
      component.saveProduct();

      expect(sellerOnboarding.getSellerIdIfSeller).not.toHaveBeenCalled();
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
      expect(TestBed.inject(Router).navigateByUrl).toHaveBeenCalledWith('/admin/products/all');
    });

    it('replaces one image at once with its PRODUCT_IMAGE_ID, then reads the list again', () => {
      const replacement = png('new-side.png');
      catalog.loadProductById.mockImplementation((id: string | number) => of(adminProduct(Number(id), {
        IMAGE_RECORDS: [FRONT, { ...SIDE, id: 12, imageUrl: 'https://cdn.test/products/1/images/new-side.png' }],
      })));
      component.replaceSavedMedia('image', SIDE, fileEvent(replacement));
      render();

      expect(catalog.replaceProductMedia).toHaveBeenCalledTimes(1);
      expect(catalog.replaceProductMedia).toHaveBeenCalledWith('image', 1, 11, replacement);
      expect(catalog.updateProduct).not.toHaveBeenCalled();
      expect(toast.showSuccess).toHaveBeenCalledWith('The product image was replaced successfully.');
      expect(catalog.loadProductById).toHaveBeenCalledTimes(2);
      expect(component.savedImages().map((image) => image.id)).toEqual([10, 12]);
      expect([...el().querySelectorAll('.saved-grid img')].map((img) => img.getAttribute('src')))
        .toEqual([FRONT.imageUrl, 'https://cdn.test/products/1/images/new-side.png']);
      expect(component.mediaRefresh()).toBe('idle');
    });

    it('replaces one video with its PRODUCT_VIDEO_ID', () => {
      const replacement = mp4('new-demo.mp4');
      component.replaceSavedMedia('video', DEMO, fileEvent(replacement));

      expect(catalog.replaceProductMedia).toHaveBeenCalledWith('video', 1, 5, replacement);
      expect(toast.showSuccess).toHaveBeenCalledWith('The product video was replaced successfully.');
    });

    it('refuses a replacement file that breaks the image rules, sending nothing', () => {
      component.replaceSavedMedia('image', FRONT, fileEvent(new File(['x'], 'notes.txt', { type: 'text/plain' })));

      expect(catalog.replaceProductMedia).not.toHaveBeenCalled();
      expect(toast.showError).toHaveBeenCalledWith('notes.txt: Choose a PNG, JPG, or WEBP image.');
    });

    // CHANGED (new): the 2026-12-09 replace spec's scenarios.
    it('replaces the first image, then the second, each with its own ID, leaving the rest and the form as they are', () => {
      const front2 = { ...FRONT, imageUrl: 'https://cdn.test/products/1/images/front-2.png', path: 'products/1/images/front-2.png' };
      const side2 = { ...SIDE, imageUrl: 'https://cdn.test/products/1/images/side-2.png', path: 'products/1/images/side-2.png' };
      component.updateValue('productName', inputEvent('Unsaved name'));
      const first = png('first.png');
      const second = png('second.png');

      catalog.loadProductById.mockImplementation((id: string | number) => of(adminProduct(Number(id), { IMAGE_RECORDS: [front2, SIDE] })));
      component.replaceSavedMedia('image', FRONT, fileEvent(first));
      render();
      expect(catalog.replaceProductMedia).toHaveBeenLastCalledWith('image', 1, 10, first);
      expect([...el().querySelectorAll('.saved-grid img')].map((img) => img.getAttribute('src')))
        .toEqual([front2.imageUrl, SIDE.imageUrl]);
      // The large image is the first image, so it shows the replacement too.
      expect(el().querySelector('.gallery-main img')?.getAttribute('src')).toBe(front2.imageUrl);

      catalog.loadProductById.mockImplementation((id: string | number) => of(adminProduct(Number(id), { IMAGE_RECORDS: [front2, side2] })));
      component.replaceSavedMedia('image', component.savedImages()[1], fileEvent(second));
      render();
      expect(catalog.replaceProductMedia).toHaveBeenLastCalledWith('image', 1, 11, second);
      expect(catalog.replaceProductMedia).toHaveBeenCalledTimes(2);
      expect([...el().querySelectorAll('.saved-grid img')].map((img) => img.getAttribute('src')))
        .toEqual([front2.imageUrl, side2.imageUrl]);
      expect(component.savedVideos()).toEqual([DEMO]);
      expect(toast.showSuccess).toHaveBeenCalledTimes(2);

      // Replacing media sends no product details and keeps the unsaved form.
      expect(catalog.updateProduct).not.toHaveBeenCalled();
      expect(catalog.deleteProductMedia).not.toHaveBeenCalled();
      expect(component.valueFor('productName')).toBe('Unsaved name');
    });

    it('refuses a replacement video that is not MP4 / MOV or is larger than 20 MB', () => {
      const large = mp4('long.mp4');
      Object.defineProperty(large, 'size', { value: 21 * 1024 * 1024 });
      component.replaceSavedMedia('video', DEMO, fileEvent(png('poster.png')));
      component.replaceSavedMedia('video', DEMO, fileEvent(large));

      expect(catalog.replaceProductMedia).not.toHaveBeenCalled();
      expect(toast.showError.mock.calls).toEqual([
        ['poster.png: Choose an MP4 or MOV video.'],
        ['long.mp4: The video must be 20 MB or smaller.'],
      ]);
    });

    it('shows the spinner on the video being replaced and locks the other actions', () => {
      const response = new Subject<string>();
      catalog.replaceProductMedia.mockReturnValue(response);
      component.replaceSavedMedia('video', DEMO, fileEvent(mp4('new.mp4')));
      render();

      expect(el().querySelector('.saved-videos__busy')).not.toBeNull();
      expect([...el().querySelectorAll<HTMLInputElement>('.saved-grid input[type=file]')].every((input) => input.disabled)).toBe(true);
      component.replaceSavedMedia('video', DEMO, fileEvent(mp4('again.mp4')));
      expect(catalog.replaceProductMedia).toHaveBeenCalledTimes(1);

      response.next('Product video updated successfully');
      response.complete();
      render();
      expect(el().querySelector('.saved-videos__busy')).toBeNull();
      expect(toast.showSuccess).toHaveBeenCalledWith('Product video updated successfully');
    });

    it('locks the other media actions and the update while a replace runs, and keeps the list after a failure', () => {
      const response = new Subject<string>();
      catalog.replaceProductMedia.mockReturnValue(response);
      component.replaceSavedMedia('image', FRONT, fileEvent(png('a.png')));
      render();

      expect(component.busyMedia()).toBe('image:10');
      expect(el().querySelector('.saved-grid__busy')).not.toBeNull();
      expect([...el().querySelectorAll<HTMLButtonElement>('.saved-grid__action--danger')].every((button) => button.disabled)).toBe(true);
      component.replaceSavedMedia('image', SIDE, fileEvent(png('b.png')));
      component.saveProduct();
      expect(catalog.replaceProductMedia).toHaveBeenCalledTimes(1);
      expect(catalog.updateProduct).not.toHaveBeenCalled();

      catalog.getErrorMessage.mockReturnValue('Image not found');
      response.error(new Error('Image not found'));
      expect(toast.showError).toHaveBeenCalledWith('Image not found');
      expect(component.busyMedia()).toBeNull();
      expect(component.savedImages()).toEqual([FRONT, SIDE]);
    });

    it('deletes one image only after the confirmation, then drops it and reads the list again', () => {
      catalog.loadProductById.mockImplementation((id: string | number) => of(adminProduct(Number(id), { IMAGE_RECORDS: [SIDE] })));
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
      component.replaceSavedMedia('image', FRONT, fileEvent(png('a.png')));
      render();

      expect(component.mediaRefresh()).toBe('error');
      expect(el().textContent).toContain('The images and videos could not be refreshed.');
      catalog.loadProductById.mockImplementation((id: string | number) => of(adminProduct(Number(id))));
      (el().querySelector('.edit-media__status .product-lookup-retry') as HTMLButtonElement).click();
      expect(component.mediaRefresh()).toBe('idle');
    });

    it('offers no way to add images or videos to a saved product, and says so', () => {
      expect(el().querySelector('#product-images, #product-videos')).toBeNull();
      expect(el().querySelector('.edit-media input[type=file][multiple]')).toBeNull();
      expect(el().querySelector('.edit-media')?.textContent).not.toContain('Add images');
      const hints = [...el().querySelectorAll('.edit-media .media-hint')].map((hint) => hint.textContent?.trim());
      expect(hints).toEqual([
        'Replace changes one image at once (PNG, JPG or WEBP, max 5 MB). New images cannot be added to a saved product yet.',
        'Replace changes one video at once (MP4 or MOV, max 20 MB). New videos cannot be added to a saved product yet.',
      ]);
      expect(el().querySelector('.edit-media__head small')?.textContent?.trim()).toBe('2 saved');
    });

    it('never sends products/insert, whatever the Admin changes', () => {
      component.replaceSavedMedia('image', SIDE, fileEvent(png('new-side.png')));
      component.replaceSavedMedia('video', DEMO, fileEvent(mp4('new-demo.mp4')));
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
      catalog.loadProductById.mockImplementation((id: string | number) => of(adminProduct(Number(id), {
        IMAGE_RECORDS: [FRONT],
      })));
      fixture.componentRef.setInput('id', '3');
      render();
      await fixture.whenStable();
      render();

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
      catalog.loadProductById.mockImplementation((id: string | number) => of(adminProduct(Number(id), {
        PRODUCT_IMAGE: null, PRODUCT_VIDEO: null, IMAGE_RECORDS: [], VIDEO_RECORDS: [],
      })));
      fixture.componentRef.setInput('id', '13');
      render();
      await fixture.whenStable();
      render();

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
      expect(TestBed.inject(Router).navigateByUrl).not.toHaveBeenCalled();
    });

    it('sends the stored PRODUCT_IMAGE / PRODUCT_VIDEO as last read, after a media change', () => {
      catalog.loadProductById.mockImplementation((id: string | number) => of(adminProduct(Number(id), {
        PRODUCT_IMAGE: SIDE.path, IMAGE_RECORDS: [SIDE],
      })));
      component.askDeleteMedia('image', FRONT, 0);
      component.confirmDeleteMedia();
      component.saveProduct();

      expect(catalog.updateProduct).toHaveBeenCalledWith(expect.objectContaining({ PRODUCT_IMAGE: SIDE.path, PRODUCT_VIDEO: DEMO.path }));
    });
  });
});
