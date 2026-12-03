import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { SupportRequestPayload, SupportRequestResult, SupportService, SupportTicket } from './support.service';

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
