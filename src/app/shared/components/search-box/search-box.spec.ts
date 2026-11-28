import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SearchBox, SearchSuggestion, SearchSuggestions } from './search-box';

describe('SearchBox', () => {
  let component: SearchBox;
  let fixture: ComponentFixture<SearchBox>;
  let root: HTMLElement;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SearchBox],
    }).compileComponents();

    fixture = TestBed.createComponent(SearchBox);
    component = fixture.componentInstance;
    root = fixture.nativeElement as HTMLElement;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  // CHANGED (new): the optional suggestion dropdown (storefront header search).
  const field = (): HTMLInputElement => root.querySelector('input') as HTMLInputElement;
  const panel = (): HTMLElement | null => root.querySelector('.search-box__panel');
  const options = (): HTMLElement[] => Array.from(root.querySelectorAll<HTMLElement>('[role="option"]'));
  const items: SearchSuggestion[] = [
    {
      id: 'PRODUCTS:18', label: 'Samsung Galaxy M14', detail: 'Samsung · Mobiles', caption: 'SKU: SKU0018', meta: '₹13,999',
      imageSrc: 'https://img.test/18.png',
    },
    { id: 'PRODUCTS:19', label: 'Samsung 55" Crystal TV', imageSrc: null },
    { id: 'PRODUCTS:20', label: 'Samsung Washing Machine' },
  ];
  const results = (overrides: Partial<SearchSuggestions> & { items?: SearchSuggestion[] } = {}): SearchSuggestions => {
    const { items: shown = items, ...rest } = overrides;
    return { term: 'sam', status: 'success', groups: [{ id: 'PRODUCTS', label: 'Products', items: shown }], hasMore: false, ...rest };
  };

  async function show(suggestions: SearchSuggestions | null): Promise<void> {
    fixture.componentRef.setInput('suggestions', suggestions);
    await fixture.whenStable();
  }

  async function type(value: string): Promise<void> {
    field().value = value;
    field().dispatchEvent(new Event('input', { bubbles: true }));
    await fixture.whenStable();
  }

  async function press(key: string): Promise<KeyboardEvent> {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    field().dispatchEvent(event);
    await fixture.whenStable();
    return event;
  }

  it('stays a plain search box without suggestions (the Products and Offers toolbars)', async () => {
    const submitted = vi.fn();
    component.submitted.subscribe(submitted);
    await type('  shoes ');

    expect(field().getAttribute('role')).toBeNull();
    expect(field().getAttribute('aria-expanded')).toBeNull();
    expect(panel()).toBeNull();
    expect(root.querySelector('[aria-live]')).toBeNull();

    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(submitted).toHaveBeenCalledWith('shoes');
  });

  it('opens a combobox list of the suggestions while typing', async () => {
    await show(results());
    expect(panel()).toBeNull();
    expect(field().getAttribute('aria-expanded')).toBe('false');

    await type('sam');

    expect(panel()).not.toBeNull();
    expect(field().getAttribute('role')).toBe('combobox');
    expect(field().getAttribute('aria-autocomplete')).toBe('list');
    expect(field().getAttribute('autocomplete')).toBe('off');
    expect(field().getAttribute('aria-expanded')).toBe('true');
    expect(field().getAttribute('aria-controls')).toBe('search-box-input-suggestions');
    expect(root.querySelector('#search-box-input-suggestions')?.getAttribute('role')).toBe('listbox');
    expect(options().map((option) => option.querySelector('.search-box__label')?.textContent?.trim())).toEqual([
      'Samsung Galaxy M14', 'Samsung 55" Crystal TV', 'Samsung Washing Machine',
    ]);
    expect(options()[0].querySelector('.search-box__detail')?.textContent).toBe('Samsung · Mobiles');
    expect(options()[0].querySelector('.search-box__caption')?.textContent).toBe('SKU: SKU0018');
    expect(options()[0].querySelector('.search-box__meta')?.textContent).toBe('₹13,999');
    // One section: its heading is for screen readers only.
    expect(root.querySelector('[role="group"]')?.getAttribute('aria-labelledby')).toBe('search-box-input-suggestions-PRODUCTS');
    expect(root.querySelector('.search-box__group')?.classList).toContain('visually-hidden');
    expect(options()[0].querySelector('img')?.getAttribute('src')).toBe('https://img.test/18.png');
    expect(options()[1].querySelector('img')).toBeNull();
    expect(options()[1].querySelector('svg')).not.toBeNull();
    expect(root.querySelector('[aria-live]')?.textContent).toContain('3 results available.');
  });

  it('moves through the options with the arrow keys and opens the active one with Enter', async () => {
    const selected = vi.fn();
    const submitted = vi.fn();
    component.suggestionSelected.subscribe(selected);
    component.submitted.subscribe(submitted);
    await show(results());
    await type('sam');

    expect((await press('ArrowDown')).defaultPrevented).toBe(true);
    expect(field().getAttribute('aria-activedescendant')).toBe('search-box-input-suggestions-option-0');
    expect(options()[0].classList).toContain('is-active');
    expect(options()[0].getAttribute('aria-selected')).toBe('true');
    await press('ArrowDown');
    await press('ArrowDown');
    await press('ArrowDown');
    // Wrapped around to the first option, then back to the last.
    expect(field().getAttribute('aria-activedescendant')).toBe('search-box-input-suggestions-option-0');
    await press('ArrowUp');
    expect(field().getAttribute('aria-activedescendant')).toBe('search-box-input-suggestions-option-2');

    expect((await press('Enter')).defaultPrevented).toBe(true);
    expect(selected).toHaveBeenCalledWith(items[2]);
    expect(submitted).not.toHaveBeenCalled();
    expect(panel()).toBeNull();
  });

  it('shows a heading per section and moves through the sections in order', async () => {
    const selected = vi.fn();
    component.suggestionSelected.subscribe(selected);
    const category: SearchSuggestion = { id: 'CATEGORIES:3', label: 'Smart TVs' };
    await show({
      ...results(),
      groups: [
        { id: 'PRODUCTS', label: 'Products', items: items.slice(0, 2) },
        { id: 'BRANDS', label: 'Brands', items: [] },
        { id: 'CATEGORIES', label: 'Categories', items: [category] },
      ],
    });
    await type('sam');

    const headings = Array.from(root.querySelectorAll('.search-box__group'));
    expect(headings.map((heading) => heading.textContent?.trim())).toEqual(['Products', 'Categories']);
    expect(headings.every((heading) => !heading.classList.contains('visually-hidden'))).toBe(true);
    expect(options().map((option) => option.id)).toEqual([0, 1, 2].map((index) => `search-box-input-suggestions-option-${index}`));

    await press('ArrowUp');
    await press('Enter');
    expect(selected).toHaveBeenCalledWith(category);
  });

  it('lets Enter submit the search when no option is active, and closes the list', async () => {
    const submitted = vi.fn();
    component.submitted.subscribe(submitted);
    await show(results());
    await type('sam');

    expect((await press('Enter')).defaultPrevented).toBe(false);
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await fixture.whenStable();

    expect(submitted).toHaveBeenCalledWith('sam');
    expect(panel()).toBeNull();
  });

  it('opens a clicked option, and keeps the focus in the field while clicking in the list', async () => {
    const selected = vi.fn();
    component.suggestionSelected.subscribe(selected);
    await show(results());
    await type('sam');

    const mousedown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    options()[1].dispatchEvent(mousedown);
    expect(mousedown.defaultPrevented).toBe(true);
    options()[1].click();
    await fixture.whenStable();

    expect(selected).toHaveBeenCalledWith(items[1]);
    expect(panel()).toBeNull();
  });

  it('closes on Escape and when the focus leaves the search box, and reopens on focus', async () => {
    await show(results());
    await type('sam');

    expect((await press('Escape')).defaultPrevented).toBe(true);
    expect(panel()).toBeNull();

    field().dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    await fixture.whenStable();
    expect(panel()).not.toBeNull();

    // Focus moving to the search button stays inside; leaving the box closes the list.
    field().dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: root.querySelector('button') }));
    await fixture.whenStable();
    expect(panel()).not.toBeNull();
    field().dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    await fixture.whenStable();
    expect(panel()).toBeNull();
  });

  it('closes on a click outside the search area, but not on one inside it', async () => {
    await show(results());
    await type('sam');

    (root.querySelector('.search-box__option') as HTMLElement).dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    field().click();
    await fixture.whenStable();
    expect(panel()).not.toBeNull();

    document.body.click();
    await fixture.whenStable();
    expect(panel()).toBeNull();
  });

  it('hides the list at once when the field is emptied', async () => {
    await show(results());
    await type('sam');
    expect(panel()).not.toBeNull();

    await type('  ');
    expect(panel()).toBeNull();
  });

  it('shows the searching, no results, error and show-more states', async () => {
    const more = vi.fn();
    const retried = vi.fn();
    component.moreSuggestionsRequested.subscribe(more);
    component.suggestionsRetried.subscribe(retried);
    await show(results({ status: 'idle', items: [] }));
    await type('s');
    expect(panel()).toBeNull();

    await show(results({ status: 'loading', items: [] }));
    expect(panel()?.textContent).toContain('Searching…');
    expect(root.querySelector('[aria-live]')?.textContent).toBe('Searching…');

    await show(results({ status: 'success', items: [], term: 'zzz' }));
    expect(panel()?.textContent).toContain('No results found for “zzz”.');
    expect(options().length).toBe(0);

    await show(results({ status: 'error', items: [], error: 'Search is not available right now. Please try again.' }));
    expect(panel()?.querySelector('[role="alert"]')?.textContent).toContain('Search is not available right now.');
    (panel()?.querySelector('[role="alert"] button') as HTMLButtonElement).click();
    expect(retried).toHaveBeenCalledOnce();

    await show(results({ hasMore: true }));
    const showMore = panel()?.querySelector('.search-box__more button') as HTMLButtonElement;
    expect(showMore.textContent).toContain('Show more results');
    showMore.click();
    expect(more).toHaveBeenCalledOnce();

    // Loading the next page keeps the results shown.
    await show(results({ status: 'loading' }));
    expect(options().length).toBe(3);
    expect(panel()?.textContent).toContain('Loading more results…');
  });

  it('shows the placeholder for a thumbnail that cannot be loaded', async () => {
    await show(results());
    await type('sam');

    options()[0].querySelector('img')!.dispatchEvent(new Event('error'));
    await fixture.whenStable();

    expect(options()[0].querySelector('img')).toBeNull();
    expect(options()[0].querySelector('svg')).not.toBeNull();
  });
});
