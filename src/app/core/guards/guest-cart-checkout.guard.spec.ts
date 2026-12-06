import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot, UrlTree, convertToParamMap, provideRouter } from '@angular/router';
import { STORAGE_KEYS } from '../constants/storage-keys';
import { AuthService } from '../services/auth.service';
import { CartService } from '../services/cart.service';
import { guestCartCheckoutGuard } from './guest-cart-checkout.guard';

// CHANGED (new)
describe('guestCartCheckoutGuard', () => {
  function check(queryParams: Record<string, string> = {}): boolean | UrlTree {
    const route = { queryParamMap: convertToParamMap(queryParams) } as ActivatedRouteSnapshot;
    return TestBed.runInInjectionContext(() =>
      guestCartCheckoutGuard(route, {} as RouterStateSnapshot),
    ) as boolean | UrlTree;
  }
  const url = (result: boolean | UrlTree): string => TestBed.inject(Router).serializeUrl(result as UrlTree);

  function addGuestRow(): void {
    TestBed.inject(CartService).addGuestItem({
      product: { id: '5', name: 'Shirt', description: '', price: 500, currency: 'INR', imageUrl: '', category: '', inStock: true },
      quantity: 1,
      guest: { variantId: 6, sellerId: 44, sizeId: 2, unitPrice: 500, addedAt: 1 },
    });
  }

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
  });

  afterEach(() => localStorage.clear());

  it('lets checkout open when the cart has no guest rows, or for a single-product order', () => {
    expect(check()).toBe(true);
    addGuestRow();
    expect(check({ cartId: '150' })).toBe(true);
  });

  it('sends a guest with guest rows to Login, back to the cart to move them and continue', () => {
    addGuestRow();
    expect(url(check())).toBe('/auth/login?returnUrl=%2Fcart%3Fcheckout%3D1');
    expect(localStorage.getItem(STORAGE_KEYS.guestCart)).not.toBeNull();
  });

  it('sends a signed-in customer with guest rows to the cart to move them first', () => {
    addGuestRow();
    TestBed.inject(AuthService).setSession(
      { id: '3', email: '', firstName: 'customer', lastName: '', userType: 'CUSTOMER' },
      `header.${btoa(JSON.stringify({ USER_ID: 3, CUSTOMER_ID: 4 })).replace(/=/g, '')}.signature`,
    );
    expect(url(check())).toBe('/cart?checkout=1');
  });
});
