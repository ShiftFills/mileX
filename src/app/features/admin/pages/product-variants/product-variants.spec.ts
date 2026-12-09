import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { WritableSignal } from '@angular/core';
import { Observable, of, throwError } from 'rxjs';
import type { Mock } from 'vitest';
import { ProductCatalogService } from '@core/services/product-catalog.service';
import { AuthService } from '@core/services/auth.service';
import { S3ImageService } from '@core/services/s3-image.service';
import { ToastService } from '@core/services/toast.service';
import { SellerOnboardingService } from '@features/seller/services/seller-onboarding.service';
import { ProductVariants } from './product-variants';

// CHANGED: S3 is only read (signed URLs) on this page; variant images are uploaded through product_variant/images/*.
const SIGNED = (key: string) => `https://bucket.s3.ap-south-1.amazonaws.com/${key}?X-Amz-Signature=abc`;
const IMAGES_GET = '/product_variant/images/get';

/** Answers every open product_variant/images/get (the list thumbnails' first images) with no images. */
// CHANGED (new)
function flushImageReads(http: HttpTestingController): void {
  for (const request of http.match((req) => req.url.endsWith(IMAGES_GET))) {
    if (!request.cancelled) request.flush({ status: 'SUCCESS', data: [] });
  }
}

/** Answers the Edit dialog's product_variant/images/get of this variant. */
// CHANGED (new)
function flushSavedImages(
  http: HttpTestingController, productId: number, variantId: number, data: Record<string, unknown>[] = [],
): void {
  http.expectOne((req) =>
    req.url.endsWith(IMAGES_GET) && req.params.get('PRODUCT_ID') === String(productId) &&
    req.params.get('VARIANT_ID') === String(variantId),
  ).flush({ status: 'SUCCESS', message: 'Variant images fetched successfully', PRODUCT_ID: productId, VARIANT_ID: variantId, total_images: data.length, data });
}

/** Answers one product_variant/get of a product's variants (before an insert, and to find the created records). */
// CHANGED (new)
function flushProductVariants(http: HttpTestingController, productId: number, rows: Record<string, unknown>[]): void {
  http.expectOne((req) =>
    req.url.endsWith('/product_variant/get') && req.params.get('PRODUCT_ID') === String(productId) &&
    req.params.get('VARIANT_ID') === '-1',
  ).flush({ status: 'SUCCESS', data: rows });
}

/** Picks these files in the dialog's image picker (one pick). */
// CHANGED (new)
function pickImages(component: unknown, ...files: File[]): void {
  const input = document.createElement('input');
  Object.defineProperty(input, 'files', { value: files });
  (component as { onImagesChange(event: Event): void }).onImagesChange({ target: input } as unknown as Event);
}

const png = (name: string) => new File(['image'], name, { type: 'image/png' });
function s3ImagesMock() {
  return {
    uploadImage: vi.fn((_file: File, fileName: string, folderName: string) => of(`${folderName}/${fileName}`)),
    imageUrl: vi.fn((key: string) => of(SIGNED(key))),
    hasFreshUrl: vi.fn(() => true),
    uploadErrorMessage: vi.fn((_error: unknown, subject = 'The product image') => `${subject} could not be uploaded. Bucket unavailable.`),
  };
}

interface VariantRow {
  id: string;
  name: string;
  imageUrl: string;
  sku: string;
  barcode: string;
  color: string;
  material: string;
  size: string;
  weight: string;
  stock: number;
  price: number;
  status: string;
}

interface VariantForm {
  productId: string;
  name: string;
  sku: string;
  barcode: string;
  size: string;
  sizeId: number | null;
  sizeIds: number[];
  color: string;
  colorId: number | null;
  material: string;
  materialId: number | null;
  weight: string;
  price: string;
  stock: string;
  status: string;
}

interface ProductVariantsHarness {
  variants: WritableSignal<VariantRow[]>;
  products: WritableSignal<{ id: string; name: string }[]>;
  pickedImages(): { id: number; file: File; preview: string | null }[];
  selected(): VariantRow | null;
  dialog(): 'add' | 'edit' | 'delete' | null;
  form: WritableSignal<VariantForm>;
  openAdd(): void;
  openEdit(row: VariantRow): void;
  openDelete(row: VariantRow): void;
  save(): void;
  confirmDelete(): void;
  close(): void;
  isSubmitting(): boolean;
  page(): number;
  setPage(page: number): void;
  loadStatus(): 'loading' | 'success' | 'error';
  totalCount(): number | null;
  sizeDropdownValue(): string;
  setSizeField(event: Event): void;
  colorDropdownValue(): string;
  setColorField(event: Event): void;
  materialDropdownValue(): string;
  setMaterialField(event: Event): void;
  variantLookups(): Record<
    'colours' | 'sizes' | 'materials',
    { status: 'idle' | 'loading' | 'success' | 'error'; options: { id: string; name: string }[]; error: string | null }
  >;
}

function flushVariantLookups(http: HttpTestingController): void {
  const lookups = [
    { path: '/colours/get', idParameter: 'COLOUR_ID', id: 1, nameField: 'COLOUR_NAME', name: 'Black' },
    { path: '/sizes/get', idParameter: 'SIZE_ID', id: 2, nameField: 'SIZE_NAME', name: 'Medium' },
    { path: '/materials/get', idParameter: 'MATERIAL_ID', id: 3, nameField: 'MATERIAL_NAME', name: 'Leather' },
  ];
  for (const lookup of lookups) {
    const request = http.expectOne((req) => req.url.endsWith(lookup.path));
    expect(request.request.params.get(lookup.idParameter)).toBe('-1');
    expect(request.request.params.get('LIMIT')).toBe('10');
    expect(request.request.params.get('OFFSET')).toBe('0');
    request.flush({
      status: 'SUCCESS',
      data: [{ [lookup.idParameter]: lookup.id, [lookup.nameField]: lookup.name }],
    });
  }
}

describe('ProductVariants edit action', () => {
  let fixture: ComponentFixture<ProductVariants>;
  let component: ProductVariantsHarness;
  let http: HttpTestingController;
  let catalog: { loadPage: ReturnType<typeof vi.fn>; getErrorMessage: ReturnType<typeof vi.fn> };
  let toast: { showError: ReturnType<typeof vi.fn>; showSuccess: ReturnType<typeof vi.fn> };
  let s3Images: ReturnType<typeof s3ImagesMock>;

  beforeEach(async () => {
    s3Images = s3ImagesMock();
    catalog = {
      loadPage: vi.fn(() => of({
        items: [{ id: '4', name: 'Lenovo 110', sellerId: 1 }],
        hasNext: false,
      })),
      getErrorMessage: vi.fn((error: unknown) => error instanceof Error ? error.message : 'Products unavailable'),
    };
    toast = { showError: vi.fn(), showSuccess: vi.fn() };
    await TestBed.configureTestingModule({
      imports: [ProductVariants],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { userId: () => 60, user: () => ({ userType: 'ADMIN' }) } },
        { provide: ProductCatalogService, useValue: catalog },
        { provide: SellerOnboardingService, useValue: { getSellerIdForCurrentUser: (id: number) => of(id) } },
        { provide: ToastService, useValue: toast },
        { provide: S3ImageService, useValue: s3Images },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(ProductVariants);
    component = fixture.componentInstance as unknown as ProductVariantsHarness;
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    const request = http.expectOne((req) => req.url.endsWith('/product_variant/get'));
    expect(request.request.params.get('LIMIT')).toBe('5');
    expect(request.request.params.get('OFFSET')).toBe('0');
    request.flush({
      status: 'SUCCESS',
      data: [
        {
          VARIANT_ID: 21,
          VARIANT_NAME: 'Black - Regular',
          PRODUCT_ID: 4,
          SELLER_ID: 6,
          SELLER_NAME: 'Arun Kumar',
          CREATED_BY: 1,
          STATUS: 'ACTIVE',
          VARIANT_SKU: 'MLEX-001',
          VARIANT_IMAGE: 'black_leather.png',
          BARCODE: '8901234567890',
          COLOR: 'Black',
          MATERIAL: 'Plastic',
          SIZE: 'M',
          WEIGHT: '0.2',
          STOCK_QUANTITY: 120,
          SELLING_PRICE: 2500,
        },
      ],
      pagination: { totalRecords: 22 },
    });
    fixture.detectChanges();
  });

  // CHANGED: rows without a VARIANT_IMAGE ask product_variant/images/get for their first image (answered here).
  afterEach(() => {
    flushImageReads(http);
    http.verify();
  });

  // CHANGED (new): the search (the global search API's VARIANTS).
  describe('search', () => {
    const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
    const names = (): string[] =>
      Array.from(root().querySelectorAll('tbody tr td:nth-child(2)'), (cell) => cell.textContent?.trim() ?? '');
    async function type(text: string): Promise<void> {
      const input = root().querySelector('#variant-search') as HTMLInputElement;
      input.value = text;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      await new Promise((resolve) => setTimeout(resolve, 350));
      fixture.detectChanges();
    }
    /** The search API's answer: these VARIANTS (and a PRODUCTS record, which this screen must not show). */
    const searchAnswer = (variants: { id: number; title: string; productId?: number }[]) => ({
      status: 'SUCCESS',
      data: {
        PRODUCTS: [{ MODULE: 'PRODUCTS', RECORD_ID: 21, TITLE: 'Lenovo 110' }],
        VARIANTS: variants.map(({ id, title, productId }) => ({
          MODULE: 'VARIANTS', RECORD_ID: id, TITLE: title, ...(productId ? { PRODUCT_ID: productId } : {}),
        })),
      },
    });

    it('shows only the variants it found, read with their product\'s variants, with every column and action', async () => {
      await type('black');
      http.expectOne((req) => req.url.endsWith('/search') && req.params.get('search') === 'black').flush(
        searchAnswer([{ id: 21, title: 'Black - Regular', productId: 4 }, { id: 99, title: 'Gone', productId: 4 }]),
      );
      const productVariants = http.expectOne((req) =>
        req.url.endsWith('/product_variant/get') && req.params.get('PRODUCT_ID') === '4' &&
        req.params.get('VARIANT_ID') === '-1',
      );
      productVariants.flush({
        status: 'SUCCESS',
        data: [
          { VARIANT_ID: 21, VARIANT_NAME: 'Black - Regular', PRODUCT_ID: 4, STATUS: 'ACTIVE', STOCK_QUANTITY: 120, SELLING_PRICE: 2500, COLOUR_NAME: 'Black' },
          { VARIANT_ID: 22, VARIANT_NAME: 'White - Regular', PRODUCT_ID: 4, STATUS: 'ACTIVE', STOCK_QUANTITY: 3, SELLING_PRICE: 2500 },
        ],
      });
      fixture.detectChanges();

      // Variant 22 is not a match; variant 99 is not among the product's variants any more.
      expect(names()).toEqual(['Black - Regular']);
      const row = root().querySelector('tbody tr') as HTMLElement;
      expect(row.textContent).toContain('Black');
      expect(row.textContent).toContain('120');
      expect(row.querySelector('button[aria-label="Actions for Black - Regular"]')).not.toBeNull();
      expect(root().querySelector('.pagination__summary')?.textContent).toContain('1 variants');
    });

    it('shows "No variants found" without reading variants when VARIANTS is empty, and the listing once cleared', async () => {
      await type('zzz');
      http.expectOne((req) => req.url.endsWith('/search')).flush(searchAnswer([]));
      fixture.detectChanges();

      http.expectNone((req) => req.url.endsWith('/product_variant/get'));
      expect(root().querySelector('tbody')?.textContent).toContain('No variants found for “zzz”.');

      await type('');
      http.expectNone((req) => req.url.endsWith('/product_variant/get') || req.url.endsWith('/search'));
      expect(names()).toEqual(['Black - Regular']);
      expect(component.totalCount()).toBe(22);
    });

    it('shows a failed search with Try again', async () => {
      await type('black');
      http.expectOne((req) => req.url.endsWith('/search')).flush('', { status: 503, statusText: 'Unavailable' });
      fixture.detectChanges();
      const alert = root().querySelector('.variants-state--error');
      expect(alert?.textContent).toContain('Variants could not be searched. (HTTP 503)');

      (alert?.querySelector('button') as HTMLButtonElement).click();
      fixture.detectChanges();
      http.expectOne((req) => req.url.endsWith('/search')).flush(searchAnswer([]));
      fixture.detectChanges();
      expect(root().querySelector('tbody')?.textContent).toContain('No variants found for “black”.');
    });
  });

  // CHANGED: variant images: the row's VARIANT_IMAGE or its first uploaded image, and the Edit dialog's images.
  describe('variant images', () => {
    const page = () => component as unknown as {
      retryLoad(): void;
      imageError(): string;
      replaceSavedImage(image: unknown, event: Event): void;
      askDeleteImage(image: unknown): void;
      cancelDeleteImage(): void;
      confirmDeleteImage(): void;
      savedImages(): { status: string; images: { id: number | null }[]; error: string | null };
      removePickedImage(id: number): void;
    };
    const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
    const thumbnails = () => Array.from(
      root().querySelectorAll('td .variant-thumb') as NodeListOf<HTMLElement>,
      (cell) => cell instanceof HTMLImageElement ? cell.getAttribute('src') : 'placeholder',
    );
    const s3Row = (id: number, image: string | null) => ({
      VARIANT_ID: id, VARIANT_NAME: `Variant ${id}`, PRODUCT_ID: 4, SELLER_ID: 6, SELLER_NAME: 'Arun Kumar',
      STATUS: 'ACTIVE', VARIANT_SKU: `SKU${id}`, VARIANT_IMAGE: image, STOCK_QUANTITY: 5, SELLING_PRICE: 100,
    });
    const reload = (rows: Record<string, unknown>[]) => {
      page().retryLoad();
      fixture.detectChanges();
      http.expectOne((req) => req.url.endsWith('/product_variant/get')).flush({ status: 'SUCCESS', data: rows });
      fixture.detectChanges();
    };
    const savedEntries = [
      { VARIANT_IMAGE_ID: 5, IMAGE_PATH: 'product_variants/4/21/front.jpg', IMAGE_URL: 'https://bucket.s3.amazonaws.com/product_variants/4/21/front.jpg' },
      { VARIANT_IMAGE_ID: 6, IMAGE_PATH: 'variants/back.png' },
    ];
    const openEditWithImages = (data: Record<string, unknown>[] = savedEntries) => {
      component.openEdit(component.variants()[0]);
      flushVariantLookups(http);
      flushSavedImages(http, 4, 21, data);
      fixture.detectChanges();
    };
    const savedSources = () => Array.from(
      root().querySelectorAll('.saved-images .image-grid__item img') as NodeListOf<HTMLImageElement>,
      (image) => image.getAttribute('src'),
    );

    it('shows each variant its own image: an S3 key through its signed URL, a legacy name through /uploads', () => {
      expect(thumbnails()).toEqual(['/uploads/black_leather.png']);

      reload([s3Row(31, 'variants/aa11.png'), s3Row(32, 'variants/bb22.png'), s3Row(33, null)]);

      expect(s3Images.imageUrl.mock.calls.map(([key]) => key)).toEqual(['variants/aa11.png', 'variants/bb22.png']);
      expect(thumbnails()).toEqual([SIGNED('variants/aa11.png'), SIGNED('variants/bb22.png'), 'placeholder']);
    });

    // CHANGED (new)
    it('shows the first uploaded image of a variant without VARIANT_IMAGE, asking only for those variants', () => {
      reload([s3Row(31, 'variants/aa11.png'), s3Row(33, null), s3Row(34, null)]);

      http.expectNone((req) => req.url.endsWith(IMAGES_GET) && req.params.get('VARIANT_ID') === '31');
      flushSavedImages(http, 4, 33, [{ VARIANT_IMAGE_ID: 1, IMAGE_PATH: 'variants/first.png' }, { VARIANT_IMAGE_ID: 2, IMAGE_PATH: 'variants/second.png' }]);
      flushSavedImages(http, 4, 34, []);
      fixture.detectChanges();

      expect(thumbnails()).toEqual([SIGNED('variants/aa11.png'), SIGNED('variants/first.png'), 'placeholder']);

      // A reload of the same rows asks no more.
      reload([s3Row(33, null)]);
      http.expectNone((req) => req.url.endsWith(IMAGES_GET));
      expect(thumbnails()).toEqual([SIGNED('variants/first.png')]);
    });

    it('keeps the saved VARIANT_IMAGE when a variant is edited, and uploads nothing', () => {
      reload([s3Row(31, 'variants/aa11.png')]);
      component.openEdit(component.variants()[0]);
      flushVariantLookups(http);
      flushSavedImages(http, 4, 31);
      component.save();

      const request = http.expectOne((req) => req.url.endsWith('/product_variant/update'));
      expect(request.request.body).toMatchObject({ VARIANT_ID: 31, VARIANT_IMAGE: 'variants/aa11.png' });
      expect(s3Images.uploadImage).not.toHaveBeenCalled();
      request.flush({ status: 'SUCCESS', message: 'Product variant updated successfully' });
      http.expectNone((req) => req.url.endsWith('/product_variant/images/insert'));
      fixture.detectChanges();
      http.expectOne((req) => req.url.endsWith('/product_variant/get')).flush({ status: 'SUCCESS', data: [] });
    });

    // CHANGED (new): a variant without any image can be edited (it used to be refused).
    it('updates a variant that has no VARIANT_IMAGE with VARIANT_IMAGE null', () => {
      reload([s3Row(33, null)]);
      flushImageReads(http);
      component.openEdit(component.variants()[0]);
      flushVariantLookups(http);
      flushSavedImages(http, 4, 33);
      component.save();

      const request = http.expectOne((req) => req.url.endsWith('/product_variant/update'));
      expect(request.request.body).toMatchObject({ VARIANT_ID: 33, VARIANT_IMAGE: null });
      request.flush({ status: 'SUCCESS', message: 'Product variant updated successfully' });
      expect(toast.showError).not.toHaveBeenCalled();
      fixture.detectChanges();
      http.expectOne((req) => req.url.endsWith('/product_variant/get')).flush({ status: 'SUCCESS', data: [] });
    });

    // CHANGED (new)
    it('lists the variant\'s uploaded images in Edit, each with Replace and Delete', () => {
      openEditWithImages();

      expect(root().querySelector('.saved-images__heading')?.textContent).toContain('2 uploaded');
      expect(savedSources()).toEqual([
        'https://bucket.s3.amazonaws.com/product_variants/4/21/front.jpg',
        SIGNED('variants/back.png'),
      ]);
      const actions = Array.from(root().querySelectorAll('.saved-images .image-grid__action'), (action) => action.textContent?.trim());
      expect(actions).toEqual(['Replace', 'Delete', 'Replace', 'Delete']);
      // The variant's photo beside the fields is its own saved image.
      expect(root().querySelector('.edit-photo img')?.getAttribute('src')).toBe('/uploads/black_leather.png');
    });

    // CHANGED (new)
    it('shows an empty list, and a failed list with Try again', () => {
      component.openEdit(component.variants()[0]);
      flushVariantLookups(http);
      fixture.detectChanges();
      expect(root().querySelector('.saved-images')?.textContent).toContain('Loading variant images…');
      http.expectOne((req) => req.url.endsWith(IMAGES_GET))
        .flush({ status: 'FAILURE', message: 'Images are unavailable' });
      fixture.detectChanges();
      const alert = root().querySelector('.saved-images [role="alert"]') as HTMLElement;
      expect(alert.textContent).toContain('Images are unavailable');

      (alert.querySelector('app-button button') as HTMLButtonElement).click();
      flushSavedImages(http, 4, 21, []);
      fixture.detectChanges();
      expect(root().querySelector('.saved-images')?.textContent).toContain('No images uploaded for this variant yet.');
    });

    // CHANGED (new)
    it('replaces one image (multipart PUT with its VARIANT_IMAGE_ID), then reloads the list', () => {
      openEditWithImages();
      const input = document.createElement('input');
      Object.defineProperty(input, 'files', { value: [png('new-back.png')] });
      page().replaceSavedImage(page().savedImages().images[1], { target: input } as unknown as Event);
      fixture.detectChanges();

      expect(root().querySelector('.saved-images .is-busy .image-grid__busy')).not.toBeNull();
      const request = http.expectOne((req) => req.url.endsWith('/product_variant/images/update'));
      expect(request.request.method).toBe('PUT');
      const body = request.request.body as FormData;
      expect([body.get('PRODUCT_ID'), body.get('VARIANT_ID'), body.get('VARIANT_IMAGE_ID')]).toEqual(['4', '21', '6']);
      expect((body.get('images') as File).name).toBe('new-back.png');
      request.flush({ status: 'SUCCESS', message: 'Variant image updated successfully' });

      expect(toast.showSuccess).toHaveBeenCalledWith('Variant image updated successfully');
      flushSavedImages(http, 4, 21, [savedEntries[0], { VARIANT_IMAGE_ID: 6, IMAGE_PATH: 'variants/new-back.png' }]);
      fixture.detectChanges();
      expect(savedSources()[1]).toBe(SIGNED('variants/new-back.png'));
      expect(component.dialog()).toBe('edit');
    });

    // CHANGED (new)
    it('refuses a replacement that is not an image, and reports a failed replacement', () => {
      openEditWithImages();
      const choose = (file: File) => {
        const input = document.createElement('input');
        Object.defineProperty(input, 'files', { value: [file] });
        page().replaceSavedImage(page().savedImages().images[0], { target: input } as unknown as Event);
      };

      choose(new File(['%PDF'], 'spec.pdf', { type: 'application/pdf' }));
      expect(toast.showError).toHaveBeenCalledWith('spec.pdf: Choose a PNG, JPG, or WEBP image.');
      http.expectNone((req) => req.url.endsWith('/product_variant/images/update'));

      choose(png('front.png'));
      http.expectOne((req) => req.url.endsWith('/product_variant/images/update'))
        .flush({ message: 'Upload failed' }, { status: 500, statusText: 'Server Error' });
      expect(toast.showError).toHaveBeenLastCalledWith('Upload failed');
      http.expectNone((req) => req.url.endsWith(IMAGES_GET));
    });

    // CHANGED (new)
    it('deletes one image only after confirmation, keeps the Edit dialog open and reloads the list', () => {
      openEditWithImages();
      page().askDeleteImage(page().savedImages().images[0]);
      fixture.detectChanges();
      const confirm = () => root().querySelector('.image-delete-dialog') as HTMLElement | null;
      expect(confirm()?.textContent).toContain('Delete Image');
      expect(confirm()?.textContent).toContain('Only this image is removed.');

      // Cancel sends nothing.
      (confirm()!.querySelector('.dialog-actions app-button button') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(confirm()).toBeNull();
      http.expectNone((req) => req.url.endsWith('/product_variant/images/delete'));

      page().askDeleteImage(page().savedImages().images[0]);
      page().confirmDeleteImage();
      const request = http.expectOne((req) => req.url.endsWith('/product_variant/images/delete'));
      expect(request.request.method).toBe('DELETE');
      expect(request.request.body).toEqual({ PRODUCT_ID: 4, VARIANT_ID: 21, VARIANT_IMAGE_ID: 5 });
      http.expectNone((req) => req.url.endsWith('/product_variant/delete'));
      request.flush({ status: 'SUCCESS', message: 'Variant image deleted successfully' });
      fixture.detectChanges();

      expect(toast.showSuccess).toHaveBeenCalledWith('Variant image deleted successfully');
      expect(confirm()).toBeNull();
      expect(component.dialog()).toBe('edit');
      expect(page().savedImages().images.map((image) => image.id)).toEqual([6]);
      flushSavedImages(http, 4, 21, [savedEntries[1]]);
    });

    // CHANGED (new)
    it('keeps the image confirmation open when the delete fails', () => {
      openEditWithImages();
      page().askDeleteImage(page().savedImages().images[0]);
      page().confirmDeleteImage();
      http.expectOne((req) => req.url.endsWith('/product_variant/images/delete'))
        .flush({ status: 'FAILURE', message: 'Image is in use' });
      fixture.detectChanges();

      expect(toast.showError).toHaveBeenCalledWith('Image is in use');
      expect(root().querySelector('.image-delete-dialog')).not.toBeNull();
      expect(page().savedImages().images).toHaveLength(2);
    });

    // CHANGED: several images per pick, each checked, previewed and removable.
    it('accepts only PNG, JPG and WEBP images, previews each picked one and removes one', () => {
      let previews = 0;
      Object.assign(URL, { createObjectURL: vi.fn(() => `blob:preview-${++previews}`), revokeObjectURL: vi.fn() });
      component.openAdd();
      flushVariantLookups(http);

      const back = png('back.png');
      pickImages(component, new File(['%PDF'], 'spec.pdf', { type: 'application/pdf' }), new File(['png'], 'front.webp', { type: 'image/webp' }), back);
      expect(page().imageError()).toBe('spec.pdf: Choose a PNG, JPG, or WEBP image.');
      expect(component.pickedImages().map((image) => image.file.name)).toEqual(['front.webp', 'back.png']);

      pickImages(component, back);
      expect(page().imageError()).toBe('back.png: This file is already selected.');
      fixture.detectChanges();
      const previewsShown = () => Array.from(
        root().querySelectorAll('.image-grid--picked img') as NodeListOf<HTMLImageElement>,
        (image) => image.getAttribute('src'),
      );
      expect(previewsShown()).toEqual(['blob:preview-1', 'blob:preview-2']);

      page().removePickedImage(component.pickedImages()[0].id);
      fixture.detectChanges();
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview-1');
      expect(previewsShown()).toEqual(['blob:preview-2']);
    });

    // CHANGED (new)
    it('allows at most 10 images per pick', () => {
      component.openAdd();
      flushVariantLookups(http);
      pickImages(component, ...Array.from({ length: 11 }, (_, index) => png(`image-${index + 1}.png`)));

      expect(component.pickedImages()).toHaveLength(10);
      expect(page().imageError()).toBe('image-11.png: You can add up to 10 images at a time.');
    });

    // CHANGED (new)
    it('uploads the images picked in Edit to the variant after its update', () => {
      openEditWithImages([]);
      pickImages(component, png('side.png'), png('top.png'));
      component.save();

      http.expectOne((req) => req.url.endsWith('/product_variant/update'))
        .flush({ status: 'SUCCESS', message: 'Product variant updated successfully' });
      const upload = http.expectOne((req) => req.url.endsWith('/product_variant/images/insert'));
      const body = upload.request.body as FormData;
      expect([body.get('PRODUCT_ID'), body.get('VARIANT_ID')]).toEqual(['4', '21']);
      expect((body.getAll('images') as File[]).map((file) => file.name)).toEqual(['side.png', 'top.png']);
      upload.flush({ status: 'SUCCESS', message: 'Images uploaded' });

      expect(toast.showSuccess).toHaveBeenCalledWith('Product variant updated successfully. 2 images uploaded.');
      expect(component.dialog()).toBeNull();
      fixture.detectChanges();
      http.expectOne((req) => req.url.endsWith('/product_variant/get')).flush({ status: 'SUCCESS', data: [] });
    });

    // CHANGED (new)
    it('keeps Edit open with the picked images when their upload fails after the update', () => {
      openEditWithImages([]);
      pickImages(component, png('side.png'));
      component.save();

      http.expectOne((req) => req.url.endsWith('/product_variant/update'))
        .flush({ status: 'SUCCESS', message: 'Product variant updated successfully' });
      http.expectOne((req) => req.url.endsWith('/product_variant/images/insert'))
        .flush({ message: 'Too many files' }, { status: 400, statusText: 'Bad Request' });

      expect(toast.showError).toHaveBeenCalledWith(
        'Product variant updated successfully. The new images could not be uploaded. Too many files. Try again.',
      );
      expect(component.dialog()).toBe('edit');
      expect(component.isSubmitting()).toBe(false);
      expect(component.pickedImages()).toHaveLength(1);
      flushSavedImages(http, 4, 21, []);
      fixture.detectChanges();
      http.expectOne((req) => req.url.endsWith('/product_variant/get')).flush({ status: 'SUCCESS', data: [] });
    });
  });

  it('displays the variants returned by the listing API', () => {
    expect(component.loadStatus()).toBe('success');
    expect(component.totalCount()).toBe(22);
    expect(component.variants()).toHaveLength(1);
    expect(fixture.nativeElement.textContent).toContain('variants');
    expect(Array.from(fixture.nativeElement.querySelectorAll('.pagination__nav button') as NodeListOf<HTMLButtonElement>)
      .map((button) => button.textContent?.trim())
      .filter(Boolean)).toEqual(['1', '2', '3', '4', '5']);
  });

  it('loads API-backed dropdown options and maps empty results without static options', () => {
    component.openAdd();
    expect(component.variantLookups().colours.status).toBe('loading');
    expect(component.variantLookups().sizes.status).toBe('loading');
    expect(component.variantLookups().materials.status).toBe('loading');

    for (const path of ['/colours/get', '/sizes/get', '/materials/get']) {
      const request = http.expectOne((req) => req.url.endsWith(path));
      expect(request.request.params.get('LIMIT')).toBe('10');
      expect(request.request.params.get('OFFSET')).toBe('0');
      request.flush({ status: 'SUCCESS', data: [] });
    }

    fixture.detectChanges();
    expect(component.variantLookups().colours).toMatchObject({ status: 'success', options: [] });
    expect(component.variantLookups().sizes).toMatchObject({ status: 'success', options: [] });
    expect(component.variantLookups().materials).toMatchObject({ status: 'success', options: [] });
    expect(fixture.nativeElement.textContent).toContain('No colours available');
    expect(fixture.nativeElement.textContent).toContain('No sizes available');
    expect(fixture.nativeElement.textContent).toContain('No materials available');
  });

  it('loads the API options, displays their names, and preserves existing edit values', () => {
    component.openAdd();
    flushVariantLookups(http);
    fixture.detectChanges();

    expect(component.variantLookups().colours.options).toEqual([{ id: '1', name: 'Black' }]);
    expect(component.variantLookups().sizes.options).toEqual([{ id: '2', name: 'Medium' }]);
    expect(component.variantLookups().materials.options).toEqual([{ id: '3', name: 'Leather' }]);
    expect(fixture.nativeElement.textContent).toContain('Black');
    expect(fixture.nativeElement.textContent).toContain('Medium');
    expect(fixture.nativeElement.textContent).toContain('Leather');

    component.close();
    component.openEdit(component.variants()[0]);
    fixture.detectChanges();
    expect(component.form()).toMatchObject({ size: 'M', color: 'Black', material: 'Plastic' });
    expect(fixture.nativeElement.textContent).toContain('Plastic');
  });

  // CHANGED (new): the product dropdown is the shared searchable select (its list scrolls inside the dialog).
  it('picks the Add Variant product from a searchable list', () => {
    catalog.loadPage.mockReturnValueOnce(of({
      items: [
        { id: '4', name: 'Lenovo 110', sellerId: 1 },
        { id: '7', name: 'Dell Inspiron 15', sellerId: 1 },
        { id: '9', name: 'Lenovo Tab M10', sellerId: 1 },
      ],
      hasNext: false,
    }));
    component.openAdd();
    flushVariantLookups(http);
    fixture.detectChanges();
    const trigger = fixture.nativeElement.querySelector('#variant-product') as HTMLButtonElement;
    const options = (): HTMLButtonElement[] =>
      Array.from(fixture.nativeElement.querySelectorAll('#variant-product-options [role="option"]'));

    expect(fixture.nativeElement.querySelector('select[name="productId"]')).toBeNull();
    expect(trigger.textContent?.trim()).toBe('Select product');
    trigger.click();
    fixture.detectChanges();
    expect(options().map((option) => option.textContent?.trim())).toEqual(['Lenovo 110', 'Dell Inspiron 15', 'Lenovo Tab M10']);

    const search = fixture.nativeElement.querySelector('.searchable-select__search') as HTMLInputElement;
    search.value = 'lenovo';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(options().map((option) => option.textContent?.trim())).toEqual(['Lenovo 110', 'Lenovo Tab M10']);

    options()[1].click();
    fixture.detectChanges();
    expect(component.form().productId).toBe('9');
    expect(trigger.textContent?.trim()).toBe('Lenovo Tab M10');
    expect(fixture.nativeElement.querySelector('#variant-product-options')).toBeNull();
  });

  it('shows lookup errors and retries a failed dropdown request', () => {
    component.openAdd();
    const colours = http.expectOne((req) => req.url.endsWith('/colours/get'));
    const sizes = http.expectOne((req) => req.url.endsWith('/sizes/get'));
    const materials = http.expectOne((req) => req.url.endsWith('/materials/get'));
    colours.flush({ status: 'FAILURE', message: 'Colours unavailable' });
    sizes.flush({ status: 'SUCCESS', data: [] });
    materials.flush({ status: 'SUCCESS', data: [] });
    fixture.detectChanges();

    expect(component.variantLookups().colours.status).toBe('error');
    expect(fixture.nativeElement.textContent).toContain('Colours unavailable');
    const retryButtons = fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>;
    const retry = Array.from(retryButtons)
      .find((button) => button.textContent?.includes('Retry colours')) as HTMLButtonElement;
    retry.click();

    const retryRequest = http.expectOne((req) => req.url.endsWith('/colours/get'));
    expect(retryRequest.request.params.get('COLOUR_ID')).toBe('-1');
    retryRequest.flush({
      status: 'SUCCESS',
      data: [{ COLOUR_ID: 1, COLOUR_NAME: 'Black' }],
    });
    fixture.detectChanges();
    expect(component.variantLookups().colours).toMatchObject({
      status: 'success',
      options: [{ id: '1', name: 'Black' }],
      error: null,
    });
  });

  it('opens the row menu and routes the selected record to its edit dialog', () => {
    const action = fixture.nativeElement.querySelector('.more') as HTMLButtonElement;
    action.click();
    fixture.detectChanges();

    const menu = fixture.nativeElement.querySelector('.action-menu') as HTMLElement;
    expect(menu).not.toBeNull();
    expect(menu.style.top).not.toBe('');
    expect(menu.style.right).not.toBe('');

    const edit = menu.querySelector('[role="menuitem"]') as HTMLButtonElement;
    edit.click();
    fixture.detectChanges();
    flushVariantLookups(http);
    fixture.detectChanges();
    expect(component.dialog()).toBe('edit');
    expect(component.selected()?.id).toBe('21');
    expect(fixture.nativeElement.querySelector('#variant-sku')).not.toBeNull();
    expect((fixture.nativeElement.querySelector('#variant-name') as HTMLInputElement).value)
      .toBe('Black - Regular');
    expect(fixture.nativeElement.querySelector('.action-menu')).toBeNull();
  });

  it('loads the next result page with the matching offset', () => {
    component.setPage(2);
    fixture.detectChanges();

    const request = http.expectOne((req) => req.url.endsWith('/product_variant/get'));
    expect(request.request.params.get('LIMIT')).toBe('5');
    expect(request.request.params.get('OFFSET')).toBe('5');
    request.flush({ status: 'SUCCESS', data: [], pagination: { totalRecords: 22 } });

    expect(component.page()).toBe(2);
  });

  // CHANGED (new): rows shaped like the product_variant/get sample response (COLOR / MATERIAL are IDs).
  it('shows COLOUR_NAME and MATERIAL_NAME, a dash for null names, and no Barcode column', () => {
    component.setPage(2);
    fixture.detectChanges();
    http.expectOne((req) => req.url.endsWith('/product_variant/get')).flush({
      status: 'SUCCESS',
      data: [
        {
          VARIANT_ID: 22, VARIANT_NAME: 'Black Leather', SKU: 'SKU00022', BARCODE: '8901234567890',
          COLOR: 1, COLOUR_NAME: 'Black', MATERIAL: 3, MATERIAL_NAME: 'Leather',
          PRICE: '2500.00', STOCK_QUANTITY: 5, PRODUCT_ID: 13, SELLER_ID: 44, STATUS: 'ACTIVE',
        },
        {
          VARIANT_ID: 23, VARIANT_NAME: 'Plain', SKU: 'SKU00023', BARCODE: null,
          COLOR: null, COLOUR_NAME: null, MATERIAL: null, MATERIAL_NAME: null,
          PRICE: '100.00', STOCK_QUANTITY: 1, PRODUCT_ID: 13, SELLER_ID: 44, STATUS: 'ACTIVE',
        },
      ],
      pagination: { totalRecords: 22 },
    });
    fixture.detectChanges();

    const table = fixture.nativeElement.querySelector('.variants-table table') as HTMLTableElement;
    const headers = Array.from(table.querySelectorAll('thead th')).map((cell) => cell.textContent?.trim());
    expect(headers).toEqual(['Variant Image', 'Variant Name', 'SKU / Product Code', 'Color', 'Material', 'Stock', 'Price', 'Action']);
    const rows = Array.from(table.querySelectorAll('tbody tr')).map((row) =>
      Array.from(row.querySelectorAll('td')).map((cell) => cell.textContent?.trim()),
    );
    expect(rows[0].slice(1, 5)).toEqual(['Black Leather', 'SKU00022', 'Black', 'Leather']);
    expect(rows[1].slice(1, 5)).toEqual(['Plain', 'SKU00023', '—', '—']);
    expect(table.textContent).not.toContain('8901234567890');
  });

  it('prefills the selected variant and sends its ID and edited values to the update API', () => {
    const selected = component.variants()[0];
    component.openEdit(selected);
    flushVariantLookups(http);
    fixture.detectChanges();

    expect(component.dialog()).toBe('edit');
    expect(fixture.nativeElement.querySelector('#variant-sku')).not.toBeNull();
    expect(component.form()).toMatchObject({
      name: selected.name,
      sku: selected.sku,
      barcode: selected.barcode,
      size: selected.size,
      color: selected.color,
      material: selected.material,
      weight: selected.weight,
      price: String(selected.price),
      stock: String(selected.stock),
      status: selected.status,
    });

    component.form.update((form) => ({
      ...form,
      name: 'Blue - Large',
      barcode: '',
      size: 'L',
      color: 'Blue',
      material: 'Cotton',
      weight: '0.4',
      price: '3200',
      stock: '80',
      status: 'INACTIVE',
    }));
    component.save();
    expect(component.isSubmitting()).toBe(true);
    component.save();
    const request = http.expectOne((req) => req.url.endsWith('/product_variant/update'));
    expect(request.request.method).toBe('PUT');
    // CHANGED: the API spec's update body: UPDATED_BY (not CREATED_BY), and VARIANT_IMAGE is the variant's saved image
    // (images are no longer sent here). Values no lookup option matches are still sent as text.
    expect(request.request.body).toEqual({
      VARIANT_ID: 21,
      PRODUCT_ID: 4,
      VARIANT_NAME: 'Blue - Large',
      BARCODE: null,
      SIZE: 'L',
      COLOR: 'Blue',
      MATERIAL: 'Cotton',
      WEIGHT: 0.4,
      PRICE: 3200,
      STOCK_QUANTITY: 80,
      VARIANT_IMAGE: 'black_leather.png',
      SELLER_ID: 1,
      SELLER_NAME: 'Arun Kumar',
      STATUS: 'INACTIVE',
      UPDATED_BY: 60,
    });
    request.flush({ status: 'SUCCESS', message: 'Product variant updated successfully' });
    expect(component.dialog()).toBeNull();
    expect(component.isSubmitting()).toBe(false);
    expect(toast.showSuccess).toHaveBeenCalledWith('Product variant updated successfully');
    fixture.detectChanges();
    http.expectOne((req) => req.url.endsWith('/product_variant/get')).flush({ status: 'SUCCESS', data: [] });
  });

  // CHANGED: the IDs go in SIZE / COLOR / MATERIAL, as the API spec's update body has them (was SIZE_ID / COLOR_ID /
  // MATERIAL_ID).
  it('sends dropdown IDs instead of size, color, and material strings when IDs are available', () => {
    component.openEdit(component.variants()[0]);
    flushVariantLookups(http);
    fixture.detectChanges();

    const dropdowns = [
      { selector: '#variant-size', id: '2' },
      { selector: '#variant-color', id: '1' },
      { selector: '#variant-material', id: '3' },
    ];
    for (const { selector, id } of dropdowns) {
      const dropdown = fixture.nativeElement.querySelector(selector) as HTMLSelectElement;
      dropdown.value = id;
      dropdown.dispatchEvent(new Event('change', { bubbles: true }));
    }

    component.save();
    const request = http.expectOne((req) => req.url.endsWith('/product_variant/update'));
    expect(request.request.body).toMatchObject({
      VARIANT_ID: 21,
      PRODUCT_ID: 4,
      SIZE: 2,
      COLOR: 1,
      MATERIAL: 3,
      SELLER_ID: 1,
      UPDATED_BY: 60,
    });
    for (const field of ['SIZE_ID', 'COLOR_ID', 'COLOUR_ID', 'MATERIAL_ID', 'CREATED_BY']) {
      expect(request.request.body).not.toHaveProperty(field);
    }
    request.flush({ status: 'SUCCESS', message: 'Product variant updated successfully' });
    fixture.detectChanges();
    http.expectOne((req) => req.url.endsWith('/product_variant/get')).flush({ status: 'SUCCESS', data: [] });
  });

  // CHANGED (new): product_variant/get sends SIZE / COLOR / MATERIAL as IDs.
  it('shows a variant\'s SIZE / COLOR / MATERIAL IDs as their names in Edit and sends the IDs back', () => {
    component.setPage(2);
    fixture.detectChanges();
    http.expectOne((req) => req.url.endsWith('/product_variant/get')).flush({
      status: 'SUCCESS',
      data: [{
        VARIANT_ID: 12, VARIANT_NAME: 'Lenovo Laptop', SKU: 'SKU00012', SIZE: 2, SIZE_NAME: 'Medium', COLOR: 1,
        COLOUR_NAME: 'Black', MATERIAL: 3, MATERIAL_NAME: 'Leather', PRICE: '65000.00', STOCK_QUANTITY: 10,
        VARIANT_IMAGE: null, PRODUCT_ID: 4, SELLER_ID: 3, SELLER_NAME: 'Lenovo Seller', STATUS: 'ACTIVE',
      }],
      pagination: { totalRecords: 22 },
    });
    flushImageReads(http);
    component.openEdit(component.variants()[0]);
    flushVariantLookups(http);
    flushSavedImages(http, 4, 12);
    fixture.detectChanges();

    for (const [selector, name] of [['#variant-size', 'Medium'], ['#variant-color', 'Black'], ['#variant-material', 'Leather']]) {
      const select = fixture.nativeElement.querySelector(selector) as HTMLSelectElement;
      expect(select.selectedOptions[0]?.textContent?.trim()).toBe(name);
      expect(Array.from(select.options, (option) => option.textContent?.trim())).not.toContain(selector === '#variant-size' ? '2' : selector === '#variant-color' ? '1' : '3');
    }
    component.save();
    const request = http.expectOne((req) => req.url.endsWith('/product_variant/update'));
    expect(request.request.body).toMatchObject({ VARIANT_ID: 12, SIZE: 2, COLOR: 1, MATERIAL: 3, VARIANT_IMAGE: null });
    request.flush({ status: 'SUCCESS', message: 'Product variant updated successfully' });
    fixture.detectChanges();
    http.expectOne((req) => req.url.endsWith('/product_variant/get')).flush({ status: 'SUCCESS', data: [] });
  });

  it('omits empty and placeholder size, color, and material values from edit payloads', () => {
    component.openEdit(component.variants()[0]);
    flushVariantLookups(http);
    component.form.update((form) => ({
      ...form,
      size: '—',
      sizeId: null,
      color: '-',
      colorId: null,
      material: '_',
      materialId: null,
    }));

    component.save();
    const request = http.expectOne((req) => req.url.endsWith('/product_variant/update'));
    for (const field of ['SIZE', 'SIZE_ID', 'COLOR', 'COLOR_ID', 'MATERIAL', 'MATERIAL_ID']) {
      expect(request.request.body).not.toHaveProperty(field);
    }
    request.flush({ status: 'SUCCESS', message: 'Product variant updated successfully' });
    fixture.detectChanges();
    http.expectOne((req) => req.url.endsWith('/product_variant/get')).flush({ status: 'SUCCESS', data: [] });
  });

  it('keeps the edit dialog open and reports a failed update without refreshing', () => {
    component.openEdit(component.variants()[0]);
    flushVariantLookups(http);
    component.save();

    http.expectOne((req) => req.url.endsWith('/product_variant/update')).flush({
      status: 'FAILURE',
      message: 'Variant could not be updated.',
    });

    expect(component.dialog()).toBe('edit');
    expect(component.isSubmitting()).toBe(false);
    expect(toast.showError).toHaveBeenCalledWith('Variant could not be updated.');
    http.expectNone((req) => req.url.endsWith('/product_variant/get'));
  });

  it('closes on cancel without changing the selected variant', () => {
    const selected = component.variants()[0];
    component.openEdit(selected);
    flushVariantLookups(http);
    component.form.update((form) => ({ ...form, name: 'Unsaved variant' }));
    component.close();

    expect(component.dialog()).toBeNull();
    http.expectNone((req) => req.url.endsWith('/product_variant/update'));
    http.expectNone((req) => req.url.endsWith('/product_variant/delete'));
  });

  it('shows the selected variant in the delete confirmation and closes without a request on cancel', () => {
    const selected = component.variants()[0];
    component.openDelete(selected);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain(`Are you sure you want to delete “${selected.name}”?`);
    expect(fixture.nativeElement.textContent).toContain(`SKU: ${selected.sku}`);
    expect(fixture.nativeElement.textContent).toContain(`Size: ${selected.size}`);
    const dialog = fixture.nativeElement.querySelector('.delete-dialog') as HTMLElement;
    dialog.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(component.dialog()).toBe('delete');
    const cancel = fixture.nativeElement.querySelector('.delete-dialog .dialog-actions app-button button') as HTMLButtonElement;
    cancel.click();

    expect(component.dialog()).toBeNull();
    http.expectNone((req) => req.url.endsWith('/product_variant/delete'));
  });

  it('closes the confirmation through the close icon and backdrop without deleting', () => {
    component.openDelete(component.variants()[0]);
    fixture.detectChanges();
    const close = fixture.nativeElement.querySelector('.delete-dialog .close') as HTMLButtonElement;
    close.click();
    expect(component.dialog()).toBeNull();
    http.expectNone((req) => req.url.endsWith('/product_variant/delete'));

    component.openDelete(component.variants()[0]);
    fixture.detectChanges();
    const backdrop = fixture.nativeElement.querySelector('app-dialog .dialog-backdrop') as HTMLElement;
    backdrop.click();
    expect(component.dialog()).toBeNull();
    http.expectNone((req) => req.url.endsWith('/product_variant/delete'));
  });

  it('deletes the selected variant using its product and variant IDs, then refreshes the listing', () => {
    const selected = component.variants()[0];
    component.openDelete(selected);
    component.confirmDelete();
    expect(component.isSubmitting()).toBe(true);
    component.confirmDelete();

    const request = http.expectOne((req) => req.url.endsWith('/product_variant/delete'));
    expect(request.request.method).toBe('DELETE');
    expect(request.request.body).toEqual({ PRODUCT_ID: 4, VARIANT_ID: 21 });
    request.flush({ status: 'SUCCESS', message: 'Product variant deleted successfully' });

    expect(component.dialog()).toBeNull();
    expect(component.isSubmitting()).toBe(false);
    expect(component.variants()).toEqual([]);
    expect(component.totalCount()).toBe(21);
    expect(toast.showSuccess).toHaveBeenCalledWith('Product variant deleted successfully');
    fixture.detectChanges();
    const refresh = http.expectOne((req) => req.url.endsWith('/product_variant/get'));
    expect(refresh.request.params.get('OFFSET')).toBe('0');
    refresh.flush({ status: 'SUCCESS', data: [] });
  });

  it('keeps delete confirmation open when the delete API fails', () => {
    component.openDelete(component.variants()[0]);
    component.confirmDelete();

    http.expectOne((req) => req.url.endsWith('/product_variant/delete')).flush({
      status: 'FAILURE',
      message: 'Variant is associated with an order.',
    });

    expect(component.dialog()).toBe('delete');
    expect(component.variants()).toHaveLength(1);
    expect(component.totalCount()).toBe(22);
    expect(toast.showError).toHaveBeenCalledWith('Variant is associated with an order.');
    http.expectNone((req) => req.url.endsWith('/product_variant/get'));
  });

  // CHANGED: the API spec's insert body (SIZE list, COLOR, MATERIAL, VARIANT_IMAGE null), then the images are uploaded
  // to the created VARIANT_ID, found among the product's variants (the insert answer names none).
  it('posts the selected product and variant values, uploads the images to the new variant, then refreshes and closes', () => {
    component.openAdd();
    flushVariantLookups(http);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#variant-sku')).toBeNull();
    expect(fixture.nativeElement.querySelector('#variant-size')).toBeNull();
    const sizeChip = Array.from(fixture.nativeElement.querySelectorAll('.size-chip') as NodeListOf<HTMLButtonElement>)
      .find((chip) => chip.textContent?.trim() === 'Medium') as HTMLButtonElement;
    sizeChip.click();
    fixture.detectChanges();
    expect(component.form().sizeIds).toEqual([2]);
    expect(sizeChip.getAttribute('aria-pressed')).toBe('true');
    const colorSelect = fixture.nativeElement.querySelector('#variant-color') as HTMLSelectElement;
    expect(Array.from(colorSelect.options).some((option) => option.value === '1' && option.textContent === 'Black')).toBe(true);
    colorSelect.value = '1';
    colorSelect.dispatchEvent(new Event('change', { bubbles: true }));
    expect(component.form().colorId).toBe(1);
    expect(typeof component.form().colorId).toBe('number');
    const materialSelect = fixture.nativeElement.querySelector('#variant-material') as HTMLSelectElement;
    expect(Array.from(materialSelect.options).some((option) => option.value === '3' && option.textContent === 'Leather')).toBe(true);
    materialSelect.value = '3';
    materialSelect.dispatchEvent(new Event('change', { bubbles: true }));
    expect(component.form().materialId).toBe(3);
    expect(typeof component.form().materialId).toBe('number');
    component.form.update((form) => ({
      ...form,
      productId: '4',
      name: ' Black Leather Medium ',
      color: 'Black',
      material: 'Leather',
      weight: '1.2',
      price: '2499',
      stock: '50',
    }));

    // Without an image the variant is not saved.
    component.save();
    expect(component.isSubmitting()).toBe(false);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Please complete all required fields and select at least one variant image.');
    http.expectNone((req) => req.url.endsWith('/product_variant/insert'));

    pickImages(component, png('black_leather.png'));
    component.save();
    expect(component.isSubmitting()).toBe(true);

    // The product's variants before the insert: an older variant of the same name and size must not get the images.
    flushProductVariants(http, 4, [{ VARIANT_ID: 30, VARIANT_NAME: 'Black Leather Medium', PRODUCT_ID: 4, SIZE: 2 }]);
    const request = http.expectOne((req) => req.url.endsWith('/product_variant/insert'));
    expect(request.request.method).toBe('POST');
    expect(request.request.body).not.toHaveProperty('SKU');
    expect(request.request.body).toEqual({
      VARIANT_NAME: 'Black Leather Medium',
      BARCODE: null,
      SIZE: [2],
      COLOR: 1,
      MATERIAL: 3,
      WEIGHT: 1.2,
      PRICE: 2499,
      STOCK_QUANTITY: 50,
      VARIANT_IMAGE: null,
      PRODUCT_ID: 4,
      SELLER_ID: 1,
      SELLER_NAME: 'Arun Kumar',
      CREATED_BY: 60,
    });

    component.save();
    http.expectNone((req) => req.url.endsWith('/product_variant/insert'));
    request.flush({
      status: 'SUCCESS',
      message: 'Product variant inserted successfully',
      data: { SUCCES: 'SUCCES' },
    });

    flushProductVariants(http, 4, [
      { VARIANT_ID: 30, VARIANT_NAME: 'Black Leather Medium', PRODUCT_ID: 4, SIZE: 2 },
      { VARIANT_ID: 40, VARIANT_NAME: 'Black Leather Medium', PRODUCT_ID: 4, SIZE: 2 },
    ]);
    const upload = http.expectOne((req) => req.url.endsWith('/product_variant/images/insert'));
    expect(upload.request.method).toBe('POST');
    const body = upload.request.body as FormData;
    expect([body.get('PRODUCT_ID'), body.get('VARIANT_ID')]).toEqual(['4', '40']);
    expect((body.getAll('images') as File[]).map((file) => file.name)).toEqual(['black_leather.png']);
    expect(component.isSubmitting()).toBe(true);
    upload.flush({ status: 'SUCCESS', message: 'Variant images uploaded successfully' });

    expect(component.isSubmitting()).toBe(false);
    expect(component.dialog()).toBeNull();
    expect(toast.showSuccess).toHaveBeenCalledWith('Product variant inserted successfully. 1 image uploaded.');
    fixture.detectChanges();
    const refresh = http.expectOne((req) => req.url.endsWith('/product_variant/get'));
    expect(refresh.request.params.get('OFFSET')).toBe('0');
    refresh.flush({ status: 'SUCCESS', data: [] });
  });

  // CHANGED (new): several sizes make one variant record each; every record gets the picked images.
  describe('Add Variant with several sizes', () => {
    function flushSizes(): void {
      http.expectOne((req) => req.url.endsWith('/colours/get')).flush({ status: 'SUCCESS', data: [] });
      http.expectOne((req) => req.url.endsWith('/sizes/get')).flush({
        status: 'SUCCESS',
        data: [{ SIZE_ID: 1, SIZE_NAME: 'XS' }, { SIZE_ID: 2, SIZE_NAME: 'S' }, { SIZE_ID: 3, SIZE_NAME: 'M' }, { SIZE_ID: 4, SIZE_NAME: 'L' }],
      });
      http.expectOne((req) => req.url.endsWith('/materials/get')).flush({ status: 'SUCCESS', data: [] });
      fixture.detectChanges();
    }
    function chip(name: string): HTMLButtonElement {
      return Array.from(fixture.nativeElement.querySelectorAll('.size-chip') as NodeListOf<HTMLButtonElement>)
        .find((button) => button.textContent?.trim() === name) as HTMLButtonElement;
    }
    function fillAndSave(sizes: string[], files: File[]): void {
      component.openAdd();
      flushSizes();
      for (const size of sizes) chip(size).click();
      fixture.detectChanges();
      component.form.update((form) => ({ ...form, productId: '4', name: 'Lenovo Laptop', price: '65000', stock: '10', weight: '1.50' }));
      pickImages(component, ...files);
      component.save();
      flushProductVariants(http, 4, [{ VARIANT_ID: 11, VARIANT_NAME: 'Lenovo Laptop', PRODUCT_ID: 4, SIZE: 1 }]);
    }
    const uploads = () => http.match((req) => req.url.endsWith('/product_variant/images/insert'));

    it('sends every size in SIZE and uploads the images to each created VARIANT_ID, one after another', () => {
      fillAndSave(['M', 'XS', 'S'], [png('front.png'), png('back.png')]);
      expect(fixture.nativeElement.textContent).toContain('One variant is created for each of the 3 sizes');

      const insert = http.expectOne((req) => req.url.endsWith('/product_variant/insert'));
      // In the size list's order, whatever order they were clicked in.
      expect(insert.request.body).toMatchObject({ VARIANT_NAME: 'Lenovo Laptop', SIZE: [1, 2, 3], VARIANT_IMAGE: null, WEIGHT: 1.5 });
      insert.flush({ status: 'SUCCESS', message: 'Product variant inserted successfully', data: { SUCCES: 'SUCCES' } });

      flushProductVariants(http, 4, [
        { VARIANT_ID: 11, VARIANT_NAME: 'Lenovo Laptop', PRODUCT_ID: 4, SIZE: 1 },
        { VARIANT_ID: 15, VARIANT_NAME: 'Lenovo Laptop', PRODUCT_ID: 4, SIZE: 1 },
        { VARIANT_ID: 16, VARIANT_NAME: 'Lenovo Laptop', PRODUCT_ID: 4, SIZE: 2 },
        { VARIANT_ID: 17, VARIANT_NAME: 'Lenovo Laptop', PRODUCT_ID: 4, SIZE: 3 },
      ]);
      const sent: string[] = [];
      for (let index = 0; index < 3; index++) {
        const open = uploads();
        expect(open).toHaveLength(1);
        const body = open[0].request.body as FormData;
        sent.push(String(body.get('VARIANT_ID')));
        expect((body.getAll('images') as File[]).map((file) => file.name)).toEqual(['front.png', 'back.png']);
        fixture.detectChanges();
        if (index === 0) expect(fixture.nativeElement.textContent).toContain('Uploading images (1 of 3)…');
        open[0].flush({ status: 'SUCCESS' });
      }

      expect(sent).toEqual(['15', '16', '17']);
      expect(toast.showSuccess).toHaveBeenCalledWith(
        'Product variant inserted successfully. 2 images uploaded to each of its 3 sizes.',
      );
      expect(component.dialog()).toBeNull();
      fixture.detectChanges();
      http.expectOne((req) => req.url.endsWith('/product_variant/get')).flush({ status: 'SUCCESS', data: [] });
    });

    it('uses the VARIANT_IDs the insert answer reports, without reading the variants again', () => {
      fillAndSave(['XS', 'S'], [png('front.png')]);
      http.expectOne((req) => req.url.endsWith('/product_variant/insert')).flush({
        status: 'SUCCESS', message: 'Product variant inserted successfully',
        data: [{ VARIANT_ID: 21, SIZE: 1 }, { VARIANT_ID: 22, SIZE: 2 }],
      });

      http.expectNone((req) => req.url.endsWith('/product_variant/get'));
      for (const id of ['21', '22']) {
        const open = uploads();
        expect((open[0].request.body as FormData).get('VARIANT_ID')).toBe(id);
        open[0].flush({ status: 'SUCCESS' });
      }
      fixture.detectChanges();
      http.expectOne((req) => req.url.endsWith('/product_variant/get')).flush({ status: 'SUCCESS', data: [] });
    });

    it('closes after the insert even when some uploads fail, and says which part is missing', () => {
      fillAndSave(['XS', 'S'], [png('front.png')]);
      http.expectOne((req) => req.url.endsWith('/product_variant/insert'))
        .flush({ status: 'SUCCESS', message: 'Product variant inserted successfully' });
      flushProductVariants(http, 4, [
        { VARIANT_ID: 15, VARIANT_NAME: 'Lenovo Laptop', PRODUCT_ID: 4, SIZE: 1 },
        { VARIANT_ID: 16, VARIANT_NAME: 'Lenovo Laptop', PRODUCT_ID: 4, SIZE: 2 },
      ]);
      uploads()[0].flush({ message: 'S3 unavailable' }, { status: 502, statusText: 'Bad Gateway' });
      uploads()[0].flush({ status: 'SUCCESS' });

      expect(toast.showError).toHaveBeenCalledWith(
        'Product variant inserted successfully. Its images could not be uploaded for 1 of its 2 sizes. S3 unavailable. Add them from the variant\'s Edit.',
      );
      // Never kept open: saving again would add the variant twice.
      expect(component.dialog()).toBeNull();
      fixture.detectChanges();
      http.expectOne((req) => req.url.endsWith('/product_variant/get')).flush({ status: 'SUCCESS', data: [] });
    });

    it('uploads nothing when the created variant cannot be found, and says so', () => {
      fillAndSave(['XS'], [png('front.png')]);
      http.expectOne((req) => req.url.endsWith('/product_variant/insert'))
        .flush({ status: 'SUCCESS', message: 'Product variant inserted successfully' });
      flushProductVariants(http, 4, [{ VARIANT_ID: 11, VARIANT_NAME: 'Lenovo Laptop', PRODUCT_ID: 4, SIZE: 1 }]);

      expect(uploads()).toHaveLength(0);
      expect(toast.showError).toHaveBeenCalledWith(
        'Product variant inserted successfully. Its images could not be uploaded. The new variant record could not be found. Add them from the variant\'s Edit.',
      );
      expect(component.dialog()).toBeNull();
      fixture.detectChanges();
      http.expectOne((req) => req.url.endsWith('/product_variant/get')).flush({ status: 'SUCCESS', data: [] });
    });
  });

  it('omits size, color, and material when none are selected for Add Variant', () => {
    component.openAdd();
    flushVariantLookups(http);
    component.form.set({
      productId: '4',
      name: 'Black Leather',
      sku: 'SKU-LEATHER',
      barcode: '',
      size: '—',
      sizeId: null,
      sizeIds: [],
      color: '-',
      colorId: null,
      material: '_',
      materialId: null,
      weight: '',
      price: '40000',
      stock: '34',
      status: 'ACTIVE',
    });
    pickImages(component, png('variant.png'));

    component.save();
    flushProductVariants(http, 4, []);
    const request = http.expectOne((req) => req.url.endsWith('/product_variant/insert'));
    for (const field of ['SIZE_ID', 'COLOUR_ID', 'MATERIAL_ID', 'SIZE', 'COLOR', 'MATERIAL']) {
      expect(request.request.body).not.toHaveProperty(field);
    }
    request.flush({
      status: 'SUCCESS',
      message: 'Product variant inserted successfully',
      data: { SUCCES: 'SUCCES' },
    });
    // A size-less insert makes one record without a size.
    flushProductVariants(http, 4, [{ VARIANT_ID: 41, VARIANT_NAME: 'Black Leather', PRODUCT_ID: 4, SIZE: null }]);
    const upload = http.expectOne((req) => req.url.endsWith('/product_variant/images/insert'));
    expect((upload.request.body as FormData).get('VARIANT_ID')).toBe('41');
    upload.flush({ status: 'SUCCESS' });
    fixture.detectChanges();
    http.expectOne((req) => req.url.endsWith('/product_variant/get')).flush({ status: 'SUCCESS', data: [] });
  });

  it('reports an API error and keeps the Add Variant dialog open', () => {
    component.openAdd();
    flushVariantLookups(http);
    component.form.set({
      productId: '4',
      name: 'Black Leather Medium',
      sku: 'SKU-LEATHER-M',
      barcode: '',
      size: '',
      sizeId: null,
      sizeIds: [2],
      color: 'Black',
      colorId: 1,
      material: 'Leather',
      materialId: 3,
      weight: '1.2',
      price: '2499',
      stock: '50',
      status: 'ACTIVE',
    });
    pickImages(component, png('black_leather.png'));
    component.save();

    flushProductVariants(http, 4, []);
    http.expectOne((req) => req.url.endsWith('/product_variant/insert')).flush({
      status: 'FAILURE',
      message: 'Product variant already exists.',
    });

    expect(toast.showError).toHaveBeenCalledWith('Product variant already exists.');
    expect(component.dialog()).toBe('add');
    expect(component.isSubmitting()).toBe(false);
    expect(component.pickedImages()).toHaveLength(1);
    http.expectNone((req) => req.url.endsWith('/product_variant/get'));
    http.expectNone((req) => req.url.endsWith('/product_variant/images/insert'));
  });

  // CHANGED: a failed read of the product's variants does not stop the insert.
  it('uses the configured seller identity without an authenticated session', () => {
    component.openAdd();
    flushVariantLookups(http);
    component.form.set({
      productId: '4',
      name: 'Black Leather Medium',
      sku: 'SKU-LEATHER-M',
      barcode: '',
      size: '',
      sizeId: null,
      sizeIds: [2],
      color: 'Black',
      colorId: 1,
      material: 'Leather',
      materialId: 3,
      weight: '1.2',
      price: '2499',
      stock: '50',
      status: 'ACTIVE',
    });
    pickImages(component, png('black_leather.png'));

    component.save();

    http.expectOne((req) => req.url.endsWith('/product_variant/get') && req.params.get('PRODUCT_ID') === '4')
      .flush('', { status: 503, statusText: 'Unavailable' });
    const request = http.expectOne((req) => req.url.endsWith('/product_variant/insert'));
    expect(request.request.body).toMatchObject({
      PRODUCT_ID: 4,
      SELLER_ID: 1,
      SELLER_NAME: 'Arun Kumar',
      CREATED_BY: 60,
    });
    request.flush({
      status: 'SUCCESS',
      message: 'Product variant inserted successfully',
      data: { SUCCES: 'SUCCES' },
    });
    flushProductVariants(http, 4, [{ VARIANT_ID: 42, VARIANT_NAME: 'Black Leather Medium', PRODUCT_ID: 4, SIZE: 2 }]);
    http.expectOne((req) => req.url.endsWith('/product_variant/images/insert')).flush({ status: 'SUCCESS' });
    expect(toast.showError).not.toHaveBeenCalled();
    fixture.detectChanges();
    http.expectOne((req) => req.url.endsWith('/product_variant/get')).flush({ status: 'SUCCESS', data: [] });
  });
});

// CHANGED (new): the listing request depends on the signed-in role.
describe('ProductVariants listing by role', () => {
  let fixture: ComponentFixture<ProductVariants>;
  let http: HttpTestingController;
  let getCurrentSellerId: Mock<() => Observable<number>>;

  /**
   * Renders the page for a session of `userType` whose access token carries `sellerId` (if any).
   * The real ProductCatalogService is used, so the Add Variant product requests can be checked.
   * `recordSellerId` is the SELLER_ID of the seller's record (getCurrentSellerId).
   */
  async function render(userType: string, sellerId?: number, recordSellerId = 31): Promise<void> {
    getCurrentSellerId = vi.fn(() => of(recordSellerId));
    await TestBed.configureTestingModule({
      imports: [ProductVariants],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { userId: () => 60, user: () => ({ userType }), sellerId: () => sellerId } },
        {
          provide: SellerOnboardingService,
          // Like the real service: the given default for an Admin, the seller's record for a Seller.
          useValue: {
            getSellerIdForCurrentUser: (id: number) => (userType === 'SELLER' ? getCurrentSellerId() : of(id)),
            getCurrentSellerId,
          },
        },
        { provide: ToastService, useValue: { showError: vi.fn(), showSuccess: vi.fn() } },
        { provide: S3ImageService, useValue: s3ImagesMock() },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(ProductVariants);
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  }

  /** A listing row like the API sends it. */
  function variantRow(id: number, sellerId: number): Record<string, unknown> {
    return {
      VARIANT_ID: id, VARIANT_NAME: `Variant ${id}`, SKU: `SKU000${id}`, PRICE: '6000.00', STOCK_QUANTITY: 5,
      VARIANT_IMAGE: null, PRODUCT_ID: 16, SELLER_ID: sellerId, SELLER_NAME: 'Arun Kumar', STATUS: 'ACTIVE',
    };
  }

  // CHANGED: rows without a VARIANT_IMAGE ask product_variant/images/get for their first image (answered here).
  afterEach(() => {
    flushImageReads(http);
    http.verify();
  });

  it('keeps the Admin request unchanged: LIMIT=5 with no product, variant or seller filter', async () => {
    await render('ADMIN');
    const request = http.expectOne((req) => req.url.endsWith('/product_variant/get'));
    expect(request.request.urlWithParams).toBe('/api/product_variant/get?LIMIT=5&OFFSET=0');
    request.flush({ status: 'SUCCESS', data: [variantRow(1, 24), variantRow(2, 49)] });
    fixture.detectChanges();

    expect(getCurrentSellerId).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Variant 1');
    expect(fixture.nativeElement.textContent).toContain('Variant 2');
  });

  it('sends the Seller request with the session SELLER_ID and LIMIT=10, and pages by 10', async () => {
    await render('SELLER', 24);
    const request = http.expectOne((req) => req.url.endsWith('/product_variant/get'));
    expect(request.request.urlWithParams).toBe(
      '/api/product_variant/get?PRODUCT_ID=-1&VARIANT_ID=-1&SELLER_ID=24&LIMIT=10&OFFSET=0',
    );
    request.flush({ status: 'SUCCESS', data: [variantRow(25, 24)], pagination: { totalRecords: 15 } });
    fixture.detectChanges();
    expect(getCurrentSellerId).not.toHaveBeenCalled();

    (fixture.componentInstance as unknown as { setPage(page: number): void }).setPage(2);
    fixture.detectChanges();
    http.expectOne('/api/product_variant/get?PRODUCT_ID=-1&VARIANT_ID=-1&SELLER_ID=24&LIMIT=10&OFFSET=10')
      .flush({ status: 'SUCCESS', data: [], pagination: { totalRecords: 15 } });
  });

  it('never shows another seller\'s variant to a Seller', async () => {
    await render('SELLER', 24);
    http.expectOne((req) => req.url.endsWith('/product_variant/get'))
      .flush({ status: 'SUCCESS', data: [variantRow(25, 24), variantRow(26, 49)] });
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Variant 25');
    expect(fixture.nativeElement.textContent).not.toContain('Variant 26');
  });

  it('resolves the SELLER_ID from the seller record when the session token has none', async () => {
    await render('SELLER');
    expect(getCurrentSellerId).toHaveBeenCalledTimes(1);
    http.expectOne('/api/product_variant/get?PRODUCT_ID=-1&VARIANT_ID=-1&SELLER_ID=31&LIMIT=10&OFFSET=0')
      .flush({ status: 'SUCCESS', data: [] });
  });

  // CHANGED (new): the Add Variant product dropdown for each role.
  describe('Add Variant product dropdown', () => {
    interface DropdownHarness {
      openAdd(): void;
      save(): void;
      productOptions(): { label: string; value: string }[];
      productPlaceholder(): string;
      form: WritableSignal<VariantForm>;
    }
    const page = (): DropdownHarness => fixture.componentInstance as unknown as DropdownHarness;
    // CHANGED: the Seller's dropdown request also sends STATUS=ACTIVE.
    const SELLER_PRODUCTS_URL =
      '/api/products/get?PRODUCT_ID=-1&CATEGORY_ID=-1&BRAND_ID=-1&SELLER_ID=24&STATUS=ACTIVE&LIMIT=100&OFFSET=0';

    /** A products/get row (the API sends one per product variant). */
    function productRow(id: number, name: string, sellerId: number, status = 'ACTIVE'): Record<string, unknown> {
      return { PRODUCT_ID: id, PRODUCT_NAME: name, SELLING_PRICE: '100.00', SELLER_ID: sellerId, IS_ACTIVE: status };
    }

    async function openSellerDropdown(): Promise<void> {
      await render('SELLER', 24, 24);
      http.expectOne((req) => req.url.endsWith('/product_variant/get')).flush({ status: 'SUCCESS', data: [] });
      fixture.detectChanges();
      page().openAdd();
      fixture.detectChanges();
      flushVariantLookups(http);
    }

    // CHANGED: only active products (STATUS=ACTIVE); an inactive row the API still returns is not listed either.
    it('lists only the logged-in Seller\'s active products, once each, from the products API with their SELLER_ID', async () => {
      await openSellerDropdown();
      expect(page().productPlaceholder()).toBe('Loading products…');

      http.expectOne(SELLER_PRODUCTS_URL).flush({
        status: 'SUCCESS',
        data: [
          productRow(16, 'Head Set', 24), productRow(16, 'Head Set', 24),
          productRow(17, 'Dell Inspiron 15', 24), productRow(18, 'Other seller product', 49),
          productRow(19, 'Retired product', 24, 'INACTIVE'),
        ],
      });
      fixture.detectChanges();

      expect(page().productOptions()).toEqual([
        { label: 'Head Set', value: '16' },
        { label: 'Dell Inspiron 15', value: '17' },
      ]);
      expect(page().productPlaceholder()).toBe('Select product');
    });

    it('creates the variant with the selected product\'s PRODUCT_ID and the Seller\'s SELLER_ID', async () => {
      await openSellerDropdown();
      http.expectOne(SELLER_PRODUCTS_URL).flush({ status: 'SUCCESS', data: [productRow(17, 'Dell Inspiron 15', 24)] });
      fixture.detectChanges();

      page().form.update((form) => ({ ...form, productId: '17', name: 'Silver - 8GB', price: '45000', stock: '5' }));
      pickImages(page(), png('silver.png'));
      page().save();

      flushProductVariants(http, 17, []);
      const insert = http.expectOne((req) => req.url.endsWith('/product_variant/insert'));
      expect(insert.request.body).toMatchObject({ PRODUCT_ID: 17, SELLER_ID: 24, VARIANT_NAME: 'Silver - 8GB' });
      insert.flush({ status: 'SUCCESS', message: 'Product variant inserted successfully' });
      flushProductVariants(http, 17, [variantRow(50, 24)].map((row) => ({ ...row, PRODUCT_ID: 17, VARIANT_NAME: 'Silver - 8GB' })));
      const upload = http.expectOne((req) => req.url.endsWith('/product_variant/images/insert'));
      expect([(upload.request.body as FormData).get('PRODUCT_ID'), (upload.request.body as FormData).get('VARIANT_ID')]).toEqual(['17', '50']);
      upload.flush({ status: 'SUCCESS' });
      fixture.detectChanges();
      http.expectOne('/api/product_variant/get?PRODUCT_ID=-1&VARIANT_ID=-1&SELLER_ID=24&LIMIT=10&OFFSET=0')
        .flush({ status: 'SUCCESS', data: [] });
    });

    it('shows the empty state, and the API error with a retry, for the Seller\'s products', async () => {
      await openSellerDropdown();
      http.expectOne(SELLER_PRODUCTS_URL).flush({ message: 'Products are unavailable.' }, { status: 500, statusText: 'Server Error' });
      fixture.detectChanges();
      const alert = fixture.nativeElement.querySelector('.variant-dialog [role="alert"]') as HTMLElement;
      expect(alert.textContent).toContain('Products are unavailable.');

      (alert.querySelector('app-button button') as HTMLButtonElement).click();
      fixture.detectChanges();
      http.expectOne(SELLER_PRODUCTS_URL).flush({ status: 'SUCCESS', data: [] });
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('No products are available for variants.');
      expect(page().productPlaceholder()).toBe('No products available');
    });

    it('keeps the Admin product request unchanged', async () => {
      await render('ADMIN');
      http.expectOne((req) => req.url.endsWith('/product_variant/get')).flush({ status: 'SUCCESS', data: [] });
      fixture.detectChanges();
      page().openAdd();
      flushVariantLookups(http);

      http.expectOne('/api/products/get?PRODUCT_ID=-1&LIMIT=100&OFFSET=0')
        .flush({ status: 'SUCCESS', data: [productRow(16, 'Head Set', 24), productRow(18, 'Other seller product', 49)] });
      fixture.detectChanges();
      expect(page().productOptions().map((option) => option.value)).toEqual(['16', '18']);
      expect(getCurrentSellerId).not.toHaveBeenCalled();
    });
  });

  it('sends no listing request for a Seller without a seller account', async () => {
    await TestBed.configureTestingModule({
      imports: [ProductVariants],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { userId: () => 60, user: () => ({ userType: 'SELLER' }), sellerId: () => undefined } },
        { provide: ProductCatalogService, useValue: { loadPage: vi.fn(), getErrorMessage: vi.fn() } },
        {
          provide: SellerOnboardingService,
          useValue: {
            getSellerIdForCurrentUser: (id: number) => of(id),
            getCurrentSellerId: () => throwError(() => new Error('The authenticated user does not have a valid seller account.')),
          },
        },
        { provide: ToastService, useValue: { showError: vi.fn(), showSuccess: vi.fn() } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(ProductVariants);
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();

    http.expectNone((req) => req.url.endsWith('/product_variant/get'));
    expect(fixture.nativeElement.textContent).toContain('The authenticated user does not have a valid seller account.');
  });
});
