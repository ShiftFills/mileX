// CHANGED (new): the search stream every search field shares (the storefront header and the listing screens), so
// debouncing, cancelling and error handling are written once.

import { HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Signal, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router } from '@angular/router';
import {
  EMPTY, Observable, OperatorFunction, Subject, catchError, debounceTime, defaultIfEmpty, defer, distinctUntilChanged,
  expand, filter, forkJoin, last, map, merge, of, skip, startWith, switchMap, take, tap,
} from 'rxjs';

/** Typing pauses this long before a search is sent. */
export const SEARCH_DEBOUNCE_MS = 300;

/**
 * Where a search field's search is:
 * - idle: no text (the screen shows its listing; no request is made for an empty text);
 * - loading / success / error: the search of `term` (its results, or why it failed).
 */
export type SearchState<T> =
  | { readonly status: 'idle'; readonly term: '' }
  | { readonly status: 'loading'; readonly term: string }
  | { readonly status: 'success'; readonly term: string; readonly results: T }
  | { readonly status: 'error'; readonly term: string; readonly error: unknown };

export const IDLE_SEARCH = { status: 'idle', term: '' } as const satisfies SearchState<never>;

export interface SearchStateOptions {
  /** Each emission searches the current text again (Try again, or a filter the lookup reads changed). */
  refresh?: Observable<unknown>;
  /** Default SEARCH_DEBOUNCE_MS. */
  debounceMs?: number;
}

/** One search of `term`: loading first, then its results, or the error (which does not end the outer stream). */
function runSearch<T>(term: string, lookup: (term: string) => Observable<T>): Observable<SearchState<T>> {
  return defer(() => lookup(term)).pipe(
    map((results): SearchState<T> => ({ status: 'success', term, results })),
    catchError((error: unknown) => of<SearchState<T>>({ status: 'error', term, error })),
    startWith<SearchState<T>>({ status: 'loading', term }),
  );
}

/**
 * Typed text → the state of its search:
 * - debounceTime: waits until typing pauses, so a request is not sent per keystroke;
 * - distinctUntilChanged: the same (trimmed) text is not searched twice in a row;
 * - an empty text is idle at once and sends no request (the screen restores its listing);
 * - switchMap: a newer text (or a refresh) cancels the request in flight, so an older answer never replaces a newer one;
 * - catchError (per search): a failure is an `error` state and the stream keeps working for the next text.
 */
export function searchState<T>(
  lookup: (term: string) => Observable<T>,
  options: SearchStateOptions = {},
): OperatorFunction<string, SearchState<T>> {
  const refresh = options.refresh ?? EMPTY;
  return (text) =>
    text.pipe(
      map((value) => value.trim()),
      debounceTime(options.debounceMs ?? SEARCH_DEBOUNCE_MS),
      distinctUntilChanged(),
      switchMap((term): Observable<SearchState<T>> =>
        term
          ? refresh.pipe(
              startWith(null),
              switchMap(() => runSearch(term, lookup)),
            )
          : of(IDLE_SEARCH),
      ),
    );
}

/** A listing screen's search, as signals for its template. */
export interface ScreenSearch<T> {
  readonly state: Signal<SearchState<T>>;
  /** A search is shown instead of the listing: from the first (debounced) text until the field is cleared. */
  readonly active: Signal<boolean>;
  readonly loading: Signal<boolean>;
  readonly failed: Signal<boolean>;
  /** The latest search's results; null while idle, loading or failed. */
  readonly results: Signal<T | null>;
  /** Searches the current text again (the error state's "Try again", or after a record changed). */
  retry(): void;
}

export interface ScreenSearchOptions {
  /** Searches the current text again whenever this changes (e.g. a filter the lookup reads). */
  refreshOn?: Signal<unknown>;
  debounceMs?: number;
}

/**
 * The search of a screen's search field (`text`): see searchState. `lookup` gives the screen's rows for a text (the
 * global search's module records, joined with the screen's own data). One subscription per screen, ended with it
 * (takeUntilDestroyed). Call it in an injection context (a field initializer or the constructor).
 */
export function screenSearch<T>(
  text: Signal<string>,
  lookup: (term: string) => Observable<T>,
  options: ScreenSearchOptions = {},
): ScreenSearch<T> {
  const destroyRef = inject(DestroyRef);
  const retries = new Subject<void>();
  // toObservable replays the current value to each new subscriber; skip(1) leaves only later changes.
  const refresh = options.refreshOn
    ? merge(retries, toObservable(options.refreshOn).pipe(skip(1)))
    : retries.asObservable();
  const state = signal<SearchState<T>>(IDLE_SEARCH);

  toObservable(text)
    .pipe(searchState(lookup, { refresh, debounceMs: options.debounceMs }), takeUntilDestroyed(destroyRef))
    .subscribe((next) => state.set(next));

  const current = state.asReadonly();
  return {
    state: current,
    active: computed(() => current().status !== 'idle'),
    loading: computed(() => current().status === 'loading'),
    failed: computed(() => current().status === 'error'),
    results: computed(() => {
      const value = current();
      return value.status === 'success' ? value.results : null;
    }),
    retry: () => retries.next(),
  };
}

/**
 * Each ID's row through `load` (in parallel: the global search finds at most 10 records per module), keeping the
 * rows found, in the IDs' order. No IDs: no request. A failed load fails the whole search (so a missing row is never
 * mistaken for "no match").
 */
export function loadEach<R>(ids: readonly number[], load: (id: number) => Observable<R | null>): Observable<R[]> {
  if (!ids.length) return of([]);
  return forkJoin(ids.map((id) => load(id).pipe(take(1), defaultIfEmpty(null)))).pipe(
    map((rows) => rows.filter((row): row is R => row !== null)),
  );
}

/** One page of a listing as findInPages reads it: its rows, and the listing's total when the API sends one. */
export interface ScanPage<R> {
  rows: readonly R[];
  total?: number | null;
}

export interface FindInPagesOptions {
  /** Rows per page read (default 100). */
  pageSize?: number;
  /** Pages read at most (default 20). */
  maxPages?: number;
}

/**
 * The rows with these keys (a module's RECORD_IDs from the global search, or other keys such as order numbers), in
 * the keys' order and each row once (every row of a key that several rows share), from a paged listing that cannot
 * read a row by its ID: `loadPage(page, pageSize)`
 * one page after another (expand) until every key is found, the listing ends (a short page, or `total`) or `maxPages`
 * were read. A row matches by any of its keys (`keysOf`). The listing's own filters apply, so a row outside them is
 * not found. No keys: no request.
 */
// CHANGED: a row may have several keys (e.g. an order's number and the ORDER_IDs of its lines).
export function findInPages<R, K extends string | number = number>(
  keys: readonly K[],
  keysOf: (row: R) => K | readonly K[],
  loadPage: (page: number, pageSize: number) => Observable<ScanPage<R>>,
  { pageSize = 100, maxPages = 20 }: FindInPagesOptions = {},
): Observable<R[]> {
  if (!keys.length) return of([]);
  const wanted = new Set(keys);
  // Every row of each key (e.g. each line of an order number), in listing order.
  const found = new Map<K, R[]>();
  // Each page's matches are kept as it arrives, before expand decides whether to read the next one.
  const read = (page: number) =>
    loadPage(page, pageSize).pipe(
      tap(({ rows }) => {
        for (const row of rows) {
          const rowKeys = keysOf(row);
          for (const key of Array.isArray(rowKeys) ? rowKeys : [rowKeys]) {
            if (wanted.has(key)) found.set(key, [...(found.get(key) ?? []), row]);
          }
        }
      }),
      map(({ rows, total }) => ({
        page,
        ended: rows.length < pageSize || (typeof total === 'number' && page * pageSize >= total),
      })),
    );
  return read(1).pipe(
    expand(({ page, ended }) => (ended || found.size === wanted.size || page >= maxPages ? EMPTY : read(page + 1))),
    last(),
    map(() => [...new Set(keys.flatMap((key) => found.get(key) ?? []))]),
  );
}

/** The query parameter that opens a screen with a search applied (e.g. `/admin/orders?q=ORD0028`). */
// CHANGED (new)
export const SEARCH_QUERY_PARAM = 'q';

/**
 * Applies a `?q=` search text in the URL to the screen's search field (the Admin header search opens a screen this
 * way), then takes it out of the URL once that navigation ended, so choosing the same result again applies it again.
 * Nothing happens without a router (e.g. a screen rendered on its own). Call it in an injection context.
 */
// CHANGED (new)
export function applySearchFromUrl(apply: (text: string) => void): void {
  const route = inject(ActivatedRoute, { optional: true });
  const router = inject(Router, { optional: true });
  if (!route || !router) return;
  const destroyRef = inject(DestroyRef);
  route.queryParamMap
    .pipe(
      map((params) => params.get(SEARCH_QUERY_PARAM)),
      filter((text): text is string => text !== null),
      switchMap((text) => {
        apply(text);
        return router.events.pipe(
          filter((event) => event instanceof NavigationEnd),
          take(1),
        );
      }),
      takeUntilDestroyed(destroyRef),
    )
    .subscribe(() => {
      void router.navigate([], {
        relativeTo: route,
        queryParams: { [SEARCH_QUERY_PARAM]: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Why a listing screen's search failed: the API's message when it sends one, else `fallback` with the HTTP status. */
export function searchErrorMessage(
  error: unknown,
  fallback = 'Search could not be completed. Please try again.',
): string {
  if (error instanceof HttpErrorResponse) {
    const body: unknown = error.error;
    const message = isRecord(body) ? body['message'] ?? body['MESSAGE'] : body;
    if (typeof message === 'string' && message.trim() && message.length <= 200 && !message.includes('<')) {
      return message.trim();
    }
    return error.status ? `${fallback} (HTTP ${error.status})` : fallback;
  }
  return error instanceof Error && error.message.trim() ? error.message.trim() : fallback;
}
