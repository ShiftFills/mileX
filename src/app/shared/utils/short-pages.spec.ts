// CHANGED (new): paging a list API whose pages can be short without being the last (products/get).
import { ShortPageTracker } from './short-pages';

const item = (id: number) => ({ id: String(id), active: id !== 99 });
const ids = (items: readonly { id: string }[] | null) => items?.map((entry) => Number(entry.id)) ?? null;

describe('ShortPageTracker', () => {
  it('offers a next page after a short page, and learns the last page from an empty one', () => {
    const pages = new ShortPageTracker<ReturnType<typeof item>>();

    // The live API with LIMIT=10: 5 products, then 2, then none.
    expect(ids(pages.accept(1, [16, 17, 18, 19, 27].map(item)))).toEqual([16, 17, 18, 19, 27]);
    expect(pages.hasNext(1)).toBe(true);
    expect(pages.summary(1, 'products')).toBe('Showing 1–5 products');
    expect(pages.total()).toBeUndefined();

    expect(ids(pages.accept(2, [31, 32].map(item)))).toEqual([31, 32]);
    expect(pages.summary(2, 'products')).toBe('Showing 6–7 products');

    expect(pages.accept(3, [])).toBeNull();
    expect(pages.lastPage()).toBe(2);
    expect(pages.hasNext(2)).toBe(false);
    expect(pages.hasNext(1)).toBe(true);
    expect(pages.total()).toBe(7);
    expect(pages.summary(2, 'products')).toBe('Showing 6–7 of 7 products');
    expect(pages.summary(1, 'products')).toBe('Showing 1–5 of 7 products');
  });

  it('shows an item on the first page it came on only, also when a page is read again', () => {
    const pages = new ShortPageTracker<ReturnType<typeof item>>();
    pages.accept(1, [1, 2, 3].map(item));

    expect(ids(pages.accept(2, [3, 4].map(item)))).toEqual([4]);
    expect(ids(pages.accept(1, [1, 2, 3].map(item)))).toEqual([1, 2, 3]);
    expect(pages.summary(2, 'products')).toBe('Showing 4–4 products');
  });

  it('leaves out what `show` refuses, and an empty first page is the whole (empty) list', () => {
    const pages = new ShortPageTracker<ReturnType<typeof item>>();
    expect(ids(pages.accept(1, [1, 99].map(item), (entry) => entry.active))).toEqual([1]);

    const empty = new ShortPageTracker<ReturnType<typeof item>>();
    expect(empty.accept(1, [])).toEqual([]);
    expect(empty.lastPage()).toBe(1);
    expect(empty.total()).toBe(0);
  });

  it('says "Page N" while an earlier page was not read, and forgets every page on reset', () => {
    const pages = new ShortPageTracker<ReturnType<typeof item>>();
    pages.accept(3, [21, 22].map(item));
    expect(pages.summary(3, 'products')).toBe('Page 3');
    expect(pages.has(2)).toBe(false);
    expect(pages.has(3)).toBe(true);

    pages.accept(5, []);
    expect(pages.lastPage()).toBe(4);
    pages.reset();
    expect(pages.lastPage()).toBeNull();
    expect(pages.has(3)).toBe(false);
  });
});
