// CHANGED (new): the file exports of the Admin screens (Order Management, Return Request, Seller Verification) share
// this: the API's file (or its error) as a file ready to save. Moved out of OrderService, unchanged.

import { formatDate } from '@angular/common';
import { HttpErrorResponse, HttpResponse } from '@angular/common/http';
import { Observable, catchError, from, switchMap, throwError } from 'rxjs';
import { contentDispositionFileName, detectFileFormat, downloadableFile, withExtension } from './file-download';

/** An exported file, ready to save (saveFile): its content and the name it is saved as. */
export interface ExportedFile {
  file: Blob;
  fileName: string;
}

/** What an export's messages and default file name are. */
export interface ExportFileOptions {
  /** The API's name in an invalid-response message, e.g. "order export". */
  api: string;
  /** A FAILED envelope's message when it has none. */
  defaultError: string;
  emptyError: string;
  noFileError: string;
  /** The saved file's name without Content-Disposition: <fileNamePrefix>-<yyyy-MM-dd>.<extension>. */
  fileNamePrefix: string;
}

const SUCCESS_STATUSES = ['SUCCESS', 'OK', '200', '201'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A JSON answer's envelope: its message as the error when its status is not a success. */
function assertSuccessfulEnvelope(response: Record<string, unknown>, fallback: string): void {
  const status = response['status'] ?? response['STATUS'];
  const message = response['message'] ?? response['MESSAGE'];
  if (
    status !== undefined &&
    status !== true &&
    !(typeof status === 'string' && SUCCESS_STATUSES.includes(status.trim().toUpperCase()))
  ) {
    throw new Error(typeof message === 'string' && message.trim() ? message.trim() : fallback);
  }
}

/**
 * A failed file request's error with its body read as text. The body of a request made with responseType "blob" is
 * a Blob even when the API answered with its JSON envelope, so the API's message could not be found in it.
 */
async function withTextErrorBody(error: unknown): Promise<unknown> {
  if (!(error instanceof HttpErrorResponse) || !(error.error instanceof Blob)) return error;
  let text = '';
  try {
    text = await error.error.text();
  } catch {
    // Unreadable: the error is reported by its HTTP status.
  }
  return new HttpErrorResponse({
    error: text,
    headers: error.headers,
    status: error.status,
    statusText: error.statusText,
    url: error.url ?? undefined,
  });
}

/**
 * The file an export response holds: its format from the file itself or its Content-Type (see detectFileFormat), its
 * name from Content-Disposition, else <fileNamePrefix>-<yyyy-MM-dd>.<extension>. A JSON answer is not a file: a FAILED
 * envelope's message is the error, any other JSON (or a web page) is "no file".
 */
async function exportedFile(
  response: HttpResponse<Blob>,
  exportedOn: Date,
  options: ExportFileOptions,
): Promise<ExportedFile> {
  const body = response.body;
  if (!body || body.size === 0) throw new Error(options.emptyError);
  const mediaType = response.headers.get('Content-Type') ?? body.type;
  const format = await detectFileFormat(body, mediaType);
  if (!format) {
    let json: unknown = null;
    try {
      json = JSON.parse((await body.text()).replace(/^﻿/, ''));
    } catch {
      // Not JSON (e.g. a web page).
    }
    if (isRecord(json)) assertSuccessfulEnvelope(json, options.defaultError);
    throw new Error(options.noFileError);
  }
  const fileName = withExtension(
    contentDispositionFileName(response.headers.get('Content-Disposition')) ??
      `${options.fileNamePrefix}-${formatDate(exportedOn, 'yyyy-MM-dd', 'en-US')}`,
    format.extension,
  );
  return { file: await downloadableFile(body, format, mediaType), fileName };
}

/**
 * An export request (ApiService.getFile) as the file to save (see exportedFile). A failed request's Blob body is read
 * as text first, so exportErrorMessage finds the API's message.
 */
export function downloadExport(
  request: Observable<HttpResponse<Blob>>,
  options: ExportFileOptions,
  exportedOn = new Date(),
): Observable<ExportedFile> {
  return request.pipe(
    catchError((error: unknown) => from(withTextErrorBody(error)).pipe(switchMap((readable) => throwError(() => readable)))),
    switchMap((response) => from(exportedFile(response, exportedOn, options))),
  );
}

/** A readable message for a failed export: the API's message when it sends one, else `fallback` (with the HTTP status). */
export function exportErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof HttpErrorResponse) {
    const raw: unknown = error.error;
    let body: unknown = raw;
    if (typeof raw === 'string' && raw.trim()) {
      try {
        body = JSON.parse(raw);
      } catch {
        if (raw.trim().length <= 200 && !raw.includes('<')) return raw.trim();
      }
    }
    if (isRecord(body)) {
      for (const key of ['message', 'MESSAGE', 'error', 'ERROR']) {
        const message = body[key];
        if (typeof message === 'string' && message.trim()) return message.trim();
      }
    }
    return error.status ? `${fallback} (HTTP ${error.status})` : fallback;
  }
  return error instanceof Error && error.message ? error.message : fallback;
}
