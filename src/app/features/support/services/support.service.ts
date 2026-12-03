import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map, throwError } from 'rxjs';
import { API_ENDPOINTS } from '@core/constants/api-endpoints';
import { ApiService } from '@core/services/api.service';
import { ProductCatalogService } from '@core/services/product-catalog.service';
import { S3FileUpload, S3ImageService, SUPPORT_ATTACHMENT_FOLDER } from '@core/services/s3-image.service';

// CHANGED (new): the Help & Support requests (api/support), for customer and seller logins.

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

const SUCCESS_STATUSES = ['SUCCESS', 'OK', '200', '201'];
const CREATED_MESSAGE = 'Your support request has been submitted.';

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
 * The tickets of one user, newest first. Rows of any other USER_ID (or without one) are left out, so a list that
 * is not filtered by the access token never shows someone else's request.
 */
function mapTicketsResponse(response: unknown, userId: number): SupportTicket[] {
  if (!isRecord(response)) throw new Error('The support API returned an invalid response.');
  assertSuccess(response, 'Your support requests could not be loaded.');
  const data = response['DATA'] ?? response['data'];
  if (data === null || data === undefined) return [];
  if (!Array.isArray(data)) throw new Error('The support API returned an invalid response.');

  const tickets: SupportTicket[] = [];
  const seen = new Set<number>();
  for (const row of data) {
    if (!isRecord(row)) continue;
    const id = readId(row['SUPPORT_ID']);
    if (id === null || seen.has(id) || readId(row['USER_ID']) !== userId) continue;
    seen.add(id);
    tickets.push({
      id,
      categoryName: readText(row, 'CATEGORY_NAME'),
      orderNumber: readText(row, 'ORDER_NUMBER'),
      subject: readText(row, 'SUBJECT'),
      description: readText(row, 'DESCRIPTION'),
      attachment: readText(row, 'ATTACHMENT'),
      status: readText(row, 'TICKET_STATUS'),
      createdAt: readText(row, 'CREATED_DATE'),
      updatedAt: readText(row, 'UPDATED_DATE'),
    });
  }
  const time = (ticket: SupportTicket): number => Date.parse(ticket.createdAt) || 0;
  return tickets.sort((a, b) => time(b) - time(a) || b.id - a.id);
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
