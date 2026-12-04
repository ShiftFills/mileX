import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map, throwError } from 'rxjs';
import { API_ENDPOINTS } from '@core/constants/api-endpoints';
import { ApiService } from '@core/services/api.service';
import { ProductCatalogService } from '@core/services/product-catalog.service';
import { S3FileUpload, S3ImageService, SUPPORT_ATTACHMENT_FOLDER } from '@core/services/s3-image.service';

// CHANGED (new): the Help & Support requests (api/support), for customer and seller logins.
// CHANGED: also the Admin Help & Support screen: its paged listing, one ticket, and the ticket status update.

/** The body of POST support. */
export interface SupportRequestPayload {
  /** A category from all_category/get (the tickets come back with its CATEGORY_NAME). */
  CATEGORY_ID: number;
  ORDER_NUMBER: string | null;
  SUBJECT: string;
  DESCRIPTION: string;
  /** The S3 key of the uploaded file ("support/<file name>"), never a local path or blob URL. */
  ATTACHMENT: string | null;
}

/** A support request the API created: its message, and its SUPPORT_ID when the response sends one. */
export interface SupportRequestResult {
  message: string;
  ticketId: number | null;
}

export interface SupportCategoryOption {
  id: number;
  name: string;
}

/** One support ticket of the signed-in user (GET support). */
export interface SupportTicket {
  id: number;
  categoryName: string;
  orderNumber: string;
  subject: string;
  description: string;
  /** The attachment's S3 key ('' without one). */
  attachment: string;
  /** TICKET_STATUS as sent, e.g. "IN_PROGRESS". */
  status: string;
  createdAt: string;
  updatedAt: string;
}

/** One support ticket on the Admin Help & Support screen: a SupportTicket and who raised it. */
// CHANGED (new)
export interface AdminSupportTicket extends SupportTicket {
  /** USER_ID of the customer (or seller) who raised it; null when the row has none. */
  userId: number | null;
  /**
   * Their name when the row sends one (CUSTOMER_NAME, else FIRST_NAME + LAST_NAME, else USER_NAME), else ''. The
   * backend's sample response has none of these, so the screen then names the user by USER_ID.
   */
  customerName: string;
}

/** One page of the Admin listing (GET support with LIMIT and OFFSET). */
// CHANGED (new)
export interface AdminSupportTicketPage {
  /** The page's tickets in the API's order (each SUPPORT_ID once). */
  tickets: AdminSupportTicket[];
  /**
   * How many tickets the list holds: the response's TOTAL_RECORDS / total_records, or its COUNT when that is more
   * than the page holds; for a page shorter than LIMIT (the last one), OFFSET + its rows. Null when a full page comes
   * without a total, so more pages may follow.
   */
  total: number | null;
}

const SUCCESS_STATUSES = ['SUCCESS', 'OK', '200', '201'];
const CREATED_MESSAGE = 'Your support request has been submitted.';
// CHANGED (new): the Admin screen's GET support filters: -1 = every value.
const ALL_FILTER = -1;
/** The LIMIT of a one-ticket read, as the backend's example sends it. */
// CHANGED (new)
const TICKET_DETAIL_LIMIT = 10;
// CHANGED (new)
const STATUS_UPDATED_MESSAGE = 'The ticket status has been updated.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readText(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

/** A positive whole number, else null. */
function readId(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function responseMessage(response: Record<string, unknown>): string {
  const message = response['MESSAGE'] ?? response['message'];
  return typeof message === 'string' ? message.trim() : '';
}

/** Throws the API's message when the envelope reports a failure (STATUS other than SUCCESS, or success false). */
function assertSuccess(response: Record<string, unknown>, fallback: string): void {
  const status = response['STATUS'] ?? response['status'];
  const failedStatus =
    status !== undefined && status !== null && status !== true &&
    !SUCCESS_STATUSES.includes(String(status).trim().toUpperCase());
  if (failedStatus || response['success'] === false || response['SUCCESS'] === false) {
    throw new Error(responseMessage(response) || fallback);
  }
}

/** The SUPPORT_ID of the created request, when DATA (a record or a one-row list) or the envelope sends one. */
function createdTicketId(response: Record<string, unknown>): number | null {
  const data = response['DATA'] ?? response['data'];
  const record = Array.isArray(data) ? data[0] : data;
  return (isRecord(record) ? readId(record['SUPPORT_ID']) : null) ?? readId(response['SUPPORT_ID']);
}

function mapCreateResponse(response: unknown): SupportRequestResult {
  // A 2xx answer without a JSON envelope counts as created; only a body that reports a failure fails.
  if (!isRecord(response)) return { message: CREATED_MESSAGE, ticketId: null };
  assertSuccess(response, 'Your support request could not be submitted.');
  return { message: responseMessage(response) || CREATED_MESSAGE, ticketId: createdTicketId(response) };
}

/**
 * The ticket rows of a GET support response: DATA's records (none for a null DATA). Throws the API's message when the
 * envelope reports a failure (`fallback` without one), and on a response that is not the envelope.
 */
// CHANGED: shared by the user's tickets (mapTicketsResponse) and the Admin screen (mapAdminTicketPage, mapAdminTicket).
function ticketRows(response: unknown, fallback: string): Record<string, unknown>[] {
  if (!isRecord(response)) throw new Error('The support API returned an invalid response.');
  assertSuccess(response, fallback);
  const data = response['DATA'] ?? response['data'];
  if (data === null || data === undefined) return [];
  if (!Array.isArray(data)) throw new Error('The support API returned an invalid response.');
  return data.filter(isRecord);
}

// CHANGED: the row's fields, as the user's tickets had them (shared with the Admin listing).
function mapTicket(row: Record<string, unknown>, id: number): SupportTicket {
  return {
    id,
    categoryName: readText(row, 'CATEGORY_NAME'),
    orderNumber: readText(row, 'ORDER_NUMBER'),
    subject: readText(row, 'SUBJECT'),
    description: readText(row, 'DESCRIPTION'),
    attachment: readText(row, 'ATTACHMENT'),
    status: readText(row, 'TICKET_STATUS'),
    createdAt: readText(row, 'CREATED_DATE'),
    updatedAt: readText(row, 'UPDATED_DATE'),
  };
}

/** Newest first (by CREATED_DATE, then the higher SUPPORT_ID); tickets without a date go last. */
function newestFirst(tickets: SupportTicket[]): SupportTicket[] {
  const time = (ticket: SupportTicket): number => Date.parse(ticket.createdAt) || 0;
  return tickets.sort((a, b) => time(b) - time(a) || b.id - a.id);
}

/**
 * The tickets of one user, newest first. Rows of any other USER_ID (or without one) are left out, so a list that
 * is not filtered by the access token never shows someone else's request.
 */
function mapTicketsResponse(response: unknown, userId: number): SupportTicket[] {
  const tickets: SupportTicket[] = [];
  const seen = new Set<number>();
  for (const row of ticketRows(response, 'Your support requests could not be loaded.')) {
    const id = readId(row['SUPPORT_ID']);
    if (id === null || seen.has(id) || readId(row['USER_ID']) !== userId) continue;
    seen.add(id);
    tickets.push(mapTicket(row, id));
  }
  return newestFirst(tickets);
}

/** The name a ticket row gives for its user: CUSTOMER_NAME, else FIRST_NAME + LAST_NAME, else USER_NAME ('' if none). */
// CHANGED (new)
function ticketCustomerName(row: Record<string, unknown>): string {
  const fullName = [readText(row, 'FIRST_NAME'), readText(row, 'LAST_NAME')].filter(Boolean).join(' ');
  return readText(row, 'CUSTOMER_NAME') || fullName || readText(row, 'USER_NAME');
}

/** Every ticket of the rows (each SUPPORT_ID once), in the API's order, with who raised it. */
// CHANGED (new): the Admin screen (no USER_ID filter).
// CHANGED: the API's order (it pages the list, so a page is not sorted again here).
function adminTickets(rows: Record<string, unknown>[]): AdminSupportTicket[] {
  const tickets: AdminSupportTicket[] = [];
  const seen = new Set<number>();
  for (const row of rows) {
    const id = readId(row['SUPPORT_ID']);
    if (id === null || seen.has(id)) continue;
    seen.add(id);
    tickets.push({ ...mapTicket(row, id), userId: readId(row['USER_ID']), customerName: ticketCustomerName(row) });
  }
  return tickets;
}

/** A whole number of 0 or more, else null. */
// CHANGED (new)
function readCount(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const count = Number(value);
  return Number.isSafeInteger(count) && count >= 0 ? count : null;
}

/** See AdminSupportTicketPage.total. `rowCount`: the DATA rows of the page (LIMIT counts those). */
// CHANGED (new)
function pageTotal(response: Record<string, unknown>, rowCount: number, limit: number, offset: number): number | null {
  const shown = offset + rowCount;
  const total = readCount(response['TOTAL_RECORDS'] ?? response['total_records']);
  if (total !== null) return Math.max(total, shown);
  // COUNT may be the page's row count, so it is a total only when it is more than the page holds.
  const count = readCount(response['COUNT'] ?? response['count']);
  if (count !== null && count > rowCount) return Math.max(count, shown);
  return rowCount < limit ? shown : null;
}

// CHANGED (new): the Admin listing's page.
function mapAdminTicketPage(response: unknown, limit: number, offset: number): AdminSupportTicketPage {
  const rows = ticketRows(response, 'Support tickets could not be loaded.');
  return { tickets: adminTickets(rows), total: pageTotal(response as Record<string, unknown>, rows.length, limit, offset) };
}

/** The ticket of `supportId` in a GET support response (the response may hold others: only that one is read). */
// CHANGED (new)
function mapAdminTicket(response: unknown, supportId: number): AdminSupportTicket {
  const ticket = adminTickets(ticketRows(response, 'The support ticket could not be loaded.')).find(
    (item) => item.id === supportId,
  );
  if (!ticket) throw new Error(`Support ticket #${supportId} was not found.`);
  return ticket;
}

/** The message of a PUT support/status answer; a 2xx answer without an envelope counts as updated. */
// CHANGED (new)
function mapStatusResponse(response: unknown): string {
  if (!isRecord(response)) return STATUS_UPDATED_MESSAGE;
  assertSuccess(response, 'The ticket status could not be updated.');
  return responseMessage(response) || STATUS_UPDATED_MESSAGE;
}

/**
 * GET support's query, in the backend's order: one ticket (`supportId`) or all (-1), every category, order number and
 * status (-1), and the page (LIMIT, OFFSET).
 */
// CHANGED (new)
function adminQuery(supportId: number, limit: number, offset: number): Record<string, number> {
  return {
    SUPPORT_ID: supportId,
    CATEGORY_ID: ALL_FILTER,
    ORDER_NUMBER: ALL_FILTER,
    TICKET_STATUS: ALL_FILTER,
    LIMIT: limit,
    OFFSET: offset,
  };
}

/** Why a payload cannot be sent, or '' when it can. */
function payloadProblem(payload: SupportRequestPayload): string {
  if (readId(payload.CATEGORY_ID) === null) return 'Choose a category.';
  if (!payload.SUBJECT.trim()) return 'Enter a subject.';
  if (!payload.DESCRIPTION.trim()) return 'Describe your issue.';
  return '';
}

/**
 * Help & Support requests: the categories (the product categories of all_category/get, the IDs the support API
 * stores), POST support, the signed-in user's tickets (GET support), and the attachment uploads (the existing S3
 * upload, to the "support" folder).
 */
@Injectable({ providedIn: 'root' })
export class SupportService {
  private readonly api = inject(ApiService);
  private readonly catalog = inject(ProductCatalogService);
  private readonly s3Images = inject(S3ImageService);

  /** The request form's categories: the cached all_category/get list (the same one the storefront menus use). */
  loadCategories(): Observable<SupportCategoryOption[]> {
    return this.catalog.loadCategories().pipe(
      map((options) =>
        options.flatMap((option) => {
          const id = readId(option.id);
          return id === null ? [] : [{ id, name: option.label }];
        }),
      ),
    );
  }

  /** One form's attachment uploads: each file is uploaded once, and a retry reuses its key. */
  attachmentUploads(): S3FileUpload {
    return new S3FileUpload(this.s3Images, SUPPORT_ATTACHMENT_FOLDER);
  }

  /** POST support; the access token identifies the user. */
  createRequest(payload: SupportRequestPayload): Observable<SupportRequestResult> {
    const problem = payloadProblem(payload);
    if (problem) return throwError(() => new RangeError(problem));
    const body: SupportRequestPayload = {
      CATEGORY_ID: payload.CATEGORY_ID,
      ORDER_NUMBER: payload.ORDER_NUMBER?.trim() || null,
      SUBJECT: payload.SUBJECT.trim(),
      DESCRIPTION: payload.DESCRIPTION.trim(),
      ATTACHMENT: payload.ATTACHMENT?.trim() || null,
    };
    return this.api.post<unknown>(API_ENDPOINTS.support.insert, body).pipe(map(mapCreateResponse));
  }

  /** The signed-in user's tickets (GET support), newest first; `userId` is the access token's USER_ID. */
  loadTickets(userId: number): Observable<SupportTicket[]> {
    if (readId(userId) === null) return throwError(() => new RangeError('User ID must be a positive safe integer.'));
    return this.api.get<unknown>(API_ENDPOINTS.support.get).pipe(map((response) => mapTicketsResponse(response, userId)));
  }

  /**
   * One page of the Admin Help & Support listing: GET support with every ticket, category, order number and status
   * (-1) and LIMIT / OFFSET, in the API's order.
   */
  // CHANGED (new): replaces loadAllTickets (one unpaged GET support).
  loadTicketPage(limit: number, offset: number): Observable<AdminSupportTicketPage> {
    if (readId(limit) === null || readCount(offset) === null) {
      return throwError(() => new RangeError('LIMIT must be positive and OFFSET 0 or more.'));
    }
    return this.api
      .get<unknown>(API_ENDPOINTS.support.get, adminQuery(ALL_FILTER, limit, offset))
      .pipe(map((response) => mapAdminTicketPage(response, limit, offset)));
  }

  /** One ticket, for the Admin's View: the same GET support with its SUPPORT_ID. */
  // CHANGED (new)
  loadTicket(supportId: number): Observable<AdminSupportTicket> {
    if (readId(supportId) === null) return throwError(() => new RangeError('SUPPORT_ID must be a positive safe integer.'));
    return this.api
      .get<unknown>(API_ENDPOINTS.support.get, adminQuery(supportId, TICKET_DETAIL_LIMIT, 0))
      .pipe(map((response) => mapAdminTicket(response, supportId)));
  }

  /** PUT support/status `{ SUPPORT_ID, TICKET_STATUS }`: the Admin sets a ticket's status. Emits the API's message. */
  // CHANGED (new)
  updateTicketStatus(supportId: number, status: string): Observable<string> {
    const ticketStatus = status.trim();
    if (readId(supportId) === null) return throwError(() => new RangeError('SUPPORT_ID must be a positive safe integer.'));
    if (!ticketStatus) return throwError(() => new RangeError('Choose a status.'));
    return this.api
      .put<unknown>(API_ENDPOINTS.support.status, { SUPPORT_ID: supportId, TICKET_STATUS: ticketStatus })
      .pipe(map(mapStatusResponse));
  }

  uploadErrorMessage(error: unknown): string {
    return this.s3Images.uploadErrorMessage(error, 'The attachment');
  }

  /** A readable message for a failed support request (the API's message when it sends one). */
  errorMessage(error: unknown, fallback: string): string {
    if (error instanceof HttpErrorResponse) {
      const body: unknown = error.error;
      if (isRecord(body)) {
        const message = responseMessage(body);
        if (message) return message;
      }
      if (error.status === 404) return `${fallback} The support service is not available yet.`;
      return error.status
        ? `${fallback.replace(/\.$/, '')} (HTTP ${error.status}).`
        : `${fallback} Check your connection and try again.`;
    }
    return error instanceof Error && error.message ? error.message : fallback;
  }
}
