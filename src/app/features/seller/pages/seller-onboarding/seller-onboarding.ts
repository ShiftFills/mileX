import { ChangeDetectionStrategy, Component, computed, OnDestroy, Signal, signal, WritableSignal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { NgTemplateOutlet } from '@angular/common';
import { EMPTY, Observable, Subscription, catchError, concatMap, finalize, forkJoin, map, of, switchMap, tap, throwError } from 'rxjs';
import { S3FileUpload, S3ImageService, SELLER_DOCUMENT_FOLDER, isS3ImageKey } from '@core/services/s3-image.service';
// CHANGED (new): the session's role decides whether the storefront Home is drawn behind the dialog.
import { AuthService } from '@core/services/auth.service';
import { MasterDataSyncService } from '@core/services/master-data-sync.service';
import { ToastService } from '@core/services/toast.service';
import { Button } from '@shared/components/button/button';
import { Badge } from '@shared/components/badge/badge';
import { Card } from '@shared/components/card/card';
import { Checkbox } from '@shared/components/checkbox/checkbox';
import { FileUpload } from '@shared/components/file-upload/file-upload';
import { Input } from '@shared/components/input/input';
import { SearchableSelect } from '@shared/components/searchable-select/searchable-select';
import { Select } from '@shared/components/select/select';
import { Textarea } from '@shared/components/textarea/textarea';
import { Home } from '@features/home/pages/home/home';
import { DocumentPreview } from '../../components/document-preview/document-preview';
import {
  SellerBankDetails,
  SellerBankDetailsUpdatePayload,
  SellerDocumentsUpdatePayload,
  SellerLookupOption,
  SellerOnboardingPayload,
  SellerOnboardingUpdatePayload,
  GstVerificationData,
  SellerOnboardingService,
} from '../../services/seller-onboarding.service';

interface SellerFieldOption {
  label: string;
  value: string;
}

interface SellerFieldDefinition {
  name: string;
  label: string;
  placeholder: string;
  icon:
    | 'business'
    | 'user'
    | 'type'
    | 'email'
    | 'phone'
    | 'location'
    | 'globe'
    | 'document'
    | 'card'
    | 'map';
  type?:
    'text' | 'email' | 'tel' | 'password' | 'select' | 'searchable-select' | 'textarea' | 'file';
  required?: boolean;
  options?: readonly SellerFieldOption[];
}

// CHANGED: accountType is an API lookup too (bank_account_type/get).
type LookupName = 'businessType' | 'country' | 'state' | 'accountType';
type LookupStatus = 'loading' | 'success' | 'error';

const DOCUMENT_FIELD_MAP = {
  gstCertificate: 'GST_CERTIFICATE',
  panCard: 'PAN_CARD',
  registrationCertificate: 'BUSINESS_REGISTRATION_CERTIFICATE',
  addressProof: 'ADDRESS_PROOF',
  ownerIdProof: 'OWNER_DIRECTOR_ID_PROOF',
  bankProof: 'BANK_PROOF',
  supportingDocument: 'OTHER_SUPPORTING_DOCUMENT',
} as const;

@Component({
  selector: 'app-seller-onboarding',
  imports: [
    Badge,
    Button,
    Card,
    Checkbox,
    DocumentPreview,
    FileUpload,
    Home,
    Input,
    NgTemplateOutlet,
    SearchableSelect,
    Select,
    Textarea,
  ],
  templateUrl: './seller-onboarding.html',
  styleUrl: './seller-onboarding.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SellerOnboarding implements OnDestroy {
  protected readonly activeStep = signal(1);
  protected readonly submitted = signal(false);
  protected readonly isSubmitting = signal(false);
  protected readonly isVerifyingGst = signal(false);
  protected readonly verifiedGstNumber = signal('');
  protected readonly gstVerificationError = signal('');
  protected readonly submissionSuccess = signal('');
  protected readonly values = signal<Record<string, string>>({});
  protected readonly uploadedDocuments = signal<Record<string, File>>({});
  protected readonly existingDocuments = signal<Record<string, string | null>>({});
  protected readonly isEditing = signal(false);
  protected readonly attemptedNext = signal(false);
  /** Name of the document currently shown in the Step 2 preview panel (null = document list). */
  protected readonly previewDocument = signal<string | null>(null);
  /** Signed URL of a saved (S3) document opened in the preview panel. */
  // CHANGED (new): saved documents can be viewed, not only newly selected files.
  private readonly savedDocumentUrl = signal<{ name: string; url: string } | null>(null);
  private savedDocumentRequest: Subscription | null = null;
  /** Document uploads to S3 ("documents/<unique file name>"); null only when constructed without the S3 service. */
  // CHANGED (new)
  private readonly documentUpload: S3FileUpload | null;
  private readonly s3Images: S3ImageService | undefined;
  protected readonly touchedFields = signal<Record<string, boolean>>({});
  protected readonly accuracyConfirmed = signal(true);
  protected readonly businessTypes = signal<SellerFieldOption[]>([]);
  protected readonly countries = signal<SellerFieldOption[]>([]);
  protected readonly states = signal<SellerFieldOption[]>([]);
  // CHANGED (new): Account Type options from the API (value = ACCOUNT_TYPE_ID, label = ACCOUNT_TYPE).
  protected readonly accountTypes = signal<SellerFieldOption[]>([]);
  protected readonly lookupStatus = signal<Record<LookupName, LookupStatus>>({
    businessType: 'loading',
    country: 'loading',
    state: 'success',
    accountType: 'loading',
  });
  // CHANGED (new): one place that maps each lookup to its options signal.
  private readonly lookupSignals: Readonly<Record<LookupName, WritableSignal<SellerFieldOption[]>>> = {
    businessType: this.businessTypes,
    country: this.countries,
    state: this.states,
    accountType: this.accountTypes,
  };
  protected readonly lookupErrors = signal<Partial<Record<LookupName, string>>>({});
  private readonly lookupSubscriptions = new Map<LookupName, Subscription>();
  private submissionSubscription: Subscription | null = null;
  // CHANGED (new): business types changed in another tab (ended in ngOnDestroy).
  private readonly masterDataSubscription?: Subscription;
  private gstVerificationSubscription: Subscription | null = null;
  // CHANGED (new): fields the user typed or picked by hand; a GST lookup never overwrites them while they hold a value.
  private readonly userEditedFields = new Set<string>();
  // CHANGED (new): fields whose current value came from the GST lookup; a new GST number clears only these.
  private readonly gstFilledFields = new Set<string>();
  private createdSeller: {
    sellerId: number;
    userId: number;
    documentId?: number;
    bankDetailId?: number;
  } | null = null;
  private editIdentity: { sellerId: number; userId: number; documentId: number; bankDetailId: number } | null = null;
  private reviewEditRequested = false;
  private requestedDocumentId: number | undefined;
  private requestedBankDetailId: number | undefined;
  private existingSellerPassword = '';
  private documentsUploaded = false;
  private bankDetailsSaved = false;
  private readonly router: Router;
  /**
   * True when the storefront Home is drawn behind the dialog: for a visitor or customer on /sell, never for a signed-in
   * Seller (/seller/onboarding), who must never see the Home screen.
   */
  // CHANGED (new): the Seller's dialog sits over the Seller Center instead (the user's requirement, 2026-12-15).
  protected readonly showsStorefrontBackdrop: Signal<boolean>;

  // CHANGED: a newly selected file, or a saved document shown from its signed S3 URL (`src`).
  protected readonly previewedDocument = computed(() => {
    const name = this.previewDocument();
    const field = this.documentFields.find((item) => item.name === name);
    if (!name || !field) return null;
    const file = this.uploadedDocuments()[name];
    if (file) return { name, label: field.label, file, src: null };
    const saved = this.savedDocumentUrl();
    return saved?.name === name ? { name, label: field.label, file: null, src: saved.url } : null;
  });

  protected readonly steps = [
    'Seller Onboarding',
    'Seller Documents',
    'Seller Bank Details',
    'Review & Submit',
  ];
  

  protected readonly leftFields = computed<SellerFieldDefinition[]>(() => [
    {
      name: 'businessName',
      label: 'Business Name',
      placeholder: 'Enter business name',
      icon: 'business',
    },
    {
      name: 'businessType',
      label: 'Business Type',
      placeholder: 'Select business type',
      icon: 'type',
      type: 'searchable-select',
      options: this.businessTypes(),
    },
    {
      name: 'mobileNumber',
      label: 'Mobile Number',
      placeholder: 'Enter mobile number',
      icon: 'phone',
      type: 'tel',
    },
    { name: 'city', label: 'City', placeholder: 'Enter city', icon: 'location' },
    {
      name: 'country',
      label: 'Country',
      placeholder: 'Select country',
      icon: 'globe',
      type: 'select',
      options: this.countries(),
    },
    {
      name: 'registrationNumber',
      label: 'Business Registration Number',
      placeholder: 'Enter business registration number',
      icon: 'document',
    },
    {
      name: 'contactEmail',
      label: 'Contact Person Email',
      placeholder: 'Enter contact person email',
      icon: 'email',
      type: 'email',
    },
  ]);

  protected readonly rightTopFields: SellerFieldDefinition[] = [
    { name: 'sellerName', label: 'Seller Name', placeholder: 'Enter seller name', icon: 'user' },
    {
      name: 'email',
      label: 'Email',
      placeholder: 'Enter email address',
      icon: 'email',
      type: 'email',
    },
    {
      name: 'businessAddress',
      label: 'Business Address',
      placeholder: 'Enter business address',
      icon: 'location',
      type: 'textarea',
    },
  ];

  protected readonly rightBottomFields: SellerFieldDefinition[] = [
    { name: 'panNumber', label: 'PAN Number', placeholder: 'Enter PAN number', icon: 'card' },
    {
      name: 'contactPersonName',
      label: 'Contact Person Name',
      placeholder: 'Enter contact person name',
      icon: 'user',
    },
    {
      name: 'contactPersonMobile',
      label: 'Contact Person Mobile',
      placeholder: 'Enter mobile number',
      icon: 'phone',
      type: 'tel',
    },
    { name: 'userName', label: 'Account Username', placeholder: 'Choose a username', icon: 'user' },
    {
      name: 'userPassword',
      label: 'Account Password',
      placeholder: 'Choose a password',
      icon: 'card',
      type: 'password',
    },
  ];

  protected readonly documentFields: SellerFieldDefinition[] = [
    {
      name: 'gstCertificate',
      label: 'GST Certificate',
      placeholder: 'Choose Files',
      icon: 'document',
      type: 'file',
    },
    { name: 'panCard', label: 'PAN Card', placeholder: 'Choose Files', icon: 'card', type: 'file' },
    {
      name: 'registrationCertificate',
      label: 'Business Registration Certificate',
      placeholder: 'Choose Files',
      icon: 'business',
      type: 'file',
    },
    {
      name: 'addressProof',
      label: 'Address Proof',
      placeholder: 'Choose Files',
      icon: 'document',
      type: 'file',
    },
    {
      name: 'ownerIdProof',
      label: 'Owner/Director ID Proof',
      placeholder: 'Choose Files',
      icon: 'user',
      type: 'file',
    },
    {
      name: 'bankProof',
      label: 'Bank Proof / Cancelled Cheque',
      placeholder: 'Choose Files',
      icon: 'card',
      type: 'file',
    },
    {
      name: 'supportingDocument',
      label: 'Other Supporting Document',
      placeholder: 'Choose Files',
      icon: 'document',
      type: 'file',
      required: false,
    },
  ];

  // CHANGED: a computed (like leftFields) so the Account Type options follow the API lookup.
  protected readonly bankFields = computed<SellerFieldDefinition[]>(() => [
    {
      name: 'accountHolder',
      label: 'Account Holder Name',
      placeholder: 'Enter account holder name',
      icon: 'user',
    },
    { name: 'bankName', label: 'Bank Name', placeholder: 'Enter bank name', icon: 'business' },
    {
      name: 'branchName',
      label: 'Branch Name',
      placeholder: 'Enter branch name',
      icon: 'business',
    },
    {
      name: 'ifscCode',
      label: 'IFSC Code',
      placeholder: 'Enter IFSC code',
      icon: 'card',
    },
    {
      name: 'accountNumber',
      label: 'Account Number',
      placeholder: 'Enter bank account number',
      icon: 'card',
    },
    {
      name: 'confirmAccountNumber',
      label: 'Confirm Account Number',
      placeholder: 'Enter account number',
      icon: 'card',
    },
    {
      name: 'accountType',
      label: 'Account Type',
      placeholder: 'Select account type',
      icon: 'card',
      type: 'select',
      options: this.accountTypes(),
    },
  ]);

  protected readonly requiredFieldsByStep: Record<number, string[]> = {
    1: [
      'businessName',
      'businessType',
      'mobileNumber',
      'city',
      'country',
      'gstNumber',
      'registrationNumber',
      'contactEmail',
      'sellerName',
      'email',
      'businessAddress',
      'state',
      'pincode',
      'panNumber',
      'contactPersonName',
      'contactPersonMobile',
      'userName',
      'userPassword',
    ],
    2: [
      'gstCertificate',
      'panCard',
      'registrationCertificate',
      'addressProof',
      'ownerIdProof',
      'bankProof',
    ],
    3: [
      'accountHolder',
      'bankName',
      'branchName',
      'ifscCode',
      'accountNumber',
      'confirmAccountNumber',
      'accountType',
    ],
  };

  private readonly requiredMessagesByField: Record<string, string> = {
    businessName: 'Business name is required.',
    businessType: 'Please select a business type.',
    mobileNumber: 'Mobile number is required.',
    city: 'City is required.',
    country: 'Please select a country.',
    gstNumber: 'GST number is required.',
    registrationNumber: 'Business registration number is required.',
    contactEmail: 'Contact person email is required.',
    sellerName: 'Seller name is required.',
    email: 'Email is required.',
    businessAddress: 'Business address is required.',
    state: 'Please select a state.',
    pincode: 'Pincode is required.',
    panNumber: 'PAN number is required.',
    contactPersonName: 'Contact person name is required.',
    contactPersonMobile: 'Contact person mobile is required.',
    userName: 'Account username is required.',
    userPassword: 'Account password is required.',
    accountHolder: 'Account holder name is required.',
    bankName: 'Bank name is required.',
    branchName: 'Branch name is required.',
    ifscCode: 'IFSC code is required.',
    accountNumber: 'Account number is required.',
    confirmAccountNumber: 'Please confirm your account number.',
    accountType: 'Please select an account type.',
  };

  // CHANGED: S3ImageService for the document uploads and previews (always provided by Angular).
  // CHANGED: AuthService, for the session's role (always provided by Angular; without it, no session is assumed).
  // CHANGED: MasterDataSyncService (always provided by Angular): a business type added, changed or deleted in another
  // tab is read again here (without it, the list stays as first read).
  constructor(
    router: Router,
    private readonly sellerOnboarding: SellerOnboardingService,
    private readonly toast: ToastService,
    route?: ActivatedRoute,
    s3Images?: S3ImageService,
    auth?: AuthService,
    masterData?: MasterDataSyncService,
  ) {
    this.router = router;
    this.showsStorefrontBackdrop = computed(
      () => !(auth?.isAuthenticated() && auth.userType()?.toUpperCase() === 'SELLER'),
    );
    // CHANGED (new): quietly, keeping the options and the chosen business type on screen meanwhile; a list still
    // loading is left to finish.
    this.masterDataSubscription = masterData?.changes('businessTypes').subscribe(() => {
      if (this.lookupStatus().businessType !== 'loading') this.loadLookup('businessType', { quiet: true });
    });
    this.s3Images = s3Images;
    this.documentUpload = s3Images ? new S3FileUpload(s3Images, SELLER_DOCUMENT_FOLDER) : null;
    const sellerIdValue = route?.snapshot.queryParamMap.get('sellerId');
    const sellerId = sellerIdValue === null || sellerIdValue === undefined ? NaN : Number(sellerIdValue);
    if (sellerIdValue !== null && sellerIdValue !== undefined) {
      this.isEditing.set(true);
    }
    try {
      const documentId = route?.snapshot.queryParamMap.get('documentId');
      const bankDetailId = route?.snapshot.queryParamMap.get('bankDetailId');
      if (documentId !== null && documentId !== undefined) {
        this.requestedDocumentId = this.toPositiveId(documentId, 'DOCUMENT_ID');
      }
      if (bankDetailId !== null && bankDetailId !== undefined) {
        this.requestedBankDetailId = this.toPositiveId(bankDetailId, 'BANK_DETAIL_ID');
      }
    } catch (error: unknown) {
      this.toast.showError(this.sellerOnboarding.getErrorMessage(error));
      return;
    }
    if (Number.isSafeInteger(sellerId) && sellerId > 0) {
      this.loadExistingSeller(sellerId);
    } else if (sellerIdValue !== null && sellerIdValue !== undefined) {
      this.toast.showError('The seller edit link contains an invalid SELLER_ID.');
    } else {
      this.loadLookup('businessType');
      this.loadLookup('country');
      // CHANGED (new): loaded once with the other lookups; the options stay for every step.
      this.loadLookup('accountType');
    }
  }

  ngOnDestroy(): void {
    this.masterDataSubscription?.unsubscribe();
    for (const subscription of this.lookupSubscriptions.values()) subscription.unsubscribe();
    this.submissionSubscription?.unsubscribe();
    this.savedDocumentRequest?.unsubscribe();
    this.gstVerificationSubscription?.unsubscribe();
  }

  protected valueFor(name: string): string {
    return this.values()[name] ?? '';
  }

  protected gstIsVerified(): boolean {
    const value = this.valueFor('gstNumber').trim().toUpperCase();
    return !!value && this.verifiedGstNumber() === value;
  }

  protected displayValueFor(name: string, options: readonly SellerFieldOption[] = []): string {
    const value = this.valueFor(name);
    return options.find((option) => option.value === value)?.label ?? value;
  }

  protected maskedAccountNumber(): string {
    const accountNumber = this.valueFor('accountNumber');
    return accountNumber ? `•••• •••• ${accountNumber.slice(-4)}` : '';
  }

  protected documentFileNameFor(name: string): string {
    return this.uploadedDocuments()[name]?.name ?? this.existingDocuments()[name] ?? '';
  }

  protected documentStatusFor(name: string): 'uploaded' | null {
    return this.documentFileNameFor(name) ? 'uploaded' : null;
  }

  protected fieldId(name: string): string {
    return `seller-${name}`;
  }

  protected errorFor(name: string): string | null {
    if (this.isEditing() && name === 'userPassword') return null;
    if (!this.attemptedNext() && !this.touchedFields()[name] && !this.valueFor(name).trim())
      return null;
    return this.errorForStep(name, this.activeStep());
  }

  protected markTouched(name: string): void {
    this.touchedFields.update((current) => ({ ...current, [name]: true }));
  }

  private errorForStep(name: string, step: number): string | null {
    const value = this.valueFor(name).trim();
    if (!value) {
      return this.requiredFieldsByStep[step]?.includes(name)
        ? (this.requiredMessagesByField[name] ?? 'This field is required.')
        : null;
    }

    switch (name) {
      case 'email':
      case 'contactEmail':
        return this.isValidEmail(value) ? null : 'Please enter a valid email address.';
      case 'mobileNumber':
      case 'contactPersonMobile':
        return this.isValidMobileNumber(value)
          ? null
          : 'Please enter a valid 10-digit mobile number.';
      case 'pincode':
        return /^[1-9]\d{5}$/.test(value) ? null : 'Please enter a valid 6-digit PIN code.';
      case 'panNumber':
        return this.isValidPan(value)
          ? null
          : 'Please enter a valid PAN number (e.g., ABCDE1234F).';
      // CHANGED: accountType is now an ACCOUNT_TYPE_ID from the API, validated like businessType.
      case 'businessType':
      case 'accountType': {
        const id = Number(value);
        return this.isValidOption(name, value) && Number.isSafeInteger(id) && id > 0
          ? null
          : 'Please select a valid option.';
      }
      case 'country':
        return this.isValidOption(name, value) ? null : 'Please select a valid option.';
      case 'state': {
        const id = Number(value);
        return this.isValidOption(name, value) && Number.isSafeInteger(id) && id > 0
          ? null
          : 'Please select a valid option.';
      }
      case 'accountNumber':
        return /^\d+$/.test(value) ? null : 'Account number must contain digits only.';
      case 'confirmAccountNumber':
        return this.valueFor('accountNumber').trim() === value
          ? null
          : 'Account numbers do not match.';
      case 'ifscCode':
        return /^[A-Z]{4}0[A-Z0-9]{6}$/.test(value.toUpperCase())
          ? null
          : 'Please enter a valid 11-character IFSC code.';
      case 'registrationNumber':
        return null;
      default:
        return null;
    }
  }

  private isValidEmail(value: string): boolean {
    return /^[A-Z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Z0-9!#$%&'*+/=?^_`{|}~-]+)*@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+$/i.test(
      value,
    );
  }

  private isValidMobileNumber(value: string): boolean {
    return /^[6-9]\d{9}$/.test(value);
  }

  private isValidPan(value: string): boolean {
    const normalized = value.toUpperCase();
    return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(normalized);
  }

  private isValidOption(name: string, value: string): boolean {
    // CHANGED: every dropdown here is an API lookup, so its options come from lookupOptions().
    const options = this.isLookupName(name) ? this.lookupOptions(name) : [];
    return options.some((option) => option.value === value);
  }

  // CHANGED: `quiet` (master data changed in another tab) keeps the options on screen while they are read again; if
  // that read fails, a list on screen stays as it was.
  protected loadLookup(name: LookupName, { quiet = false }: { quiet?: boolean } = {}): void {
    this.lookupSubscriptions.get(name)?.unsubscribe();
    this.lookupSubscriptions.delete(name);
    const clearError = (): void =>
      this.lookupErrors.update((errors) => {
        const { [name]: _removed, ...remaining } = errors;
        return remaining;
      });
    if (!quiet) clearError();

    const countryId = this.valueFor('country');
    if (name === 'state' && !countryId) {
      this.states.set([]);
      this.lookupStatus.update((status) => ({ ...status, state: 'success' }));
      return;
    }

    if (!quiet) this.lookupStatus.update((status) => ({ ...status, [name]: 'loading' }));

    const request =
      name === 'businessType'
        ? this.sellerOnboarding.getBusinessTypes()
        : name === 'country'
          ? this.sellerOnboarding.getCountries()
          : name === 'accountType'
            ? this.sellerOnboarding.getBankAccountTypes()
            : this.sellerOnboarding.getStates(countryId);
    const subscription = request.subscribe({
      next: (options) => {
        // CHANGED: every lookup uses its API IDs as values; lookupSignals picks the options signal.
        this.lookupSignals[name].set(this.toFieldOptions(options, true));
        if (quiet) clearError();
        this.lookupStatus.update((status) => ({ ...status, [name]: 'success' }));
      },
      error: (error: unknown) => {
        if (quiet && this.lookupStatus()[name] === 'success') return;
        this.lookupErrors.update((errors) => ({
          ...errors,
          [name]: this.sellerOnboarding.getErrorMessage(error),
        }));
        this.lookupStatus.update((status) => ({ ...status, [name]: 'error' }));
      },
    });
    this.lookupSubscriptions.set(name, subscription);
  }

  private loadExistingSeller(sellerId: number): void {
    this.editIdentity = null;
    this.createdSeller = null;
    this.reviewEditRequested = false;
    this.values.set({});
    this.userEditedFields.clear();
    this.gstFilledFields.clear();
    this.existingDocuments.set({});
    this.isSubmitting.set(true);
    this.submissionSubscription?.unsubscribe();
    this.submissionSubscription = this.sellerOnboarding
      .getSeller(sellerId)
      .pipe(
        switchMap((seller) =>
          forkJoin({
            seller: of(seller),
            documents: this.sellerOnboarding.getSellerDocumentsForSeller(
              sellerId,
              this.requestedDocumentId ?? this.optionalRecordId(seller, 'DOCUMENT_ID'),
            ),
            bank: this.sellerOnboarding.getSellerBankDetailsForSeller(
              sellerId,
              this.requestedBankDetailId ?? this.optionalRecordId(seller, 'BANK_DETAIL_ID'),
            ),
            businessTypes: this.sellerOnboarding.getBusinessTypes(),
            countries: this.sellerOnboarding.getCountries(),
            // CHANGED (new): account types load with the other lookups so the saved type can be preselected.
            accountTypes: this.sellerOnboarding.getBankAccountTypes(),
          }),
        ),
        switchMap((records) => {
          const businessTypes = this.toFieldOptions(records.businessTypes, true);
          const countries = this.toFieldOptions(records.countries, true);
          const countryId = this.matchOptionValue(records.seller['COUNTRY'], countries, 'country');
          return this.sellerOnboarding.getStates(countryId).pipe(
            map((states) => ({
              ...records,
              businessTypes,
              countries,
              states: this.toFieldOptions(states, true),
              accountTypes: this.toFieldOptions(records.accountTypes, true),
            })),
          );
        }),
        tap(({ seller, documents, bank, businessTypes, countries, states, accountTypes }) => {
          const sellerIdFromRecord = this.toPositiveId(seller['SELLER_ID'], 'SELLER_ID');
          const userId = this.toPositiveId(seller['USER_ID'], 'USER_ID');
          const documentId = this.toPositiveId(documents['DOCUMENT_ID'], 'DOCUMENT_ID');
          const bankDetailId = this.toPositiveId(bank['BANK_DETAIL_ID'], 'BANK_DETAIL_ID');
          this.businessTypes.set(businessTypes);
          this.countries.set(countries);
          this.states.set(states);
          this.accountTypes.set(accountTypes);
          this.lookupStatus.set({
            businessType: 'success',
            country: 'success',
            state: 'success',
            accountType: 'success',
          });

          const values: Record<string, string> = {
            businessName: this.recordText(seller, 'BUSINESS_NAME'),
            sellerName: this.recordText(seller, 'SELLER_NAME'),
            businessType: this.matchOptionValue(seller['BUSINESS_TYPE'], businessTypes, 'business type'),
            email: this.recordText(seller, 'EMAIL'),
            mobileNumber: this.recordText(seller, 'MOBILE_NUMBER'),
            businessAddress: this.recordText(seller, 'BUSINESS_ADDRESS'),
            city: this.recordText(seller, 'CITY'),
            state: this.matchOptionValue(seller['STATE'], states, 'state'),
            country: this.matchOptionValue(seller['COUNTRY'], countries, 'country'),
            pincode: this.recordText(seller, 'PINCODE'),
            gstNumber: this.recordText(seller, 'GST_NUMBER'),
            panNumber: this.recordText(seller, 'PAN_NUMBER'),
            registrationNumber: this.recordText(seller, 'BUSINESS_REGISTRATION_NUMBER'),
            contactPersonName: this.recordText(seller, 'CONTACT_PERSON_NAME'),
            contactPersonMobile: this.recordText(seller, 'CONTACT_PERSON_MOBILE'),
            contactEmail: this.recordText(seller, 'CONTACT_PERSON_EMAIL'),
            userName: this.recordText(seller, 'USER_NAME'),
            userPassword: '',
            accountHolder: this.recordText(bank, 'ACCOUNT_HOLDER_NAME'),
            bankName: this.recordText(bank, 'BANK_NAME'),
            branchName: this.recordText(bank, 'BRANCH_NAME'),
            accountNumber: this.recordText(bank, 'ACCOUNT_NUMBER'),
            confirmAccountNumber: this.recordText(bank, 'ACCOUNT_NUMBER'),
            ifscCode: this.recordText(bank, 'IFSC_CODE'),
            // CHANGED: preselects the saved ACCOUNT_TYPE_ID (or ACCOUNT_TYPE) among the API options.
            accountType: this.matchOptionValue(
              bank['ACCOUNT_TYPE_ID'] ?? bank['ACCOUNT_TYPE'],
              accountTypes,
              'account type',
            ),
          };
          const existingDocuments = Object.fromEntries(
            Object.entries(DOCUMENT_FIELD_MAP).map(([field, key]) => {
              const filename = this.recordText(documents, key);
              return [field, filename || null];
            }),
          );
          for (const [field, filename] of Object.entries(existingDocuments)) {
            if (filename) values[field] = filename;
          }
          this.values.set(values);
          this.existingDocuments.set(existingDocuments);
          this.lookupErrors.set({});
          this.editIdentity = { sellerId: sellerIdFromRecord, userId, documentId, bankDetailId };
          this.existingSellerPassword = this.recordText(seller, 'USER_PASSWORD');
          this.createdSeller = { sellerId: sellerIdFromRecord, userId, documentId, bankDetailId };
          this.documentsUploaded = true;
          this.bankDetailsSaved = true;
          this.isEditing.set(true);
        }        ),
        catchError((error: unknown) => {
          this.toast.showError(this.sellerOnboarding.getErrorMessage(error));
          return EMPTY;
        }),
        finalize(() => this.isSubmitting.set(false)),
      )
      .subscribe();
  }

  private recordText(record: Record<string, unknown>, key: string): string {
    const value = record[key];
    return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  }

  private toPositiveId(value: unknown, key: string): number {
    const id = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
    if (!Number.isSafeInteger(id) || id <= 0) {
      throw new Error(`The seller edit response is missing a valid ${key}.`);
    }
    return id;
  }

  private optionalRecordId(record: Record<string, unknown>, key: string): number | undefined {
    const value = record[key];
    if (value === undefined || value === null || value === '') return undefined;
    return this.toPositiveId(value, key);
  }

  private matchOptionValue(value: unknown, options: readonly SellerFieldOption[], label: string): string {
    const candidate = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
    const match = options.find(
      (option) => option.value === candidate || option.label.toLowerCase() === candidate.toLowerCase(),
    );
    if (!match) throw new Error(`The seller edit response contains an unknown ${label}.`);
    return match.value;
  }

  protected isLookupDisabled(fieldName: string): boolean {
    return (
      this.isLookupName(fieldName) &&
      (this.lookupStatus()[fieldName] !== 'success' ||
        this.lookupOptions(fieldName).length === 0 ||
        (fieldName === 'state' && !this.valueFor('country')))
    );
  }

  protected lookupPlaceholder(fieldName: string, fallback: string): string {
    if (!this.isLookupName(fieldName)) return fallback;
    const status = this.lookupStatus()[fieldName];
    if (status === 'loading') return 'Loading options…';
    if (status === 'error') return 'Options unavailable';
    if (fieldName === 'state' && !this.valueFor('country')) return 'Select country first';
    if (this.lookupOptions(fieldName).length === 0) return 'No options available';
    return fallback;
  }

  protected lookupErrorFor(fieldName: string): string | null {
    if (!this.isLookupName(fieldName)) return null;
    return (
      this.lookupErrors()[fieldName] ??
      (this.lookupStatus()[fieldName] === 'success' && this.lookupOptions(fieldName).length === 0
        ? 'No options are currently available.'
        : null)
    );
  }

  private isLookupName(name: string): name is LookupName {
    return name === 'businessType' || name === 'country' || name === 'state' || name === 'accountType';
  }

  private lookupOptions(name: LookupName): readonly SellerFieldOption[] {
    return this.lookupSignals[name]();
  }

  private toFieldOptions(
    options: readonly SellerLookupOption[],
    useIdsAsValues: boolean,
  ): SellerFieldOption[] {
    return options.map(({ id, name }) => ({ label: name, value: useIdsAsValues ? id : name }));
  }

  protected updateValue(name: string, event: Event): void {
    if (this.isSubmitting()) return;
    const element = event.target;
    if (
      element instanceof HTMLInputElement ||
      element instanceof HTMLSelectElement ||
      element instanceof HTMLTextAreaElement
    ) {
      const value =
        element instanceof HTMLInputElement && element.type === 'file'
          ? (element.files?.[0]?.name ?? '')
          : element.value;
      const previousValue = this.valueFor(name);
      this.values.update((current) => ({ ...current, [name]: value }));
      if (name === 'gstNumber' && previousValue.trim().toUpperCase() !== value.trim().toUpperCase()) {
        this.gstVerificationSubscription?.unsubscribe();
        this.isVerifyingGst.set(false);
        this.gstVerificationError.set('');
        const wasVerified = this.verifiedGstNumber() !== '';
        this.verifiedGstNumber.set('');
        // CHANGED: clears only what the previous GST lookup filled in; values the user entered stay.
        if (wasVerified) this.clearGstFilledFields();
      }
      if (previousValue !== value) {
        if (this.hasPersistedField(name)) this.reviewEditRequested = true;
        if (this.bankFields().some((field) => field.name === name)) this.bankDetailsSaved = false;
        this.markUserEdited(name);
      }
      if (name === 'country') {
        this.gstFilledFields.delete('state');
        this.values.update((current) => ({ ...current, state: '' }));
        this.states.set([]);
        this.loadLookup('state');
      }
    }
  }

  protected verifyGst(): void {
    if (this.isVerifyingGst()) return;
    const gst = this.valueFor('gstNumber').trim().toUpperCase();
    if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gst)) {
      const message = 'Enter a valid 15-character GST number before verification.';
      this.gstVerificationError.set(message);
      this.toast.showError(message);
      return;
    }

    this.gstVerificationSubscription?.unsubscribe();
    this.gstVerificationError.set('');
    this.isVerifyingGst.set(true);
    this.gstVerificationSubscription = this.sellerOnboarding.verifyGstin(gst).pipe(
      switchMap((response) => {
        if (response?.STATUS?.trim().toUpperCase() !== 'SUCCESS') {
          throw new Error(response?.MESSAGE?.trim() || 'GST number verification failed.');
        }
        if (!response.DATA || typeof response.DATA !== 'object') {
          throw new Error('GST verification returned incomplete business details.');
        }
        if (![response.DATA.BUSINESS_NAME, response.DATA.BUSINESS_ADDRESS, response.DATA.CITY,
          response.DATA.STATE, response.DATA.COUNTRY].some((value) => value !== undefined && value !== null && String(value).trim())) {
          throw new Error('GST verification returned incomplete business details.');
        }
        if (response.DATA.GST_NUMBER && response.DATA.GST_NUMBER.toUpperCase() !== gst) {
          throw new Error('The verification response does not match the entered GST number.');
        }
        return this.patchGstDetails(response.DATA, gst);
      }),
      catchError((error: unknown) => {
        const message = this.sellerOnboarding.getErrorMessage(error);
        this.gstVerificationError.set(message);
        this.toast.showError(message);
        return EMPTY;
      }),
      finalize(() => this.isVerifyingGst.set(false)),
    ).subscribe();
  }

  // CHANGED: fills each field on its own, and only when the user has not entered a value there and the API
  // sent a non-blank one (null, empty or missing API values never clear the form).
  private patchGstDetails(data: GstVerificationData, gst: string): Observable<void> {
    const apply = (countryValue = '', stateValue = '') => {
      const patch: Record<string, string> = { gstNumber: gst };
      const fill = (name: string, value: unknown) => {
        const text = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
        if (text && !this.keepsUserValue(name)) patch[name] = text;
      };
      fill('businessName', data.BUSINESS_NAME);
      fill('businessAddress', data.BUSINESS_ADDRESS);
      fill('city', data.CITY);
      fill('pincode', data.PINCODE);
      const keptCountry = this.keptCountry();
      if (keptCountry === null) fill('country', countryValue);
      // The API's State belongs to the API's Country: it fills in only when the form has that Country.
      if ((keptCountry ?? countryValue) === countryValue) fill('state', stateValue);
      for (const name of Object.keys(patch)) if (name !== 'gstNumber') this.gstFilledFields.add(name);
      this.values.update((current) => ({ ...current, ...patch }));
      this.verifiedGstNumber.set(gst);
      this.gstVerificationError.set('');
      this.toast.showSuccess('GST number verified successfully. Business details have been populated.');
    };

    const countriesRequest = this.lookupStatus().country === 'success'
      ? of(this.countries())
      : this.sellerOnboarding.getCountries().pipe(tap((options) => {
          const fieldOptions = this.toFieldOptions(options, true);
          this.countries.set(fieldOptions);
          this.lookupStatus.update((status) => ({ ...status, country: 'success' }));
        }), map((options) => this.toFieldOptions(options, true)));
    return countriesRequest.pipe(switchMap((countries) => {
      const countryId = data.COUNTRY === undefined || data.COUNTRY === null ? '' : String(data.COUNTRY);
      const country = countries.find((option) => option.value === countryId ||
        (!!data.COUNTRY_NAME && option.label.toLowerCase() === data.COUNTRY_NAME.toLowerCase()));
      if (!country) { apply(); return of(void 0); }
      // CHANGED: the States load only when the API's State can fill in (the user kept no State, nor another Country).
      const hasState = [data.STATE, data.STATE_NAME].some((value) => value !== undefined && value !== null && String(value).trim());
      if (!hasState || this.keepsUserValue('state') || (this.keptCountry() ?? country.value) !== country.value) {
        apply(country.value);
        return of(void 0);
      }
      this.states.set([]);
      this.lookupStatus.update((status) => ({ ...status, state: 'loading' }));
      return this.sellerOnboarding.getStates(country.value).pipe(
        tap((options) => {
          // CHANGED (new): the user picked another Country meanwhile; its own State lookup fills the list.
          if ((this.keptCountry() ?? country.value) !== country.value) { apply(country.value); return; }
          const fieldOptions = this.toFieldOptions(options, true);
          this.states.set(fieldOptions);
          this.lookupStatus.update((status) => ({ ...status, state: 'success' }));
          const state = fieldOptions.find((option) => option.value === String(data.STATE) ||
            (!!data.STATE_NAME && option.label.toLowerCase() === data.STATE_NAME.toLowerCase()));
          apply(country.value, state?.value ?? '');
        }),
        map(() => void 0),
      );
    }));
  }

  /** True when the field holds a value the user typed or picked by hand (a blank field takes the API's value). */
  // CHANGED (new)
  private keepsUserValue(name: string): boolean {
    return this.userEditedFields.has(name) && !!this.valueFor(name).trim();
  }

  /**
   * The Country the form keeps over the GST lookup's: the user's own, or the one a State picked by hand belongs to.
   * null when the lookup may set the Country.
   */
  // CHANGED (new)
  private keptCountry(): string | null {
    return this.keepsUserValue('country') || this.keepsUserValue('state') ? this.valueFor('country') : null;
  }

  // CHANGED (new): a value the user enters is theirs from now on; it no longer counts as filled by the GST lookup.
  private markUserEdited(name: string): void {
    if (name === 'gstNumber') return;
    this.userEditedFields.add(name);
    this.gstFilledFields.delete(name);
  }

  // CHANGED (new): a new GST number clears the previous lookup's values only; a State picked by hand keeps its
  // Country, and clearing the Country clears its State (as choosing another Country does).
  private clearGstFilledFields(): void {
    if (this.keepsUserValue('state')) this.gstFilledFields.delete('country');
    if (this.gstFilledFields.has('country')) this.gstFilledFields.add('state');
    const cleared = Object.fromEntries([...this.gstFilledFields].map((name) => [name, '']));
    this.gstFilledFields.clear();
    this.values.update((current) => ({ ...current, ...cleared }));
  }

  protected updateSearchableValue(name: string, value: string): void {
    if (this.isSubmitting()) return;
    if (this.valueFor(name) !== value && this.hasPersistedField(name)) this.reviewEditRequested = true;
    if (this.valueFor(name) !== value) this.markUserEdited(name);
    this.values.update((current) => ({ ...current, [name]: value }));
    this.markTouched(name);
  }

  protected updateDocument(name: string, file: File): void {
    if (this.isSubmitting()) return;
    // CHANGED (new): the document's unique S3 file name is fixed now; its upload uses the same name.
    this.documentUpload?.fileName(file);
    this.uploadedDocuments.update((current) => ({ ...current, [name]: file }));
    this.values.update((current) => ({ ...current, [name]: file.name }));
    this.documentsUploaded = false;
    if (this.createdSeller?.documentId) this.reviewEditRequested = true;
  }

  // CHANGED: a saved S3 document opens too, from its signed URL (S3ImageService, cached until it expires).
  protected openPreview(name: string): void {
    if (this.uploadedDocuments()[name]) {
      this.previewDocument.set(name);
      return;
    }
    const key = this.existingDocuments()[name];
    if (!key || !isS3ImageKey(key) || !this.s3Images) return;
    this.savedDocumentRequest?.unsubscribe();
    this.savedDocumentRequest = this.s3Images.imageUrl(key).subscribe({
      next: (url) => {
        this.savedDocumentUrl.set({ name, url });
        this.previewDocument.set(name);
      },
      error: () => this.toast.showError('The document could not be loaded. Please try again.'),
    });
  }

  /**
   * The preview's Close: the document list of this step shows again (the documents, and the step, stay as they were).
   * A saved document still being opened is not shown afterwards.
   */
  // CHANGED (new)
  protected closePreview(): void {
    this.savedDocumentRequest?.unsubscribe();
    this.previewDocument.set(null);
  }

  /** True when the document has something to preview (a selected file or a saved S3 document). */
  // CHANGED (new)
  protected canPreview(name: string): boolean {
    return !!this.uploadedDocuments()[name] || isS3ImageKey(this.existingDocuments()[name]);
  }

  protected removeDocument(name: string): void {
    if (this.isSubmitting()) return;
    this.uploadedDocuments.update(({ [name]: _removed, ...rest }) => rest);
    this.existingDocuments.update((current) => ({ ...current, [name]: null }));
    this.values.update(({ [name]: _removed, ...rest }) => rest);
    this.documentsUploaded = false;
    if (this.createdSeller?.documentId) this.reviewEditRequested = true;
    this.markTouched(name);
    this.previewDocument.set(null);
  }

  protected continue(): void {
    if (this.isSubmitting()) return;
    if (this.isEditing() && !this.createdSeller) {
      this.toast.showError('Existing seller details could not be loaded. Check the seller record IDs and try again.');
      return;
    }
    this.attemptedNext.set(true);
    // CHANGED: closePreview, which also drops a saved document still opening (it opened later on the next step).
    this.closePreview();
    for (let step = 1; step <= this.activeStep(); step += 1) {
      const requiredFields = (this.requiredFieldsByStep[step] ?? []).filter(
        (name) =>
          !(this.isEditing() && step === 1 && name === 'userPassword') &&
          !(this.isEditing() && step === 2 && name in DOCUMENT_FIELD_MAP),
      );
      const hasErrors = requiredFields.some(
        (name) => this.errorForStep(name, step) !== null,
      );
      if (hasErrors) {
        this.activeStep.set(step);
        return;
      }
    }
    if (this.activeStep() === 4 && !this.accuracyConfirmed()) return;
    if (this.activeStep() === 1) {
      this.submitOnboarding();
      return;
    }
    if (this.activeStep() === 2) {
      this.submitDocuments();
      return;
    }
    if (this.activeStep() === 3) {
      this.saveBankDetails();
      return;
    }
    this.submitApplication();
  }

  private submitOnboarding(): void {
    if (this.isEditing()) {
      this.advanceStep();
      return;
    }
    if (this.createdSeller) {
      this.advanceStep();
      return;
    }
    this.runStepRequest(
      this.sellerOnboarding.submitWithResult(this.createOnboardingPayload()),
      (result) => {
        this.createdSeller = result;
        this.syncEditIdentity();
        this.advanceStep();
      },
      () => 'Seller onboarding details saved successfully.',
    );
  }

  private submitDocuments(): void {
    if (!this.createdSeller) {
      this.toast.showError('Complete seller onboarding before submitting documents.');
      return;
    }
    if (this.isEditing()) {
      this.advanceStep();
      return;
    }
    if (this.createdSeller.documentId !== undefined) {
      this.documentsUploaded = true;
      this.advanceStep();
      return;
    }
    if (this.documentsUploaded) {
      this.advanceStep();
      return;
    }
    const { sellerId } = this.createdSeller;
    this.runStepRequest(
      // CHANGED: the selected documents are uploaded to S3 first; seller_docs/insert gets their keys.
      this.uploadDocumentFiles().pipe(
        switchMap((documentKeys) => this.sellerOnboarding.uploadDocuments(documentKeys, sellerId)),
      ),
      (result) => {
        this.createdSeller = { ...this.createdSeller!, documentId: result.documentId };
        this.documentsUploaded = true;
        this.syncEditIdentity();
        this.advanceStep();
      },
      (result) => result.message,
    );
  }

  private saveBankDetails(): void {
    if (!this.createdSeller || (!this.isEditing() && !this.documentsUploaded)) {
      this.toast.showError('Complete seller onboarding and document submission first.');
      return;
    }
    if (this.isEditing()) {
      this.advanceStep();
      return;
    }
    if (this.createdSeller.bankDetailId !== undefined) {
      this.bankDetailsSaved = true;
      this.advanceStep();
      return;
    }
    if (this.bankDetailsSaved) {
      this.advanceStep();
      return;
    }
    const { sellerId } = this.createdSeller;
    this.runStepRequest(
      this.sellerOnboarding.saveBankDetails(this.createBankDetails(), sellerId),
      (result) => {
        this.createdSeller = { ...this.createdSeller!, bankDetailId: result.bankDetailId };
        this.bankDetailsSaved = true;
        this.syncEditIdentity();
        this.advanceStep();
      },
      (result) => result.message,
    );
  }

  private submitApplication(): void {
    const updating = this.shouldSubmitUpdates();
    if (
      !this.createdSeller ||
      (!updating && (!this.documentsUploaded || !this.bankDetailsSaved))
    ) {
      if (this.isEditing()) {
        this.toast.showError('Existing seller details could not be loaded. Check the seller record IDs and try again.');
      }
      return;
    }
    if (updating) {
      this.submitEditUpdates();
      return;
    }
    this.values.update(({ userPassword: _password, ...remaining }) => remaining);
    this.existingSellerPassword = '';
    this.submissionSuccess.set('Your seller application was submitted successfully.');
    this.submitted.set(true);
  }

  private submitEditUpdates(): void {
    if (!this.editIdentity) {
      this.toast.showError(
        'The seller USER_ID or seller, document, or bank record IDs are missing; updates cannot be submitted.',
      );
      return;
    }

    // CHANGED: a guest applicant (/sell, no session) editing the records they created in this session
    // passes their own USER_ID for UPDATED_BY. Editing an existing seller (?sellerId=) still needs a session.
    const applicantUserId = this.isEditing() ? undefined : this.editIdentity.userId;
    // CHANGED: newly selected documents are uploaded to S3 before any update, so a failed upload changes nothing;
    // seller_docs/update gets their keys (and the saved value of every other document).
    const updates = this.uploadDocumentFiles().pipe(
      concatMap((documentKeys) =>
        this.sellerOnboarding.updateSeller(this.createSellerUpdatePayload(), applicantUserId).pipe(
          concatMap(() =>
            this.sellerOnboarding.updateDocuments(this.createDocumentsUpdatePayload(documentKeys), applicantUserId),
          ),
        ),
      ),
      concatMap(() => this.sellerOnboarding.updateBankDetails(this.createBankUpdatePayload(), applicantUserId)),
      map(() => 'Seller, documents, and bank details were updated successfully.'),
    );

    this.runStepRequest(
      updates,
      () => {
        this.values.update(({ userPassword: _password, ...remaining }) => remaining);
        this.existingSellerPassword = '';
        this.submissionSuccess.set('Seller, documents, and bank details were updated successfully.');
        this.submitted.set(true);
      },
      (message) => message,
    );
  }

  private runStepRequest<T>(
    request: Observable<T>,
    onSuccess: (result: T) => void,
    successMessage: (result: T) => string,
  ): void {
    if (this.isSubmitting()) return;
    this.isSubmitting.set(true);
    this.submissionSubscription?.unsubscribe();
    this.submissionSubscription = request
      .pipe(
        tap((result) => this.toast.showSuccess(successMessage(result))),
        catchError((error: unknown) => {
          this.toast.showError(this.sellerOnboarding.getErrorMessage(error));
          return EMPTY;
        }),
        finalize(() => this.isSubmitting.set(false)),
      )
      .subscribe(onSuccess);
  }

  private advanceStep(): void {
    this.attemptedNext.set(false);
    this.activeStep.update((step) => Math.min(step + 1, this.steps.length));
  }

  private syncEditIdentity(): void {
    const seller = this.createdSeller;
    if (
      seller &&
      Number.isSafeInteger(seller.userId) &&
      seller.userId > 0 &&
      typeof seller.documentId === 'number' &&
      Number.isSafeInteger(seller.documentId) &&
      seller.documentId > 0 &&
      typeof seller.bankDetailId === 'number' &&
      Number.isSafeInteger(seller.bankDetailId) &&
      seller.bankDetailId > 0
    ) {
      this.editIdentity = {
        sellerId: seller.sellerId,
        userId: seller.userId,
        documentId: seller.documentId,
        bankDetailId: seller.bankDetailId,
      };
    }
  }

  private hasPersistedField(name: string): boolean {
    if (!this.createdSeller) return false;
    if (this.bankFields().some((field) => field.name === name)) {
      return this.createdSeller.bankDetailId !== undefined;
    }
    if (name in DOCUMENT_FIELD_MAP) return this.createdSeller.documentId !== undefined;
    return true;
  }

  protected shouldSubmitUpdates(): boolean {
    return this.isEditing() || this.reviewEditRequested;
  }

  private createOnboardingPayload(): SellerOnboardingPayload {
    const value = (name: string) => this.valueFor(name).trim();
    return {
      BUSINESS_NAME: value('businessName'),
      SELLER_NAME: value('sellerName'),
      BUSINESS_TYPE: Number(value('businessType')),
      EMAIL: value('email'),
      MOBILE_NUMBER: Number(value('mobileNumber')),
      BUSINESS_ADDRESS: value('businessAddress'),
      CITY: value('city'),
      STATE: Number(value('state')),
      COUNTRY: Number(value('country')),
      PINCODE: value('pincode'),
      GST_NUMBER: value('gstNumber').toUpperCase(),
      PAN_NUMBER: value('panNumber').toUpperCase(),
      BUSINESS_REGISTRATION_NUMBER: value('registrationNumber'),
      CONTACT_PERSON_NAME: value('contactPersonName'),
      CONTACT_PERSON_MOBILE: Number(value('contactPersonMobile')),
      CONTACT_PERSON_EMAIL: value('contactEmail'),
      USER_NAME: value('userName'),
      USER_PASSWORD: value('userPassword'),
      // CHANGED: CREATED_BY was removed; the seller_onboarding/insert payload no longer includes it.
    };
  }

  private createSellerUpdatePayload(): Omit<SellerOnboardingUpdatePayload, 'UPDATED_BY'> {
    const identity = this.editIdentity;
    if (!identity) throw new Error('Seller edit identifiers are unavailable.');
    const value = (name: string) => this.valueFor(name).trim();
    const businessTypeId = Number(value('businessType'));
    if (!Number.isSafeInteger(businessTypeId) || businessTypeId <= 0) {
      throw new Error('Select a valid business type before submitting seller details.');
    }
    const stateId = Number(value('state'));
    if (!this.isValidOption('state', value('state')) || !Number.isSafeInteger(stateId) || stateId <= 0) {
      throw new Error('Select a valid state before submitting seller details.');
    }
    const countryId = Number(value('country'));
    if (
      !this.isValidOption('country', value('country')) ||
      !Number.isSafeInteger(countryId) ||
      countryId <= 0
    ) {
      throw new Error('Select a valid country before submitting seller details.');
    }
    return {
      SELLER_ID: identity.sellerId,
      BUSINESS_NAME: value('businessName'),
      SELLER_NAME: value('sellerName'),
      BUSINESS_TYPE: businessTypeId,
      EMAIL: value('email'),
      MOBILE_NUMBER: Number(value('mobileNumber')),
      BUSINESS_ADDRESS: value('businessAddress'),
      CITY: value('city'),
      STATE: stateId,
      COUNTRY: countryId,
      PINCODE: value('pincode'),
      GST_NUMBER: value('gstNumber').toUpperCase(),
      PAN_NUMBER: value('panNumber').toUpperCase(),
      BUSINESS_REGISTRATION_NUMBER: value('registrationNumber'),
      CONTACT_PERSON_NAME: value('contactPersonName'),
      CONTACT_PERSON_MOBILE: Number(value('contactPersonMobile')),
      CONTACT_PERSON_EMAIL: value('contactEmail'),
      USER_ID: identity.userId,
      USER_NAME: value('userName'),
      USER_PASSWORD: value('userPassword') || this.existingSellerPassword,
    };
  }

  // CHANGED: a newly uploaded document is sent as its S3 key (it used to be its local file name); any other document
  // keeps its saved value.
  private createDocumentsUpdatePayload(
    documentKeys: Readonly<Record<string, string>>,
  ): Omit<SellerDocumentsUpdatePayload, 'UPDATED_BY'> {
    const identity = this.editIdentity;
    if (!identity) throw new Error('Document edit identifiers are unavailable.');
    const valueForDocument = (field: keyof typeof DOCUMENT_FIELD_MAP) =>
      documentKeys[field] ?? this.existingDocuments()[field] ?? null;
    return {
      DOCUMENT_ID: identity.documentId,
      GST_CERTIFICATE: valueForDocument('gstCertificate'),
      PAN_CARD: valueForDocument('panCard'),
      BUSINESS_REGISTRATION_CERTIFICATE: valueForDocument('registrationCertificate'),
      ADDRESS_PROOF: valueForDocument('addressProof'),
      OWNER_DIRECTOR_ID_PROOF: valueForDocument('ownerIdProof'),
      BANK_PROOF: valueForDocument('bankProof'),
      OTHER_SUPPORTING_DOCUMENT: valueForDocument('supportingDocument'),
      SELLER_ID: identity.sellerId,
    };
  }

  /**
   * Uploads every selected document to S3 (in parallel) and returns their keys by field. Each file keeps the unique
   * name fixed when it was selected, and a file uploaded by an earlier attempt is not uploaded again. Every upload
   * runs to the end (so the ones that worked are kept for a retry); if any was rejected, this fails with each
   * rejected document's name and the API's reason (e.g. a file type the storage does not accept).
   */
  // CHANGED (new)
  private uploadDocumentFiles(): Observable<Record<string, string>> {
    const files = Object.entries(this.uploadedDocuments());
    if (!files.length) return of({});
    const upload = this.documentUpload;
    const s3Images = this.s3Images;
    if (!upload || !s3Images) return throwError(() => new Error('Documents cannot be uploaded right now.'));
    return forkJoin(
      files.map(([field, file]) =>
        upload.upload(file).pipe(
          map((key) => ({ field, key, error: null as string | null })),
          catchError((error: unknown) => {
            const label = this.documentFields.find((item) => item.name === field)?.label ?? 'document';
            return of({ field, key: '', error: s3Images.uploadErrorMessage(error, `The ${label}`) });
          }),
        ),
      ),
    ).pipe(
      map((results) => {
        const failed = results.filter((result) => result.error !== null);
        if (failed.length) throw new Error(failed.map((result) => result.error).join(' '));
        return Object.fromEntries(results.map((result) => [result.field, result.key]));
      }),
    );
  }

  // Shared by the bank insert and update payloads.
  private createBankDetails(): SellerBankDetails {
    const value = (name: string) => this.valueFor(name).trim();
    // CHANGED: ACCOUNT_TYPE is the ACCOUNT_TYPE_ID selected in the dropdown (was hardcoded 1/2).
    const accountTypeId = Number(value('accountType'));
    if (!this.isValidOption('accountType', value('accountType')) || !Number.isSafeInteger(accountTypeId) || accountTypeId <= 0) {
      throw new Error('Select a valid account type before submitting bank details.');
    }
    return {
      ACCOUNT_HOLDER_NAME: value('accountHolder'),
      BANK_NAME: value('bankName'),
      BRANCH_NAME: value('branchName'),
      ACCOUNT_NUMBER: value('accountNumber'),
      CONFIRM_ACCOUNT_NUMBER: value('confirmAccountNumber'),
      IFSC_CODE: value('ifscCode').toUpperCase(),
      ACCOUNT_TYPE: accountTypeId,
    };
  }

  private createBankUpdatePayload(): Omit<SellerBankDetailsUpdatePayload, 'UPDATED_BY'> {
    const identity = this.editIdentity;
    if (!identity) throw new Error('Bank detail edit identifiers are unavailable.');
    return {
      ...this.createBankDetails(),
      BANK_DETAIL_ID: identity.bankDetailId,
      SELLER_ID: identity.sellerId,
    };
  }

  protected goToStep(step: number): void {
    if (this.submitted() || this.isSubmitting() || step < 1 || step >= this.activeStep())
      return;
    if (this.activeStep() === 4 && this.createdSeller) this.reviewEditRequested = true;
    this.activeStep.set(step);
    this.attemptedNext.set(false);
    // CHANGED: closePreview, which also drops a saved document still opening (it opened later on the other step).
    this.closePreview();
  }

  protected goBack(): void {
    if (this.previewDocument()) {
      // CHANGED: the same as the preview's Close.
      this.closePreview();
      return;
    }
    if (this.activeStep() > 1) {
      // CHANGED (new): a saved document still opening is not shown on the step before.
      this.closePreview();
      if (this.activeStep() === 4 && this.createdSeller) this.reviewEditRequested = true;
      this.activeStep.update((step) => step - 1);
      this.attemptedNext.set(false);
    }
  }

  protected cancel(): void {
    void this.router.navigateByUrl('/');
  }

  protected close(): void {
    this.cancel();
  }
}
