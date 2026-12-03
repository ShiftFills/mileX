// CHANGED (new): Admin Tax Rate Management screen.
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ToastService } from '@core/services/toast.service';
import { TaxRateManagement } from './tax-rate-management';

const LIST_URL = '/api/tax_rate/get?TAX_RATE_ID=-1';
const byIdUrl = (id: number): string => `/api/tax_rate/get?TAX_RATE_ID=${id}`;

/** A DATA row as tax_rate/get sends it (TAX_PERCENTAGE as text, as a DECIMAL column comes back). */
function taxRate(id: number, percentage: string | number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { TAX_RATE_ID: id, TAX_PERCENTAGE: percentage, CREATED_AT: '2026-10-30T12:00:00.000Z', ...overrides };
}

/** 18% (ID 1, 30 Oct), 5% (ID 2, no date), 12.5% (ID 3, 28 Oct), in the API's order. */
const TAX_RATES = [
  taxRate(1, '18.00'),
  taxRate(2, '5.00', { CREATED_AT: null }),
  taxRate(3, '12.50', { CREATED_AT: '2026-10-28T12:00:00.000Z' }),
];

describe('TaxRateManagement', () => {
  let fixture: ComponentFixture<TaxRateManagement>;
  let http: HttpTestingController;
  let toast: ToastService;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const text = (element: Element | null | undefined = root()): string =>
    (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const rows = (): HTMLElement[] => Array.from(root().querySelectorAll('tbody tr'));
  const cells = (row: Element): string[] => Array.from(row.querySelectorAll('td'), (cell) => text(cell));
  const percentages = (): string[] => rows().map((row) => text(row.querySelector('.tax-rate-percentage')));
  const ids = (): string[] => rows().map((row) => text(row.querySelector('.tax-rate-id')));
  const headers = (): string[] => Array.from(root().querySelectorAll('thead th'), (th) => text(th));
  const dialog = (): HTMLElement | null => root().querySelector('.tax-rate-dialog:not(.tax-rate-dialog--delete)');
  const deleteDialog = (): HTMLElement | null => root().querySelector('.tax-rate-dialog--delete');
  const percentageField = (): HTMLInputElement => root().querySelector('#tax-rate-percentage') as HTMLInputElement;
  const fieldError = (): Element | null => dialog()!.querySelector('.tax-rate-field__error');
  const submitButton = (): HTMLButtonElement => dialog()!.querySelector('button[type="submit"]') as HTMLButtonElement;
  const buttonIn = (container: Element | null, label: string): HTMLButtonElement =>
    Array.from(container?.querySelectorAll<HTMLButtonElement>('button') ?? []).find((button) => text(button).includes(label))!;
  const actionButton = (label: string, id: number, action: 'Edit' | 'Delete'): HTMLButtonElement =>
    root().querySelector(`button[aria-label="${action} the ${label} tax rate (ID ${id})"]`) as HTMLButtonElement;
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
    http.expectOne(LIST_URL).flush({ status: 'SUCCESS', message: 'ok', data });
    await settle();
  }

  async function open(data: unknown[] = TAX_RATES): Promise<void> {
    fixture = TestBed.createComponent(TaxRateManagement);
    fixture.detectChanges();
    await flushList(data);
  }

  async function submit(): Promise<void> {
    dialog()!.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
  }

  async function openAdd(): Promise<void> {
    await click(buttonIn(root().querySelector('app-page-heading'), 'Add Tax Rate'));
  }

  async function openEdit(label: string, id: number, answer: unknown[] = [TAX_RATES[id - 1]]): Promise<void> {
    await click(actionButton(label, id, 'Edit'));
    http.expectOne(byIdUrl(id)).flush({ status: 'SUCCESS', data: answer });
    await settle();
  }

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [TaxRateManagement],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    toast = TestBed.inject(ToastService);
  });

  afterEach(() => {
    toast.dismiss();
    http.verify();
    localStorage.clear();
  });

  describe('listing (View)', () => {
    it('reads every tax rate (TAX_RATE_ID=-1) and shows each ID and percentage, lowest percentage first', async () => {
      fixture = TestBed.createComponent(TaxRateManagement);
      fixture.detectChanges();
      expect(text(root().querySelector('[role="status"]'))).toContain('Loading tax rates');
      await flushList(TAX_RATES);

      expect(text(root().querySelector('h1'))).toContain('Tax Rate Management');
      expect(headers()).toEqual(['Tax Rate ID', 'Tax Percentage', 'Created', 'Actions']);
      // The class that leaves the Created (third) column out on phones.
      expect(root().querySelector('app-table')?.classList).toContain('tax-rate-table--dated');
      expect(percentages()).toEqual(['5%', '12.5%', '18%']);
      expect(ids()).toEqual(['2', '3', '1']);
      expect(sortButton('Tax Percentage').getAttribute('aria-label')).toBe('Sort by Tax Percentage, sorted ascending');
      const [fivePercent, , eighteenPercent] = rows();
      expect(cells(eighteenPercent)[2]).toBe('30 Oct 2026');
      expect(cells(fivePercent)[2]).toBe('—');
      expect(actionButton('18%', 1, 'Edit')).toBeTruthy();
      expect(actionButton('18%', 1, 'Delete')).toBeTruthy();
      expect(text(root().querySelector('app-pagination'))).toContain('Showing 1–3 of 3 tax rates');
    });

    it('leaves out the Created column when the API sends no dates', async () => {
      await open([{ TAX_RATE_ID: 1, TAX_PERCENTAGE: 18 }]);
      expect(headers()).toEqual(['Tax Rate ID', 'Tax Percentage', 'Actions']);
      // No Created column, so no third column is hidden on phones (it would be Actions).
      expect(root().querySelector('app-table')?.classList).not.toContain('tax-rate-table--dated');
      expect(percentages()).toEqual(['18%']);
    });

    it('pages the list 5 at a time without another request', async () => {
      await open(Array.from({ length: 7 }, (_, index) => taxRate(index + 1, index + 1)));
      expect(percentages()).toEqual(['1%', '2%', '3%', '4%', '5%']);
      expect(text(root().querySelector('app-pagination'))).toContain('Showing 1–5 of 7 tax rates');

      await click(nextPage());
      expect(percentages()).toEqual(['6%', '7%']);
      http.expectNone(LIST_URL);
    });

    it('searches by percentage or ID, from the first page, without a request', async () => {
      // IDs 20–29 (30%–39%), so no other ID or percentage matches the searches below.
      await open([...TAX_RATES, ...Array.from({ length: 10 }, (_, index) => taxRate(index + 20, 30 + index))]);
      await click(nextPage());

      await type('#tax-rate-search', ' 18 % ');
      expect(percentages()).toEqual(['18%']);
      expect(text(root().querySelector('app-pagination'))).toContain('Showing 1–1 of 1 tax rates');

      // "1": ID 1 (18%) and the percentages starting with 1.
      await type('#tax-rate-search', '1');
      expect(percentages()).toEqual(['12.5%', '18%']);

      await type('#tax-rate-search', '12.50');
      expect(percentages()).toEqual(['12.5%']);

      await type('#tax-rate-search', '#2');
      expect(percentages()).toEqual(['5%']);

      await type('#tax-rate-search', '99');
      expect(text(root().querySelector('tbody'))).toContain('No tax rates found for “99”.');

      await type('#tax-rate-search', '');
      expect(rows()).toHaveLength(5);
      http.expectNone(LIST_URL);
    });

    it('sorts by ID, percentage and date, ascending then descending (tax rates without a date last)', async () => {
      await open();
      await click(sortButton('Tax Rate ID'));
      expect(ids()).toEqual(['1', '2', '3']);
      expect(sortButton('Tax Percentage').getAttribute('aria-label')).toBe('Sort by Tax Percentage');
      await click(sortButton('Tax Rate ID'));
      expect(ids()).toEqual(['3', '2', '1']);

      await click(sortButton('Tax Percentage'));
      expect(percentages()).toEqual(['5%', '12.5%', '18%']);
      await click(sortButton('Tax Percentage'));
      expect(percentages()).toEqual(['18%', '12.5%', '5%']);

      await click(sortButton('Created'));
      expect(percentages()).toEqual(['12.5%', '18%', '5%']);
      await click(sortButton('Created'));
      expect(percentages()).toEqual(['18%', '12.5%', '5%']);
    });

    it('shows the empty state, and an error with Try again', async () => {
      await open([]);
      expect(text(root().querySelector('.tax-rate-empty'))).toContain('No tax rates yet');
      expect(root().querySelector('app-table')).toBeNull();

      fixture.destroy();
      fixture = TestBed.createComponent(TaxRateManagement);
      fixture.detectChanges();
      http.expectOne(LIST_URL).flush({ status: 'FAILED', message: 'Access token is required' }, {
        status: 401, statusText: 'Unauthorized',
      });
      await settle();
      expect(text(root().querySelector('.alert[role="alert"]'))).toContain('Access token is required');

      await click(buttonIn(root().querySelector('.alert[role="alert"]'), 'Try again'));
      await flushList(TAX_RATES);
      expect(rows()).toHaveLength(3);
    });
  });

  describe('Add Tax Rate', () => {
    it('POSTs { TAX_PERCENTAGE }, sends it once, confirms, closes and reads the list again', async () => {
      await open();
      const showSuccess = vi.spyOn(toast, 'showSuccess');
      await openAdd();
      expect(text(dialog()?.querySelector('h2'))).toBe('Add Tax Rate');
      expect(percentageField().value).toBe('');
      expect(percentageField().type).toBe('number');

      await type('#tax-rate-percentage', '28');
      await submit();

      const request = http.expectOne('/api/tax_rate/insert');
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual({ TAX_PERCENTAGE: 28 });
      // While saving: the field is locked and the button shows it.
      expect(percentageField().disabled).toBe(true);
      expect(text(submitButton())).toContain('Saving…');
      // A second Save sends nothing more (expectOne above / verify after).
      await submit();
      request.flush({ status: 'SUCCESS', message: 'Tax rate inserted successfully' });
      await settle();

      expect(dialog()).toBeNull();
      expect(showSuccess).toHaveBeenCalledWith('Tax rate inserted successfully');
      // The list is read again (quietly: the table stays on screen meanwhile).
      expect(rows()).toHaveLength(3);
      await flushList([...TAX_RATES, taxRate(4, '28.00')]);
      expect(percentages()).toEqual(['5%', '12.5%', '18%', '28%']);
    });

    it('sends a decimal percentage as a number', async () => {
      await open();
      await openAdd();
      await type('#tax-rate-percentage', '0.25');
      await submit();
      const request = http.expectOne('/api/tax_rate/insert');
      expect(request.request.body).toEqual({ TAX_PERCENTAGE: 0.25 });
      request.flush({ status: 'SUCCESS' });
      await settle();
      await flushList(TAX_RATES);
    });

    it('requires a valid percentage from 0 to 100 with up to 2 decimals, and refuses one that exists', async () => {
      await open();
      await openAdd();
      expect(text(dialog()?.querySelector('.tax-rate-field__hint'))).toBe('From 0 to 100, with up to 2 decimal places.');
      await submit();
      expect(text(fieldError())).toBe('Enter a tax percentage.');
      expect(percentageField().getAttribute('aria-invalid')).toBe('true');
      expect(dialog()?.querySelector('.tax-rate-field__hint')).toBeNull();

      for (const [value, error] of [
        ['1e2', 'Enter a valid percentage, e.g. 18 or 12.5.'],
        ['-5', 'Enter a percentage from 0 to 100.'],
        ['100.5', 'Enter a percentage from 0 to 100.'],
        ['12.345', 'Use up to 2 decimal places.'],
        ['18', 'A tax rate of 18% already exists.'],
        ['12.50', 'A tax rate of 12.5% already exists.'],
      ]) {
        await type('#tax-rate-percentage', value);
        expect(text(fieldError()), value).toBe(error);
      }

      for (const valid of ['0', '100', '28.00']) {
        await type('#tax-rate-percentage', valid);
        expect(fieldError(), valid).toBeNull();
      }
      http.expectNone('/api/tax_rate/insert');
    });

    it('keeps the dialog open with the API error when the insert fails, and shows a toast', async () => {
      await open();
      const showError = vi.spyOn(toast, 'showError');
      await openAdd();
      await type('#tax-rate-percentage', '28');
      await submit();
      http.expectOne('/api/tax_rate/insert').flush({ status: 'FAILED', message: 'Tax rate already exists' });
      await settle();

      expect(dialog()).not.toBeNull();
      expect(text(dialog()?.querySelector('.tax-rate-dialog__error'))).toBe('Tax rate already exists');
      expect(showError).toHaveBeenCalledWith('Tax rate already exists');
      expect(percentageField().disabled).toBe(false);
      http.expectNone(LIST_URL);

      // Cancel closes it without a request.
      await click(buttonIn(dialog(), 'Cancel'));
      expect(dialog()).toBeNull();
    });

    it('shows a server error with its HTTP status when the API sends no message', async () => {
      await open();
      await openAdd();
      await type('#tax-rate-percentage', '28');
      await submit();
      http.expectOne('/api/tax_rate/insert').flush('<!DOCTYPE html><pre>Error</pre>', {
        status: 500, statusText: 'Server Error',
      });
      await settle();
      expect(text(dialog()?.querySelector('.tax-rate-dialog__error'))).toBe('The tax rate could not be added. (HTTP 500)');
    });
  });

  describe('Edit Tax Rate', () => {
    it('fills the form, reads it by its ID, then PUTs { TAX_RATE_ID, TAX_PERCENTAGE }', async () => {
      await open();
      await click(actionButton('18%', 1, 'Edit'));

      expect(text(dialog()?.querySelector('h2'))).toBe('Edit Tax Rate');
      expect(text(dialog()?.querySelector('header p'))).toBe('Update the 18% tax rate (ID 1).');
      // The selected tax rate's percentage at once, locked while its current details are read.
      expect(percentageField().value).toBe('18');
      expect(percentageField().disabled).toBe(true);
      expect(text(dialog()?.querySelector('[role="status"]'))).toContain('Loading tax rate');
      // Nothing is saved before the tax rate was read.
      await submit();
      http.expectNone('/api/tax_rate/update');

      // The API's current percentage (changed since the list was read) fills the form.
      http.expectOne(byIdUrl(1)).flush({ status: 'SUCCESS', data: [taxRate(1, '17.50')] });
      await settle();
      expect(dialog()?.querySelector('[role="status"]')).toBeNull();
      expect(percentageField().disabled).toBe(false);
      expect(percentageField().value).toBe('17.5');

      await type('#tax-rate-percentage', '12');
      await submit();
      const request = http.expectOne('/api/tax_rate/update');
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({ TAX_RATE_ID: 1, TAX_PERCENTAGE: 12 });
      request.flush({ status: 'SUCCESS', message: 'Tax rate updated successfully' });
      await settle();

      expect(dialog()).toBeNull();
      await flushList([taxRate(1, '12.00'), TAX_RATES[1], TAX_RATES[2]]);
      expect(percentages()).toEqual(['5%', '12%', '12.5%']);
    });

    it('lets a tax rate keep its own percentage, but not take another tax rate\'s', async () => {
      await open();
      await openEdit('12.5%', 3);
      await type('#tax-rate-percentage', '12.5');
      expect(fieldError()).toBeNull();

      await type('#tax-rate-percentage', '5');
      await submit();
      expect(text(fieldError())).toBe('A tax rate of 5% already exists.');
      http.expectNone('/api/tax_rate/update');
    });

    it('offers Try again when the tax rate cannot be read', async () => {
      await open();
      await click(actionButton('18%', 1, 'Edit'));
      http.expectOne(byIdUrl(1)).flush({ message: 'Server error' }, { status: 500, statusText: 'Server Error' });
      await settle();

      const alert = dialog()!.querySelector('.tax-rate-dialog__error--retry');
      expect(text(alert)).toContain('Server error');
      expect(percentageField().disabled).toBe(true);

      await click(buttonIn(alert, 'Try again'));
      http.expectOne(byIdUrl(1)).flush({ status: 'SUCCESS', data: [TAX_RATES[0]] });
      await settle();
      expect(dialog()!.querySelector('.tax-rate-dialog__error--retry')).toBeNull();
      expect(percentageField().disabled).toBe(false);
    });

    it('says so when the tax rate no longer exists, and reads the list again', async () => {
      await open();
      await openEdit('18%', 1, []);

      expect(text(dialog()?.querySelector('[role="alert"]'))).toContain('This tax rate no longer exists');
      expect(percentageField().disabled).toBe(true);
      await flushList([TAX_RATES[1], TAX_RATES[2]]);
      expect(percentages()).toEqual(['5%', '12.5%']);
    });

    it('closing the dialog drops the read in progress', async () => {
      await open();
      await click(actionButton('18%', 1, 'Edit'));
      const request = http.expectOne(byIdUrl(1));
      await click(buttonIn(dialog(), 'Cancel'));
      expect(dialog()).toBeNull();
      expect(request.cancelled).toBe(true);
    });
  });

  describe('Delete Tax Rate', () => {
    it('asks first, then DELETEs { TAX_RATE_ID }, takes it off the list and reads the list again', async () => {
      await open();
      const showSuccess = vi.spyOn(toast, 'showSuccess');
      await click(actionButton('12.5%', 3, 'Delete'));
      expect(text(deleteDialog())).toContain('Delete the 12.5% tax rate (ID 3)? This cannot be undone.');
      http.expectNone('/api/tax_rate/delete');

      await click(buttonIn(deleteDialog(), 'Delete'));
      const request = http.expectOne('/api/tax_rate/delete');
      expect(request.request.method).toBe('DELETE');
      expect(request.request.body).toEqual({ TAX_RATE_ID: 3 });
      expect(text(buttonIn(deleteDialog(), 'Deleting'))).toContain('Deleting…');
      request.flush({ status: 'SUCCESS', message: 'Tax rate deleted successfully' });
      await settle();

      expect(deleteDialog()).toBeNull();
      expect(showSuccess).toHaveBeenCalledWith('Tax rate deleted successfully');
      expect(percentages()).toEqual(['5%', '18%']);
      await flushList([TAX_RATES[0], TAX_RATES[1]]);
    });

    it('Cancel sends nothing', async () => {
      await open();
      await click(actionButton('18%', 1, 'Delete'));
      await click(buttonIn(deleteDialog(), 'Cancel'));
      expect(deleteDialog()).toBeNull();
      expect(percentages()).toContain('18%');
      http.expectNone('/api/tax_rate/delete');
    });

    it('keeps the tax rate and shows why the backend refused the delete', async () => {
      await open();
      await click(actionButton('18%', 1, 'Delete'));
      await click(buttonIn(deleteDialog(), 'Delete'));
      http.expectOne('/api/tax_rate/delete').flush(
        { status: 'FAILED', message: 'Tax rate is used by products' },
        { status: 409, statusText: 'Conflict' },
      );
      await settle();

      expect(text(deleteDialog()?.querySelector('.tax-rate-dialog__error'))).toBe('Tax rate is used by products');
      expect(percentages()).toContain('18%');
      http.expectNone(LIST_URL);
    });
  });
});
