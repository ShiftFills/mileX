import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '@core/services/auth.service';
import { ProductVariant, ProductVariantInsertResult, ProductVariantService, VariantImage } from './product-variant.service';

/** One row of product_variant/get, shaped like the sample response; `overrides` change single fields. */
function variantRow(id: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    VARIANT_ID: id,
    VARIANT_NAME: `Variant ${id}`,
    SKU: `SKU000${id}`,
    BARCODE: null,
    SIZE: null,
    SIZE_NAME: null,
    COLOR: null,
    COLOUR_NAME: null,
    MATERIAL: null,
    MATERIAL_NAME: null,
    WEIGHT: null,
    PRICE: '40000.00',
    STOCK_QUANTITY: 5,
    VARIANT_IMAGE: null,
    PRODUCT_ID: 13,
    SELLER_ID: 44,
    SELLER_NAME: 'Arun Kumar',
    STATUS: 'ACTIVE',
    CREATED_BY: 73,
    UPDATED_BY: null,
    CREATED_AT: '2026-11-16T06:48:45.000Z',
    UPDATED_AT: '2026-11-16T06:48:45.000Z',
    ...overrides,
  };
}

function success(data: Record<string, unknown>[]) {
  return { status: 'SUCCESS', message: 'Product variant details fetched successfully', data };
}

function variantUrl(productId: number, offset: number): string {
  return `/api/product_variant/get?PRODUCT_ID=${productId}&VARIANT_ID=-1&LIMIT=10&OFFSET=${offset}`;
}

// CHANGED (new): tests for loadProductVariants (storefront Product View) and the new *_NAME fields.
describe('ProductVariantService.loadProductVariants', () => {
  let service: ProductVariantService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(ProductVariantService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('requests the product\'s variants with VARIANT_ID=-1, LIMIT=10, OFFSET=0 and maps the sample response', () => {
    let variants: ProductVariant[] | undefined;
    service.loadProductVariants(13).subscribe((result) => (variants = result));

    const request = http.expectOne(variantUrl(13, 0));
    expect(request.request.method).toBe('GET');
    request.flush(success([
      variantRow(21, {
        VARIANT_NAME: 'Black Leather dongle',
        SKU: 'SKU00021',
        STOCK_QUANTITY: 0,
        VARIANT_IMAGE: 'Screenshot 2026-10-21 151737.png',
      }),
    ]));

    expect(variants).toHaveLength(1);
    expect(variants?.[0]).toMatchObject({
      id: '21',
      productId: 13,
      name: 'Black Leather dongle',
      sku: 'SKU00021',
      price: 40000,
      stock: 0,
      status: 'ACTIVE',
      sellerId: 44,
      sellerName: 'Arun Kumar',
      // Nulls become empty strings, so the page can hide them.
      barcode: '',
      weight: '',
      sizeName: '',
      colorName: '',
      materialName: '',
      sizeId: null,
      // The shared reader is unchanged: the file name stays as sent (the page builds the URL).
      imagePath: 'Screenshot 2026-10-21 151737.png',
    });
  });

  it('reads SIZE_NAME, COLOUR_NAME and MATERIAL_NAME as display names and keeps SIZE / COLOR / MATERIAL as before', () => {
    let variants: ProductVariant[] | undefined;
    service.loadProductVariants(13).subscribe((result) => (variants = result));

    http.expectOne(variantUrl(13, 0)).flush(success([
      variantRow(22, {
        SIZE: 2, SIZE_NAME: 'Medium',
        COLOR: 1, COLOUR_NAME: 'Black',
        MATERIAL: 3, MATERIAL_NAME: 'Leather',
        WEIGHT: '0.25',
      }),
    ]));

    expect(variants?.[0]).toMatchObject({
      sizeName: 'Medium',
      colorName: 'Black',
      materialName: 'Leather',
      size: '2',
      color: '1',
      material: '3',
      weight: '0.25',
      sizeId: 2,
    });
  });

  // CHANGED (new): the size ID shopping_cart/insert sends as SIZE.
  it('reads the size ID from SIZE_ID, else a whole-number SIZE, and none from a size sent as text', () => {
    let variants: ProductVariant[] | undefined;
    service.loadProductVariants(13).subscribe((result) => (variants = result));

    http.expectOne(variantUrl(13, 0)).flush(success([
      variantRow(31, { SIZE_ID: 4, SIZE: 'L', SIZE_NAME: 'L' }),
      variantRow(32, { SIZE: '3', SIZE_NAME: 'S' }),
      variantRow(33, { SIZE: 'M' }),
      variantRow(34, { SIZE: 0 }),
      variantRow(35),
    ]));

    expect(variants?.map(({ sizeId }) => sizeId)).toEqual([4, 3, null, null, null]);
  });

  it('returns every status, so the caller decides which variants to show', () => {
    let variants: ProductVariant[] | undefined;
    service.loadProductVariants(13).subscribe((result) => (variants = result));

    http.expectOne(variantUrl(13, 0)).flush(success([
      variantRow(21),
      variantRow(22, { STATUS: 'INACTIVE' }),
    ]));

    expect(variants?.map(({ id, status }) => [id, status])).toEqual([['21', 'ACTIVE'], ['22', 'INACTIVE']]);
  });

  it('returns an empty list for a product without variants, with no further requests', () => {
    let variants: ProductVariant[] | undefined;
    service.loadProductVariants(13).subscribe((result) => (variants = result));

    http.expectOne(variantUrl(13, 0)).flush(success([]));

    expect(variants).toEqual([]);
  });

  it('requests the next 10 while a page comes back full and combines the pages', () => {
    let variants: ProductVariant[] | undefined;
    service.loadProductVariants(13).subscribe((result) => (variants = result));

    http.expectOne(variantUrl(13, 0)).flush(success(
      Array.from({ length: 10 }, (_, index) => variantRow(index + 1)),
    ));
    http.expectOne(variantUrl(13, 10)).flush(success([variantRow(11), variantRow(12), variantRow(13)]));

    expect(variants?.map(({ id }) => id)).toEqual(
      Array.from({ length: 13 }, (_, index) => String(index + 1)),
    );
  });

  it('stops when a page brings no new variants (an API that ignores OFFSET)', () => {
    const firstPage = Array.from({ length: 10 }, (_, index) => variantRow(index + 1));
    let variants: ProductVariant[] | undefined;
    service.loadProductVariants(13).subscribe((result) => (variants = result));

    http.expectOne(variantUrl(13, 0)).flush(success(firstPage));
    http.expectOne(variantUrl(13, 10)).flush(success(firstPage));

    expect(variants).toHaveLength(10);
    http.expectNone(variantUrl(13, 20));
  });

  it('stops after 20 pages', () => {
    let variants: ProductVariant[] | undefined;
    service.loadProductVariants(13).subscribe((result) => (variants = result));

    for (let page = 0; page < 20; page += 1) {
      http.expectOne(variantUrl(13, page * 10)).flush(success(
        Array.from({ length: 10 }, (_, index) => variantRow(page * 10 + index + 1)),
      ));
    }

    expect(variants).toHaveLength(200);
    http.expectNone(variantUrl(13, 200));
  });

  it('reports an API failure with its message', () => {
    let failure: unknown;
    service.loadProductVariants(13).subscribe({ error: (error: unknown) => (failure = error) });

    http.expectOne(variantUrl(13, 0)).flush({ status: 'FAILURE', message: 'Variants are unavailable' });

    expect(failure).toEqual(new Error('Variants are unavailable'));
  });

  it('returns an error for an invalid product ID without making a request', () => {
    const errors: unknown[] = [];
    for (const productId of [0, -1, 1.5, Number.NaN]) {
      service.loadProductVariants(productId).subscribe({ error: (error: unknown) => errors.push(error) });
    }

    expect(errors).toEqual(Array(4).fill(new RangeError('Product ID must be a positive safe integer.')));
    http.expectNone((request) => request.url.endsWith('/product_variant/get'));
  });
});

// CHANGED (new): several images per variant (product_variant/images/*) and the insert's created VARIANT_IDs.
describe('ProductVariantService variant writes and images', () => {
  let service: ProductVariantService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { userId: () => 60 } },
      ],
    });
    service = TestBed.inject(ProductVariantService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  const insertBody = {
    VARIANT_NAME: 'Lenovo Laptop', BARCODE: null, SIZE: [1, 2], COLOR: 1, MATERIAL: 1, WEIGHT: 1.5, PRICE: 65000,
    STOCK_QUANTITY: 10, VARIANT_IMAGE: null, PRODUCT_ID: 4, SELLER_ID: 3, SELLER_NAME: 'Lenovo Seller',
  };

  it('posts the insert with CREATED_BY and reports no VARIANT_ID for the { SUCCES } answer', () => {
    let result: ProductVariantInsertResult | undefined;
    service.insertVariant(insertBody).subscribe((value) => (result = value));

    const request = http.expectOne('/api/product_variant/insert');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ ...insertBody, CREATED_BY: 60 });
    request.flush({ status: 'SUCCESS', message: 'Product variant inserted successfully', data: { SUCCES: 'SUCCES' } });

    expect(result).toEqual({ message: 'Product variant inserted successfully', variantIds: [] });
  });

  it('reads the created VARIANT_IDs when the insert answer reports them', () => {
    const answers: Record<string, unknown>[] = [
      { status: 'SUCCESS', data: [{ VARIANT_ID: 11, SIZE: 1 }, { VARIANT_ID: '12', SIZE: 2 }] },
      { status: 'SUCCESS', data: { VARIANT_IDS: [11, 12] } },
      { status: 'SUCCESS', data: { variants: [{ VARIANT_ID: 11 }, { VARIANT_ID: 12 }] } },
    ];
    for (const answer of answers) {
      let result: ProductVariantInsertResult | undefined;
      service.insertVariant(insertBody).subscribe((value) => (result = value));
      http.expectOne('/api/product_variant/insert').flush(answer);
      expect(result?.variantIds).toEqual([11, 12]);
    }
    // A MySQL insertId names the first new row only, so it is not read.
    let result: ProductVariantInsertResult | undefined;
    service.insertVariant(insertBody).subscribe((value) => (result = value));
    http.expectOne('/api/product_variant/insert').flush({ status: 'SUCCESS', data: { insertId: 11, affectedRows: 2 } });
    expect(result?.variantIds).toEqual([]);
  });

  it('finds the records an insert created: the newest new row of each size, never an older one', () => {
    let ids: number[] | undefined;
    service.findCreatedVariantIds(4, new Set(['11']), 'Lenovo Laptop', [1, 2, 3]).subscribe((value) => (ids = value));

    http.expectOne(variantUrl(4, 0)).flush(success([
      variantRow(11, { PRODUCT_ID: 4, VARIANT_NAME: 'Lenovo Laptop', SIZE: 1 }),
      variantRow(15, { PRODUCT_ID: 4, VARIANT_NAME: 'Lenovo Laptop', SIZE: 1 }),
      variantRow(16, { PRODUCT_ID: 4, VARIANT_NAME: 'Lenovo Laptop', SIZE: 2 }),
      variantRow(17, { PRODUCT_ID: 4, VARIANT_NAME: 'Other', SIZE: 3 }),
    ]));

    // Size 3 has a new row, but another variant's: with named rows found, only those are used.
    expect(ids).toEqual([15, 16]);
  });

  it('finds a size-less record, and needs the name when the earlier rows are unknown', () => {
    let ids: number[] | undefined;
    service.findCreatedVariantIds(4, null, ' lenovo laptop ', []).subscribe((value) => (ids = value));
    http.expectOne(variantUrl(4, 0)).flush(success([
      variantRow(9, { PRODUCT_ID: 4, VARIANT_NAME: 'Lenovo Laptop' }),
      variantRow(20, { PRODUCT_ID: 4, VARIANT_NAME: 'Lenovo Laptop' }),
      variantRow(21, { PRODUCT_ID: 4, VARIANT_NAME: 'Someone else' }),
    ]));
    expect(ids).toEqual([20]);
  });

  it('sends the update with UPDATED_BY and no CREATED_BY', () => {
    service.updateVariant({
      VARIANT_ID: 11, VARIANT_NAME: 'Lenovo Laptop Updated', BARCODE: 'LENOVO123', SIZE: 1, COLOR: 1, MATERIAL: 1,
      WEIGHT: 1.5, PRICE: 68000, STOCK_QUANTITY: 15, VARIANT_IMAGE: null, PRODUCT_ID: 4, SELLER_ID: 3,
      SELLER_NAME: 'Lenovo Seller', STATUS: 'ACTIVE',
    }).subscribe();

    const request = http.expectOne('/api/product_variant/update');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toMatchObject({ VARIANT_ID: 11, SIZE: 1, VARIANT_IMAGE: null, UPDATED_BY: 60 });
    expect(request.request.body).not.toHaveProperty('CREATED_BY');
    request.flush({ status: 'SUCCESS', message: 'Product variant updated successfully' });
  });

  it('loads one variant\'s images and maps S3 keys, image URLs, legacy paths and entries without an image', () => {
    let images: VariantImage[] | undefined;
    service.loadVariantImages(4, 11).subscribe((value) => (images = value));

    const request = http.expectOne('/api/product_variant/images/get?PRODUCT_ID=4&VARIANT_ID=11');
    expect(request.request.method).toBe('GET');
    request.flush({
      status: 'SUCCESS', message: 'Variant images fetched successfully', PRODUCT_ID: 4, VARIANT_ID: 11, total_images: 5,
      data: [
        { VARIANT_IMAGE_ID: 1, IMAGE_PATH: 'variants/a1.png' },
        { VARIANT_IMAGE_ID: '2', IMAGE_PATH: 'product_variants/4/11/b2.jpg', IMAGE_URL: 'https://bucket.s3.amazonaws.com/product_variants/4/11/b2.jpg' },
        { VARIANT_IMAGE_ID: 3, IMAGE_PATH: 'uploads/variants/c3.png' },
        { VARIANT_IMAGE_ID: 4, IMAGE_PATH: null },
        { VARIANT_IMAGE_ID: 1, IMAGE_PATH: 'variants/a1.png' },
        { IMAGE_PATH: null },
      ],
    });

    expect(images).toEqual([
      { id: 1, imageKey: 'variants/a1.png' },
      { id: 2, imageUrl: 'https://bucket.s3.amazonaws.com/product_variants/4/11/b2.jpg', imagePath: 'product_variants/4/11/b2.jpg' },
      { id: 3, imagePath: 'uploads/variants/c3.png' },
      { id: 4 },
    ]);
  });

  it('returns no images for the empty answer and reports the API\'s failure message', () => {
    let images: VariantImage[] | undefined;
    let failure: unknown;
    service.loadVariantImages(4, 12).subscribe((value) => (images = value));
    http.expectOne('/api/product_variant/images/get?PRODUCT_ID=4&VARIANT_ID=12').flush({
      status: 'SUCCESS', message: 'Variant images fetched successfully', PRODUCT_ID: 4, VARIANT_ID: 12, total_images: 0, data: [],
    });
    expect(images).toEqual([]);

    service.loadVariantImages(4, 99).subscribe({ error: (error: unknown) => (failure = error) });
    http.expectOne('/api/product_variant/images/get?PRODUCT_ID=4&VARIANT_ID=99')
      .flush({ status: 'FAILURE', message: 'Variant does not exist for this product' }, { status: 400, statusText: 'Bad Request' });
    expect(service.getErrorMessage(failure)).toBe('Variant does not exist for this product');
  });

  it('uploads every image under the same "images" key with PRODUCT_ID and VARIANT_ID', () => {
    const files = [
      new File(['1'], 'image1.jpg', { type: 'image/jpeg' }),
      new File(['2'], 'image2.jpg', { type: 'image/jpeg' }),
      new File(['3'], 'image3.png', { type: 'image/png' }),
    ];
    let message: string | undefined;
    service.insertVariantImages(4, 11, files).subscribe((value) => (message = value));

    const request = http.expectOne('/api/product_variant/images/insert');
    expect(request.request.method).toBe('POST');
    const body = request.request.body as FormData;
    expect(body).toBeInstanceOf(FormData);
    expect(body.get('PRODUCT_ID')).toBe('4');
    expect(body.get('VARIANT_ID')).toBe('11');
    expect((body.getAll('images') as File[]).map((file) => file.name)).toEqual(['image1.jpg', 'image2.jpg', 'image3.png']);
    request.flush({ status: 'SUCCESS' });
    expect(message).toBe('The variant images were uploaded successfully.');
  });

  it('replaces one image with a multipart PUT naming its VARIANT_IMAGE_ID', () => {
    const file = new File(['r'], 'replacement.jpg', { type: 'image/jpeg' });
    service.updateVariantImage(4, 11, 1, file).subscribe();

    const request = http.expectOne('/api/product_variant/images/update');
    expect(request.request.method).toBe('PUT');
    const body = request.request.body as FormData;
    expect([body.get('PRODUCT_ID'), body.get('VARIANT_ID'), body.get('VARIANT_IMAGE_ID')]).toEqual(['4', '11', '1']);
    expect((body.getAll('images') as File[]).map((entry) => entry.name)).toEqual(['replacement.jpg']);
    request.flush({ status: 'SUCCESS', message: 'Variant image updated successfully' });
  });

  it('deletes one image with a JSON body, and reports a failure', () => {
    let failure: unknown;
    service.deleteVariantImage(4, 11, 1).subscribe({ error: (error: unknown) => (failure = error) });

    const request = http.expectOne('/api/product_variant/images/delete');
    expect(request.request.method).toBe('DELETE');
    expect(request.request.body).toEqual({ PRODUCT_ID: 4, VARIANT_ID: 11, VARIANT_IMAGE_ID: 1 });
    request.flush({ status: 'FAILURE', message: 'Image not found' });
    expect(failure).toEqual(new Error('Image not found'));
  });

  it('sends no image request for an invalid ID or an empty pick', () => {
    const errors: unknown[] = [];
    const file = new File(['x'], 'x.png', { type: 'image/png' });
    service.loadVariantImages(0, 11).subscribe({ error: (error: unknown) => errors.push(error) });
    service.insertVariantImages(4, -1, [file]).subscribe({ error: (error: unknown) => errors.push(error) });
    service.insertVariantImages(4, 11, []).subscribe({ error: (error: unknown) => errors.push(error) });
    service.updateVariantImage(4, 11, 0, file).subscribe({ error: (error: unknown) => errors.push(error) });
    service.deleteVariantImage(4, 11, 1.5).subscribe({ error: (error: unknown) => errors.push(error) });

    expect(errors).toEqual([
      new RangeError('Product ID must be a positive safe integer.'),
      new RangeError('Variant ID must be a positive safe integer.'),
      new RangeError('Select at least one variant image.'),
      new RangeError('Variant image ID must be a positive safe integer.'),
      new RangeError('Variant image ID must be a positive safe integer.'),
    ]);
    http.expectNone(() => true);
  });
});

