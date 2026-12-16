import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { provideRouter } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import type { MockInstance } from 'vitest';
import { SellerVerification } from './seller-verification';
import { SearchResults, SearchService } from '@core/services/search.service';
import { ToastService } from '@core/services/toast.service';
import type { ExportedFile } from '@shared/utils/file-export';
import { SellerOnboardingService } from '@features/seller/services/seller-onboarding.service';
import {
  REQUIRED_SELLER_DOCUMENT_TYPES,
  SellerVerificationService,
} from '../../services/seller-verification.service';

// CHANGED (new): what SellerVerificationService.exportSellers emits.
const exportedFile: ExportedFile = {
  file: new Blob([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }),
  fileName: 'Seller_Verification_Report.xlsx',
};

const REQUIRED_DOCUMENT_NAMES: Record<string, string> = {
  GST_CERTIFICATE: 'GST Certificate',
  PAN_CARD: 'PAN Card',
  BUSINESS_REGISTRATION_CERTIFICATE: 'Business Registration Certificate',
  ADDRESS_PROOF: 'Address Proof',
  OWNER_DIRECTOR_ID_PROOF: 'Owner / Director ID Proof',
  BANK_PROOF: 'Bank Proof',
};

describe('SellerVerification', () => {
  let fixture: ComponentFixture<SellerVerification>;
  let root: HTMLElement;

  const sellers = Array.from({ length: 6 }, (_, index) => ({
    id: index + 1,
    sellerId: index + 101,
    documentId: index === 0 ? 201 : undefined,
    bankDetailId: index === 0 ? 301 : undefined,
    sellerName: `Seller ${index + 1}`,
    businessName: index === 0 ? 'GreenMart Supplies' : `Business ${index + 1}`,
    businessType: 'Partnership',
    sellerCode: `SELLER-${index + 1}`,
    email: `seller${index + 1}@example.com`,
    mobile: '9876543210',
    gstNumber: 'GST123',
    panNumber: 'ABCDE1234F',
    status: 'Pending' as const,
    documentVerificationStatus: 'Pending' as const,
    remarks: '',
    documents:
      index === 0
        ? [
            {
              name: 'GST Certificate',
              fileName: 'GST_Certificate.pdf',
              url: '',
              required: true,
              documentId: 201,
              proofType: 'GST_CERTIFICATE',
              status: 'Pending' as const,
            },
            {
              name: 'PAN Card',
              fileName: 'PAN_Card.pdf',
              url: '',
              required: true,
              documentId: 201,
              proofType: 'PAN_CARD',
              status: 'Pending' as const,
            },
            {
              name: 'Address Proof',
              fileName: 'Address_Proof.pdf',
              url: '',
              required: true,
              documentId: 201,
              proofType: 'ADDRESS_PROOF',
              status: 'Pending' as const,
            },
            {
              name: 'Bank Proof',
              fileName: 'Bank_Proof.pdf',
              url: '',
              required: true,
              documentId: 201,
              proofType: 'BANK_PROOF',
              status: 'Pending' as const,
            },
          ]
        : [],
  }));

  const sellerWithDocumentStatuses = (
    statuses: readonly ('Pending' | 'Approved' | 'Rejected')[],
    sellerStatus: 'Pending' | 'Approved' | 'Rejected' = 'Pending',
    documentStatus?: 'Pending' | 'Approved' | 'Rejected',
  ) => ({
    ...sellers[0],
    status: sellerStatus,
    documentVerificationStatus: documentStatus ?? (statuses.includes('Rejected')
      ? ('Rejected' as const)
      : statuses.every((status) => status === 'Approved')
        ? ('Approved' as const)
        : ('Pending' as const)),
    documents: REQUIRED_SELLER_DOCUMENT_TYPES.map((proofType, index) => ({
      name: REQUIRED_DOCUMENT_NAMES[proofType],
      fileName: `${proofType}.pdf`,
      url: `/uploads/${proofType}.pdf`,
      required: true,
      documentId: 201,
      proofType,
      status: statuses[index] ?? ('Pending' as const),
    })),
  });

  const openFirstSeller = async () => {
    const viewDetails = root.querySelector('tbody app-button button') as HTMLButtonElement;
    viewDetails.click();
    await fixture.whenStable();
  };

  // CHANGED: the Seller Details buttons, and the confirmation popup's (Confirm Approve / Confirm Reject are there now).
  const clickDialogButton = async (label: string) => {
    const button = Array.from(
      root.querySelectorAll<HTMLButtonElement>(
        '.seller-dialog app-button button, .seller-confirm-dialog app-button button',
      ),
    ).find((candidate) => candidate.textContent?.trim() === label);
    button?.click();
    await fixture.whenStable();
  };

  // CHANGED (new): the approval / rejection confirmation popup.
  const confirmPopup = () => root.querySelector<HTMLElement>('.seller-confirm-dialog');
  const confirmInPopup = async () => {
    (root.querySelector('.seller-confirm-dialog__confirm button') as HTMLButtonElement).click();
    await fixture.whenStable();
  };
  const cancelPopup = async () => {
    (root.querySelector('.seller-confirm-dialog__actions app-button:first-child button') as HTMLButtonElement).click();
    await fixture.whenStable();
  };
  // CHANGED (new): the Reject popup's Remarks (seller or document).
  const rejectionRemarks = () => root.querySelector<HTMLTextAreaElement>('.seller-confirm-dialog #seller-rejection-remarks');
  const enterRejectionRemarks = async (text: string) => {
    const remarks = rejectionRemarks()!;
    remarks.value = text;
    remarks.dispatchEvent(new Event('input'));
    await fixture.whenStable();
  };

  const hasSellerAction = (label: string) =>
    Array.from(
      root.querySelectorAll<HTMLButtonElement>('.seller-dialog__actions app-button button'),
    ).some((button) => button.textContent?.trim() === label);

  // CHANGED (new): the global search (GET search, its SELLERS: SELLER_IDs).
  let searchApi: ReturnType<typeof vi.fn>;
  const sellersFound = (ids: number[]): SearchResults => ({
    modules: [
      { module: 'SELLERS', records: ids.map((id) => ({ module: 'SELLERS', id, title: `Seller #${id}`, price: null })) },
      // Another module's record with a seller row's ID (1): never shown here.
      { module: 'PRODUCTS', records: [{ module: 'PRODUCTS', id: 1, title: 'Wireless Mouse', price: 2000 }] },
    ],
  });

  beforeEach(async () => {
    searchApi = vi.fn(() => of(sellersFound([104])));
    await TestBed.configureTestingModule({
      imports: [SellerVerification],
      providers: [
        provideRouter([]),
        { provide: SearchService, useValue: { search: searchApi } },
        {
          provide: SellerVerificationService,
          useValue: {
            getSellers: vi.fn(() => of({ items: sellers, total: sellers.length, hasNext: false })),
            getSummary: () =>
              of({ total: sellers.length, pending: sellers.length, approved: 0, rejected: 0 }),
            getSummaryErrorMessage: () => 'Seller summary could not be loaded.',
            getDateFilters: () =>
              of([
                { id: 1, label: 'Last 30 days', days: 30 },
                { id: 2, label: 'Last 7 days', days: 7 },
              ]),
            getDateFilterErrorMessage: () => 'Date filters could not be loaded.',
            getStatuses: () =>
              of([
                { id: 11, label: 'Pending' },
                { id: 12, label: 'Approved' },
                { id: 13, label: 'Rejected' },
              ]),
            getStatusErrorMessage: () => 'Statuses could not be loaded.',
            getSellerDetails: (sellerId: number, requestedStatus = 'PENDING') => {
              const seller = sellers.find((row) => row.sellerId === sellerId);
              if (!seller) return of(null);
              const status =
                requestedStatus.toUpperCase() === 'APPROVED'
                  ? ('Approved' as const)
                  : requestedStatus.toUpperCase() === 'REJECTED'
                    ? ('Rejected' as const)
                    : seller.status;
              return of({ ...seller, status });
            },
            getErrorMessage: () => 'Seller details could not be loaded.',
            approveDocument: () => of('Document approved successfully.'),
            rejectDocument: () => of('Document rejected successfully.'),
            updateSellerDecision: () => of('Seller decision updated successfully.'),
            getActionErrorMessage: (error: unknown) =>
              error instanceof Error ? error.message : 'Document action failed.',
            // CHANGED (new): GET seller_verification/export.
            exportSellers: vi.fn(() => of(exportedFile)),
            getExportErrorMessage: vi.fn((error: unknown) =>
              error instanceof Error ? error.message : 'Sellers could not be exported.',
            ),
          },
        },
        {
          provide: SellerOnboardingService,
          useValue: {
            getBusinessTypes: vi.fn(() =>
              of([
                { id: '55', name: 'Retail Business' },
                { id: '22', name: 'Partnership' },
              ]),
            ),
            getErrorMessage: () => 'Business types could not be loaded.',
          },
        },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(SellerVerification);
    await fixture.whenStable();
    root = fixture.nativeElement as HTMLElement;
  });

  it('renders four summary cards and six sellers', () => {
    expect(root.querySelector('h1')?.textContent).toContain('Seller Verification');
    expect(root.querySelectorAll('app-stat-card').length).toBe(4);
    expect(root.querySelectorAll('tbody tr').length).toBe(6);
  });

  // CHANGED (new): the search is the global search API's SELLERS (it searched the page on screen in the browser).
  describe('search', () => {
    const businessNames = (): string[] =>
      Array.from(root.querySelectorAll('tbody tr'), (row) => row.querySelectorAll('td')[2]?.textContent?.trim() ?? '');
    async function typeSearch(value: string): Promise<void> {
      const input = root.querySelector('#admin-seller-search') as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      await fixture.whenStable();
    }
    /** Waits past the typing debounce (300 ms). */
    async function pause(): Promise<void> {
      await new Promise((resolve) => setTimeout(resolve, 350));
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    }

    it('shows only the matching sellers, found by SELLER_ID in the list under the filters, with their actions', async () => {
      searchApi.mockReturnValue(of(sellersFound([104, 101])));
      const service = TestBed.inject(SellerVerificationService);
      await typeSearch('green');
      await pause();

      expect(searchApi).toHaveBeenCalledWith('green');
      // The list is read with the screen's filters (30 days, every business type, PENDING), 100 at a time.
      expect(service.getSellers).toHaveBeenLastCalledWith(1, 100, 30, -1, 'PENDING');
      // In the search's order; product 1 (PRODUCTS) is not seller row 1.
      expect(businessNames()).toEqual(['Business 4', 'GreenMart Supplies']);
      expect(root.querySelector('.pagination__summary')?.textContent).toContain('2 sellers');

      // A search row opens its details as before.
      (root.querySelectorAll('tbody app-button button')[1] as HTMLButtonElement).click();
      await fixture.whenStable();
      expect(root.querySelector('.seller-dialog')?.textContent).toContain('GreenMart Supplies');
    });

    it('shows "No sellers found" without reading the list when SELLERS is empty, and the page again once cleared', async () => {
      searchApi.mockReturnValue(of(sellersFound([])));
      const service = TestBed.inject(SellerVerificationService);
      const listReads = vi.mocked(service.getSellers).mock.calls.length;
      await typeSearch('zzz');
      await pause();

      expect(service.getSellers).toHaveBeenCalledTimes(listReads);
      expect(root.querySelector('tbody')?.textContent).toContain('No sellers found for “zzz”.');

      await typeSearch('');
      await pause();
      expect(searchApi).toHaveBeenCalledOnce();
      expect(root.querySelectorAll('tbody tr').length).toBe(6);
    });

    it('shows a failed search with Try again', async () => {
      searchApi.mockReturnValueOnce(throwError(() => new Error('Search is down')));
      await typeSearch('green');
      await pause();
      const alert = root.querySelector('.seller-verification-state--error');
      expect(alert?.textContent).toContain('Search is down');

      (alert?.querySelector('button') as HTMLButtonElement).click();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(businessNames()).toEqual(['Business 4']);
    });
  });

  // CHANGED (new): Export calls seller_verification/export with the filters the table shows and saves the API's file.
  describe('Export', () => {
    const createObjectURL = URL.createObjectURL;
    const revokeObjectURL = URL.revokeObjectURL;
    let click: MockInstance<HTMLAnchorElement['click']>;
    let showError: MockInstance<ToastService['showError']>;
    const exportButton = (): HTMLButtonElement => root.querySelector('app-export-button button') as HTMLButtonElement;
    const service = () => TestBed.inject(SellerVerificationService) as unknown as {
      exportSellers: ReturnType<typeof vi.fn>;
    };

    beforeEach(() => {
      URL.createObjectURL = vi.fn(() => 'blob:sellers-export');
      URL.revokeObjectURL = vi.fn();
      click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
      showError = vi.spyOn(TestBed.inject(ToastService), 'showError');
    });

    afterEach(() => {
      URL.createObjectURL = createObjectURL;
      URL.revokeObjectURL = revokeObjectURL;
      click.mockRestore();
      TestBed.inject(ToastService).dismiss();
    });

    async function settle(): Promise<void> {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    }

    async function exportNow(): Promise<void> {
      exportButton().click();
      await settle();
    }

    it('sends the filters the table starts on and saves the file under the name the API gives', async () => {
      await exportNow();

      // The screen starts on its 30-day range, every business type and every seller, PENDING.
      expect(service().exportSellers).toHaveBeenCalledOnce();
      expect(service().exportSellers).toHaveBeenCalledWith({
        BUSINESS_TYPE_ID: -1, SELLER_ID: -1, DOCUMENT_VERIFICATION_STATUS: 'PENDING', DAYS: 30,
      });
      expect(URL.createObjectURL).toHaveBeenCalledWith(exportedFile.file);
      expect(click).toHaveBeenCalledOnce();
      expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('Seller_Verification_Report.xlsx');
      expect(showError).not.toHaveBeenCalled();
    });

    it('sends the selected date range, status, business type and the one ticked seller', async () => {
      const dateSelect = root.querySelector('#seller-date-range') as HTMLSelectElement;
      dateSelect.value = '2';
      dateSelect.dispatchEvent(new Event('change'));
      const statusSelect = root.querySelector('#admin-seller-status') as HTMLSelectElement;
      statusSelect.value = '12';
      statusSelect.dispatchEvent(new Event('change'));
      await settle();
      (root.querySelector('#admin-seller-business-type') as HTMLButtonElement).click();
      await settle();
      Array.from(root.querySelectorAll<HTMLButtonElement>('[role="option"]'))
        .find((option) => option.textContent?.trim() === 'Retail Business')!
        .click();
      await settle();
      (root.querySelectorAll<HTMLInputElement>('tbody app-checkbox input')[3]).click();
      await settle();

      await exportNow();

      // Row 4 is seller 104.
      expect(service().exportSellers).toHaveBeenLastCalledWith({
        BUSINESS_TYPE_ID: 55, SELLER_ID: 104, DOCUMENT_VERIFICATION_STATUS: 'APPROVED', DAYS: 7,
      });

      // With two sellers ticked there is no one seller to send: every seller of the filters.
      (root.querySelectorAll<HTMLInputElement>('tbody app-checkbox input')[0]).click();
      await settle();
      await exportNow();
      expect(service().exportSellers).toHaveBeenLastCalledWith(expect.objectContaining({ SELLER_ID: -1 }));
    });

    it('shows the loading state and sends one request however often Export is clicked', async () => {
      const response = new Subject<ExportedFile>();
      service().exportSellers.mockReturnValue(response);

      await exportNow();
      await exportNow();
      expect(service().exportSellers).toHaveBeenCalledOnce();
      expect(exportButton().textContent).toContain('Exporting…');
      expect(exportButton().getAttribute('aria-busy')).toBe('true');
      expect(exportButton().disabled).toBe(true);

      response.next(exportedFile);
      response.complete();
      await settle();

      expect(click).toHaveBeenCalledOnce();
      expect(exportButton().textContent?.trim()).toBe('Export');
      expect(exportButton().disabled).toBe(false);
    });

    it('shows a failed export as a toast, and Export can be used again', async () => {
      service().exportSellers.mockReturnValueOnce(throwError(() => new Error('Access token is required')));

      await exportNow();

      expect(showError).toHaveBeenCalledWith('Access token is required');
      expect(click).not.toHaveBeenCalled();
      expect(exportButton().disabled).toBe(false);
      // The listing is unaffected.
      expect(root.querySelectorAll('tbody tr').length).toBe(6);

      await exportNow();
      expect(click).toHaveBeenCalledOnce();
    });

    it('shows a toast when the browser cannot save the file', async () => {
      URL.createObjectURL = vi.fn(() => {
        throw new Error('Blocked');
      });

      await exportNow();

      expect(showError).toHaveBeenCalledWith('The exported file could not be downloaded. Please try again.');
      expect(exportButton().disabled).toBe(false);
    });

    it('sends DAYS=7 when no date range can be selected (the date filters could not be loaded)', async () => {
      fixture.destroy();
      Object.assign(TestBed.inject(SellerVerificationService), {
        getDateFilters: () => throwError(() => new Error('Date filters unavailable')),
      });
      fixture = TestBed.createComponent(SellerVerification);
      await fixture.whenStable();
      root = fixture.nativeElement as HTMLElement;
      expect(exportButton().disabled).toBe(false);

      await exportNow();
      expect(service().exportSellers).toHaveBeenLastCalledWith({
        BUSINESS_TYPE_ID: -1, SELLER_ID: -1, DOCUMENT_VERIFICATION_STATUS: 'PENDING', DAYS: 7,
      });
    });
  });

  it('loads status options dynamically and sends the selected status to the listing API', async () => {
    const statusSelect = root.querySelector('#admin-seller-status') as HTMLSelectElement;
    expect(
      Array.from(statusSelect.options).map((option) => [option.value, option.textContent?.trim()]),
    ).toContainEqual(['11', 'Pending']);
    expect(statusSelect.value).toBe('11');

    statusSelect.value = '12';
    statusSelect.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(root.querySelectorAll('tbody tr').length).toBe(6);

    const service = TestBed.inject(SellerVerificationService);
    expect(service.getSellers).toHaveBeenLastCalledWith(1, 6, 30, -1, 'APPROVED');

    statusSelect.value = '11';
    statusSelect.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(service.getSellers).toHaveBeenLastCalledWith(1, 6, 30, -1, 'PENDING');
  });

  it('applies date and Business Type filters to API requests and resets pagination when filters change', async () => {
    const service = TestBed.inject(SellerVerificationService);
    vi.mocked(service.getSellers).mockReturnValue(
      of({ items: sellers, total: 12, hasNext: true }),
    );

    const dateSelect = root.querySelector('#seller-date-range') as HTMLSelectElement;
    dateSelect.value = '2';
    dateSelect.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(service.getSellers).toHaveBeenLastCalledWith(1, 6, 7, -1, 'PENDING');

    const businessTypeSelect = root.querySelector(
      '#admin-seller-business-type',
    ) as HTMLButtonElement;
    businessTypeSelect.click();
    fixture.detectChanges();
    expect(
      Array.from(root.querySelectorAll<HTMLButtonElement>('[role="option"]')).map((option) =>
        option.textContent?.trim(),
      ),
    ).toContain('Partnership');

    const retailOption = Array.from(
      root.querySelectorAll<HTMLButtonElement>('[role="option"]'),
    ).find((option) => option.textContent?.trim() === 'Retail Business');
    retailOption?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(root.querySelectorAll('tbody tr').length).toBe(6);

    businessTypeSelect.click();
    fixture.detectChanges();
    const partnershipOption = Array.from(
      root.querySelectorAll<HTMLButtonElement>('[role="option"]'),
    ).find((option) => option.textContent?.trim() === 'Partnership');
    partnershipOption?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(root.querySelectorAll('tbody tr').length).toBe(6);

    const onboardingService = TestBed.inject(SellerOnboardingService);
    expect(onboardingService.getBusinessTypes).toHaveBeenCalledTimes(1);
    expect(service.getSellers).toHaveBeenLastCalledWith(1, 6, 7, 22, 'PENDING');

    (root.querySelector('button[aria-label="Next page"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(service.getSellers).toHaveBeenLastCalledWith(2, 6, 7, 22, 'PENDING');

    const statusSelect = root.querySelector('#admin-seller-status') as HTMLSelectElement;
    statusSelect.value = '12';
    statusSelect.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(service.getSellers).toHaveBeenLastCalledWith(1, 6, 7, 22, 'APPROVED');
  });

  it('uses the Return Request Pending icon for Pending Verification only', () => {
    const cards = Array.from(root.querySelectorAll('.stat-card'));

    expect(cards[1].querySelector('.stat-card__icon img')?.getAttribute('src')).toBe(
      './images/returnRequest-Pending.svg',
    );
    expect(cards[0].querySelector('.stat-card__icon img')).toBeNull();
    expect(cards[2].querySelector('.stat-card__icon img')).toBeNull();
    expect(cards[3].querySelector('.stat-card__icon img')).toBeNull();
  });

  it('opens the seller details dialog with the submitted documents', async () => {
    await openFirstSeller();
    const dialog = root.querySelector('.seller-dialog') as HTMLElement;
    expect(dialog.textContent).toContain('GreenMart Supplies');
    expect(dialog.textContent).toContain('GST_Certificate.pdf');
    const documentsHeading = dialog.querySelector(
      '.seller-dialog__documents-heading',
    ) as HTMLElement;
    expect(documentsHeading.querySelector('img')?.getAttribute('src')).toBe('images/myOrders.svg');
    expect(documentsHeading.querySelector('img')?.getAttribute('aria-hidden')).toBe('true');
    expect(dialog.querySelectorAll('.seller-documents tbody tr').length).toBe(4);
  });

  // CHANGED (new): the Seller Details sections.
  describe('Seller Details sections', () => {
    const details = (overrides: Record<string, string> = {}) => ({
      businessType: '22', businessAddress: '12 Market Road', city: 'Chennai', state: 'Tamil Nadu', country: 'India',
      pincode: '', registrationNumber: 'REG-778',
      contactPersonName: 'Priya', contactPersonMobile: '9876500000', contactPersonEmail: 'priya@example.com',
      accountHolderName: 'GreenMart Supplies', bankName: 'State Bank of India', branchName: 'T Nagar',
      accountNumber: '123456789012', ifscCode: 'SBIN0001234', accountType: 'Savings',
      documentStatus: '', rejectionReason: '',
      ...overrides,
    });
    const textOf = (element: Element | null | undefined) => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const headings = () => Array.from(root.querySelectorAll('.seller-dialog h3.seller-dialog__section'), textOf);
    /** label -> value of every field shown in the dialog. */
    const fields = () => Object.fromEntries(
      Array.from(root.querySelectorAll('.seller-dialog .seller-info dt'), (dt) => [textOf(dt), textOf(dt.nextElementSibling)]),
    );

    function showSeller(sellerDetails: ReturnType<typeof details>, extra: Record<string, unknown> = {}): void {
      vi.spyOn(TestBed.inject(SellerVerificationService), 'getSellerDetails')
        .mockReturnValue(of({ ...sellers[0], remarks: 'Documents checked', details: sellerDetails, ...extra }));
    }

    it('groups the details into sections and shows only fields that have a value', async () => {
      showSeller(details());
      await openFirstSeller();

      expect(headings()).toEqual([
        'Business Details', 'Contact Person Details', 'Bank Details', 'Document Verification', 'Overall Verification Status',
      ]);
      expect(fields()).toMatchObject({
        'Business Name': 'GreenMart Supplies', 'Seller Name': 'Seller 1',
        // BUSINESS_TYPE 22 is named from the business type list the page already loads.
        'Business Type': 'Partnership',
        'Business Address': '12 Market Road', City: 'Chennai', State: 'Tamil Nadu', Country: 'India',
        'Business Registration Number': 'REG-778',
        'Contact Person Name': 'Priya', 'Contact Person Mobile': '9876500000', 'Contact Person Email': 'priya@example.com',
        'Account Holder Name': 'GreenMart Supplies', 'Bank Name': 'State Bank of India', 'IFSC Code': 'SBIN0001234',
        'Account Type': 'Savings', 'Seller Status': 'Pending', 'Document Verification Status': 'Pending',
        'Verification Remarks': 'Documents checked',
      });
      // Empty fields, the seller code and statuses the API did not send are not shown.
      expect(Object.keys(fields())).not.toEqual(expect.arrayContaining(['Pincode']));
      expect(Object.keys(fields())).not.toContain('Seller Code');
      expect(Object.keys(fields())).not.toContain('Document Status');
      expect(Object.keys(fields())).not.toContain('Rejection Reason');
    });

    it('masks the account number until the Admin reveals it', async () => {
      showSeller(details());
      await openFirstSeller();
      const accountNumber = () => textOf(root.querySelector('.seller-info__account-number'));
      const reveal = () => root.querySelector('.seller-info__reveal') as HTMLButtonElement;

      expect(accountNumber()).toBe('••••••••9012');
      expect(root.querySelector('.seller-dialog')?.textContent).not.toContain('123456789012');
      reveal().click();
      await fixture.whenStable();
      expect(accountNumber()).toBe('123456789012');
      expect(reveal().getAttribute('aria-pressed')).toBe('true');
      reveal().click();
      await fixture.whenStable();
      expect(accountNumber()).toBe('••••••••9012');
    });

    it('hides the Contact Person and Bank sections when the seller has no such details', async () => {
      showSeller(details({
        contactPersonName: '', contactPersonMobile: '', contactPersonEmail: '',
        accountHolderName: '', bankName: '', branchName: '', accountNumber: '', ifscCode: '', accountType: '',
      }));
      await openFirstSeller();

      expect(headings()).toEqual(['Business Details', 'Document Verification', 'Overall Verification Status']);
    });

    it('names a state, country and account type sent only as IDs with the existing lookups', async () => {
      const onboarding = TestBed.inject(SellerOnboardingService) as unknown as Record<string, unknown>;
      const getStates = vi.fn(() => of([{ id: '31', name: 'Tamil Nadu' }]));
      Object.assign(onboarding, {
        getCountries: vi.fn(() => of([{ id: '1', name: 'India' }])),
        getStates,
        getBankAccountTypes: vi.fn(() => of([{ id: '2', name: 'Current' }])),
      });
      showSeller(details({ state: '31', country: '1', accountType: '2' }));
      await openFirstSeller();

      expect(fields()).toMatchObject({ State: 'Tamil Nadu', Country: 'India', 'Account Type': 'Current' });
      expect(getStates).toHaveBeenCalledWith('1');
    });

    it('shows document rejection remarks, the Document Status and the rejection reason when sent', async () => {
      showSeller(details({ documentStatus: 'SUBMITTED', rejectionReason: 'GST number does not match the certificate.' }), {
        documents: [
          { ...sellers[0].documents[0], status: 'Rejected' as const, rejectionReason: 'The scan is blurred.' },
          ...sellers[0].documents.slice(1),
        ],
      });
      await openFirstSeller();

      expect(textOf(root.querySelector('.seller-documents tbody tr .seller-doc-remarks'))).toBe('The scan is blurred.');
      expect(fields()).toMatchObject({
        'Document Status': 'Submitted',
        'Rejection Reason': 'GST number does not match the certificate.',
      });
    });
  });

  it('displays the document verification status returned for each selected seller', async () => {
    const service = TestBed.inject(SellerVerificationService);
    vi.spyOn(service, 'getSellerDetails').mockImplementation((sellerId) =>
      of({
        ...sellers.find((seller) => seller.sellerId === sellerId)!,
        documentVerificationStatus:
          sellerId === 101 ? ('Approved' as const) : ('Rejected' as const),
      }),
    );

    await openFirstSeller();
    expect(root.querySelector('.seller-document-status')?.textContent).toContain('Approved');
    (root.querySelector('.seller-dialog__close') as HTMLButtonElement).click();
    await fixture.whenStable();

    (root.querySelector('tbody tr:nth-child(2) app-button button') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(root.querySelector('.seller-document-status')?.textContent).toContain('Rejected');
  });

  // CHANGED: the optional Other Supporting Document is listed only when it was submitted.
  it('shows the API document fields (the optional one only when submitted) and opens available filenames', async () => {
    const service = TestBed.inject(SellerVerificationService);
    vi.spyOn(service, 'getSellerDetails').mockReturnValue(
      of({
        ...sellers[0],
        documents: [
          {
            name: 'GST Certificate',
            fileName: 'gst.pdf',
            url: '/uploads/gst.pdf',
            required: true,
            status: 'Approved' as const,
          },
          {
            name: 'PAN Card',
            fileName: 'pan.pdf',
            url: '/uploads/pan.pdf',
            required: true,
            status: 'Pending' as const,
          },
          {
            name: 'Business Registration Certificate',
            fileName: 'registration.pdf',
            url: '/uploads/registration.pdf',
            required: true,
            status: 'Rejected' as const,
          },
          {
            name: 'Address Proof',
            fileName: 'Not Available',
            url: '',
            required: true,
            status: 'Pending' as const,
          },
          {
            name: 'Owner / Director ID Proof',
            fileName: 'owner.pdf',
            url: '/uploads/owner.pdf',
            required: true,
            status: 'Approved' as const,
          },
          {
            name: 'Bank Proof',
            fileName: 'bank.pdf',
            url: '/uploads/bank.pdf',
            required: true,
            status: 'Approved' as const,
          },
          {
            name: 'Other Supporting Document',
            fileName: 'Not Available',
            url: '',
            required: false,
            status: 'Pending' as const,
          },
        ],
      }),
    );
    await openFirstSeller();

    const rows = root.querySelectorAll('.seller-documents tbody tr');
    expect(rows).toHaveLength(6);
    expect(rows[0].textContent).toContain('GST Certificate');
    expect(rows[0].textContent).toContain('gst.pdf');
    expect(rows[0].textContent).toContain('Approved');
    expect(rows[1].textContent).toContain('Pending');
    expect(rows[2].textContent).toContain('Rejected');
    // A required document that was not submitted is still listed.
    expect(rows[3].textContent).toContain('Not Available');
    expect(root.querySelector('.seller-documents')?.textContent).not.toContain('Other Supporting Document');
    const unavailableView = rows[3].querySelector('app-button button') as HTMLButtonElement;
    expect(unavailableView.disabled).toBe(true);

    (rows[0].querySelector('app-button button') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(root.querySelector('.seller-document-preview h2')?.textContent).toContain(
      'GST Certificate',
    );
  });

  it('shows only the reverse decision action for already approved or rejected documents', async () => {
    const service = TestBed.inject(SellerVerificationService);
    const approveDocument = vi.spyOn(service, 'approveDocument');
    const rejectDocument = vi.spyOn(service, 'rejectDocument');
    vi.spyOn(service, 'getSellerDetails').mockImplementation((sellerId) => {
      const status = sellerId === 101 ? ('Approved' as const) : ('Rejected' as const);
      return of({
        ...sellers[sellerId === 101 ? 0 : 1],
        documents: [
          {
            name: 'GST Certificate',
            fileName: 'gst.pdf',
            url: '/uploads/gst.pdf',
            documentId: 201,
            proofType: 'GST_CERTIFICATE',
            status,
            ...(status === 'Rejected' ? { rejectionReason: 'Document is unreadable.' } : {}),
          },
        ],
      });
    });

    await openFirstSeller();
    (root.querySelector('.seller-documents tbody app-button button') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(root.querySelector('.seller-document-preview app-badge')?.textContent).toContain(
      'Approved',
    );
    expect(
      root.querySelector(
        '.seller-document-preview__decision-actions .seller-document-preview__decision:not(.seller-document-preview__deny)',
      ),
    ).toBeNull();
    expect(
      root.querySelector('.seller-document-preview__decision-actions .seller-document-preview__deny'),
    ).not.toBeNull();

    (
      root.querySelector('.seller-document-preview__heading app-button button') as HTMLButtonElement
    ).click();
    await fixture.whenStable();
    (root.querySelector('.seller-dialog__close') as HTMLButtonElement).click();
    await fixture.whenStable();

    (root.querySelector('tbody tr:nth-child(2) app-button button') as HTMLButtonElement).click();
    await fixture.whenStable();
    (root.querySelector('.seller-documents tbody app-button button') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(root.querySelector('.seller-document-preview app-badge')?.textContent).toContain(
      'Rejected',
    );
    expect(root.querySelector('.seller-document-preview__rejection-reason')?.textContent).toContain(
      'Document is unreadable.',
    );
    expect(
      root.querySelector(
        '.seller-document-preview__decision-actions .seller-document-preview__decision:not(.seller-document-preview__deny)',
      ),
    ).not.toBeNull();
    expect(
      root.querySelector('.seller-document-preview__decision-actions .seller-document-preview__deny'),
    ).toBeNull();
    expect(approveDocument).not.toHaveBeenCalled();
    expect(rejectDocument).not.toHaveBeenCalled();
  });

  it('opens an in-page image preview and closes it from the preview control', async () => {
    const service = TestBed.inject(SellerVerificationService);
    vi.spyOn(service, 'getSellerDetails').mockReturnValue(
      of({
        ...sellers[0],
        documents: [
          {
            name: 'GST Certificate',
            fileName: 'gst.png',
            url: '/uploads/gst.png',
            status: 'Pending' as const,
          },
        ],
      }),
    );
    await openFirstSeller();

    (root.querySelector('.seller-documents tbody app-button button') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(root.querySelector('.seller-document-preview h2')?.textContent).toContain(
      'GST Certificate',
    );
    expect(root.querySelector('.seller-document-preview img')?.getAttribute('src')).toBe(
      '/uploads/gst.png',
    );

    (
      root.querySelector('.seller-document-preview__heading app-button button') as HTMLButtonElement
    ).click();
    await fixture.whenStable();
    expect(root.querySelector('.seller-document-preview')).toBeNull();
  });

  // CHANGED: the Seller Details Remarks box (shown with Approve, never sent) was removed; remarks are entered for a
  // rejection only, in its popup (this test kept that box's text while a document preview opened and closed).
  it('shows no Remarks field in Seller Details, also when the seller can be approved', async () => {
    const service = TestBed.inject(SellerVerificationService);
    vi.spyOn(service, 'getSellerDetails').mockReturnValue(
      of(
        sellerWithDocumentStatuses(
          REQUIRED_SELLER_DOCUMENT_TYPES.map(() => 'Approved' as const),
          'Pending',
          'Pending',
        ),
      ),
    );
    await openFirstSeller();

    expect(hasSellerAction('Approve')).toBe(true);
    expect(root.querySelector('.seller-dialog textarea')).toBeNull();
    await clickDialogButton('Approve');
    expect(confirmPopup()).not.toBeNull();
    expect(confirmPopup()?.querySelector('textarea')).toBeNull();
  });

  // CHANGED: a document decision closes the document dialog only; Seller Details stays open and reloads.
  it('approves the selected document, shows success, closes only the document dialog, and refreshes the listing', async () => {
    const service = TestBed.inject(SellerVerificationService);
    const toast = TestBed.inject(ToastService);
    const pendingSeller = {
      ...sellers[0],
      documents: [
        {
          name: 'GST Certificate',
          fileName: 'gst.png',
          url: '/uploads/gst.png',
          documentId: 201,
          proofType: 'GST_CERTIFICATE',
          status: 'Pending' as const,
        },
      ],
    };
    const getSellerDetails = vi.spyOn(service, 'getSellerDetails').mockReturnValue(of(pendingSeller));
    const approveDocument = vi.spyOn(service, 'approveDocument');
    const getSellers = vi.spyOn(service, 'getSellers');
    const showSuccess = vi.spyOn(toast, 'showSuccess');
    await openFirstSeller();
    (root.querySelector('.seller-documents tbody app-button button') as HTMLButtonElement).click();
    await fixture.whenStable();

    const approve = root.querySelector('.seller-document-preview__decision-actions .btn--success');
    const deny = root.querySelector('.seller-document-preview__decision-actions .btn--danger');
    expect(approve?.querySelector('svg circle')).not.toBeNull();
    expect(deny?.querySelector('svg circle')).not.toBeNull();

    (approve as HTMLButtonElement).click();
    await fixture.whenStable();
    // CHANGED: the confirmation is a popup; nothing is sent before Confirm.
    expect(root.querySelector('#seller-rejection-remarks')).toBeNull();
    expect(confirmPopup()?.textContent).toContain('Approve this document?');
    expect(approveDocument).not.toHaveBeenCalled();
    await confirmInPopup();
    expect(approveDocument).toHaveBeenCalledWith({
      DOCUMENT_ID: 201,
      PROOF_TYPE: 'GST_CERTIFICATE',
    });
    expect(showSuccess).toHaveBeenCalledWith('Document approved successfully.');
    expect(confirmPopup()).toBeNull();
    expect(root.querySelector('.seller-document-preview')).toBeNull();
    expect(root.querySelector('.seller-dialog')).not.toBeNull();
    // The open seller is reloaded, then the listing refreshes.
    expect(getSellerDetails).toHaveBeenCalledTimes(2);
    expect(getSellers.mock.calls.length).toBeGreaterThan(1);
  });

  it('shows Remarks only after Reject and requires a reason before submitting', async () => {
    const service = TestBed.inject(SellerVerificationService);
    const pendingSeller = {
      ...sellers[0],
      documents: [
        {
          name: 'GST Certificate',
          fileName: 'gst.png',
          url: '/uploads/gst.png',
          documentId: 201,
          proofType: 'GST_CERTIFICATE',
          status: 'Pending' as const,
        },
      ],
    };
    const getSellerDetails = vi.spyOn(service, 'getSellerDetails').mockReturnValue(of(pendingSeller));
    const rejectDocument = vi.spyOn(service, 'rejectDocument');
    const showSuccess = vi.spyOn(TestBed.inject(ToastService), 'showSuccess');
    await openFirstSeller();
    (root.querySelector('.seller-documents tbody app-button button') as HTMLButtonElement).click();
    await fixture.whenStable();

    expect(root.querySelector('#seller-rejection-remarks')).toBeNull();

    // CHANGED: Reject opens the rejection popup, with the Remarks it needs (they used to open in the preview).
    (root.querySelector('.seller-document-preview__deny button') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(confirmPopup()?.textContent).toContain('Reject this document?');
    const remarks = root.querySelector('.seller-confirm-dialog #seller-rejection-remarks') as HTMLTextAreaElement;
    expect(remarks).not.toBeNull();
    expect(root.querySelector('label[for="seller-rejection-remarks"]')?.textContent?.trim()).toBe(
      'Remarks',
    );
    expect(remarks.placeholder).toBe('Enter remarks');

    await confirmInPopup();
    expect(root.querySelector('#seller-rejection-remarks-error')?.textContent).toContain(
      'Add remarks',
    );
    expect(rejectDocument).not.toHaveBeenCalled();

    remarks.value = 'GST certificate is unreadable.';
    remarks.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(root.querySelector('#seller-rejection-remarks-error')).toBeNull();

    // Cancel sends nothing and drops the remarks.
    await cancelPopup();
    expect(rejectDocument).not.toHaveBeenCalled();
    expect(confirmPopup()).toBeNull();
    expect(root.querySelector('#seller-rejection-remarks')).toBeNull();

    (root.querySelector('.seller-document-preview__deny button') as HTMLButtonElement).click();
    await fixture.whenStable();
    const reopenedRemarks = root.querySelector('#seller-rejection-remarks') as HTMLTextAreaElement;
    expect(reopenedRemarks.value).toBe('');
    reopenedRemarks.value = 'GST certificate is unreadable.';
    reopenedRemarks.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    await confirmInPopup();
    expect(rejectDocument).toHaveBeenCalledWith({
      DOCUMENT_ID: 201,
      PROOF_TYPE: 'GST_CERTIFICATE',
      REJECTION_REASON: 'GST certificate is unreadable.',
    });
    expect(showSuccess).toHaveBeenCalledWith('Document rejected successfully.');
    // CHANGED: only the document dialog (with its rejection remarks) closes; Seller Details stays and reloads.
    expect(root.querySelector('.seller-document-preview')).toBeNull();
    expect(root.querySelector('#seller-rejection-remarks')).toBeNull();
    expect(root.querySelector('.seller-dialog')).not.toBeNull();
    expect(getSellerDetails).toHaveBeenCalledTimes(2);
  });

  it('closes the rejection remarks without retaining input when canceled', async () => {
    const service = TestBed.inject(SellerVerificationService);
    vi.spyOn(service, 'getSellerDetails').mockReturnValue(
      of({
        ...sellers[0],
        documents: [
          {
            name: 'GST Certificate',
            fileName: 'gst.png',
            url: '/uploads/gst.png',
            documentId: 201,
            proofType: 'GST_CERTIFICATE',
            status: 'Pending' as const,
          },
        ],
      }),
    );
    await openFirstSeller();
    (root.querySelector('.seller-documents tbody app-button button') as HTMLButtonElement).click();
    await fixture.whenStable();
    (root.querySelector('.seller-document-preview__deny button') as HTMLButtonElement).click();
    await fixture.whenStable();

    const remarks = root.querySelector('#seller-rejection-remarks') as HTMLTextAreaElement;
    remarks.value = 'Do not retain this reason';
    remarks.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    // CHANGED: the popup's close (×).
    (root.querySelector('.seller-confirm-dialog .seller-dialog__close') as HTMLButtonElement).click();
    await fixture.whenStable();

    expect(root.querySelector('#seller-rejection-remarks')).toBeNull();
    expect(confirmPopup()).toBeNull();
    expect(root.querySelector('.seller-document-preview')).not.toBeNull();
    (root.querySelector('.seller-document-preview__deny button') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect((root.querySelector('#seller-rejection-remarks') as HTMLTextAreaElement).value).toBe('');
  });

  it('prevents duplicate document submissions while the request is pending', async () => {
    const service = TestBed.inject(SellerVerificationService);
    const pendingSeller = {
      ...sellers[0],
      documents: [
        {
          name: 'GST Certificate',
          fileName: 'gst.png',
          url: '/uploads/gst.png',
          documentId: 201,
          proofType: 'GST_CERTIFICATE',
          status: 'Pending' as const,
        },
      ],
    };
    const getSellerDetails = vi.spyOn(service, 'getSellerDetails').mockReturnValue(of(pendingSeller));
    const pendingApproval = new Subject<string>();
    const approveDocument = vi.spyOn(service, 'approveDocument').mockReturnValue(pendingApproval);
    await openFirstSeller();
    (root.querySelector('.seller-documents tbody app-button button') as HTMLButtonElement).click();
    await fixture.whenStable();
    (
      root.querySelector('.seller-document-preview__footer .btn--success') as HTMLButtonElement
    ).click();
    await fixture.whenStable();
    (
      root.querySelector(
        '.seller-confirm-dialog__confirm button',
      ) as HTMLButtonElement
    ).click();
    await fixture.whenStable();

    const confirmButton = root.querySelector(
      '.seller-confirm-dialog__confirm button',
    ) as HTMLButtonElement;
    expect(confirmButton.disabled).toBe(true);
    confirmButton.click();
    expect(approveDocument).toHaveBeenCalledTimes(1);

    // CHANGED (new): both dialogs stay open until the API answers.
    expect(root.querySelector('.seller-document-preview')).not.toBeNull();
    expect(root.querySelector('.seller-dialog')).not.toBeNull();

    pendingApproval.next('Document approved successfully.');
    pendingApproval.complete();
    await fixture.whenStable();

    expect(getSellerDetails).toHaveBeenCalledTimes(2);
    expect(root.querySelector('.seller-document-preview')).toBeNull();
    expect(root.querySelector('.seller-dialog')).not.toBeNull();
  });

  it('keeps the dialog open and allows retry when document approval fails', async () => {
    const service = TestBed.inject(SellerVerificationService);
    const pendingSeller = {
      ...sellers[0],
      documents: [
        {
          name: 'GST Certificate',
          fileName: 'gst.png',
          url: '/uploads/gst.png',
          documentId: 201,
          proofType: 'GST_CERTIFICATE',
          status: 'Pending' as const,
        },
      ],
    };
    vi.spyOn(service, 'getSellerDetails').mockReturnValue(of(pendingSeller));
    vi.spyOn(service, 'approveDocument').mockReturnValue(throwError(() => new Error('Approval failed.')));
    const showError = vi.spyOn(TestBed.inject(ToastService), 'showError');

    await openFirstSeller();
    (root.querySelector('.seller-documents tbody app-button button') as HTMLButtonElement).click();
    await fixture.whenStable();
    (
      root.querySelector('.seller-document-preview__footer .btn--success') as HTMLButtonElement
    ).click();
    await fixture.whenStable();
    (
      root.querySelector(
        '.seller-confirm-dialog__confirm button',
      ) as HTMLButtonElement
    ).click();
    await fixture.whenStable();

    expect(root.querySelector('.seller-document-preview')).not.toBeNull();
    expect(root.querySelector('.seller-dialog')).not.toBeNull();
    expect(root.querySelector('.seller-confirm-dialog')).not.toBeNull();
    expect(showError).toHaveBeenCalledWith('Approval failed.');
    expect(root.querySelector('.seller-confirm-dialog__notice')?.textContent).toContain('Approval failed.');
  });

  it('shows API errors and keeps the selected decision available for retry', async () => {
    const service = TestBed.inject(SellerVerificationService);
    vi.spyOn(service, 'getSellerDetails').mockReturnValue(
      of({
        ...sellers[0],
        documents: [
          {
            name: 'GST Certificate',
            fileName: 'gst.png',
            url: '/uploads/gst.png',
            documentId: 201,
            proofType: 'GST_CERTIFICATE',
            status: 'Pending' as const,
          },
        ],
      }),
    );
    vi.spyOn(service, 'approveDocument').mockReturnValue(
      throwError(() => new Error('Already reviewed.')),
    );
    await openFirstSeller();
    (root.querySelector('.seller-documents tbody app-button button') as HTMLButtonElement).click();
    await fixture.whenStable();
    (
      root.querySelector('.seller-document-preview__footer .btn--success') as HTMLButtonElement
    ).click();
    await fixture.whenStable();
    (
      root.querySelector(
        '.seller-confirm-dialog__confirm button',
      ) as HTMLButtonElement
    ).click();
    await fixture.whenStable();

    expect(root.querySelector('.seller-confirm-dialog__notice')?.textContent).toContain(
      'Already reviewed.',
    );
    expect(root.querySelector('.seller-confirm-dialog')).not.toBeNull();
    expect(root.querySelector('.seller-document-preview app-badge')?.textContent).toContain(
      'Pending',
    );
  });

  // CHANGED (new): the user's request, 2026-12-16: Document Approve / Reject and Seller Approve / Reject are confirmed in
  // a popup (they were confirmed inside the dialogs). Only Confirm calls the API.
  describe('confirmation popup', () => {
    const closeWays: [string, () => void][] = [
      ['Cancel', () => (root.querySelector('.seller-confirm-dialog__actions app-button:first-child button') as HTMLButtonElement).click()],
      ['the close (×)', () => (root.querySelector('.seller-confirm-dialog .seller-dialog__close') as HTMLButtonElement).click()],
      ['Esc', () => confirmPopup()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))],
      ['the backdrop', () => Array.from(root.querySelectorAll<HTMLElement>('app-dialog .dialog-backdrop')).at(-1)!.click()],
    ];
    const allApproved = REQUIRED_SELLER_DOCUMENT_TYPES.map(() => 'Approved' as const);

    it.each([
      ['Approve', 'Confirm approval?', 'Approve this seller?', 'APPROVED'],
      ['Reject', 'Confirm rejection?', 'Reject this seller? Enter the reason for the rejection.', 'REJECTED'],
    ])('seller %s: a popup over Seller Details; closing it sends nothing, Confirm sends the decision', async (
      action, title, message, decision,
    ) => {
      const service = TestBed.inject(SellerVerificationService);
      vi.spyOn(service, 'getSellerDetails').mockReturnValue(of(sellerWithDocumentStatuses(allApproved, 'Pending', 'Pending')));
      const updateDecision = vi.spyOn(service, 'updateSellerDecision');
      const getSellers = vi.spyOn(service, 'getSellers');
      const getSummary = vi.spyOn(service, 'getSummary');
      await openFirstSeller();

      for (const [way, close] of closeWays) {
        await clickDialogButton(action);
        const popup = confirmPopup();
        expect(popup, way).not.toBeNull();
        expect(popup?.getAttribute('role')).toBe('alertdialog');
        expect(popup?.closest('.seller-dialog')).toBeNull();
        expect(root.querySelector('.seller-dialog [role="alertdialog"]')).toBeNull();
        expect(popup?.querySelector('h2')?.textContent?.trim()).toBe(title);
        expect(popup?.querySelector('.seller-confirm-dialog__text')?.textContent?.trim()).toBe(message);
        // CHANGED: Remarks only for a rejection; the approval popup has none.
        expect(!!popup?.querySelector('#seller-rejection-remarks'), way).toBe(decision === 'REJECTED');
        expect(!!popup?.querySelector('textarea'), way).toBe(decision === 'REJECTED');
        close();
        await fixture.whenStable();
        expect(confirmPopup(), way).toBeNull();
        expect(root.querySelector('.seller-dialog'), way).not.toBeNull();
      }
      expect(updateDecision).not.toHaveBeenCalled();

      const listingCalls = getSellers.mock.calls.length;
      const summaryCalls = getSummary.mock.calls.length;
      await clickDialogButton(action);
      if (decision === 'REJECTED') {
        // CHANGED (new): the remarks are required; blank ones keep the popup open and send nothing.
        await enterRejectionRemarks('   ');
        await confirmInPopup();
        expect(root.querySelector('#seller-rejection-remarks-error')?.textContent).toContain(
          'Add remarks explaining why this seller is being rejected.',
        );
        expect(rejectionRemarks()?.getAttribute('aria-invalid')).toBe('true');
        expect(confirmPopup()).not.toBeNull();
        expect(updateDecision).not.toHaveBeenCalled();
        await enterRejectionRemarks('  PAN and GST names do not match.  ');
        expect(root.querySelector('#seller-rejection-remarks-error')).toBeNull();
      }
      await confirmInPopup();

      expect(updateDecision).toHaveBeenCalledExactlyOnceWith(
        decision === 'REJECTED'
          ? { SELLER_ID: 101, DECISION: decision, REJECTION_REASON: 'PAN and GST names do not match.' }
          : { SELLER_ID: 101, DECISION: decision },
      );
      expect(confirmPopup()).toBeNull();
      expect(root.querySelector('.seller-dialog')).toBeNull();
      expect(getSellers).toHaveBeenCalledTimes(listingCalls + 1);
      expect(getSummary).toHaveBeenCalledTimes(summaryCalls + 1);
    });

    it.each([
      ['approve', '.seller-document-preview__footer .btn--success', 'Confirm approval?', 'Approve this document?'],
      ['reject', '.seller-document-preview__deny button', 'Confirm rejection?', 'Reject this document? Enter the reason for the rejection.'],
    ])('document %s: a popup over the preview; closing it sends nothing, Confirm sends the decision', async (
      action, opener, title, message,
    ) => {
      const service = TestBed.inject(SellerVerificationService);
      const getSellerDetails = vi.spyOn(service, 'getSellerDetails').mockReturnValue(of(
        sellerWithDocumentStatuses(['Pending', 'Approved', 'Approved', 'Approved', 'Approved', 'Approved']),
      ));
      const approveDocument = vi.spyOn(service, 'approveDocument');
      const rejectDocument = vi.spyOn(service, 'rejectDocument');
      const getSellers = vi.spyOn(service, 'getSellers');
      const getSummary = vi.spyOn(service, 'getSummary');
      await openFirstSeller();
      (root.querySelector('.seller-documents tbody app-button button') as HTMLButtonElement).click();
      await fixture.whenStable();

      for (const [way, close] of closeWays) {
        (root.querySelector(opener) as HTMLButtonElement).click();
        await fixture.whenStable();
        const popup = confirmPopup();
        expect(popup, way).not.toBeNull();
        expect(popup?.closest('.seller-document-preview')).toBeNull();
        expect(root.querySelector('.seller-document-preview [role="alertdialog"], .seller-document-preview textarea')).toBeNull();
        expect(popup?.querySelector('h2')?.textContent?.trim()).toBe(title);
        expect(popup?.querySelector('.seller-confirm-dialog__text')?.textContent?.trim()).toBe(message);
        expect(!!popup?.querySelector('#seller-rejection-remarks')).toBe(action === 'reject');
        close();
        await fixture.whenStable();
        expect(confirmPopup(), way).toBeNull();
        expect(root.querySelector('.seller-document-preview'), way).not.toBeNull();
      }
      expect(approveDocument).not.toHaveBeenCalled();
      expect(rejectDocument).not.toHaveBeenCalled();

      const listingCalls = getSellers.mock.calls.length;
      const summaryCalls = getSummary.mock.calls.length;
      (root.querySelector(opener) as HTMLButtonElement).click();
      await fixture.whenStable();
      if (action === 'reject') {
        const remarks = root.querySelector('#seller-rejection-remarks') as HTMLTextAreaElement;
        remarks.value = 'Blurred scan.';
        remarks.dispatchEvent(new Event('input'));
        await fixture.whenStable();
      }
      await confirmInPopup();

      if (action === 'approve') {
        expect(approveDocument).toHaveBeenCalledExactlyOnceWith({ DOCUMENT_ID: 201, PROOF_TYPE: 'GST_CERTIFICATE' });
      } else {
        expect(rejectDocument).toHaveBeenCalledExactlyOnceWith({
          DOCUMENT_ID: 201, PROOF_TYPE: 'GST_CERTIFICATE', REJECTION_REASON: 'Blurred scan.',
        });
      }
      // The popup and the preview close; Seller Details reloads, then the listing and the counts refresh.
      expect(confirmPopup()).toBeNull();
      expect(root.querySelector('.seller-document-preview')).toBeNull();
      expect(root.querySelector('.seller-dialog')).not.toBeNull();
      expect(getSellerDetails).toHaveBeenCalledTimes(2);
      expect(getSellers.mock.calls.length).toBeGreaterThan(listingCalls);
      expect(getSummary.mock.calls.length).toBeGreaterThan(summaryCalls);
    });

    it('moves the focus into the popup (to the remarks of a rejection) and back to its button on Cancel', async () => {
      const service = TestBed.inject(SellerVerificationService);
      vi.spyOn(service, 'getSellerDetails').mockReturnValue(of(sellerWithDocumentStatuses(allApproved, 'Pending', 'Pending')));
      await openFirstSeller();

      const sellerAction = (label: string) =>
        Array.from(root.querySelectorAll<HTMLButtonElement>('.seller-dialog__actions app-button button'))
          .find((button) => button.textContent?.trim() === label)!;
      const approve = sellerAction('Approve');
      approve.focus();
      approve.click();
      await fixture.whenStable();
      expect(document.activeElement).toBe(confirmPopup());
      await cancelPopup();
      expect(document.activeElement).toBe(approve);

      // CHANGED (new): seller Reject focuses its Remarks.
      const reject = sellerAction('Reject');
      reject.focus();
      reject.click();
      await fixture.whenStable();
      expect(document.activeElement).toBe(rejectionRemarks());
      await cancelPopup();
      expect(document.activeElement).toBe(reject);

      (root.querySelector('.seller-documents tbody app-button button') as HTMLButtonElement).click();
      await fixture.whenStable();
      (root.querySelector('.seller-document-preview__deny button') as HTMLButtonElement).click();
      await fixture.whenStable();
      expect(document.activeElement).toBe(root.querySelector('#seller-rejection-remarks'));
    });

    // CHANGED (new): remarks never carry over into another action, or into the same one opened again.
    it('starts every rejection popup with empty remarks, whichever way the previous popup closed', async () => {
      const service = TestBed.inject(SellerVerificationService);
      vi.spyOn(service, 'getSellerDetails').mockReturnValue(of(
        sellerWithDocumentStatuses(['Pending', 'Approved', 'Approved', 'Approved', 'Approved', 'Approved']),
      ));
      const updateDecision = vi.spyOn(service, 'updateSellerDecision');
      const rejectDocument = vi.spyOn(service, 'rejectDocument');
      await openFirstSeller();

      for (const [way, close] of closeWays) {
        await clickDialogButton('Reject');
        expect(rejectionRemarks()?.value, way).toBe('');
        await enterRejectionRemarks(`Seller note (${way})`);
        close();
        await fixture.whenStable();
      }
      await clickDialogButton('Reject');
      await enterRejectionRemarks('Seller note');
      await cancelPopup();

      // The seller's remarks do not reach a document rejection, nor the reverse.
      (root.querySelector('.seller-documents tbody app-button button') as HTMLButtonElement).click();
      await fixture.whenStable();
      (root.querySelector('.seller-document-preview__deny button') as HTMLButtonElement).click();
      await fixture.whenStable();
      expect(rejectionRemarks()?.value).toBe('');
      // A blank rejection leaves an error; the next popup starts without it.
      await confirmInPopup();
      expect(root.querySelector('#seller-rejection-remarks-error')).not.toBeNull();
      await cancelPopup();
      (root.querySelector('.seller-document-preview__deny button') as HTMLButtonElement).click();
      await fixture.whenStable();
      expect(rejectionRemarks()?.value).toBe('');
      expect(root.querySelector('#seller-rejection-remarks-error')).toBeNull();
      await enterRejectionRemarks('Blurred scan.');
      await cancelPopup();
      (root.querySelector('.seller-document-preview__footer .btn--success') as HTMLButtonElement).click();
      await fixture.whenStable();
      expect(rejectionRemarks()).toBeNull();
      await cancelPopup();
      (root.querySelector('.seller-document-preview__deny button') as HTMLButtonElement).click();
      await fixture.whenStable();
      expect(rejectionRemarks()?.value).toBe('');
      await enterRejectionRemarks('Blurred scan.');
      // Closing the preview drops its pending rejection too; seller Reject then starts empty.
      (root.querySelector('.seller-document-preview__heading app-button button') as HTMLButtonElement).click();
      await fixture.whenStable();
      expect(root.querySelector('.seller-document-preview')).toBeNull();
      expect(confirmPopup()).toBeNull();
      await clickDialogButton('Reject');
      expect(rejectionRemarks()?.value).toBe('');
      await cancelPopup();
      expect(updateDecision).not.toHaveBeenCalled();
      expect(rejectDocument).not.toHaveBeenCalled();
    });

    it('keeps the popup open, and its Cancel and × disabled, while the request runs', async () => {
      const service = TestBed.inject(SellerVerificationService);
      vi.spyOn(service, 'getSellerDetails').mockReturnValue(of(sellerWithDocumentStatuses(allApproved, 'Pending', 'Pending')));
      const answer = new Subject<string>();
      vi.spyOn(service, 'updateSellerDecision').mockReturnValue(answer);
      await openFirstSeller();
      await clickDialogButton('Approve');
      await confirmInPopup();

      expect(confirmPopup()?.textContent).toContain('Processing...');
      expect((root.querySelector('.seller-confirm-dialog .seller-dialog__close') as HTMLButtonElement).disabled).toBe(true);
      expect(
        (root.querySelector('.seller-confirm-dialog__actions app-button:first-child button') as HTMLButtonElement).disabled,
      ).toBe(true);
      for (const [, close] of closeWays.slice(2)) close(); // Esc and the backdrop
      await fixture.whenStable();
      expect(confirmPopup()).not.toBeNull();

      answer.next('Seller approved successfully.');
      answer.complete();
      await fixture.whenStable();
      expect(confirmPopup()).toBeNull();
    });
  });

  it('requests details using each selected seller ID and status', async () => {
    const service = TestBed.inject(SellerVerificationService);
    const getDetails = vi.spyOn(service, 'getSellerDetails');

    await openFirstSeller();
    expect(getDetails).toHaveBeenNthCalledWith(1, 101, 'Pending');
    (root.querySelector('.seller-dialog__close') as HTMLButtonElement).click();
    await fixture.whenStable();

    const secondSellerDetails = root.querySelector(
      'tbody tr:nth-child(2) app-button button',
    ) as HTMLButtonElement;
    secondSellerDetails.click();
    await fixture.whenStable();

    expect(getDetails).toHaveBeenNthCalledWith(2, 102, 'Pending');
    expect(root.querySelector('.seller-dialog')?.textContent).toContain('Business 2');
  });

  // CHANGED: no Remarks box in Seller Details any more (rejection remarks are entered in the Reject popup).
  it('shows both actions, without remarks, only when every required document is approved', async () => {
    const service = TestBed.inject(SellerVerificationService);
    const refreshListing = vi.spyOn(service, 'getSellers');
    const getSellerDetails = vi
      .spyOn(service, 'getSellerDetails')
      .mockImplementation((_sellerId, requestedStatus = 'Pending') =>
        of({
          ...sellerWithDocumentStatuses(
            REQUIRED_SELLER_DOCUMENT_TYPES.map(() => 'Approved' as const),
            requestedStatus.toUpperCase() === 'APPROVED' ? 'Approved' : 'Pending',
          ),
          documentVerificationStatus:
            requestedStatus.toUpperCase() === 'APPROVED' ? ('Approved' as const) : ('Pending' as const),
        }),
      );
    const updateDecision = vi.spyOn(service, 'updateSellerDecision');
    await openFirstSeller();

    expect(root.querySelector('.seller-dialog textarea')).toBeNull();
    expect(hasSellerAction('Approve')).toBe(true);
    expect(hasSellerAction('Reject')).toBe(true);
    expect(root.querySelector('.seller-dialog__actions')?.textContent).not.toContain('Edit Seller');

    await clickDialogButton('Approve');
    expect(rejectionRemarks()).toBeNull();
    const listingCalls = refreshListing.mock.calls.length;
    refreshListing.mockReturnValueOnce(
      of({ items: sellers.slice(1), total: sellers.length - 1, hasNext: false }),
    );
    await clickDialogButton('Confirm Approve');
    await fixture.whenStable();

    expect(updateDecision).toHaveBeenCalledWith({
      SELLER_ID: 101,
      DECISION: 'APPROVED',
    });
    // CHANGED: the Seller Details dialog closes after the approval API succeeded; the listing refreshes once.
    expect(root.querySelector('.seller-dialog')).toBeNull();
    expect(getSellerDetails).toHaveBeenCalledOnce();
    expect(refreshListing).toHaveBeenCalledTimes(listingCalls + 1);
    expect(root.querySelectorAll('.sellers-table tbody tr')).toHaveLength(5);
  });

  // CHANGED: the Seller Details dialog closes only once the approval API has succeeded (it used to stay open).
  it('closes the Seller Details dialog only after the seller approval API succeeds', async () => {
    const service = TestBed.inject(SellerVerificationService);
    const getSellerDetails = vi.spyOn(service, 'getSellerDetails').mockReturnValue(of(
      sellerWithDocumentStatuses(
        REQUIRED_SELLER_DOCUMENT_TYPES.map(() => 'Approved' as const),
        'Pending',
        'Approved',
      ),
    ));
    const pendingDecision = new Subject<string>();
    const updateDecision = vi.spyOn(service, 'updateSellerDecision').mockReturnValue(pendingDecision);
    const getSellers = vi.spyOn(service, 'getSellers');
    const showSuccess = vi.spyOn(TestBed.inject(ToastService), 'showSuccess');
    await openFirstSeller();

    expect(root.querySelector('.seller-document-status')?.textContent).toContain('Approved');
    expect(root.querySelector('.seller-dialog textarea')).toBeNull();
    expect(hasSellerAction('Approve')).toBe(true);

    await clickDialogButton('Approve');
    await clickDialogButton('Confirm Approve');

    expect(updateDecision).toHaveBeenCalledWith({
      SELLER_ID: 101,
      DECISION: 'APPROVED',
    });
    expect(root.querySelector('.seller-dialog')).not.toBeNull();
    expect(showSuccess).not.toHaveBeenCalled();
    const listingCalls = getSellers.mock.calls.length;

    pendingDecision.next('Seller approved successfully.');
    pendingDecision.complete();
    await fixture.whenStable();

    expect(showSuccess).toHaveBeenCalledWith('Seller approved successfully.');
    expect(root.querySelector('.seller-dialog')).toBeNull();
    expect(getSellerDetails).toHaveBeenCalledOnce();
    expect(getSellers).toHaveBeenCalledTimes(listingCalls + 1);
  });

  // CHANGED (new)
  it.each([
    ['Approve', 'Confirm Approve', 'APPROVED', 'Seller approval failed.', 'Approved' as const],
    ['Reject', 'Confirm Reject', 'REJECTED', 'Seller rejection failed.', 'Rejected' as const],
  ])('keeps the Seller Details dialog open when the seller %s API fails', async (action, confirm, decision, error, firstDocument) => {
    const service = TestBed.inject(SellerVerificationService);
    vi.spyOn(service, 'getSellerDetails').mockReturnValue(of(
      sellerWithDocumentStatuses([firstDocument, 'Approved', 'Approved', 'Approved', 'Approved', 'Approved']),
    ));
    const updateDecision = vi
      .spyOn(service, 'updateSellerDecision')
      .mockReturnValue(throwError(() => new Error(error)));
    const showError = vi.spyOn(TestBed.inject(ToastService), 'showError');
    const showSuccess = vi.spyOn(TestBed.inject(ToastService), 'showSuccess');
    await openFirstSeller();

    await clickDialogButton(action);
    // CHANGED: a seller rejection needs its remarks.
    if (decision === 'REJECTED') await enterRejectionRemarks('Documents do not match.');
    await clickDialogButton(confirm);

    expect(updateDecision).toHaveBeenCalledWith(
      decision === 'REJECTED'
        ? { SELLER_ID: 101, DECISION: decision, REJECTION_REASON: 'Documents do not match.' }
        : { SELLER_ID: 101, DECISION: decision },
    );
    expect(showError).toHaveBeenCalledWith(error);
    expect(showSuccess).not.toHaveBeenCalled();
    expect(root.querySelector('.seller-dialog')).not.toBeNull();
    // CHANGED: the confirmation popup stays open for a retry and shows the error.
    expect(confirmPopup()).not.toBeNull();
    expect(root.querySelector('.seller-confirm-dialog__notice')?.textContent).toContain(error);
  });

  // CHANGED (new)
  it('reloads Seller Details after a document approval so the seller can then be approved in the same dialog', async () => {
    const service = TestBed.inject(SellerVerificationService);
    const getSellerDetails = vi.spyOn(service, 'getSellerDetails')
      .mockReturnValueOnce(of(
        sellerWithDocumentStatuses(['Pending', 'Approved', 'Approved', 'Approved', 'Approved', 'Approved']),
      ))
      .mockReturnValue(of(
        sellerWithDocumentStatuses(REQUIRED_SELLER_DOCUMENT_TYPES.map(() => 'Approved' as const)),
      ));
    // The refreshed listing no longer has the seller (its documents are no longer pending).
    vi.spyOn(service, 'getSellers').mockReturnValue(
      of({ items: sellers.slice(1), total: sellers.length - 1, hasNext: false }),
    );
    const updateDecision = vi.spyOn(service, 'updateSellerDecision');
    await openFirstSeller();
    expect(hasSellerAction('Approve')).toBe(false);

    (root.querySelector('.seller-documents tbody app-button button') as HTMLButtonElement).click();
    await fixture.whenStable();
    (root.querySelector('.seller-document-preview__footer .btn--success') as HTMLButtonElement).click();
    await fixture.whenStable();
    (
      root.querySelector('.seller-confirm-dialog__confirm button') as HTMLButtonElement
    ).click();
    await fixture.whenStable();

    expect(root.querySelector('.seller-document-preview')).toBeNull();
    expect(root.querySelector('.seller-dialog')).not.toBeNull();
    expect(root.querySelectorAll('.sellers-table tbody tr')).toHaveLength(5);
    expect(getSellerDetails).toHaveBeenCalledTimes(2);
    expect(hasSellerAction('Approve')).toBe(true);

    // A second document decision still reloads the open seller, although its row left the listing.
    (root.querySelector('.seller-documents tbody app-button button') as HTMLButtonElement).click();
    await fixture.whenStable();
    (root.querySelector('.seller-document-preview__deny button') as HTMLButtonElement).click();
    await fixture.whenStable();
    const remarks = root.querySelector('#seller-rejection-remarks') as HTMLTextAreaElement;
    remarks.value = 'Expired certificate.';
    remarks.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    (
      root.querySelector('.seller-confirm-dialog__confirm button') as HTMLButtonElement
    ).click();
    await fixture.whenStable();

    expect(root.querySelector('.seller-document-preview')).toBeNull();
    expect(root.querySelector('.seller-dialog')).not.toBeNull();
    expect(getSellerDetails).toHaveBeenCalledTimes(3);

    await clickDialogButton('Approve');
    await clickDialogButton('Confirm Approve');
    expect(updateDecision).toHaveBeenCalledWith({ SELLER_ID: 101, DECISION: 'APPROVED' });
    expect(root.querySelector('.seller-dialog')).toBeNull();
  });

  it('shows Reject but not Approve when any required document is pending', async () => {
    const service = TestBed.inject(SellerVerificationService);
    vi.spyOn(service, 'getSellerDetails').mockReturnValue(
      of(
        sellerWithDocumentStatuses([
          'Approved',
          'Pending',
          'Approved',
          'Approved',
          'Approved',
          'Approved',
        ]),
      ),
    );
    await openFirstSeller();

    expect(root.querySelector('.seller-dialog textarea')).toBeNull();
    expect(hasSellerAction('Approve')).toBe(false);
    expect(root.querySelector('.seller-dialog__notice')?.textContent).toContain(
      'until every mandatory document has been reviewed and approved',
    );
    expect(hasSellerAction('Reject')).toBe(true);
  });

  it('warns when an approved seller has a rejected mandatory document without changing seller status', async () => {
    const service = TestBed.inject(SellerVerificationService);
    const updateDecision = vi.spyOn(service, 'updateSellerDecision');
    vi.spyOn(service, 'getSellerDetails').mockReturnValue(
      of(
        sellerWithDocumentStatuses(
          ['Rejected', 'Approved', 'Approved', 'Approved', 'Approved', 'Approved'],
          'Approved',
        ),
      ),
    );
    await openFirstSeller();

    expect(root.querySelector('.seller-status')?.textContent).toContain('Approved');
    expect(root.querySelector('.seller-document-status')?.textContent).toContain('Rejected');
    expect(root.querySelector('.seller-decision-confirm[role="alert"]')?.textContent).toContain(
      'GST Certificate',
    );
    expect(root.querySelector('.seller-decision-confirm[role="alert"]')?.textContent).toContain(
      'backend seller status has not changed',
    );
    expect(hasSellerAction('Approve')).toBe(false);
    expect(hasSellerAction('Reject')).toBe(false);
    expect(updateDecision).not.toHaveBeenCalled();
  });

  it('shows only seller Reject when a required document is rejected and submits the rejection', async () => {
    const service = TestBed.inject(SellerVerificationService);
    const getSellerDetails = vi
      .spyOn(service, 'getSellerDetails')
      .mockImplementation((_sellerId, requestedStatus = 'Pending') =>
        of(
          sellerWithDocumentStatuses(
            ['Rejected', 'Approved', 'Approved', 'Approved', 'Approved', 'Approved'],
            requestedStatus.toUpperCase() === 'REJECTED' ? 'Rejected' : 'Pending',
          ),
        ),
      );
    const updateDecision = vi.spyOn(service, 'updateSellerDecision');
    await openFirstSeller();

    expect(root.querySelector('.seller-dialog textarea')).toBeNull();
    expect(hasSellerAction('Approve')).toBe(false);
    expect(root.querySelector('.seller-dialog__notice')?.textContent).toContain(
      'while any mandatory document is rejected',
    );
    expect(hasSellerAction('Reject')).toBe(true);
    await clickDialogButton('Reject');
    expect(confirmPopup()?.textContent).toContain('Reject this seller?');
    expect(updateDecision).not.toHaveBeenCalled();
    // CHANGED: the seller rejection's remarks are required and sent as REJECTION_REASON.
    await enterRejectionRemarks('GST Certificate was rejected.');
    await clickDialogButton('Confirm Reject');
    await fixture.whenStable();

    expect(updateDecision).toHaveBeenCalledWith({
      SELLER_ID: 101,
      DECISION: 'REJECTED',
      REJECTION_REASON: 'GST Certificate was rejected.',
    });

    // CHANGED: the Seller Details dialog closes after the rejection API succeeded.
    expect(root.querySelector('.seller-dialog')).toBeNull();
    expect(getSellerDetails).toHaveBeenCalledOnce();
  });

  it('hides seller approval actions and remarks when the seller is already Approved', async () => {
    const service = TestBed.inject(SellerVerificationService);
    vi.spyOn(service, 'getSellerDetails').mockReturnValue(
      of({
        ...sellerWithDocumentStatuses(
          REQUIRED_SELLER_DOCUMENT_TYPES.map(() => 'Approved' as const),
          'Approved',
          'Approved',
        ),
        documentVerificationStatus: 'Approved',
      }),
    );
    await openFirstSeller();

    expect(root.querySelector('.seller-document-status')?.textContent).toContain('Approved');
    expect(root.querySelector('.seller-dialog textarea')).toBeNull();
    expect(hasSellerAction('Approve')).toBe(false);
    expect(hasSellerAction('Reject')).toBe(false);
  });

  it('allows a rejected document to be approved again and closes only the document dialog on success', async () => {
    const service = TestBed.inject(SellerVerificationService);
    const rejectedDocumentSeller = sellerWithDocumentStatuses(
      ['Rejected', 'Approved', 'Approved', 'Approved', 'Approved', 'Approved'],
      'Pending',
      'Rejected',
    );
    const getSellerDetails = vi.spyOn(service, 'getSellerDetails').mockReturnValue(of(rejectedDocumentSeller));
    const approveDocument = vi
      .spyOn(service, 'approveDocument')
      .mockReturnValue(of('Document approved successfully.'));

    await openFirstSeller();
    (root.querySelector('.seller-documents tbody app-button button') as HTMLButtonElement).click();
    await fixture.whenStable();

    const approveButton = root.querySelector(
      '.seller-document-preview__decision-actions .seller-document-preview__decision:not(.seller-document-preview__deny) button',
    ) as HTMLButtonElement | null;
    const rejectButton = root.querySelector(
      '.seller-document-preview__decision-actions .seller-document-preview__deny button',
    ) as HTMLButtonElement | null;
    expect(approveButton).not.toBeNull();
    expect(rejectButton).toBeNull();

    approveButton?.click();
    await fixture.whenStable();
    expect(root.querySelector('.seller-confirm-dialog')).not.toBeNull();
    (
      root.querySelector(
        '.seller-confirm-dialog__confirm button',
      ) as HTMLButtonElement
    ).click();
    await fixture.whenStable();

    expect(approveDocument).toHaveBeenCalledWith({
      DOCUMENT_ID: 201,
      PROOF_TYPE: 'GST_CERTIFICATE',
    });
    expect(getSellerDetails).toHaveBeenCalledTimes(2);
    expect(root.querySelector('.seller-document-preview')).toBeNull();
    expect(root.querySelector('.seller-dialog')).not.toBeNull();
  });

  it('allows an approved document to be rejected only with remarks and closes only the document dialog on success', async () => {
    const service = TestBed.inject(SellerVerificationService);
    const approvedDocumentSeller = sellerWithDocumentStatuses(
      REQUIRED_SELLER_DOCUMENT_TYPES.map(() => 'Approved' as const),
      'Pending',
      'Approved',
    );
    const getSellerDetails = vi.spyOn(service, 'getSellerDetails').mockReturnValue(of(approvedDocumentSeller));
    const rejectDocument = vi
      .spyOn(service, 'rejectDocument')
      .mockReturnValue(of('Document rejected successfully.'));

    await openFirstSeller();
    (root.querySelector('.seller-documents tbody app-button button') as HTMLButtonElement).click();
    await fixture.whenStable();

    const approveButton = root.querySelector(
      '.seller-document-preview__decision-actions .seller-document-preview__decision:not(.seller-document-preview__deny) button',
    ) as HTMLButtonElement | null;
    const rejectButton = root.querySelector(
      '.seller-document-preview__decision-actions .seller-document-preview__deny button',
    ) as HTMLButtonElement | null;
    expect(approveButton).toBeNull();
    expect(rejectButton).not.toBeNull();

    rejectButton?.click();
    await fixture.whenStable();
    expect(root.querySelector('#seller-rejection-remarks')).not.toBeNull();
    const remarks = root.querySelector('#seller-rejection-remarks') as HTMLTextAreaElement;
    remarks.value = 'Document information is outdated.';
    remarks.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    (root.querySelector('.seller-confirm-dialog__confirm button') as HTMLButtonElement).click();
    await fixture.whenStable();

    expect(rejectDocument).toHaveBeenCalledWith({
      DOCUMENT_ID: 201,
      PROOF_TYPE: 'GST_CERTIFICATE',
      REJECTION_REASON: 'Document information is outdated.',
    });
    expect(getSellerDetails).toHaveBeenCalledTimes(2);
    expect(root.querySelector('.seller-document-preview')).toBeNull();
    expect(root.querySelector('.seller-dialog')).not.toBeNull();
  });

  it('prevents further decisions when the seller status is already Approved or Rejected', async () => {
    const service = TestBed.inject(SellerVerificationService);
    vi.spyOn(service, 'getSellerDetails').mockImplementation((sellerId) =>
      of({
        ...sellerWithDocumentStatuses(
          REQUIRED_SELLER_DOCUMENT_TYPES.map(() => 'Approved' as const),
          sellerId === 101 ? 'Approved' : 'Rejected',
        ),
        id: sellerId - 100,
        sellerId,
      }),
    );

    await openFirstSeller();
    expect(root.querySelector('.seller-status')?.textContent).toContain('Approved');
    expect(root.querySelector('.seller-dialog textarea')).toBeNull();
    expect(root.querySelector('.seller-dialog__actions')?.textContent).not.toContain('Edit Seller');
    expect(hasSellerAction('Approve')).toBe(false);
    expect(hasSellerAction('Reject')).toBe(false);

    (root.querySelector('.seller-dialog__close') as HTMLButtonElement).click();
    await fixture.whenStable();
    (root.querySelector('tbody tr:nth-child(2) app-button button') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(root.querySelector('.seller-status')?.textContent).toContain('Rejected');
    expect(root.querySelector('.seller-dialog textarea')).toBeNull();
    expect(root.querySelector('.seller-dialog__actions')?.textContent).not.toContain('Edit Seller');
    expect(hasSellerAction('Approve')).toBe(false);
    expect(hasSellerAction('Reject')).toBe(false);
  });

  it('does not expose the Edit Seller action in Seller Details', async () => {
    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    await openFirstSeller();
    await clickDialogButton('Edit Seller');

    expect(navigate).not.toHaveBeenCalled();
    expect(root.querySelector('.seller-dialog')?.textContent).not.toContain('Edit Seller');
  });
});
