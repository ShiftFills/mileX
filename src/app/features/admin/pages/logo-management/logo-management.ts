import { formatDate } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy, Component, DestroyRef, LOCALE_ID, computed, effect, inject, signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription, finalize } from 'rxjs';
import { onMasterDataChange } from '@core/services/master-data-sync.service';
import { ProductImageDisplayService, ProductImageSource } from '@core/services/product-image-display.service';
import { ToastService } from '@core/services/toast.service';
import { Badge } from '@shared/components/badge/badge';
import { Button } from '@shared/components/button/button';
import { Card } from '@shared/components/card/card';
import { Dialog } from '@shared/components/dialog/dialog';
import { LoadingSpinner } from '@shared/components/loading-spinner/loading-spinner';
import { PageHeading } from '@shared/components/page-heading/page-heading';
import { Pagination } from '@shared/components/pagination/pagination';
import {
  LogoManagementService,
  LOGO_FILE_ACCEPT,
  MAX_LOGO_FILE_SIZE_BYTES,
  OrganizationLogo,
  isActiveLogo,
  isInactiveLogo,
  logoFileValidationError,
  logoImageUrl,
} from '../../services/logo-management.service';

type LoadStatus = 'loading' | 'success' | 'error';

const PAGE_SIZE = 12;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof HttpErrorResponse && isRecord(error.error)) {
    const message = error.error['message'] ?? error.error['MESSAGE'];
    if (typeof message === 'string' && message.trim()) return message.trim();
  }
  return error instanceof Error && error.message ? error.message : fallback;
}

/** A file size as people read it: "820 B", "48 KB", "1.4 MB". */
function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
}

@Component({
  selector: 'app-logo-management',
  imports: [Badge, Button, Card, Dialog, LoadingSpinner, PageHeading, Pagination],
  templateUrl: './logo-management.html',
  styleUrl: './logo-management.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [ProductImageDisplayService],
})
export class LogoManagement {
  private readonly logoService = inject(LogoManagementService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly locale = inject(LOCALE_ID);
  protected readonly productImages = inject(ProductImageDisplayService);

  /** The listing: the active organization logos from `logo/get?id=-1&status=1` (empty when there is none). */
  // CHANGED: only that exact request (the user's rule); the ID and Status filters are gone.
  // CHANGED: id=-1 (every active logo); it was id=1.
  protected readonly logos = signal<readonly OrganizationLogo[]>([]);
  /** The logo the store header shows (the newest active logo of this listing), marked on its card. */
  protected readonly liveLogoId = computed(() => this.logoService.activeLogo()?.id ?? null);
  protected readonly maxFileSizeLabel = formatFileSize(MAX_LOGO_FILE_SIZE_BYTES);
  /** A file is being dragged over the upload area. */
  protected readonly dragActive = signal(false);
  protected readonly pageSize = PAGE_SIZE;
  protected readonly loadStatus = signal<LoadStatus>('loading');
  protected readonly loadError = signal('');
  private readonly failedLogoUrls = signal<ReadonlySet<string>>(new Set());
  protected readonly page = signal(1);
  protected readonly visibleLogos = computed(() => {
    const start = (this.page() - 1) * PAGE_SIZE;
    return this.logos().slice(start, start + PAGE_SIZE);
  });

  protected readonly uploadOpen = signal(false);
  protected readonly logoFileAccept = LOGO_FILE_ACCEPT;
  protected readonly editingLogo = signal<OrganizationLogo | null>(null);
  protected readonly selectedFile = signal<File | null>(null);
  protected readonly previewUrl = signal<string | null>(null);
  protected readonly fileError = signal('');
  protected readonly uploadError = signal('');
  protected readonly uploading = signal(false);
  protected readonly deleteTarget = signal<OrganizationLogo | null>(null);
  protected readonly deleteError = signal('');
  protected readonly deleting = signal(false);

  private loadRequest?: Subscription;

  constructor() {
    // CHANGED: the sources the cards show (a failed LOGO_URL switches to the stored S3 key here).
    effect(() => this.productImages.show(this.logos().map((logo) => this.imageSource(logo))));
    this.destroyRef.onDestroy(() => {
      this.loadRequest?.unsubscribe();
      this.revokePreview();
    });
    this.loadLogos();
    // CHANGED (new): another tab uploaded, replaced or deleted a logo: the listing is read again quietly (the toolbar's
    // logo shares that request).
    onMasterDataChange(['logos'], () => this.loadLogos({ quiet: true }));
  }

  protected retryLoad(): void {
    this.loadLogos();
  }

  protected setPage(page: number): void {
    this.page.set(page);
  }

  protected statusLabel(status: OrganizationLogo['status']): string {
    if (isActiveLogo({ status })) return 'Active';
    if (isInactiveLogo({ status })) return 'Inactive';
    return status === null ? '—' : String(status);
  }

  protected statusTone(status: OrganizationLogo['status']): 'success' | 'neutral' {
    return isActiveLogo({ status }) ? 'success' : 'neutral';
  }

  /** CREATED_AT / UPDATED_AT as "9 Dec 2026, 10:32 AM"; the API's own text when it is not a date. */
  protected displayDate(value: string | null): string {
    if (!value) return '—';
    try {
      return formatDate(value, 'd MMM y, h:mm a', this.locale);
    } catch {
      return value;
    }
  }

  /** The stored file's name (the last part of the LOGO key). */
  protected storedFileName(logo: OrganizationLogo): string {
    return logo.logo?.split('/').pop() || '—';
  }

  protected fileSize(file: File): string {
    return formatFileSize(file.size);
  }

  /**
   * The image a card (and the Replace and Delete dialogs) shows: LOGO_URL with its UPDATED_AT version, as the store
   * header shows it, so a file replaced at the same URL is fetched again instead of the browser's cached copy;
   * the stored S3 key when LOGO_URL is not a usable URL or fails to load.
   */
  // CHANGED: the versioned LOGO_URL (logoImageUrl); it was the bare LOGO_URL, which kept the old file after a replace.
  protected imageSource(logo: OrganizationLogo): ProductImageSource {
    const url = logoImageUrl(logo);
    if (url && !this.failedLogoUrls().has(url)) return { imageUrl: url };
    return logo.fallbackImageSource ?? (url ? { imageUrl: url } : logo.imageSource);
  }

  protected imageFailed(logo: OrganizationLogo, src: string): void {
    this.productImages.failed(this.imageSource(logo), src);
    if (src === logoImageUrl(logo) && logo.fallbackImageSource) {
      this.failedLogoUrls.update((urls) => new Set(urls).add(src));
    }
  }

  protected openUpload(): void {
    this.editingLogo.set(null);
    this.clearUploadState();
    this.uploadOpen.set(true);
  }

  protected openEdit(logo: OrganizationLogo): void {
    if (this.uploading()) return;
    this.clearUploadState();
    this.editingLogo.set(logo);
    this.uploadOpen.set(true);
  }

  protected closeUpload(): void {
    if (this.uploading()) return;
    this.uploadOpen.set(false);
    this.editingLogo.set(null);
    this.clearUploadState();
  }

  protected selectLogo(event: Event): void {
    const input = event.target;
    const file = input instanceof HTMLInputElement ? input.files?.[0] ?? null : null;
    if (input instanceof HTMLInputElement) input.value = '';
    // Closing the file picker without choosing keeps the image already chosen.
    if (file) this.chooseFile(file);
  }

  // ---- Drag and drop onto the upload area (CHANGED (new)) ----
  protected dragOver(event: DragEvent): void {
    event.preventDefault();
    if (this.uploading()) return;
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    this.dragActive.set(true);
  }

  protected dragLeave(event: DragEvent): void {
    const area = event.currentTarget;
    // Moving onto a child of the area is not leaving it.
    if (area instanceof Node && event.relatedTarget instanceof Node && area.contains(event.relatedTarget)) return;
    this.dragActive.set(false);
  }

  protected dropLogo(event: DragEvent): void {
    event.preventDefault();
    this.dragActive.set(false);
    if (this.uploading()) return;
    const file = event.dataTransfer?.files?.[0];
    if (file) this.chooseFile(file);
  }

  /** "Remove": no image chosen (Edit shows only the current logo again). */
  protected clearSelection(): void {
    if (this.uploading()) return;
    this.clearUploadState();
  }

  private chooseFile(file: File): void {
    this.revokePreview();
    this.selectedFile.set(null);
    this.fileError.set('');
    this.uploadError.set('');

    const validationError = logoFileValidationError(file);
    if (validationError) {
      this.fileError.set(validationError);
      return;
    }

    this.selectedFile.set(file);
    if (typeof URL.createObjectURL === 'function') {
      this.previewUrl.set(URL.createObjectURL(file));
    }
  }

  protected uploadLogo(): void {
    const file = this.selectedFile();
    if (!file || this.uploading()) {
      if (!file) this.fileError.set('Choose an image before saving.');
      return;
    }

    const editing = this.editingLogo();
    this.uploading.set(true);
    this.uploadError.set('');
    const request = editing
      ? this.logoService.updateLogo(editing.id, file)
      : this.logoService.insertLogo(file);
    request
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.uploading.set(false)),
      )
      .subscribe({
        next: (result) => {
          this.toast.showSuccess(result.message);
          // CHANGED: Home's logo comes from the listing reloaded below (the same logo/get?id=-1&status=1).
          if (editing) {
            this.logos.update((logos) => logos.map((logo) => (
              logo.id === editing.id
                ? {
                    ...logo,
                    logo: result.logo.logo,
                    logoUrl: result.logo.logoUrl,
                    imageSource: result.logo.imageSource,
                    fallbackImageSource: result.logo.fallbackImageSource,
                    // CHANGED: the new UPDATED_AT versions the image URL, so the card shows the new file at once.
                    updatedBy: result.logo.updatedBy ?? logo.updatedBy,
                    updatedAt: result.logo.updatedAt ?? logo.updatedAt,
                  }
                : logo
            )));
          } else {
            this.page.set(1);
          }
          this.uploadOpen.set(false);
          this.editingLogo.set(null);
          this.clearUploadState();
          this.loadLogos({ quiet: !!editing });
        },
        error: (error: unknown) => {
          const message = errorMessage(
            error,
            editing ? 'The logo could not be updated.' : 'The logo could not be uploaded.',
          );
          this.uploadError.set(message);
          this.toast.showError(message);
        },
      });
  }

  protected openDelete(logo: OrganizationLogo): void {
    if (this.deleting()) return;
    this.deleteError.set('');
    this.deleteTarget.set(logo);
  }

  protected closeDelete(): void {
    if (this.deleting()) return;
    this.deleteTarget.set(null);
    this.deleteError.set('');
  }

  protected confirmDelete(): void {
    const target = this.deleteTarget();
    if (!target || this.deleting()) return;

    this.deleting.set(true);
    this.deleteError.set('');
    this.logoService
      .deleteLogo(target.id)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.deleting.set(false)),
      )
      .subscribe({
        next: (message) => {
          this.toast.showSuccess(message);
          this.logos.update((logos) => logos.filter((logo) => logo.id !== target.id));
          // CHANGED: Home shows the newest logo left at once; the listing reloaded below confirms it.
          this.logoService.useLogoList(this.logos());
          this.deleting.set(false);
          this.closeDelete();
          this.loadLogos({ quiet: true });
        },
        error: (error: unknown) => {
          const message = errorMessage(error, 'The logo could not be deleted.');
          this.deleteError.set(message);
          this.toast.showError(message);
        },
      });
  }

  /**
   * Loads the listing with exactly `GET logo/get?id=-1&status=1` (never `logo/get` without parameters). The store
   * header shows the newest active logo of the same answer (useLogoList), also after an upload, replace or delete.
   */
  // CHANGED: the user's exact listing request (the ID and Status filters are gone); a 404 means no logo.
  private loadLogos({ quiet = false }: { quiet?: boolean } = {}): void {
    this.loadRequest?.unsubscribe();
    if (!quiet) this.loadStatus.set('loading');
    this.loadError.set('');
    this.loadRequest = this.logoService
      .getOrganizationLogos()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (logos) => this.showLogos(logos),
        error: (error: unknown) => {
          // "Not found": there is no logo yet, the empty listing (Home shows its default logo).
          if (error instanceof HttpErrorResponse && error.status === 404) {
            this.showLogos([]);
            return;
          }
          this.loadStatus.set('error');
          this.loadError.set(errorMessage(error, 'Logos could not be loaded.'));
        },
      });
  }

  private showLogos(logos: readonly OrganizationLogo[]): void {
    this.logos.set(logos);
    this.page.set(Math.min(this.page(), Math.max(1, Math.ceil(logos.length / PAGE_SIZE))));
    this.loadStatus.set('success');
    // CHANGED: Home shows the newest of these logos (the same request), marked "Shown on Home"; no second request.
    this.logoService.useLogoList(logos);
  }

  private clearUploadState(): void {
    this.dragActive.set(false);
    this.revokePreview();
    this.selectedFile.set(null);
    this.previewUrl.set(null);
    this.fileError.set('');
    this.uploadError.set('');
  }

  private revokePreview(): void {
    const previous = this.previewUrl();
    if (previous?.startsWith('blob:') && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(previous);
    }
    this.previewUrl.set(null);
  }
}
