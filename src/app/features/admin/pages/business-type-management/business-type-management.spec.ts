// CHANGED (new): Admin Business Type Management screen.
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from '@core/services/auth.service';
import { ToastService } from '@core/services/toast.service';
import { BusinessTypeManagement } from './business-type-management';

/** Not 1: the payloads must carry the signed-in Admin's own ID. */
const ADMIN_USER_ID = 3;
const LIST_URL = '/api/business_type/get?BUSINESS_TYPE_ID=-1';
const byIdUrl = (id: number): string => `/api/business_type/get?BUSINESS_TYPE_ID=${id}`;

function tokenWithClaims(claims: Record<string, unknown>): string {
  return `header.${btoa(JSON.stringify(claims)).replace(/=/g, '')}.signature`;
}

/** A DATA row as business_type/get sends it. */
function businessType(id: number, name: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    BUSINESS_TYPE_ID: id, BUSINESS_TYPE_NAME: name, CREATED_BY: null, UPDATED_BY: null,
    CREATED_DATE: '2026-10-30T12:00:00.000Z', UPDATED_DATE: '2026-10-30T12:00:00.000Z', ...overrides,
  };
}

/** Retail (30 Oct), Individual Business (no date), Startup (28 Oct), in the API's order. */
const BUSINESS_TYPES = [
  businessType(1, 'Retail'),
  businessType(2, 'Individual Business', { CREATED_DATE: null }),
  businessType(3, 'Startup', { CREATED_DATE: '2026-10-28T12:00:00.000Z' }),
];

describe('BusinessTypeManagement', () => {
  let fixture: ComponentFixture<BusinessTypeManagement>;
  let http: HttpTestingController;
  let toast: ToastService;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const text = (element: Element | null | undefined = root()): string =>
    (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const rows = (): HTMLElement[] => Array.from(root().querySelectorAll('tbody tr'));
  const cells = (row: Element): string[] => Array.from(row.querySelectorAll('td'), (cell) => text(cell));
  const names = (): string[] => rows().map((row) => text(row.querySelector('.business-type-name span')));
  const headers = (): string[] => Array.from(root().querySelectorAll('thead th'), (th) => text(th));
  const dialog = (): HTMLElement | null =>
    root().querySelector('.business-type-dialog:not(.business-type-dialog--delete)');
  const deleteDialog = (): HTMLElement | null => root().querySelector('.business-type-dialog--delete');
  const nameField = (): HTMLInputElement => root().querySelector('#business-type-name') as HTMLInputElement;
  const fieldError = (): Element | null => dialog()!.querySelector('.business-type-field__error');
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
    http.expectOne(LIST_URL).flush({ STATUS: 'SUCCESS', MESSAGE: 'ok', COUNT: data.length, DATA: data });
    await settle();
  }

  async function open(data: unknown[] = BUSINESS_TYPES): Promise<void> {
    fixture = TestBed.createComponent(BusinessTypeManagement);
    fixture.detectChanges();
    await flushList(data);
  }

  async function submit(): Promise<void> {
    dialog()!.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
  }

  async function openAdd(): Promise<void> {
    await click(buttonIn(root().querySelector('app-page-heading'), 'Add Business Type'));
  }

  async function openEdit(name: string, id: number, answer: unknown[] = [BUSINESS_TYPES[id - 1]]): Promise<void> {
    await click(actionButton(name, 'Edit'));
    http.expectOne(byIdUrl(id)).flush({ STATUS: 'SUCCESS', COUNT: answer.length, DATA: answer });
    await settle();
  }

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [BusinessTypeManagement],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    toast = TestBed.inject(ToastService);
    TestBed.inject(AuthService).setSession(
      { id: String(ADMIN_USER_ID), email: '', firstName: 'admin', lastName: '', userType: 'ADMIN' },
      tokenWithClaims({ USER_ID: ADMIN_USER_ID, ADMIN_ID: 1 }),
    );
  });

  afterEach(() => {
    toast.dismiss();
    http.verify();
    localStorage.clear();
  });

  describe('listing (View)', () => {
    it('reads every business type (BUSINESS_TYPE_ID=-1) and shows each with its ID, date and actions', async () => {
      fixture = TestBed.createComponent(BusinessTypeManagement);
      fixture.detectChanges();
      expect(text(root().querySelector('[role="status"]'))).toContain('Loading business types');
      await flushList(BUSINESS_TYPES);

      expect(text(root().querySelector('h1'))).toContain('Business Type Management');
      expect(headers()).toEqual(['Business Type Name', 'Created', 'Actions']);
      expect(names()).toEqual(['Retail', 'Individual Business', 'Startup']);
      const [retail, individual] = rows();
      expect(text(retail.querySelector('.business-type-name small'))).toBe('ID 1');
      expect(cells(retail)[1]).toBe('30 Oct 2026');
      expect(cells(individual)[1]).toBe('—');
      expect(actionButton('Retail', 'Edit')).toBeTruthy();
      expect(actionButton('Retail', 'Delete')).toBeTruthy();
      expect(text(root().querySelector('app-pagination'))).toContain('Showing 1–3 of 3 business types');
    });

    it('leaves out the Created column when the API sends no dates', async () => {
      await open([{ BUSINESS_TYPE_ID: 1, BUSINESS_TYPE_NAME: 'Retail' }]);
      expect(headers()).toEqual(['Business Type Name', 'Actions']);
    });

    it('pages the list 5 at a time without another request', async () => {
      await open(Array.from({ length: 7 }, (_, index) => businessType(index + 1, `Type ${index + 1}`)));
      expect(names()).toEqual(['Type 1', 'Type 2', 'Type 3', 'Type 4', 'Type 5']);
      expect(text(root().querySelector('app-pagination'))).toContain('Showing 1–5 of 7 business types');

      await click(nextPage());
      expect(names()).toEqual(['Type 6', 'Type 7']);
      http.expectNone(LIST_URL);
    });

    it('searches by a part of the name or the ID, from the first page, without a request', async () => {
      await open([
        ...BUSINESS_TYPES,
        ...Array.from({ length: 10 }, (_, index) => businessType(index + 10, `Type ${index + 10}`)),
      ]);
      await click(nextPage());

      await type('#business-type-search', '  START ');
      expect(names()).toEqual(['Startup']);
      expect(text(root().querySelector('app-pagination'))).toContain('Showing 1–1 of 1 business types');

      await type('#business-type-search', '#2');
      expect(names()).toEqual(['Individual Business']);

      await type('#business-type-search', 'franchise');
      expect(text(root().querySelector('tbody'))).toContain('No business types found for “franchise”.');

      await type('#business-type-search', '');
      expect(rows()).toHaveLength(5);
      http.expectNone(LIST_URL);
    });

    it('sorts by name and by date, ascending then descending (business types without a date last)', async () => {
      await open();
      await click(sortButton('Business Type Name'));
      expect(names()).toEqual(['Individual Business', 'Retail', 'Startup']);
      expect(sortButton('Business Type Name').getAttribute('aria-label')).toBe(
        'Sort by Business Type Name, sorted ascending',
      );

      await click(sortButton('Business Type Name'));
      expect(names()).toEqual(['Startup', 'Retail', 'Individual Business']);

      await click(sortButton('Created'));
      expect(names()).toEqual(['Startup', 'Retail', 'Individual Business']);
      expect(sortButton('Business Type Name').getAttribute('aria-label')).toBe('Sort by Business Type Name');
      await click(sortButton('Created'));
      expect(names()).toEqual(['Retail', 'Startup', 'Individual Business']);
    });

    it('shows the empty state, and an error with Try again', async () => {
      await open([]);
      expect(text(root().querySelector('.business-type-empty'))).toContain('No business types yet');
      expect(root().querySelector('app-table')).toBeNull();

      fixture.destroy();
      fixture = TestBed.createComponent(BusinessTypeManagement);
      fixture.detectChanges();
      http.expectOne(LIST_URL).flush('<!DOCTYPE html><pre>Cannot GET</pre>', { status: 404, statusText: 'Not Found' });
      await settle();
      expect(text(root().querySelector('.alert[role="alert"]'))).toContain('Business types could not be loaded. (HTTP 404)');

      await click(buttonIn(root().querySelector('.alert[role="alert"]'), 'Try again'));
      await flushList(BUSINESS_TYPES);
      expect(rows()).toHaveLength(3);
    });
  });

  describe('Add Business Type', () => {
    it('POSTs { BUSINESS_TYPE_NAME, CREATED_BY: <signed-in Admin> }, confirms, closes and reads the list again', async () => {
      await open();
      const showSuccess = vi.spyOn(toast, 'showSuccess');
      await openAdd();
      expect(text(dialog()?.querySelector('h2'))).toBe('Add Business Type');
      expect(nameField().value).toBe('');

      await type('#business-type-name', '  Wholesale ');
      await submit();

      const request = http.expectOne('/api/business_type/insert');
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual({ BUSINESS_TYPE_NAME: 'Wholesale', CREATED_BY: ADMIN_USER_ID });
      // While saving: the field is locked and the button shows it.
      expect(nameField().disabled).toBe(true);
      expect(text(submitButton())).toContain('Saving…');
      // A second Save sends nothing more (expectOne above / verify after).
      await submit();
      request.flush({ STATUS: 'SUCCESS', MESSAGE: 'Business type inserted successfully' });
      await settle();

      expect(dialog()).toBeNull();
      expect(showSuccess).toHaveBeenCalledWith('Business type inserted successfully');
      // The list is read again (quietly: the table stays on screen meanwhile).
      expect(rows()).toHaveLength(3);
      await flushList([...BUSINESS_TYPES, businessType(4, 'Wholesale')]);
      expect(names()).toContain('Wholesale');
    });

    it('requires a name and refuses one another business type already has', async () => {
      await open();
      await openAdd();
      await submit();
      expect(text(fieldError())).toBe('Enter a business type name.');
      expect(nameField().getAttribute('aria-invalid')).toBe('true');

      await type('#business-type-name', '   ');
      expect(text(fieldError())).toBe('Enter a business type name.');

      await type('#business-type-name', ' individual   BUSINESS ');
      expect(text(fieldError())).toBe('A business type with this name already exists.');

      await type('#business-type-name', 'x'.repeat(101));
      expect(text(fieldError())).toBe('Use 100 characters or fewer.');

      await type('#business-type-name', 'Wholesale');
      expect(fieldError()).toBeNull();
      http.expectNone('/api/business_type/insert');
    });

    it('keeps the dialog open with the API error when the insert fails, and shows a toast', async () => {
      await open();
      const showError = vi.spyOn(toast, 'showError');
      await openAdd();
      await type('#business-type-name', 'Wholesale');
      await submit();
      http.expectOne('/api/business_type/insert').flush({ STATUS: 'FAILED', MESSAGE: 'Business type already exists' });
      await settle();

      expect(dialog()).not.toBeNull();
      expect(text(dialog()?.querySelector('.business-type-dialog__error'))).toBe('Business type already exists');
      expect(showError).toHaveBeenCalledWith('Business type already exists');
      expect(nameField().disabled).toBe(false);
      http.expectNone(LIST_URL);

      // Cancel closes it without a request.
      await click(buttonIn(dialog(), 'Cancel'));
      expect(dialog()).toBeNull();
    });

    it('sends nothing without a signed-in user, and says why', async () => {
      await open();
      TestBed.inject(AuthService).clearSession();
      await openAdd();
      await type('#business-type-name', 'Wholesale');
      await submit();

      expect(text(dialog()?.querySelector('.business-type-dialog__error'))).toBe(
        'A valid signed-in Admin is required to add a business type.',
      );
      http.expectNone('/api/business_type/insert');
    });
  });

  describe('Edit Business Type', () => {
    it('fills the form, reads it by its ID, then PUTs { BUSINESS_TYPE_ID, BUSINESS_TYPE_NAME, UPDATED_BY }', async () => {
      await open();
      await click(actionButton('Retail', 'Edit'));

      expect(text(dialog()?.querySelector('h2'))).toBe('Edit Business Type');
      // The selected business type's name at once, locked while its current details are read.
      expect(nameField().value).toBe('Retail');
      expect(nameField().disabled).toBe(true);
      expect(text(dialog()?.querySelector('[role="status"]'))).toContain('Loading business type');
      // Nothing is saved before the business type was read.
      await submit();
      http.expectNone('/api/business_type/update');

      // The API's current name (changed since the list was read) fills the form.
      http.expectOne(byIdUrl(1)).flush({ STATUS: 'SUCCESS', COUNT: 1, DATA: [businessType(1, 'Retail Trade')] });
      await settle();
      expect(dialog()?.querySelector('[role="status"]')).toBeNull();
      expect(nameField().disabled).toBe(false);
      expect(nameField().value).toBe('Retail Trade');

      await type('#business-type-name', 'Wholesale');
      await submit();
      const request = http.expectOne('/api/business_type/update');
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({
        BUSINESS_TYPE_ID: 1, BUSINESS_TYPE_NAME: 'Wholesale', UPDATED_BY: ADMIN_USER_ID,
      });
      request.flush({ STATUS: 'SUCCESS', MESSAGE: 'Business type updated successfully' });
      await settle();

      expect(dialog()).toBeNull();
      await flushList([businessType(1, 'Wholesale'), BUSINESS_TYPES[1], BUSINESS_TYPES[2]]);
      expect(names()).toEqual(['Wholesale', 'Individual Business', 'Startup']);
    });

    it('lets a business type keep its own name, but not take another business type\'s', async () => {
      await open();
      await openEdit('Startup', 3);
      await type('#business-type-name', 'STARTUP');
      expect(fieldError()).toBeNull();

      await type('#business-type-name', 'retail');
      await submit();
      expect(text(fieldError())).toBe('A business type with this name already exists.');
      http.expectNone('/api/business_type/update');
    });

    it('offers Try again when the business type cannot be read', async () => {
      await open();
      await click(actionButton('Retail', 'Edit'));
      http.expectOne(byIdUrl(1)).flush({ MESSAGE: 'Server error' }, { status: 500, statusText: 'Server Error' });
      await settle();

      const alert = dialog()!.querySelector('.business-type-dialog__error--retry');
      expect(text(alert)).toContain('Server error');
      expect(nameField().disabled).toBe(true);

      await click(buttonIn(alert, 'Try again'));
      http.expectOne(byIdUrl(1)).flush({ STATUS: 'SUCCESS', COUNT: 1, DATA: [BUSINESS_TYPES[0]] });
      await settle();
      expect(dialog()!.querySelector('.business-type-dialog__error--retry')).toBeNull();
      expect(nameField().disabled).toBe(false);
    });

    it('says so when the business type no longer exists, and reads the list again', async () => {
      await open();
      await openEdit('Retail', 1, []);

      expect(text(dialog()?.querySelector('[role="alert"]'))).toContain('This business type no longer exists');
      expect(nameField().disabled).toBe(true);
      await flushList([BUSINESS_TYPES[1], BUSINESS_TYPES[2]]);
      expect(names()).toEqual(['Individual Business', 'Startup']);
    });

    it('closing the dialog drops the read in progress', async () => {
      await open();
      await click(actionButton('Retail', 'Edit'));
      const request = http.expectOne(byIdUrl(1));
      await click(buttonIn(dialog(), 'Cancel'));
      expect(dialog()).toBeNull();
      expect(request.cancelled).toBe(true);
    });
  });

  describe('Delete Business Type', () => {
    it('asks first, then DELETEs { BUSINESS_TYPE_ID }, takes it off the list and reads the list again', async () => {
      await open();
      const showSuccess = vi.spyOn(toast, 'showSuccess');
      await click(actionButton('Startup', 'Delete'));
      expect(text(deleteDialog())).toContain('Delete “Startup”? This cannot be undone.');
      http.expectNone('/api/business_type/delete');

      await click(buttonIn(deleteDialog(), 'Delete'));
      const request = http.expectOne('/api/business_type/delete');
      expect(request.request.method).toBe('DELETE');
      expect(request.request.body).toEqual({ BUSINESS_TYPE_ID: 3 });
      expect(text(buttonIn(deleteDialog(), 'Deleting'))).toContain('Deleting…');
      request.flush({ STATUS: 'SUCCESS', MESSAGE: 'Business type deleted successfully' });
      await settle();

      expect(deleteDialog()).toBeNull();
      expect(showSuccess).toHaveBeenCalledWith('Business type deleted successfully');
      expect(names()).toEqual(['Retail', 'Individual Business']);
      await flushList([BUSINESS_TYPES[0], BUSINESS_TYPES[1]]);
    });

    it('Cancel sends nothing', async () => {
      await open();
      await click(actionButton('Retail', 'Delete'));
      await click(buttonIn(deleteDialog(), 'Cancel'));
      expect(deleteDialog()).toBeNull();
      expect(names()).toContain('Retail');
      http.expectNone('/api/business_type/delete');
    });

    it('keeps the business type and shows why the backend refused the delete', async () => {
      await open();
      await click(actionButton('Retail', 'Delete'));
      await click(buttonIn(deleteDialog(), 'Delete'));
      http.expectOne('/api/business_type/delete').flush(
        { STATUS: 'FAILED', MESSAGE: 'Business type is used by sellers' },
        { status: 409, statusText: 'Conflict' },
      );
      await settle();

      expect(text(deleteDialog()?.querySelector('.business-type-dialog__error'))).toBe('Business type is used by sellers');
      expect(names()).toContain('Retail');
      http.expectNone(LIST_URL);
    });
  });
});
