import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  AdminSupportTicket, AdminSupportTicketPage, SupportRequestPayload, SupportRequestResult, SupportService, SupportTicket,
} from './support.service';

// CHANGED (new): Help & Support requests (api/support). Response shapes as the backend developer gave them.

const SUPPORT_URL = '/api/support';

const PAYLOAD: SupportRequestPayload = {
  CATEGORY_ID: 1,
  ORDER_NUMBER: ' ORD0014 ',
  SUBJECT: '  Order not delivered ',
  DESCRIPTION: ' My order has not been delivered yet. ',
  ATTACHMENT: 'support/3f9c.pdf',
};

function ticketRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    SUPPORT_ID: 1,
    USER_ID: 92,
    CATEGORY_ID: 1,
    CATEGORY_NAME: 'Electronics',
    ORDER_NUMBER: 'ORD0014',
    SUBJECT: 'Order not delivered',
    DESCRIPTION: 'My order has not been delivered yet.',
    ATTACHMENT: null,
    TICKET_STATUS: 'IN_PROGRESS',
    CREATED_BY: 92,
    CREATED_DATE: '2026-12-03T08:01:50.000Z',
    UPDATED_BY: 8,
    UPDATED_DATE: '2026-12-03T08:02:55.000Z',
    ...overrides,
  };
}

describe('SupportService', () => {
  let service: SupportService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(SupportService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  function create(payload: SupportRequestPayload = PAYLOAD): { result?: SupportRequestResult; error?: unknown } {
    const outcome: { result?: SupportRequestResult; error?: unknown } = {};
    service.createRequest(payload).subscribe({
      next: (result) => (outcome.result = result),
      error: (error: unknown) => (outcome.error = error),
    });
    return outcome;
  }

  function tickets(userId: number, body: unknown): { tickets?: SupportTicket[]; error?: unknown } {
    const outcome: { tickets?: SupportTicket[]; error?: unknown } = {};
    service.loadTickets(userId).subscribe({
      next: (list) => (outcome.tickets = list),
      error: (error: unknown) => (outcome.error = error),
    });
    const request = http.expectOne(SUPPORT_URL);
    expect(request.request.method).toBe('GET');
    expect(request.request.params.keys()).toEqual([]);
    request.flush(body as Record<string, unknown>);
    return outcome;
  }

  describe('createRequest', () => {
    it('posts the trimmed request and reads the SUPPORT_ID', () => {
      const outcome = create();
      const request = http.expectOne(SUPPORT_URL);
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual({
        CATEGORY_ID: 1,
        ORDER_NUMBER: 'ORD0014',
        SUBJECT: 'Order not delivered',
        DESCRIPTION: 'My order has not been delivered yet.',
        ATTACHMENT: 'support/3f9c.pdf',
      });
      request.flush({ STATUS: 'SUCCESS', MESSAGE: 'Support request created successfully', DATA: [{ SUPPORT_ID: 12 }] });

      expect(outcome.result).toEqual({ message: 'Support request created successfully', ticketId: 12 });
    });

    it('sends null for an empty order number and attachment', () => {
      create({ ...PAYLOAD, ORDER_NUMBER: '  ', ATTACHMENT: null });
      const request = http.expectOne(SUPPORT_URL);
      expect(request.request.body).toEqual(expect.objectContaining({ ORDER_NUMBER: null, ATTACHMENT: null }));
      request.flush({ STATUS: 'SUCCESS' });
    });

    it('counts a 2xx answer without an envelope as created, and fails on a failure envelope', () => {
      const created = create();
      http.expectOne(SUPPORT_URL).flush(null, { status: 201, statusText: 'Created' });
      expect(created.result).toEqual({ message: 'Your support request has been submitted.', ticketId: null });

      const failed = create();
      http.expectOne(SUPPORT_URL).flush({ STATUS: 'FAILED', MESSAGE: 'Invalid category' });
      expect((failed.error as Error).message).toBe('Invalid category');

      const notSuccess = create();
      http.expectOne(SUPPORT_URL).flush({ success: false });
      expect((notSuccess.error as Error).message).toBe('Your support request could not be submitted.');
    });

    it('sends nothing without a category, subject or description', () => {
      expect((create({ ...PAYLOAD, CATEGORY_ID: 0 }).error as Error).message).toBe('Choose a category.');
      expect((create({ ...PAYLOAD, SUBJECT: ' ' }).error as Error).message).toBe('Enter a subject.');
      expect((create({ ...PAYLOAD, DESCRIPTION: '' }).error as Error).message).toBe('Describe your issue.');
      http.expectNone(SUPPORT_URL);
    });
  });

  describe('loadTickets', () => {
    it("maps the user's tickets newest first; other users' rows and repeats are left out", () => {
      const outcome = tickets(92, {
        STATUS: 'SUCCESS',
        MESSAGE: 'Support tickets retrieved successfully',
        COUNT: 4,
        DATA: [
          ticketRow(),
          ticketRow({ SUPPORT_ID: 2, USER_ID: 15 }),
          ticketRow({ SUPPORT_ID: 3, CREATED_DATE: '2026-12-04T08:00:00.000Z', ORDER_NUMBER: null, ATTACHMENT: 'support/a.png' }),
          ticketRow(),
        ],
      });

      expect(outcome.tickets).toEqual([
        {
          id: 3, categoryName: 'Electronics', orderNumber: '', subject: 'Order not delivered',
          description: 'My order has not been delivered yet.', attachment: 'support/a.png', status: 'IN_PROGRESS',
          createdAt: '2026-12-04T08:00:00.000Z', updatedAt: '2026-12-03T08:02:55.000Z',
        },
        {
          id: 1, categoryName: 'Electronics', orderNumber: 'ORD0014', subject: 'Order not delivered',
          description: 'My order has not been delivered yet.', attachment: '', status: 'IN_PROGRESS',
          createdAt: '2026-12-03T08:01:50.000Z', updatedAt: '2026-12-03T08:02:55.000Z',
        },
      ]);
    });

    it('reads DATA null as no tickets, and fails on a failure envelope or a body that is not a list', () => {
      expect(tickets(92, { STATUS: 'SUCCESS', COUNT: 0, DATA: null }).tickets).toEqual([]);
      expect((tickets(92, { STATUS: 'ERROR', MESSAGE: 'Not allowed' }).error as Error).message).toBe('Not allowed');
      expect((tickets(92, { STATUS: 'SUCCESS', DATA: 'none' }).error as Error).message).toBe(
        'The support API returned an invalid response.',
      );
    });

    it('needs the signed-in user ID', () => {
      let error: unknown;
      service.loadTickets(0).subscribe({ error: (failure: unknown) => (error = failure) });
      expect(error).toBeInstanceOf(RangeError);
      http.expectNone(SUPPORT_URL);
    });
  });

  // CHANGED (new): the Admin Help & Support listing, a page at a time (it was loadAllTickets, one unpaged GET).
  describe('loadTicketPage', () => {
    const pageUrl = (offset: number): string =>
      `${SUPPORT_URL}?SUPPORT_ID=-1&CATEGORY_ID=-1&ORDER_NUMBER=-1&TICKET_STATUS=-1&LIMIT=10&OFFSET=${offset}`;
    const rows = (count: number, from = 1): Record<string, unknown>[] =>
      Array.from({ length: count }, (_, index) => ticketRow({ SUPPORT_ID: from + index }));

    function ticketPage(offset: number, body: unknown): { page?: AdminSupportTicketPage; error?: unknown } {
      const outcome: { page?: AdminSupportTicketPage; error?: unknown } = {};
      service.loadTicketPage(10, offset).subscribe({
        next: (page) => (outcome.page = page),
        error: (error: unknown) => (outcome.error = error),
      });
      const request = http.expectOne(pageUrl(offset));
      expect(request.request.method).toBe('GET');
      request.flush(body as Record<string, unknown>);
      return outcome;
    }

    it("sends the backend's query and maps the page in the API's order (each ticket once), with who raised it", () => {
      const outcome = ticketPage(0, {
        STATUS: 'SUCCESS',
        COUNT: 23,
        DATA: [
          ticketRow(),
          ticketRow({ SUPPORT_ID: 2, USER_ID: 15, CUSTOMER_NAME: 'Asha K', CREATED_DATE: '2026-12-04T08:00:00.000Z' }),
          ticketRow({ SUPPORT_ID: 3, USER_ID: null, FIRST_NAME: 'Ravi', LAST_NAME: 'Kumar', CREATED_DATE: '2026-12-02T08:00:00.000Z' }),
          ticketRow(),
        ],
      });

      expect(outcome.page?.total).toBe(23);
      expect(outcome.page?.tickets.map(({ id, userId, customerName }) => ({ id, userId, customerName }))).toEqual([
        { id: 1, userId: 92, customerName: '' },
        { id: 2, userId: 15, customerName: 'Asha K' },
        { id: 3, userId: null, customerName: 'Ravi Kumar' },
      ]);
      expect(outcome.page?.tickets[0]).toEqual({
        id: 1, userId: 92, customerName: '', categoryName: 'Electronics', orderNumber: 'ORD0014',
        subject: 'Order not delivered', description: 'My order has not been delivered yet.', attachment: '',
        status: 'IN_PROGRESS', createdAt: '2026-12-03T08:01:50.000Z', updatedAt: '2026-12-03T08:02:55.000Z',
      });
      expect(ticketPage(0, { STATUS: 'SUCCESS', DATA: [ticketRow({ USER_NAME: 'asha_k' })] }).page?.tickets[0].customerName).toBe('asha_k');
    });

    it('reads the total from TOTAL_RECORDS, a COUNT above the page, or a short last page; else it is not known', () => {
      expect(ticketPage(20, { STATUS: 'SUCCESS', TOTAL_RECORDS: 25, COUNT: 5, DATA: rows(5, 21) }).page?.total).toBe(25);
      expect(ticketPage(10, { STATUS: 'SUCCESS', total_records: '31', DATA: rows(10, 11) }).page?.total).toBe(31);
      // COUNT equal to a full page may be the page's own count: more pages may follow.
      expect(ticketPage(10, { STATUS: 'SUCCESS', COUNT: 10, DATA: rows(10, 11) }).page?.total).toBeNull();
      expect(ticketPage(10, { STATUS: 'SUCCESS', DATA: rows(10, 11) }).page?.total).toBeNull();
      expect(ticketPage(10, { STATUS: 'SUCCESS', COUNT: 4, DATA: rows(4, 11) }).page?.total).toBe(14);
      expect(ticketPage(0, { STATUS: 'SUCCESS', COUNT: 0, DATA: null }).page).toEqual({ tickets: [], total: 0 });
    });

    it('fails on a failure envelope or a body that is not a list, and sends nothing for a bad LIMIT or OFFSET', () => {
      expect((ticketPage(0, { STATUS: 'FAILED' }).error as Error).message).toBe('Support tickets could not be loaded.');
      expect((ticketPage(0, { STATUS: 'SUCCESS', DATA: {} }).error as Error).message).toBe(
        'The support API returned an invalid response.',
      );

      const errors: unknown[] = [];
      service.loadTicketPage(0, 0).subscribe({ error: (error: unknown) => errors.push(error) });
      service.loadTicketPage(10, -10).subscribe({ error: (error: unknown) => errors.push(error) });
      expect(errors.map((error) => error instanceof RangeError)).toEqual([true, true]);
    });
  });

  // CHANGED (new): the Admin's View reads one ticket by its SUPPORT_ID.
  describe('loadTicket', () => {
    const ticketUrl = (id: number): string =>
      `${SUPPORT_URL}?SUPPORT_ID=${id}&CATEGORY_ID=-1&ORDER_NUMBER=-1&TICKET_STATUS=-1&LIMIT=10&OFFSET=0`;

    function ticket(id: number, body: unknown): { ticket?: AdminSupportTicket; error?: unknown } {
      const outcome: { ticket?: AdminSupportTicket; error?: unknown } = {};
      service.loadTicket(id).subscribe({
        next: (value) => (outcome.ticket = value),
        error: (error: unknown) => (outcome.error = error),
      });
      const request = http.expectOne(ticketUrl(id));
      expect(request.request.method).toBe('GET');
      request.flush(body as Record<string, unknown>);
      return outcome;
    }

    it('sends its SUPPORT_ID and reads that ticket, even when the response holds others', () => {
      const outcome = ticket(7, {
        STATUS: 'SUCCESS',
        DATA: [ticketRow({ SUPPORT_ID: 3 }), ticketRow({ SUPPORT_ID: 7, CUSTOMER_NAME: 'Asha K', ATTACHMENT: 'support/a.png' })],
      });
      expect(outcome.ticket).toEqual(expect.objectContaining({ id: 7, customerName: 'Asha K', attachment: 'support/a.png' }));
    });

    it('fails when the ticket is not in the response or the response reports a failure', () => {
      expect((ticket(7, { STATUS: 'SUCCESS', COUNT: 0, DATA: [] }).error as Error).message).toBe('Support ticket #7 was not found.');
      expect((ticket(7, { STATUS: 'ERROR', MESSAGE: 'Not allowed' }).error as Error).message).toBe('Not allowed');
      expect((ticket(7, { STATUS: 'FAILED' }).error as Error).message).toBe('The support ticket could not be loaded.');

      let error: unknown;
      service.loadTicket(0).subscribe({ error: (failure: unknown) => (error = failure) });
      expect(error).toBeInstanceOf(RangeError);
    });
  });

  // CHANGED (new): the Admin changes a ticket's status.
  describe('updateTicketStatus', () => {
    const STATUS_URL = '/api/support/status';

    function update(id: number, status: string): { message?: string; error?: unknown } {
      const outcome: { message?: string; error?: unknown } = {};
      service.updateTicketStatus(id, status).subscribe({
        next: (message) => (outcome.message = message),
        error: (error: unknown) => (outcome.error = error),
      });
      return outcome;
    }

    it('puts the SUPPORT_ID and TICKET_STATUS and emits the API message', () => {
      const outcome = update(7, ' IN_PROGRESS ');
      const request = http.expectOne(STATUS_URL);
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({ SUPPORT_ID: 7, TICKET_STATUS: 'IN_PROGRESS' });
      request.flush({ STATUS: 'SUCCESS', MESSAGE: 'Ticket status updated successfully' });
      expect(outcome.message).toBe('Ticket status updated successfully');
    });

    it('counts a 2xx answer without a message as updated, and fails on a failure envelope', () => {
      const updated = update(7, 'RESOLVED');
      http.expectOne(STATUS_URL).flush(null, { status: 204, statusText: 'No Content' });
      expect(updated.message).toBe('The ticket status has been updated.');

      const failed = update(7, 'RESOLVED');
      http.expectOne(STATUS_URL).flush({ STATUS: 'FAILED', MESSAGE: 'Invalid ticket status' });
      expect((failed.error as Error).message).toBe('Invalid ticket status');
    });

    it('sends nothing without a ticket or a status', () => {
      expect(update(0, 'OPEN').error).toBeInstanceOf(RangeError);
      expect((update(7, '  ').error as Error).message).toBe('Choose a status.');
      http.expectNone(STATUS_URL);
    });
  });

  it('errorMessage: the API message, else what failed and why', () => {
    const fallback = 'Your support request could not be submitted.';
    const httpError = (status: number, error: unknown = null): HttpErrorResponse =>
      new HttpErrorResponse({ status, error, url: SUPPORT_URL });

    expect(service.errorMessage(httpError(400, { MESSAGE: 'Subject is required' }), fallback)).toBe('Subject is required');
    expect(service.errorMessage(httpError(404, 'Cannot POST /api/support'), fallback)).toBe(
      'Your support request could not be submitted. The support service is not available yet.',
    );
    expect(service.errorMessage(httpError(500), fallback)).toBe('Your support request could not be submitted (HTTP 500).');
    expect(service.errorMessage(httpError(0), fallback)).toBe(
      'Your support request could not be submitted. Check your connection and try again.',
    );
    expect(service.errorMessage(new Error('Invalid category'), fallback)).toBe('Invalid category');
  });

  it('loads the categories from all_category/get with numeric IDs', () => {
    let categories: unknown;
    service.loadCategories().subscribe((options) => (categories = options));
    http.expectOne('/api/all_category/get').flush({
      status: 'SUCCESS',
      data: [
        { CATEGORY_ID: 1, CATEGORY_NAME: 'Electronics' },
        { CATEGORY_ID: 4, CATEGORY_NAME: 'Fashion' },
      ],
    });
    expect(categories).toEqual([
      { id: 1, name: 'Electronics' },
      { id: 4, name: 'Fashion' },
    ]);
  });
});
