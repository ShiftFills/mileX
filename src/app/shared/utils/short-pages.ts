import { signal } from '@angular/core';

/**
 * Paging for a list API that sends no total and whose pages can hold fewer than LIMIT items without being the last
 * one. products/get counts LIMIT / OFFSET in rows before it leaves some out: LIMIT=10&OFFSET=0 can send 5 products
 * while OFFSET=10 still has more. So only an empty page ends the list.
 *
 * For one list (one set of filters; reset() before another), it keeps:
 * - the last page, learned when the page after it came back empty;
 * - the page each item was first listed on, so an item the API sends again on a later page is shown once;
 * - how many items each page showed, for "Showing 6–7 of 7 products".
 */
// CHANGED (new): shared by the Home page and the Products page (both page products/get with LIMIT / OFFSET).
export class ShortPageTracker<T extends { readonly id: string }> {
  private readonly firstPageOf = new Map<string, number>();
  private readonly counts = signal<ReadonlyMap<number, number>>(new Map());
  private readonly last = signal<number | null>(null);
  /** The last page, once a page after it came back empty. */
  readonly lastPage = this.last.asReadonly();

  /** Forgets every page (another list, e.g. another category). */
  reset(): void {
    this.firstPageOf.clear();
    this.counts.set(new Map());
    this.last.set(null);
  }

  /**
   * Page `page`'s items as the API sent them. Returns the ones to show: those `show` accepts, each only on the first
   * page it came on. Null for an empty page after page 1: it is past the end, so the last page is before it.
   */
  accept(page: number, items: readonly T[], show: (item: T) => boolean = () => true): T[] | null {
    if (!items.length) {
      const last = Math.max(1, page - 1);
      this.last.update((known) => (known === null ? last : Math.min(known, last)));
      if (page > 1) return null;
    }
    const shown: T[] = [];
    for (const item of items) {
      if (!show(item)) continue;
      const firstPage = this.firstPageOf.get(item.id);
      if (firstPage === undefined) this.firstPageOf.set(item.id, page);
      if ((firstPage ?? page) === page) shown.push(item);
    }
    this.counts.update((counts) => new Map(counts).set(page, shown.length));
    return shown;
  }

  /** Whether `page` was read. */
  has(page: number): boolean {
    return this.counts().has(page);
  }

  /** Whether a page may follow `page`: until the last page is known, any page may. */
  hasNext(page: number): boolean {
    const last = this.last();
    return last === null || page < last;
  }

  /** How many items the list holds: known once the last page is, and every page up to it was read. */
  total(): number | undefined {
    const last = this.last();
    return last === null ? undefined : this.sum(last);
  }

  /**
   * "Showing 6–7 products" (with "of 7" once the total is known), counted from what each page showed. "Page N" while
   * an earlier page was not read (e.g. a page opened from its URL) or this page shows nothing.
   */
  summary(page: number, label: string): string {
    const before = this.sum(page - 1);
    const shown = this.counts().get(page);
    if (before === undefined || !shown) return `Page ${page}`;
    const range = `Showing ${before + 1}–${before + shown}`;
    const total = this.total();
    return total === undefined ? `${range} ${label}` : `${range} of ${total} ${label}`;
  }

  /** Items on pages 1 … `lastPage`, or undefined when one of them was not read. */
  private sum(lastPage: number): number | undefined {
    const counts = this.counts();
    let sum = 0;
    for (let page = 1; page <= lastPage; page++) {
      const count = counts.get(page);
      if (count === undefined) return undefined;
      sum += count;
    }
    return sum;
  }
}
