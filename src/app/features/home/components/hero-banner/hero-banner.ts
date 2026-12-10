import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink, UrlTree } from '@angular/router';
import { Banner, BannerService, bannerHasImage, bannerLinkTarget } from '@core/services/banner.service';
import { ProductImageDisplayService } from '@core/services/product-image-display.service';

// CHANGED: the Home hero carousel loads only active hero_slider banners from banner/get.

/** Where a slide's button goes: an in-app route (opened by the router) or an http(s) page (new tab). */
type SlideLink = { kind: 'internal'; tree: UrlTree } | { kind: 'external'; href: string };

interface HeroSlide {
  banner: Banner;
  /** The large line: the subtitle under its title, or the title alone. */
  heading: string;
  /** The small line above the heading (the title, when there is a subtitle). */
  eyebrow: string;
  /** Where the banner goes (BUTTON_URL): the whole image links there; the text layout shows it as its button. */
  link: SlideLink | null;
  /** The banner's text in one line (title, subtitle, description): what an image banner says, for screen readers. */
  label: string;
  /** The image's link, e.g. "Mega sale – Shop now". */
  linkLabel: string;
}

/** Time each banner shows before the next one. */
const AUTOPLAY_MS = 6000;
/** The proportions an image banner may take (width / height): a wide strip, as the 1408 × 288 artwork (≈ 4.9). */
const MIN_ARTWORK_RATIO = 2.5;
const MAX_ARTWORK_RATIO = 8;
/** A horizontal swipe at least this long (px) changes the banner. */
const SWIPE_DISTANCE = 40;

function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * The Home screen banner: active hero_slider banners (GET banner/get with a type filter), ordered by DISPLAY_ORDER.
 * A banner with an image (S3 key, URL or path, through
 * ProductImageDisplayService) is that image alone, whole and uncovered: Admins upload finished artwork with its
 * wording and button drawn in, as the original Home artwork was. The whole image links to BUTTON_URL, and the
 * banner's text is what it says to screen readers. The text (title, subtitle, description and button) shows on the
 * banner background only when there is no image or it cannot be shown. Several banners are a carousel: arrows, dots,
 * swipe and the arrow keys; it moves on by itself every 6 s unless paused, hovered or focused, or the visitor prefers
 * reduced motion. With no banners, or when they cannot be loaded, the section is left out and the rest of Home is
 * unchanged.
 */
// CHANGED: an image banner shows its image alone and links as a whole (its text was laid over the artwork's own).
@Component({
  selector: 'app-hero-banner',
  imports: [RouterLink],
  templateUrl: './hero-banner.html',
  styleUrl: './hero-banner.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [ProductImageDisplayService],
})
export class HeroBanner {
  private readonly bannerService = inject(BannerService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly images = inject(ProductImageDisplayService);

  protected readonly status = signal<'loading' | 'success' | 'error'>('loading');
  protected readonly slides = signal<readonly HeroSlide[]>([]);
  /** The banner on screen. */
  protected readonly index = signal(0);
  /** The visitor paused the carousel (the Pause button). */
  protected readonly userPaused = signal(false);
  private readonly hovered = signal(false);
  private readonly focused = signal(false);
  protected readonly autoplay = computed(() => this.slides().length > 1 && !prefersReducedMotion());
  protected readonly paused = computed(() => this.userPaused() || this.hovered() || this.focused());
  /** The track moved so the banner on screen fills the viewport. */
  protected readonly trackTransform = computed(() => `translateX(${this.index() * -100}%)`);
  /**
   * The first banner image's proportions, once it loaded (null until then: the original artwork's, 1408 × 288). Every
   * image banner takes them, so the first fits exactly and the page below does not move between banners.
   */
  // CHANGED (new)
  protected readonly artworkRatio = signal<number | null>(null);
  private swipeStartX: number | null = null;

  constructor() {
    this.loadBanners();

    // The next banner after AUTOPLAY_MS; any change of banner (or pause) starts the wait again.
    effect((onCleanup) => {
      const index = this.index();
      if (!this.autoplay() || this.paused()) return;
      const timer = setTimeout(() => this.show(index + 1), AUTOPLAY_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }

  /** Shows banner `index` (wrapping around at either end). */
  protected show(index: number): void {
    const count = this.slides().length;
    if (count) this.index.set(((index % count) + count) % count);
  }

  protected previous(): void {
    this.show(this.index() - 1);
  }

  protected next(): void {
    this.show(this.index() + 1);
  }

  protected retry(): void {
    this.loadBanners();
  }

  /** The first banner's image loaded: the banners take its proportions (kept to a wide strip). */
  // CHANGED (new)
  protected onImageLoad(slideIndex: number, event: Event): void {
    const image = event.target;
    if (slideIndex !== 0 || !(image instanceof HTMLImageElement)) return;
    const { naturalWidth: width, naturalHeight: height } = image;
    if (width > 0 && height > 0) {
      this.artworkRatio.set(Math.min(MAX_ARTWORK_RATIO, Math.max(MIN_ARTWORK_RATIO, width / height)));
    }
  }

  protected togglePause(): void {
    this.userPaused.update((paused) => !paused);
  }

  protected setHovered(hovered: boolean): void {
    this.hovered.set(hovered);
  }

  protected onFocusIn(): void {
    this.focused.set(true);
  }

  /** Focus left the carousel (not just moved inside it). */
  protected onFocusOut(event: FocusEvent): void {
    const carousel = event.currentTarget;
    const next = event.relatedTarget;
    if (!(carousel instanceof Node) || !(next instanceof Node) || !carousel.contains(next)) this.focused.set(false);
  }

  /** Touch and pen swipes (a mouse drag would get in the way of clicking the button). */
  protected onPointerDown(event: PointerEvent): void {
    this.swipeStartX = event.pointerType === 'mouse' ? null : event.clientX;
  }

  protected onPointerUp(event: PointerEvent): void {
    if (this.swipeStartX === null) return;
    const distance = event.clientX - this.swipeStartX;
    this.swipeStartX = null;
    if (Math.abs(distance) < SWIPE_DISTANCE) return;
    if (distance < 0) this.next();
    else this.previous();
  }

  protected onPointerCancel(): void {
    this.swipeStartX = null;
  }

  /** A banner as a slide; null when it has nothing to show (no image and no text). */
  private toSlide(banner: Banner): HeroSlide | null {
    const { title, subtitle, description, buttonText } = banner;
    if (!bannerHasImage(banner) && !title && !subtitle && !description && !buttonText) return null;
    // CHANGED: the link no longer needs button text (an image banner links as a whole); the text layout still
    // shows its button only with text.
    const target = bannerLinkTarget(banner.buttonUrl);
    // Each line once (e.g. a description that repeats the title).
    const lines = [title, subtitle, description].filter(
      (line, index, all) => line && all.findIndex((other) => other.toLowerCase() === line.toLowerCase()) === index,
    );
    const label = lines.join('. ') || 'Featured offer';
    return {
      banner,
      heading: subtitle || title,
      eyebrow: subtitle ? title : '',
      link: !target
        ? null
        : target.kind === 'internal'
          ? { kind: 'internal', tree: this.router.parseUrl(target.url) }
          : { kind: 'external', href: target.url },
      label,
      linkLabel: buttonText ? `${label} – ${buttonText}` : label,
    };
  }

  private loadBanners(): void {
    this.status.set('loading');
    this.bannerService
      .loadActiveByType('hero_slider')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (banners) => {
          const slides = banners.flatMap((banner) => this.toSlide(banner) ?? []);
          this.slides.set(slides);
          this.images.show(slides.map((slide) => slide.banner));
          this.status.set('success');
        },
        // The banner is not essential: Home goes on without it.
        error: () => this.status.set('error'),
      });
  }
}
