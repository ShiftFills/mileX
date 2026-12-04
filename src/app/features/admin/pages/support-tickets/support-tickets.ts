import { formatDate } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  LOCALE_ID,
  TemplateRef,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription, finalize } from 'rxjs';
import { S3ImageService, isS3ImageKey } from '@core/services/s3-image.service';
import { ToastService } from '@core/services/toast.service';
import { Badge, BadgeTone } from '@shared/components/badge/badge';
import { Button } from '@shared/components/button/button';
import { Card } from '@shared/components/card/card';
import { Dialog } from '@shared/components/dialog/dialog';
import { LoadingSpinner } from '@shared/components/loading-spinner/loading-spinner';
import { PageHeading } from '@shared/components/page-heading/page-heading';
import { Pagination } from '@shared/components/pagination/pagination';
import { Select } from '@shared/components/select/select';
import { Table, TableCellContext, TableColumn } from '@shared/components/table/table';
import { eventValue } from '@shared/utils/form-events';
import { AdminSupportTicket, SupportService } from '@features/support/services/support.service';
import { TICKET_STATUSES, ticketStatusLabel, ticketTone } from '@features/support/utils/ticket-status';

// CHANGED (new): the Admin Help & Support screen: the support requests customers raise from Help & Support.
// CHANGED: paged by the API (LIMIT / OFFSET), View reads the ticket by its SUPPORT_ID, and the Admin can change a
// ticket's status (PUT support/status). The in-browser search is gone: it would only search the page on screen.

type LoadStatus = 'loading' | 'success' | 'error';

/** One table row (also the open ticket's view). */
interface TicketRow {
  id: number;
  ticket: AdminSupportTicket;
  customer: string;
  subject: string;
  category: string;
  created: string;
  statusLabel: string;
  tone: BadgeTone;
}

/** One label / value line of the ticket dialog ('—' when the ticket does not have it). */
interface DetailField {
  label: string;
  value: string;
}

/** The open ticket, read by its SUPPORT_ID. */
// CHANGED (new)
type DetailView =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; row: TicketRow };

/** One option of the status picker. */
// CHANGED (new)
interface StatusOption {
  value: string;
  label: string;
}

/** The open ticket's attachment: none, a stored file whose link is loading / ready / failed, or a value not in S3. */
type AttachmentView =
  | { status: 'none' }
  | { status: 'unavailable'; name: string }
  | { status: 'loading'; name: string }
  | { status: 'ready'; name: string; url: string; isImage: boolean }
  | { status: 'error'; name: string };

/** LIMIT of the listing (OFFSET = (page - 1) × LIMIT). */
const PAGE_SIZE = 10;
const DATE_FORMAT = 'dd MMM y';
const IMAGE_FILE = /\.(png|jpe?g|webp|gif)$/i;

/** "support/3f9c…e1.pdf" → "3f9c…e1.pdf". */
function fileName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

/** Who raised a ticket: their name when the API sends one, else their USER_ID. */
function customerLabel(ticket: AdminSupportTicket): string {
  return ticket.customerName || (ticket.userId !== null ? `User #${ticket.userId}` : '—');
}

/**
 * Admin Help & Support: the support tickets, a page at a time (GET support with LIMIT 10 and its OFFSET, every filter
 * -1), in the API's order. View reads the ticket again by its SUPPORT_ID and shows its details: who raised it, its
 * category, order, date and status, the issue description and the attachment (its signed S3 link, an image shown as a
 * preview). There the Admin can change the status (PUT support/status); the page is then read again.
 */
@Component({
  selector: 'app-admin-support-tickets',
  imports: [Badge, Button, Card, Dialog, LoadingSpinner, PageHeading, Pagination, Select, Table],
  templateUrl: './support-tickets.html',
  styleUrl: './support-tickets.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SupportTickets {
  private readonly support = inject(SupportService);
  private readonly s3Images = inject(S3ImageService);
  private readonly toast = inject(ToastService);
  private readonly locale = inject(LOCALE_ID);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);

  protected readonly pageSize = PAGE_SIZE;

  // ---- The list (CHANGED: one API page at a time) ----
  protected readonly page = signal(1);
  protected readonly tickets = signal<readonly AdminSupportTicket[]>([]);
  /** How many tickets there are (see AdminSupportTicketPage.total); null while the response has not told. */
  protected readonly total = signal<number | null>(null);
  /** The last page, once a page after it came back empty (for a list whose total is not known). */
  private readonly lastPage = signal<number | null>(null);
  protected readonly loadStatus = signal<LoadStatus>('loading');
  protected readonly loadError = signal('');
  private loadRequest?: Subscription;

  protected readonly rows = computed<readonly TicketRow[]>(() => this.tickets().map((ticket) => this.toRow(ticket)));
  /** Whether a page may follow, while the total is not known (a full page came without one). */
  protected readonly hasNextPage = computed(() => {
    const last = this.lastPage();
    return last === null || this.page() < last;
  });

  private readonly idCell = viewChild<TemplateRef<TableCellContext<TicketRow>>>('idCell');
  private readonly subjectCell = viewChild<TemplateRef<TableCellContext<TicketRow>>>('subjectCell');
  private readonly statusCell = viewChild<TemplateRef<TableCellContext<TicketRow>>>('statusCell');
  private readonly actionCell = viewChild<TemplateRef<TableCellContext<TicketRow>>>('actionCell');

  protected readonly tableColumns = computed<readonly TableColumn<TicketRow>[]>(() => [
    { key: 'id', label: 'Ticket ID', width: '10%', cellTemplate: this.idCell() },
    { key: 'customer', label: 'Customer Name', width: '17%' },
    { key: 'subject', label: 'Subject', width: '27%', emphasized: true, cellTemplate: this.subjectCell() },
    { key: 'category', label: 'Category', width: '13%' },
    { key: 'created', label: 'Created Date', width: '12%' },
    { key: 'status', label: 'Status', width: '12%', align: 'center', cellTemplate: this.statusCell() },
    { key: 'actions', label: 'Action', width: '9%', align: 'center', cellTemplate: this.actionCell() },
  ]);

  // ---- The ticket dialog ----
  /** The row View was clicked on (the dialog's heading while the ticket loads). */
  protected readonly activeRow = signal<TicketRow | null>(null);
  // CHANGED (new): the ticket as GET support returns it for its SUPPORT_ID.
  protected readonly detail = signal<DetailView>({ status: 'loading' });
  private detailRequest?: Subscription;
  /** The ticket shown: the one read by its ID, else (while it loads or failed) the row's. */
  protected readonly shownRow = computed(() => {
    const view = this.detail();
    return view.status === 'ready' ? view.row : this.activeRow();
  });
  // CHANGED: no Last Updated (the backend changes it with the status); Ticket ID and Subject are the heading.
  protected readonly detailFields = computed<readonly DetailField[]>(() => {
    const view = this.detail();
    if (view.status !== 'ready') return [];
    const { row } = view;
    return [
      { label: 'Customer Name', value: row.customer },
      { label: 'Category', value: row.category },
      { label: 'Order Number', value: row.ticket.orderNumber || '—' },
      { label: 'Created Date', value: row.created },
    ];
  });
  protected readonly attachment = signal<AttachmentView>({ status: 'none' });
  private attachmentRequest?: Subscription;
  private dialogOpener: HTMLElement | null = null;
  private readonly ticketDialog = viewChild<ElementRef<HTMLElement>>('ticketDialog');

  // ---- Status update (CHANGED (new)) ----
  /** The status picked ('' before the ticket loads). */
  protected readonly statusChoice = signal('');
  protected readonly updating = signal(false);
  protected readonly updateError = signal('');
  /** Open, In Progress and Resolved; a ticket's other current status (e.g. one the backend adds) is listed first. */
  protected readonly statusOptions = computed<readonly StatusOption[]>(() => {
    const view = this.detail();
    const current = view.status === 'ready' ? view.row.ticket.status : '';
    const values = current && !TICKET_STATUSES.includes(current) ? [current, ...TICKET_STATUSES] : TICKET_STATUSES;
    return values.map((value) => ({ value, label: ticketStatusLabel(value) }));
  });
  /** Update Status is offered for a loaded ticket and a status other than its current one. */
  protected readonly canUpdate = computed(() => {
    const view = this.detail();
    const choice = this.statusChoice();
    return view.status === 'ready' && !!choice && choice !== view.row.ticket.status && !this.updating();
  });

  constructor() {
    this.loadPage();
    this.destroyRef.onDestroy(() => {
      this.detailRequest?.unsubscribe();
      this.attachmentRequest?.unsubscribe();
    });
  }

  // ---- The list ----

  /** Try again (after an error). */
  protected retryPage(): void {
    this.loadPage();
  }

  /** Another page: OFFSET = (page - 1) × LIMIT. */
  // CHANGED (new)
  protected setPage(page: number): void {
    if (page === this.page() || page < 1) return;
    this.page.set(page);
    this.loadPage();
  }

  /**
   * GET support for the current page. A quiet read (after a status update) keeps the table on screen while it loads,
   * and keeps it when the read fails. A page after page 1 that comes back empty is past the end: the page before it
   * is the last one, and it is shown again.
   */
  // CHANGED: one API page (it was every ticket at once).
  private loadPage(quiet = false): void {
    this.loadRequest?.unsubscribe();
    const page = this.page();
    const offset = (page - 1) * PAGE_SIZE;
    if (!quiet) {
      this.loadStatus.set('loading');
      this.loadError.set('');
    }
    this.loadRequest = this.support
      .loadTicketPage(PAGE_SIZE, offset)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ tickets, total }) => {
          if (!tickets.length && page > 1) {
            this.lastPage.set(page - 1);
            this.page.set(page - 1);
            this.loadPage(quiet);
            return;
          }
          this.tickets.set(tickets);
          this.total.set(total ?? (this.lastPage() === page ? offset + tickets.length : null));
          this.loadStatus.set('success');
        },
        error: (error: unknown) => {
          const message = this.support.errorMessage(error, 'Support tickets could not be loaded.');
          this.toast.showError(message);
          if (quiet && this.loadStatus() === 'success') return;
          this.tickets.set([]);
          this.total.set(null);
          this.loadError.set(message);
          this.loadStatus.set('error');
        },
      });
  }

  // ---- Ticket dialog ----

  /** View: the ticket read by its SUPPORT_ID, then its attachment's link (the signed S3 URL). */
  // CHANGED: the ticket is read from the API (it was the row's data).
  protected openTicket(row: TicketRow, opener?: EventTarget | null): void {
    this.dialogOpener = opener instanceof HTMLElement ? opener : null;
    this.activeRow.set(row);
    this.loadDetail(row.id);
    afterNextRender(() => this.ticketDialog()?.nativeElement.focus(), { injector: this.injector });
  }

  /** Close (not while a status update is being sent). */
  protected closeTicket(): void {
    if (this.updating()) return;
    this.detailRequest?.unsubscribe();
    this.attachmentRequest?.unsubscribe();
    this.activeRow.set(null);
    this.detail.set({ status: 'loading' });
    this.attachment.set({ status: 'none' });
    this.statusChoice.set('');
    this.updateError.set('');
    const opener = this.dialogOpener;
    this.dialogOpener = null;
    if (opener?.isConnected) opener.focus();
  }

  // CHANGED (new)
  protected retryDetail(): void {
    const row = this.activeRow();
    if (row) this.loadDetail(row.id);
  }

  protected retryAttachment(): void {
    const view = this.detail();
    if (view.status === 'ready') this.loadAttachment(view.row.ticket.attachment, true);
  }

  /** The preview image could not be shown: the attachment stays available as a link. */
  protected previewFailed(): void {
    const view = this.attachment();
    if (view.status === 'ready') this.attachment.set({ ...view, isImage: false });
  }

  // CHANGED (new)
  protected setStatusChoice(event: Event): void {
    this.statusChoice.set(eventValue(event) ?? '');
    this.updateError.set('');
  }

  /**
   * Update Status: PUT support/status with the ticket's SUPPORT_ID and the status picked, one update at a time. On
   * success: a toast, the dialog and the row show the new status at once, and the page is read again. On failure the
   * dialog stays open with the reason.
   */
  // CHANGED (new)
  protected updateStatus(): void {
    const view = this.detail();
    if (view.status !== 'ready' || !this.canUpdate()) return;
    const { ticket } = view.row;
    const status = this.statusChoice();
    this.updating.set(true);
    this.updateError.set('');
    this.support
      .updateTicketStatus(ticket.id, status)
      .pipe(
        finalize(() => this.updating.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (message) => {
          this.detail.set({ status: 'ready', row: this.toRow({ ...ticket, status }) });
          this.tickets.update((tickets) => tickets.map((item) => (item.id === ticket.id ? { ...item, status } : item)));
          this.toast.showSuccess(message);
          this.loadPage(true);
        },
        error: (error: unknown) => {
          const message = this.support.errorMessage(error, 'The ticket status could not be updated.');
          this.updateError.set(message);
          this.toast.showError(message);
        },
      });
  }

  // CHANGED (new)
  private loadDetail(supportId: number): void {
    this.detailRequest?.unsubscribe();
    this.attachmentRequest?.unsubscribe();
    this.detail.set({ status: 'loading' });
    this.attachment.set({ status: 'none' });
    this.statusChoice.set('');
    this.updateError.set('');
    this.detailRequest = this.support
      .loadTicket(supportId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (ticket) => {
          this.detail.set({ status: 'ready', row: this.toRow(ticket) });
          this.statusChoice.set(ticket.status);
          this.loadAttachment(ticket.attachment);
        },
        error: (error: unknown) =>
          this.detail.set({
            status: 'error',
            message: this.support.errorMessage(error, 'The support ticket could not be loaded.'),
          }),
      });
  }

  private loadAttachment(value: string, refresh = false): void {
    this.attachmentRequest?.unsubscribe();
    const key = value.trim();
    if (!key) {
      this.attachment.set({ status: 'none' });
      return;
    }
    const name = fileName(key);
    // E.g. a path from before the S3 uploads ("uploads/support/…"): there is no file to link to.
    if (!isS3ImageKey(key)) {
      this.attachment.set({ status: 'unavailable', name });
      return;
    }
    this.attachment.set({ status: 'loading', name });
    this.attachmentRequest = this.s3Images
      .imageUrl(key, { refresh })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (url) => this.attachment.set({ status: 'ready', name, url, isImage: IMAGE_FILE.test(name) }),
        error: () => this.attachment.set({ status: 'error', name }),
      });
  }

  // ---- Helpers ----

  private toRow(ticket: AdminSupportTicket): TicketRow {
    return {
      id: ticket.id,
      ticket,
      customer: customerLabel(ticket),
      subject: ticket.subject || 'Support request',
      category: ticket.categoryName || '—',
      created: this.formatDate(ticket.createdAt),
      statusLabel: ticketStatusLabel(ticket.status),
      tone: ticketTone(ticket.status),
    };
  }

  /** "2026-12-03T08:01:50.000Z" → "03 Dec 2026" ('—' without a date; an unreadable one as sent). */
  private formatDate(value: string): string {
    if (!value) return '—';
    if (Number.isNaN(Date.parse(value))) return value;
    return formatDate(value, DATE_FORMAT, this.locale);
  }
}
