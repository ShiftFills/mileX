import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { APP_ROUTES } from '@core/constants/app-routes';
import { AuthService } from '@core/services/auth.service';

/** One entry of the account navigation: its screen and a 24×24 line icon (the header account menu's icons). */
interface AccountNavLink {
  label: string;
  path: string;
  icon: string;
}

// CHANGED: the account navigation is this layout's own (it was the shared Sidebar, whose plain look the Seller area
// keeps). Same icons as the header's account menu.
const ICONS = {
  profile: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21a8 8 0 0 1 16 0',
  orders: 'M3 4h18v4H3zM5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4',
  addresses: 'M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11ZM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  wishlist: 'M12 20s-7-4.4-9.2-8.7A5 5 0 0 1 12 6a5 5 0 0 1 9.2 5.3C19 15.6 12 20 12 20Z',
  offers:
    'M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4ZM7.5 7.5h.01',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17h.01',
} as const;

/**
 * Nested inside MainLayout: the signed-in account area. A navigation of the account's screens (a sidebar from tablet
 * width, a row of tabs on phones) beside the screen.
 */
@Component({
  selector: 'app-account-layout',
  imports: [RouterLink, RouterLinkActive, RouterOutlet],
  templateUrl: './account-layout.html',
  styleUrl: './account-layout.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccountLayout {
  private readonly auth = inject(AuthService);
  // CHANGED: Orders (My Orders, customer login only) is listed for customer accounts only.
  // CHANGED: icons, the header's names (My Profile, My Orders, My Addresses), and Wishlist, Offers & Discounts and
  // Help & Support (as in the header's account menu). Profile, Addresses and Orders open the same screens as before.
  protected readonly links = computed<AccountNavLink[]>(() => [
    { label: 'My Profile', path: `${APP_ROUTES.account}/profile`, icon: ICONS.profile },
    ...(this.auth.user()?.userType?.trim().toUpperCase() === 'CUSTOMER'
      ? [{ label: 'My Orders', path: APP_ROUTES.orders, icon: ICONS.orders }]
      : []),
    { label: 'My Addresses', path: APP_ROUTES.addresses, icon: ICONS.addresses },
    { label: 'Wishlist', path: APP_ROUTES.wishlist, icon: ICONS.wishlist },
    { label: 'Offers & Discounts', path: APP_ROUTES.offers, icon: ICONS.offers },
    { label: 'Help & Support', path: APP_ROUTES.support, icon: ICONS.help },
  ]);
}
