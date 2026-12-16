import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '@core/services/auth.service';
import { MASTER_DATA_CHANNEL, MasterDataSyncService } from '@core/services/master-data-sync.service';
import { ProductVariant, ProductVariantInsertPayload, ProductVariantInsertResult, ProductVariantService, VariantImage } from './product-variant.service';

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

function variantUrl(productId: number, offset: number) {
  const suffix = `/api/product_variant/get?PRODUCT_ID=${productId}&VARIANT_ID=-1&LIMIT=10&OFFSET=${offset}`;
  return (request: { urlWithParams: string }) => request.urlWithParams.endsWith(suffix);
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

  it('maps the get API IMAGES and VIDEOS arrays independently to each variant ID', () => {
    let variants: ProductVariant[] | undefined;
    service.loadProductVariants(13).subscribe((result) => (variants = result));
    http.expectOne(variantUrl(13, 0)).flush(success([
      variantRow(21, {
        IMAGES: [
          { VARIANT_IMAGE_ID: 8, IMAGE_PATH: 'https://cdn.test/21/a.jpg' },
          { VARIANT_IMAGE_ID: 9, IMAGE_PATH: 'https://cdn.test/21/b.jpg' },
        ],
        VIDEOS: [{ VARIANT_VIDEO_ID: 1, VIDEO_PATH: 'https://cdn.test/21/demo.mp4' }],
      }),
      variantRow(22, { IMAGES: [], VIDEOS: [{ VARIANT_VIDEO_ID: 2, VIDEO_PATH: 'https://cdn.test/22/demo.mp4' }] }),
    ]));

    expect(variants?.map(({ id, images, videos }) => ({ id, images, videos }))).toEqual([
      {
        id: '21',
        images: [
          { id: 8, imageUrl: 'https://cdn.test/21/a.jpg', imagePath: 'https://cdn.test/21/a.jpg' },
          { id: 9, imageUrl: 'https://cdn.test/21/b.jpg', imagePath: 'https://cdn.test/21/b.jpg' },
        ],
        videos: [{ id: 1, path: 'https://cdn.test/21/demo.mp4', url: 'https://cdn.test/21/demo.mp4' }],
      },
      { id: '22', images: [], videos: [{ id: 2, path: 'https://cdn.test/22/demo.mp4', url: 'https://cdn.test/22/demo.mp4' }] },
    ]);
  });

  it('leaves the variant image empty when VARIANT_IMAGE and IMAGES are empty, ignoring generic IMAGE_URL fields', () => {
    let variants: ProductVariant[] | undefined;
    service.loadProductVariants(13).subscribe((result) => (variants = result));
    http.expectOne(variantUrl(13, 0)).flush(success([
      variantRow(23, { VARIANT_IMAGE: null, IMAGES: [], IMAGE_URL: 'products/other-product.jpg' }),
    ]));

    expect(variants?.[0]).toMatchObject({ imageUrl: '', imagePath: '', images: [] });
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

  it('posts the confirmed multipart fields and repeated media file keys', () => {
    let result: ProductVariantInsertResult | undefined;
    const imageA = new File(['a'], 'front.jpeg', { type: 'image/jpeg' });
    const imageB = new File(['b'], 'back.jpeg', { type: 'image/jpeg' });
    const videoA = new File(['v1'], 'front.mp4', { type: 'video/mp4' });
    const videoB = new File(['v2'], 'side.mp4', { type: 'video/mp4' });
    service.insertVariant(insertBody, [imageA, imageB], [videoA, videoB]).subscribe((value) => (result = value));

    const request = http.expectOne((req) => req.urlWithParams.endsWith('/api/product_variant/insert'));
    expect(request.request.method).toBe('POST');
    const body = request.request.body as FormData;
    expect(body.get('PRODUCT_ID')).toBe('4');
    expect(body.get('VARIANT_NAME')).toBe('Lenovo Laptop');
    expect(body.get('SIZE')).toBe('[1,2]');
    expect(body.get('COLOR')).toBe('1');
    expect(body.get('MATERIAL')).toBe('1');
    expect(body.get('PRICE')).toBe('65000');
    for (const sizeId of [1, 2]) {
      expect((body.getAll(`images_${sizeId}`) as File[]).map((file) => file.name)).toEqual(['front.jpeg', 'back.jpeg']);
      expect((body.getAll(`videos_${sizeId}`) as File[]).map((file) => file.name)).toEqual(['front.mp4', 'side.mp4']);
    }
    expect(body.get('CREATED_BY')).toBe('60');
    request.flush({ success: true, message: 'Product variant(s) inserted successfully', data: [
      { VARIANT_ID: 17, SIZE: 1, IMAGES: [{ VARIANT_IMAGE_ID: 8, IMAGE_PATH: 'products/2/variants/17/images/front.jpeg' }],
        VIDEOS: [{ VARIANT_VIDEO_ID: 1, VIDEO_PATH: 'products/2/variants/17/videos/front.mp4' }] },
      { VARIANT_ID: 18, SIZE: 2, IMAGES: [], VIDEOS: [{ VARIANT_VIDEO_ID: 2, VIDEO_PATH: 'products/2/variants/18/videos/front.mp4' }] },
    ] });

    expect(result).toEqual({
      message: 'Product variant(s) inserted successfully', variantIds: [17, 18], mediaByVariant: [
        { variantId: 17, imagePaths: ['products/2/variants/17/images/front.jpeg'], videoPaths: ['products/2/variants/17/videos/front.mp4'] },
        { variantId: 18, imagePaths: [], videoPaths: ['products/2/variants/18/videos/front.mp4'] },
      ],
    });
  });

  // CHANGED: a size-less variant's media go in the insert under `images_null` / `videos_null` (they were refused), the
  // keys the backend names: "Insert media fields must use images_SIZE_ID, videos_SIZE_ID, images_null or videos_null".
  it('sends a size-less variant\'s images and videos in the same multipart insert, under the _null keys', () => {
    let result: ProductVariantInsertResult | undefined;
    const image = new File(['image'], 'size-less.png', { type: 'image/png' });
    const video = new File(['video'], 'size-less.mp4', { type: 'video/mp4' });
    service.insertVariant({ ...insertBody, SIZE: undefined }, [image], [video]).subscribe((value) => (result = value));

    const request = http.expectOne((req) => req.urlWithParams.endsWith('/api/product_variant/insert'));
    expect(request.request.method).toBe('POST');
    const body = request.request.body as FormData;
    expect([body.get('PRODUCT_ID'), body.get('VARIANT_NAME'), body.get('CREATED_BY')]).toEqual(['4', 'Lenovo Laptop', '60']);
    expect(body.has('SIZE')).toBe(false);
    expect((body.getAll('images_null') as File[]).map((file) => file.name)).toEqual(['size-less.png']);
    expect((body.getAll('videos_null') as File[]).map((file) => file.name)).toEqual(['size-less.mp4']);
    expect([...new Set([...body.keys()].filter((key) => /^(images|videos)/.test(key)))]).toEqual(['images_null', 'videos_null']);
    request.flush({ status: 'SUCCESS', message: 'Variant added', data: { VARIANT_ID: 41 } });
    expect(result?.variantIds).toEqual([41]);
  });

  it('creates a size-less variant using the existing JSON insert contract', () => {
    let result: ProductVariantInsertResult | undefined;
    service.insertVariant({ ...insertBody, SIZE: undefined }).subscribe((value) => (result = value));

    const request = http.expectOne((req) => req.urlWithParams.endsWith('/api/product_variant/insert'));
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toMatchObject({ PRODUCT_ID: 4, VARIANT_NAME: 'Lenovo Laptop', CREATED_BY: 60 });
    expect((request.request.body as ProductVariantInsertPayload).SIZE).toBeUndefined();
    request.flush({ status: 'SUCCESS', message: 'Variant added', data: { VARIANT_ID: 41 } });
    expect(result?.variantIds).toEqual([41]);
  });

  // CHANGED (new): an Admin's insert leaves both seller fields out (no part, no key); a Seller's still sends them.
  it('sends SELLER_ID and SELLER_NAME only when the payload has them', () => {
    const { SELLER_ID: _sellerId, SELLER_NAME: _sellerName, ...adminBody } = insertBody;
    const image = new File(['image'], 'front.png', { type: 'image/png' });

    const inserted = { success: true, message: 'Product variant inserted successfully', data: [{ VARIANT_ID: 41 }] };

    service.insertVariant(adminBody, [image]).subscribe();
    const multipart = http.expectOne((req) => req.url.endsWith('/product_variant/insert'));
    const parts = multipart.request.body as FormData;
    expect([parts.has('SELLER_ID'), parts.has('SELLER_NAME')]).toEqual([false, false]);
    expect([parts.get('PRODUCT_ID'), parts.get('CREATED_BY'), parts.get('SIZE')]).toEqual(['4', '60', '[1,2]']);
    multipart.flush(inserted);

    service.insertVariant({ ...adminBody, SIZE: undefined }).subscribe();
    const json = http.expectOne((req) => req.url.endsWith('/product_variant/insert'));
    expect(json.request.body).not.toBeInstanceOf(FormData);
    expect(json.request.body).not.toHaveProperty('SELLER_ID');
    expect(json.request.body).not.toHaveProperty('SELLER_NAME');
    expect(json.request.body).toMatchObject({ PRODUCT_ID: 4, VARIANT_NAME: 'Lenovo Laptop', CREATED_BY: 60 });
    json.flush(inserted);

    service.insertVariant(insertBody, [image]).subscribe();
    const seller = http.expectOne((req) => req.url.endsWith('/product_variant/insert'));
    const sellerParts = seller.request.body as FormData;
    expect([sellerParts.getAll('SELLER_ID'), sellerParts.getAll('SELLER_NAME')]).toEqual([['3'], ['Lenovo Seller']]);
    seller.flush(inserted);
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
      http.expectOne((req) => req.urlWithParams.endsWith('/api/product_variant/insert')).flush(answer);
      expect(result?.variantIds).toEqual([11, 12]);
    }
    // A MySQL insertId names the first new row only, so it is not read.
    let result: ProductVariantInsertResult | undefined;
    service.insertVariant(insertBody).subscribe((value) => (result = value));
    http.expectOne((req) => req.urlWithParams.endsWith('/api/product_variant/insert')).flush({ status: 'SUCCESS', data: { insertId: 11, affectedRows: 2 } });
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

    const request = http.expectOne((req) => req.urlWithParams.endsWith('/api/product_variant/update'));
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toMatchObject({ VARIANT_ID: 11, SIZE: 1, VARIANT_IMAGE: null, UPDATED_BY: 60 });
    expect(request.request.body).not.toHaveProperty('CREATED_BY');
    request.flush({ status: 'SUCCESS', message: 'Product variant updated successfully' });
  });

  it('updates with multipart images/videos and sends existing IMAGE_IDS to preserve them', () => {
    const image = new File(['new image'], 'new.jpg', { type: 'image/jpeg' });
    const video = new File(['new video'], 'new.mp4', { type: 'video/mp4' });
    service.updateVariant({
      VARIANT_ID: 11, VARIANT_NAME: 'Lenovo Laptop', BARCODE: null, SIZE: 1, COLOR: 1, MATERIAL: 1,
      WEIGHT: null, PRICE: 65000, STOCK_QUANTITY: 10, VARIANT_IMAGE: null, PRODUCT_ID: 4, SELLER_ID: 3,
      SELLER_NAME: 'Lenovo Seller', STATUS: 'ACTIVE',
    }, { images: [image], videos: [video], imageIds: [8, 9] }).subscribe();

    const request = http.expectOne((req) => req.url.endsWith('/api/product_variant/update'));
    expect(request.request.method).toBe('PUT');
    const body = request.request.body as FormData;
    expect(body.get('VARIANT_ID')).toBe('11');
    expect(body.get('IMAGE_IDS')).toBe('[8,9]');
    expect((body.getAll('images') as File[]).map((file) => file.name)).toEqual(['new.jpg']);
    expect((body.getAll('videos') as File[]).map((file) => file.name)).toEqual(['new.mp4']);
    request.flush({ status: 'SUCCESS', message: 'Variant updated' });
  });

  // CHANGED (new): an Admin's update leaves both seller fields out (no key, no part); a Seller's still sends them.
  it('sends SELLER_ID and SELLER_NAME in an update only when the payload has them', () => {
    const adminUpdate = {
      VARIANT_ID: 11, VARIANT_NAME: 'Lenovo Laptop', BARCODE: null, WEIGHT: null, PRICE: 65000, STOCK_QUANTITY: 10,
      VARIANT_IMAGE: null, PRODUCT_ID: 4, STATUS: 'ACTIVE',
    };
    const updated = { status: 'SUCCESS', message: 'Product variant updated successfully' };

    service.updateVariant(adminUpdate).subscribe();
    const json = http.expectOne((req) => req.url.endsWith('/api/product_variant/update'));
    expect(json.request.body).toEqual({ ...adminUpdate, UPDATED_BY: 60 });
    expect(json.request.body).not.toHaveProperty('SELLER_ID');
    expect(json.request.body).not.toHaveProperty('SELLER_NAME');
    json.flush(updated);

    const image = new File(['image'], 'new.jpg', { type: 'image/jpeg' });
    service.replaceVariantMedia(adminUpdate, { images: [{ id: 8, file: image }], videos: [] }).subscribe();
    const multipart = http.expectOne((req) => req.url.endsWith('/api/product_variant/update'));
    const parts = multipart.request.body as FormData;
    expect([parts.has('SELLER_ID'), parts.has('SELLER_NAME')]).toEqual([false, false]);
    expect([parts.get('VARIANT_ID'), parts.get('STATUS'), parts.get('UPDATED_BY'), parts.get('IMAGE_IDS')]).toEqual(['11', 'ACTIVE', '60', '[8]']);
    multipart.flush({ ...updated, data: { updated_images: 1, updated_videos: 0 } });

    service.replaceVariantMedia({ ...adminUpdate, SELLER_ID: 3, SELLER_NAME: 'Lenovo Seller' }, { images: [{ id: 8, file: image }], videos: [] }).subscribe();
    const seller = http.expectOne((req) => req.url.endsWith('/api/product_variant/update'));
    const sellerParts = seller.request.body as FormData;
    expect([sellerParts.getAll('SELLER_ID'), sellerParts.getAll('SELLER_NAME')]).toEqual([['3'], ['Lenovo Seller']]);
    seller.flush({ ...updated, data: { updated_images: 1, updated_videos: 0 } });
  });

  it('loads one variant\'s images and maps S3 keys, image URLs, legacy paths and entries without an image', () => {
    let images: VariantImage[] | undefined;
    service.loadVariantImages(4, 11).subscribe((value) => (images = value));

    const request = http.expectOne((req) => req.urlWithParams.endsWith('/api/product_variant/images/get?PRODUCT_ID=4&VARIANT_ID=11'));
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
    http.expectOne((req) => req.urlWithParams.endsWith('/api/product_variant/images/get?PRODUCT_ID=4&VARIANT_ID=12')).flush({
      status: 'SUCCESS', message: 'Variant images fetched successfully', PRODUCT_ID: 4, VARIANT_ID: 12, total_images: 0, data: [],
    });
    expect(images).toEqual([]);

    service.loadVariantImages(4, 99).subscribe({ error: (error: unknown) => (failure = error) });
    http.expectOne((req) => req.urlWithParams.endsWith('/api/product_variant/images/get?PRODUCT_ID=4&VARIANT_ID=99'))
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

    const request = http.expectOne((req) => req.urlWithParams.endsWith('/api/product_variant/images/insert'));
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
    service.replaceVariantImage(4, 11, 1, file).subscribe();

    const request = http.expectOne((req) => req.urlWithParams.endsWith('/api/product_variant/images/update'));
    expect(request.request.method).toBe('PUT');
    const body = request.request.body as FormData;
    expect([body.get('PRODUCT_ID'), body.get('VARIANT_ID'), body.get('VARIANT_IMAGE_ID')]).toEqual(['4', '11', '1']);
    expect((body.getAll('images') as File[]).map((entry) => entry.name)).toEqual(['replacement.jpg']);
    request.flush({ status: 'SUCCESS', message: 'Variant image updated successfully' });
  });

  it('deletes one image with a JSON body, and reports a failure', () => {
    let failure: unknown;
    service.deleteVariantImage(4, 11, 1).subscribe({ error: (error: unknown) => (failure = error) });

    const request = http.expectOne((req) => req.urlWithParams.endsWith('/api/product_variant/images/delete'));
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
    service.replaceVariantImage(4, 11, 0, file).subscribe({ error: (error: unknown) => errors.push(error) });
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

// Replacement only, as confirmed with the backend developer: IMAGE_IDS / VIDEO_IDS (one JSON-array field each) hold
// only the replaced record IDs, and the files go under the repeated `images` / `videos` keys in the same order.
describe('ProductVariantService.replaceVariantMedia', () => {
  let service: ProductVariantService;
  let http: HttpTestingController;
  const payload = {
    VARIANT_ID: 17, PRODUCT_ID: 2, VARIANT_NAME: 'videos_1', BARCODE: null, WEIGHT: 22, PRICE: 22222,
    STOCK_QUANTITY: 22, VARIANT_IMAGE: null, SELLER_ID: 1, SELLER_NAME: 'seller', STATUS: 'ACTIVE',
  };
  const image = new File(['i'], 'a.jpg', { type: 'image/jpeg' });
  const otherImage = new File(['j'], 'b.jpg', { type: 'image/jpeg' });
  const video = new File(['v'], 'a.mp4', { type: 'video/mp4' });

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

  const errorOf = (replacements: Parameters<ProductVariantService['replaceVariantMedia']>[1]): unknown => {
    let error: unknown;
    service.replaceVariantMedia(payload, replacements).subscribe({ error: (e: unknown) => (error = e) });
    return error;
  };

  const answer = (images: number, videos: number) => ({
    success: true,
    message: 'Product variant updated successfully',
    data: { VARIANT_ID: 17, updated_images: images, updated_videos: videos, added_images: [], added_videos: [] },
  });

  it('PUTs one multipart request with only the replaced IDs and their files in order, never new_* fields', () => {
    let result: unknown;
    service.replaceVariantMedia(payload, {
      images: [{ id: 8, file: image }, { id: 9, file: otherImage }],
      videos: [{ id: 1, file: video }],
    }).subscribe((value) => (result = value));

    const request = http.expectOne((req) => req.url.endsWith('/api/product_variant/update'));
    expect(request.request.method).toBe('PUT');
    const body = request.request.body as FormData;
    expect([body.get('PRODUCT_ID'), body.get('VARIANT_ID'), body.get('UPDATED_BY')]).toEqual(['2', '17', '60']);
    expect(body.get('IMAGE_IDS')).toBe('[8,9]');
    expect((body.getAll('images') as File[]).map((file) => file.name)).toEqual(['a.jpg', 'b.jpg']);
    expect(body.get('VIDEO_IDS')).toBe('[1]');
    expect((body.getAll('videos') as File[]).map((file) => file.name)).toEqual(['a.mp4']);
    expect(body.has('new_images')).toBe(false);
    expect(body.has('new_videos')).toBe(false);
    request.flush(answer(2, 1));
    expect(result).toEqual({ message: 'Product variant updated successfully', updatedImages: 2, updatedVideos: 1 });
  });

  it('sends the IDs and files of a kind only when that kind has a replacement', () => {
    service.replaceVariantMedia(payload, { images: [], videos: [{ id: 1, file: video }] }).subscribe();
    const videosOnly = http.expectOne((req) => req.url.endsWith('/api/product_variant/update')).request.body as FormData;
    expect(videosOnly.has('IMAGE_IDS')).toBe(false);
    expect(videosOnly.has('images')).toBe(false);
    expect(videosOnly.get('VIDEO_IDS')).toBe('[1]');

    service.replaceVariantMedia(payload, { images: [{ id: 8, file: image }], videos: [] }).subscribe();
    const imagesOnly = http.expectOne((req) => req.url.endsWith('/api/product_variant/update')).request.body as FormData;
    expect(imagesOnly.has('VIDEO_IDS')).toBe(false);
    expect(imagesOnly.has('videos')).toBe(false);
    expect(imagesOnly.get('IMAGE_IDS')).toBe('[8]');
  });

  it('errors when the server reports a different number of replaced files than were sent', () => {
    let error: unknown;
    service.replaceVariantMedia(payload, { images: [{ id: 8, file: image }], videos: [{ id: 1, file: video }] })
      .subscribe({ error: (e: unknown) => (error = e) });
    http.expectOne((req) => req.url.endsWith('/api/product_variant/update')).flush(answer(1, 0));
    expect((error as Error).message).toBe('The server replaced 1 of 1 images and 0 of 1 videos.');
  });

  it('rejects empty, duplicate and non-positive replacements before anything else', () => {
    expect(errorOf({ images: [], videos: [] })).toEqual(new RangeError('Select at least one existing image or video to replace.'));
    expect(errorOf({ images: [{ id: 8, file: image }, { id: 8, file: otherImage }], videos: [] }))
      .toEqual(new RangeError('Variant image 8 has more than one replacement.'));
    expect(errorOf({ images: [{ id: 8, file: image }, { id: 9, file: image }], videos: [] }))
      .toEqual(new RangeError('The same file cannot replace more than one record.'));
    expect(errorOf({ images: [], videos: [{ id: 0, file: video }] }))
      .toEqual(new RangeError('Variant video ID must be a positive safe integer.'));
    http.expectNone(() => true);
  });

  it('rejects an invalid variant or product ID', () => {
    const errors: unknown[] = [];
    const replacements = { images: [{ id: 8, file: image }], videos: [] };
    service.replaceVariantMedia({ ...payload, VARIANT_ID: 0 }, replacements).subscribe({ error: (e: unknown) => errors.push(e) });
    service.replaceVariantMedia({ ...payload, PRODUCT_ID: -1 }, replacements).subscribe({ error: (e: unknown) => errors.push(e) });
    expect(errors).toEqual([
      new RangeError('Variant ID must be a positive safe integer.'),
      new RangeError('Product ID must be a positive safe integer.'),
    ]);
    http.expectNone(() => true);
  });
});

// CHANGED (new): cross-tab master data synchronization.
describe('ProductVariantService lookups changed in another tab', () => {
  let service: ProductVariantService;
  let http: HttpTestingController;
  let otherTab: BroadcastChannel;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(ProductVariantService);
    http = TestBed.inject(HttpTestingController);
    otherTab = new BroadcastChannel(MASTER_DATA_CHANNEL);
  });

  afterEach(() => {
    otherTab.close();
    http.verify();
  });

  const LOOKUP_URLS = ['/colours/get', '/sizes/get', '/materials/get'];
  const readAll = (): string[] => {
    for (const lookup of ['colours', 'sizes', 'materials'] as const) service.loadLookup(lookup).subscribe();
    return http
      .match((request) => LOOKUP_URLS.some((url) => request.url.endsWith(url)))
      .map((request) => {
        request.flush({ status: 'SUCCESS', data: [] });
        return LOOKUP_URLS.find((url) => request.request.url.endsWith(url)) ?? '';
      })
      .sort();
  };

  it('drops the cached list another tab changed, keeping the others', async () => {
    expect(readAll()).toHaveLength(3);
    expect(readAll()).toEqual([]);

    const heard = firstValueFrom(TestBed.inject(MasterDataSyncService).stale$);
    otherTab.postMessage({ type: 'master-data-changed', source: 'another-tab', kinds: ['sizes'] });
    await heard;

    expect(readAll()).toEqual(['/sizes/get']);
  });
});
