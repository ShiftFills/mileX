import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { EMPTY, catchError, tap } from 'rxjs';
import { APP_ROUTES } from '@core/constants/app-routes';
import { Banner, BannerLinkTarget, BannerService, bannerLinkTarget } from '@core/services/banner.service';
import { ProductCatalogService, ProductLookupOption } from '@core/services/product-catalog.service';
import { ProductImageDisplayService } from '@core/services/product-image-display.service';
import { HeroBanner } from '../../components/hero-banner/hero-banner';
import { HomeShowcases } from '../../components/home-showcases/home-showcases';
import { SupplierInquiry } from '../../components/supplier-inquiry/supplier-inquiry';

@Component({
  selector: 'app-home',
  imports: [HeroBanner, HomeShowcases, RouterLink, SupplierInquiry],
  templateUrl: './home.html',
  styleUrl: './home.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // CHANGED (new): each category's own image (CATEGORY_IMAGE's signed S3 URL), as Category Management shows it.
  providers: [ProductImageDisplayService],
})
export class Home {
  private readonly productCatalog = inject(ProductCatalogService);
  private readonly bannerService = inject(BannerService);
  private readonly destroyRef = inject(DestroyRef);
  // CHANGED (new)
  protected readonly categoryImages = inject(ProductImageDisplayService);
  protected readonly routes = APP_ROUTES;
  protected readonly categories = signal<ProductLookupOption[]>([]);
  protected readonly categoriesStatus = signal<'loading' | 'success' | 'error'>('loading');
  protected readonly categoriesError = signal<string | null>(null);
  protected readonly promoBanners = signal<Banner[]>([]);
  protected readonly promoBannersStatus = signal<'loading' | 'success' | 'error'>('loading');
  protected readonly promoBannersError = signal<string | null>(null);
  protected readonly categoryBanners = signal<Banner[]>([]);

  constructor() {
    this.loadCategories();
    this.loadPromoBanners();
    this.loadCategoryBanners();
  }

  protected retryCategories(): void {
    this.loadCategories();
  }

  protected retryPromoBanners(): void {
    this.loadPromoBanners();
  }

  protected promoLink(banner: Banner): BannerLinkTarget | null {
    return bannerLinkTarget(banner.buttonUrl);
  }

  protected promoImageLabel(banner: Banner): string {
    return [banner.title, banner.subtitle, banner.description, banner.buttonText].filter(Boolean).join('. ');
  }

  private loadCategories(): void {
    this.categoriesStatus.set('loading');
    this.categoriesError.set(null);
    this.productCatalog.loadCategories().pipe(
      tap((categories) => {
        this.categories.set(categories);
        this.categoriesStatus.set('success');
        // CHANGED (new): one signed-URL request per distinct image key; URLs cached app-wide make none.
        this.categoryImages.show(categories);
      }),
      catchError((error: unknown) => {
        this.categoriesError.set(this.productCatalog.getErrorMessage(error));
        this.categoriesStatus.set('error');
        return EMPTY;
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe();
  }

  private loadPromoBanners(): void {
    this.promoBannersStatus.set('loading');
    this.promoBannersError.set(null);
    this.bannerService.loadActiveByType('promo_card').pipe(
      tap((banners) => {
        this.promoBanners.set(banners);
        this.promoBannersStatus.set('success');
        this.categoryImages.show(banners);
      }),
      catchError((error: unknown) => {
        this.promoBannersError.set(this.bannerService.getErrorMessage(error, 'Promo banners could not be loaded.'));
        this.promoBannersStatus.set('error');
        return EMPTY;
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe();
  }

  private loadCategoryBanners(): void {
    this.bannerService.loadActiveByType('category').pipe(
      tap((banners) => {
        this.categoryBanners.set(banners);
        this.categoryImages.show(banners);
      }),
      catchError(() => EMPTY),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe();
  }
}
