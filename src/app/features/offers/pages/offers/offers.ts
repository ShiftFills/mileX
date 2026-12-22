import { CurrencyPipe, DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { APP_ROUTES } from '@core/constants/app-routes';
import { AuthService } from '@core/services/auth.service';
import { ProductCatalogService } from '@core/services/product-catalog.service';
import { ProductImageDisplayService, ProductImageSource } from '@core/services/product-image-display.service';
import { isS3ImageKey } from '@core/services/s3-image.service';
import { ToastService } from '@core/services/toast.service';
import { Alert } from '@shared/components/alert/alert';
import { Badge, BadgeTone } from '@shared/components/badge/badge';
import { LoadingSpinner } from '@shared/components/loading-spinner/loading-spinner';
import { Pagination } from '@shared/components/pagination/pagination';
import { Offer, OfferStatus } from '@shared/models';
import { OfferService, isPercentageOffer, offerTypeLabel } from '../../services/offer.service';

const STATUS_TONES: Record<OfferStatus, BadgeTone> = {
  Active: 'success',
  Inactive: 'neutral',
  Upcoming: 'info',
  Expired: 'neutral',
};
const COPIED_RESET_MS = 2000;
const BANNER_AUTOPLAY_MS = 6000;
const BANNER_SWIPE_DISTANCE = 40;

/** Offers per page. */
const PAGE_SIZE = 5;

/** One offer card: the offer, plus what the card shows about it. */
interface OfferCard {
  offer: Offer;
  percentage: boolean;
  typeLabel: string;
  /** Applicable Products on the card: "Realme Narzo 70", or "Realme Narzo 70 + 1 more" (the arrow opens them all). */
  productSummary: string;
  categories: string;
}

function offerCard(offer: Offer): OfferCard {
  const names = (targets: readonly { name: string }[]): string => targets.map((target) => target.name).join(', ');
  const categories = names(offer.categories);
  const [firstProduct] = offer.products;
  return {
    offer,
    percentage: isPercentageOffer(offer),
    typeLabel: offerTypeLabel(offer.offerType),
    // CHANGED: the first product (and how many more); the card's arrow opens all of them as product cards.
    productSummary: firstProduct
      ? offer.products.length > 1 ? `${firstProduct.name} + ${offer.products.length - 1} more` : firstProduct.name
      : '',
    categories,
  };
}

function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

@Component({
  selector: 'app-offers',
  imports: [Alert, Badge, CurrencyPipe, DatePipe, DecimalPipe, LoadingSpinner, Pagination, RouterLink],
  providers: [ProductImageDisplayService],
  templateUrl: './offers.html',
  styleUrl: './offers.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Offers {
  protected readonly routes = APP_ROUTES;
  private readonly auth = inject(AuthService);
  private readonly offerService = inject(OfferService);
  private readonly catalog = inject(ProductCatalogService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly images = inject(ProductImageDisplayService);
  /** Id of the offer whose code was just copied (drives the "Copied" feedback). */
  protected readonly copiedId = signal<string | null>(null);
  private resetTimer?: ReturnType<typeof setTimeout>;

  // ---- Offers (offer_discount/get): signed-in customers only ----
  // CHANGED (new): the page lists offer_discount/get instead of demo offers. The API needs a customer's token, so a
  // guest (or a non-customer account) is asked to sign in as a customer instead.
  protected readonly isSignedIn = this.auth.isAuthenticated;
  protected readonly isCustomer = computed(() => this.auth.user()?.userType?.trim().toUpperCase() === 'CUSTOMER');
  protected readonly status = signal<'idle' | 'loading' | 'success' | 'error'>('idle');
  protected readonly error = signal('');
  private readonly offers = signal<readonly Offer[]>([]);
  protected readonly offerCount = computed(() => this.offers().length);
  private readonly bannerOffers = computed(() =>
    this.offers().filter((offer) => offer.status === 'Active' && this.hasBannerImage(offer)),
  );
  protected readonly banners = computed(() =>
    this.bannerOffers().filter((offer) => {
      const source = this.bannerImageSource(offer);
      return !!this.images.src(source) || this.images.loading(source);
    }),
  );
  protected readonly bannerIndex = signal(0);
  protected readonly currentBannerIndex = computed(() =>
    Math.min(this.bannerIndex(), Math.max(0, this.banners().length - 1)),
  );
  protected readonly autoplay = computed(() => this.banners().length > 1 && !prefersReducedMotion());
  protected readonly paused = computed(() => this.userPaused() || this.hovered() || this.focused());
  protected readonly trackTransform = computed(() => `translateX(${this.currentBannerIndex() * -100}%)`);
  protected readonly userPaused = signal(false);
  private readonly hovered = signal(false);
  private readonly focused = signal(false);
  private swipeStartX: number | null = null;
  private request?: Subscription;

  // ---- Paging over every offer loaded ----
  protected readonly page = signal(1);
  protected readonly pageSize = PAGE_SIZE;
  protected readonly currentPage = computed(() =>
    Math.min(this.page(), Math.max(1, Math.ceil(this.offerCount() / PAGE_SIZE))),
  );
  protected readonly cards = computed(() => {
    const start = (this.currentPage() - 1) * PAGE_SIZE;
    return this.offers()
      .slice(start, start + PAGE_SIZE)
      .map(offerCard);
  });

  constructor() {
    effect(() => {
      const bannerSources = this.bannerOffers().map((offer) => this.bannerImageSource(offer));
      const cardOffers = this.cards().map((card) => this.offerImageSource(card.offer));
      const sources = [...bannerSources, ...cardOffers];
      untracked(() => this.images.show(sources));
    });
    effect((onCleanup) => {
      const index = this.currentBannerIndex();
      if (!this.autoplay() || this.paused()) return;
      const timer = setTimeout(() => this.showBanner(index + 1), BANNER_AUTOPLAY_MS);
      onCleanup(() => clearTimeout(timer));
    });
    if (this.isCustomer()) this.load();
  }

  protected statusTone(status: OfferStatus): BadgeTone {
    return STATUS_TONES[status];
  }

  protected retry(): void {
    if (this.status() !== 'loading') this.load();
  }

  protected setPage(page: number): void {
    this.page.set(page);
  }

  protected showBanner(index: number): void {
    const count = this.banners().length;
    if (count) this.bannerIndex.set(((index % count) + count) % count);
  }

  protected previousBanner(): void {
    this.showBanner(this.currentBannerIndex() - 1);
  }

  protected nextBanner(): void {
    this.showBanner(this.currentBannerIndex() + 1);
  }

  protected toggleBannerPause(): void {
    this.userPaused.update((paused) => !paused);
  }

  protected setBannerHovered(hovered: boolean): void {
    this.hovered.set(hovered);
  }

  protected onBannerFocusIn(): void {
    this.focused.set(true);
  }

  protected onBannerFocusOut(event: FocusEvent): void {
    const carousel = event.currentTarget;
    const next = event.relatedTarget;
    if (!(carousel instanceof Node) || !(next instanceof Node) || !carousel.contains(next)) this.focused.set(false);
  }

  protected onBannerPointerDown(event: PointerEvent): void {
    this.swipeStartX = event.pointerType === 'mouse' ? null : event.clientX;
  }

  protected onBannerPointerUp(event: PointerEvent): void {
    if (this.swipeStartX === null) return;
    const distance = event.clientX - this.swipeStartX;
    this.swipeStartX = null;
    if (Math.abs(distance) < BANNER_SWIPE_DISTANCE) return;
    if (distance < 0) this.nextBanner();
    else this.previousBanner();
  }

  protected onBannerPointerCancel(): void {
    this.swipeStartX = null;
  }

  protected async copyCode(offer: Offer): Promise<void> {
    try {
      await navigator.clipboard.writeText(offer.code);
    } catch {
      this.toast.showError('Could not copy the offer code. Select and copy it manually.');
      return;
    }
    this.copiedId.set(offer.id);
    clearTimeout(this.resetTimer);
    this.resetTimer = setTimeout(() => this.copiedId.set(null), COPIED_RESET_MS);
    this.toast.showSuccess('Offer code copied to clipboard.');
  }

  protected bannerImageUrl(offer: Offer): string | null {
    return this.images.src(this.bannerImageSource(offer));
  }

  protected bannerImageLoading(offer: Offer): boolean {
    return this.images.loading(this.bannerImageSource(offer));
  }

  protected bannerImageFailed(offer: Offer, source: string): void {
    this.images.failed(this.bannerImageSource(offer), source);
  }

  protected offerImageUrl(offer: Offer): string | null {
    return this.images.src(this.offerImageSource(offer));
  }

  protected offerImageLoading(offer: Offer): boolean {
    return this.images.loading(this.offerImageSource(offer));
  }

  protected offerImageFailed(offer: Offer, source: string): void {
    this.images.failed(this.offerImageSource(offer), source);
  }

  /** Reads every offer (one call per 50 rows); a failure shows the API's message with Try again. */
  private load(): void {
    this.request?.unsubscribe();
    this.status.set('loading');
    this.error.set('');
    this.request = this.offerService
      .loadOffers()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (offers) => {
          this.offers.set(offers);
          this.status.set('success');
        },
        error: (error: unknown) => {
          const message = this.catalog.getErrorMessage(error);
          this.error.set(message);
          this.status.set('error');
          this.toast.showError(message);
        },
      });
  }

  private hasBannerImage(offer: Offer): boolean {
    return !!(offer.bannerImageUrl || offer.bannerImage);
  }

  private bannerImageSource(offer: Offer): ProductImageSource {
    return this.imageSource(offer.bannerImage, offer.bannerImageUrl);
  }

  private offerImageSource(offer: Offer): ProductImageSource {
    return this.imageSource(offer.offerImage, offer.offerImageUrl);
  }

  private imageSource(imageValue: string | undefined, imageUrlValue: string | undefined): ProductImageSource {
    const image = imageValue ?? '';
    const imageUrl = imageUrlValue || (/^https?:\/\//i.test(image) ? image : undefined);
    return {
      imageKey: !imageUrl && isS3ImageKey(image) ? image : undefined,
      imagePath: !imageUrl && !isS3ImageKey(image) ? image : undefined,
      imageUrl,
    };
  }
}
