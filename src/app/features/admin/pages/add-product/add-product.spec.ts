import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Subject, filter, of, throwError } from 'rxjs';
import { AuthService } from '@core/services/auth.service';
import { MasterDataKind, MasterDataSyncService } from '@core/services/master-data-sync.service';
import { ProductCatalogService, ProductLookupOption } from '@core/services/product-catalog.service';
import { S3ImageService } from '@core/services/s3-image.service';
import { ToastService } from '@core/services/toast.service';
import { SellerOnboardingService } from '@features/seller/services/seller-onboarding.service';
import { AddProduct } from './add-product';

// CHANGED (new): the product image is uploaded through S3ImageService before products/insert.
// CHANGED: product images are uploaded to the "products" folder under a generated unique file name.
const IMAGE_KEY = 'products/0f3a.png';
const UNIQUE_PNG_NAME = expect.stringMatching(/^[0-9a-f]{32}\.png$/);

type LookupSetter = { set(state: { status: string; options: ProductLookupOption[]; error: string | null }): void };

interface SubmitHarness {
  values: { set(value: Record<string, string>): void };
  productImages: { set(files: File[]): void };
  categoryLookup: LookupSetter;
  subcategoryLookup: LookupSetter;
  brandLookup: LookupSetter;
  taxRateLookup: LookupSetter;
  valueFor(name: string): string;
  saveProduct(): void;
  addProductImage(file: File): void;
  removeProductImage(): void;
  previewFailed(): void;
  imagePreview(): string | null;
  selectedImage(): File | null;
  imageError(): string;
  isSubmitting(): boolean;
  saveStage(): string;
}

/** A valid form with one selected image, ready to save. */
function fillValidForm(submit: SubmitHarness, image = new File(['image'], 'headphones.png', { type: 'image/png' })): File {
  submit.values.set({
    productName: 'Bluetooth Headphones', category: '1', subcategory: '11', brand: '3',
    description: 'Wireless audio', hsnCode: '851830', taxRate: '4', sellingPrice: '1800',
    mrp: '2200', discount: '400', stockQuantity: '18', minimumOrderQuantity: '1',
    maximumOrderQuantity: '4',
  });
  submit.categoryLookup.set({ status: 'success', options: [{ id: '1', label: 'Electronics' }], error: null });
  submit.subcategoryLookup.set({ status: 'success', options: [{ id: '11', label: 'Audio' }], error: null });
  submit.brandLookup.set({ status: 'success', options: [{ id: '3', label: 'Milex' }], error: null });
  submit.taxRateLookup.set({ status: 'success', options: [{ id: '4', label: '18%' }], error: null });
  submit.addProductImage(image);
  return image;
}

interface ValidationHarness {
  attemptedSave: { set(value: boolean): void };
  values: { set(value: Record<string, string>): void };
  fieldError(name: string): string | null;
  categoryLookup(): { options: ProductLookupOption[]; status: string };
  brandLookup(): { options: ProductLookupOption[]; status: string };
  taxRateLookup(): { options: ProductLookupOption[]; status: string };
  updateValue(name: string, event: Event): void;
}

describe('AddProduct Pricing & Inventory validation', () => {
  let fixture: ComponentFixture<AddProduct>;
  let validation: ValidationHarness;
  let productCatalog: {
    loadCategories: ReturnType<typeof vi.fn>;
    loadSubCategories: ReturnType<typeof vi.fn>;
    loadBrands: ReturnType<typeof vi.fn>;
    loadTaxRates: ReturnType<typeof vi.fn>;
    getErrorMessage: ReturnType<typeof vi.fn>;
    insertProduct: ReturnType<typeof vi.fn>;
    // CHANGED (new): the Admin's multipart insert.
    insertProductWithMedia: ReturnType<typeof vi.fn>;
  };
  // CHANGED (new): the logged-in user's type picks the Admin (several images and videos) or Seller (one image) form.
  const auth = { user: signal<{ userType: string } | null>({ userType: 'ADMIN' }) };
  const loginAs = (userType: 'ADMIN' | 'SELLER') => auth.user.set({ userType });
  let toast: { showError: ReturnType<typeof vi.fn>; showSuccess: ReturnType<typeof vi.fn> };
  let router: { navigateByUrl: ReturnType<typeof vi.fn> };
  let s3Images: { uploadImage: ReturnType<typeof vi.fn>; uploadErrorMessage: ReturnType<typeof vi.fn> };
  // CHANGED (new): undefined = an Admin login (no SELLER_ID); a number = a Seller login's own SELLER_ID.
  let sellerOnboarding: { getSellerIdIfSeller: ReturnType<typeof vi.fn> };
  const createObjectURL = vi.fn((file: File) => `blob:${file.name}`);
  const revokeObjectURL = vi.fn();

  beforeEach(async () => {
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    createObjectURL.mockClear();
    revokeObjectURL.mockClear();
    s3Images = {
      uploadImage: vi.fn(() => of(IMAGE_KEY)),
      uploadErrorMessage: vi.fn(() => 'The product image could not be uploaded. Bucket unavailable.'),
    };
    router = { navigateByUrl: vi.fn(() => Promise.resolve(true)) };
    productCatalog = {
      loadCategories: vi.fn(() => of([{ id: '1', label: 'Electronics' }])),
      loadSubCategories: vi.fn(() => of([{ id: '11', label: 'Phones' }])),
      loadBrands: vi.fn(() => of([{ id: '3', label: 'Samsung' }])),
      loadTaxRates: vi.fn(() => of([{ id: '4', label: '18%' }])),
      getErrorMessage: vi.fn((error: unknown) =>
        error instanceof Error ? error.message : 'Lookup failed',
      ),
      insertProduct: vi.fn(() => of('Product inserted successfully')),
      insertProductWithMedia: vi.fn(() => of({ message: 'Product inserted successfully', images: [], videos: [] })),
    };
    toast = { showError: vi.fn(), showSuccess: vi.fn() };
    sellerOnboarding = { getSellerIdIfSeller: vi.fn(() => of(undefined)) };
    loginAs('ADMIN');
    await TestBed.configureTestingModule({
      imports: [AddProduct],
      providers: [
        { provide: AuthService, useValue: auth },
        { provide: ProductCatalogService, useValue: productCatalog },
        { provide: SellerOnboardingService, useValue: sellerOnboarding },
        { provide: ToastService, useValue: toast },
        { provide: Router, useValue: router },
        { provide: S3ImageService, useValue: s3Images },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(AddProduct);
    validation = fixture.componentInstance as unknown as ValidationHarness;
    validation.attemptedSave.set(true);
    fixture.detectChanges();
  });

  it('shows required messages for empty required pricing fields', () => {
    for (const field of [
      'hsnCode', 'taxRate', 'sellingPrice', 'mrp', 'stockQuantity',
      'minimumOrderQuantity', 'maximumOrderQuantity',
    ]) {
      expect(validation.fieldError(field)).toBe('This field is required.');
    }
    expect(validation.fieldError('discount')).toBeNull();
    expect(validation.fieldError('sku')).toBeNull();
  });

  it('shows format and range messages for invalid values', () => {
    validation.values.set({
      hsnCode: '12A45',
      taxRate: '7%',
      sellingPrice: '-2',
      mrp: '1',
      discount: '-1',
      stockQuantity: '1.5',
      minimumOrderQuantity: '0',
      maximumOrderQuantity: '0',
    });

    expect(validation.fieldError('hsnCode')).toContain('valid 4, 6, or 8 digit HSN');
    expect(validation.fieldError('taxRate')).toBe('Please select a valid tax rate.');
    expect(validation.fieldError('sellingPrice')).toBe('Enter a valid selling price greater than 0.');
    expect(validation.fieldError('mrp')).toBeNull();
    expect(validation.fieldError('discount')).toBe('Enter a valid discount amount of 0 or more.');
    expect(validation.fieldError('stockQuantity')).toContain('whole stock quantity');
    expect(validation.fieldError('minimumOrderQuantity')).toContain('minimum order quantity of at least 1');
    expect(validation.fieldError('maximumOrderQuantity')).toContain('maximum order quantity of at least 1');

    validation.values.set({ sellingPrice: '5', mrp: '3' });
    expect(validation.fieldError('mrp')).toBe('MRP must be greater than or equal to the selling price.');
  });

  it('clears errors for valid values and rechecks cross-field price constraints', () => {
    validation.values.set({
      hsnCode: '12345678',
      taxRate: '4',
      sellingPrice: '800',
      mrp: '1000',
      discount: '0',
      stockQuantity: '0',
      minimumOrderQuantity: '1',
      maximumOrderQuantity: '5',
    });

    for (const field of [
      'hsnCode', 'taxRate', 'sellingPrice', 'mrp', 'discount', 'stockQuantity',
      'minimumOrderQuantity', 'maximumOrderQuantity',
    ]) {
      expect(validation.fieldError(field)).toBeNull();
    }

    validation.values.set({
      hsnCode: '1234', taxRate: '4', sellingPrice: '1200', mrp: '1000',
      stockQuantity: '10', minimumOrderQuantity: '4', maximumOrderQuantity: '2',
    });
    expect(validation.fieldError('sellingPrice')).toBe('Selling price cannot exceed MRP.');
    expect(validation.fieldError('maximumOrderQuantity')).toBe('Maximum order quantity must be at least the minimum order quantity.');
  });

  it('loads master dropdown options and stores the selected ID values', () => {
    expect(productCatalog.loadCategories).toHaveBeenCalledTimes(1);
    expect(productCatalog.loadBrands).not.toHaveBeenCalled();
    expect(productCatalog.loadTaxRates).toHaveBeenCalledTimes(1);
    expect(validation.categoryLookup()).toMatchObject({
      status: 'success',
      options: [{ id: '1', label: 'Electronics' }],
    });
    expect(validation.taxRateLookup()).toMatchObject({
      status: 'success',
      options: [{ id: '4', label: '18%' }],
    });

    const categorySelect = fixture.nativeElement.querySelector(
      '#product-category',
    ) as HTMLSelectElement;
    expect(categorySelect.querySelector('option[value="1"]')?.textContent?.trim()).toBe('Electronics');
    categorySelect.value = '1';
    categorySelect.dispatchEvent(new Event('change'));

    const brandSelect = fixture.nativeElement.querySelector('#product-brand') as HTMLSelectElement;
    expect(brandSelect.disabled).toBe(true);
    const taxRateSelect = fixture.nativeElement.querySelector('#product-tax') as HTMLSelectElement;
    expect(taxRateSelect.querySelector('option[value="4"]')?.textContent?.trim()).toBe('18%');
    taxRateSelect.value = '4';
    taxRateSelect.dispatchEvent(new Event('change'));

    expect((fixture.componentInstance as unknown as { valueFor(name: string): string }).valueFor('category')).toBe('1');
    expect((fixture.componentInstance as unknown as { valueFor(name: string): string }).valueFor('brand')).toBe('');
    expect((fixture.componentInstance as unknown as { valueFor(name: string): string }).valueFor('taxRate')).toBe('4');
  });

  it('shows a lookup error and toast when a master API fails', () => {
    productCatalog.loadCategories.mockReturnValue(throwError(() => new Error('Categories unavailable')));
    const errorFixture = TestBed.createComponent(AddProduct);
    errorFixture.detectChanges();

    const errorComponent = errorFixture.componentInstance as unknown as ValidationHarness;
    expect(errorComponent.categoryLookup()).toMatchObject({
      status: 'error',
      error: 'Categories unavailable',
    });
    expect(toast.showError).toHaveBeenCalledWith('Categories unavailable');
  });

  it('does not leave an expired-session lookup error toast on the Login page', () => {
    const lookup = new Subject<ProductLookupOption[]>();
    productCatalog.loadCategories.mockReturnValue(lookup);
    const errorFixture = TestBed.createComponent(AddProduct);
    errorFixture.detectChanges();

    auth.user.set(null);
    lookup.error(new HttpErrorResponse({
      status: 401,
      statusText: 'Unauthorized',
      error: { message: 'Access token is invalid or expired' },
    }));

    expect(toast.showError).not.toHaveBeenCalled();
  });

  it('loads category specific subcategories and clears the previous selection on category change', () => {
    const component = fixture.componentInstance as unknown as {
      updateCategory(event: Event): void;
      updateValue(name: string, event: Event): void;
      valueFor(name: string): string;
      subcategoryLookup(): { options: ProductLookupOption[]; status: string };
    };
    validation.values.set({ category: '1', subcategory: 'old-subcategory' });
    const category = document.createElement('select');
    Object.defineProperty(category, 'value', { value: '1' });
    component.updateCategory({ target: category } as unknown as Event);

    expect(productCatalog.loadSubCategories).toHaveBeenCalledWith('1');
    expect(component.valueFor('subcategory')).toBe('');
    expect(component.subcategoryLookup()).toMatchObject({
      status: 'success', options: [{ id: '11', label: 'Phones' }],
    });
  });

  it('loads brands only after both category and subcategory are selected and clears brand on dependency changes', () => {
    const component = fixture.componentInstance as unknown as {
      updateCategory(event: Event): void;
      updateSubcategory(event: Event): void;
      valueFor(name: string): string;
      brandLookup(): { options: ProductLookupOption[]; status: string };
    };
    const select = (id: string) => {
      const element = document.createElement('select');
      Object.defineProperty(element, 'value', { value: id });
      return { target: element } as unknown as Event;
    };

    component.updateCategory(select('1'));
    expect(productCatalog.loadBrands).not.toHaveBeenCalled();
    component.updateSubcategory(select('11'));

    expect(productCatalog.loadBrands).toHaveBeenCalledWith('1', '11');
    expect(component.brandLookup()).toMatchObject({
      status: 'success', options: [{ id: '3', label: 'Samsung' }],
    });
    validation.values.set({ category: '1', subcategory: '11', brand: '3' });
    component.updateSubcategory(select('12'));
    expect(component.valueFor('brand')).toBe('');
    expect(productCatalog.loadBrands).toHaveBeenLastCalledWith('1', '12');

    validation.values.set({ category: '1', subcategory: '12', brand: '3' });
    component.updateCategory(select('2'));
    expect(component.valueFor('brand')).toBe('');
  });

  // CHANGED: a Seller login (an Admin's product is now sent as multipart, see "Admin images and videos" below).
  it("builds a Seller's product fields from the form, with the uploaded image's key and the Seller's own SELLER_ID", () => {
    loginAs('SELLER');
    sellerOnboarding.getSellerIdIfSeller.mockReturnValue(of(42));
    const submit = fixture.componentInstance as unknown as {
      values: { set(value: Record<string, string>): void };
      productImages: { set(files: File[]): void };
      categoryLookup: { set(state: { status: string; options: ProductLookupOption[]; error: string | null }): void };
      subcategoryLookup: { set(state: { status: string; options: ProductLookupOption[]; error: string | null }): void };
      brandLookup: { set(state: { status: string; options: ProductLookupOption[]; error: string | null }): void };
      taxRateLookup: { set(state: { status: string; options: ProductLookupOption[]; error: string | null }): void };
      saveProduct(): void;
    };
    submit.values.set({
      productName: 'Bluetooth Headphones', category: '1', subcategory: '11', brand: '3',
      description: 'Wireless audio', hsnCode: '851830', taxRate: '4', sellingPrice: '1800',
      mrp: '2200', discount: '400', stockQuantity: '18', minimumOrderQuantity: '1',
      maximumOrderQuantity: '4', weight: '0.3', length: '18', width: '8', height: '4',
    });
    submit.categoryLookup.set({ status: 'success', options: [{ id: '1', label: 'Electronics' }], error: null });
    submit.subcategoryLookup.set({ status: 'success', options: [{ id: '11', label: 'Audio' }], error: null });
    submit.brandLookup.set({ status: 'success', options: [{ id: '3', label: 'Milex' }], error: null });
    submit.taxRateLookup.set({ status: 'success', options: [{ id: '4', label: '18%' }], error: null });
    const image = new File(['image'], 'headphones.png', { type: 'image/png' });
    submit.productImages.set([image]);
    submit.saveProduct();

    // CHANGED: PRODUCT_IMAGE is the key s3/upload returned (was "uploads/products/<local file name>").
    expect(s3Images.uploadImage).toHaveBeenCalledWith(image, UNIQUE_PNG_NAME, 'products');
    expect(productCatalog.insertProduct).toHaveBeenCalledWith({
      PRODUCT_NAME: 'Bluetooth Headphones', CATEGORY_ID: 1, SUB_CATEGORY_ID: 11, BRAND_ID: 3,
      PRODUCT_IMAGE: IMAGE_KEY, PRODUCT_VIDEO: null,
      PRODUCT_DESCRIPTION: 'Wireless audio', HSN_CODE: '851830', TAX_RATE: 18,
      SELLING_PRICE: 1800, PRICE: 2200, DISCOUNT: 400,
      STOCK_QUANTITY: 18, MINIMUM_ORDER_QUANTITY: 1, MAXIMUM_ORDER_QUANTITY: 4,
      WEIGHT: 0.3, LENGTH: 18, WIDTH: 8, HEIGHT: 4, SELLER_ID: 42,
    });
    expect(productCatalog.insertProductWithMedia).not.toHaveBeenCalled();
    expect(toast.showSuccess).toHaveBeenCalledWith('Product inserted successfully');
    expect(toast.showError).not.toHaveBeenCalled();
    // CHANGED (new): the inline confirmation under the form appears too.
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.save-message')?.textContent?.trim()).toBe('Product added successfully.');
    // CHANGED: an added product opens All Products (was /admin/products/new).
    expect(router.navigateByUrl).toHaveBeenCalledExactlyOnceWith('/admin/products/all');
    expect((fixture.componentInstance as unknown as {
      valueFor(name: string): string;
      productImages(): File[];
      productVideo(): File | null;
      attemptedSave(): boolean;
    }).valueFor('productName')).toBe('');
    expect((fixture.componentInstance as unknown as { productImages(): File[] }).productImages()).toEqual([]);
    expect((fixture.componentInstance as unknown as { productVideo(): File | null }).productVideo()).toBeNull();
    expect((fixture.componentInstance as unknown as { attemptedSave(): boolean }).attemptedSave()).toBe(false);
  });

  // CHANGED (new)
  it("sends the Seller login's own SELLER_ID with the product", () => {
    loginAs('SELLER');
    sellerOnboarding.getSellerIdIfSeller.mockReturnValue(of(42));
    const submit = fixture.componentInstance as unknown as SubmitHarness;
    fillValidForm(submit);
    submit.saveProduct();

    expect(sellerOnboarding.getSellerIdIfSeller).toHaveBeenCalledTimes(1);
    expect(productCatalog.insertProduct).toHaveBeenCalledWith(expect.objectContaining({
      PRODUCT_NAME: 'Bluetooth Headphones', PRODUCT_IMAGE: IMAGE_KEY, SELLER_ID: 42,
    }));
    expect(toast.showSuccess).toHaveBeenCalledWith('Product inserted successfully');
  });

  // CHANGED (new)
  it('creates nothing when the Seller login has no seller account', () => {
    loginAs('SELLER');
    sellerOnboarding.getSellerIdIfSeller.mockReturnValue(
      throwError(() => new Error('The authenticated user does not have a valid seller account.')),
    );
    const submit = fixture.componentInstance as unknown as SubmitHarness;
    fillValidForm(submit);
    submit.saveProduct();

    expect(s3Images.uploadImage).not.toHaveBeenCalled();
    expect(productCatalog.insertProduct).not.toHaveBeenCalled();
    expect(toast.showError).toHaveBeenCalledWith('The authenticated user does not have a valid seller account.');
    expect(submit.isSubmitting()).toBe(false);
  });

  it("does not navigate, clear the form, or show success when a Seller's product creation fails", () => {
    loginAs('SELLER');
    productCatalog.insertProduct.mockReturnValue(throwError(() => new Error('Create failed')));
    const submit = fixture.componentInstance as unknown as {
      values: { set(value: Record<string, string>): void };
      productImages: { set(files: File[]): void };
      categoryLookup: { set(state: { status: string; options: ProductLookupOption[]; error: string | null }): void };
      subcategoryLookup: { set(state: { status: string; options: ProductLookupOption[]; error: string | null }): void };
      brandLookup: { set(state: { status: string; options: ProductLookupOption[]; error: string | null }): void };
      taxRateLookup: { set(state: { status: string; options: ProductLookupOption[]; error: string | null }): void };
      valueFor(name: string): string;
      saveProduct(): void;
    };
    submit.values.set({
      productName: 'Bluetooth Headphones', category: '1', subcategory: '11', brand: '3',
      description: 'Wireless audio', hsnCode: '851830', taxRate: '4', sellingPrice: '1800',
      mrp: '2200', discount: '400', stockQuantity: '18', minimumOrderQuantity: '1',
      maximumOrderQuantity: '4',
    });
    submit.categoryLookup.set({ status: 'success', options: [{ id: '1', label: 'Electronics' }], error: null });
    submit.subcategoryLookup.set({ status: 'success', options: [{ id: '11', label: 'Audio' }], error: null });
    submit.brandLookup.set({ status: 'success', options: [{ id: '3', label: 'Milex' }], error: null });
    submit.taxRateLookup.set({ status: 'success', options: [{ id: '4', label: '18%' }], error: null });
    submit.productImages.set([new File(['image'], 'headphones.png', { type: 'image/png' })]);

    submit.saveProduct();

    expect(router.navigateByUrl).not.toHaveBeenCalled();
    expect(toast.showSuccess).not.toHaveBeenCalled();
    expect(toast.showError).toHaveBeenCalledWith('Create failed');
    expect(submit.valueFor('productName')).toBe('Bluetooth Headphones');
    // CHANGED (new): nor the inline confirmation under the form.
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.save-message')).toBeNull();
  });

  // CHANGED (new): image selection, preview, validation and the S3 upload.
  // CHANGED: a Seller login's single image (an Admin adds several, see "Admin images and videos").
  describe('product image (Seller login)', () => {
    let submit: SubmitHarness;
    const render = () => {
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    };

    beforeEach(() => {
      loginAs('SELLER');
      sellerOnboarding.getSellerIdIfSeller.mockReturnValue(of(42));
      submit = fixture.componentInstance as unknown as SubmitHarness;
      validation.attemptedSave.set(false);
    });

    // CHANGED (new)
    it('keeps the single image and video pickers, and never sends the multipart insert', () => {
      const element = render();
      expect(element.querySelector('#product-image')).not.toBeNull();
      expect((element.querySelector('#product-image') as HTMLInputElement).multiple).toBe(false);
      expect(element.querySelector('#product-video')).not.toBeNull();
      expect(element.querySelector('#product-images')).toBeNull();
      expect(element.querySelector('#product-videos')).toBeNull();

      fillValidForm(submit);
      submit.saveProduct();
      expect(productCatalog.insertProduct).toHaveBeenCalledTimes(1);
      const payload = productCatalog.insertProduct.mock.calls[0][0] as Record<string, unknown>;
      expect(payload).toEqual(expect.objectContaining({ PRODUCT_IMAGE: IMAGE_KEY, SELLER_ID: 42 }));
      expect(productCatalog.insertProductWithMedia).not.toHaveBeenCalled();
    });

    it('previews the selected image before uploading it and replaces it with a new pick', () => {
      submit.addProductImage(new File(['a'], 'front.png', { type: 'image/png' }));
      let element = render();

      const preview = element.querySelector('.upload-zone__preview img') as HTMLImageElement;
      expect(preview.getAttribute('src')).toBe('blob:front.png');
      expect(preview.alt).toBe('Preview of front.png');
      expect(element.querySelector('.upload-zone__filename')?.textContent).toContain('front.png · 1 KB');
      expect(element.querySelector('app-file-upload label')?.textContent).toContain('Change image');
      expect(s3Images.uploadImage).not.toHaveBeenCalled();

      submit.addProductImage(new File(['b'], 'side.webp', { type: 'image/webp' }));
      element = render();
      expect(submit.selectedImage()?.name).toBe('side.webp');
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:front.png');
      expect((element.querySelector('.upload-zone__preview img') as HTMLImageElement).getAttribute('src')).toBe('blob:side.webp');
    });

    it('rejects files that are not a PNG, JPG or WEBP image, are empty or are over 5 MB', () => {
      submit.addProductImage(new File(['a'], 'notes.pdf', { type: 'application/pdf' }));
      expect(submit.imageError()).toBe('Choose a PNG, JPG, or WEBP image.');
      submit.addProductImage(new File([], 'empty.png', { type: 'image/png' }));
      expect(submit.imageError()).toBe('The selected image is empty. Choose another file.');
      submit.addProductImage(new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'huge.jpg', { type: 'image/jpeg' }));
      expect(submit.imageError()).toBe('The image must be 5 MB or smaller.');

      expect(submit.selectedImage()).toBeNull();
      expect(createObjectURL).not.toHaveBeenCalled();
    });

    it('drops a file the browser cannot display and explains why', () => {
      submit.addProductImage(new File(['not really a png'], 'broken.png', { type: 'image/png' }));
      submit.previewFailed();

      expect(submit.selectedImage()).toBeNull();
      expect(submit.imagePreview()).toBeNull();
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:broken.png');
      expect(submit.imageError()).toBe('This file could not be read as an image. Choose another file.');
    });

    it('removes the selected image and requires one before saving', () => {
      fillValidForm(submit);
      submit.removeProductImage();
      submit.saveProduct();
      const element = render();

      expect(revokeObjectURL).toHaveBeenCalledWith('blob:headphones.png');
      expect(s3Images.uploadImage).not.toHaveBeenCalled();
      expect(productCatalog.insertProduct).not.toHaveBeenCalled();
      expect(element.textContent).toContain('Please upload a product image.');
    });

    it('uploads the image first and creates the product only after the upload succeeds', () => {
      const upload = new Subject<string>();
      s3Images.uploadImage.mockReturnValue(upload);
      fillValidForm(submit);

      submit.saveProduct();
      let element = render();
      expect(submit.isSubmitting()).toBe(true);
      expect(submit.saveStage()).toBe('uploading');
      expect(element.textContent).toContain('Uploading image…');
      expect(productCatalog.insertProduct).not.toHaveBeenCalled();

      upload.next(IMAGE_KEY);
      upload.complete();
      element = render();
      expect(productCatalog.insertProduct).toHaveBeenCalledWith(expect.objectContaining({ PRODUCT_IMAGE: IMAGE_KEY }));
      expect(submit.isSubmitting()).toBe(false);
      expect(submit.selectedImage()).toBeNull();
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:headphones.png');
    });

    it('does not create the product when the upload fails and keeps the image for a retry', () => {
      s3Images.uploadImage.mockReturnValue(throwError(() => new Error('Bucket unavailable')));
      fillValidForm(submit);

      submit.saveProduct();
      const element = render();

      expect(productCatalog.insertProduct).not.toHaveBeenCalled();
      expect(toast.showError).toHaveBeenCalledWith('The product image could not be uploaded. Bucket unavailable.');
      expect(element.querySelector('[role="alert"]')?.textContent).toContain('could not be uploaded');
      expect(submit.selectedImage()?.name).toBe('headphones.png');
      expect(submit.isSubmitting()).toBe(false);
      expect(router.navigateByUrl).not.toHaveBeenCalled();
    });

    it('reuses the uploaded image when only the product insert failed', () => {
      productCatalog.insertProduct.mockReturnValueOnce(throwError(() => new Error('Create failed')));
      fillValidForm(submit);

      submit.saveProduct();
      submit.saveProduct();

      expect(s3Images.uploadImage).toHaveBeenCalledTimes(1);
      expect(productCatalog.insertProduct).toHaveBeenCalledTimes(2);
      expect(productCatalog.insertProduct).toHaveBeenLastCalledWith(expect.objectContaining({ PRODUCT_IMAGE: IMAGE_KEY }));
      expect(toast.showSuccess).toHaveBeenCalledWith('Product inserted successfully');
    });

    it('ignores a second save while the image is uploading', () => {
      s3Images.uploadImage.mockReturnValue(new Subject<string>());
      fillValidForm(submit);

      submit.saveProduct();
      submit.saveProduct();

      expect(s3Images.uploadImage).toHaveBeenCalledTimes(1);
    });

    // CHANGED (new): one unique file name per selected image, used for its upload; the key the upload returns
    // is what products/insert receives.
    it('generates the image\'s unique file name when it is selected and uploads it under that name to "products"', () => {
      const image = new File(['a'], 'photo.png', { type: 'image/png' });
      submit.addProductImage(image);
      const nameAtSelection = (submit as unknown as { imageFileName(file: File): string }).imageFileName(image);
      expect(nameAtSelection).toMatch(/^[0-9a-f]{32}\.png$/);
      expect(nameAtSelection).not.toBe('photo.png');

      s3Images.uploadImage.mockImplementation((_file: File, fileName: string, folder: string) => of(`${folder}/${fileName}`));
      fillValidForm(submit, image);
      submit.saveProduct();

      expect(s3Images.uploadImage).toHaveBeenCalledWith(image, nameAtSelection, 'products');
      expect(productCatalog.insertProduct)
        .toHaveBeenCalledWith(expect.objectContaining({ PRODUCT_IMAGE: `products/${nameAtSelection}` }));
    });

    it('retries a failed upload under the same file name, and gives a newly selected image a new one', () => {
      s3Images.uploadImage.mockReturnValueOnce(throwError(() => new Error('Bucket unavailable')));
      const first = fillValidForm(submit);
      submit.saveProduct();
      submit.saveProduct();
      const [failedName, retriedName] = s3Images.uploadImage.mock.calls.map((call) => call[1] as string);
      expect(retriedName).toBe(failedName);

      fillValidForm(submit, new File(['b'], first.name, { type: 'image/png' }));
      productCatalog.insertProduct.mockReturnValueOnce(throwError(() => new Error('Create failed')));
      submit.saveProduct();
      expect(s3Images.uploadImage.mock.calls.at(-1)?.[1]).not.toBe(failedName);
    });

    it('gives each product created in a row its own image file name, even for files with the same name', () => {
      s3Images.uploadImage.mockImplementation((_file: File, fileName: string, folder: string) => of(`${folder}/${fileName}`));
      for (let product = 0; product < 3; product++) {
        fillValidForm(submit, new File([`image ${product}`], 'products.jpg', { type: 'image/jpeg' }));
        submit.saveProduct();
      }

      const sentImages = productCatalog.insertProduct.mock.calls.map((call) => (call[0] as { PRODUCT_IMAGE: string }).PRODUCT_IMAGE);
      expect(sentImages).toHaveLength(3);
      expect(new Set(sentImages).size).toBe(3);
      for (const key of sentImages) expect(key).toMatch(/^products\/[0-9a-f]{32}\.jpg$/);
    });
  });

  // CHANGED (new): an Admin login adds several images and videos, sent as files with the product in one multipart
  // products/insert (as the working Postman request does: the backend uploads them to S3 and records them).
  describe('Admin images and videos', () => {
    interface MediaHarness extends SubmitHarness {
      addMediaImage(file: File): void;
      addMediaVideo(file: File): void;
      removeMediaImage(id: number): void;
      removeMediaVideo(id: number): void;
      mediaImagePreviewFailed(id: number): void;
      mediaVideoPreviewFailed(id: number): void;
      mediaImages(): { id: number; file: File; preview: string; previewFailed?: boolean }[];
      mediaVideos(): { id: number; file: File; preview: string; previewFailed?: boolean }[];
      videoError(): string;
      cancel(): void;
      updateValue(name: string, event: Event): void;
    }
    let media: MediaHarness;
    const png = (name: string, content = name) => new File([content], name, { type: 'image/png' });
    const mp4 = (name: string, content = name) => new File([content], name, { type: 'video/mp4' });
    const render = () => {
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    };
    const text = (selector: string) => (fixture.nativeElement as HTMLElement).querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim();
    /** The form's fields, valid, without any media (fillValidForm picks the Seller's single image). */
    function fillFields(): void {
      media.values.set({
        productName: 'Bluetooth Headphones', category: '1', subcategory: '11', brand: '3',
        description: 'Wireless audio', hsnCode: '851830', taxRate: '4', sellingPrice: '1800',
        mrp: '2200', discount: '400', stockQuantity: '18', minimumOrderQuantity: '1',
        maximumOrderQuantity: '4', weight: '0.3', length: '18',
      });
      media.categoryLookup.set({ status: 'success', options: [{ id: '1', label: 'Electronics' }], error: null });
      media.subcategoryLookup.set({ status: 'success', options: [{ id: '11', label: 'Audio' }], error: null });
      media.brandLookup.set({ status: 'success', options: [{ id: '3', label: 'Milex' }], error: null });
      media.taxRateLookup.set({ status: 'success', options: [{ id: '4', label: '18%' }], error: null });
    }
    /** products/insert's answer: the image and video records the backend stored, with their S3 URLs. */
    const RESULT = {
      message: 'Product inserted successfully',
      productId: 21,
      sku: 'SKU0021',
      images: [
        { path: 'products/21/images/a.png', url: 'https://bucket.s3.amazonaws.com/products/21/images/a.png' },
        { path: 'products/21/images/b.png', url: 'https://bucket.s3.amazonaws.com/products/21/images/b.png' },
      ],
      videos: [{ path: 'products/21/videos/v.mp4', url: 'https://bucket.s3.amazonaws.com/products/21/videos/v.mp4' }],
    };

    beforeEach(() => {
      media = fixture.componentInstance as unknown as MediaHarness;
      validation.attemptedSave.set(false);
      productCatalog.insertProductWithMedia.mockReturnValue(of(RESULT));
    });

    it('shows multiple-file image and video pickers instead of the single ones', () => {
      const element = render();
      expect((element.querySelector('#product-images') as HTMLInputElement).multiple).toBe(true);
      expect((element.querySelector('#product-images') as HTMLInputElement).accept).toBe('image/png,image/jpeg,image/webp');
      expect((element.querySelector('#product-videos') as HTMLInputElement).multiple).toBe(true);
      expect((element.querySelector('#product-videos') as HTMLInputElement).accept).toBe('video/mp4,video/quicktime');
      expect(element.querySelector('#product-image')).toBeNull();
      expect(element.querySelector('#product-video')).toBeNull();
    });

    it('previews every picked image and video, and removes one without touching the others', () => {
      media.addMediaImage(png('front.png'));
      media.addMediaImage(png('side.png'));
      media.addMediaVideo(mp4('demo.mp4'));
      media.addMediaVideo(mp4('unbox.mp4'));
      let element = render();

      const thumbnails = Array.from(element.querySelectorAll('.media-grid img')) as HTMLImageElement[];
      expect(thumbnails.map((image) => image.getAttribute('src'))).toEqual(['blob:front.png', 'blob:side.png']);
      expect(thumbnails.map((image) => image.alt)).toEqual(['Preview of front.png', 'Preview of side.png']);
      expect(Array.from(element.querySelectorAll('.media-list video')).map((video) => video.getAttribute('src')))
        .toEqual(['blob:demo.mp4', 'blob:unbox.mp4']);
      expect(Array.from(element.querySelectorAll('.media-list__name')).map((name) => name.textContent?.trim()))
        .toEqual(['demo.mp41 KB', 'unbox.mp41 KB']);
      expect(element.querySelector('.media-panel')?.textContent).toContain('2 of 10 images');
      expect(element.querySelector('.media-panel')?.textContent).toContain('2 of 5 videos');
      // Nothing is sent until the product is saved.
      expect(productCatalog.insertProductWithMedia).not.toHaveBeenCalled();

      (element.querySelector('.media-grid button[aria-label="Remove front.png"]') as HTMLButtonElement).click();
      (element.querySelector('.media-list button[aria-label="Remove unbox.mp4"]') as HTMLButtonElement).click();
      element = render();
      expect(media.mediaImages().map((image) => image.file.name)).toEqual(['side.png']);
      expect(media.mediaVideos().map((video) => video.file.name)).toEqual(['demo.mp4']);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:front.png');
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:unbox.mp4');
      expect(revokeObjectURL).not.toHaveBeenCalledWith('blob:side.png');
    });

    it('applies the image rules to each file and lists every file one pick rejected', async () => {
      const kept = png('front.png');
      media.addMediaImage(kept);
      media.addMediaImage(new File(['a'], 'notes.pdf', { type: 'application/pdf' }));
      media.addMediaImage(new File([], 'empty.png', { type: 'image/png' }));
      media.addMediaImage(new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'huge.jpg', { type: 'image/jpeg' }));
      media.addMediaImage(kept);

      expect(media.mediaImages().map((image) => image.file.name)).toEqual(['front.png']);
      expect(media.imageError()).toBe(
        'notes.pdf: Choose a PNG, JPG, or WEBP image. empty.png: The selected image is empty. Choose another file. ' +
        'huge.jpg: The image must be 5 MB or smaller. front.png: This file is already selected.',
      );
      render();
      expect(text('.media-panel [role="alert"]')).toContain('notes.pdf: Choose a PNG, JPG, or WEBP image.');

      // The next pick starts with a clear message.
      await Promise.resolve();
      media.addMediaImage(png('side.png'));
      expect(media.imageError()).toBe('');
    });

    it('takes at most 10 images and 5 videos, and hides the picker when full', () => {
      for (let index = 1; index <= 11; index++) media.addMediaImage(png(`image-${index}.png`));
      for (let index = 1; index <= 6; index++) media.addMediaVideo(mp4(`video-${index}.mp4`));
      const element = render();

      expect(media.mediaImages()).toHaveLength(10);
      expect(media.imageError()).toBe('image-11.png: You can add up to 10 images.');
      expect(media.mediaVideos()).toHaveLength(5);
      expect(media.videoError()).toBe('video-6.mp4: You can add up to 5 videos.');
      expect(element.querySelector('#product-images')).toBeNull();
      expect(element.querySelector('#product-videos')).toBeNull();
    });

    it('applies the video rules to each file', () => {
      media.addMediaVideo(new File(['a'], 'clip.avi', { type: 'video/x-msvideo' }));
      media.addMediaVideo(new File([], 'empty.mp4', { type: 'video/mp4' }));
      media.addMediaVideo(new File([new Uint8Array(20 * 1024 * 1024 + 1)], 'long.mov', { type: 'video/quicktime' }));
      media.addMediaVideo(new File(['mov'], 'ok.mov', { type: 'video/quicktime' }));

      expect(media.mediaVideos().map((video) => video.file.name)).toEqual(['ok.mov']);
      expect(media.videoError()).toBe(
        'clip.avi: Choose an MP4 or MOV video. empty.mp4: The selected video is empty. Choose another file. ' +
        'long.mov: The video must be 20 MB or smaller.',
      );
    });

    it('drops an image the browser cannot show, and shows a video it cannot play by its name', () => {
      media.addMediaImage(png('broken.png'));
      media.addMediaVideo(mp4('codec.mp4'));
      media.mediaImagePreviewFailed(media.mediaImages()[0].id);
      media.mediaVideoPreviewFailed(media.mediaVideos()[0].id);
      const element = render();

      expect(media.mediaImages()).toEqual([]);
      expect(media.imageError()).toBe('broken.png: This file could not be read as an image. Choose another file.');
      expect(media.mediaVideos()).toHaveLength(1);
      expect(element.querySelector('.media-list video')).toBeNull();
      expect(element.querySelector('.media-list__thumb--icon')).not.toBeNull();
      expect(text('.media-list__name')).toContain('codec.mp4');
    });

    it('requires valid fields and at least one image, and sends nothing otherwise', () => {
      media.addMediaVideo(mp4('demo.mp4'));
      media.saveProduct();
      fillFields();
      media.saveProduct();
      const element = render();

      expect(productCatalog.insertProductWithMedia).not.toHaveBeenCalled();
      expect(element.textContent).toContain('Please upload at least one product image.');
      expect(element.querySelector('.media-panel .upload-zone--invalid')).not.toBeNull();

      media.values.set({});
      media.addMediaImage(png('front.png'));
      media.saveProduct();
      expect(productCatalog.insertProductWithMedia).not.toHaveBeenCalled();
    });

    it('sends the product with every image and video as files in one multipart insert: no S3 upload, no SELLER_ID', () => {
      fillFields();
      const front = png('front.png');
      const side = png('side.png');
      const demo = mp4('demo.mp4');
      const unbox = mp4('unbox.mp4');
      media.addMediaImage(front);
      media.addMediaImage(side);
      media.addMediaVideo(demo);
      media.addMediaVideo(unbox);
      media.saveProduct();

      expect(productCatalog.insertProductWithMedia).toHaveBeenCalledTimes(1);
      const [fields, images, videos] = productCatalog.insertProductWithMedia.mock.calls[0] as [Record<string, unknown>, File[], File[]];
      expect(fields).toEqual({
        PRODUCT_NAME: 'Bluetooth Headphones', CATEGORY_ID: 1, SUB_CATEGORY_ID: 11, BRAND_ID: 3,
        PRODUCT_DESCRIPTION: 'Wireless audio', HSN_CODE: '851830', TAX_RATE: 18,
        SELLING_PRICE: 1800, PRICE: 2200, DISCOUNT: 400,
        STOCK_QUANTITY: 18, MINIMUM_ORDER_QUANTITY: 1, MAXIMUM_ORDER_QUANTITY: 4,
        WEIGHT: 0.3, LENGTH: 18, WIDTH: null, HEIGHT: null,
      });
      // The picked files themselves, in the order they were added.
      expect(images).toHaveLength(2);
      expect(images[0]).toBe(front);
      expect(images[1]).toBe(side);
      expect(videos).toHaveLength(2);
      expect(videos[0]).toBe(demo);
      expect(videos[1]).toBe(unbox);
      expect(s3Images.uploadImage).not.toHaveBeenCalled();
      expect(productCatalog.insertProduct).not.toHaveBeenCalled();
      expect(sellerOnboarding.getSellerIdIfSeller).not.toHaveBeenCalled();
    });

    it('sends an empty video list without videos', () => {
      fillFields();
      media.addMediaImage(png('front.png'));
      media.saveProduct();

      expect(productCatalog.insertProductWithMedia.mock.calls[0][2]).toEqual([]);
    });

    it('shows the upload while the request runs, and blocks a second save and media changes', () => {
      const insert = new Subject<typeof RESULT>();
      productCatalog.insertProductWithMedia.mockReturnValue(insert);
      fillFields();
      media.addMediaImage(png('front.png'));
      media.addMediaImage(png('side.png'));
      media.addMediaVideo(mp4('demo.mp4'));
      media.saveProduct();
      const element = render();

      expect(text('app-button[variant="accent"]')).toContain('Uploading media…');
      expect(text('.media-upload-status')).toBe('Uploading 2 images and 1 video…');
      expect(element.querySelector('.media-upload-status .is-indeterminate')).not.toBeNull();
      expect(element.querySelectorAll('.media-grid__item.is-uploading')).toHaveLength(2);
      expect(element.querySelector('.media-list__item.is-uploading')).not.toBeNull();
      expect((element.querySelector('.media-grid button') as HTMLButtonElement).disabled).toBe(true);
      expect(element.querySelector('#product-images')).toBeNull();
      expect(element.querySelector('#product-videos')).toBeNull();

      media.saveProduct();
      media.addMediaImage(png('late.png'));
      media.removeMediaImage(media.mediaImages()[0].id);
      expect(productCatalog.insertProductWithMedia).toHaveBeenCalledTimes(1);
      expect(media.mediaImages().map((image) => image.file.name)).toEqual(['front.png', 'side.png']);

      insert.next(RESULT);
      insert.complete();
      render();
      expect(media.isSubmitting()).toBe(false);
      expect(text('app-button[variant="accent"]')).toBe('Save Product');
      expect((fixture.nativeElement as HTMLElement).querySelector('.media-upload-status')).toBeNull();
    });

    it('clears the form after the product is added and shows the image and video records the API stored', () => {
      fillFields();
      media.addMediaImage(png('front.png'));
      media.addMediaImage(png('side.png'));
      media.addMediaVideo(mp4('demo.mp4'));
      media.saveProduct();
      const element = render();

      expect(toast.showSuccess).toHaveBeenCalledWith('Product inserted successfully');
      expect(toast.showError).not.toHaveBeenCalled();
      // CHANGED: an added product opens All Products (was /admin/products/new).
      expect(router.navigateByUrl).toHaveBeenCalledExactlyOnceWith('/admin/products/all');
      expect(media.valueFor('productName')).toBe('');
      expect(media.mediaImages()).toEqual([]);
      expect(media.mediaVideos()).toEqual([]);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:front.png');
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:side.png');
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:demo.mp4');
      expect(media.isSubmitting()).toBe(false);
      expect(text('.save-message')).toBe('Product added successfully.');
      expect(text('.saved-media__sku')).toBe('SKU SKU0021');
      expect(Array.from(element.querySelectorAll('.saved-media img')).map((image) => image.getAttribute('src')))
        .toEqual([RESULT.images[0].url, RESULT.images[1].url]);
      expect((element.querySelector('.saved-media__video') as HTMLAnchorElement).getAttribute('href')).toBe(RESULT.videos[0].url);
      expect(text('.saved-media__video')).toBe('Video 1');
      expect(text('app-button[variant="accent"]')).toBe('Save Product');

      // Editing the next product hides the previous product's confirmation.
      media.updateValue('productName', { target: Object.assign(document.createElement('input'), { value: 'Next' }) } as unknown as Event);
      expect(render().querySelector('.saved-media')).toBeNull();
    });

    it('shows only the confirmation when the API returns no image or video records', () => {
      productCatalog.insertProductWithMedia.mockReturnValue(of({ message: 'Product added successfully.', images: [], videos: [] }));
      fillFields();
      media.addMediaImage(png('front.png'));
      media.saveProduct();
      const element = render();

      expect(text('.save-message')).toBe('Product added successfully.');
      expect(element.querySelector('.saved-media')).toBeNull();
    });

    it('keeps the form and files when the insert fails, and Save sends the same files again', () => {
      productCatalog.insertProductWithMedia.mockReturnValueOnce(throwError(() => new Error('HSN code is required.')));
      fillFields();
      const front = png('front.png');
      media.addMediaImage(front);
      media.addMediaVideo(mp4('demo.mp4'));
      media.saveProduct();

      expect(toast.showError).toHaveBeenCalledWith('HSN code is required.');
      expect(toast.showSuccess).not.toHaveBeenCalled();
      expect(router.navigateByUrl).not.toHaveBeenCalled();
      expect(media.valueFor('productName')).toBe('Bluetooth Headphones');
      expect(media.mediaImages()).toHaveLength(1);
      expect(media.mediaVideos()).toHaveLength(1);
      expect(revokeObjectURL).not.toHaveBeenCalled();
      expect(media.isSubmitting()).toBe(false);
      expect(render().querySelector('.save-message')).toBeNull();

      media.saveProduct();
      expect(productCatalog.insertProductWithMedia).toHaveBeenCalledTimes(2);
      expect((productCatalog.insertProductWithMedia.mock.calls[1][1] as File[])[0]).toBe(front);
      expect(toast.showSuccess).toHaveBeenCalledWith('Product inserted successfully');
    });

    it('explains a body larger than the server accepts and an HTML error page', () => {
      fillFields();
      media.addMediaImage(png('front.png'));
      productCatalog.insertProductWithMedia.mockReturnValueOnce(throwError(() =>
        new HttpErrorResponse({ status: 413, statusText: 'Payload Too Large', error: '<html><body>413</body></html>' })));
      media.saveProduct();
      expect(toast.showError).toHaveBeenLastCalledWith(
        'The images and videos are larger than the server accepts. Remove some files or choose smaller ones, then try again.',
      );

      productCatalog.insertProductWithMedia.mockReturnValueOnce(throwError(() =>
        new HttpErrorResponse({ status: 502, statusText: 'Bad Gateway', error: '<!DOCTYPE html><title>Bad Gateway</title>' })));
      media.saveProduct();
      expect(toast.showError).toHaveBeenLastCalledWith('The product could not be added. (HTTP 502)');
    });

    it('Cancel clears the picked images and videos', () => {
      media.addMediaImage(png('front.png'));
      media.addMediaVideo(mp4('demo.mp4'));
      media.cancel();

      expect(media.mediaImages()).toEqual([]);
      expect(media.mediaVideos()).toEqual([]);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:front.png');
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:demo.mp4');
    });
  });
});

// CHANGED (new): cross-tab master data synchronization (MasterDataSyncService itself has its own spec).
describe('AddProduct master data changed in another tab', () => {
  let fixture: ComponentFixture<AddProduct>;
  let changes: Subject<ReadonlySet<MasterDataKind>>;
  let toast: { showError: ReturnType<typeof vi.fn>; showSuccess: ReturnType<typeof vi.fn> };
  let productCatalog: {
    loadCategories: ReturnType<typeof vi.fn>;
    loadSubCategories: ReturnType<typeof vi.fn>;
    loadBrands: ReturnType<typeof vi.fn>;
    loadTaxRates: ReturnType<typeof vi.fn>;
    getErrorMessage: ReturnType<typeof vi.fn>;
  };
  type LookupState = { status: string; options: ProductLookupOption[]; error: string | null };
  let form: {
    updateCategory(event: Event): void;
    updateSubcategory(event: Event): void;
    valueFor(name: string): string;
    categoryLookup(): LookupState;
    subcategoryLookup(): LookupState;
    brandLookup(): LookupState;
    taxRateLookup(): LookupState;
  };
  const select = (id: string) => {
    const element = document.createElement('select');
    Object.defineProperty(element, 'value', { value: id });
    return { target: element } as unknown as Event;
  };
  const changedInAnotherTab = (...kinds: MasterDataKind[]) => changes.next(new Set(kinds));

  beforeEach(async () => {
    changes = new Subject();
    toast = { showError: vi.fn(), showSuccess: vi.fn() };
    productCatalog = {
      loadCategories: vi.fn(() => of([{ id: '1', label: 'Electronics' }])),
      loadSubCategories: vi.fn(() => of([{ id: '11', label: 'Phones' }])),
      loadBrands: vi.fn(() => of([{ id: '3', label: 'Samsung' }])),
      loadTaxRates: vi.fn(() => of([{ id: '4', label: '18%' }])),
      getErrorMessage: vi.fn(() => 'Lookup failed'),
    };
    await TestBed.configureTestingModule({
      imports: [AddProduct],
      providers: [
        { provide: AuthService, useValue: { user: signal({ userType: 'ADMIN' }) } },
        { provide: ProductCatalogService, useValue: productCatalog },
        { provide: SellerOnboardingService, useValue: { getSellerIdIfSeller: vi.fn(() => of(undefined)) } },
        { provide: ToastService, useValue: toast },
        { provide: Router, useValue: { navigateByUrl: vi.fn() } },
        { provide: S3ImageService, useValue: {} },
        {
          provide: MasterDataSyncService,
          useValue: {
            changes: (...kinds: MasterDataKind[]) =>
              changes.pipe(filter((changed) => kinds.some((kind) => changed.has(kind)))),
          },
        },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(AddProduct);
    form = fixture.componentInstance as unknown as typeof form;
    fixture.detectChanges();
    form.updateCategory(select('1'));
    form.updateSubcategory(select('11'));
    for (const load of Object.values(productCatalog)) load.mockClear();
  });

  it('shows a subcategory added in another tab, keeping the list usable and the choices made while it is read', () => {
    const answer = new Subject<ProductLookupOption[]>();
    productCatalog.loadSubCategories.mockReturnValue(answer);

    changedInAnotherTab('subcategories');

    expect(productCatalog.loadSubCategories).toHaveBeenCalledExactlyOnceWith('1');
    expect(form.subcategoryLookup()).toEqual({ status: 'success', options: [{ id: '11', label: 'Phones' }], error: null });
    answer.next([{ id: '11', label: 'Phones' }, { id: '12', label: 'Tablets' }]);

    expect(form.subcategoryLookup()).toEqual({
      status: 'success', options: [{ id: '11', label: 'Phones' }, { id: '12', label: 'Tablets' }], error: null,
    });
    expect(form.valueFor('category')).toBe('1');
    expect(form.valueFor('subcategory')).toBe('11');
    expect(productCatalog.loadCategories).not.toHaveBeenCalled();
    expect(productCatalog.loadBrands).not.toHaveBeenCalled();
    expect(productCatalog.loadTaxRates).not.toHaveBeenCalled();
  });

  it('drops a subcategory deleted in another tab from the list', () => {
    productCatalog.loadSubCategories.mockReturnValue(of([]));

    changedInAnotherTab('subcategories');

    expect(form.subcategoryLookup()).toEqual({ status: 'success', options: [], error: null });
  });

  it('reads again only the lists another tab changed: categories, brands, tax rates', () => {
    productCatalog.loadCategories.mockReturnValue(of([{ id: '1', label: 'Electronics & Gadgets' }]));
    productCatalog.loadBrands.mockReturnValue(of([{ id: '3', label: 'Samsung' }, { id: '5', label: 'Sony' }]));
    productCatalog.loadTaxRates.mockReturnValue(of([{ id: '6', label: '5%' }]));

    changedInAnotherTab('categories');
    expect(productCatalog.loadCategories).toHaveBeenCalledOnce();
    expect(productCatalog.loadSubCategories).toHaveBeenCalledExactlyOnceWith('1');
    expect(productCatalog.loadBrands).not.toHaveBeenCalled();
    expect(form.categoryLookup().options).toEqual([{ id: '1', label: 'Electronics & Gadgets' }]);

    changedInAnotherTab('brands');
    expect(productCatalog.loadBrands).toHaveBeenCalledExactlyOnceWith('1', '11');
    expect(form.brandLookup().options).toEqual([{ id: '3', label: 'Samsung' }, { id: '5', label: 'Sony' }]);

    changedInAnotherTab('taxRates');
    expect(productCatalog.loadTaxRates).toHaveBeenCalledOnce();
    expect(form.taxRateLookup().options).toEqual([{ id: '6', label: '5%' }]);

    changedInAnotherTab('colours', 'businessTypes');
    expect(productCatalog.loadCategories).toHaveBeenCalledOnce();
    expect(productCatalog.loadSubCategories).toHaveBeenCalledOnce();
    expect(productCatalog.loadBrands).toHaveBeenCalledOnce();
    expect(productCatalog.loadTaxRates).toHaveBeenCalledOnce();
  });

  it('keeps the list on screen, with no error toast, when reading it again fails', () => {
    productCatalog.loadSubCategories.mockReturnValue(throwError(() => new Error('Network down')));

    changedInAnotherTab('subcategories');

    expect(form.subcategoryLookup()).toEqual({ status: 'success', options: [{ id: '11', label: 'Phones' }], error: null });
    expect(toast.showError).not.toHaveBeenCalled();
  });

  it('stops listening when the form closes', () => {
    fixture.destroy();

    changedInAnotherTab('categories', 'subcategories', 'brands', 'taxRates');

    for (const load of Object.values(productCatalog)) expect(load).not.toHaveBeenCalled();
  });
});
