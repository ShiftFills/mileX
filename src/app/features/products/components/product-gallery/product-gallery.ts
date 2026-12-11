import { ChangeDetectionStrategy, Component, computed, input, linkedSignal, output, signal } from '@angular/core';
import { Button } from '@shared/components/button/button';

@Component({
  selector: 'app-product-gallery',
  imports: [Button],
  templateUrl: './product-gallery.html',
  styleUrl: './product-gallery.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProductGallery {
  readonly images = input.required<readonly string[]>();
  readonly name = input('');
  readonly wishlisted = input(false);
  /** Disables the heart (e.g. while the page's variants load, so it always has a variant to save). */
  // CHANGED (new)
  readonly wishlistDisabled = input(false);
  /** True while an image URL is still loading (e.g. a signed S3 URL); with no image, the placeholder shows it. */
  // CHANGED (new)
  readonly loading = input(false);
  /** The image to show (one of images, e.g. the variant the customer picked); '' or one not shown: the first. */
  // CHANGED (new)
  readonly activeImage = input('');
  readonly wishlistToggle = output<void>();
  /** An image (its URL) could not be displayed, so the page can fetch a fresh S3 URL for it. */
  // CHANGED (new)
  readonly imageError = output<string>();
  /**
   * The customer moved to an image (a thumbnail or an arrow): its URL, so the page keeps it shown (the Product View
   * lists only the selection's own images, so this changes no selection). Not emitted when activeImage moves the
   * gallery.
   */
  // CHANGED (new)
  readonly imagePick = output<string>();

  /** Image URLs that failed to load (e.g. a variant image missing on the server). */
  private readonly failedImages = signal<ReadonlySet<string>>(new Set());

  /**
   * The images that can be shown: failed ones are skipped, so a missing variant image falls back
   * to the product image. With none left, the "no image" placeholder is shown.
   */
  // CHANGED (new): load-failure fallback for the Product View's variant images.
  // CHANGED: an empty list (no image, or every image failed) shows the placeholder instead of a broken image.
  protected readonly visibleImages = computed(() =>
    this.images().filter((image) => !this.failedImages().has(image)),
  );

  /** Resets to the first image whenever the image set changes (e.g. another product or variant). */
  // CHANGED: follows visibleImages (was images) so dropping a failed image shows the next one.
  // CHANGED: goes to activeImage (else the first) whenever it or the image set changes.
  protected readonly index = linkedSignal<{ images: readonly string[]; active: string }, number>({
    source: () => ({ images: this.visibleImages(), active: this.activeImage() }),
    computation: ({ images, active }) => Math.max(0, images.indexOf(active)),
  });

  /** The image shown in the big image area (null: the placeholder). */
  // Resolve the parent-selected URL against the current list directly. This keeps the main image in sync with a
  // selected product thumbnail when product media arrives asynchronously or the gallery switches from variants.
  protected readonly shownImage = computed(() => {
    const images = this.visibleImages();
    const active = this.activeImage();
    return (active && images.includes(active) ? active : images[this.index()]) ?? null;
  });

  // CHANGED: reports the image moved to (imagePick).
  protected step(delta: number): void {
    const count = this.visibleImages().length;
    if (count > 1) {
      this.index.update((value) => (value + delta + count) % count);
      this.reportPick();
    }
  }

  // CHANGED: reports the image picked (imagePick).
  protected select(index: number): void {
    this.index.set(index);
    this.reportPick();
  }

  // CHANGED (new)
  private reportPick(): void {
    const image = this.shownImage();
    if (image) this.imagePick.emit(image);
  }

  // CHANGED (new): called by the <img> (error) events.
  // CHANGED: also reports the failed URL to the page.
  protected markFailed(image: string): void {
    if (!this.failedImages().has(image)) {
      this.failedImages.update((failed) => new Set(failed).add(image));
      this.imageError.emit(image);
    }
  }
}
