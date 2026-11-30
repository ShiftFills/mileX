import { HttpErrorResponse } from '@angular/common/http';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Observable, Subject, of, throwError } from 'rxjs';
import {
  IDLE_SEARCH, SEARCH_DEBOUNCE_MS, SearchState, applySearchFromUrl, findInPages, loadEach, screenSearch,
  searchErrorMessage, searchState,
} from './search-state';

// CHANGED (new): the shared search stream.
describe('searchState', () => {
  let text: Subject<string>;
  let refresh: Subject<void>;
  let states: SearchState<string[]>[];
  let lookup: ReturnType<typeof vi.fn<(term: string) => Observable<string[]>>>;

  beforeEach(() => {
    vi.useFakeTimers();
    text = new Subject<string>();
    refresh = new Subject<void>();
    states = [];
    lookup = vi.fn((term: string) => of([`${term}-1`, `${term}-2`]));
    text.pipe(searchState(lookup, { refresh })).subscribe((state) => states.push(state));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const type = (value: string, wait = SEARCH_DEBOUNCE_MS): void => {
    text.next(value);
    vi.advanceTimersByTime(wait);
  };

  it('waits for typing to pause, then searches the trimmed text once', () => {
    text.next('l');
    vi.advanceTimersByTime(100);
    text.next('la');
    vi.advanceTimersByTime(100);
    text.next(' lap ');
    vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 1);
    expect(lookup).not.toHaveBeenCalled();
    expect(states).toEqual([]);

    vi.advanceTimersByTime(1);
    expect(lookup).toHaveBeenCalledOnce();
    expect(lookup).toHaveBeenCalledWith('lap');
    expect(states).toEqual([
      { status: 'loading', term: 'lap' },
      { status: 'success', term: 'lap', results: ['lap-1', 'lap-2'] },
    ]);
  });

  it('does not search the same text twice in a row', () => {
    type('lap');
    type(' lap');
    type('lap ');
    expect(lookup).toHaveBeenCalledOnce();
  });

  it('is idle for an empty or blank text, without a request, and after the text is cleared', () => {
    type('   ');
    expect(lookup).not.toHaveBeenCalled();
    expect(states).toEqual([IDLE_SEARCH]);

    type('lap');
    type('');
    expect(lookup).toHaveBeenCalledOnce();
    expect(states.at(-1)).toEqual(IDLE_SEARCH);
  });

  it('only lets the latest text update the state (an older answer is dropped)', () => {
    const answers = new Map<string, Subject<string[]>>();
    lookup.mockImplementation((term) => {
      const answer = new Subject<string[]>();
      answers.set(term, answer);
      return answer;
    });

    type('lap');
    type('laptop');
    answers.get('lap')!.next(['stale']);
    answers.get('laptop')!.next(['fresh']);

    expect(states).toEqual([
      { status: 'loading', term: 'lap' },
      { status: 'loading', term: 'laptop' },
      { status: 'success', term: 'laptop', results: ['fresh'] },
    ]);
    expect(answers.get('lap')!.observed).toBe(false);
  });

  it('cancels a search in flight when the text is cleared', () => {
    const answer = new Subject<string[]>();
    lookup.mockReturnValue(answer);

    type('lap');
    type('');
    expect(answer.observed).toBe(false);
    expect(states.at(-1)).toEqual(IDLE_SEARCH);
  });

  it('reports a failure as an error state and keeps searching later texts', () => {
    const failure = new Error('Search is down');
    lookup.mockReturnValueOnce(throwError(() => failure));

    type('lap');
    expect(states.at(-1)).toEqual({ status: 'error', term: 'lap', error: failure });

    type('mouse');
    expect(states.at(-1)).toEqual({ status: 'success', term: 'mouse', results: ['mouse-1', 'mouse-2'] });
  });

  it('searches the current text again on refresh, but not while idle', () => {
    refresh.next();
    expect(lookup).not.toHaveBeenCalled();

    type('lap');
    refresh.next();
    expect(lookup).toHaveBeenCalledTimes(2);
    expect(lookup).toHaveBeenLastCalledWith('lap');

    type('');
    refresh.next();
    expect(lookup).toHaveBeenCalledTimes(2);
  });
});

describe('loadEach', () => {
  it('loads each ID in parallel and keeps the rows found, in the IDs\' order', async () => {
    const load = vi.fn((id: number) => of(id === 2 ? null : { id }));
    let rows: { id: number }[] = [];
    loadEach([3, 2, 1], load).subscribe((value) => (rows = value));

    expect(load.mock.calls.map(([id]) => id)).toEqual([3, 2, 1]);
    expect(rows).toEqual([{ id: 3 }, { id: 1 }]);
  });

  it('makes no request without IDs, and fails when one load fails', () => {
    const load = vi.fn((id: number) => (id === 2 ? throwError(() => new Error('down')) : of({ id })));
    let rows: unknown = null;
    loadEach([], load).subscribe((value) => (rows = value));
    expect(rows).toEqual([]);
    expect(load).not.toHaveBeenCalled();

    let error: unknown = null;
    loadEach([1, 2], load).subscribe({ error: (caught: unknown) => (error = caught) });
    expect(error).toEqual(new Error('down'));
  });
});

describe('findInPages', () => {
  const rows = Array.from({ length: 250 }, (_, index) => ({ id: index + 1 }));
  const loadPage = vi.fn((page: number, pageSize: number) =>
    of({ rows: rows.slice((page - 1) * pageSize, page * pageSize), total: rows.length }),
  );

  beforeEach(() => loadPage.mockClear());

  const find = (ids: number[], options = {}): { id: number }[] => {
    let found: { id: number }[] = [];
    findInPages(ids, (row) => row.id, loadPage, options).subscribe((value) => (found = value));
    return found;
  };

  it('reads pages only until every ID is found, and gives the rows in the IDs\' order', () => {
    expect(find([150, 3])).toEqual([{ id: 150 }, { id: 3 }]);
    expect(loadPage.mock.calls).toEqual([[1, 100], [2, 100]]);
  });

  it('stops at the end of the listing (or maxPages) and leaves out IDs it does not have', () => {
    expect(find([3, 999])).toEqual([{ id: 3 }]);
    expect(loadPage.mock.calls.map(([page]) => page)).toEqual([1, 2, 3]);

    loadPage.mockClear();
    expect(find([999], { pageSize: 10, maxPages: 4 })).toEqual([]);
    expect(loadPage).toHaveBeenCalledTimes(4);
  });

  it('makes no request without IDs', () => {
    expect(find([])).toEqual([]);
    expect(loadPage).not.toHaveBeenCalled();
  });

  // CHANGED (new): e.g. My Orders, whose cards match an ORDERS record by ORDER_ID or order number.
  it('matches a row by any of its keys, and keeps every row of a key several rows share, each once', () => {
    const lines = [{ id: 15, no: 'ORD5' }, { id: 16, no: 'ORD6' }, { id: 17, no: 'ORD6' }];
    let found: typeof lines = [];
    findInPages<(typeof lines)[number], string>(
      ['id:16', 'no:ORD6'],
      (line) => [`id:${line.id}`, `no:${line.no}`],
      () => of({ rows: lines, total: lines.length }),
    ).subscribe((value) => (found = value));

    expect(found).toEqual([lines[1], lines[2]]);
  });
});

// CHANGED (new): `?q=` opens a screen with its search applied (the Admin header search).
describe('applySearchFromUrl', () => {
  @Component({ template: '' })
  class SearchHost {
    readonly applied: string[] = [];
    constructor() {
      applySearchFromUrl((text) => this.applied.push(text));
    }
  }

  it('applies ?q= to the screen\'s search, then takes it out of the URL, also when it changes on the same screen', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: 'orders', component: SearchHost }])] });
    const harness = await RouterTestingHarness.create();
    const host = await harness.navigateByUrl('/orders?q=ORD0028&status=open', SearchHost);
    await harness.fixture.whenStable();

    expect(host.applied).toEqual(['ORD0028']);
    expect(TestBed.inject(Router).url).toBe('/orders?status=open');

    await harness.navigateByUrl('/orders?q=ORD0029');
    await harness.fixture.whenStable();
    expect(host.applied).toEqual(['ORD0028', 'ORD0029']);
    expect(TestBed.inject(Router).url).toBe('/orders');
  });

  it('does nothing without a router', () => {
    const applied: string[] = [];
    TestBed.runInInjectionContext(() => applySearchFromUrl((text) => applied.push(text)));
    expect(applied).toEqual([]);
  });
});

describe('screenSearch', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('follows the text signal, retries and refreshes when its refresh signal changes', () => {
    const text = signal('');
    const filter = signal('ACTIVE');
    const lookup = vi.fn((term: string) => of(`${term}:${filter()}`));
    const search = TestBed.runInInjectionContext(() => screenSearch(text, lookup, { refreshOn: filter }));
    const settle = (): void => {
      TestBed.tick();
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
    };
    settle();
    expect(search.active()).toBe(false);

    text.set('lap');
    settle();
    expect(search.active()).toBe(true);
    expect(search.results()).toBe('lap:ACTIVE');

    search.retry();
    expect(lookup).toHaveBeenCalledTimes(2);

    filter.set('INACTIVE');
    settle();
    expect(lookup).toHaveBeenCalledTimes(3);
    expect(search.results()).toBe('lap:INACTIVE');

    lookup.mockReturnValueOnce(throwError(() => new Error('down')));
    text.set('mouse');
    settle();
    expect(search.failed()).toBe(true);
    expect(search.results()).toBeNull();

    text.set('');
    settle();
    expect(search.state()).toEqual(IDLE_SEARCH);
    expect(search.active()).toBe(false);
  });
});

describe('searchErrorMessage', () => {
  it('uses the API message, else the fallback with the HTTP status', () => {
    expect(searchErrorMessage(new HttpErrorResponse({ status: 401, error: { message: 'Access token is required' } })))
      .toBe('Access token is required');
    expect(searchErrorMessage(new HttpErrorResponse({ status: 502, error: '<html>Bad gateway</html>' })))
      .toBe('Search could not be completed. Please try again. (HTTP 502)');
    expect(searchErrorMessage(new HttpErrorResponse({ status: 0 }))).toBe('Search could not be completed. Please try again.');
    expect(searchErrorMessage(new Error('Search is down'))).toBe('Search is down');
    expect(searchErrorMessage('?', 'Products could not be searched.')).toBe('Products could not be searched.');
  });
});
