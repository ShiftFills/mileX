import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription, finalize } from 'rxjs';
import { ToastService } from '@core/services/toast.service';
import { LoadingSpinner } from '@shared';
import { Alert } from '@shared/components/alert/alert';
import { Badge } from '@shared/components/badge/badge';
import { Button } from '@shared/components/button/button';
import { Card } from '@shared/components/card/card';
import { Dialog } from '@shared/components/dialog/dialog';
import { Input } from '@shared/components/input/input';
import { PageHeading } from '@shared/components/page-heading/page-heading';
import { eventValue } from '@shared/utils/form-events';
import {
  CustomerAccountError,
  CustomerPasswordField,
  CustomerProfile,
  CustomerProfileChanges,
  CustomerProfileField,
  CustomerProfileService,
  normalizeProfileChanges,
  passwordFieldErrors,
  profileFieldErrors,
} from '../../services/customer-profile.service';

// CHANGED: the Profile screen (it was a "Coming soon" heading): a profile overview with Edit Profile, Personal
// Information (customer_registration/get), and the Edit Profile dialog (customer_registration/update). The account
// navigation (My Orders, My Addresses, Wishlist…) is AccountLayout's.

/** `empty`: the API has no profile for this customer. */
type LoadStatus = 'loading' | 'success' | 'empty' | 'error';
type EditField = CustomerProfileField | CustomerPasswordField;

/** One Edit Profile personal field. */
interface ProfileFieldDefinition {
  key: CustomerProfileField;
  label: string;
  type: 'text' | 'email' | 'tel';
  autocomplete: string;
  placeholder: string;
}

const FIELDS: readonly ProfileFieldDefinition[] = [
  { key: 'firstName', label: 'First Name', type: 'text', autocomplete: 'given-name', placeholder: 'Enter your first name' },
  { key: 'lastName', label: 'Last Name', type: 'text', autocomplete: 'family-name', placeholder: 'Enter your last name' },
  { key: 'email', label: 'Email Address', type: 'email', autocomplete: 'email', placeholder: 'Enter your email address' },
  {
    key: 'mobileNumber', label: 'Mobile Number', type: 'tel', autocomplete: 'tel',
    placeholder: 'Enter your mobile number',
  },
];

/** The password the save is sent with, typed twice (as on Register). */
const PASSWORD_FIELDS: readonly { key: CustomerPasswordField; label: string; placeholder: string }[] = [
  { key: 'password', label: 'Password', placeholder: 'Enter your password' },
  { key: 'confirmPassword', label: 'Confirm Password', placeholder: 'Enter it again' },
];

const PASSWORD_HIDDEN: Record<CustomerPasswordField, boolean> = { password: false, confirmPassword: false };

/** The fields in form order: the first invalid one gets the focus. */
const EDIT_FIELDS: readonly EditField[] = [...FIELDS.map(({ key }) => key), 'password', 'confirmPassword'];

/** Personal Information as shown: the editable fields, then the username. */
const DETAILS: readonly { key: CustomerProfileField | 'userName'; label: string }[] = [
  ...FIELDS.map(({ key, label }) => ({ key, label })),
  { key: 'userName', label: 'Username' },
];

const EMPTY_FORM: CustomerProfileChanges = { firstName: '', lastName: '', email: '', mobileNumber: '' };

function formFrom(profile: CustomerProfile): CustomerProfileChanges {
  return {
    firstName: profile.firstName,
    lastName: profile.lastName,
    email: profile.email,
    mobileNumber: profile.mobileNumber,
  };
}

/** "CUSTOMER" → "Customer". */
function titleCase(value: string): string {
  return value.toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
}

/**
 * My Account → Profile. The signed-in customer's profile is read once (CustomerProfileService.load). Edit Profile opens
 * a dialog filled with it; Save checks the fields with Register's rules, saves (one request at a time), and shows the
 * profile as the API reads it after the save. The password the save needs is typed in the dialog, never filled in.
 */
@Component({
  selector: 'app-profile',
  imports: [Alert, Badge, Button, Card, Dialog, Input, LoadingSpinner, PageHeading],
  templateUrl: './profile.html',
  styleUrl: './profile.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Profile {
  private readonly profileService = inject(CustomerProfileService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);

  protected readonly fields = FIELDS;
  protected readonly passwordFields = PASSWORD_FIELDS;
  protected readonly details = DETAILS;

  // ---- The profile ----
  protected readonly profile = signal<CustomerProfile | null>(null);
  protected readonly loadStatus = signal<LoadStatus>('loading');
  protected readonly loadError = signal('');
  /** False when trying again cannot help (no customer account in this session). */
  protected readonly canRetry = signal(true);
  private loadRequest?: Subscription;

  /** The full name, else the username. */
  protected readonly displayName = computed(() => {
    const profile = this.profile();
    if (!profile) return '';
    return `${profile.firstName} ${profile.lastName}`.trim() || profile.userName || 'Customer';
  });
  /**
   * Up to two initials: of the first and last name ("Pooja sri" → "PS", "Priya Sharma-Iyer" → "PS"), else of the
   * username ("pooja.sri" → "PS", "Poojasri" → "P").
   */
  protected readonly initials = computed(() => {
    const profile = this.profile();
    if (!profile) return '?';
    const fromName = `${profile.firstName.charAt(0)}${profile.lastName.charAt(0)}`;
    if (fromName) return fromName.toUpperCase();
    const words = profile.userName.split('@')[0].split(/[\s._-]+/).filter(Boolean);
    const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words;
    return letters.map((word) => word.charAt(0)).join('').toUpperCase() || '?';
  });
  protected readonly accountTypeLabel = computed(() => titleCase(this.profile()?.accountType ?? '') || 'Customer');

  // ---- Edit Profile dialog ----
  protected readonly editOpen = signal(false);
  protected readonly form = signal<CustomerProfileChanges>(EMPTY_FORM);
  /** The password the save is sent with: typed by the customer, never filled in, cleared when the dialog closes. */
  protected readonly passwordEntry = signal<Record<CustomerPasswordField, string>>({ password: '', confirmPassword: '' });
  /** Show / hide of each password field. */
  protected readonly passwordShown = signal<Record<CustomerPasswordField, boolean>>(PASSWORD_HIDDEN);
  /** Set by the first Save, so field errors show once the customer tried to save. */
  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  protected readonly saveError = signal('');
  protected readonly errors = computed<Partial<Record<EditField, string>>>(() => ({
    ...profileFieldErrors(this.form()),
    ...passwordFieldErrors(this.passwordEntry()),
  }));

  private readonly editButton = viewChild('editButton', { read: ElementRef });
  private readonly dialogElement = viewChild<ElementRef<HTMLElement>>('editDialog');

  constructor() {
    this.load();
  }

  protected retryLoad(): void {
    this.load();
  }

  protected errorFor(key: EditField): string {
    return this.submitted() ? (this.errors()[key] ?? '') : '';
  }

  protected detailValue(profile: CustomerProfile, key: CustomerProfileField | 'userName'): string {
    return profile[key];
  }

  /** Opens Edit Profile, filled with the profile (the password fields empty), and focuses its first field. */
  protected openEdit(): void {
    const profile = this.profile();
    if (!profile || this.editOpen()) return;
    this.form.set(formFrom(profile));
    this.clearPassword();
    this.submitted.set(false);
    this.saveError.set('');
    this.editOpen.set(true);
    afterNextRender(() => this.dialogElement()?.nativeElement.querySelector<HTMLElement>('input')?.focus(), {
      injector: this.injector,
    });
  }

  /** Closes Edit Profile without saving (not while a save is in progress). */
  protected closeEdit(): void {
    if (this.saving()) return;
    this.editOpen.set(false);
    this.clearPassword();
    this.submitted.set(false);
    this.saveError.set('');
    afterNextRender(() => (this.editButton()?.nativeElement as HTMLElement | undefined)?.querySelector('button')?.focus(), {
      injector: this.injector,
    });
  }

  protected setField(key: CustomerProfileField, event: Event): void {
    const value = eventValue(event) ?? '';
    this.form.update((form) => ({ ...form, [key]: value }));
    this.saveError.set('');
  }

  protected setPassword(key: CustomerPasswordField, event: Event): void {
    const value = eventValue(event) ?? '';
    this.passwordEntry.update((entry) => ({ ...entry, [key]: value }));
    this.saveError.set('');
  }

  protected togglePassword(key: CustomerPasswordField): void {
    this.passwordShown.update((shown) => ({ ...shown, [key]: !shown[key] }));
  }

  /**
   * Saves (PUT customer_registration/update), one request at a time. With an invalid field nothing is sent and the
   * first invalid field gets the focus. Once saved, the dialog closes, a toast confirms, and the profile shown is the
   * one the API reads after the save; a failure stays in the dialog.
   */
  protected save(): void {
    const profile = this.profile();
    if (this.saving() || !this.editOpen() || !profile) return;
    this.submitted.set(true);
    const invalid = EDIT_FIELDS.find((key) => this.errors()[key]);
    if (invalid) {
      this.dialogElement()?.nativeElement.querySelector<HTMLElement>(`#profile-${invalid}`)?.focus();
      return;
    }

    const changes = normalizeProfileChanges(this.form());
    this.saving.set(true);
    this.saveError.set('');
    this.profileService
      .update(profile, changes, this.passwordEntry())
      .pipe(
        finalize(() => this.saving.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: ({ message, profile: saved }) => {
          // The profile as the API reads it now; should that read fail, the saved changes.
          this.profile.set(saved ?? { ...profile, ...changes });
          this.saving.set(false);
          this.toast.showSuccess(message);
          this.closeEdit();
        },
        error: (error: unknown) => {
          const message = this.profileService.getErrorMessage(error, 'Your profile could not be updated.');
          this.saveError.set(message);
          this.toast.showError(message);
        },
      });
  }

  private clearPassword(): void {
    this.passwordEntry.set({ password: '', confirmPassword: '' });
    this.passwordShown.set(PASSWORD_HIDDEN);
  }

  /** Reads the profile (the request in flight is dropped when another starts). */
  private load(): void {
    this.loadRequest?.unsubscribe();
    this.loadStatus.set('loading');
    this.loadError.set('');
    this.loadRequest = this.profileService
      .load()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (profile) => {
          this.profile.set(profile);
          this.loadStatus.set(profile ? 'success' : 'empty');
        },
        error: (error: unknown) => {
          const message = this.profileService.getErrorMessage(error);
          this.loadError.set(message);
          this.canRetry.set(!(error instanceof CustomerAccountError));
          this.loadStatus.set('error');
          this.toast.showError(message);
        },
      });
  }
}
