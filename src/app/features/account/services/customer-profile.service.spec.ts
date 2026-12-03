// CHANGED (new): the data of My Account → Profile (customer_registration/get and update).
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '@core/services/auth.service';
import {
  CustomerAccountError,
  CustomerProfile,
  CustomerProfileSaveResult,
  CustomerProfileService,
  normalizeProfileChanges,
  passwordFieldErrors,
  profileFieldErrors,
} from './customer-profile.service';

const CUSTOMER_ID = 9;
const USER_ID = 85;
const PROFILE_URL = `/api/customer_registration/get?CUSTOMER_ID=${CUSTOMER_ID}&LIMIT=10&OFFSET=0`;
const UPDATE_URL = '/api/customer_registration/update';

function tokenWithClaims(claims: Record<string, unknown>): string {
  return `header.${btoa(JSON.stringify(claims)).replace(/=/g, '')}.signature`;
}

/** A DATA row as customer_registration/get sends it, with the password fields the API may also send. */
function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    CUSTOMER_ID, FIRST_NAME: 'Pooja', LAST_NAME: 'sri', EMAIL: 'pooja@123.com', MOBILE_NUMBER: '8976345626',
    USER_ID, USER_NAME: 'Poojasri', USER_PASSWORD: '$2b$10$hash', CONFIRM_PASSWORD: '$2b$10$hash', ...overrides,
  };
}

const PROFILE: CustomerProfile = {
  customerId: CUSTOMER_ID, userId: USER_ID, userName: 'Poojasri', firstName: 'Pooja', lastName: 'sri',
  email: 'pooja@123.com', mobileNumber: '8976345626', accountType: 'CUSTOMER',
};
const VALID = { firstName: 'Priya', lastName: 'Sharma', email: 'priya@example.com', mobileNumber: '+91 98765 43210' };
const PASSWORD = { password: 'Secret@123', confirmPassword: 'Secret@123' };

describe('CustomerProfileService', () => {
  let service: CustomerProfileService;
  let auth: AuthService;
  let http: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(CustomerProfileService);
    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
  });

  function signIn(userType = 'CUSTOMER', claims: Record<string, unknown> = { USER_ID, CUSTOMER_ID }): void {
    auth.setSession(
      { id: String(USER_ID), email: '', firstName: 'Poojasri', lastName: '', userName: 'Poojasri', userType, userTypeId: 3 },
      tokenWithClaims(claims),
    );
  }

  function load(): { profile?: CustomerProfile | null; error?: unknown } {
    const result: { profile?: CustomerProfile | null; error?: unknown } = {};
    service.load().subscribe({ next: (profile) => (result.profile = profile), error: (error) => (result.error = error) });
    return result;
  }

  describe('load (GET customer_registration/get)', () => {
    it('sends the signed-in customer\'s CUSTOMER_ID with LIMIT=10&OFFSET=0 and maps only the profile fields', () => {
      signIn();
      const result = load();

      const request = http.expectOne(PROFILE_URL);
      expect(request.request.method).toBe('GET');
      request.flush({ status: 'SUCCESS', message: 'Customer registration details fetched successfully', data: [row()] });

      expect(result.profile).toEqual(PROFILE);
      // Nothing else from the row is kept (e.g. USER_PASSWORD / CONFIRM_PASSWORD).
      expect(JSON.stringify(result.profile)).not.toContain('hash');
    });

    it('keeps the signed-in customer\'s own row when the API answers several customers', () => {
      signIn();
      const result = load();
      http.expectOne(PROFILE_URL).flush({
        status: 'SUCCESS',
        data: [
          row({ CUSTOMER_ID: 1, FIRST_NAME: 'Someone', USER_ID: 12 }),
          row({ CUSTOMER_ID: String(CUSTOMER_ID), MOBILE_NUMBER: 8976345626, LAST_NAME: '  Sri  ' }),
          row({ CUSTOMER_ID: 3, FIRST_NAME: 'Other', USER_ID: 14 }),
        ],
      });
      expect(result.profile).toMatchObject({ customerId: CUSTOMER_ID, firstName: 'Pooja', lastName: 'Sri', mobileNumber: '8976345626' });
    });

    it('is null when the API has no profile for this customer', () => {
      signIn();
      const results: unknown[] = [];
      for (const body of [
        { status: 'SUCCESS', data: [] },
        { status: 'SUCCESS', data: null },
        { status: 'SUCCESS', data: [row({ CUSTOMER_ID: 1, USER_ID: 12 })] },
      ]) {
        service.load().subscribe((profile) => results.push(profile));
        http.expectOne(PROFILE_URL).flush(body);
      }
      expect(results).toEqual([null, null, null]);
    });

    it('accepts one record as DATA, and refuses a row that belongs to another user', () => {
      signIn();
      const one = load();
      http.expectOne(PROFILE_URL).flush({ STATUS: 'SUCCESS', DATA: row() });
      expect(one.profile?.firstName).toBe('Pooja');

      const mismatch = load();
      http.expectOne(PROFILE_URL).flush({ status: 'SUCCESS', data: [row({ USER_ID: 12 })] });
      expect(mismatch.error).toEqual(new Error('The profile details returned do not belong to your account.'));
    });

    it('reports a failed answer and an invalid one', () => {
      signIn();
      const failed = load();
      http.expectOne(PROFILE_URL).flush({ status: 'FAILED', message: 'Customer not found' });
      expect(failed.error).toEqual(new Error('Customer not found'));

      const invalid = load();
      http.expectOne(PROFILE_URL).flush({ status: 'SUCCESS', data: 'Pooja' });
      expect(invalid.error).toEqual(new Error('The profile API returned an invalid profile.'));

      const server = load();
      http.expectOne(PROFILE_URL).flush('<!DOCTYPE html><pre>Error</pre>', { status: 500, statusText: 'Server Error' });
      expect(service.getErrorMessage(server.error)).toBe('Your profile could not be loaded. (HTTP 500)');
      expect(service.getErrorMessage(new HttpErrorResponse({ status: 401, error: { message: 'Access token is required' } })))
        .toBe('Access token is required');
    });

    it('sends nothing without a customer session: never -1 and never the USER_ID as CUSTOMER_ID', () => {
      signIn('CUSTOMER', { USER_ID });
      expect(load().error).toEqual(
        new CustomerAccountError('We couldn\'t identify your customer account. Please sign out and sign in again.'),
      );
      signIn('SELLER', { USER_ID, CUSTOMER_ID });
      expect(load().error).toBeInstanceOf(CustomerAccountError);
      auth.clearSession();
      expect(load().error).toEqual(new CustomerAccountError('Sign in to see your profile.'));
      http.expectNone(() => true);
    });
  });

  describe('update (PUT customer_registration/update)', () => {
    function update(
      changes = VALID,
      password = PASSWORD,
      profile = PROFILE,
    ): { result?: CustomerProfileSaveResult; error?: unknown } {
      const outcome: { result?: CustomerProfileSaveResult; error?: unknown } = {};
      service.update(profile, changes, password).subscribe({
        next: (result) => (outcome.result = result),
        error: (error) => (outcome.error = error),
      });
      return outcome;
    }

    it('PUTs the whole record with the session\'s IDs and the typed password, then reads the profile again', () => {
      signIn();
      const outcome = update({ ...VALID, firstName: '  Priya  Rani ' });

      const request = http.expectOne(UPDATE_URL);
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({
        CUSTOMER_ID: CUSTOMER_ID,
        FIRST_NAME: 'Priya Rani',
        LAST_NAME: 'Sharma',
        EMAIL: 'priya@example.com',
        MOBILE_NUMBER: '+91 98765 43210',
        USER_ID: USER_ID,
        USER_NAME: 'Poojasri',
        USER_PASSWORD: 'Secret@123',
        CONFIRM_PASSWORD: 'Secret@123',
        UPDATED_BY: USER_ID,
      });
      request.flush({ status: 'SUCCESS', message: 'Customer registration updated successfully' });

      // The refresh: GET customer_registration/get for the same customer.
      http.expectOne(PROFILE_URL).flush({
        status: 'SUCCESS',
        data: [row({ FIRST_NAME: 'Priya Rani', LAST_NAME: 'Sharma', EMAIL: 'priya@example.com', MOBILE_NUMBER: '+91 98765 43210' })],
      });
      expect(outcome.result).toEqual({
        message: 'Customer registration updated successfully',
        profile: {
          ...PROFILE, firstName: 'Priya Rani', lastName: 'Sharma', email: 'priya@example.com', mobileNumber: '+91 98765 43210',
        },
      });
    });

    it('sends the password exactly as typed (never trimmed, never the stored hash)', () => {
      signIn();
      update(VALID, { password: '  pass word  ', confirmPassword: '  pass word  ' });
      const body = http.expectOne(UPDATE_URL).request.body as Record<string, unknown>;
      expect(body['USER_PASSWORD']).toBe('  pass word  ');
      expect(body['CONFIRM_PASSWORD']).toBe('  pass word  ');
      expect(JSON.stringify(body)).not.toContain('hash');
    });

    it('reports a failed save and does not read the profile again', () => {
      signIn();
      const failed = update();
      http.expectOne(UPDATE_URL).flush({ status: 'FAILED', message: 'Email already registered' });
      expect(failed.error).toEqual(new Error('Email already registered'));

      const server = update();
      http.expectOne(UPDATE_URL).flush({ message: 'Database unavailable' }, { status: 500, statusText: 'Server Error' });
      expect(service.getErrorMessage(server.error, 'Your profile could not be updated.')).toBe('Database unavailable');
      http.expectNone(PROFILE_URL);
    });

    it('still succeeds when only the refresh fails (profile null), with its own message when the API sends none', () => {
      signIn();
      const outcome = update();
      http.expectOne(UPDATE_URL).flush(null);
      http.expectOne(PROFILE_URL).flush({ message: 'Server error' }, { status: 500, statusText: 'Server Error' });
      expect(outcome.result).toEqual({ message: 'Your profile has been updated.', profile: null });
    });

    it('sends nothing for invalid fields, a profile of another account, or no customer session', () => {
      signIn();
      expect(update({ ...VALID, email: 'priya@' }).error).toBeInstanceOf(RangeError);
      expect(update(VALID, { password: 'short', confirmPassword: 'short' }).error).toBeInstanceOf(RangeError);
      expect(update(VALID, { password: 'Secret@123', confirmPassword: 'Secret@124' }).error).toBeInstanceOf(RangeError);
      expect(update(VALID, PASSWORD, { ...PROFILE, customerId: 1 }).error).toBeInstanceOf(CustomerAccountError);
      expect(update(VALID, PASSWORD, { ...PROFILE, userId: 12 }).error).toBeInstanceOf(CustomerAccountError);
      signIn('CUSTOMER', { USER_ID });
      expect(update().error).toBeInstanceOf(CustomerAccountError);
      http.expectNone(() => true);
    });
  });

  describe('validation (Register\'s rules)', () => {
    it('requires every personal field', () => {
      expect(profileFieldErrors({ firstName: ' ', lastName: '', email: '  ', mobileNumber: '' })).toEqual({
        firstName: 'First name is required.',
        lastName: 'Last name is required.',
        email: 'Email is required.',
        mobileNumber: 'Mobile number is required.',
      });
      expect(profileFieldErrors(VALID)).toEqual({});
    });

    it('checks the email address', () => {
      for (const email of ['priya', 'priya@', 'priya@example', 'pri ya@example.com']) {
        expect(profileFieldErrors({ ...VALID, email }).email, email).toBe('Enter a valid email address.');
      }
      expect(profileFieldErrors({ ...VALID, email: ' priya.s@mail.example.co.in ' }).email).toBeUndefined();
    });

    it('accepts 7 to 15 digits with + ( ) - and spaces', () => {
      for (const mobileNumber of ['12ab345678', '123456', '1234567890123456', '98765#43210']) {
        expect(profileFieldErrors({ ...VALID, mobileNumber }).mobileNumber, mobileNumber).toBe('Enter a valid mobile number.');
      }
      for (const mobileNumber of ['9876543210', '+91 98765-43210', '(022) 1234 5678', '1234567']) {
        expect(profileFieldErrors({ ...VALID, mobileNumber }).mobileNumber, mobileNumber).toBeUndefined();
      }
    });

    it('requires the password (8 characters or more) typed the same twice', () => {
      expect(passwordFieldErrors({ password: '', confirmPassword: '' })).toEqual({
        password: 'Password is required.', confirmPassword: 'Confirm your password.',
      });
      expect(passwordFieldErrors({ password: 'Secret1', confirmPassword: 'Secret1' })).toEqual({
        password: 'Password must be at least 8 characters.',
      });
      expect(passwordFieldErrors({ password: 'Secret@123', confirmPassword: 'secret@123' })).toEqual({
        confirmPassword: 'Passwords do not match.',
      });
      expect(passwordFieldErrors(PASSWORD)).toEqual({});
    });

    it('trims the personal fields, with single spaces in the names', () => {
      expect(normalizeProfileChanges({
        firstName: '  Priya  Rani ', lastName: ' Sharma ', email: ' priya@example.com ', mobileNumber: ' 98765 43210 ',
      })).toEqual({ firstName: 'Priya Rani', lastName: 'Sharma', email: 'priya@example.com', mobileNumber: '98765 43210' });
    });
  });
});
