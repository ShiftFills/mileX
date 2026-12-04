// CHANGED (new): the Admin Help & Support screen.
// CHANGED: paged by the API (LIMIT / OFFSET), View reads the ticket by its SUPPORT_ID, and PUT support/status.
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ToastService } from '@core/services/toast.service';
import { SupportTickets } from './support-tickets';

const SUPPORT_URL = '/api/support';
const STATUS_URL = '/api/support/status';
const pageUrl = (offset: number): string =>
  `${SUPPORT_URL}?SUPPORT_ID=-1&CATEGORY_ID=-1&ORDER_NUMBER=-1&TICKET_STATUS=-1&LIMIT=10&OFFSET=${offset}`;
const ticketUrl = (id: number): string =>
  `${SUPPORT_URL}?SUPPORT_ID=${id}&CATEGORY_ID=-1&ORDER_NUMBER=-1&TICKET_STATUS=-1&LIMIT=10&OFFSET=0`;
const signedUrl = (key: string): string => `https://bucket.s3.amazonaws.com/${key}?X-Amz-Signature=abc`;

/** A DATA row as GET support sends it (the backend's sample, without a customer name). */
function ticketRow(id: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    SUPPORT_ID: id, USER_ID: 92, CATEGORY_ID: 1, CATEGORY_NAME: 'Electronics', ORDER_NUMBER: 'ORD0014',
    SUBJECT: 'Order not delivered', DESCRIPTION: 'My order has not been delivered yet.\nIt was due on Monday.',
    ATTACHMENT: null, TICKET_STATUS: 'OPEN', CREATED_BY: 92, CREATED_DATE: '2026-12-03T08:01:50.000Z',
    UPDATED_BY: null, UPDATED_DATE: '2026-12-03T08:02:55.000Z', ...overrides,
  };
}

const TICKET_7 = ticketRow(7, {
  USER_ID: 15, CUSTOMER_NAME: 'Asha K', CATEGORY_NAME: 'Fashion', ORDER_NUMBER: null, SUBJECT: 'Wrong size received',
  TICKET_STATUS: 'IN_PROGRESS', CREATED_DATE: '2026-12-04T09:30:00.000Z', ATTACHMENT: 'support/3f9c.png',
});
const TICKET_5 = ticketRow(5);
const TICKET_3 = ticketRow(3, {
  USER_ID: 40, SUBJECT: 'Refund not received', TICKET_STATUS: 'RESOLVED', CREATED_DATE: '2026-11-28T10:00:00.000Z',
  ATTACHMENT: 'support/a1b2.pdf',
});
/** One page of three tickets, in the order the API sends them. */
const TICKETS = [TICKET_7, TICKET_5, TICKET_3];
const rowsFrom = (from: number, count: number): Record<string, unknown>[] =>
  Array.from({ length: count }, (_, index) => ticketRow(from + index));

describe('SupportTickets', () => {
  let fixture: ComponentFixture<SupportTickets>;
  let http: HttpTestingController;
  let toast: ToastService;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const text = (element: Element | null | undefined = root()): string =>
    (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const rows = (): HTMLElement[] => Array.from(root().querySelectorAll('tbody tr'));
  const cells = (row: Element): string[] => Array.from(row.querySelectorAll('td'), (cell) => text(cell));
  const ids = (): string[] => rows().map((row) => cells(row)[0]);
  const headers = (): string[] => Array.from(root().querySelectorAll('thead th'), (th) => text(th));
  const summary = (): string => text(root().querySelector('.pagination__summary'));
  const pageButton = (label: 'Next page' | 'Previous page'): HTMLButtonElement =>
    root().querySelector(`app-pagination button[aria-label="${label}"]`) as HTMLButtonElement;
  const dialog = (): HTMLElement | null => root().querySelector('.support-ticket-dialog');
  /** The dialog's details as "Label: value". */
  const fields = (): string[] =>
    Array.from(dialog()?.querySelectorAll('.support-ticket-info > div') ?? [], (field) =>
      `${text(field.querySelector('dt'))}: ${text(field.querySelector('dd'))}`);
  const currentStatus = (): string => text(dialog()?.querySelector('.support-ticket-status__current app-badge'));
  const statusSelect = (): HTMLSelectElement => dialog()!.querySelector('#support-ticket-status') as HTMLSelectElement;
  const updateButton = (): HTMLButtonElement =>
    dialog()!.querySelector('.support-ticket-status__form app-button button') as HTMLButtonElement;
  const viewButton = (id: number): HTMLButtonElement =>
    root().querySelector(`button[aria-label="View ticket #${id}"]`) as HTMLButtonElement;
  const buttonIn = (container: Element | null, label: string): HTMLButtonElement =>
    Array.from(container?.querySelectorAll<HTMLButtonElement>('button') ?? []).find((button) => text(button) === label)!;

  const settle = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  async function click(button: HTMLElement): Promise<void> {
    button.click();
    await settle();
  }

  async function flushPage(offset: number, data: unknown[], envelope: Record<string, unknown> = {}): Promise<void> {
    const request = http.expectOne(pageUrl(offset));
    expect(request.request.method).toBe('GET');
    request.flush({ STATUS: 'SUCCESS', MESSAGE: 'Support tickets retrieved successfully', COUNT: data.length, DATA: data, ...envelope });
    await settle();
  }

  async function flushTicket(row: Record<string, unknown>): Promise<void> {
    const request = http.expectOne(ticketUrl(row['SUPPORT_ID'] as number));
    expect(request.request.method).toBe('GET');
    request.flush({ STATUS: 'SUCCESS', COUNT: 1, DATA: [row] });
    await settle();
  }

  async function open(data: unknown[] = TICKETS, envelope: Record<string, unknown> = {}): Promise<void> {
    fixture = TestBed.createComponent(SupportTickets);
    fixture.detectChanges();
    await flushPage(0, data, envelope);
  }

  /** View on a row, and the ticket's read (by its SUPPORT_ID). */
  async function view(row: Record<string, unknown>): Promise<HTMLButtonElement> {
    const opener = viewButton(row['SUPPORT_ID'] as number);
    await click(opener);
    await flushTicket(row);
    return opener;
  }

  async function chooseStatus(value: string): Promise<void> {
    const select = statusSelect();
    select.value = value;
    select.dispatchEvent(new Event('change'));
    await settle();
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SupportTickets],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    toast = TestBed.inject(ToastService);
  });

  afterEach(() => http.verify());

  it("reads the first page (LIMIT 10, OFFSET 0) and lists its tickets in the API's order", async () => {
    await open();

    expect(text(root().querySelector('app-page-heading'))).toContain('Help & Support');
    expect(headers()).toEqual(['Ticket ID', 'Customer Name', 'Subject', 'Category', 'Created Date', 'Status', 'Action']);
    // The Subject cell: the subject, and the order number under it when there is one.
    const subjectCell = (row: Element): string =>
      [row.querySelector('.support-ticket-subject'), row.querySelector('.support-ticket-detail')]
        .filter(Boolean).map((part) => text(part)).join(' | ');
    expect(rows().map((row) => [...cells(row).slice(0, 2), subjectCell(row), ...cells(row).slice(3)])).toEqual([
      ['#7', 'Asha K', 'Wrong size received', 'Fashion', '04 Dec 2026', 'In Progress', 'View'],
      ['#5', 'User #92', 'Order not delivered | Order ORD0014', 'Electronics', '03 Dec 2026', 'Open', 'View'],
      ['#3', 'User #40', 'Refund not received | Order ORD0014', 'Electronics', '28 Nov 2026', 'Resolved', 'View'],
    ]);
    expect(Array.from(root().querySelectorAll('tbody app-badge .badge'), (badge) => badge.className)).toEqual([
      'badge badge--warning badge--compact', 'badge badge--info badge--compact', 'badge badge--success badge--compact',
    ]);
    expect(summary()).toBe('Showing 1–3 of 3 tickets');
    expect(pageButton('Next page').disabled).toBe(true);
    // No search: the API pages the list, so a search here would only cover one page.
    expect(root().querySelector('app-input, input')).toBeNull();
  });

  it('shows the loading state, then an error with Try again, which reads the page again', async () => {
    fixture = TestBed.createComponent(SupportTickets);
    fixture.detectChanges();
    expect(text(root().querySelector('[role="status"]'))).toBe('Loading support tickets…');

    http.expectOne(pageUrl(0)).flush({ STATUS: 'FAILED', message: 'Access denied' }, { status: 403, statusText: 'Forbidden' });
    await settle();
    expect(text(root().querySelector('.alert-danger span'))).toBe('Access denied');
    expect(toast.current()).toEqual({ type: 'error', message: 'Access denied' });
    expect(root().querySelector('app-table')).toBeNull();

    await click(buttonIn(root().querySelector('.alert-danger'), 'Try again'));
    await flushPage(0, TICKETS);
    expect(rows().length).toBe(3);
    expect(root().querySelector('.alert-danger')).toBeNull();
  });

  it('says so when there are no tickets', async () => {
    await open([]);
    expect(text(root().querySelector('.support-ticket-empty h2'))).toBe('No support tickets yet');
    expect(text(root().querySelector('.support-ticket-empty p'))).toBe(
      'Requests customers raise from Help & Support will appear here.',
    );
    expect(root().querySelector('app-table')).toBeNull();
  });

  it('pages with OFFSET: each page is one request of ten', async () => {
    await open(rowsFrom(1, 10), { COUNT: 23 });
    expect(rows().length).toBe(10);
    expect(summary()).toBe('Showing 1–10 of 23 tickets');

    await click(pageButton('Next page'));
    expect(text(root().querySelector('[role="status"]'))).toBe('Loading support tickets…');
    await flushPage(10, rowsFrom(11, 10), { COUNT: 23 });
    expect(ids()).toEqual(rowsFrom(11, 10).map((row) => `#${row['SUPPORT_ID']}`));
    expect(summary()).toBe('Showing 11–20 of 23 tickets');

    await click(buttonIn(root().querySelector('app-pagination'), '3'));
    await flushPage(20, rowsFrom(21, 3), { COUNT: 23 });
    expect(ids()).toEqual(['#21', '#22', '#23']);
    expect(summary()).toBe('Showing 21–23 of 23 tickets');
    expect(pageButton('Next page').disabled).toBe(true);

    await click(pageButton('Previous page'));
    await flushPage(10, rowsFrom(11, 10), { COUNT: 23 });
    expect(cells(rows()[0])[0]).toBe('#11');
  });

  it('without a total, offers Next until a page comes back empty, then shows the last page again', async () => {
    // COUNT is the page's own count here, so the total is not known.
    await open(rowsFrom(1, 10));
    expect(summary()).toBe('Showing 1–10 tickets on this page');
    expect(pageButton('Next page').disabled).toBe(false);

    await click(pageButton('Next page'));
    await flushPage(10, []);
    // Past the end: page 1 is the last one.
    await flushPage(0, rowsFrom(1, 10));
    expect(ids().length).toBe(10);
    expect(summary()).toBe('Showing 1–10 of 10 tickets');
    expect(pageButton('Next page').disabled).toBe(true);
  });

  it("View reads the ticket by its SUPPORT_ID and shows its details, description and image attachment", async () => {
    await open();
    const opener = viewButton(7);
    await click(opener);

    expect(text(dialog()!.querySelector('h2'))).toBe('Ticket #7');
    expect(text(dialog()!.querySelector('#support-ticket-subtitle'))).toBe('Wrong size received');
    expect(text(dialog()!.querySelector('[role="status"]'))).toBe('Loading ticket details…');
    await flushTicket({ ...TICKET_7, DESCRIPTION: 'I ordered size M.\nI received size L.' });

    expect(currentStatus()).toBe('In Progress');
    expect(fields()).toEqual(['Customer Name: Asha K', 'Category: Fashion', 'Order Number: —', 'Created Date: 04 Dec 2026']);
    expect(dialog()!.querySelector('.support-ticket-description')?.textContent).toBe('I ordered size M.\nI received size L.');
    // The picker starts at the current status, so there is nothing to update yet.
    expect(statusSelect().value).toBe('IN_PROGRESS');
    expect(Array.from(statusSelect().options, (option) => option.text.trim())).toEqual(['Open', 'In Progress', 'Resolved']);
    expect(updateButton().disabled).toBe(true);
    expect(text(dialog()!.querySelector('.support-ticket-dialog__note[role="status"]'))).toBe('Loading the attachment…');

    http.expectOne('/api/s3/images/support/3f9c.png').flush({
      success: true, imageKey: 'support/3f9c.png', imageUrl: signedUrl('support/3f9c.png'), expiresIn: 3600,
    });
    await settle();
    expect(dialog()!.querySelector('.support-ticket-attachment__preview img')?.getAttribute('src')).toBe(signedUrl('support/3f9c.png'));
    const link = dialog()!.querySelector('.support-ticket-attachment__open') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe(signedUrl('support/3f9c.png'));
    expect(link.target).toBe('_blank');
    expect(text(link.querySelector('span'))).toBe('Open attachment in a new tab');
    expect(text(link.querySelector('small'))).toBe('3f9c.png');

    await click(buttonIn(dialog()!.querySelector('footer'), 'Close'));
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('View: a ticket that cannot be read shows why, with Try again', async () => {
    await open();
    await click(viewButton(5));
    http.expectOne(ticketUrl(5)).flush({ MESSAGE: 'Server error' }, { status: 500, statusText: 'Server Error' });
    await settle();

    expect(text(dialog()!.querySelector('[role="alert"] span'))).toBe('Server error');
    expect(dialog()!.querySelector('.support-ticket-status')).toBeNull();

    await click(buttonIn(dialog()!.querySelector('[role="alert"]'), 'Try again'));
    await flushTicket(TICKET_5);
    expect(currentStatus()).toBe('Open');
    expect(text(dialog())).toContain('No attachment.');
    expect(fields()[0]).toBe('Customer Name: User #92');
  });

  it('Update Status puts the new status, shows a toast and the new status, and reads the page again', async () => {
    await open();
    await view(TICKET_5);
    expect(statusSelect().value).toBe('OPEN');

    await chooseStatus('RESOLVED');
    expect(updateButton().disabled).toBe(false);
    await click(updateButton());

    const request = http.expectOne(STATUS_URL);
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({ SUPPORT_ID: 5, TICKET_STATUS: 'RESOLVED' });
    // While it is sent: one update at a time, and the dialog stays open.
    expect(text(updateButton())).toBe('Updating…');
    expect(updateButton().disabled).toBe(true);
    expect((dialog()!.querySelector('.support-ticket-dialog__close') as HTMLButtonElement).disabled).toBe(true);

    request.flush({ STATUS: 'SUCCESS', MESSAGE: 'Ticket status updated successfully' });
    await settle();
    expect(toast.current()).toEqual({ type: 'success', message: 'Ticket status updated successfully' });
    expect(currentStatus()).toBe('Resolved');
    expect(updateButton().disabled).toBe(true);
    // The row shows it at once.
    expect([cells(rows()[1])[0], cells(rows()[1])[5]]).toEqual(['#5', 'Resolved']);

    // The page is read again, with the table kept on screen meanwhile.
    expect(root().querySelector('app-table')).not.toBeNull();
    await flushPage(0, [TICKET_7, { ...TICKET_5, TICKET_STATUS: 'RESOLVED' }, TICKET_3]);
    expect(cells(rows()[1])[5]).toBe('Resolved');
    expect(dialog()).not.toBeNull();
  });

  it('a failed update keeps the dialog open with the reason and the old status', async () => {
    await open();
    await view(TICKET_5);
    await chooseStatus('IN_PROGRESS');
    await click(updateButton());

    http.expectOne(STATUS_URL).flush({ STATUS: 'FAILED', MESSAGE: 'Invalid ticket status' }, { status: 400, statusText: 'Bad Request' });
    await settle();
    expect(text(dialog()!.querySelector('#support-ticket-status-error'))).toBe('Invalid ticket status');
    expect(toast.current()).toEqual({ type: 'error', message: 'Invalid ticket status' });
    expect(currentStatus()).toBe('Open');
    expect(cells(rows()[1])[5]).toBe('Open');
    expect(updateButton().disabled).toBe(false);

    // Picking again clears the message.
    await chooseStatus('RESOLVED');
    expect(dialog()!.querySelector('#support-ticket-status-error')).toBeNull();
  });

  it("lists a ticket's other current status first in the picker", async () => {
    const closed = ticketRow(8, { TICKET_STATUS: 'CLOSED' });
    await open([closed]);
    await view(closed);

    expect(currentStatus()).toBe('Closed');
    expect(Array.from(statusSelect().options, (option) => option.value)).toEqual(['CLOSED', 'OPEN', 'IN_PROGRESS', 'RESOLVED']);
    expect(statusSelect().value).toBe('CLOSED');
  });

  it('links a PDF attachment, offers Try again when its link fails, and closes on Escape', async () => {
    await open();
    await view(TICKET_3);

    http.expectOne('/api/s3/images/support/a1b2.pdf').flush({ message: 'Not found' }, { status: 404, statusText: 'Not Found' });
    await settle();
    expect(text(dialog()!.querySelector('[role="alert"] span'))).toBe('The attachment could not be loaded.');

    await click(buttonIn(dialog()!.querySelector('[role="alert"]'), 'Try again'));
    http.expectOne('/api/s3/images/support/a1b2.pdf').flush({
      success: true, imageKey: 'support/a1b2.pdf', imageUrl: signedUrl('support/a1b2.pdf'), expiresIn: 3600,
    });
    await settle();
    expect(dialog()!.querySelector('.support-ticket-attachment__preview')).toBeNull();
    expect(dialog()!.querySelector('.support-ticket-attachment__open')?.getAttribute('href')).toBe(signedUrl('support/a1b2.pdf'));

    dialog()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await settle();
    expect(dialog()).toBeNull();
  });

  it('names an attachment that is not in S3 without linking it', async () => {
    const legacy = ticketRow(9, { ATTACHMENT: 'uploads/support/invoice.pdf' });
    await open([legacy]);
    await view(legacy);

    expect(text(dialog())).toContain('invoice.pdf is not stored in the file storage, so it cannot be opened here.');
    expect(dialog()!.querySelector('a')).toBeNull();
  });
});
