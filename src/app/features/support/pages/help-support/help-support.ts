import { DOCUMENT, formatDate } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  LOCALE_ID,
  afterNextRender,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Observable, Subscription, catchError, finalize, of, switchMap, tap, throwError } from 'rxjs';
import { APP_ROUTES } from '@core/constants/app-routes';
import { AuthService } from '@core/services/auth.service';
import { onMasterDataChange } from '@core/services/master-data-sync.service';
import { ToastService } from '@core/services/toast.service';
import { LoadingSpinner } from '@shared';
import { Alert } from '@shared/components/alert/alert';
import { Badge } from '@shared/components/badge/badge';
import { Button } from '@shared/components/button/button';
import { Card } from '@shared/components/card/card';
import { FileUpload } from '@shared/components/file-upload/file-upload';
import { Input } from '@shared/components/input/input';
import { SearchBox } from '@shared/components/search-box/search-box';
import { Select } from '@shared/components/select/select';
import { Textarea } from '@shared/components/textarea/textarea';
import { eventValue } from '@shared/utils/form-events';
import { OrderService } from '@features/orders/services/order.service';
import {
  SUPPORT_ATTACHMENT_EXTENSIONS,
  SUPPORT_ATTACHMENT_TYPES,
  SUPPORT_CATEGORIES,
  SUPPORT_CONTACT_OPTIONS,
  SUPPORT_FAQS,
  SUPPORT_POPULAR_SEARCHES,
  SUPPORT_QUICK_LINKS,
  SUPPORT_REQUEST_LIMITS,
  SupportCategoryId,
  SupportFaq,
  SupportIcon,
} from '../../data/help-support';
import { SupportCategoryOption, SupportService, SupportTicket } from '../../services/support.service';
// CHANGED: the ticket status label and colour are shared with the Admin Help & Support screen (same functions).
import { ticketStatusLabel, ticketTone } from '../../utils/ticket-status';

// CHANGED (new): the Help & Support screen (it was a "coming soon" placeholder). The FAQ, topics and contact details
// are static (data/help-support.ts); the support request form sends to api/support (SupportService).

/** The FAQ's topic filter: one support area, or all of them. */
export type SupportTopicFilter = SupportCategoryId | 'all';

/** The support request form's text fields (the attachment is kept apart). */
interface SupportRequestForm {
  /** The CATEGORY_ID (as the select's value). */
  category: string;
  orderNumber: string;
  subject: string;
  description: string;
}

type SupportRequestField = keyof SupportRequestForm;

type LoadStatus = 'loading' | 'ready' | 'error';

/** Where a submit is: uploading the attachment to S3, then sending the request. */
type SubmitPhase = 'idle' | 'uploading' | 'sending';

/** The fields in form order: the first invalid one gets the focus. */
const REQUEST_FIELDS: readonly SupportRequestField[] = ['category', 'orderNumber', 'subject', 'description'];

const EMPTY_REQUEST: SupportRequestForm = { category: '', orderNumber: '', subject: '', description: '' };

/** The customer's orders offered in the Order Number list (customer_orders/get, one page, newest first). */
const ORDER_OPTIONS_LIMIT = 50;

/** Tickets shown before "Show all". */
const TICKETS_SHOWN = 5;

/** An order number as shown in My Orders: letters, digits, #, - and /. */
const ORDER_NUMBER_PATTERN = /^[A-Za-z0-9#/-]+$/;

const CATEGORY_TITLES = Object.fromEntries(SUPPORT_CATEGORIES.map(({ id, title }) => [id, title])) as Record<
  SupportCategoryId,
  string
>;

/** Words the search ignores ("How do I cancel my order?" searches for "cancel order"). */
const STOPWORDS = new Set([
  'the', 'and', 'for', 'how', 'can', 'my', 'an', 'a', 'to', 'i', 'do', 'is', 'of', 'in', 'on', 'it', 'me', 'with',
  'what', 'why', 'where', 'when', 'does', 'are', 'you', 'your',
]);

/** The screen's line icons (24×24, drawn with the current colour). */
const ICONS: Record<SupportIcon | 'help' | 'search' | 'chevron' | 'arrow' | 'headset' | 'message' | 'info' | 'upload' |
  'file' | 'close' | 'check' | 'ticket', string> = {
  orders: 'M3 4h18v4H3zM5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4',
  payments: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM3 10h18M7 15h4',
  account: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21a8 8 0 0 1 16 0',
  address: 'M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11ZM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  mail: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm-1 2 9 6 9-6',
  phone:
    'M8.6 3.5H6a2 2 0 0 0-2 2.2A16.5 16.5 0 0 0 18.3 20a2 2 0 0 0 2.2-2v-2.6a1.5 1.5 0 0 0-1.1-1.4l-2.8-.8a1.5 1.5 0 0 0-1.5.4l-1.2 1.2a12 12 0 0 1-5.7-5.7l1.2-1.2a1.5 1.5 0 0 0 .4-1.5l-.8-2.8a1.5 1.5 0 0 0-1.4-1.1Z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3 2',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17h.01',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16ZM21 21l-4.3-4.3',
  chevron: 'm6 9 6 6 6-6',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  headset: 'M4 15v-3a8 8 0 0 1 16 0v3M4 15a2 2 0 0 0 2 2h1v-5H6a2 2 0 0 0-2 2ZM20 15a2 2 0 0 1-2 2h-1v-5h1a2 2 0 0 1 2 2ZM17 17v1a3 3 0 0 1-3 3h-2',
  message: 'M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9l-5 4V6a1 1 0 0 1 1-1ZM8 10h8M8 13h5',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 11v5M12 8h.01',
  upload: 'M12 15V4M7.5 8.5 12 4l4.5 4.5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4',
  file: 'M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7ZM14 3v4h4',
  close: 'm6 6 12 12M18 6 6 18',
  check: 'm5 12.5 4.5 4.5L19 7.5',
  ticket: 'M4 7a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v3a2 2 0 0 0 0 4v3a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-3a2 2 0 0 0 0-4ZM9.5 9.5h5M9.5 14.5h5',
};

/** "Can't sign in?" → "cant sign in": lower case, letters and digits only. */
function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** The words of a search that count: two letters or more, not a stopword, each once. */
export function supportSearchTerms(query: string): string[] {
  const words = normalize(query).split(' ');
  return [...new Set(words.filter((word) => word.length > 1 && !STOPWORDS.has(word)))];
}

/** A term and, for a plural ("refunds"), its singular too. */
function termForms(term: string): string[] {
  return term.length > 3 && term.endsWith('s') ? [term, term.slice(0, -1)] : [term];
}

/** Everything a question can be found by: its question, answer, subject, keywords and support area. */
const FAQ_TEXT = new Map(
  SUPPORT_FAQS.map((faq) => [
    faq.id,
    normalize([faq.question, ...faq.answer, faq.topic, ...(faq.keywords ?? []), CATEGORY_TITLES[faq.category]].join(' ')),
  ]),
);

/** Whether a question has every search term (any form of it). */
function faqMatches(faq: SupportFaq, terms: readonly string[]): boolean {
  const text = FAQ_TEXT.get(faq.id) ?? '';
  return terms.every((term) => termForms(term).some((form) => text.includes(form)));
}

/** A piece of a question, marked when it is one of the search terms. */
export interface SupportTextPart {
  text: string;
  match: boolean;
}

/** Splits `text` around the search terms, so they can be highlighted. */
export function highlightTerms(text: string, terms: readonly string[]): SupportTextPart[] {
  // The terms are letters and digits only (normalize), so they need no escaping in the pattern.
  const forms = [...new Set(terms.flatMap(termForms))].sort((a, b) => b.length - a.length);
  if (!forms.length) return [{ text, match: false }];
  return text
    .split(new RegExp(`(${forms.join('|')})`, 'gi'))
    .map((part, index) => ({ text: part, match: index % 2 === 1 }))
    .filter((part) => part.text);
}

/** The form's messages, for every field (shown once the customer tried to submit). */
function requestErrors(
  form: SupportRequestForm,
  categoryIds: ReadonlySet<string>,
): Partial<Record<SupportRequestField, string>> {
  const limits = SUPPORT_REQUEST_LIMITS;
  const errors: Partial<Record<SupportRequestField, string>> = {};

  if (!categoryIds.has(form.category)) errors.category = 'Choose a category.';

  const orderNumber = form.orderNumber.trim();
  if (orderNumber.length > limits.orderNumberMax) {
    errors.orderNumber = `Enter an order number of up to ${limits.orderNumberMax} characters.`;
  } else if (orderNumber && !ORDER_NUMBER_PATTERN.test(orderNumber)) {
    errors.orderNumber = 'Enter the order number as shown in My Orders (letters, numbers, #, - or /).';
  }

  const subject = form.subject.trim();
  if (!subject) errors.subject = 'Enter a subject.';
  else if (subject.length < limits.subjectMin) errors.subject = `Enter at least ${limits.subjectMin} characters.`;
  else if (subject.length > limits.subjectMax) errors.subject = `Enter up to ${limits.subjectMax} characters.`;

  const description = form.description.trim();
  if (!description) errors.description = 'Describe your issue.';
  else if (description.length < limits.descriptionMin) {
    errors.description = `Add a little more detail (at least ${limits.descriptionMin} characters).`;
  } else if (description.length > limits.descriptionMax) {
    errors.description = `Shorten your description to ${limits.descriptionMax} characters or fewer.`;
  }

  return errors;
}

/** 5242880 → "5 MB", 2048 → "2 KB". */
function formatFileSize(bytes: number): string {
  const megabyte = 1024 * 1024;
  if (bytes >= megabyte) return `${Number((bytes / megabyte).toFixed(1))} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Why `file` cannot be attached, or '' if it can. */
function attachmentProblem(file: File): string {
  const name = file.name.toLowerCase();
  const extensionAllowed = SUPPORT_ATTACHMENT_EXTENSIONS.some((extension) => name.endsWith(extension));
  const typeAllowed = !file.type || (SUPPORT_ATTACHMENT_TYPES as readonly string[]).includes(file.type);
  if (!extensionAllowed || !typeAllowed) return `“${file.name}” can't be attached. Choose a JPG, PNG or PDF file.`;
  if (file.size > SUPPORT_REQUEST_LIMITS.attachmentMaxBytes) {
    return `“${file.name}” is larger than ${formatFileSize(SUPPORT_REQUEST_LIMITS.attachmentMaxBytes)}.`;
  }
  if (!file.size) return `“${file.name}” is empty.`;
  return '';
}

// CHANGED: ticketStatusLabel and ticketTone moved to ../../utils/ticket-status (unchanged).

/** The FAQ's topic filter from `?topic=`: a support area's id, else all topics. */
function topicFrom(value: string | undefined): SupportTopicFilter {
  return SUPPORT_CATEGORIES.find(({ id }) => id === value)?.id ?? 'all';
}

/** An S3 upload that failed (so the message names the attachment, not the request). */
class AttachmentUploadError extends Error {
  constructor(readonly uploadError: unknown) {
    super('The attachment could not be uploaded.');
  }
}

/**
 * Help & Support (/help). The Help Center search and topic cards lead to the FAQ, where questions open and close;
 * the search finds questions by every word typed (in all their text), within the topic chosen. Contact Support lists
 * the ways to reach MileX.
 *
 * Customer and seller logins raise support requests (POST api/support) and follow them under My Support Requests
 * (GET api/support). The category is one of all_category/get's; a customer picks the order from their own orders, a
 * seller types it. The attachment is uploaded with the existing S3 upload first and sent as its S3 key; it is
 * uploaded once, so a retry after a failed request reuses it. A visitor is asked to sign in; an Admin login has no
 * request form (the support API's admin side is not confirmed).
 */
@Component({
  selector: 'app-help-support',
  imports: [
    Alert, Badge, Button, Card, FileUpload, Input, LoadingSpinner, RouterLink, SearchBox, Select, Textarea,
  ],
  templateUrl: './help-support.html',
  styleUrl: './help-support.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HelpSupport {
  private readonly document = inject(DOCUMENT);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private readonly locale = inject(LOCALE_ID);
  private readonly auth = inject(AuthService);
  private readonly support = inject(SupportService);
  private readonly orders = inject(OrderService);
  private readonly toast = inject(ToastService);

  /** `?topic=orders|payments|account` (withComponentInputBinding): opens the FAQ on that topic. */
  readonly topicParam = input<string | undefined>(undefined, { alias: 'topic' });

  protected readonly routes = APP_ROUTES;
  protected readonly icons = ICONS;
  protected readonly categories = SUPPORT_CATEGORIES;
  protected readonly contactOptions = SUPPORT_CONTACT_OPTIONS;
  protected readonly quickLinks = SUPPORT_QUICK_LINKS;
  protected readonly popularSearches = SUPPORT_POPULAR_SEARCHES;
  protected readonly limits = SUPPORT_REQUEST_LIMITS;
  protected readonly acceptedFiles = [...SUPPORT_ATTACHMENT_TYPES, ...SUPPORT_ATTACHMENT_EXTENSIONS].join(',');
  protected readonly topicOptions: readonly { id: SupportTopicFilter; label: string }[] = [
    { id: 'all', label: 'All topics' },
    ...SUPPORT_CATEGORIES.map(({ id, title }) => ({ id, label: title })),
  ];
  /** Each topic card: its area, up to three popular questions, and how many questions the area has. */
  protected readonly topicCards = SUPPORT_CATEGORIES.map((category) => {
    const faqs = SUPPORT_FAQS.filter((faq) => faq.category === category.id);
    return { category, popular: faqs.filter((faq) => faq.popular).slice(0, 3), total: faqs.length };
  });

  // ---- Who is signed in ----
  private readonly role = computed(() => this.auth.userType()?.toUpperCase() ?? '');
  protected readonly signedIn = this.auth.isAuthenticated;
  protected readonly isCustomer = computed(() => this.signedIn() && this.role() === 'CUSTOMER');
  /** Customer and seller logins raise support requests. */
  protected readonly canRequest = computed(() => this.signedIn() && ['CUSTOMER', 'SELLER'].includes(this.role()));
  /** The request form, or the sign-in prompt for a visitor; an Admin login has neither. */
  protected readonly showRequest = computed(() => !this.signedIn() || this.canRequest());

  // ---- Help Center search and FAQ ----
  protected readonly query = signal('');
  protected readonly topic = linkedSignal<SupportTopicFilter>(() => topicFrom(this.topicParam()));
  /** The questions open now. */
  protected readonly expanded = signal<ReadonlySet<string>>(new Set());
  private readonly terms = computed(() => supportSearchTerms(this.query()));
  /** Whether the search has words that count (only stopwords, e.g. "how do I", shows every question). */
  protected readonly searching = computed(() => this.terms().length > 0);
  /** The questions the search finds, in every topic. */
  private readonly found = computed(() => SUPPORT_FAQS.filter((faq) => faqMatches(faq, this.terms())));
  /** How many questions the search finds in each topic (shown on the topic filter). */
  protected readonly topicCounts = computed(() => {
    const counts: Record<SupportTopicFilter, number> = { all: 0, orders: 0, payments: 0, account: 0 };
    for (const faq of this.found()) {
      counts.all++;
      counts[faq.category]++;
    }
    return counts;
  });
  /** The questions shown: found by the search, in the topic chosen; the search terms highlighted. */
  protected readonly faqs = computed(() => {
    const topic = this.topic();
    const terms = this.terms();
    return this.found()
      .filter((faq) => topic === 'all' || faq.category === topic)
      .map((faq) => ({ faq, area: CATEGORY_TITLES[faq.category], parts: highlightTerms(faq.question, terms) }));
  });
  protected readonly resultText = computed(() => {
    if (!this.searching()) return '';
    const count = this.faqs().length;
    const topic = this.topic();
    const where = topic === 'all' ? '' : ` in ${CATEGORY_TITLES[topic]}`;
    const query = `“${this.query().trim()}”`;
    return count
      ? `${count} ${count === 1 ? 'question matches' : 'questions match'} ${query}${where}`
      : `No questions match ${query}${where}`;
  });

  // ---- Raise a Support Request ----
  /** all_category/get's categories (CATEGORY_ID and name). */
  protected readonly requestCategories = signal<readonly SupportCategoryOption[]>([]);
  protected readonly categoriesStatus = signal<LoadStatus>('loading');
  private readonly categoryIds = computed(() => new Set(this.requestCategories().map(({ id }) => String(id))));
  /** A customer's order numbers for the Order Number list. */
  protected readonly orderNumbers = signal<readonly string[]>([]);
  protected readonly ordersStatus = signal<LoadStatus>('loading');
  /** A customer picks one of their orders; a seller (or a customer whose orders could not be read) types it. */
  protected readonly orderNumberMode = computed(() =>
    this.isCustomer() && this.ordersStatus() !== 'error' ? 'select' : 'input',
  );

  protected readonly request = signal<SupportRequestForm>(EMPTY_REQUEST);
  protected readonly attachment = signal<File | null>(null);
  /** The attachment is in S3 already (a retry sends its key again without uploading it again). */
  protected readonly attachmentUploaded = signal(false);
  /** Why the files of the latest selection were not added. */
  protected readonly attachmentErrors = signal<readonly string[]>([]);
  /** A file is being dragged over the drop zone. */
  protected readonly dragging = signal(false);
  /** Set by the first submit, so field errors show once the customer tried to submit (then as they type). */
  protected readonly submitted = signal(false);
  protected readonly errors = computed(() => requestErrors(this.request(), this.categoryIds()));
  protected readonly descriptionLength = computed(() => this.request().description.trim().length);
  protected readonly phase = signal<SubmitPhase>('idle');
  protected readonly submitting = computed(() => this.phase() !== 'idle');
  protected readonly submitError = signal('');
  protected readonly successMessage = signal('');
  private readonly uploads = this.support.attachmentUploads();
  /** Files picked or dropped together arrive one by one, in one task: the first of them clears the old messages. */
  private attachingBatch = false;
  private batchAccepted = false;

  // ---- My Support Requests ----
  protected readonly tickets = signal<readonly SupportTicket[]>([]);
  protected readonly ticketsStatus = signal<LoadStatus>('loading');
  protected readonly ticketsError = signal('');
  protected readonly showAllTickets = signal(false);
  protected readonly ticketViews = computed(() => {
    const tickets = this.tickets();
    return (this.showAllTickets() ? tickets : tickets.slice(0, TICKETS_SHOWN)).map((ticket) => ({
      ticket,
      statusLabel: ticketStatusLabel(ticket.status),
      tone: ticketTone(ticket.status),
      created: this.dateText(ticket.createdAt),
    }));
  });
  protected readonly hiddenTickets = computed(() => Math.max(0, this.tickets().length - TICKETS_SHOWN));
  private ticketsRequest?: Subscription;

  constructor() {
    if (this.canRequest()) {
      this.loadCategories();
      this.loadTickets();
      if (this.isCustomer()) this.loadOrderNumbers();
    }
    // CHANGED (new): another tab added, changed or deleted a category: the request form's list is read again, quietly.
    onMasterDataChange(['categories'], () => {
      if (this.categoriesStatus() !== 'loading' && this.canRequest()) this.loadCategories({ quiet: true });
    });
  }

  // ---- FAQ ----

  protected setSearch(value: string): void {
    this.query.set(value);
  }

  /** The Help Center search's Search button: shows the FAQ. */
  protected search(value: string): void {
    this.query.set(value);
    this.scrollToSection('help-faq');
  }

  /** A popular search: searches all topics for it. */
  protected searchFor(text: string): void {
    this.query.set(text);
    this.topic.set('all');
    this.scrollToSection('help-faq');
  }

  protected clearSearch(): void {
    this.query.set('');
    // The button that was clicked is gone: the focus goes to the FAQ heading.
    afterNextRender(() => this.element('help-faq-title')?.focus({ preventScroll: true }), { injector: this.injector });
  }

  protected selectTopic(topic: SupportTopicFilter): void {
    this.topic.set(topic);
  }

  /** A topic card's "View all": the FAQ on that topic, without a search. */
  protected showTopic(topic: SupportCategoryId): void {
    this.topic.set(topic);
    this.query.set('');
    this.scrollToSection('help-faq');
  }

  protected isOpen(id: string): boolean {
    return this.expanded().has(id);
  }

  protected toggleFaq(id: string): void {
    this.expanded.update((open) => {
      const next = new Set(open);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  /** A topic card's question: opens it in the FAQ (on its topic, without a search that hides it) and goes to it. */
  protected openFaq(faq: SupportFaq): void {
    this.topic.set(faq.category);
    if (!this.found().includes(faq)) this.query.set('');
    this.expanded.update((open) => new Set(open).add(faq.id));
    afterNextRender(
      () => {
        const button = this.element(`help-faq-${faq.id}`);
        button?.scrollIntoView?.({ behavior: this.scrollBehavior(), block: 'center' });
        button?.focus({ preventScroll: true });
      },
      { injector: this.injector },
    );
  }

  // ---- Support request ----

  protected errorFor(field: SupportRequestField): string {
    return this.submitted() ? (this.errors()[field] ?? '') : '';
  }

  protected setField(field: SupportRequestField, event: Event): void {
    const value = eventValue(event) ?? '';
    this.request.update((form) => ({ ...form, [field]: value }));
    this.clearOutcome();
  }

  /**
   * "Raise a Support Request" (Contact Support, or no matching questions): goes to the form, on its first field (a
   * visitor: on Sign in).
   */
  protected startRequest(): void {
    this.element('help-request')?.scrollIntoView?.({ behavior: this.scrollBehavior(), block: 'start' });
    (this.element('help-request-category') ?? this.element('help-request-signin'))?.focus({ preventScroll: true });
  }

  /**
   * all_category/get's categories (cached by ProductCatalogService). `quiet` (categories changed in another tab) keeps
   * the options on screen while they are read again; if that read fails, they stay as they were.
   */
  // CHANGED: `quiet`.
  protected loadCategories({ quiet = false }: { quiet?: boolean } = {}): void {
    if (!quiet) this.categoriesStatus.set('loading');
    this.support
      .loadCategories()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (categories) => {
          this.requestCategories.set(categories);
          this.categoriesStatus.set('ready');
        },
        error: () => {
          if (quiet && this.categoriesStatus() === 'ready') return;
          this.categoriesStatus.set('error');
        },
      });
  }

  /** The signed-in user's tickets (the request in flight is dropped when another starts). */
  protected loadTickets(): void {
    const userId = this.auth.userId();
    this.ticketsRequest?.unsubscribe();
    if (userId === undefined) {
      this.ticketsError.set('Your support requests could not be loaded. Please sign in again.');
      this.ticketsStatus.set('error');
      return;
    }
    this.ticketsStatus.set('loading');
    this.ticketsError.set('');
    this.ticketsRequest = this.support
      .loadTickets(userId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (tickets) => {
          this.tickets.set(tickets);
          this.ticketsStatus.set('ready');
        },
        error: (error: unknown) => {
          this.ticketsError.set(this.support.errorMessage(error, 'Your support requests could not be loaded.'));
          this.ticketsStatus.set('error');
        },
      });
  }

  protected toggleAllTickets(): void {
    this.showAllTickets.update((all) => !all);
  }

  /** Adds a picked or dropped file (one: ATTACHMENT holds one key), unless it is of another type or too large. */
  protected addFile(file: File): void {
    if (this.submitting()) return;
    if (!this.attachingBatch) {
      this.attachingBatch = true;
      this.batchAccepted = false;
      this.attachmentErrors.set([]);
      queueMicrotask(() => (this.attachingBatch = false));
    }
    const problem = this.batchAccepted
      ? `Only one file can be attached, so “${file.name}” wasn't added.`
      : attachmentProblem(file);
    if (problem) {
      this.attachmentErrors.update((errors) => (errors.includes(problem) ? errors : [...errors, problem]));
      return;
    }
    this.batchAccepted = true;
    this.attachment.set(file);
    this.attachmentUploaded.set(this.uploads.uploadedKey(file) !== undefined);
    this.clearOutcome();
  }

  protected removeFile(): void {
    if (this.submitting()) return;
    this.attachment.set(null);
    this.attachmentUploaded.set(false);
    this.attachmentErrors.set([]);
    this.clearOutcome();
    // The removed file's button is gone: the focus goes to the file picker.
    this.element('help-request-attachments')?.focus({ preventScroll: true });
  }

  protected fileSize(bytes: number): string {
    return formatFileSize(bytes);
  }

  protected dragOver(event: DragEvent): void {
    // Lets the files be dropped here (rather than opened by the browser).
    event.preventDefault();
    if (this.submitting()) return;
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    this.dragging.set(true);
  }

  protected dragLeave(event: DragEvent): void {
    const zone = event.currentTarget;
    const next = event.relatedTarget;
    if (zone instanceof Node && next instanceof Node && zone.contains(next)) return;
    this.dragging.set(false);
  }

  protected drop(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(false);
    for (const file of Array.from(event.dataTransfer?.files ?? [])) this.addFile(file);
  }

  /**
   * Checks the form; with an invalid field the first one gets the focus. Then uploads the attachment (once: a retry
   * reuses its S3 key) and sends the request with that key. One submit at a time. Once created, a toast confirms,
   * the form empties and My Support Requests is read again; a failure stays on the form.
   */
  protected submit(): void {
    if (this.submitting() || !this.canRequest()) return;
    this.submitted.set(true);
    this.clearOutcome();
    const invalid = REQUEST_FIELDS.find((field) => this.errors()[field]);
    if (invalid) {
      this.element(`help-request-${invalid}`)?.focus();
      return;
    }

    const form = this.request();
    const file = this.attachment();
    this.phase.set(file && !this.attachmentUploaded() ? 'uploading' : 'sending');
    const attachmentKey: Observable<string | null> = file
      ? this.uploads.upload(file).pipe(catchError((error: unknown) => throwError(() => new AttachmentUploadError(error))))
      : of(null);

    attachmentKey
      .pipe(
        tap(() => {
          if (file) this.attachmentUploaded.set(true);
          this.phase.set('sending');
        }),
        switchMap((key) =>
          this.support.createRequest({
            CATEGORY_ID: Number(form.category),
            ORDER_NUMBER: form.orderNumber.trim() || null,
            SUBJECT: form.subject.trim(),
            DESCRIPTION: form.description.trim(),
            ATTACHMENT: key,
          }),
        ),
        finalize(() => this.phase.set('idle')),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: ({ message, ticketId }) => {
          this.toast.showSuccess(message);
          this.clearForm();
          const sentence = /[.!?]$/.test(message) ? message : `${message}.`;
          this.successMessage.set(ticketId === null ? sentence : `${sentence} Your request number is #${ticketId}.`);
          this.loadTickets();
        },
        error: (error: unknown) => {
          const message =
            error instanceof AttachmentUploadError
              ? this.support.uploadErrorMessage(error.uploadError)
              : this.support.errorMessage(error, 'Your support request could not be submitted.');
          this.submitError.set(message);
          this.toast.showError(message);
        },
      });
  }

  /** Clear: empties the form and its messages. */
  protected reset(): void {
    if (this.submitting()) return;
    this.clearForm();
    this.clearOutcome();
  }

  private clearForm(): void {
    this.request.set(EMPTY_REQUEST);
    this.attachment.set(null);
    this.attachmentUploaded.set(false);
    this.attachmentErrors.set([]);
    this.submitted.set(false);
  }

  private clearOutcome(): void {
    this.submitError.set('');
    this.successMessage.set('');
  }

  /** A customer's recent order numbers (customer_orders/get, one row per product: each number once). */
  private loadOrderNumbers(): void {
    const customerId = this.auth.customerId();
    if (customerId === undefined) {
      this.ordersStatus.set('error');
      return;
    }
    this.ordersStatus.set('loading');
    this.orders
      .getCustomerOrders(customerId, ORDER_OPTIONS_LIMIT, 0)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ orders }) => {
          this.orderNumbers.set([...new Set(orders.map(({ id }) => id.trim()).filter(Boolean))]);
          this.ordersStatus.set('ready');
        },
        error: () => this.ordersStatus.set('error'),
      });
  }

  /** "2026-12-03T08:01:50.000Z" → "3 Dec 2026" ('' for a missing or invalid date). */
  private dateText(value: string): string {
    return value && !Number.isNaN(Date.parse(value)) ? formatDate(value, 'd MMM y', this.locale) : '';
  }

  private element(id: string): HTMLElement | null {
    return this.host.nativeElement.querySelector<HTMLElement>(`[id="${id}"]`);
  }

  /** Scrolls a section to the top once the screen shows what was just chosen. */
  private scrollToSection(id: string): void {
    afterNextRender(
      () => this.element(id)?.scrollIntoView?.({ behavior: this.scrollBehavior(), block: 'start' }),
      { injector: this.injector },
    );
  }

  private scrollBehavior(): ScrollBehavior {
    const reduced = this.document.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    return reduced ? 'auto' : 'smooth';
  }
}
