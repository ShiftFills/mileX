import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { APP_ROUTES } from '@core/constants/app-routes';
import { AuthService } from '@core/services/auth.service';
// CHANGED (new)
import { ProductImageDisplayService } from '@core/services/product-image-display.service';
import { BrandLogoDisplay } from '../../services/brand-logo-display.service';

@Component({
  selector: 'app-footer',
  imports: [RouterLink],
  templateUrl: './footer.html',
  styleUrl: './footer.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // CHANGED (new): the store header's logo (BrandLogoDisplay signs an S3 key through ProductImageDisplayService).
  providers: [ProductImageDisplayService, BrandLogoDisplay],
})
export class Footer {
  private readonly auth = inject(AuthService);
  protected readonly year = new Date().getFullYear();
  protected readonly routes = APP_ROUTES;
  /** The active logo from Logo Management, as the store header shows it; null shows the default MileX logo. */
  // CHANGED (new): the user asked for the footer logo to change with the header's.
  protected readonly brandLogo = inject(BrandLogoDisplay);
  /** My Orders (customer login only): shown to customers and visitors, not to Admin or Seller accounts. */
  // CHANGED (new)
  protected readonly showMyOrders = computed(
    () => !this.auth.isAuthenticated() || this.auth.user()?.userType?.trim().toUpperCase() === 'CUSTOMER',
  );
}
