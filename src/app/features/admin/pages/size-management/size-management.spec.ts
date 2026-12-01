// CHANGED (new): Admin Size Management screen.
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ToastService } from '@core/services/toast.service';
import { SizeManagement } from './size-management';

const LIST_URL = '/api/sizes/get?SIZE_ID=-1';
const byIdUrl = (id: number): string => `/api/sizes/get?SIZE_ID=${id}`;

function size(id: number, name: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { SIZE_ID: id, SIZE_NAME: name, CREATED_AT: '2026-11-20T10:00:00.000Z', ...overrides };
}

/** M (20 Nov), L (no date), XL (18 Nov), in the API's order. */
const SIZES = [
  size(1, 'M'),
  size(2, 'L', { CREATED_AT: null }),
  size(3, 'XL', { CREATED_AT: '2026-11-18T10:00:00.000Z' }),
];

describe('SizeManagement', () => {
  let fixture: ComponentFixture<SizeManagement>;
  let http: HttpTestingController;
  let toast: ToastService;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const text = (element: Element | null | undefined = root()): string =>
    (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const rows = (): HTMLElement[] => Array.from(root().querySelectorAll('tbody tr'));
  const cells = (row: Element): string[] => Array.from(row.querySelectorAll('td'), (cell) => text(cell));
  const names = (): string[] => rows().map((row) => text(row.querySelector('.size-name span')));
  const headers = (): string[] => Array.from(root().querySelectorAll('thead th'), (th) => text(th));
  const dialog = (): HTMLElement | null => root().querySelector('.size-dialog:not(.size-dialog--delete)');
  const deleteDialog = (): HTMLElement | null => root().querySelector('.size-dialog--delete');
  const nameField = (): HTMLInputElement => root().querySelector('#size-name') as HTMLInputElement;
  const submitButton = (): HTMLButtonElement => dialog()!.querySelector('button[type="submit"]') as HTMLButtonElement;
  const buttonIn = (container: Element | null, label: string): HTMLButtonElement =>
    Array.from(container?.querySelectorAll<HTMLButtonElement>('button') ?? []).find((button) => text(button).includes(label))!;
  const actionButton = (name: string, action: 'Edit' | 'Delete'): HTMLButtonElement =>
    root().querySelector(`button[aria-label="${action} ${name}"]`) as HTMLButtonElement;
  const sortButton = (label: string): HTMLButtonElement =>
    root().querySelector(`thead button[aria-label^="Sort by ${label}"]`) as HTMLButtonElement;
  const nextPage = (): HTMLButtonElement =>
    root().querySelector('app-pagination button[aria-label="Next page"]') as HTMLButtonElement;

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

  async function open(data: unknown[] = SIZES): Promise<void> {
    fixture = TestBed.createComponent(SizeManagement);
    fixture.detectChanges();
    await flushList(data);
  }

  async function submit(): Promise<void> {
    dialog()!.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
  }

  async function openEdit(name: string, id: number, answer: unknown[] = [SIZES[id - 1]]): Promise<void> {
    await click(actionButton(name, 'Edit'));
    http.expectOne(byIdUrl(id)).flush({ status: 'SUCCESS', data: answer });
    await settle();
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SizeManagement],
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
    it('reads every size (SIZE_ID=-1) and shows each with its ID, date and actions', async () => {
      fixture = TestBed.createComponent(SizeManagement);
      fixture.detectChanges();
      expect(text(root().querySelector('[role="status"]'))).toContain('Loading sizes');
      await flushList(SIZES);

      expect(text(root().querySelector('h1'))).toContain('Size Management');
      expect(headers()).toEqual(['Size Name', 'Created', 'Actions']);
      expect(names()).toEqual(['M', 'L', 'XL']);
      const [medium, large] = rows();
      expect(text(medium.querySelector('.size-name small'))).toBe('ID 1');
      expect(cells(medium)[1]).toBe('20 Nov 2026');
      expect(cells(large)[1]).toBe('—');
      expect(actionButton('M', 'Edit')).toBeTruthy();
      expect(actionButton('M', 'Delete')).toBeTruthy();
      expect(text(root().querySelector('app-pagination'))).toContain('Showing 1–3 of 3 sizes');
    });

    it('leaves out the Created column when the API sends no dates', async () => {
      await open([{ SIZE_ID: 1, SIZE_NAME: 'S' }, { SIZE_ID: 2, SIZE_NAME: 'M' }]);
      expect(headers()).toEqual(['Size Name', 'Actions']);
    });

    it('pages the list 5 at a time without another request', async () => {
      await open(Array.from({ length: 7 }, (_, index) => size(index + 1, `Size ${index + 1}`)));
      expect(names()).toEqual(['Size 1', 'Size 2', 'Size 3', 'Size 4', 'Size 5']);
      expect(text(root().querySelector('app-pagination'))).toContain('Showing 1–5 of 7 sizes');

      await click(nextPage());
      expect(names()).toEqual(['Size 6', 'Size 7']);
      http.expectNone(LIST_URL);
    });

    it('searches by a part of the name or the ID, from the first page, without a request', async () => {
      await open([...SIZES, ...Array.from({ length: 10 }, (_, index) => size(index + 10, `${index + 26}`))]);
      await click(nextPage());

      await type('#size-search', '  xl ');
      expect(names()).toEqual(['XL']);
      expect(text(root().querySelector('app-pagination'))).toContain('Showing 1–1 of 1 sizes');

      await type('#size-search', '#2');
      expect(names()).toEqual(['L']);

      await type('#size-search', 'xs');
      expect(text(root().querySelector('tbody'))).toContain('No sizes found for “xs”.');

      await type('#size-search', '');
      expect(rows()).toHaveLength(5);
      http.expectNone(LIST_URL);
    });

    it('sorts by name and by date, ascending then descending (sizes without a date last)', async () => {
      await open();
      await click(sortButton('Size Name'));
      expect(names()).toEqual(['L', 'M', 'XL']);
      expect(sortButton('Size Name').getAttribute('aria-label')).toBe('Sort by Size Name, sorted ascending');

      await click(sortButton('Size Name'));
      expect(names()).toEqual(['XL', 'M', 'L']);

      await click(sortButton('Created'));
      expect(names()).toEqual(['XL', 'M', 'L']);
      expect(sortButton('Size Name').getAttribute('aria-label')).toBe('Sort by Size Name');
      await click(sortButton('Created'));
      expect(names()).toEqual(['M', 'XL', 'L']);
    });

    it('sorts numeric sizes in number order', async () => {
      await open([size(1, '32'), size(2, '8'), size(3, '28')]);
      await click(sortButton('Size Name'));
      expect(names()).toEqual(['8', '28', '32']);
    });

    it('shows the empty state, and an error with Try again', async () => {
      await open([]);
      expect(text(root().querySelector('.size-empty'))).toContain('No sizes yet');
      expect(root().querySelector('app-table')).toBeNull();

      fixture.destroy();
      fixture = TestBed.createComponent(SizeManagement);
      fixture.detectChanges();
      http.expectOne(LIST_URL).flush(
        { status: 'FAILED', message: 'Access token is required' },
        { status: 401, statusText: 'Unauthorized' },
      );
      await settle();
      expect(text(root().querySelector('.alert[role="alert"]'))).toContain('Access token is required');

      await click(buttonIn(root().querySelector('.alert[role="alert"]'), 'Try again'));
      await flushList(SIZES);
      expect(rows()).toHaveLength(3);
    });
  });

  describe('Add Size', () => {
    async function openAdd(): Promise<void> {
      await click(buttonIn(root().querySelector('app-page-heading'), 'Add Size'));
    }

    it('POSTs { SIZE_NAME }, confirms with a toast, closes and reads the list again', async () => {
      await open();
      const showSuccess = vi.spyOn(toast, 'showSuccess');
      await openAdd();
      expect(text(dialog()?.querySelector('h2'))).toBe('Add Size');
      expect(nameField().value).toBe('');

      await type('#size-name', '  XXL ');
      await submit();

      const request = http.expectOne('/api/sizes/insert');
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual({ SIZE_NAME: 'XXL' });
      // While saving: the field is locked and the button shows it.
      expect(nameField().disabled).toBe(true);
      expect(text(submitButton())).toContain('Saving…');
      // A second Save sends nothing more (expectOne above / verify after).
      await submit();
      request.flush({ status: 'SUCCESS', message: 'Size inserted successfully' });
      await settle();

      expect(dialog()).toBeNull();
      expect(showSuccess).toHaveBeenCalledWith('Size inserted successfully');
      // The list is read again (quietly: the table stays on screen meanwhile).
      expect(rows()).toHaveLength(3);
      await flushList([...SIZES, size(4, 'XXL')]);
      expect(names()).toContain('XXL');
    });

    it('requires a name and refuses one another size already has', async () => {
      await open();
      await openAdd();
      await submit();
      expect(text(dialog()!.querySelector('.size-field__error'))).toBe('Enter a size name.');
      expect(nameField().getAttribute('aria-invalid')).toBe('true');

      await type('#size-name', '   ');
      expect(text(dialog()!.querySelector('.size-field__error'))).toBe('Enter a size name.');

      await type('#size-name', ' xl ');
      expect(text(dialog()!.querySelector('.size-field__error'))).toBe('A size with this name already exists.');

      await type('#size-name', 'x'.repeat(101));
      expect(text(dialog()!.querySelector('.size-field__error'))).toBe('Use 100 characters or fewer.');

      await type('#size-name', 'S');
      expect(dialog()!.querySelector('.size-field__error')).toBeNull();
      http.expectNone('/api/sizes/insert');
    });

    it('keeps the dialog open with the API error when the insert fails, and shows a toast', async () => {
      await open();
      const showError = vi.spyOn(toast, 'showError');
      await openAdd();
      await type('#size-name', 'S');
      await submit();
      http.expectOne('/api/sizes/insert').flush({ status: 'FAILED', message: 'Size already exists' });
      await settle();

      expect(dialog()).not.toBeNull();
      expect(text(dialog()?.querySelector('.size-dialog__error'))).toBe('Size already exists');
      expect(showError).toHaveBeenCalledWith('Size already exists');
      expect(nameField().disabled).toBe(false);
      http.expectNone(LIST_URL);

      // Cancel closes it without a request.
      await click(buttonIn(dialog(), 'Cancel'));
      expect(dialog()).toBeNull();
    });
  });

  describe('Edit Size', () => {
    it('fills the form with the size, reads it by its ID, then PUTs { SIZE_ID, SIZE_NAME }', async () => {
      await open();
      await click(actionButton('M', 'Edit'));

      expect(text(dialog()?.querySelector('h2'))).toBe('Edit Size');
      // The selected size's name at once, locked while its current details are read.
      expect(nameField().value).toBe('M');
      expect(nameField().disabled).toBe(true);
      expect(text(dialog()?.querySelector('[role="status"]'))).toContain('Loading size');
      // Nothing is saved before the size was read.
      await submit();
      http.expectNone('/api/sizes/update');

      // The API's current name (changed since the list was read) fills the form.
      http.expectOne(byIdUrl(1)).flush({ status: 'SUCCESS', data: [size(1, 'Medium')] });
      await settle();
      expect(dialog()?.querySelector('[role="status"]')).toBeNull();
      expect(nameField().disabled).toBe(false);
      expect(nameField().value).toBe('Medium');

      await type('#size-name', 'XXL');
      await submit();
      const request = http.expectOne('/api/sizes/update');
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({ SIZE_ID: 1, SIZE_NAME: 'XXL' });
      request.flush({ status: 'SUCCESS', message: 'Size updated successfully' });
      await settle();

      expect(dialog()).toBeNull();
      await flushList([size(1, 'XXL'), SIZES[1], SIZES[2]]);
      expect(names()).toEqual(['XXL', 'L', 'XL']);
    });

    it('lets a size keep its own name, but not take another size\'s', async () => {
      await open();
      await openEdit('L', 2);
      await type('#size-name', 'l');
      expect(dialog()!.querySelector('.size-field__error')).toBeNull();

      await type('#size-name', 'm');
      await submit();
      expect(text(dialog()!.querySelector('.size-field__error'))).toBe('A size with this name already exists.');
      http.expectNone('/api/sizes/update');
    });

    it('offers Try again when the size cannot be read', async () => {
      await open();
      await click(actionButton('M', 'Edit'));
      http.expectOne(byIdUrl(1)).flush({ message: 'Server error' }, { status: 500, statusText: 'Server Error' });
      await settle();

      const alert = dialog()!.querySelector('.size-dialog__error--retry');
      expect(text(alert)).toContain('Server error');
      expect(nameField().disabled).toBe(true);

      await click(buttonIn(alert, 'Try again'));
      http.expectOne(byIdUrl(1)).flush({ status: 'SUCCESS', data: [SIZES[0]] });
      await settle();
      expect(dialog()!.querySelector('.size-dialog__error--retry')).toBeNull();
      expect(nameField().disabled).toBe(false);
    });

    it('says so when the size no longer exists, and reads the list again', async () => {
      await open();
      await openEdit('M', 1, []);

      expect(text(dialog()?.querySelector('[role="alert"]'))).toContain('This size no longer exists');
      expect(nameField().disabled).toBe(true);
      await flushList([SIZES[1], SIZES[2]]);
      expect(names()).toEqual(['L', 'XL']);
    });

    it('closing the dialog drops the read in progress', async () => {
      await open();
      await click(actionButton('M', 'Edit'));
      const request = http.expectOne(byIdUrl(1));
      await click(buttonIn(dialog(), 'Cancel'));
      expect(dialog()).toBeNull();
      expect(request.cancelled).toBe(true);
    });
  });

  describe('Delete Size', () => {
    it('asks first, then DELETEs { SIZE_ID }, takes it off the list and reads the list again', async () => {
      await open();
      const showSuccess = vi.spyOn(toast, 'showSuccess');
      await click(actionButton('XL', 'Delete'));
      expect(text(deleteDialog())).toContain('Delete “XL”? This cannot be undone.');
      http.expectNone('/api/sizes/delete');

      await click(buttonIn(deleteDialog(), 'Delete'));
      const request = http.expectOne('/api/sizes/delete');
      expect(request.request.method).toBe('DELETE');
      expect(request.request.body).toEqual({ SIZE_ID: 3 });
      expect(text(buttonIn(deleteDialog(), 'Deleting'))).toContain('Deleting…');
      request.flush({ status: 'SUCCESS', message: 'Size deleted successfully' });
      await settle();

      expect(deleteDialog()).toBeNull();
      expect(showSuccess).toHaveBeenCalledWith('Size deleted successfully');
      expect(names()).toEqual(['M', 'L']);
      await flushList([SIZES[0], SIZES[1]]);
    });

    it('Cancel sends nothing', async () => {
      await open();
      await click(actionButton('M', 'Delete'));
      await click(buttonIn(deleteDialog(), 'Cancel'));
      expect(deleteDialog()).toBeNull();
      expect(names()).toContain('M');
      http.expectNone('/api/sizes/delete');
    });

    it('keeps the size and shows why the backend refused the delete', async () => {
      await open();
      await click(actionButton('M', 'Delete'));
      await click(buttonIn(deleteDialog(), 'Delete'));
      http.expectOne('/api/sizes/delete').flush(
        { status: 'FAILED', message: 'Size is used by product variants' },
        { status: 409, statusText: 'Conflict' },
      );
      await settle();

      expect(text(deleteDialog()?.querySelector('.size-dialog__error'))).toBe('Size is used by product variants');
      expect(names()).toContain('M');
      http.expectNone(LIST_URL);
    });
  });
});
