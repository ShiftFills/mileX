import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from '@core/services/auth.service';
import { ToastService } from '@core/services/toast.service';
import { SUPPORT_CATEGORIES, SUPPORT_FAQS } from '../../data/help-support';
import { HelpSupport, highlightTerms, supportSearchTerms } from './help-support';

// CHANGED: the Help & Support screen with the support API (POST and GET api/support), the S3 attachment upload,
// all_category/get's categories and the customer's orders (customer_orders/get).

const CATEGORIES_URL = '/api/all_category/get';
const ORDERS_URL = '/api/customer_orders/get?LIMIT=50&OFFSET=0';
const SUPPORT_URL = '/api/support';
const UPLOAD_URL = '/api/s3/upload';

function tokenWithClaims(claims: Record<string, unknown>): string {
  return `header.${btoa(JSON.stringify(claims)).replace(/=/g, '')}.signature`;
}

function orderRow(orderId: number, orderNumber: string, productId = 1): Record<string, unknown> {
  return {
    ORDER_ID: orderId,
    ORDER_NUMBER: orderNumber,
    CUSTOMER_ID: 1,
    PRODUCT_ID: productId,
    PRODUCT_VARIANT_ID: 13,
    QUANTITY: 1,
    SUBTOTAL: '2000.00',
    DISCOUNT: '0.00',
    TAX: '360.00',
    ORDER_DATE: '2026-11-16T01:59:01.000Z',
    SHIPPING_CHARGES: '0.00',
    TOTAL_AMOUNT: '2360.00',
    PAYMENT_METHOD: 2,
    STATUS: 'ORDERED',
  };
}

/** A row of GET support, as the backend sends it. */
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

describe('HelpSupport', () => {
  let fixture: ComponentFixture<HelpSupport>;
  let root: HTMLElement;
  let http: HttpTestingController;

  const text = (element: Element | null | undefined = root): string =>
    (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const all = <T extends Element = HTMLElement>(selector: string): T[] => Array.from(root.querySelectorAll<T>(selector));
  const one = <T extends Element = HTMLElement>(selector: string): T => {
    const element = root.querySelector<T>(selector);
    if (!element) throw new Error(`No element for ${selector}`);
    return element;
  };
  const questions = (): string[] => all('.help-faq__question').map((element) => text(element));
  const eyebrows = (): string[] => all('.help-faq__eyebrow').map((element) => text(element));
  const toggle = (id: string): HTMLButtonElement => one<HTMLButtonElement>(`[id="help-faq-${id}"]`);
  const answer = (id: string): HTMLElement => one(`[id="help-faq-${id}-answer"]`);
  const button = (label: string, scope: Element = root): HTMLButtonElement => {
    const match = Array.from(scope.querySelectorAll<HTMLButtonElement>('button')).find((item) => text(item) === label);
    if (!match) throw new Error(`No button "${label}"`);
    return match;
  };
  const pill = (label: string): HTMLButtonElement =>
    all<HTMLButtonElement>('.help-pill').find((item) => text(item).startsWith(label)) as HTMLButtonElement;
  const pillCount = (label: string): string => text(pill(label).querySelector('.help-pill__count'));
  const topicCard = (title: string): HTMLElement =>
    all('.help-topic').find((card) => text(card.querySelector('h3')) === title) as HTMLElement;
  const errorText = (field: string): string => text(root.querySelector(`[id="help-request-${field}-error"]`));
  const optionTexts = (selector: string): string[] =>
    Array.from(one<HTMLSelectElement>(selector).options, (option) => text(option));
  const submitButton = (): HTMLButtonElement => one<HTMLButtonElement>('.help-form__actions button[type="submit"]');

  async function open(topic?: string): Promise<void> {
    fixture = TestBed.createComponent(HelpSupport);
    if (topic !== undefined) fixture.componentRef.setInput('topic', topic);
    fixture.detectChanges();
    await fixture.whenStable();
    root = fixture.nativeElement as HTMLElement;
  }

  async function update(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function click(element: HTMLElement): Promise<void> {
    element.click();
    await update();
  }

  async function type(selector: string, value: string, eventName: 'input' | 'change' = 'input'): Promise<void> {
    const field = one<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(selector);
    field.value = value;
    field.dispatchEvent(new Event(eventName, { bubbles: true }));
    await update();
  }

  const search = (value: string): Promise<void> => type('#help-search', value);
  const submitRequest = (): Promise<void> => click(submitButton());

  function file(name: string, type: string, size = 2048): File {
    const item = new File(['x'], name, { type });
    Object.defineProperty(item, 'size', { value: size });
    return item;
  }

  /** Picks files with the shared file picker (it emits one per file). */
  async function pick(...files: File[]): Promise<void> {
    const input = one<HTMLInputElement>('#help-request-attachments');
    Object.defineProperty(input, 'files', { value: files, configurable: true });
    input.dispatchEvent(new Event('change'));
    await update();
  }

  const attachedNames = (): string[] => all('.help-attach__name').map((element) => text(element));
  const attachmentErrors = (): string[] => all('.help-attach__errors li').map((element) => text(element));

  // ---- Sessions and API answers ----

  function signIn(userType: string, claims: Record<string, unknown>): void {
    TestBed.inject(AuthService).setSession(
      { id: String(claims['USER_ID']), email: '', firstName: 'Test', lastName: '', userType },
      tokenWithClaims(claims),
    );
  }

  const asCustomer = (): void => signIn('CUSTOMER', { USER_ID: 92, CUSTOMER_ID: 1 });
  const asSeller = (): void => signIn('SELLER', { USER_ID: 8, SELLER_ID: 5 });

  const ticketsRequest = (): TestRequest =>
    http.expectOne((request) => request.url === SUPPORT_URL && request.method === 'GET');
  const createRequest = (): TestRequest =>
    http.expectOne((request) => request.url === SUPPORT_URL && request.method === 'POST');

  function answerCategories(): void {
    http.expectOne(CATEGORIES_URL).flush({
      status: 'SUCCESS',
      data: [
        { CATEGORY_ID: 1, CATEGORY_NAME: 'Electronics' },
        { CATEGORY_ID: 2, CATEGORY_NAME: 'Fashion' },
      ],
    });
  }

  function answerTickets(data: Record<string, unknown>[] | null = []): void {
    ticketsRequest().flush({
      STATUS: 'SUCCESS',
      MESSAGE: 'Support tickets retrieved successfully',
      COUNT: data?.length ?? 0,
      DATA: data,
    });
  }

  function answerOrders(rows: Record<string, unknown>[]): void {
    http.expectOne(ORDERS_URL).flush({
      success: true,
      message: 'Customer orders fetched successfully',
      total_records: rows.length,
      data: rows,
    });
  }

  /** A customer opens Help: categories, their orders and their tickets are read. */
  async function openAsCustomer(tickets: Record<string, unknown>[] = []): Promise<void> {
    asCustomer();
    await open();
    answerCategories();
    // One row per product: ORD0014 has two.
    answerOrders([orderRow(15, 'ORD0014'), orderRow(15, 'ORD0014', 2), orderRow(16, 'ORD0015')]);
    answerTickets(tickets);
    await update();
  }

  async function openAsSeller(tickets: Record<string, unknown>[] = []): Promise<void> {
    asSeller();
    await open();
    answerCategories();
    answerTickets(tickets);
    await update();
  }

  async function fillRequest(): Promise<void> {
    await type('#help-request-category', '1', 'change');
    await type('#help-request-subject', '  Refund not received ');
    await type('#help-request-description', 'I returned my order last week, but the refund has not arrived yet.');
  }

  /** Answers an upload with the key it was sent under, and returns that key. */
  function answerUpload(request: TestRequest): string {
    const body = request.request.body as FormData;
    const key = `${body.get('folderName')}/${body.get('fileName')}`;
    request.flush({ success: true, message: 'Image uploaded successfully', folderName: body.get('folderName'),
      fileName: body.get('fileName'), imageKey: key });
    return key;
  }

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      imports: [HelpSupport],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    TestBed.inject(ToastService).dismiss();
    localStorage.clear();
  });

  describe('search terms', () => {
    it('keeps the words that count, without stopwords or repeats', () => {
      expect(supportSearchTerms('How can I cancel my order?')).toEqual(['cancel', 'order']);
      expect(supportSearchTerms("Can't sign in, sign in!")).toEqual(['cant', 'sign']);
      expect(supportSearchTerms('how do I')).toEqual([]);
    });

    it('splits a question around the terms (plurals mark the singular too)', () => {
      expect(highlightTerms('When will I receive my refund?', ['refunds'])).toEqual([
        { text: 'When will I receive my ', match: false },
        { text: 'refund', match: true },
        { text: '?', match: false },
      ]);
      expect(highlightTerms('Track Order', [])).toEqual([{ text: 'Track Order', match: false }]);
    });
  });

  // The FAQ: a visitor, so no API is called (http.verify).
  it('shows the Help Center search, the three support areas, every question closed, and Contact Support', async () => {
    await open();

    expect(text(one('h1'))).toBe('How can we help you today?');
    expect(one('#help-search')).toBeTruthy();
    expect(all('.help-topic h3').map((title) => text(title))).toEqual(SUPPORT_CATEGORIES.map(({ title }) => title));
    expect(text(topicCard('Order Support'))).toContain('View all 9 questions');

    expect(all('.help-faq__item')).toHaveLength(SUPPORT_FAQS.length);
    expect(all('.help-faq__toggle').every((item) => item.getAttribute('aria-expanded') === 'false')).toBe(true);
    expect(all('.help-faq__answer').every((item) => item.hidden)).toBe(true);
    expect(pill('All topics').getAttribute('aria-pressed')).toBe('true');
    expect(pillCount('All topics')).toBe(String(SUPPORT_FAQS.length));
    expect(root.querySelector('.help-faq__status')).toBeNull();

    const contact = text(one('.help-contact'));
    expect(contact).toContain('support@example.com');
    expect(contact).toContain('1800 000 0000');
    expect(contact).toContain('Mon – Sat, 9:00 AM – 9:00 PM');
    expect(one<HTMLAnchorElement>('.help-contact a[href^="mailto:"]').getAttribute('href')).toBe('mailto:support@example.com');
    expect(one<HTMLAnchorElement>('.help-contact a[href^="tel:"]').getAttribute('href')).toBe('tel:18000000000');
  });

  it('opens and closes a question; several can be open', async () => {
    await open();

    await click(toggle('cancel-order'));
    expect(toggle('cancel-order').getAttribute('aria-expanded')).toBe('true');
    expect(toggle('cancel-order').getAttribute('aria-controls')).toBe('help-faq-cancel-order-answer');
    expect(answer('cancel-order').hidden).toBe(false);
    expect(text(answer('cancel-order'))).toContain('Cancel / Return');
    expect(answer('cancel-order').querySelector('a')?.getAttribute('href')).toBe('/orders');

    await click(toggle('refund-when'));
    expect(answer('cancel-order').hidden).toBe(false);
    expect(answer('refund-when').hidden).toBe(false);

    await click(toggle('cancel-order'));
    expect(toggle('cancel-order').getAttribute('aria-expanded')).toBe('false');
    expect(answer('cancel-order').hidden).toBe(true);
    expect(answer('refund-when').hidden).toBe(false);
  });

  it('search shows the questions with every word, highlighted, and counts them per topic', async () => {
    await open();

    await search('refund');
    expect(questions()).toContain('How do I check my refund status?');
    expect(questions()).toContain('When will I receive my refund?');
    expect(questions()).toContain('Will I get a refund for a cancelled order?');
    expect(questions()).not.toContain('How do I cancel an order?');
    expect(all('.help-faq__question mark').map((mark) => text(mark).toLowerCase())).toContain('refund');
    expect(pillCount('All topics')).toBe(String(questions().length));
    expect(Number(pillCount('Order Support')) + Number(pillCount('Payment Support'))).toBe(questions().length);
    expect(pillCount('Account Support')).toBe('0');
    expect(text(one('.help-faq__status p'))).toBe(`${questions().length} questions match “refund”`);
    expect(text(one('.help-faq p[role="status"]'))).toBe(`${questions().length} questions match “refund”`);

    // Every word must match.
    await search('cancel order');
    expect(questions()).toContain('How do I cancel an order?');
    expect(questions()).not.toContain('How do I check my refund status?');

    // Plurals find the singular.
    await search('refunds');
    expect(questions()).toContain('How do I check my refund status?');

    // Only stopwords: every question, no results bar.
    await search('how do I');
    expect(questions()).toHaveLength(SUPPORT_FAQS.length);
    expect(root.querySelector('.help-faq__status')).toBeNull();
  });

  it('with no matching questions offers all topics, Clear search and a support request', async () => {
    await open();

    await click(pill('Account Support'));
    await search('refund');
    expect(questions()).toEqual([]);
    expect(text(one('.help-empty'))).toContain('No matching questions');
    expect(text(one('.help-faq__status p'))).toBe('No questions match “refund” in Account Support');

    await click(button('Search all topics'));
    expect(pill('All topics').getAttribute('aria-pressed')).toBe('true');
    expect(questions()).toContain('How do I check my refund status?');

    await search('zzzz');
    expect(root.querySelector('.help-empty')).toBeTruthy();
    expect(() => button('Search all topics')).toThrow();

    await click(button('Clear search', one('.help-empty')));
    expect(questions()).toHaveLength(SUPPORT_FAQS.length);
    expect(one<HTMLInputElement>('#help-search').value).toBe('');
    expect(document.activeElement?.id).toBe('help-faq-title');
  });

  it('the topic filter and the topic cards choose a support area', async () => {
    await open();

    await click(pill('Payment Support'));
    expect(pill('Payment Support').getAttribute('aria-pressed')).toBe('true');
    expect(pill('All topics').getAttribute('aria-pressed')).toBe('false');
    expect(eyebrows().length).toBe(SUPPORT_FAQS.filter((faq) => faq.category === 'payments').length);
    expect(eyebrows().every((eyebrow) => eyebrow.startsWith('Payment Support ·'))).toBe(true);
    expect(topicCard('Payment Support').classList).toContain('is-selected');

    // "View all" also clears the search.
    await search('refund');
    await click(button('View all 5 questions', topicCard('Account Support')));
    expect(pill('Account Support').getAttribute('aria-pressed')).toBe('true');
    expect(one<HTMLInputElement>('#help-search').value).toBe('');
    expect(eyebrows().length).toBe(5);
    expect(eyebrows().every((eyebrow) => eyebrow.startsWith('Account Support ·'))).toBe(true);
    expect(topicCard('Account Support').classList).toContain('is-selected');
    expect(topicCard('Payment Support').classList).not.toContain('is-selected');
  });

  it("a topic card's question opens it in the FAQ, clearing a search that hides it", async () => {
    await open();
    await search('zzzz');

    await click(button('How do I cancel an order?', topicCard('Order Support')));
    expect(one<HTMLInputElement>('#help-search').value).toBe('');
    expect(pill('Order Support').getAttribute('aria-pressed')).toBe('true');
    expect(toggle('cancel-order').getAttribute('aria-expanded')).toBe('true');
    expect(answer('cancel-order').hidden).toBe(false);
    expect(document.activeElement).toBe(toggle('cancel-order'));
  });

  it('a popular search searches all topics', async () => {
    await open();
    await click(pill('Account Support'));

    await click(button('Refund status', one('.help-hero__popular')));
    expect(one<HTMLInputElement>('#help-search').value).toBe('Refund status');
    expect(pill('All topics').getAttribute('aria-pressed')).toBe('true');
    expect(questions()).toContain('How do I check my refund status?');
  });

  it('?topic= opens the FAQ on that support area (anything else: all topics)', async () => {
    await open('payments');
    expect(pill('Payment Support').getAttribute('aria-pressed')).toBe('true');
    expect(eyebrows().every((eyebrow) => eyebrow.startsWith('Payment Support ·'))).toBe(true);

    fixture.destroy();
    await open('nonsense');
    expect(pill('All topics').getAttribute('aria-pressed')).toBe('true');
    expect(questions()).toHaveLength(SUPPORT_FAQS.length);
  });

  describe('who can raise a request', () => {
    it('asks a visitor to sign in (back to Help), without calling the support API', async () => {
      await open();

      expect(root.querySelector('form.help-form')).toBeNull();
      expect(root.querySelector('#help-tickets')).toBeNull();
      expect(text(one('.help-signin'))).toContain('Sign in to raise a request');
      expect(one<HTMLAnchorElement>('#help-request-signin').getAttribute('href')).toBe('/auth/login?returnUrl=%2Fhelp');

      // "Raise a request" goes to Sign in.
      await search('zzzz');
      await click(button('Raise a request'));
      expect(document.activeElement?.id).toBe('help-request-signin');
    });

    it('an Admin login has no request form, no "Raise a request" and no tickets', async () => {
      signIn('ADMIN', { USER_ID: 1, ADMIN_ID: 2 });
      await open();

      expect(root.querySelector('#help-request')).toBeNull();
      expect(root.querySelector('#help-tickets')).toBeNull();
      expect(() => button('Raise a Support Request')).toThrow();
      await search('zzzz');
      expect(() => button('Raise a request')).toThrow();
      expect(text(one('.help-empty'))).toContain('contact us');
    });
  });

  describe('Raise a Support Request (customer)', () => {
    it("reads the categories and the customer's orders: each order number once, or none", async () => {
      await openAsCustomer();

      expect(optionTexts('#help-request-category')).toEqual(['Select a category', 'Electronics', 'Fashion']);
      expect(Array.from(one<HTMLSelectElement>('#help-request-category').options, (option) => option.value)).toEqual(
        ['', '1', '2'],
      );
      expect(optionTexts('#help-request-orderNumber')).toEqual(['Not about an order', 'ORD0014', 'ORD0015']);
      expect(text(one('#help-request-orderNumber-hint'))).toBe('Optional. Choose the order your request is about.');

      // "Raise a request" goes to the first field.
      await search('zzzz');
      await click(button('Raise a request'));
      expect(document.activeElement?.id).toBe('help-request-category');
    });

    it('shows no errors before the first submit, then the required fields, focusing the first; nothing is sent', async () => {
      await openAsCustomer();
      expect(root.querySelector('.help-form__error')).toBeNull();

      await submitRequest();
      expect(errorText('category')).toBe('Choose a category.');
      expect(errorText('subject')).toBe('Enter a subject.');
      expect(errorText('description')).toBe('Describe your issue.');
      expect(root.querySelector('[id="help-request-orderNumber-error"]')).toBeNull();
      expect(one('#help-request-category').getAttribute('aria-invalid')).toBe('true');
      expect(one('#help-request-category').getAttribute('aria-describedby')).toBe('help-request-category-error');
      expect(document.activeElement?.id).toBe('help-request-category');

      // Checked as they change.
      await type('#help-request-category', '2', 'change');
      expect(errorText('category')).toBe('');
      await type('#help-request-subject', 'Hi');
      expect(errorText('subject')).toBe('Enter at least 5 characters.');
      await type('#help-request-subject', 'S'.repeat(101));
      expect(errorText('subject')).toBe('Enter up to 100 characters.');
      await type('#help-request-description', 'Too short');
      expect(errorText('description')).toBe('Add a little more detail (at least 20 characters).');
      expect(text(one('#help-request-description-count'))).toBe('9 / 1000 characters');
      await type('#help-request-description', 'D'.repeat(1001));
      expect(errorText('description')).toBe('Shorten your description to 1000 characters or fewer.');
      expect(one('#help-request-description-count').classList).toContain('is-over');

      await submitRequest();
      expect(document.activeElement?.id).toBe('help-request-subject');
    });

    it('sends POST support with the form (once), then confirms, empties the form and reads the tickets again', async () => {
      await openAsCustomer();
      await fillRequest();
      await type('#help-request-orderNumber', 'ORD0014', 'change');

      await submitRequest();
      const request = createRequest();
      expect(request.request.body).toEqual({
        CATEGORY_ID: 1,
        ORDER_NUMBER: 'ORD0014',
        SUBJECT: 'Refund not received',
        DESCRIPTION: 'I returned my order last week, but the refund has not arrived yet.',
        ATTACHMENT: null,
      });

      // One submit at a time: the fields are disabled and another submit sends nothing.
      expect(one<HTMLFieldSetElement>('.help-form__fields').disabled).toBe(true);
      expect(submitButton().getAttribute('aria-busy')).toBe('true');
      expect(text(submitButton())).toBe('Submitting…');
      one('form.help-form').dispatchEvent(new Event('submit', { cancelable: true }));
      await update();
      http.expectNone((pending) => pending.url === SUPPORT_URL && pending.method === 'POST');

      request.flush({ STATUS: 'SUCCESS', MESSAGE: 'Support request created successfully', DATA: { SUPPORT_ID: 7 } });
      await update();
      expect(TestBed.inject(ToastService).current()).toEqual({
        type: 'success',
        message: 'Support request created successfully',
      });
      expect(text(one('.help-form__notice'))).toBe('Support request created successfully. Your request number is #7.');
      expect(one<HTMLFieldSetElement>('.help-form__fields').disabled).toBe(false);
      expect(text(submitButton())).toBe('Submit Request');
      expect(one<HTMLSelectElement>('#help-request-category').value).toBe('');
      expect(one<HTMLSelectElement>('#help-request-orderNumber').value).toBe('');
      expect(one<HTMLInputElement>('#help-request-subject').value).toBe('');
      expect(one<HTMLTextAreaElement>('#help-request-description').value).toBe('');
      expect(root.querySelector('.help-form__error')).toBeNull();

      answerTickets([ticketRow({ SUPPORT_ID: 7, SUBJECT: 'Refund not received', TICKET_STATUS: 'OPEN' })]);
      await update();
      expect(text(one('.help-ticket__subject'))).toBe('Refund not received');
    });

    it('without an order, ORDER_NUMBER is null; a failure shows the API message and keeps the form', async () => {
      await openAsCustomer();
      await fillRequest();

      await submitRequest();
      const request = createRequest();
      expect(request.request.body).toEqual(expect.objectContaining({ ORDER_NUMBER: null, ATTACHMENT: null }));
      request.flush({ STATUS: 'FAILED', MESSAGE: 'Invalid category' });
      await update();

      expect(text(one('.help-form__notice'))).toBe('Invalid category');
      expect(TestBed.inject(ToastService).current()).toEqual({ type: 'error', message: 'Invalid category' });
      expect(one<HTMLInputElement>('#help-request-subject').value).toBe('  Refund not received ');

      // An HTTP error without a message says what failed.
      await submitRequest();
      createRequest().flush('Cannot POST /api/support', { status: 404, statusText: 'Not Found' });
      await update();
      expect(text(one('.help-form__notice'))).toBe(
        'Your support request could not be submitted. The support service is not available yet.',
      );
    });

    it('uploads the attachment to S3 first and sends its key; a retry does not upload it again', async () => {
      await openAsCustomer();
      await fillRequest();
      const receipt = file('receipt.pdf', 'application/pdf');
      await pick(receipt);
      expect(attachedNames()).toEqual(['receipt.pdf']);

      await submitRequest();
      const upload = http.expectOne(UPLOAD_URL);
      const body = upload.request.body as FormData;
      expect(upload.request.method).toBe('POST');
      expect(body.get('folderName')).toBe('support');
      expect(String(body.get('fileName'))).toMatch(/^[0-9a-f]{32}\.pdf$/);
      expect(body.get('image')).toBeInstanceOf(File);
      // Nothing is sent until the file is in S3.
      http.expectNone(SUPPORT_URL);
      expect(text(one('.help-attach__status'))).toBe('Uploading…');
      expect(text(submitButton())).toBe('Uploading file…');

      const key = answerUpload(upload);
      await update();
      expect(text(one('.help-attach__status'))).toBe('Uploaded');
      const first = createRequest();
      expect(first.request.body).toEqual(expect.objectContaining({ ATTACHMENT: key }));
      first.flush({ STATUS: 'ERROR', MESSAGE: 'Could not save the request' });
      await update();
      expect(text(one('.help-form__notice'))).toBe('Could not save the request');

      // The retry reuses the uploaded file's key.
      await submitRequest();
      http.expectNone(UPLOAD_URL);
      const retry = createRequest();
      expect(retry.request.body).toEqual(expect.objectContaining({ ATTACHMENT: key }));
      retry.flush({ STATUS: 'SUCCESS', MESSAGE: 'Support request created successfully' });
      await update();
      answerTickets();
      await update();
      expect(attachedNames()).toEqual([]);
      expect(text(one('.help-form__notice'))).toBe('Support request created successfully.');
    });

    it('a failed upload sends no request and says so; the next submit uploads again', async () => {
      await openAsCustomer();
      await fillRequest();
      await pick(file('photo.png', 'image/png'));

      await submitRequest();
      http.expectOne(UPLOAD_URL).flush({ message: 'Bucket unavailable' }, { status: 500, statusText: 'Server Error' });
      await update();
      http.expectNone(SUPPORT_URL);
      expect(text(one('.help-form__notice'))).toBe('The attachment could not be uploaded. Bucket unavailable.');
      expect(root.querySelector('.help-attach__status')).toBeNull();

      await submitRequest();
      const key = answerUpload(http.expectOne(UPLOAD_URL));
      await update();
      expect(key).toMatch(/^support\/[0-9a-f]{32}\.png$/);
      createRequest().flush({ STATUS: 'SUCCESS', MESSAGE: 'Support request created successfully' });
      await update();
      answerTickets();
    });

    it('attaches one JPG, PNG or PDF file of up to 5 MB, and says why others were not added', async () => {
      await openAsCustomer();

      await pick(file('photo.png', 'image/png', 300 * 1024), file('invoice.pdf', 'application/pdf'));
      expect(attachedNames()).toEqual(['photo.png']);
      expect(text(one('.help-attach__size'))).toBe('300 KB');
      expect(attachmentErrors()).toEqual(['Only one file can be attached, so “invoice.pdf” wasn\'t added.']);
      expect(text(one('label[for="help-request-attachments"].file-upload__button'))).toBe('Replace file');

      await pick(file('animation.gif', 'image/gif'));
      expect(attachmentErrors()).toEqual(["“animation.gif” can't be attached. Choose a JPG, PNG or PDF file."]);
      expect(attachedNames()).toEqual(['photo.png']);

      await pick(file('large.jpg', 'image/jpeg', 6 * 1024 * 1024));
      expect(attachmentErrors()).toEqual(['“large.jpg” is larger than 5 MB.']);

      // A new file replaces the attached one.
      await pick(file('scan.jpg', 'image/jpeg', Math.round(1.5 * 1024 * 1024)));
      expect(attachedNames()).toEqual(['scan.jpg']);
      expect(text(one('.help-attach__size'))).toBe('1.5 MB');
      expect(attachmentErrors()).toEqual([]);

      await click(one('[aria-label="Remove scan.jpg"]'));
      expect(attachedNames()).toEqual([]);
      expect(document.activeElement?.id).toBe('help-request-attachments');
    });

    it('adds a file dropped on the drop zone', async () => {
      await openAsCustomer();
      const zone = one('.help-drop');
      const dragEvent = (name: string, files: File[] = []): Event => {
        const event = new Event(name, { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'dataTransfer', { value: { files, dropEffect: 'none' } });
        return event;
      };

      const over = dragEvent('dragover');
      zone.dispatchEvent(over);
      await update();
      expect(over.defaultPrevented).toBe(true);
      expect(zone.classList).toContain('is-dragging');

      const drop = dragEvent('drop', [file('screenshot.jpg', 'image/jpeg')]);
      zone.dispatchEvent(drop);
      await update();
      expect(drop.defaultPrevented).toBe(true);
      expect(zone.classList).not.toContain('is-dragging');
      expect(attachedNames()).toEqual(['screenshot.jpg']);
    });

    it("lets the customer type the order number when their orders can't be read", async () => {
      asCustomer();
      await open();
      answerCategories();
      http.expectOne(ORDERS_URL).flush({ message: 'Server error' }, { status: 500, statusText: 'Server Error' });
      answerTickets();
      await update();

      expect(one('#help-request-orderNumber').tagName).toBe('INPUT');
      expect(text(one('#help-request-orderNumber-hint'))).toContain("We couldn't load your orders");
    });

    it('offers Try again when the categories cannot be read', async () => {
      asCustomer();
      await open();
      http.expectOne(CATEGORIES_URL).flush({ message: 'Server error' }, { status: 500, statusText: 'Server Error' });
      answerOrders([]);
      answerTickets();
      await update();

      expect(errorText('category')).toBe("The categories couldn't be loaded. Try again");
      expect(text(one('#help-request-orderNumber-hint'))).toBe("Optional. You haven't placed any orders yet.");
      await click(button('Try again', one('#help-request')));
      answerCategories();
      await update();
      expect(errorText('category')).toBe('');
      expect(optionTexts('#help-request-category')).toEqual(['Select a category', 'Electronics', 'Fashion']);
    });
  });

  describe('Raise a Support Request (seller)', () => {
    it('types the order number (checked), and sends it', async () => {
      await openAsSeller();
      http.expectNone((request) => request.url.includes('customer_orders'));

      expect(one('#help-request-orderNumber').tagName).toBe('INPUT');
      expect(text(one('#help-request-orderNumber-hint'))).toBe('Optional. The order your request is about.');
      await fillRequest();

      await type('#help-request-orderNumber', 'ORD 12');
      await submitRequest();
      expect(errorText('orderNumber')).toContain('as shown in My Orders');
      expect(document.activeElement?.id).toBe('help-request-orderNumber');
      await type('#help-request-orderNumber', 'X'.repeat(31));
      expect(errorText('orderNumber')).toBe('Enter an order number of up to 30 characters.');

      await type('#help-request-orderNumber', ' ORD0014 ');
      await submitRequest();
      const request = createRequest();
      expect(request.request.body).toEqual(expect.objectContaining({ CATEGORY_ID: 1, ORDER_NUMBER: 'ORD0014' }));
      request.flush({ STATUS: 'SUCCESS', MESSAGE: 'Support request created successfully' });
      await update();
      answerTickets();
    });
  });

  describe('My Support Requests', () => {
    it("lists only the signed-in user's tickets, newest first, with their status", async () => {
      await openAsCustomer([
        ticketRow(),
        ticketRow({ SUPPORT_ID: 2, USER_ID: 15, SUBJECT: "Someone else's request" }),
        ticketRow({
          SUPPORT_ID: 3, SUBJECT: 'Wrong size', ORDER_NUMBER: null, TICKET_STATUS: 'RESOLVED',
          CREATED_DATE: '2026-12-04T10:00:00.000Z', ATTACHMENT: 'support/abc.png',
        }),
      ]);

      const tickets = all('.help-ticket');
      expect(tickets.map((ticket) => text(ticket.querySelector('.help-ticket__subject')))).toEqual([
        'Wrong size',
        'Order not delivered',
      ]);
      expect(text(tickets[1].querySelector('.help-ticket__id'))).toBe('Request #1');
      expect(text(tickets[1].querySelector('app-badge'))).toBe('In Progress');
      expect(text(tickets[0].querySelector('app-badge'))).toBe('Resolved');
      /** label → value of a ticket's details. */
      const meta = (ticket: Element): Record<string, string> =>
        Object.fromEntries(
          Array.from(ticket.querySelectorAll('.help-ticket__meta > div'), (row) => [
            text(row.querySelector('dt')),
            text(row.querySelector('dd')),
          ]),
        );
      expect(meta(tickets[1])).toEqual({ Category: 'Electronics', Order: 'ORD0014', Raised: '3 Dec 2026' });
      expect(meta(tickets[0])).toEqual({ Category: 'Electronics', Raised: '4 Dec 2026', Attachment: '1 file' });
      expect(tickets[1].querySelector('time')?.getAttribute('datetime')).toBe('2026-12-03T08:01:50.000Z');
    });

    it('shows five, then all', async () => {
      await openAsCustomer(Array.from({ length: 7 }, (_, index) => ticketRow({ SUPPORT_ID: index + 1 })));
      expect(all('.help-ticket')).toHaveLength(5);

      await click(button('Show all 7 requests'));
      expect(all('.help-ticket')).toHaveLength(7);
      await click(button('Show fewer'));
      expect(all('.help-ticket')).toHaveLength(5);
    });

    it('an empty list (DATA null) says so', async () => {
      asSeller();
      await open();
      answerCategories();
      answerTickets(null);
      await update();

      expect(all('.help-ticket')).toHaveLength(0);
      expect(text(one('#help-tickets'))).toContain("You haven't raised any support requests yet.");
    });

    it('a seller sees only their own tickets (USER_ID of the access token)', async () => {
      await openAsSeller([ticketRow({ SUPPORT_ID: 4, USER_ID: 8, SUBJECT: 'Payout delayed' }), ticketRow()]);

      expect(all('.help-ticket__subject').map((subject) => text(subject))).toEqual(['Payout delayed']);
    });

    it('says when the tickets cannot be read, and tries again', async () => {
      asCustomer();
      await open();
      answerCategories();
      answerOrders([]);
      ticketsRequest().flush({ MESSAGE: 'Token expired' }, { status: 401, statusText: 'Unauthorized' });
      await update();

      expect(text(one('#help-tickets [role="alert"]'))).toBe('Token expired');
      await click(button('Try again', one('#help-tickets')));
      expect(one('#help-tickets').getAttribute('aria-busy')).toBe('true');
      answerTickets([ticketRow()]);
      await update();
      expect(all('.help-ticket')).toHaveLength(1);
    });
  });
});
