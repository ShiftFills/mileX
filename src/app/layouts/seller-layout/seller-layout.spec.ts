// CHANGED (new): the Seller Center toolbar logo (onboarding, verification pending, rejected).
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from '@core/services/auth.service';
import { LogoManagementService } from '@features/admin/services/logo-management.service';
import { SellerLayout } from './seller-layout';

describe('SellerLayout toolbar logo', () => {
  const HOME_URL = '/api/logo/get?id=-1&status=1';
  const LOGO_URL = 'https://cdn.example.com/organization-logo/brand.png';
  const UPDATED_AT = '2026-12-12T14:15:34.000Z';
  let fixture: ComponentFixture<SellerLayout>;
  let http: HttpTestingController;
  let auth: AuthService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SellerLayout],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthService);
    auth.setSession(
      { id: '61', email: '', firstName: 'Ravi', lastName: '', userName: 'Ravi', userType: 'SELLER', userTypeId: 2 },
      `header.${btoa(JSON.stringify({ USER_ID: 61 })).replace(/=/g, '')}.signature`,
    );
    fixture = TestBed.createComponent(SellerLayout);
    fixture.detectChanges();
  });

  afterEach(() => {
    http.verify();
    auth.clearSession();
  });

  const brand = (): HTMLAnchorElement =>
    (fixture.nativeElement as HTMLElement).querySelector('.seller-portal__brand')!;

  function expectWordmark(): void {
    expect(brand().querySelector('img')).toBeNull();
    expect(brand().textContent?.replace(/\s+/g, '')).toBe('milexSELLERCENTER');
    expect(brand().classList.contains('has-custom-logo')).toBe(false);
  }

  it('shows the newest active logo above SELLER CENTER, the milex wordmark until then', () => {
    expectWordmark();

    http.expectOne(HOME_URL).flush({
      success: true,
      data: [{ ORG_LOGO_ID: 6, LOGO: 'organization-logo/brand.png', LOGO_URL, UPDATED_AT, STATUS: 1 }],
    });
    fixture.detectChanges();

    const image = brand().querySelector('img');
    expect(image?.getAttribute('src')).toBe(`${LOGO_URL}?v=${Date.parse(UPDATED_AT)}`);
    expect(image?.getAttribute('alt')).toBe('MileX');
    expect(brand().querySelector('span')).toBeNull();
    expect(brand().querySelector('small')?.textContent?.trim()).toBe('SELLER CENTER');
    expect(brand().classList.contains('has-custom-logo')).toBe(true);
  });

  it('goes back to the wordmark when the logo is deleted', () => {
    http.expectOne(HOME_URL).flush({
      success: true,
      data: [{ ORG_LOGO_ID: 6, LOGO: 'organization-logo/brand.png', LOGO_URL, UPDATED_AT, STATUS: 1 }],
    });
    fixture.detectChanges();
    expect(brand().querySelector('img')).not.toBeNull();

    TestBed.inject(LogoManagementService).useLogoList([]);
    fixture.detectChanges();
    expectWordmark();
  });
});
