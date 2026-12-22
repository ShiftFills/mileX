import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { API_BASE_URL } from '@core/config/api.config';
import { ProductCatalogService } from '@core/services/product-catalog.service';
import { OfferManagementService, OfferWriteValue } from './offer-management.service';

const API_URL = '/api/offer_discount';

function offerValue(): OfferWriteValue {
  return {
    name: 'Festive Bonanza',
    code: 'FESTIVE20',
    bannerTitle: 'Festive deals',
    bannerDescription: 'Seasonal savings',
    bannerTag: 'Festive',
    bannerText: 'Shop now',
    type: 'FLAT',
    discountValue: 1000,
    minimumOrderAmount: 1499,
    maximumDiscount: 1000,
    startDate: '2026-12-01',
    endDate: '2026-12-31',
    productIds: [1, 2],
    categoryIds: [3],
    status: 'ACTIVE',
    imageFile: null,
    bannerImageFile: null,
  };
}

describe('OfferManagementService', () => {
  let service: OfferManagementService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: '/api' },
        {
          provide: ProductCatalogService,
          useValue: { loadListingPage: () => { throw new Error('Not used in this test.'); }, loadCategories: () => { throw new Error('Not used in this test.'); } },
        },
      ],
    });
    service = TestBed.inject(OfferManagementService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('loads the requested offers page with the API limit and offset', () => {
    let result: unknown;
    service.loadPage(3).subscribe((page) => result = page);
    const request = http.expectOne(`${API_URL}/get?OFFER_ID=-1&LIMIT=10&OFFSET=20`);
    request.flush({
      status: 'SUCCESS',
      total_records: 21,
      data: [{
        OFFER_ID: 9, OFFER_NAME: 'Festive Bonanza', OFFER_CODE: 'FESTIVE20', OFFER_TYPE: 'FLAT',
        DISCOUNT_VALUE: 1000, MINIMUM_ORDER_AMOUNT: 1499, MAXIMUM_DISCOUNT: 1000,
        START_DATE: '2026-12-01', END_DATE: '2026-12-31', STATUS: 'ACTIVE',
        PRODUCTS: [{ PRODUCT_ID: 1 }], CATEGORIES: [{ CATEGORY_ID: 3 }],
        OFFER_IMAGE_URL: 'https://images.example/offer.jpg',
      }],
    });
    expect(result).toMatchObject({
      total: 21,
      hasNext: false,
      offers: [{ id: 9, productIds: [1], categoryIds: [3], imageUrl: 'https://images.example/offer.jpg' }],
    });
  });

  it('loads and combines offer details and assigned IDs from the detail endpoint rows', () => {
    let result: unknown;
    service.loadOffer(9).subscribe((offer) => result = offer);
    const request = http.expectOne(`${API_URL}/get?OFFER_ID=9&LIMIT=50&OFFSET=0`);
    request.flush({
      status: 'SUCCESS',
      data: [
        {
          OFFER_ID: 9, OFFER_NAME: 'Festive Bonanza', OFFER_CODE: 'FESTIVE20', OFFER_TYPE: 'FLAT',
          DISCOUNT_VALUE: 1000, MINIMUM_ORDER_AMOUNT: 1499, MAXIMUM_DISCOUNT: 1000,
          START_DATE: '2026-12-01', END_DATE: '2026-12-31', STATUS: 'INACTIVE',
          OFFER_IMAGE: 'offers/festive.jpg', OFFER_IMAGE_URL: 'https://images.example/offer.jpg',
          BANNER_IMAGE: 'banners/festive.jpg', BANNER_IMAGE_URL: 'https://images.example/banner.jpg',
          BANNER_TITLE: 'Festive deals', BANNER_DESCRIPTION: 'Seasonal savings',
          BANNER_TAG: 'Festive', BANNER_TEXT: 'Shop now',
          PRODUCT_ID: 1, PRODUCT_NAME: 'Product One', CATEGORY_ID: 3, CATEGORY_NAME: 'Category Three',
        },
        {
          OFFER_ID: 9, OFFER_NAME: 'Festive Bonanza', OFFER_CODE: 'FESTIVE20', OFFER_TYPE: 'FLAT',
          DISCOUNT_VALUE: 1000, MINIMUM_ORDER_AMOUNT: 1499, MAXIMUM_DISCOUNT: 1000,
          START_DATE: '2026-12-01', END_DATE: '2026-12-31', STATUS: 'INACTIVE',
          PRODUCT_ID: 2, PRODUCT_NAME: 'Product Two', CATEGORY_ID: 4, CATEGORY_NAME: 'Category Four',
        },
      ],
    });
    expect(result).toMatchObject({
      id: 9,
      name: 'Festive Bonanza',
      code: 'FESTIVE20',
      type: 'FLAT',
      discountValue: 1000,
      minimumOrderAmount: 1499,
      maximumDiscount: 1000,
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      status: 'INACTIVE',
      image: 'offers/festive.jpg',
      imageUrl: 'https://images.example/offer.jpg',
      bannerImage: 'banners/festive.jpg',
      bannerImageUrl: 'https://images.example/banner.jpg',
      bannerTitle: 'Festive deals',
      bannerDescription: 'Seasonal savings',
      bannerTag: 'Festive',
      bannerText: 'Shop now',
      productIds: [1, 2],
      categoryIds: [3, 4],
    });
  });

  it('posts the insert as multipart data with IDs serialized and omitted images when not replaced', () => {
    let message = '';
    service.save(offerValue()).subscribe((response) => message = response);
    const request = http.expectOne(`${API_URL}/insert`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body instanceof FormData).toBe(true);
    const body = request.request.body as FormData;
    expect(body.get('PRODUCT_IDS')).toBe('[1,2]');
    expect(body.get('CATEGORY_IDS')).toBe('[3]');
    expect(body.get('OFFER_IMAGE')).toBeNull();
    expect(body.get('BANNER_IMAGE')).toBeNull();
    expect(body.get('STATUS')).toBe('ACTIVE');
    request.flush({ status: 'SUCCESS', message: 'Offer and banner inserted successfully' });
    expect(message).toBe('Offer and banner inserted successfully');
  });

  it('updates with the offer ID and keeps existing images when no replacement files are supplied', () => {
    let message = '';
    service.save({ ...offerValue(), id: 17 }).subscribe((response) => message = response);
    const request = http.expectOne(`${API_URL}/update`);
    expect(request.request.method).toBe('PUT');
    const body = request.request.body as FormData;
    expect(body.get('OFFER_ID')).toBe('17');
    expect(body.get('OFFER_IMAGE')).toBeNull();
    expect(body.get('BANNER_IMAGE')).toBeNull();
    request.flush({ status: 'SUCCESS', message: 'Offer and banner updated successfully' });
    expect(message).toBe('Offer and banner updated successfully');
  });

  it('deletes an offer with a JSON body', () => {
    let message = '';
    service.delete(17).subscribe((response) => message = response);
    const request = http.expectOne(`${API_URL}/delete`);
    expect(request.request.method).toBe('DELETE');
    expect(request.request.body).toEqual({ OFFER_ID: 17 });
    request.flush({ status: 'SUCCESS', message: 'Offer deleted successfully' });
    expect(message).toBe('Offer deleted successfully');
  });
});
