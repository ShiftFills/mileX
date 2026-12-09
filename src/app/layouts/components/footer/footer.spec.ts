import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Footer } from './footer';

// CHANGED (new): the footer shows the store header's logo (the active logo from Logo Management).
describe('Footer brand logo', () => {
  const DEFAULT_LOGO = 'images/Link%20-%20Brand%20Logo.svg';
  const LOGO_URL = 'https://cdn.example.com/organization-logo/brand.png';
  const LOGOS_URL = '/api/logo/get?id=-1&status=1';
  let http: HttpTestingController;

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [Footer],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
  });

  async function createFooter() {
    const fixture = TestBed.createComponent(Footer);
    await fixture.whenStable();
    const brand = () => (fixture.nativeElement as HTMLElement).querySelector('.store-footer__brand') as HTMLAnchorElement;
    return { fixture, brand };
  }

  it('shows the newest active logo, versioned by its last change, and marks it as a custom logo', async () => {
    const { fixture, brand } = await createFooter();
    expect(brand().querySelector('img')?.getAttribute('src')).toBe(DEFAULT_LOGO);

    http.expectOne(LOGOS_URL).flush({
      success: true,
      data: [{ ORG_LOGO_ID: 3, LOGO: 'organization-logo/brand.png', LOGO_URL, STATUS: 1, UPDATED_AT: '2026-12-09T11:09:00.000Z' }],
    });
    await fixture.whenStable();

    expect(brand().querySelector('img')?.getAttribute('src')).toBe(`${LOGO_URL}?v=${Date.parse('2026-12-09T11:09:00.000Z')}`);
    expect(brand().classList.contains('has-custom-logo')).toBe(true);
  });

  it('keeps the default logo when there is no active logo', async () => {
    const { fixture, brand } = await createFooter();
    http.expectOne(LOGOS_URL).flush({ success: true, count: 0, data: [] });
    await fixture.whenStable();

    expect(brand().querySelector('img')?.getAttribute('src')).toBe(DEFAULT_LOGO);
    expect(brand().classList.contains('has-custom-logo')).toBe(false);
  });
});
