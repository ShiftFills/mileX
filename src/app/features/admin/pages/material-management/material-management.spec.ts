// CHANGED (new): Admin Material Management screen.
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ToastService } from '@core/services/toast.service';
import { MaterialManagement } from './material-management';

const LIST_URL = '/api/materials/get?MATERIAL_ID=-1';
const byIdUrl = (id: number): string => `/api/materials/get?MATERIAL_ID=${id}`;

function material(id: number, name: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { MATERIAL_ID: id, MATERIAL_NAME: name, CREATED_AT: '2026-11-20T10:00:00.000Z', ...overrides };
}

/** Cotton (20 Nov), Leather (no date), Silk Blend (18 Nov), in the API's order. */
const MATERIALS = [
  material(1, 'Cotton'),
  material(2, 'Leather', { CREATED_AT: null }),
  material(3, 'Silk Blend', { CREATED_AT: '2026-11-18T10:00:00.000Z' }),
];

describe('MaterialManagement', () => {
  let fixture: ComponentFixture<MaterialManagement>;
  let http: HttpTestingController;
  let toast: ToastService;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const text = (element: Element | null | undefined = root()): string =>
    (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const rows = (): HTMLElement[] => Array.from(root().querySelectorAll('tbody tr'));
  const cells = (row: Element): string[] => Array.from(row.querySelectorAll('td'), (cell) => text(cell));
  const names = (): string[] => rows().map((row) => text(row.querySelector('.material-name span')));
  const headers = (): string[] => Array.from(root().querySelectorAll('thead th'), (th) => text(th));
  const dialog = (): HTMLElement | null => root().querySelector('.material-dialog:not(.material-dialog--delete)');
  const deleteDialog = (): HTMLElement | null => root().querySelector('.material-dialog--delete');
  const nameField = (): HTMLInputElement => root().querySelector('#material-name') as HTMLInputElement;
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

  async function open(data: unknown[] = MATERIALS): Promise<void> {
    fixture = TestBed.createComponent(MaterialManagement);
    fixture.detectChanges();
    await flushList(data);
  }

  async function submit(): Promise<void> {
    dialog()!.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
  }

  async function openEdit(name: string, id: number, answer: unknown[] = [MATERIALS[id - 1]]): Promise<void> {
    await click(actionButton(name, 'Edit'));
    http.expectOne(byIdUrl(id)).flush({ status: 'SUCCESS', data: answer });
    await settle();
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [MaterialManagement],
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
    it('reads every material (MATERIAL_ID=-1) and shows each with its ID, date and actions', async () => {
      fixture = TestBed.createComponent(MaterialManagement);
      fixture.detectChanges();
      expect(text(root().querySelector('[role="status"]'))).toContain('Loading materials');
      await flushList(MATERIALS);

      expect(text(root().querySelector('h1'))).toContain('Material Management');
      expect(headers()).toEqual(['Material Name', 'Created', 'Actions']);
      expect(names()).toEqual(['Cotton', 'Leather', 'Silk Blend']);
      const [cotton, leather] = rows();
      expect(text(cotton.querySelector('.material-name small'))).toBe('ID 1');
      expect(cells(cotton)[1]).toBe('20 Nov 2026');
      expect(cells(leather)[1]).toBe('—');
      expect(actionButton('Cotton', 'Edit')).toBeTruthy();
      expect(actionButton('Cotton', 'Delete')).toBeTruthy();
      expect(text(root().querySelector('app-pagination'))).toContain('Showing 1–3 of 3 materials');
    });

    it('leaves out the Created column when the API sends no dates', async () => {
      await open([{ MATERIAL_ID: 1, MATERIAL_NAME: 'Cotton' }, { MATERIAL_ID: 2, MATERIAL_NAME: 'Wool' }]);
      expect(headers()).toEqual(['Material Name', 'Actions']);
    });

    it('pages the list 5 at a time without another request', async () => {
      await open(Array.from({ length: 7 }, (_, index) => material(index + 1, `Material ${index + 1}`)));
      expect(names()).toEqual(['Material 1', 'Material 2', 'Material 3', 'Material 4', 'Material 5']);
      expect(text(root().querySelector('app-pagination'))).toContain('Showing 1–5 of 7 materials');

      await click(nextPage());
      expect(names()).toEqual(['Material 6', 'Material 7']);
      http.expectNone(LIST_URL);
    });

    it('searches by a part of the name or the ID, from the first page, without a request', async () => {
      await open([...MATERIALS, ...Array.from({ length: 10 }, (_, index) => material(index + 10, `Fabric ${index + 10}`))]);
      await click(nextPage());

      await type('#material-search', '  BLEND ');
      expect(names()).toEqual(['Silk Blend']);
      expect(text(root().querySelector('app-pagination'))).toContain('Showing 1–1 of 1 materials');

      await type('#material-search', '#2');
      expect(names()).toEqual(['Leather']);

      await type('#material-search', 'wool');
      expect(text(root().querySelector('tbody'))).toContain('No materials found for “wool”.');

      await type('#material-search', '');
      expect(rows()).toHaveLength(5);
      http.expectNone(LIST_URL);
    });

    it('sorts by name and by date, ascending then descending (materials without a date last)', async () => {
      await open();
      await click(sortButton('Material Name'));
      expect(names()).toEqual(['Cotton', 'Leather', 'Silk Blend']);
      expect(sortButton('Material Name').getAttribute('aria-label')).toBe('Sort by Material Name, sorted ascending');

      await click(sortButton('Material Name'));
      expect(names()).toEqual(['Silk Blend', 'Leather', 'Cotton']);

      await click(sortButton('Created'));
      expect(names()).toEqual(['Silk Blend', 'Cotton', 'Leather']);
      expect(sortButton('Material Name').getAttribute('aria-label')).toBe('Sort by Material Name');
      await click(sortButton('Created'));
      expect(names()).toEqual(['Cotton', 'Silk Blend', 'Leather']);
    });

    it('shows the empty state, and an error with Try again', async () => {
      await open([]);
      expect(text(root().querySelector('.material-empty'))).toContain('No materials yet');
      expect(root().querySelector('app-table')).toBeNull();

      fixture.destroy();
      fixture = TestBed.createComponent(MaterialManagement);
      fixture.detectChanges();
      http.expectOne(LIST_URL).flush(
        { status: 'FAILED', message: 'Access token is required' },
        { status: 401, statusText: 'Unauthorized' },
      );
      await settle();
      expect(text(root().querySelector('.alert[role="alert"]'))).toContain('Access token is required');

      await click(buttonIn(root().querySelector('.alert[role="alert"]'), 'Try again'));
      await flushList(MATERIALS);
      expect(rows()).toHaveLength(3);
    });
  });

  describe('Add Material', () => {
    async function openAdd(): Promise<void> {
      await click(buttonIn(root().querySelector('app-page-heading'), 'Add Material'));
    }

    it('POSTs { MATERIAL_NAME }, confirms with a toast, closes and reads the list again', async () => {
      await open();
      const showSuccess = vi.spyOn(toast, 'showSuccess');
      await openAdd();
      expect(text(dialog()?.querySelector('h2'))).toBe('Add Material');
      expect(nameField().value).toBe('');

      await type('#material-name', '  Organic   Cotton ');
      await submit();

      const request = http.expectOne('/api/materials/insert');
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual({ MATERIAL_NAME: 'Organic Cotton' });
      // While saving: the field is locked and the button shows it.
      expect(nameField().disabled).toBe(true);
      expect(text(submitButton())).toContain('Saving…');
      // A second Save sends nothing more (expectOne above / verify after).
      await submit();
      request.flush({ status: 'SUCCESS', message: 'Material inserted successfully' });
      await settle();

      expect(dialog()).toBeNull();
      expect(showSuccess).toHaveBeenCalledWith('Material inserted successfully');
      // The list is read again (quietly: the table stays on screen meanwhile).
      expect(rows()).toHaveLength(3);
      await flushList([...MATERIALS, material(4, 'Organic Cotton')]);
      expect(names()).toContain('Organic Cotton');
    });

    it('requires a name and refuses one another material already has', async () => {
      await open();
      await openAdd();
      await submit();
      expect(text(dialog()!.querySelector('.material-field__error'))).toBe('Enter a material name.');
      expect(nameField().getAttribute('aria-invalid')).toBe('true');

      await type('#material-name', '   ');
      expect(text(dialog()!.querySelector('.material-field__error'))).toBe('Enter a material name.');

      await type('#material-name', ' silk   BLEND ');
      expect(text(dialog()!.querySelector('.material-field__error'))).toBe('A material with this name already exists.');

      await type('#material-name', 'x'.repeat(101));
      expect(text(dialog()!.querySelector('.material-field__error'))).toBe('Use 100 characters or fewer.');

      await type('#material-name', 'Wool');
      expect(dialog()!.querySelector('.material-field__error')).toBeNull();
      http.expectNone('/api/materials/insert');
    });

    it('keeps the dialog open with the API error when the insert fails, and shows a toast', async () => {
      await open();
      const showError = vi.spyOn(toast, 'showError');
      await openAdd();
      await type('#material-name', 'Wool');
      await submit();
      http.expectOne('/api/materials/insert').flush({ status: 'FAILED', message: 'Material already exists' });
      await settle();

      expect(dialog()).not.toBeNull();
      expect(text(dialog()?.querySelector('.material-dialog__error'))).toBe('Material already exists');
      expect(showError).toHaveBeenCalledWith('Material already exists');
      expect(nameField().disabled).toBe(false);
      http.expectNone(LIST_URL);

      // Cancel closes it without a request.
      await click(buttonIn(dialog(), 'Cancel'));
      expect(dialog()).toBeNull();
    });
  });

  describe('Edit Material', () => {
    it('fills the form with the material, reads it by its ID, then PUTs { MATERIAL_ID, MATERIAL_NAME }', async () => {
      await open();
      await click(actionButton('Cotton', 'Edit'));

      expect(text(dialog()?.querySelector('h2'))).toBe('Edit Material');
      // The selected material's name at once, locked while its current details are read.
      expect(nameField().value).toBe('Cotton');
      expect(nameField().disabled).toBe(true);
      expect(text(dialog()?.querySelector('[role="status"]'))).toContain('Loading material');
      // Nothing is saved before the material was read.
      await submit();
      http.expectNone('/api/materials/update');

      // The API's current name (changed since the list was read) fills the form.
      http.expectOne(byIdUrl(1)).flush({ status: 'SUCCESS', data: [material(1, 'Cotton Twill')] });
      await settle();
      expect(dialog()?.querySelector('[role="status"]')).toBeNull();
      expect(nameField().disabled).toBe(false);
      expect(nameField().value).toBe('Cotton Twill');

      await type('#material-name', 'Organic Cotton');
      await submit();
      const request = http.expectOne('/api/materials/update');
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({ MATERIAL_ID: 1, MATERIAL_NAME: 'Organic Cotton' });
      request.flush({ status: 'SUCCESS', message: 'Material updated successfully' });
      await settle();

      expect(dialog()).toBeNull();
      await flushList([material(1, 'Organic Cotton'), MATERIALS[1], MATERIALS[2]]);
      expect(names()).toEqual(['Organic Cotton', 'Leather', 'Silk Blend']);
    });

    it('lets a material keep its own name, but not take another material\'s', async () => {
      await open();
      await openEdit('Leather', 2);
      await type('#material-name', 'LEATHER');
      expect(dialog()!.querySelector('.material-field__error')).toBeNull();

      await type('#material-name', 'cotton');
      await submit();
      expect(text(dialog()!.querySelector('.material-field__error'))).toBe('A material with this name already exists.');
      http.expectNone('/api/materials/update');
    });

    it('offers Try again when the material cannot be read', async () => {
      await open();
      await click(actionButton('Cotton', 'Edit'));
      http.expectOne(byIdUrl(1)).flush({ message: 'Server error' }, { status: 500, statusText: 'Server Error' });
      await settle();

      const alert = dialog()!.querySelector('.material-dialog__error--retry');
      expect(text(alert)).toContain('Server error');
      expect(nameField().disabled).toBe(true);

      await click(buttonIn(alert, 'Try again'));
      http.expectOne(byIdUrl(1)).flush({ status: 'SUCCESS', data: [MATERIALS[0]] });
      await settle();
      expect(dialog()!.querySelector('.material-dialog__error--retry')).toBeNull();
      expect(nameField().disabled).toBe(false);
    });

    it('says so when the material no longer exists, and reads the list again', async () => {
      await open();
      await openEdit('Cotton', 1, []);

      expect(text(dialog()?.querySelector('[role="alert"]'))).toContain('This material no longer exists');
      expect(nameField().disabled).toBe(true);
      await flushList([MATERIALS[1], MATERIALS[2]]);
      expect(names()).toEqual(['Leather', 'Silk Blend']);
    });

    it('closing the dialog drops the read in progress', async () => {
      await open();
      await click(actionButton('Cotton', 'Edit'));
      const request = http.expectOne(byIdUrl(1));
      await click(buttonIn(dialog(), 'Cancel'));
      expect(dialog()).toBeNull();
      expect(request.cancelled).toBe(true);
    });
  });

  describe('Delete Material', () => {
    it('asks first, then DELETEs { MATERIAL_ID }, takes it off the list and reads the list again', async () => {
      await open();
      const showSuccess = vi.spyOn(toast, 'showSuccess');
      await click(actionButton('Silk Blend', 'Delete'));
      expect(text(deleteDialog())).toContain('Delete “Silk Blend”? This cannot be undone.');
      http.expectNone('/api/materials/delete');

      await click(buttonIn(deleteDialog(), 'Delete'));
      const request = http.expectOne('/api/materials/delete');
      expect(request.request.method).toBe('DELETE');
      expect(request.request.body).toEqual({ MATERIAL_ID: 3 });
      expect(text(buttonIn(deleteDialog(), 'Deleting'))).toContain('Deleting…');
      request.flush({ status: 'SUCCESS', message: 'Material deleted successfully' });
      await settle();

      expect(deleteDialog()).toBeNull();
      expect(showSuccess).toHaveBeenCalledWith('Material deleted successfully');
      expect(names()).toEqual(['Cotton', 'Leather']);
      await flushList([MATERIALS[0], MATERIALS[1]]);
    });

    it('Cancel sends nothing', async () => {
      await open();
      await click(actionButton('Cotton', 'Delete'));
      await click(buttonIn(deleteDialog(), 'Cancel'));
      expect(deleteDialog()).toBeNull();
      expect(names()).toContain('Cotton');
      http.expectNone('/api/materials/delete');
    });

    it('keeps the material and shows why the backend refused the delete', async () => {
      await open();
      await click(actionButton('Cotton', 'Delete'));
      await click(buttonIn(deleteDialog(), 'Delete'));
      http.expectOne('/api/materials/delete').flush(
        { status: 'FAILED', message: 'Material is used by product variants' },
        { status: 409, statusText: 'Conflict' },
      );
      await settle();

      expect(text(deleteDialog()?.querySelector('.material-dialog__error'))).toBe('Material is used by product variants');
      expect(names()).toContain('Cotton');
      http.expectNone(LIST_URL);
    });
  });
});
