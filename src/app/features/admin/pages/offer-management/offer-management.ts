import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, TemplateRef, computed, inject, signal, viewChild } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize, Subscription } from 'rxjs';
import { Product } from '@shared/models';
import { ProductLookupOption } from '@core/services/product-catalog.service';
import { ProductImageDisplayService, ProductImageSource } from '@core/services/product-image-display.service';
import { isS3ImageKey } from '@core/services/s3-image.service';
import { ToastService } from '@core/services/toast.service';
import { Badge } from '@shared/components/badge/badge';
import { Button } from '@shared/components/button/button';
import { Card } from '@shared/components/card/card';
import { Dialog } from '@shared/components/dialog/dialog';
import { LoadingSpinner } from '@shared/components/loading-spinner/loading-spinner';
import { PageHeading } from '@shared/components/page-heading/page-heading';
import { Pagination } from '@shared/components/pagination/pagination';
import { Table, TableCellContext, TableColumn } from '@shared/components/table/table';
import { ManagedOffer, OfferManagementService, OfferWriteValue } from '../../services/offer-management.service';

type LoadState = 'loading' | 'success' | 'error';
type OfferForm = Omit<OfferWriteValue, 'id' | 'imageFile' | 'bannerImageFile'>;

const EMPTY_FORM: OfferForm = {
  name: '', code: '', bannerTitle: '', bannerDescription: '', bannerTag: '', bannerText: '',
  type: 'FLAT', discountValue: 0, minimumOrderAmount: 0, maximumDiscount: 0,
  startDate: '', endDate: '', productIds: [], categoryIds: [], status: 'ACTIVE',
};
const PAGE_SIZE = 10;
const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

function dateInput(value: string): string {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString().slice(0, 10) : '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function errorText(error: unknown, fallback: string): string {
  if (error instanceof HttpErrorResponse) {
    let body: unknown = error.error;
    if (typeof body === 'string' && body.trim()) {
      const raw = body.trim();
      try {
        body = JSON.parse(raw);
      } catch {
        if (raw.length <= 200 && !raw.includes('<')) return raw;
      }
    }
    if (isRecord(body)) {
      const response = body;
      const message = response['message'] ?? response['MESSAGE'] ?? response['error'] ?? response['ERROR'];
      if (typeof message === 'string' && message.trim() && message.length <= 200 && !message.includes('<')) {
        return message.trim();
      }
    }
    if (error.status === 0) return `${fallback} Check your connection and try again.`;
    return error.status ? `${fallback} (HTTP ${error.status})` : fallback;
  }
  return error instanceof Error && error.message.trim() ? error.message.trim() : fallback;
}

@Component({
  selector: 'app-offer-management',
  imports: [Badge, Button, Card, CurrencyPipe, Dialog, LoadingSpinner, PageHeading, Pagination, Table],
  templateUrl: './offer-management.html',
  styleUrl: './offer-management.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [ProductImageDisplayService],
})
export class OfferManagement {
  private readonly service = inject(OfferManagementService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly images = inject(ProductImageDisplayService);

  protected readonly pageSize = PAGE_SIZE;
  protected readonly offers = signal<ManagedOffer[]>([]);
  protected readonly total = signal<number | undefined>(undefined);
  protected readonly page = signal(1);
  protected readonly loadState = signal<LoadState>('loading');
  protected readonly loadError = signal('');
  protected readonly formOpen = signal(false);
  protected readonly editing = signal<ManagedOffer | null>(null);
  protected readonly editLoading = signal(false);
  protected readonly editError = signal('');
  protected readonly form = signal<OfferForm>({ ...EMPTY_FORM });
  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  protected readonly formError = signal('');
  protected readonly deleteTarget = signal<ManagedOffer | null>(null);
  protected readonly deleting = signal(false);
  protected readonly deleteError = signal('');
  protected readonly productSearch = signal('');
  protected readonly categorySearch = signal('');
  protected readonly products = signal<Product[]>([]);
  protected readonly categories = signal<ProductLookupOption[]>([]);
  protected readonly productState = signal<LoadState>('loading');
  protected readonly categoryState = signal<LoadState>('loading');
  protected readonly lookupError = signal('');
  protected readonly offerImageFile = signal<File | null>(null);
  protected readonly bannerImageFile = signal<File | null>(null);
  protected readonly offerImagePreview = signal('');
  protected readonly bannerImagePreview = signal('');
  protected readonly filteredProducts = computed(() => {
    const query = this.productSearch().trim().toLowerCase();
    return this.products().filter((product) => !query || product.name.toLowerCase().includes(query));
  });
  protected readonly filteredCategories = computed(() => {
    const query = this.categorySearch().trim().toLowerCase();
    return this.categories().filter((category) => !query || category.label.toLowerCase().includes(query));
  });
  protected readonly hasNext = signal(false);
  private pageRequest?: Subscription;
  private editRequest?: Subscription;

  private readonly imageCell = viewChild<TemplateRef<TableCellContext<ManagedOffer>>>('imageCell');
  private readonly codeCell = viewChild<TemplateRef<TableCellContext<ManagedOffer>>>('codeCell');
  private readonly discountCell = viewChild<TemplateRef<TableCellContext<ManagedOffer>>>('discountCell');
  private readonly minimumCell = viewChild<TemplateRef<TableCellContext<ManagedOffer>>>('minimumCell');
  private readonly maximumCell = viewChild<TemplateRef<TableCellContext<ManagedOffer>>>('maximumCell');
  private readonly startDateCell = viewChild<TemplateRef<TableCellContext<ManagedOffer>>>('startDateCell');
  private readonly endDateCell = viewChild<TemplateRef<TableCellContext<ManagedOffer>>>('endDateCell');
  private readonly statusCell = viewChild<TemplateRef<TableCellContext<ManagedOffer>>>('statusCell');
  private readonly actionsCell = viewChild<TemplateRef<TableCellContext<ManagedOffer>>>('actionsCell');

  protected readonly tableColumns = computed<readonly TableColumn<ManagedOffer>[]>(() => [
    { key: 'image', label: 'Offer Image', width: '7%', cellTemplate: this.imageCell() },
    { key: 'name', label: 'Offer Name', width: '12%', bold: true },
    { key: 'code', label: 'Offer Code', width: '8%', cellTemplate: this.codeCell() },
    { key: 'type', label: 'Offer Type', width: '7%' },
    { key: 'discountValue', label: 'Discount Value', width: '9%', align: 'right', cellTemplate: this.discountCell() },
    { key: 'minimumOrderAmount', label: 'Minimum Order', width: '10%', align: 'right', cellTemplate: this.minimumCell() },
    { key: 'maximumDiscount', label: 'Maximum Discount', width: '10%', align: 'right', cellTemplate: this.maximumCell() },
    { key: 'startDate', label: 'Start Date', width: '8%', cellTemplate: this.startDateCell() },
    { key: 'endDate', label: 'End Date', width: '8%', cellTemplate: this.endDateCell() },
    { key: 'status', label: 'Status', width: '9%', cellTemplate: this.statusCell() },
    { key: 'actions', label: 'Actions', width: '12%', align: 'center', overflowVisible: true, cellTemplate: this.actionsCell() },
  ]);

  constructor() {
    this.loadPage(1);
    this.loadLookups();
  }

  protected loadPage(page: number): void {
    this.pageRequest?.unsubscribe();
    this.page.set(page);
    this.loadState.set('loading');
    this.loadError.set('');
    this.pageRequest = this.service.loadPage(page).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (result) => {
        this.offers.set(result.offers);
        this.total.set(result.total);
        this.hasNext.set(result.hasNext);
        this.images.show(result.offers.flatMap((offer) => [this.offerImageSource(offer), this.bannerImageSource(offer)]));
        this.loadState.set('success');
      },
      error: (error: unknown) => {
        this.loadError.set(errorText(error, 'Offers could not be loaded.'));
        this.loadState.set('error');
      },
    });
  }

  protected loadLookups(): void {
    this.lookupError.set('');
    this.productState.set('loading');
    this.categoryState.set('loading');
    this.service.loadProducts().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (products) => {
        this.products.set(products);
        this.productState.set('success');
      },
      error: (error: unknown) => {
        this.productState.set('error');
        this.lookupError.set(errorText(error, 'Products could not be loaded.'));
      },
    });
    this.service.loadCategories().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (categories) => {
        this.categories.set(categories);
        this.categoryState.set('success');
      },
      error: (error: unknown) => {
        this.categoryState.set('error');
        this.lookupError.set(errorText(error, 'Categories could not be loaded.'));
      },
    });
  }

  protected openAdd(): void {
    this.cancelEditRequest();
    this.editing.set(null);
    this.form.set({ ...EMPTY_FORM });
    this.resetFormState();
    this.editError.set('');
    this.formOpen.set(true);
  }

  protected openEdit(offer: ManagedOffer): void {
    this.cancelEditRequest();
    this.editing.set(offer);
    this.form.set({ ...EMPTY_FORM });
    this.resetFormState();
    this.editError.set('');
    this.editLoading.set(true);
    this.formOpen.set(true);
    this.editRequest = this.service.loadOffer(offer.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (details) => {
        this.editLoading.set(false);
        if (!details) {
          this.editError.set('Offer details could not be found. Refresh the offers list and try again.');
          return;
        }
        this.editing.set(details);
        this.patchForm(details);
        this.images.show([this.offerImageSource(details), this.bannerImageSource(details)]);
      },
      error: (error: unknown) => {
        this.editLoading.set(false);
        this.editError.set(errorText(error, 'Offer details could not be loaded.'));
      },
    });
  }

  protected closeForm(): void {
    if (this.saving()) return;
    this.cancelEditRequest();
    this.formOpen.set(false);
    this.clearPreviewUrls();
  }

  protected retryEdit(): void {
    const offer = this.editing();
    if (offer) this.openEdit(offer);
  }

  protected setText(field: 'name' | 'code' | 'bannerTitle' | 'bannerDescription' | 'bannerTag' | 'bannerText', event: Event): void {
    const target = event.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
      this.form.update((form) => ({ ...form, [field]: target.value }));
    }
  }

  protected setNumber(field: 'discountValue' | 'minimumOrderAmount' | 'maximumDiscount', event: Event): void {
    const target = event.target;
    if (target instanceof HTMLInputElement) {
      this.form.update((form) => ({ ...form, [field]: target.value === '' ? 0 : Number(target.value) }));
    }
  }

  protected setDate(field: 'startDate' | 'endDate', event: Event): void {
    const target = event.target;
    if (target instanceof HTMLInputElement) this.form.update((form) => ({ ...form, [field]: target.value }));
  }

  protected setType(event: Event): void {
    const target = event.target;
    if (target instanceof HTMLSelectElement) {
      this.form.update((form) => ({ ...form, type: target.value as OfferForm['type'] }));
    }
  }

  protected setStatus(event: Event): void {
    const target = event.target;
    if (target instanceof HTMLSelectElement) {
      this.form.update((form) => ({ ...form, status: target.value as OfferForm['status'] }));
    }
  }

  protected setSearch(kind: 'product' | 'category', event: Event): void {
    const target = event.target;
    if (target instanceof HTMLInputElement) {
      if (kind === 'product') this.productSearch.set(target.value);
      else this.categorySearch.set(target.value);
    }
  }

  protected toggleProduct(id: string, event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    const numericId = Number(id);
    this.form.update((form) => ({
      ...form,
      productIds: target.checked
        ? [...new Set([...form.productIds, numericId])]
        : form.productIds.filter((selected) => selected !== numericId),
    }));
  }

  protected toggleCategory(id: string, event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    const numericId = Number(id);
    this.form.update((form) => ({
      ...form,
      categoryIds: target.checked
        ? [...new Set([...form.categoryIds, numericId])]
        : form.categoryIds.filter((selected) => selected !== numericId),
    }));
  }

  protected chooseImage(kind: 'offer' | 'banner', event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    const file = target.files?.[0] ?? null;
    if (!file) return;
    if (!IMAGE_TYPES.includes(file.type) || file.size === 0 || file.size > MAX_IMAGE_SIZE) {
      this.formError.set('Choose a non-empty PNG, JPG, or WEBP image up to 5 MB.');
      target.value = '';
      return;
    }
    this.formError.set('');
    const preview = URL.createObjectURL(file);
    if (kind === 'offer') {
      this.revoke(this.offerImagePreview());
      this.offerImageFile.set(file);
      this.offerImagePreview.set(preview);
    } else {
      this.revoke(this.bannerImagePreview());
      this.bannerImageFile.set(file);
      this.bannerImagePreview.set(preview);
    }
  }

  protected validationError(): string {
    const form = this.form();
    if (!form.name.trim()) return 'Offer name is required.';
    if (!form.code.trim()) return 'Offer code is required.';
    if (!Number.isFinite(form.discountValue) || form.discountValue <= 0) return 'Discount value must be greater than zero.';
    if (!Number.isFinite(form.minimumOrderAmount) || form.minimumOrderAmount < 0) return 'Minimum order amount cannot be negative.';
    if (!Number.isFinite(form.maximumDiscount) || form.maximumDiscount < 0) return 'Maximum discount cannot be negative.';
    if (!form.startDate || !form.endDate) return 'Start date and end date are required.';
    if (Date.parse(form.startDate) > Date.parse(form.endDate)) return 'End date must be on or after the start date.';
    return '';
  }

  protected save(): void {
    if (this.saving() || this.editLoading() || (this.editing() !== null && !!this.editError())) return;
    this.submitted.set(true);
    this.formError.set(this.validationError());
    if (this.formError()) return;
    const value: OfferWriteValue = {
      ...this.form(),
      ...(this.editing() ? { id: this.editing()!.id } : {}),
      imageFile: this.offerImageFile(),
      bannerImageFile: this.bannerImageFile(),
    };
    this.saving.set(true);
    this.service.save(value).pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.saving.set(false)),
    ).subscribe({
      next: (message) => {
        this.toast.showSuccess(message);
        this.formOpen.set(false);
        this.clearPreviewUrls();
        this.loadPage(this.page());
      },
      error: (error: unknown) => this.formError.set(errorText(error, 'The offer could not be saved.')),
    });
  }

  protected openDelete(offer: ManagedOffer): void {
    this.deleteTarget.set(offer);
    this.deleteError.set('');
  }

  protected closeDelete(): void {
    if (!this.deleting()) this.deleteTarget.set(null);
  }

  protected confirmDelete(): void {
    const offer = this.deleteTarget();
    if (!offer) return;
    this.deleting.set(true);
    this.service.delete(offer.id).pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.deleting.set(false)),
    ).subscribe({
      next: (message) => {
        this.toast.showSuccess(message);
        this.deleteTarget.set(null);
        const total = this.total();
        const lastPage = total === undefined ? this.page() : Math.max(1, Math.ceil((total - 1) / PAGE_SIZE));
        this.loadPage(Math.min(this.page(), lastPage));
      },
      error: (error: unknown) => this.deleteError.set(errorText(error, 'The offer could not be deleted.')),
    });
  }

  protected imageUrl(offer: ManagedOffer): string {
    return this.images.src(this.offerImageSource(offer)) ?? '';
  }

  protected bannerImageUrl(offer: ManagedOffer): string {
    return this.images.src(this.bannerImageSource(offer)) ?? '';
  }

  protected editingOfferImageUrl(): string {
    const offer = this.editing();
    return offer ? this.images.src(this.offerImageSource(offer)) ?? '' : '';
  }

  protected editingBannerImageUrl(): string {
    const offer = this.editing();
    return offer ? this.images.src(this.bannerImageSource(offer)) ?? '' : '';
  }

  protected imageFailed(offer: ManagedOffer, kind: 'offer' | 'banner', src: string): void {
    this.images.failed(kind === 'offer' ? this.offerImageSource(offer) : this.bannerImageSource(offer), src);
  }

  protected date(value: string): string {
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) ? new Date(timestamp).toLocaleDateString() : '—';
  }

  protected isProductSelected(id: string): boolean {
    return this.form().productIds.includes(Number(id));
  }

  protected isCategorySelected(id: string): boolean {
    return this.form().categoryIds.includes(Number(id));
  }

  protected productName(id: number): string {
    return this.products().find((product) => Number(product.id) === id)?.name ?? `Product #${id}`;
  }

  protected categoryName(id: number): string {
    return this.categories().find((category) => Number(category.id) === id)?.label ?? `Category #${id}`;
  }

  private resetFormState(): void {
    this.submitted.set(false);
    this.saving.set(false);
    this.formError.set('');
    this.offerImageFile.set(null);
    this.bannerImageFile.set(null);
    this.clearPreviewUrls();
  }

  private patchForm(offer: ManagedOffer): void {
    this.form.set({
      name: offer.name,
      code: offer.code,
      bannerTitle: offer.bannerTitle,
      bannerDescription: offer.bannerDescription,
      bannerTag: offer.bannerTag,
      bannerText: offer.bannerText,
      type: offer.type,
      discountValue: offer.discountValue,
      minimumOrderAmount: offer.minimumOrderAmount,
      maximumDiscount: offer.maximumDiscount,
      startDate: dateInput(offer.startDate),
      endDate: dateInput(offer.endDate),
      productIds: [...offer.productIds],
      categoryIds: [...offer.categoryIds],
      status: offer.status,
    });
  }

  private cancelEditRequest(): void {
    this.editRequest?.unsubscribe();
    this.editRequest = undefined;
    this.editLoading.set(false);
  }

  private clearPreviewUrls(): void {
    this.revoke(this.offerImagePreview());
    this.revoke(this.bannerImagePreview());
    this.offerImagePreview.set('');
    this.bannerImagePreview.set('');
    this.offerImageFile.set(null);
    this.bannerImageFile.set(null);
  }

  private revoke(url: string): void {
    if (url) URL.revokeObjectURL(url);
  }

  private offerImageSource(offer: ManagedOffer): ProductImageSource {
    const hasUrl = !!offer.imageUrl;
    return {
      imageKey: !hasUrl && isS3ImageKey(offer.image) ? offer.image : undefined,
      imagePath: !hasUrl && !isS3ImageKey(offer.image) ? offer.image : undefined,
      imageUrl: offer.imageUrl || undefined,
    };
  }

  private bannerImageSource(offer: ManagedOffer): ProductImageSource {
    const hasUrl = !!offer.bannerImageUrl;
    return {
      imageKey: !hasUrl && isS3ImageKey(offer.bannerImage) ? offer.bannerImage : undefined,
      imagePath: !hasUrl && !isS3ImageKey(offer.bannerImage) ? offer.bannerImage : undefined,
      imageUrl: offer.bannerImageUrl || undefined,
    };
  }
}
