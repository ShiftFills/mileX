// CHANGED (new): the account area's navigation.
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthService } from '@core/services/auth.service';
import { AccountLayout } from './account-layout';

@Component({ template: '<p class="account-screen">Screen</p>' })
class AccountScreen {}

function tokenWithClaims(claims: Record<string, unknown>): string {
  return `header.${btoa(JSON.stringify(claims)).replace(/=/g, '')}.signature`;
}

describe('AccountLayout', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          {
            path: 'account',
            component: AccountLayout,
            children: [
              { path: 'profile', component: AccountScreen },
              { path: 'addresses', component: AccountScreen },
            ],
          },
        ]),
      ],
    });
  });

  afterEach(() => localStorage.clear());

  function signIn(userType: string): void {
    TestBed.inject(AuthService).setSession(
      { id: '21', email: '', firstName: 'priya', lastName: '', userName: 'priya', userType },
      tokenWithClaims({ USER_ID: 21 }),
    );
  }

  async function open(url: string): Promise<HTMLElement> {
    const harness = await RouterTestingHarness.create(url);
    harness.detectChanges();
    return harness.routeNativeElement as HTMLElement;
  }

  const links = (root: HTMLElement): string[][] =>
    Array.from(root.querySelectorAll('.account-nav a'), (link) => [
      (link.textContent ?? '').trim(),
      link.getAttribute('href') ?? '',
    ]);

  it('lists the account screens with icons, and marks the current one', async () => {
    signIn('CUSTOMER');
    const root = await open('/account/profile');

    expect(links(root)).toEqual([
      ['My Profile', '/account/profile'],
      ['My Orders', '/orders'],
      ['My Addresses', '/account/addresses'],
      ['Wishlist', '/wishlist'],
      ['Offers & Discounts', '/offers'],
      ['Help & Support', '/help'],
    ]);
    expect(root.querySelectorAll('.account-nav a svg')).toHaveLength(6);
    const active = root.querySelector('.account-nav a.is-active');
    expect(active?.textContent?.trim()).toBe('My Profile');
    expect(active?.getAttribute('aria-current')).toBe('page');
    expect(root.querySelector('.account__content .account-screen')).toBeTruthy();
  });

  it('marks My Addresses on the addresses screen', async () => {
    signIn('CUSTOMER');
    const root = await open('/account/addresses');
    expect(root.querySelector('.account-nav a.is-active')?.textContent?.trim()).toBe('My Addresses');
  });

  it('lists My Orders for customer accounts only', async () => {
    signIn('SELLER');
    const root = await open('/account/profile');
    expect(links(root).map(([label]) => label)).toEqual([
      'My Profile', 'My Addresses', 'Wishlist', 'Offers & Discounts', 'Help & Support',
    ]);
  });
});
