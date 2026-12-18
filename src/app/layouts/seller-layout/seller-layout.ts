import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router, RouterLink, RouterOutlet } from '@angular/router';
import { APP_ROUTES } from '@core/constants/app-routes';
import { AuthService } from '@core/services/auth.service';
import { ProductImageDisplayService } from '@core/services/product-image-display.service';
import { Sidebar, SidebarLink } from '../components/sidebar/sidebar';
import { BrandLogoDisplay } from '../services/brand-logo-display.service';

@Component({
  selector: 'app-seller-layout',
  imports: [RouterLink, RouterOutlet, Sidebar],
  templateUrl: './seller-layout.html',
  styleUrl: './seller-layout.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // CHANGED (new): the toolbar logo, as the Admin toolbar and the store header show it.
  providers: [ProductImageDisplayService, BrandLogoDisplay],
})
export class SellerLayout {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  /** The logo from Logo Management (the newest active logo); null keeps the "milex" wordmark. */
  // CHANGED (new): the user's request (Seller Center: onboarding, verification pending, rejected).
  protected readonly brandLogo = inject(BrandLogoDisplay);

  protected readonly user = this.auth.user;
  protected readonly links: SidebarLink[] = [
    { label: 'Dashboard', path: APP_ROUTES.sellerDashboard, icon: 'dashboard' },
  ];

  protected logout(): void {
    // CHANGED: logout (was clearSession): also ends the login's refresh cookie and its "Remember me", in every tab.
    this.auth.logout();
    void this.router.navigateByUrl(APP_ROUTES.login);
  }
}
