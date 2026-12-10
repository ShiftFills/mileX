import { Location } from '@angular/common';
import {
  ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, signal, viewChildren,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { catchError, concatMap, finalize, from, map, of, tap, toArray } from 'rxjs';
import { Button } from '@shared/components/button/button';
import { Card } from '@shared/components/card/card';
import { SearchService } from '@core/services/search.service';
import { ToastService } from '@core/services/toast.service';
import { EditProduct, ProductUpdateOutcome } from '../edit-product/edit-product';
import { MAX_PRODUCTS_PER_EDIT, navigationProductNames, parseProductIds } from './edit-products.model';

/** A product's note (its tab, its line in the results): what it waits for, or what its last update did. */
interface ProductStatus {
  label: string;
  tone: 'info' | 'success' | 'danger' | 'neutral';
}

/** One product's update, with the ID of its tab. */
interface ProductResult {
  id: number;
  outcome: ProductUpdateOutcome;
}

/** One selected product's line in the results of an Update all. */
interface ResultRow extends ProductStatus {
  id: number;
  name: string;
  message: string;
}

const PRODUCTS_PATH = '/admin/products/all';

/** The text as a sentence ending in a full stop. */
function sentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/** “A”, “A” and “B”, “A”, “B” and “C”. */
function quotedList(names: readonly string[]): string {
  const quoted = names.map((name) => `“${name}”`);
  return quoted.length > 1 ? `${quoted.slice(0, -1).join(', ')} and ${quoted[quoted.length - 1]}` : (quoted[0] ?? '');
}

/**
 * Edit Products: several existing products, ticked on All Products, edited in one place (Admin and Seller).
 *
 * Each product is its own Edit Product form (its details, images and videos, with its own PRODUCT_ID and state), one
 * tab each; a product's form is created when its tab is first opened and kept until the page closes. Update all sends
 * the edited products one after another, each with the requests Update Product sends for it: PUT products/update
 * (JSON), then one PUT products/images/update and one PUT products/videos/update with its own PRODUCT_ID and record
 * IDs (none when no file was picked for it). There is no bulk request: every request names one product. A product
 * that fails does not stop the others, and keeps its changes for another try.
 *
 * When every product was updated, All Products is shown again (read afresh: the updates dropped its cached pages)
 * with a message naming them. Otherwise the page stays, listing each selected product's result.
 */
// CHANGED (new)
@Component({
  selector: 'app-edit-products',
  imports: [Button, Card, EditProduct, RouterLink],
  templateUrl: './edit-products.html',
  styleUrl: './edit-products.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EditProducts {
  /** The `ids` query parameter (withComponentInputBinding): the products to edit, e.g. "4,7,12". */
  readonly ids = input<string | undefined>();

  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly searchService = inject(SearchService);
  private readonly destroyRef = inject(DestroyRef);
  /** The open products' forms (one per opened tab). */
  private readonly editors = viewChildren(EditProduct);
  /** The names All Products passed along, for the tabs of products not read yet. */
  private readonly passedNames = navigationProductNames(inject(Location).getState());

  protected readonly maxProducts = MAX_PRODUCTS_PER_EDIT;
  private readonly requestedIds = computed(() => parseProductIds(this.ids()));
  /** The products on this page, in the order they were selected. */
  protected readonly productIds = computed(() => this.requestedIds().slice(0, MAX_PRODUCTS_PER_EDIT));
  /** Products left out because more than MAX_PRODUCTS_PER_EDIT were asked for. */
  protected readonly droppedCount = computed(() => Math.max(0, this.requestedIds().length - MAX_PRODUCTS_PER_EDIT));
  private readonly activeId = signal<number | null>(null);
  /** The product whose form is shown (the first one until another tab is chosen). */
  protected readonly currentId = computed(() => {
    const ids = this.productIds();
    const active = this.activeId();
    return active !== null && ids.includes(active) ? active : (ids[0] ?? null);
  });
  private readonly opened = signal<ReadonlySet<number>>(new Set());
  /** The products whose form exists: every tab opened so far (its edits are kept while another tab is shown). */
  protected readonly openedIds = computed(() => {
    const opened = this.opened();
    const current = this.currentId();
    return this.productIds().filter((id) => opened.has(id) || id === current);
  });
  /** The products with something to send (an edited field or a picked file), in tab order. */
  protected readonly changedIds = computed(() => this.productIds().filter((id) => this.editorFor(id)?.hasChanges()));
  /** Each product's last update, by its tab's ID. */
  private readonly outcomes = signal<ReadonlyMap<number, ProductUpdateOutcome>>(new Map());
  /** The last Update all that left a product not updated (its results stay listed until the next one). */
  private readonly lastRun = signal<readonly ProductResult[] | null>(null);
  protected readonly updating = signal(false);
  /** The product being updated now, and its place in the run. */
  protected readonly running = signal<{ id: number; place: number; total: number } | null>(null);

  protected readonly updateLabel = computed(() => {
    if (this.updating()) return 'Updating…';
    const count = this.changedIds().length;
    return count ? `Update ${count} ${count === 1 ? 'product' : 'products'}` : 'Update all';
  });
  protected readonly summary = computed(() => {
    const running = this.running();
    if (running) return `Updating ${this.tabLabel(running.id)} (${running.place} of ${running.total})…`;
    const total = this.productIds().length;
    const changed = this.changedIds().length;
    return changed
      ? `${changed} of ${total} ${total === 1 ? 'product has' : 'products have'} changes to send.`
      : 'No changes to send yet.';
  });

  /** Every selected product's result in the last Update all that left one not updated, in tab order. */
  protected readonly resultRows = computed<readonly ResultRow[] | null>(() => {
    const run = this.lastRun();
    if (!run) return null;
    const inRun = new Map(run.map(({ id, outcome }) => [id, outcome]));
    return this.productIds().map((id) => {
      const earlier = this.outcomes().get(id);
      const outcome = inRun.get(id) ?? (earlier?.status === 'updated' ? earlier : undefined);
      const name = outcome?.name || this.tabLabel(id);
      if (!outcome) return { id, name, label: 'No changes', tone: 'neutral', message: 'Nothing was sent for it.' };
      const status: ProductStatus = {
        updated: { label: 'Updated', tone: 'success' } as const,
        failed: { label: 'Not updated', tone: 'danger' } as const,
        invalid: { label: 'Check fields', tone: 'danger' } as const,
      }[outcome.status];
      return { id, name, ...status, message: sentence(outcome.message) };
    });
  });
  protected readonly resultsSummary = computed(() => {
    const rows = this.resultRows() ?? [];
    const count = (label: string) => rows.filter((row) => row.label === label).length;
    const updated = count('Updated');
    const notUpdated = rows.filter((row) => row.tone === 'danger').length;
    const unchanged = count('No changes');
    return [
      `${updated} of ${rows.length} ${rows.length === 1 ? 'product' : 'products'} updated.`,
      notUpdated ? `${notUpdated} not updated (${notUpdated === 1 ? 'its' : 'their'} changes are kept to update again).` : '',
      unchanged ? `${unchanged} had no changes.` : '',
    ].filter(Boolean).join(' ');
  });

  /** The tab's text: the product's name (read, or passed by All Products), else its ID. */
  protected tabLabel(id: number): string {
    return this.editorFor(id)?.productName() ?? this.passedNames[String(id)] ?? `Product #${id}`;
  }

  protected tabStatus(id: number): ProductStatus | null {
    if (this.running()?.id === id) return { label: 'Updating…', tone: 'info' };
    const outcome = this.outcomes().get(id);
    const changed = this.editorFor(id)?.hasChanges() ?? false;
    if (changed && outcome?.status === 'failed') return { label: 'Not updated', tone: 'danger' };
    if (changed && outcome?.status === 'invalid') return { label: 'Check fields', tone: 'danger' };
    if (changed) return { label: 'Edited', tone: 'info' };
    if (outcome?.status === 'updated') return { label: 'Updated', tone: 'success' };
    return null;
  }

  /** Shows a product's form (created the first time; the one shown before keeps its edits). */
  protected open(id: number): void {
    if (!this.productIds().includes(id)) return;
    const current = this.currentId();
    this.opened.update((opened) => {
      const next = new Set(opened).add(id);
      if (current !== null) next.add(current);
      return next;
    });
    this.activeId.set(id);
  }

  /** Arrow keys, Home and End move between the tabs (and show their product). */
  protected tabKeydown(event: KeyboardEvent): void {
    const ids = this.productIds();
    const index = ids.indexOf(this.currentId() ?? -1);
    const target = {
      ArrowRight: ids[(index + 1) % ids.length],
      ArrowLeft: ids[(index - 1 + ids.length) % ids.length],
      Home: ids[0],
      End: ids[ids.length - 1],
    }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    this.open(target);
    document.getElementById(`edit-products-tab-${target}`)?.focus();
  }

  /**
   * Update all: every edited product in turn, each with its own requests (see the class). A product that cannot be
   * sent (fields to fix) or fails is marked on its tab and keeps its changes; the others still go. Then report().
   */
  protected updateAll(): void {
    if (this.updating()) return;
    const queue = this.changedIds().flatMap((id) => {
      const editor = this.editorFor(id);
      return editor ? [{ id, editor }] : [];
    });
    if (!queue.length) return;
    this.updating.set(true);
    this.lastRun.set(null);
    from(queue).pipe(
      // One product at a time: its update starts (and reads its form) when the one before it has finished.
      concatMap(({ id, editor }, index) => {
        this.running.set({ id, place: index + 1, total: queue.length });
        return editor.updateForBatch().pipe(
          catchError(() => of<ProductUpdateOutcome>({
            productId: id, name: this.tabLabel(id), status: 'failed', message: 'The product could not be updated.',
            filesSent: false,
          })),
          map((outcome): ProductResult => ({ id, outcome })),
        );
      }),
      tap(({ id, outcome }) => this.outcomes.update((outcomes) => new Map(outcomes).set(id, outcome))),
      toArray(),
      finalize(() => {
        this.updating.set(false);
        this.running.set(null);
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe((results) => this.report(results));
  }

  protected cancel(): void {
    if (this.updating()) return;
    void this.router.navigateByUrl(PRODUCTS_PATH);
  }

  /**
   * After an Update all. Every product updated: a message naming them (and the selected products without changes),
   * then All Products, read again. Otherwise: which products were not updated and why, every product's result listed
   * on the page, and the first product not updated shown.
   */
  private report(results: readonly ProductResult[]): void {
    const name = ({ id, outcome }: ProductResult) => outcome.name || this.tabLabel(id);
    // A product's new name or image also changes what the global search answers.
    if (results.some(({ outcome }) => outcome.status === 'updated')) this.searchService.clearCache();
    const problems = results.filter(({ outcome }) => outcome.status !== 'updated');
    if (!problems.length) {
      const sentIds = new Set(results.map(({ id }) => id));
      const unchanged = this.productIds()
        .filter((id) => !sentIds.has(id) && this.outcomes().get(id)?.status !== 'updated')
        .map((id) => this.tabLabel(id));
      const done = results.length === 1
        ? `“${name(results[0])}”: ${sentence(results[0].outcome.message)}`
        : `${results.length} products were updated: ${quotedList(results.map(name))}.`;
      const rest = unchanged.length ? ` ${quotedList(unchanged)} had no changes.` : '';
      this.toast.showSuccess(`${done}${rest}`);
      void this.router.navigateByUrl(PRODUCTS_PATH);
      return;
    }
    const updated = results.length - problems.length;
    const done = updated ? `${updated} ${updated === 1 ? 'product was' : 'products were'} updated. ` : '';
    const reasons = problems.map((result) => `“${name(result)}”: ${sentence(result.outcome.message)}`).join(' ');
    this.toast.showError(`${done}${reasons}`);
    this.lastRun.set(results);
    this.open(problems[0].id);
  }

  private editorFor(id: number): EditProduct | undefined {
    return this.editors().find((editor) => editor.id() === String(id));
  }
}
