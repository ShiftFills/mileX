import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { of, Subject, throwError } from 'rxjs';
import { ProductImageDisplayService } from '@core/services/product-image-display.service';
import { ToastService } from '@core/services/toast.service';
import { Product } from '@shared/models';
import { ProductLookupOption } from '@core/services/product-catalog.service';
import { ManagedOffer, OfferManagementService } from '../../services/offer-management.service';
import { OfferManagement } from './offer-management';

const PRODUCT: Product = {
  id: '7',
  name: 'Product Seven',
  description: '',
  price: 100,
  currency: 'INR',
  imageUrl: '',
  category: '',
  inStock: true,
};
const CATEGORY: ProductLookupOption = { id: '4', label: 'Category Four' };

function offer(id: number, overrides: Partial<ManagedOffer> = {}): ManagedOffer {
  return {
    id,
    name: 'Festive Bonanza',
    code: 'FESTIVE20',
    image: 'offers/festive.jpg',
    imageUrl: 'https://images.example/offer.jpg',
    bannerImage: 'banners/festive.jpg',
    bannerImageUrl: 'https://images.example/banner.jpg',
    bannerTitle: 'Festive deals',
    bannerDescription: 'Seasonal savings',
    bannerTag: 'Festive',
    bannerText: 'Shop now',
    type: 'FLAT',
    discountValue: 100,
    minimumOrderAmount: 50,
    maximumDiscount: 80,
    startDate: '2026-12-01',
    endDate: '2026-12-31',
    productIds: [7],
    categoryIds: [4],
    status: 'INACTIVE',
    ...overrides,
  };
}

describe('OfferManagement', () => {
  let fixture: ComponentFixture<OfferManagement>;
  let offers: {
    loadPage: ReturnType<typeof vi.fn>;
    loadOffer: ReturnType<typeof vi.fn>;
    loadProducts: ReturnType<typeof vi.fn>;
    loadCategories: ReturnType<typeof vi.fn>;
    save: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
  };
  let toast: ToastService;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const text = (element: Element | null): string => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const settle = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  beforeEach(async () => {
    offers = {
      loadPage: vi.fn(() => of({ offers: [] as ManagedOffer[], total: 0, hasNext: false })),
      loadOffer: vi.fn(() => of(null)),
      loadProducts: vi.fn(() => of([PRODUCT])),
      loadCategories: vi.fn(() => of([CATEGORY])),
      save: vi.fn(() => of('Offer added successfully.')),
      delete: vi.fn(() => of('Offer deleted successfully.')),
    };
    TestBed.overrideComponent(OfferManagement, {
      set: {
        providers: [
          { provide: OfferManagementService, useValue: offers },
          {
            provide: ProductImageDisplayService,
            useValue: { show: vi.fn(), src: (source: { imageUrl?: string }) => source.imageUrl ?? null, failed: vi.fn() },
          },
        ],
      },
    });
    await TestBed.configureTestingModule({ imports: [OfferManagement] }).compileComponents();
    fixture = TestBed.createComponent(OfferManagement);
    toast = TestBed.inject(ToastService);
    fixture.detectChanges();
    await settle();
  });

  afterEach(() => {
    toast.dismiss();
  });

  it('renders offers in the shared Admin table and keeps the delete action connected', async () => {
    offers.loadPage.mockImplementation(() => of({
      offers: [offer(23)],
      total: 1,
      hasNext: false,
    }));
    fixture.destroy();
    fixture = TestBed.createComponent(OfferManagement);
    fixture.detectChanges();
    await settle();

    expect(root().querySelector('app-table.offer-table')).not.toBeNull();
    expect(text(root().querySelector('app-table.offer-table'))).toContain('Festive Bonanza');
    expect(text(root().querySelector('app-table.offer-table'))).toContain('FESTIVE20');
    expect(text(root().querySelector('app-table.offer-table'))).toContain('ACTIVE');

    (root().querySelector('[aria-label="Delete Festive Bonanza"]') as HTMLButtonElement).click();
    await settle();

    expect(text(root().querySelector('[role="alertdialog"]'))).toContain('Delete offer?');
  });

  it('submits the valid offer form from the Create Offer button with selected product and category IDs', async () => {
    const addButton = root().querySelector('app-page-heading button') as HTMLButtonElement;
    addButton.click();
    await settle();

    const setInput = (selector: string, value: string): void => {
      const input = root().querySelector(selector) as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    setInput('input[placeholder="e.g. Festive Bonanza"]', 'Festive Bonanza');
    setInput('input[placeholder="e.g. FESTIVE20"]', 'FESTIVE20');
    setInput('input[type="number"][placeholder="0.00"]', '100');
    setInput('input[type="number"][min="0"]', '50');
    const dates = root().querySelectorAll<HTMLInputElement>('input[type="date"]');
    dates[0].value = '2026-12-01';
    dates[0].dispatchEvent(new Event('input'));
    dates[1].value = '2026-12-31';
    dates[1].dispatchEvent(new Event('input'));

    const selectors = root().querySelectorAll<HTMLInputElement>('.offer-option input[type="checkbox"]');
    selectors[0].click();
    selectors[1].click();
    await settle();

    const createButton = root().querySelector('.offer-dialog__action-buttons button[type="submit"]') as HTMLButtonElement;
    createButton.click();
    await settle();

    expect(offers.save).toHaveBeenCalledTimes(1);
    expect(offers.save).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Festive Bonanza',
      code: 'FESTIVE20',
      productIds: [7],
      categoryIds: [4],
    }));
    expect(toast.current()?.message).toBe('Offer added successfully.');
    expect(root().querySelector('.offer-dialog--form')).toBeNull();
  });

  it('keeps form validation in front of the API call', async () => {
    (root().querySelector('app-page-heading button') as HTMLButtonElement).click();
    await settle();

    (root().querySelector('.offer-dialog__action-buttons button[type="submit"]') as HTMLButtonElement).click();
    await settle();

    expect(offers.save).not.toHaveBeenCalled();
    expect(text(root().querySelector('.offer-form-error'))).toContain('Offer name is required');
  });

  it('shows the backend save error and keeps the entered form values', async () => {
    offers.save.mockImplementation(() => throwError(() => new HttpErrorResponse({
      status: 400,
      error: { message: 'Offer code already exists.' },
    })));
    (root().querySelector('app-page-heading button') as HTMLButtonElement).click();
    await settle();

    const setInput = (selector: string, value: string): void => {
      const input = root().querySelector(selector) as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    setInput('input[placeholder="e.g. Festive Bonanza"]', 'Festive Bonanza');
    setInput('input[placeholder="e.g. FESTIVE20"]', 'FESTIVE20');
    setInput('input[type="number"][placeholder="0.00"]', '100');
    setInput('input[type="number"][min="0"]', '50');
    const dates = root().querySelectorAll<HTMLInputElement>('input[type="date"]');
    dates[0].value = '2026-12-01';
    dates[0].dispatchEvent(new Event('input'));
    dates[1].value = '2026-12-31';
    dates[1].dispatchEvent(new Event('input'));

    (root().querySelector('.offer-dialog__action-buttons button[type="submit"]') as HTMLButtonElement).click();
    await settle();

    expect(text(root().querySelector('.offer-form-error'))).toContain('Offer code already exists.');
    expect(root().querySelector('.offer-dialog--form')).not.toBeNull();
    expect((root().querySelector('input[placeholder="e.g. Festive Bonanza"]') as HTMLInputElement).value)
      .toBe('Festive Bonanza');
  });

  it('allows a valid offer to be created when catalogue lookups fail and no selections were made', async () => {
    fixture.destroy();
    offers.loadProducts.mockImplementation(() => throwError(() => new Error('Products are unavailable.')));
    offers.loadCategories.mockImplementation(() => throwError(() => new Error('Categories are unavailable.')));
    fixture = TestBed.createComponent(OfferManagement);
    fixture.detectChanges();
    await settle();

    (root().querySelector('app-page-heading button') as HTMLButtonElement).click();
    await settle();
    const setInput = (selector: string, value: string): void => {
      const input = root().querySelector(selector) as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    setInput('input[placeholder="e.g. Festive Bonanza"]', 'Festive Bonanza');
    setInput('input[placeholder="e.g. FESTIVE20"]', 'FESTIVE20');
    setInput('input[type="number"][placeholder="0.00"]', '100');
    setInput('input[type="number"][min="0"]', '50');
    const dates = root().querySelectorAll<HTMLInputElement>('input[type="date"]');
    dates[0].value = '2026-12-01';
    dates[0].dispatchEvent(new Event('input'));
    dates[1].value = '2026-12-31';
    dates[1].dispatchEvent(new Event('input'));
    await settle();

    (root().querySelector('.offer-dialog__action-buttons button[type="submit"]') as HTMLButtonElement).click();
    await settle();

    expect(offers.save).toHaveBeenCalledTimes(1);
    expect(offers.save).toHaveBeenCalledWith(expect.objectContaining({ productIds: [], categoryIds: [] }));
  });

  it('fetches edit details and restores selections after asynchronous catalogue lookups', async () => {
    fixture.destroy();
    const listedOffer = offer(17);
    const details = offer(17, {
      name: 'Fetched offer',
      code: 'FETCHED20',
      productIds: [7],
      categoryIds: [4],
    });
    const detailRequest = new Subject<ManagedOffer | null>();
    const productRequest = new Subject<Product[]>();
    const categoryRequest = new Subject<ProductLookupOption[]>();
    offers.loadPage.mockImplementation(() => of({ offers: [listedOffer], total: 1, hasNext: false }));
    offers.loadOffer.mockImplementation(() => detailRequest.asObservable());
    offers.loadProducts.mockImplementation(() => productRequest.asObservable());
    offers.loadCategories.mockImplementation(() => categoryRequest.asObservable());

    fixture = TestBed.createComponent(OfferManagement);
    fixture.detectChanges();
    await settle();
    (root().querySelector('[aria-label="Edit Festive Bonanza"]') as HTMLButtonElement).click();
    await settle();

    expect(offers.loadOffer).toHaveBeenCalledWith(17);
    expect(text(root().querySelector('.offer-edit-state'))).toContain('Loading saved offer details');
    detailRequest.next(details);
    detailRequest.complete();
    await settle();

    expect(text(root().querySelector('#offer-form-title'))).toBe('Edit Offer');
    expect((root().querySelector('input[placeholder="e.g. Festive Bonanza"]') as HTMLInputElement).value).toBe('Fetched offer');
    expect((root().querySelector('input[placeholder="e.g. FESTIVE20"]') as HTMLInputElement).value).toBe('FETCHED20');
    expect(text(root().querySelector('[aria-labelledby="offer-products-heading"] .offer-selection__count'))).toBe('1 selected');
    expect(text(root().querySelector('[aria-labelledby="offer-categories-heading"] .offer-selection__count'))).toBe('1 selected');

    productRequest.next([PRODUCT]);
    productRequest.complete();
    categoryRequest.next([CATEGORY]);
    categoryRequest.complete();
    await settle();

    expect((root().querySelector('[aria-labelledby="offer-products-heading"] .offer-option input') as HTMLInputElement).checked).toBe(true);
    expect((root().querySelector('[aria-labelledby="offer-categories-heading"] .offer-option input') as HTMLInputElement).checked).toBe(true);
    expect(text(root().querySelector('[aria-labelledby="offer-products-heading"] .selected-items'))).toContain('Product Seven');
    expect(text(root().querySelector('[aria-labelledby="offer-categories-heading"] .selected-items'))).toContain('Category Four');
    expect((root().querySelector('.offer-upload--has-image img') as HTMLImageElement).src).toContain('https://images.example/offer.jpg');
    expect((root().querySelector('.offer-upload--banner img') as HTMLImageElement).src).toContain('https://images.example/banner.jpg');

    const nameInput = root().querySelector('input[placeholder="e.g. Festive Bonanza"]') as HTMLInputElement;
    nameInput.value = 'Updated offer';
    nameInput.dispatchEvent(new Event('input'));
    (root().querySelector('.offer-dialog__action-buttons button[type="submit"]') as HTMLButtonElement).click();
    await settle();

    expect(offers.save).toHaveBeenCalledWith(expect.objectContaining({
      id: 17,
      name: 'Updated offer',
      productIds: [7],
      categoryIds: [4],
      imageFile: null,
      bannerImageFile: null,
    }));
    expect(root().querySelector('.offer-dialog--form')).toBeNull();
  });
});
