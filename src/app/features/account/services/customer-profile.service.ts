import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, catchError, map, of, switchMap, throwError } from 'rxjs';
import { API_ENDPOINTS } from '@core/constants/api-endpoints';
import { ApiService } from '@core/services/api.service';
import { AuthService } from '@core/services/auth.service';

// CHANGED (new): the data of My Account → Profile.
//
// Read: GET customer_registration/get?CUSTOMER_ID=<signed-in customer>&LIMIT=10&OFFSET=0. CUSTOMER_ID is the access
// token's CUSTOMER_ID claim (AuthService.customerId: customer sessions only, never the USER_ID); -1 (every customer) is
// never sent. Only the signed-in customer's own row is shown, and only the fields below are kept: nothing else the API
// sends (e.g. USER_PASSWORD) reaches the screen.
//
// Save: PUT customer_registration/update with the whole record. Its body includes USER_PASSWORD and CONFIRM_PASSWORD,
// and the app never has the stored password (the API only has its hash, which must never be sent back), so the
// customer enters the password with every save: their current one keeps it, a new one changes it. It is never empty.

/** The signed-in customer's profile as the Profile screen shows it. Empty text: not known. */
export interface CustomerProfile {
  customerId: number;
  userId: number;
  userName: string;
  firstName: string;
  lastName: string;
  email: string;
  mobileNumber: string;
  /** USER_TYPE of the session, e.g. "CUSTOMER". */
  accountType: string;
}

/** The fields Edit Profile changes (the username is not changed). */
export type CustomerProfileChanges = Pick<CustomerProfile, 'firstName' | 'lastName' | 'email' | 'mobileNumber'>;
export type CustomerProfileField = keyof CustomerProfileChanges;

/** The password the profile is saved with, typed twice (as on Register). */
export interface CustomerPasswordEntry {
  password: string;
  confirmPassword: string;
}
export type CustomerPasswordField = keyof CustomerPasswordEntry;

/** PUT customer_registration/update. */
export interface CustomerProfileUpdatePayload {
  CUSTOMER_ID: number;
  FIRST_NAME: string;
  LAST_NAME: string;
  EMAIL: string;
  MOBILE_NUMBER: string;
  USER_ID: number;
  USER_NAME: string;
  USER_PASSWORD: string;
  CONFIRM_PASSWORD: string;
  UPDATED_BY: number;
}

/**
 * A saved profile: the API's message, and the profile as GET customer_registration/get reads it after the save (null
 * when that read failed: the save itself succeeded).
 */
export interface CustomerProfileSaveResult {
  message: string;
  profile: CustomerProfile | null;
}

/** The profile cannot be read or saved for this session: there is no customer to do it for, so retrying cannot help. */
export class CustomerAccountError extends Error {}

const NO_CUSTOMER_ACCOUNT = 'We couldn\'t identify your customer account. Please sign out and sign in again.';
const PROFILE_LOAD_FAILED = 'Your profile could not be loaded.';
const PROFILE_SAVE_FAILED = 'Your profile could not be updated.';
const PROFILE_SAVED = 'Your profile has been updated.';
const PAGE = { LIMIT: 10, OFFSET: 0 } as const;
const SUCCESS_VALUES = ['SUCCESS', 'OK', '200', '201', 'TRUE', '1'];
/** Register's password length. */
const MIN_PASSWORD_LENGTH = 8;

/** The same email check as Register. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The same mobile number check as Register: digits with + ( ) - and spaces, 7 to 15 digits. */
function isValidMobile(value: string): boolean {
  const digits = value.replace(/\D/g, '');
  return /^[+()\d\s-]+$/.test(value) && digits.length >= 7 && digits.length <= 15;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function positiveId(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function isSuccessful(value: unknown): boolean {
  return (
    value === true ||
    value === 1 ||
    value === 200 ||
    value === 201 ||
    (typeof value === 'string' && SUCCESS_VALUES.includes(value.trim().toUpperCase()))
  );
}

/** Checks the `status` / `success` envelope; throws the API's message (or `fallback`) when it reports a failure. */
function assertSuccess(response: Record<string, unknown>, fallback: string): void {
  const status = response['status'] ?? response['STATUS'];
  const success = response['success'] ?? response['SUCCESS'];
  if ((status !== undefined && !isSuccessful(status)) || (success !== undefined && !isSuccessful(success))) {
    throw new Error(text(response, 'message') || text(response, 'MESSAGE') || fallback);
  }
}

/**
 * customer_registration/get's answer `{ status, message, data }` as the signed-in customer's profile: the row whose
 * CUSTOMER_ID is theirs (null when there is none). A row whose USER_ID is not the session's is refused.
 */
function mapProfileResponse(
  response: unknown,
  customerId: number,
  userId: number,
  accountType: string,
): CustomerProfile | null {
  if (!isRecord(response)) throw new Error('The profile API returned an invalid response.');
  assertSuccess(response, PROFILE_LOAD_FAILED);
  const data = response['data'] ?? response['DATA'];
  if (data === null || data === undefined) return null;
  if (!Array.isArray(data) && !isRecord(data)) throw new Error('The profile API returned an invalid profile.');

  const row = (Array.isArray(data) ? data : [data])
    .filter(isRecord)
    .find((record) => positiveId(record['CUSTOMER_ID']) === customerId);
  if (!row) return null;
  const rowUserId = positiveId(row['USER_ID']);
  if (rowUserId !== null && rowUserId !== userId) {
    throw new Error('The profile details returned do not belong to your account.');
  }
  // Only these fields are taken from the row.
  return {
    customerId,
    userId,
    userName: text(row, 'USER_NAME'),
    firstName: text(row, 'FIRST_NAME'),
    lastName: text(row, 'LAST_NAME'),
    email: text(row, 'EMAIL'),
    mobileNumber: text(row, 'MOBILE_NUMBER'),
    accountType,
  };
}

/** customer_registration/update's answer: its message, or an error when it reports a failure. */
function mapUpdateResponse(response: unknown): string {
  if (response === null || response === undefined) return PROFILE_SAVED;
  if (typeof response === 'string') {
    const body = response.trim();
    if (!body || SUCCESS_VALUES.includes(body.toUpperCase())) return PROFILE_SAVED;
    throw new Error(body);
  }
  if (!isRecord(response)) throw new Error('The profile API returned an invalid response.');
  assertSuccess(response, PROFILE_SAVE_FAILED);
  return text(response, 'message') || text(response, 'MESSAGE') || PROFILE_SAVED;
}

/** The changes as they are saved: trimmed, with single spaces in the names. */
export function normalizeProfileChanges(changes: CustomerProfileChanges): CustomerProfileChanges {
  return {
    firstName: changes.firstName.trim().replace(/\s+/g, ' '),
    lastName: changes.lastName.trim().replace(/\s+/g, ' '),
    email: changes.email.trim(),
    mobileNumber: changes.mobileNumber.trim(),
  };
}

/** Each invalid field's message, with Register's rules (all four fields are required). */
export function profileFieldErrors(changes: CustomerProfileChanges): Partial<Record<CustomerProfileField, string>> {
  const { firstName, lastName, email, mobileNumber } = normalizeProfileChanges(changes);
  const errors: Partial<Record<CustomerProfileField, string>> = {};
  if (!firstName) errors.firstName = 'First name is required.';
  if (!lastName) errors.lastName = 'Last name is required.';
  if (!email) errors.email = 'Email is required.';
  else if (!EMAIL_PATTERN.test(email)) errors.email = 'Enter a valid email address.';
  if (!mobileNumber) errors.mobileNumber = 'Mobile number is required.';
  else if (!isValidMobile(mobileNumber)) errors.mobileNumber = 'Enter a valid mobile number.';
  return errors;
}

/** Register's password rules: required, at least 8 characters, typed the same twice. Passwords are not trimmed. */
export function passwordFieldErrors(entry: CustomerPasswordEntry): Partial<Record<CustomerPasswordField, string>> {
  const errors: Partial<Record<CustomerPasswordField, string>> = {};
  if (!entry.password) errors.password = 'Password is required.';
  else if (entry.password.length < MIN_PASSWORD_LENGTH) {
    errors.password = `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  if (!entry.confirmPassword) errors.confirmPassword = 'Confirm your password.';
  else if (entry.password !== entry.confirmPassword) errors.confirmPassword = 'Passwords do not match.';
  return errors;
}

@Injectable({ providedIn: 'root' })
export class CustomerProfileService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);

  /**
   * The signed-in customer's profile: GET customer_registration/get?CUSTOMER_ID=<theirs>&LIMIT=10&OFFSET=0. Null when
   * the API has no profile for them. Without a customer session (no CUSTOMER_ID or USER_ID claim) nothing is sent and
   * it fails with a CustomerAccountError.
   */
  load(): Observable<CustomerProfile | null> {
    const ids = this.sessionIds();
    if (ids instanceof Error) return throwError(() => ids);
    const accountType = this.auth.userType() ?? 'CUSTOMER';
    return this.api
      .get<unknown>(API_ENDPOINTS.customerRegistration.get, { CUSTOMER_ID: ids.customerId, ...PAGE })
      .pipe(map((response) => mapProfileResponse(response, ids.customerId, ids.userId, accountType)));
  }

  /**
   * Saves the profile: PUT customer_registration/update `{ CUSTOMER_ID, FIRST_NAME, LAST_NAME, EMAIL, MOBILE_NUMBER,
   * USER_ID, USER_NAME, USER_PASSWORD, CONFIRM_PASSWORD, UPDATED_BY }`. CUSTOMER_ID and USER_ID are the session's (they
   * must be the profile's), USER_NAME the profile's (it is not changed), UPDATED_BY the signed-in user. Then reads the
   * profile again (GET); a failed read leaves `profile` null. Invalid fields send nothing.
   */
  update(
    profile: CustomerProfile,
    changes: CustomerProfileChanges,
    passwordEntry: CustomerPasswordEntry,
  ): Observable<CustomerProfileSaveResult> {
    const ids = this.sessionIds();
    if (ids instanceof Error) return throwError(() => ids);
    if (profile.customerId !== ids.customerId || profile.userId !== ids.userId) {
      return throwError(() => new CustomerAccountError('This profile does not belong to the signed-in account.'));
    }
    const fields = normalizeProfileChanges(changes);
    if (Object.keys(profileFieldErrors(fields)).length || Object.keys(passwordFieldErrors(passwordEntry)).length) {
      return throwError(() => new RangeError('Check the highlighted fields.'));
    }
    const payload: CustomerProfileUpdatePayload = {
      CUSTOMER_ID: ids.customerId,
      FIRST_NAME: fields.firstName,
      LAST_NAME: fields.lastName,
      EMAIL: fields.email,
      MOBILE_NUMBER: fields.mobileNumber,
      USER_ID: ids.userId,
      USER_NAME: profile.userName,
      USER_PASSWORD: passwordEntry.password,
      CONFIRM_PASSWORD: passwordEntry.confirmPassword,
      UPDATED_BY: ids.userId,
    };
    return this.api.put<unknown>(API_ENDPOINTS.customerRegistration.update, payload).pipe(
      map(mapUpdateResponse),
      switchMap((message) =>
        this.load().pipe(
          map((saved) => ({ message, profile: saved })),
          catchError(() => of({ message, profile: null })),
        ),
      ),
    );
  }

  /** A readable message for a failed request: the API's message when it sends one, else `fallback` (HTTP status). */
  getErrorMessage(error: unknown, fallback = PROFILE_LOAD_FAILED): string {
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
        const message = text(body, 'message') || text(body, 'MESSAGE') || text(body, 'error') || text(body, 'ERROR');
        if (message) return message;
      }
      return error.status ? `${fallback} (HTTP ${error.status})` : fallback;
    }
    return error instanceof Error && error.message ? error.message : fallback;
  }

  /** The signed-in customer's CUSTOMER_ID and USER_ID (the access token's claims), or why there are none. */
  private sessionIds(): { customerId: number; userId: number } | CustomerAccountError {
    if (!this.auth.isAuthenticated()) return new CustomerAccountError('Sign in to see your profile.');
    const customerId = this.auth.customerId();
    const userId = this.auth.userId();
    if (customerId === undefined || userId === undefined) return new CustomerAccountError(NO_CUSTOMER_ACCOUNT);
    return { customerId, userId };
  }
}
