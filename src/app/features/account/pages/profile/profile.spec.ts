// CHANGED (new): the redesigned My Account → Profile screen (customer_registration/get and update).
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from '@core/services/auth.service';
import { ToastService } from '@core/services/toast.service';
import { Profile } from './profile';

const CUSTOMER_ID = 9;
const USER_ID = 85;
const PROFILE_URL = `/api/customer_registration/get?CUSTOMER_ID=${CUSTOMER_ID}&LIMIT=10&OFFSET=0`;
const UPDATE_URL = '/api/customer_registration/update';

function tokenWithClaims(claims: Record<string, unknown>): string {
  return `header.${btoa(JSON.stringify(claims)).replace(/=/g, '')}.signature`;
}

/** A DATA row as customer_registration/get sends it, password fields included. */
function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    CUSTOMER_ID, FIRST_NAME: 'Pooja', LAST_NAME: 'sri', EMAIL: 'pooja@123.com', MOBILE_NUMBER: '8976345626',
    USER_ID, USER_NAME: 'Poojasri', USER_PASSWORD: '$2b$10$secret-hash', CONFIRM_PASSWORD: '$2b$10$secret-hash',
    ...overrides,
  };
}

describe('Profile', () => {
  let fixture: ComponentFixture<Profile>;
  let http: HttpTestingController;
  let toast: ToastService;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const text = (element: Element | null | undefined): string => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
  /** Each child's text, space-separated (Angular drops the whitespace between tags). */
  const joined = (element: Element | null): string =>
    Array.from(element?.children ?? [], (child) => text(child)).filter(Boolean).join(' ');
  const details = (): string[] => Array.from(root().querySelectorAll('.profile-details__item'), joined);
  const contacts = (): string =>
    Array.from(root().querySelectorAll('.profile-overview__contacts li'), joined).join(' | ');
  const dialog = (): HTMLElement | null => root().querySelector('.profile-dialog');
  const field = (key: string): HTMLInputElement => root().querySelector(`#profile-${key}`) as HTMLInputElement;
  const fieldErrors = (): string[] => Array.from(root().querySelectorAll('.profile-form__error'), (error) => text(error));
  const button = (label: string, container: Element | null = root()): HTMLButtonElement =>
    Array.from(container?.querySelectorAll<HTMLButtonElement>('button') ?? []).find((candidate) => text(candidate).includes(label))!;

  const settle = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  function signIn(claims: Record<string, unknown> = { USER_ID, CUSTOMER_ID }): void {
    TestBed.inject(AuthService).setSession(
      { id: String(USER_ID), email: '', firstName: 'Poojasri', lastName: '', userName: 'Poojasri', userType: 'CUSTOMER', userTypeId: 3 },
      tokenWithClaims(claims),
    );
  }

  async function open(data: unknown[] | null = [row()]): Promise<void> {
    fixture = TestBed.createComponent(Profile);
    await settle();
    http.expectOne(PROFILE_URL).flush({ status: 'SUCCESS', message: 'Customer registration details fetched successfully', data });
    await settle();
  }

  async function click(target: HTMLButtonElement): Promise<void> {
    target.click();
    await settle();
  }

  async function type(key: string, value: string): Promise<void> {
    field(key).value = value;
    field(key).dispatchEvent(new Event('input'));
    await settle();
  }

  async function submit(): Promise<void> {
    dialog()!.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
  }

  async function openEdit(): Promise<void> {
    await click(button('Edit Profile'));
  }

  async function enterPassword(value = 'Secret@123'): Promise<void> {
    await type('password', value);
    await type('confirmPassword', value);
  }

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [Profile],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    toast = TestBed.inject(ToastService);
    signIn();
  });

  afterEach(() => {
    toast.dismiss();
    http.verify();
    localStorage.clear();
  });

  describe('view', () => {
    it('loads the signed-in customer\'s profile and shows every field, never a password', async () => {
      fixture = TestBed.createComponent(Profile);
      await settle();
      expect(text(root().querySelector('[role="status"]'))).toContain('Loading your profile');
      http.expectOne(PROFILE_URL).flush({ status: 'SUCCESS', data: [row()] });
      await settle();

      expect(text(root().querySelector('h1'))).toBe('My Profile');
      expect(text(root().querySelector('.profile-avatar'))).toBe('PS');
      expect(text(root().querySelector('.profile-overview h2'))).toBe('Pooja sri');
      expect(text(root().querySelector('.profile-overview app-badge'))).toBe('Customer');
      expect(joined(root().querySelector('.profile-overview__identity p'))).toBe('@Poojasri Customer ID 9 User ID 85');
      expect(contacts()).toBe('Email: pooja@123.com | Mobile: 8976345626');
      expect(details()).toEqual([
        'First Name Pooja', 'Last Name sri', 'Email Address pooja@123.com', 'Mobile Number 8976345626', 'Username Poojasri',
      ]);
      expect(root().textContent).not.toMatch(/secret-hash/i);
      expect(dialog()).toBeNull();
    });

    it('shows the signed-in customer\'s own row when the API answers several', async () => {
      await open([row({ CUSTOMER_ID: 1, FIRST_NAME: 'Someone', USER_ID: 12 }), row()]);
      expect(text(root().querySelector('.profile-overview h2'))).toBe('Pooja sri');
    });

    it('takes the initials from the first and last name, else from the username', async () => {
      await open([row({ FIRST_NAME: 'Priya', LAST_NAME: 'Sharma-Iyer' })]);
      expect(text(root().querySelector('.profile-avatar'))).toBe('PS');

      fixture.destroy();
      await open([row({ FIRST_NAME: '', LAST_NAME: '', USER_NAME: 'pooja.sri' })]);
      expect(text(root().querySelector('.profile-avatar'))).toBe('PS');
      expect(text(root().querySelector('.profile-overview h2'))).toBe('pooja.sri');
    });

    it('says "Not added" for a field the profile does not have', async () => {
      await open([row({ LAST_NAME: '', MOBILE_NUMBER: null })]);
      expect(contacts()).toBe('Email: pooja@123.com | Mobile: Mobile number not added');
      expect(details()).toContain('Last Name Not added');
    });

    it('shows the empty state when there is no profile for this customer, with Try again', async () => {
      await open([]);
      expect(text(root().querySelector('.profile-empty h2'))).toBe('We couldn\'t find your profile details');

      await click(button('Try again'));
      http.expectOne(PROFILE_URL).flush({ status: 'SUCCESS', data: [row()] });
      await settle();
      expect(text(root().querySelector('.profile-overview h2'))).toBe('Pooja sri');
    });

    it('shows a failed load with Try again, and a toast', async () => {
      const showError = vi.spyOn(toast, 'showError');
      fixture = TestBed.createComponent(Profile);
      await settle();
      http.expectOne(PROFILE_URL).flush({ status: 'FAILED', message: 'Access token is required' }, {
        status: 401, statusText: 'Unauthorized',
      });
      await settle();
      expect(text(root().querySelector('app-alert'))).toContain('Access token is required');
      expect(showError).toHaveBeenCalledWith('Access token is required');

      await click(button('Try again'));
      http.expectOne(PROFILE_URL).flush({ status: 'SUCCESS', data: [row()] });
      await settle();
      expect(text(root().querySelector('.profile-overview h2'))).toBe('Pooja sri');
    });

    it('sends nothing without a customer ID in the session, and offers no Try again', async () => {
      signIn({ USER_ID });
      fixture = TestBed.createComponent(Profile);
      await settle();
      expect(text(root().querySelector('app-alert'))).toBe(
        'We couldn\'t identify your customer account. Please sign out and sign in again.',
      );
      expect(button('Try again')).toBeUndefined();
      http.expectNone(() => true);
    });
  });

  describe('Edit Profile', () => {
    it('opens a dialog filled with the profile, the username read-only and the password empty', async () => {
      await open();
      await openEdit();

      expect(dialog()?.getAttribute('role')).toBe('dialog');
      expect(text(dialog()?.querySelector('h2'))).toBe('Edit Profile');
      expect(['firstName', 'lastName', 'email', 'mobileNumber'].map((key) => field(key).value)).toEqual([
        'Pooja', 'sri', 'pooja@123.com', '8976345626',
      ]);
      expect(field('userName').value).toBe('Poojasri');
      expect(field('userName').disabled).toBe(true);
      expect(field('password').value).toBe('');
      expect(field('password').type).toBe('password');
      expect(field('confirmPassword').value).toBe('');
      expect(text(dialog()?.querySelector('.profile-form__note'))).toContain('The password you enter here becomes your password.');
      expect(document.activeElement).toBe(field('firstName'));
    });

    it('shows and hides each password', async () => {
      await open();
      await openEdit();
      const toggle = (): HTMLButtonElement => field('password').closest('.profile-password')!.querySelector('button')!;
      expect(toggle().getAttribute('aria-label')).toBe('Show password');

      await click(toggle());
      expect(field('password').type).toBe('text');
      expect(toggle().getAttribute('aria-label')).toBe('Hide password');
      expect(field('confirmPassword').type).toBe('password');
    });

    it('validates with Register\'s rules once Save is pressed, focuses the first error, and sends nothing', async () => {
      await open();
      await openEdit();
      await type('firstName', '  ');
      await type('email', 'pooja@');
      await type('mobileNumber', '12ab');
      await type('password', 'short');
      await type('confirmPassword', 'other');
      expect(fieldErrors()).toEqual([]);

      await submit();
      expect(fieldErrors()).toEqual([
        'First name is required.', 'Enter a valid email address.', 'Enter a valid mobile number.',
        'Password must be at least 8 characters.', 'Passwords do not match.',
      ]);
      expect(field('firstName').getAttribute('aria-invalid')).toBe('true');
      expect(field('firstName').getAttribute('aria-describedby')).toBe('profile-firstName-error');
      expect(document.activeElement).toBe(field('firstName'));

      // Only the password still missing: it gets the focus.
      await type('firstName', 'Pooja');
      await type('email', 'pooja@123.com');
      await type('mobileNumber', '8976345626');
      await type('password', '');
      await type('confirmPassword', '');
      await submit();
      expect(fieldErrors()).toEqual(['Password is required.', 'Confirm your password.']);
      expect(document.activeElement).toBe(field('password'));
    });

    it('saves once: PUTs the record, reads the profile again, shows it and confirms', async () => {
      const showSuccess = vi.spyOn(toast, 'showSuccess');
      await open();
      await openEdit();
      await type('lastName', '  Sri ');
      await type('mobileNumber', '+91 89763 45626');
      await enterPassword();
      await submit();

      const request = http.expectOne(UPDATE_URL);
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({
        CUSTOMER_ID, FIRST_NAME: 'Pooja', LAST_NAME: 'Sri', EMAIL: 'pooja@123.com', MOBILE_NUMBER: '+91 89763 45626',
        USER_ID, USER_NAME: 'Poojasri', USER_PASSWORD: 'Secret@123', CONFIRM_PASSWORD: 'Secret@123', UPDATED_BY: USER_ID,
      });
      // While saving: fields, Cancel and Close locked, the button says so, and a second Save sends nothing.
      expect(field('firstName').disabled).toBe(true);
      expect(field('password').disabled).toBe(true);
      expect(button('Cancel', dialog()).disabled).toBe(true);
      expect((dialog()!.querySelector('.profile-dialog__close') as HTMLButtonElement).disabled).toBe(true);
      expect(text(button('Saving', dialog()))).toBe('Saving…');
      await submit();
      http.expectNone(UPDATE_URL);

      request.flush({ status: 'SUCCESS', message: 'Customer registration updated successfully' });
      await settle();
      // The refresh (GET) answers what is saved now.
      http.expectOne(PROFILE_URL).flush({
        status: 'SUCCESS', data: [row({ LAST_NAME: 'Sri', MOBILE_NUMBER: '+91 89763 45626' })],
      });
      await settle();

      expect(dialog()).toBeNull();
      expect(showSuccess).toHaveBeenCalledWith('Customer registration updated successfully');
      expect(text(root().querySelector('.profile-overview h2'))).toBe('Pooja Sri');
      expect(details()).toContain('Mobile Number +91 89763 45626');
      expect(text(document.activeElement)).toBe('Edit Profile');
    });

    it('keeps the dialog open with the error when the save fails', async () => {
      const showError = vi.spyOn(toast, 'showError');
      await open();
      await openEdit();
      await type('email', 'taken@example.com');
      await enterPassword();
      await submit();
      http.expectOne(UPDATE_URL).flush({ status: 'FAILED', message: 'Email already registered' }, {
        status: 409, statusText: 'Conflict',
      });
      await settle();

      expect(text(dialog()?.querySelector('.profile-form__alert'))).toBe('Email already registered');
      expect(showError).toHaveBeenCalledWith('Email already registered');
      expect(field('email').disabled).toBe(false);
      expect(field('email').value).toBe('taken@example.com');
      http.expectNone(PROFILE_URL);

      await type('email', 'pooja.s@example.com');
      expect(dialog()?.querySelector('.profile-form__alert')).toBeNull();
    });

    it('Cancel, Close, Escape and the backdrop discard the changes and the password', async () => {
      await open();
      const dismissals: (() => void)[] = [
        () => button('Cancel', dialog()).click(),
        () => (dialog()!.querySelector('.profile-dialog__close') as HTMLButtonElement).click(),
        () => dialog()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })),
        () => (root().querySelector('.dialog-backdrop') as HTMLElement).click(),
      ];
      for (const dismiss of dismissals) {
        await openEdit();
        await type('firstName', 'Asha');
        await type('password', 'Secret@123');
        dismiss();
        await settle();
        expect(dialog()).toBeNull();
      }
      expect(details()[0]).toBe('First Name Pooja');

      // Opened again: the saved values, and no password.
      await openEdit();
      expect(field('firstName').value).toBe('Pooja');
      expect(field('password').value).toBe('');
    });
  });
});
