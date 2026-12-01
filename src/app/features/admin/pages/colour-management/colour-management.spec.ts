// CHANGED (new): Admin Colour Management screen.
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ToastService } from '@core/services/toast.service';
import { ColourManagement } from './colour-management';

const LIST_URL = '/api/colours/get?COLOUR_ID=-1';
const byIdUrl = (id: number): string => `/api/colours/get?COLOUR_ID=${id}`;

function colour(id: number, name: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { COLOUR_ID: id, COLOUR_NAME: name, CREATED_AT: '2026-11-20T10:00:00.000Z', ...overrides };
}

/** Red (20 Nov), Black (no date), Navy Blue (18 Nov), in the API's order. */
const COLOURS = [
  colour(1, 'Red'),
  colour(2, 'Black', { CREATED_AT: null }),
  colour(3, 'Navy Blue', { CREATED_AT: '2026-11-18T10:00:00.000Z' }),
];

describe('ColourManagement', () => {
  let fixture: ComponentFixture<ColourManagement>;
  let http: HttpTestingController;
  let toast: ToastService;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const text = (element: Element | null | undefined = root()): string =>
    (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const rows = (): HTMLElement[] => Array.from(root().querySelectorAll('tbody tr'));
  const cells = (row: Element): string[] => Array.from(row.querySelectorAll('td'), (cell) => text(cell));
  const names = (): string[] => rows().map((row) => text(row.querySelector('.colour-name span')));
  const headers = (): string[] => Array.from(root().querySelectorAll('thead th'), (th) => text(th));
  const dialog = (): HTMLElement | null => root().querySelector('.colour-dialog:not(.colour-dialog--delete)');
  const deleteDialog = (): HTMLElement | null => root().querySelector('.colour-dialog--delete');
  const nameField = (): HTMLInputElement => root().querySelector('#colour-name') as HTMLInputElement;
  const submitButton = (): HTMLButtonElement =>
    dialog()!.querySelector('app-button[type="submit"] button, button[type="submit"]') as HTMLButtonElement;
  const buttonIn = (container: Element | null, label: string): HTMLButtonElement =>
    Array.from(container?.querySelectorAll<HTMLButtonElement>('button') ?? []).find((button) => text(button).includes(label))!;
  const actionButton = (name: string, action: 'Edit' | 'Delete'): HTMLButtonElement =>
    root().querySelector(`button[aria-label="${action} ${name}"]`) as HTMLButtonElement;
  const sortButton = (label: string): HTMLButtonElement =>
    root().querySelector(`thead button[aria-label^="Sort by ${label}"]`) as HTMLButtonElement;

  const settle = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  async function type(selector: string, value: string): Promise<void> {
    const field = root().querySelector(selector) as HTMLInputElement;
    field.value = value;
    field.dispatchEvent(new Event('input'));
    await settle();
  }

  async function click(button: HTMLButtonElement): Promise<void> {
    button.click();
    await settle();
  }

  async function flushList(data: unknown[]): Promise<void> {
    http.expectOne(LIST_URL).flush({ status: 'SUCCESS', data });
    await settle();
  }

  async function open(data: unknown[] = COLOURS): Promise<void> {
    fixture = TestBed.createComponent(ColourManagement);
    fixture.detectChanges();
    await flushList(data);
  }

  async function submit(): Promise<void> {
    dialog()!.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
  }

  async function openEdit(name: string, id: number, answer: unknown[] = [COLOURS[id - 1]]): Promise<void> {
    await click(actionButton(name, 'Edit'));
    http.expectOne(byIdUrl(id)).flush({ status: 'SUCCESS', data: answer });
    await settle();
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ColourManagement],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    toast = TestBed.inject(ToastService);
  });

  afterEach(() => {
    toast.dismiss();
    http.verify();
  });

  describe('listing (View)', () => {
    it('reads every colour (COLOUR_ID=-1) and shows each with its ID, date and actions', async () => {
      fixture = TestBed.createComponent(ColourManagement);
      fixture.detectChanges();
      expect(text(root().querySelector('[role="status"]'))).toContain('Loading colours');
      await flushList(COLOURS);

      expect(text(root().querySelector('h1'))).toContain('Colour Management');
      expect(headers()).toEqual(['Colour Name', 'Created', 'Actions']);
      expect(names()).toEqual(['Red', 'Black', 'Navy Blue']);
      const [red, black] = rows();
      expect(text(red.querySelector('.colour-name small'))).toBe('ID 1');
      expect(cells(red)[1]).toBe('20 Nov 2026');
      expect(cells(black)[1]).toBe('—');
      expect(actionButton('Red', 'Edit')).toBeTruthy();
      expect(actionButton('Red', 'Delete')).toBeTruthy();
      expect(text(root().querySelector('app-pagination'))).toContain('Showing 1–3 of 3 colours');
    });

    it('leaves out the Created column when the API sends no dates', async () => {
      await open([{ COLOUR_ID: 1, COLOUR_NAME: 'Red' }, { COLOUR_ID: 2, COLOUR_NAME: 'Blue' }]);
      expect(headers()).toEqual(['Colour Name', 'Actions']);
    });

    it('pages the list 5 at a time without another request', async () => {
      await open(Array.from({ length: 7 }, (_, index) => colour(index + 1, `Colour ${index + 1}`)));
      expect(names()).toEqual(['Colour 1', 'Colour 2', 'Colour 3', 'Colour 4', 'Colour 5']);
      expect(text(root().querySelector('app-pagination'))).toContain('Showing 1–5 of 7 colours');

      await click(root().querySelector('app-pagination button[aria-label="Next page"]') as HTMLButtonElement);
      expect(names()).toEqual(['Colour 6', 'Colour 7']);
      http.expectNone(LIST_URL);
    });

    it('searches by a part of the name or the ID, from the first page, without a request', async () => {
      await open([...COLOURS, ...Array.from({ length: 10 }, (_, index) => colour(index + 10, `Shade ${index + 10}`))]);
      await click(root().querySelector('app-pagination button[aria-label="Next page"]') as HTMLButtonElement);

      await type('#colour-search', '  BLUE ');
      expect(names()).toEqual(['Navy Blue']);
      expect(text(root().querySelector('app-pagination'))).toContain('Showing 1–1 of 1 colours');

      await type('#colour-search', '#2');
      expect(names()).toEqual(['Black']);

      await type('#colour-search', 'purple');
      expect(text(root().querySelector('tbody'))).toContain('No colours found for “purple”.');

      await type('#colour-search', '');
      expect(rows()).toHaveLength(5);
      http.expectNone(LIST_URL);
    });

    it('sorts by name and by date, ascending then descending (colours without a date last)', async () => {
      await open();
      await click(sortButton('Colour Name'));
      expect(names()).toEqual(['Black', 'Navy Blue', 'Red']);
      expect(sortButton('Colour Name').getAttribute('aria-label')).toBe('Sort by Colour Name, sorted ascending');

      await click(sortButton('Colour Name'));
      expect(names()).toEqual(['Red', 'Navy Blue', 'Black']);

      await click(sortButton('Created'));
      expect(names()).toEqual(['Navy Blue', 'Red', 'Black']);
      expect(sortButton('Colour Name').getAttribute('aria-label')).toBe('Sort by Colour Name');
      await click(sortButton('Created'));
      expect(names()).toEqual(['Red', 'Navy Blue', 'Black']);
    });

    it('shows the empty state, and an error with Try again', async () => {
      await open([]);
      expect(text(root().querySelector('.colour-empty'))).toContain('No colours yet');
      expect(root().querySelector('app-table')).toBeNull();

      fixture.destroy();
      fixture = TestBed.createComponent(ColourManagement);
      fixture.detectChanges();
      http.expectOne(LIST_URL).flush({ status: 'FAILED', message: 'Access token is required' }, { status: 401, statusText: 'Unauthorized' });
      await settle();
      expect(text(root().querySelector('.alert[role="alert"]'))).toContain('Access token is required');

      await click(buttonIn(root().querySelector('.alert[role="alert"]'), 'Try again'));
      await flushList(COLOURS);
      expect(rows()).toHaveLength(3);
    });
  });

  describe('Add Colour', () => {
    async function openAdd(): Promise<void> {
      await click(buttonIn(root().querySelector('app-page-heading'), 'Add Colour'));
    }

    it('POSTs { COLOUR_NAME }, confirms with a toast, closes and reads the list again', async () => {
      await open();
      const showSuccess = vi.spyOn(toast, 'showSuccess');
      await openAdd();
      expect(text(dialog()?.querySelector('h2'))).toBe('Add Colour');
      expect(nameField().value).toBe('');

      await type('#colour-name', '  Dark   Green ');
      await submit();

      const request = http.expectOne('/api/colours/insert');
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual({ COLOUR_NAME: 'Dark Green' });
      // While saving: the field is locked and the button shows it.
      expect(nameField().disabled).toBe(true);
      expect(text(submitButton())).toContain('Saving…');
      // A second Save sends nothing more (expectOne above / verify after).
      await submit();
      request.flush({ status: 'SUCCESS', message: 'Colour inserted successfully' });
      await settle();

      expect(dialog()).toBeNull();
      expect(showSuccess).toHaveBeenCalledWith('Colour inserted successfully');
      // The list is read again (quietly: the table stays on screen meanwhile).
      expect(rows()).toHaveLength(3);
      await flushList([...COLOURS, colour(4, 'Dark Green')]);
      expect(names()).toContain('Dark Green');
    });

    it('requires a name and refuses one another colour already has', async () => {
      await open();
      await openAdd();
      await submit();
      expect(text(dialog()!.querySelector('.colour-field__error'))).toBe('Enter a colour name.');
      expect(nameField().getAttribute('aria-invalid')).toBe('true');

      await type('#colour-name', '   ');
      expect(text(dialog()!.querySelector('.colour-field__error'))).toBe('Enter a colour name.');

      await type('#colour-name', ' navy   BLUE ');
      expect(text(dialog()!.querySelector('.colour-field__error'))).toBe('A colour with this name already exists.');

      await type('#colour-name', 'x'.repeat(101));
      expect(text(dialog()!.querySelector('.colour-field__error'))).toBe('Use 100 characters or fewer.');

      await type('#colour-name', 'Teal');
      expect(dialog()!.querySelector('.colour-field__error')).toBeNull();
      http.expectNone('/api/colours/insert');
    });

    it('keeps the dialog open with the API error when the insert fails, and shows a toast', async () => {
      await open();
      const showError = vi.spyOn(toast, 'showError');
      await openAdd();
      await type('#colour-name', 'Teal');
      await submit();
      http.expectOne('/api/colours/insert').flush({ status: 'FAILED', message: 'Colour already exists' });
      await settle();

      expect(dialog()).not.toBeNull();
      expect(text(dialog()?.querySelector('.colour-dialog__error'))).toBe('Colour already exists');
      expect(showError).toHaveBeenCalledWith('Colour already exists');
      expect(nameField().disabled).toBe(false);
      http.expectNone(LIST_URL);

      // Cancel closes it without a request.
      await click(buttonIn(dialog(), 'Cancel'));
      expect(dialog()).toBeNull();
    });
  });

  describe('Edit Colour', () => {
    it('reads the colour by its ID, then PUTs { COLOUR_ID, COLOUR_NAME } and reads the list again', async () => {
      await open();
      await click(actionButton('Red', 'Edit'));

      expect(text(dialog()?.querySelector('h2'))).toBe('Edit Colour');
      expect(text(dialog()?.querySelector('[role="status"]'))).toContain('Loading colour');
      expect(nameField().disabled).toBe(true);
      // Nothing is saved before the colour was read.
      await submit();
      http.expectNone('/api/colours/update');

      // The API's current name (changed since the list was read) fills the form.
      http.expectOne(byIdUrl(1)).flush({ status: 'SUCCESS', data: [colour(1, 'Crimson')] });
      await settle();
      expect(dialog()?.querySelector('[role="status"]')).toBeNull();
      expect(nameField().disabled).toBe(false);
      expect(nameField().value).toBe('Crimson');

      await type('#colour-name', 'Dark Red');
      await submit();
      const request = http.expectOne('/api/colours/update');
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({ COLOUR_ID: 1, COLOUR_NAME: 'Dark Red' });
      request.flush({ status: 'SUCCESS', message: 'Colour updated successfully' });
      await settle();

      expect(dialog()).toBeNull();
      await flushList([colour(1, 'Dark Red'), COLOURS[1], COLOURS[2]]);
      expect(names()).toEqual(['Dark Red', 'Black', 'Navy Blue']);
    });

    it('lets a colour keep its own name, but not take another colour\'s', async () => {
      await open();
      await openEdit('Black', 2);
      await type('#colour-name', 'BLACK');
      expect(dialog()!.querySelector('.colour-field__error')).toBeNull();

      await type('#colour-name', 'red');
      await submit();
      expect(text(dialog()!.querySelector('.colour-field__error'))).toBe('A colour with this name already exists.');
      http.expectNone('/api/colours/update');
    });

    it('offers Try again when the colour cannot be read', async () => {
      await open();
      await click(actionButton('Red', 'Edit'));
      http.expectOne(byIdUrl(1)).flush({ message: 'Server error' }, { status: 500, statusText: 'Server Error' });
      await settle();

      const alert = dialog()!.querySelector('.colour-dialog__error--retry');
      expect(text(alert)).toContain('Server error');
      expect(nameField().disabled).toBe(true);

      await click(buttonIn(alert, 'Try again'));
      http.expectOne(byIdUrl(1)).flush({ status: 'SUCCESS', data: [COLOURS[0]] });
      await settle();
      expect(dialog()!.querySelector('.colour-dialog__error--retry')).toBeNull();
      expect(nameField().disabled).toBe(false);
    });

    it('says so when the colour no longer exists, and reads the list again', async () => {
      await open();
      await openEdit('Red', 1, []);

      expect(text(dialog()?.querySelector('[role="alert"]'))).toContain('This colour no longer exists');
      expect(nameField().disabled).toBe(true);
      await flushList([COLOURS[1], COLOURS[2]]);
      expect(names()).toEqual(['Black', 'Navy Blue']);
    });

    it('closing the dialog drops the read in progress', async () => {
      await open();
      await click(actionButton('Red', 'Edit'));
      const request = http.expectOne(byIdUrl(1));
      await click(buttonIn(dialog(), 'Cancel'));
      expect(dialog()).toBeNull();
      expect(request.cancelled).toBe(true);
    });
  });

  describe('Delete Colour', () => {
    it('asks first, then DELETEs { COLOUR_ID }, takes it off the list and reads the list again', async () => {
      await open();
      const showSuccess = vi.spyOn(toast, 'showSuccess');
      await click(actionButton('Navy Blue', 'Delete'));
      expect(text(deleteDialog())).toContain('Delete “Navy Blue”? This cannot be undone.');
      http.expectNone('/api/colours/delete');

      await click(buttonIn(deleteDialog(), 'Delete'));
      const request = http.expectOne('/api/colours/delete');
      expect(request.request.method).toBe('DELETE');
      expect(request.request.body).toEqual({ COLOUR_ID: 3 });
      expect(text(buttonIn(deleteDialog(), 'Deleting'))).toContain('Deleting…');
      request.flush({ status: 'SUCCESS', message: 'Colour deleted successfully' });
      await settle();

      expect(deleteDialog()).toBeNull();
      expect(showSuccess).toHaveBeenCalledWith('Colour deleted successfully');
      expect(names()).toEqual(['Red', 'Black']);
      await flushList([COLOURS[0], COLOURS[1]]);
    });

    it('Cancel sends nothing', async () => {
      await open();
      await click(actionButton('Red', 'Delete'));
      await click(buttonIn(deleteDialog(), 'Cancel'));
      expect(deleteDialog()).toBeNull();
      expect(names()).toContain('Red');
      http.expectNone('/api/colours/delete');
    });

    it('keeps the colour and shows why the backend refused the delete', async () => {
      await open();
      await click(actionButton('Red', 'Delete'));
      await click(buttonIn(deleteDialog(), 'Delete'));
      http.expectOne('/api/colours/delete').flush(
        { status: 'FAILED', message: 'Colour is used by product variants' },
        { status: 409, statusText: 'Conflict' },
      );
      await settle();

      expect(text(deleteDialog()?.querySelector('.colour-dialog__error'))).toBe('Colour is used by product variants');
      expect(names()).toContain('Red');
      http.expectNone(LIST_URL);
    });
  });
});
