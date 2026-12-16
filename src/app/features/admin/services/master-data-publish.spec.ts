// CHANGED (new): every Admin master data service tells the app's other open tabs about a saved insert, update or
// delete (MasterDataSyncService.publish), and only about a saved one.
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Observable } from 'rxjs';
import { AuthService } from '@core/services/auth.service';
import { MasterDataKind, MasterDataSyncService } from '@core/services/master-data-sync.service';
import { BrandFormValue, BrandManagementService } from './brand-management.service';
import { BusinessTypeManagementService } from './business-type-management.service';
import { CategoryFormValue, CategoryManagementService } from './category-management.service';
import { ColourManagementService } from './colour-management.service';
import { MaterialManagementService } from './material-management.service';
import { SizeManagementService } from './size-management.service';
import { SubcategoryFormValue, SubcategoryManagementService } from './subcategory-management.service';
import { TaxRateManagementService } from './tax-rate-management.service';

const ADMIN_USER_ID = 3;
const CATEGORY: CategoryFormValue = { name: 'Fashion', parentId: null, description: '', image: null, status: 'Active' };
const SUBCATEGORY: SubcategoryFormValue = { name: 'Shirts', categoryId: 1, status: 'Active' };
const BRAND: BrandFormValue = {
  name: 'Acme', description: '', logo: null, status: 'ACTIVE', categoryId: 1, subCategoryId: 2,
};

/** Each service's insert, update and delete, with the kind it names to the other tabs. */
const CASES: { kind: MasterDataKind; writes: () => Observable<string>[] }[] = [
  {
    kind: 'categories',
    writes: () => {
      const service = TestBed.inject(CategoryManagementService);
      return [service.insertCategory(CATEGORY), service.updateCategory(5, CATEGORY), service.deleteCategory(5)];
    },
  },
  {
    kind: 'subcategories',
    writes: () => {
      const service = TestBed.inject(SubcategoryManagementService);
      return [
        service.insertSubcategory(SUBCATEGORY),
        service.updateSubcategory(2, SUBCATEGORY),
        service.deleteSubcategory({ id: 2, categoryId: 1 }),
      ];
    },
  },
  {
    kind: 'brands',
    writes: () => {
      const service = TestBed.inject(BrandManagementService);
      return [
        service.insertBrand(BRAND),
        service.updateBrand(7, BRAND),
        service.deleteBrand({ id: 7, categoryId: 1, subCategoryId: 2 }),
      ];
    },
  },
  {
    kind: 'colours',
    writes: () => {
      const service = TestBed.inject(ColourManagementService);
      return [service.insertColour('Red'), service.updateColour(4, 'Crimson'), service.deleteColour(4)];
    },
  },
  {
    kind: 'sizes',
    writes: () => {
      const service = TestBed.inject(SizeManagementService);
      return [service.insertSize('XL'), service.updateSize(6, 'XXL'), service.deleteSize(6)];
    },
  },
  {
    kind: 'materials',
    writes: () => {
      const service = TestBed.inject(MaterialManagementService);
      return [service.insertMaterial('Cotton'), service.updateMaterial(8, 'Linen'), service.deleteMaterial(8)];
    },
  },
  {
    kind: 'taxRates',
    writes: () => {
      const service = TestBed.inject(TaxRateManagementService);
      return [service.insertTaxRate(18), service.updateTaxRate(9, 12), service.deleteTaxRate(9)];
    },
  },
  {
    kind: 'businessTypes',
    writes: () => {
      const service = TestBed.inject(BusinessTypeManagementService);
      return [
        service.insertBusinessType('Retailer'),
        service.updateBusinessType(10, 'Wholesaler'),
        service.deleteBusinessType(10),
      ];
    },
  },
];

function tokenWithClaims(claims: Record<string, unknown>): string {
  return `header.${btoa(JSON.stringify(claims)).replace(/=/g, '')}.signature`;
}

describe('Admin master data services tell the other tabs', () => {
  let http: HttpTestingController;
  let publish: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    publish = vi.spyOn(TestBed.inject(MasterDataSyncService), 'publish');
    TestBed.inject(AuthService).setSession(
      { id: String(ADMIN_USER_ID), email: '', firstName: 'admin', lastName: '', userType: 'ADMIN' },
      tokenWithClaims({ USER_ID: ADMIN_USER_ID, ADMIN_ID: 1 }),
    );
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
    sessionStorage.clear();
  });

  for (const { kind, writes } of CASES) {
    it(`names "${kind}" after each saved insert, update and delete, once the API confirmed it`, () => {
      for (const write of writes()) {
        publish.mockClear();
        let saved = false;
        write.subscribe(() => (saved = true));
        const [request] = http.match(() => true);
        expect(request).toBeDefined();
        expect(publish).not.toHaveBeenCalled();

        request.flush({ status: 'SUCCESS' });

        expect(saved).toBe(true);
        expect(publish).toHaveBeenCalledExactlyOnceWith(kind);
      }
    });

    it(`names nothing when "${kind}" could not be saved`, () => {
      for (const write of writes()) {
        write.subscribe({ error: () => undefined });
        http.match(() => true).forEach((request) => request.flush({ status: 'FAILED', message: 'Refused' }));
      }
      for (const write of writes()) {
        write.subscribe({ error: () => undefined });
        http.match(() => true).forEach((request) =>
          request.flush({ message: 'Server error' }, { status: 500, statusText: 'Server Error' }),
        );
      }

      expect(publish).not.toHaveBeenCalled();
    });
  }
});
