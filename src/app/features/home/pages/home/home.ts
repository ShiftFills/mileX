import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { EMPTY, catchError, interval, tap } from 'rxjs';
import { APP_ROUTES } from '@core/constants/app-routes';
import { Banner, BannerLinkTarget, BannerService, bannerLinkTarget } from '@core/services/banner.service';
import { ProductCatalogService, ProductLookupOption } from '@core/services/product-catalog.service';
import { ProductImageDisplayService } from '@core/services/product-image-display.service';
import { Deal } from '@shared/models';
import { DealsService } from '@features/offers/services/deals.service';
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
  private readonly dealsService = inject(DealsService);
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
  protected readonly highestPriorityDeal = signal<Deal | null>(null);
  protected readonly dealsStatus = signal<'loading' | 'success' | 'error'>('loading');
  protected readonly dealsError = signal<string | null>(null);
  private readonly currentTime = signal(Date.now());
  protected readonly featuredDeal = computed(() => {
    const featured = this.highestPriorityDeal();
    return featured && this.isDealActive(featured) ? featured : null;
  });

  constructor() {
    this.loadCategories();
    this.loadPromoBanners();
    this.loadCategoryBanners();
    this.loadDeals();
    interval(1000).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.currentTime.set(Date.now()));
  }

  protected retryCategories(): void {
    this.loadCategories();
  }

  protected retryPromoBanners(): void {
    this.loadPromoBanners();
  }

  protected retryDeals(): void {
    this.loadDeals();
  }

  protected discountLabel(deal: Deal): string {
    return /percent/i.test(deal.type)
      ? `${deal.discountValue.toLocaleString('en-IN', { maximumFractionDigits: 2 })}% off`
      : `${this.currency(deal.discountValue)} off`;
  }

  protected currency(value: number): string {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(value);
  }

  protected countdownParts(deal: Deal | null): Array<{ label: string; value: string }> {
    const end = deal ? Date.parse(deal.endDate) : Number.NaN;
    const secondsLeft = Number.isFinite(end) ? Math.max(0, Math.floor((end - this.currentTime()) / 1000)) : 0;
    const days = Math.floor(secondsLeft / 86400);
    const hours = Math.floor((secondsLeft % 86400) / 3600);
    const minutes = Math.floor((secondsLeft % 3600) / 60);
    const seconds = secondsLeft % 60;
    return [
      { label: 'Days', value: String(days).padStart(2, '0') },
      { label: 'Hour', value: String(hours).padStart(2, '0') },
      { label: 'Min', value: String(minutes).padStart(2, '0') },
      { label: 'Sec', value: String(seconds).padStart(2, '0') },
    ];
  }

  protected expiryLabel(deal: Deal): string {
    const end = Date.parse(deal.endDate);
    return Number.isFinite(end) ? new Date(end).toLocaleDateString('en-IN') : `${deal.remainingDays} days remaining`;
  }

  private isDealActive(deal: Deal): boolean {
    const end = Date.parse(deal.endDate);
    return !Number.isFinite(end) || end > this.currentTime();
  }

  private loadDeals(): void {
    this.dealsStatus.set('loading');
    this.dealsError.set(null);
    this.dealsService.loadHomeDeals().pipe(
      tap((response) => {
        this.highestPriorityDeal.set(response.highestPriorityOffer);
        this.dealsStatus.set('success');
      }),
      catchError((error: unknown) => {
        this.dealsError.set(this.dealsService.getErrorMessage(error));
        this.dealsStatus.set('error');
        return EMPTY;
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe();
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
