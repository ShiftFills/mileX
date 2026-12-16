import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { AuthService } from '@core/services/auth.service';
import { ProductImageDisplayService, ProductImageSource } from '@core/services/product-image-display.service';
import { LogoManagementService, logoImageUrl } from '@features/admin/services/logo-management.service';

/**
 * The store logo as the storefront header and footer and the Admin and Seller toolbars show it: the active logo from
 * Logo Management (its LOGO_URL, which logoImageUrl versions by UPDATED_AT against the browser cache), its stored S3
 * key once that URL fails, else null for the default MileX logo. Provided per component, next to the component's
 * ProductImageDisplayService.
 */
// CHANGED (new): the header's logo code, moved here so the footer shows the same logo (the user's request).
// CHANGED: the Admin and Seller toolbars use it too (the user's request).
@Injectable()
export class BrandLogoDisplay {
  private readonly auth = inject(AuthService);
  private readonly logos = inject(LogoManagementService);
  private readonly productImages = inject(ProductImageDisplayService);
  /** LOGO_URLs the browser could not display: the logo's stored S3 key is shown instead. */
  private readonly failedLogoUrls = signal<ReadonlySet<string>>(new Set());
  /** Where the active logo's image comes from: its LOGO_URL, else (once that failed) its stored S3 key. */
  private readonly source = computed<ProductImageSource | null>(() => {
    const logo = this.logos.activeLogo();
    if (!logo) return null;
    const url = logoImageUrl(logo);
    if (url && !this.failedLogoUrls().has(url)) return { imageUrl: url };
    // No LOGO_URL: the stored LOGO (S3 key); an invalid or failed LOGO_URL: that key, else the default logo.
    return logo.logoUrl ? logo.fallbackImageSource : logo.imageSource;
  });
  /**
   * The active logo's image; null shows the default MileX logo (no active logo, not loaded yet, `logo/get` refused,
   * or its image cannot be displayed).
   */
  readonly src = computed(() => {
    const source = this.source();
    return source ? this.productImages.src(source) : null;
  });

  constructor() {
    // The active logo, once per session (guest / signed in): the service shares it app-wide, so the header, the
    // footer and moving between pages make no new request.
    effect(() => {
      this.auth.isAuthenticated();
      this.auth.userId();
      untracked(() => this.logos.loadActiveLogo());
    });
    effect(() => {
      const source = this.source();
      if (source) untracked(() => this.productImages.show([source]));
    });
  }

  /** The active logo's image did not display: its stored S3 key, else the default logo. */
  failed(src: string): void {
    const logo = this.logos.activeLogo();
    const source = this.source();
    if (!logo || !source) return;
    this.productImages.failed(source, src);
    if (logoImageUrl(logo) === src) this.failedLogoUrls.update((urls) => new Set(urls).add(src));
  }
}
