import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  Renderer2,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { Button } from '../button/button';
import { Input } from '../input/input';
import { LoadingSpinner } from '../loading-spinner/loading-spinner';

/** One entry of the suggestion dropdown. */
// CHANGED (new)
export interface SearchSuggestion {
  id: string;
  label: string;
  /** A second line, e.g. the brand and category. */
  detail?: string;
  /** A third, smaller line, e.g. the SKU. */
  caption?: string;
  /** Shown at the end of the row, e.g. the price. */
  meta?: string;
  /** Thumbnail URL; without one the row shows a placeholder icon. */
  imageSrc?: string | null;
  /** Hide the thumbnail when a result should show only its name. Defaults to showing it. */
  showImage?: boolean;
}

/** A section of the dropdown (e.g. Products); its heading is shown when there is more than one section. */
// CHANGED (new)
export interface SearchSuggestionGroup {
  id: string;
  label: string;
  items: readonly SearchSuggestion[];
}

/**
 * What the suggestion dropdown shows for `term`. `status` is that of the latest request: 'idle' (nothing searched,
 * e.g. the text is too short) keeps the dropdown closed; 'loading' and 'error' keep the items already shown (a "Show
 * more" request); `hasMore` offers "Show more results".
 */
// CHANGED (new)
export interface SearchSuggestions {
  term: string;
  status: 'idle' | 'loading' | 'success' | 'error';
  groups: readonly SearchSuggestionGroup[];
  hasMore: boolean;
  /** Shown when status is 'error'. */
  error?: string;
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, Input, LoadingSpinner],
  selector: 'app-search-box',
  styleUrl: './search-box.scss',
  templateUrl: './search-box.html',
  // CHANGED (new): the dropdown closes when focus leaves the search box, and on Escape.
  host: {
    '(focusout)': 'onFocusOut($event)',
    '(keydown.escape)': 'closeSuggestions()',
  },
})
export class SearchBox {
  // CHANGED (new)
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly renderer = inject(Renderer2);
  private readonly document = inject(DOCUMENT);
  readonly name = input('q');
  readonly inputId = input('search-box-input');
  readonly placeholder = input('Search...');
  readonly ariaLabel = input('Search');
  readonly value = input('');
  readonly submitLabel = input('Search');
  readonly buttonSize = input<'normal' | 'small'>('small');
  // CHANGED: also 'icon' (a plain icon button, e.g. in the Admin header's search).
  readonly buttonVariant = input<'primary' | 'accent' | 'icon'>('primary');
  readonly iconOnly = input(false);
  /** The suggestion dropdown under the field (a combobox list); null, the default, leaves it out. */
  // CHANGED (new)
  readonly suggestions = input<SearchSuggestions | null>(null);
  readonly changed = output<string>();
  readonly submitted = output<string>();
  // CHANGED (new): a suggestion was chosen (click, or Enter on the arrow-key option); "Show more results"; "Try again".
  readonly suggestionSelected = output<SearchSuggestion>();
  readonly moreSuggestionsRequested = output<void>();
  readonly suggestionsRetried = output<void>();

  // ---- Suggestion dropdown (CHANGED (new)) ----
  private readonly open = signal(false);
  /** The text in the field now (the dropdown hides at once when it is emptied, before the next search answers). */
  private readonly text = linkedSignal(() => this.value());
  /** Every option, in the order shown (sections one after another): the arrow keys move through them. */
  protected readonly items = computed(() => (this.suggestions()?.groups ?? []).flatMap((group) => group.items));
  /** The sections with each option's position in `items`. */
  protected readonly groups = computed(() => {
    let index = 0;
    return (this.suggestions()?.groups ?? [])
      .filter((group) => group.items.length)
      .map((group) => ({ ...group, options: group.items.map((item) => ({ item, index: index++ })) }));
  });
  /** The option the arrow keys or the pointer are on (-1: none); back to none for each new search text. */
  protected readonly activeIndex = linkedSignal<string, number>({
    source: () => this.suggestions()?.term ?? '',
    computation: () => -1,
  });
  /** Thumbnails the browser could not show (their rows show the placeholder). */
  protected readonly brokenImages = signal<ReadonlySet<string>>(new Set());
  protected readonly listboxId = computed(() => `${this.inputId()}-suggestions`);
  protected readonly expanded = computed(
    () => this.open() && (this.suggestions()?.status ?? 'idle') !== 'idle' && this.text().trim() !== '',
  );
  protected readonly activeOptionId = computed(() => {
    const index = this.activeIndex();
    return this.expanded() && index >= 0 && index < this.items().length ? this.optionId(index) : null;
  });
  /** Read out by screen readers (polite) while the dropdown is open; an error is an alert of its own. */
  protected readonly announcement = computed(() => {
    const suggestions = this.suggestions();
    if (!suggestions || !this.expanded() || suggestions.status === 'error') return '';
    const count = this.items().length;
    if (suggestions.status === 'loading') return count ? 'Loading more results…' : 'Searching…';
    return count
      ? `${count} ${count === 1 ? 'result' : 'results'} available. Use the up and down arrow keys to choose one.`
      : `No results found for “${suggestions.term}”.`;
  });

  constructor() {
    // CHANGED (new): a click outside closes the dropdown, also where it does not move the focus (e.g. iOS Safari).
    // The document listener exists only while the dropdown is open.
    effect((onCleanup) => {
      if (!this.expanded()) return;
      const stop = this.renderer.listen(this.document, 'click', (event: Event) => {
        if (!(event.target instanceof Node) || !this.host.nativeElement.contains(event.target)) this.closeSuggestions();
      });
      onCleanup(stop);
    });
  }

  protected optionId(index: number): string {
    return `${this.listboxId()}-option-${index}`;
  }

  protected updateValue(event: Event): void {
    const target = event.target;
    if (target instanceof HTMLInputElement) {
      // CHANGED (new)
      this.text.set(target.value);
      this.changed.emit(target.value);
    }
    // CHANGED (new)
    if (this.suggestions()) this.open.set(true);
  }

  // CHANGED (new)
  protected openSuggestions(): void {
    if (this.suggestions()) this.open.set(true);
  }

  // CHANGED (new)
  protected closeSuggestions(): void {
    this.open.set(false);
  }

  /** Focus moved outside the search box (Tab, or a click elsewhere): close the dropdown. */
  // CHANGED (new)
  protected onFocusOut(event: FocusEvent): void {
    const next = event.relatedTarget;
    if (!(next instanceof Node) || !this.host.nativeElement.contains(next)) this.closeSuggestions();
  }

  /** Combobox keys: Up/Down move through the options (and open the dropdown), Enter chooses one, Escape closes. */
  // CHANGED (new)
  protected onKeydown(event: KeyboardEvent): void {
    if (!this.suggestions()) return;
    const items = this.items();
    const count = items.length;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!this.expanded()) {
        this.open.set(true);
        return;
      }
      if (!count) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const current = this.activeIndex();
      const next = current < 0 ? (step > 0 ? 0 : count - 1) : (current + step + count) % count;
      this.activeIndex.set(next);
      this.scrollToOption(next);
    } else if (event.key === 'Enter') {
      // Enter on an option opens it; otherwise the form is submitted as before.
      const index = this.activeIndex();
      if (this.expanded() && index >= 0 && index < count) {
        event.preventDefault();
        this.select(items[index]);
      }
    } else if (event.key === 'Escape' && this.expanded()) {
      // Also keeps the browser from clearing the search field.
      event.preventDefault();
      this.closeSuggestions();
    }
  }

  // CHANGED (new)
  protected select(item: SearchSuggestion): void {
    this.closeSuggestions();
    this.suggestionSelected.emit(item);
  }

  // CHANGED (new)
  protected imageFailed(src: string): void {
    this.brokenImages.update((broken) => (broken.has(src) ? broken : new Set(broken).add(src)));
  }

  protected submit(event: SubmitEvent): void {
    event.preventDefault();
    // CHANGED (new)
    this.closeSuggestions();
    const form = event.currentTarget;
    if (form instanceof HTMLFormElement) {
      const data = new FormData(form);
      this.submitted.emit(String(data.get(this.name()) ?? '').trim());
    }
  }

  /** Keeps the arrow-key option in view in a scrolled dropdown. */
  // CHANGED (new)
  private scrollToOption(index: number): void {
    const id = this.optionId(index);
    afterNextRender(
      () => this.host.nativeElement.querySelector<HTMLElement>(`[id="${id}"]`)?.scrollIntoView?.({ block: 'nearest' }),
      { injector: this.injector },
    );
  }
}
