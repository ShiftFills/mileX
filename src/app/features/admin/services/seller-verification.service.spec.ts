import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { API_BASE_URL } from '@core/config/api.config';
import { AuthService } from '@core/services/auth.service';
import { SellerExportQuery, SellerVerificationRecord, SellerVerificationService } from './seller-verification.service';

function tokenFor(userId: number): string {
  return `header.${btoa(JSON.stringify({ USER_ID: userId })).replace(/=/g, '')}.signature`;
}

describe('SellerVerificationService', () => {
  let service: SellerVerificationService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: 'https://api.example.test/api' },
      ],
    });
    service = TestBed.inject(SellerVerificationService);
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(AuthService).setSession(
      { id: '60', email: '', firstName: 'Admin', lastName: '' },
      tokenFor(60),
    );
  });

  afterEach(() => http.verify());

  it('keeps the seller ID separate from the verification row ID', () => {
    let result: unknown;
    service.getSellers(1, 6).subscribe((page) => (result = page));

    http
      .expectOne(
        (request) =>
          request.url === 'https://api.example.test/api/seller_verification/get' &&
          request.params.get('BUSINESS_TYPE_ID') === '-1' &&
          request.params.get('SELLER_ID') === '-1' &&
          request.params.get('DOCUMENT_VERIFICATION_STATUS') === 'PENDING' &&
          request.params.get('LIMIT') === '6' &&
          request.params.get('OFFSET') === '0',
      )
      .flush({
        status: 'SUCCESS',
        data: [
          {
            VERIFICATION_ID: 18,
            SELLER_ID: 6,
            DOCUMENT_ID: 12,
            BANK_DETAIL_ID: 14,
            SELLER_NAME: 'Seller',
            BUSINESS_NAME: 'Example Business',
          },
        ],
        total: 1,
      });

    expect(result).toMatchObject({
      items: [{ id: 18, sellerId: 6, documentId: 12, bankDetailId: 14 }],
      total: 1,
    });
  });

  it('sends selected business type and document status with date and pagination filters', () => {
    let result: unknown;
    service.getSellers(2, 5, 30, 42, 'Approved').subscribe((page) => (result = page));

    http
      .expectOne(
        (request) =>
          request.url.endsWith('/seller_verification/get') &&
          request.params.get('SELLER_ID') === '-1' &&
          request.params.get('BUSINESS_TYPE_ID') === '42' &&
          request.params.get('DOCUMENT_VERIFICATION_STATUS') === 'APPROVED' &&
          request.params.get('DAYS') === '30' &&
          request.params.get('STATUS_ID') === null &&
          request.params.get('VERIFICATION_STATUS') === null &&
          request.params.get('LIMIT') === '5' &&
          request.params.get('OFFSET') === '5',
      )
      .flush({
        status: true,
        message: 'Seller details fetched successfully',
        data: [
          {
            VERIFICATION_ID: 19,
            SELLER_ID: 7,
            SELLER_NAME: 'Approved Seller',
            VERIFICATION_STATUS: 'APPROVED',
          },
        ],
        pagination: { totalRecords: 6 },
      });

    expect(result).toMatchObject({
      items: [{ id: 19, sellerId: 7, sellerName: 'Approved Seller', status: 'Approved' }],
      total: 6,
      hasNext: false,
    });
  });

  it('rejects listing rows without a seller ID needed to open the edit flow', () => {
    let error: unknown;
    service.getSellers(1, 6).subscribe({ error: (result: unknown) => (error = result) });

    http
      .expectOne((request) => request.url.endsWith('/seller_verification/get'))
      .flush({
        status: 'SUCCESS',
        data: [{ VERIFICATION_ID: 18, SELLER_NAME: 'Seller' }],
      });

    expect(error).toEqual(
      new Error('The seller verification API returned a seller with an invalid SELLER_ID.'),
    );
  });

  // CHANGED (new): documents uploaded to S3 keep their key (storageKey); legacy file names keep their /uploads URL.
  it('keeps the S3 key of an uploaded document instead of building an /uploads URL for it', () => {
    let result: SellerVerificationRecord | undefined;
    service.getSellerDetails(59).subscribe((seller) => (result = seller as SellerVerificationRecord));

    http.expectOne((request) => request.url.endsWith('/seller_verification/get')).flush({
      status: true,
      data: [{
        VERIFICATION_ID: 118, SELLER_ID: 59, SELLER_NAME: 'S', BUSINESS_NAME: 'B', VERIFICATION_STATUS: 'PENDING',
        DOCUMENT_ID: 12,
        GST_CERTIFICATE: 'documents/9210035e12d5f8ee185b4b73febb919f.png',
        PAN_CARD: 'pan card.pdf',
      }],
    });

    const documents = result?.documents ?? [];
    expect(documents.find((document) => document.proofType === 'GST_CERTIFICATE')).toMatchObject({
      fileName: 'documents/9210035e12d5f8ee185b4b73febb919f.png',
      url: '',
      storageKey: 'documents/9210035e12d5f8ee185b4b73febb919f.png',
    });
    const pan = documents.find((document) => document.proofType === 'PAN_CARD');
    expect(pan).toMatchObject({ url: '/uploads/pan%20card.pdf' });
    expect(pan).not.toHaveProperty('storageKey');
  });

  it('loads details for the selected seller and maps the returned seller record', () => {
    let result: unknown;
    service.getSellerDetails(59).subscribe((seller) => (result = seller));

    http
      .expectOne(
        (request) =>
          request.url.endsWith('/seller_verification/get') &&
          request.params.get('SELLER_ID') === '59' &&
          request.params.get('VERIFICATION_STATUS') === null &&
          request.params.get('LIMIT') === null &&
          request.params.get('OFFSET') === null,
      )
      .flush({
        status: true,
        message: 'Seller details fetched successfully',
        data: [
          {
            VERIFICATION_ID: 118,
            SELLER_ID: 59,
            SELLER_NAME: 'Selected Seller',
            BUSINESS_NAME: 'Selected Business',
            VERIFICATION_STATUS: 'PENDING',
            SELLER_STATUS: 'APPROVED',
            DOCUMENT_VERIFICATION_STATUS: 'APPROVED',
            DOCUMENT_STATUS: 'REJECTED',
            DOCUMENT_ID: 12,
            GST_CERTIFICATE: 'gst certificate.pdf',
            GST_CERTIFICATE_DOCUMENT_VERIFICATION_STATUS: 'APPROVED',
            PAN_CARD: 'pan.pdf',
            PAN_CARD_DOCUMENT_VERIFICATION_STATUS: 'REJECTED',
            BUSINESS_REGISTRATION_CERTIFICATE: 'registration.pdf',
            ADDRESS_PROOF: null,
            OWNER_DIRECTOR_ID_PROOF: 'owner-id.pdf',
            BANK_PROOF: 'bank.pdf',
            OTHER_SUPPORTING_DOCUMENT: null,
          },
        ],
      });

    expect(result).toMatchObject({
      id: 118,
      sellerId: 59,
      sellerName: 'Selected Seller',
      businessName: 'Selected Business',
      status: 'Approved',
      documentVerificationStatus: 'Approved',
    });
    const mappedSeller = result as SellerVerificationRecord;
    expect(
      mappedSeller.documents.find((document) => document.proofType === 'GST_CERTIFICATE'),
    ).toMatchObject({ required: true, status: 'Approved' });
    expect(
      mappedSeller.documents.find((document) => document.proofType === 'PAN_CARD'),
    ).toMatchObject({ required: true, status: 'Rejected' });
    expect(
      mappedSeller.documents.find((document) => document.proofType === 'OTHER_SUPPORTING_DOCUMENT'),
    ).toMatchObject({ required: false });
    expect(
      mappedSeller.documents.find(
        (document) => document.proofType === 'BUSINESS_REGISTRATION_CERTIFICATE',
      ),
    ).toMatchObject({ required: true, status: 'Pending' });
  });

  it('maps API seller approval statuses to the seller status model', () => {
    let approved: SellerVerificationRecord | null | undefined;
    let rejected: SellerVerificationRecord | null | undefined;
    let statusAliasApproved: SellerVerificationRecord | null | undefined;
    let activeSeller: SellerVerificationRecord | null | undefined;
    let lowercaseActiveSeller: SellerVerificationRecord | null | undefined;
    service.getSellerDetails(59).subscribe((seller) => (approved = seller));
    service.getSellerDetails(60).subscribe((seller) => (rejected = seller));
    service.getSellerDetails(61).subscribe((seller) => (statusAliasApproved = seller));
    service.getSellerDetails(62).subscribe((seller) => (activeSeller = seller));
    service.getSellerDetails(63).subscribe((seller) => (lowercaseActiveSeller = seller));

    http
      .expectOne((request) => request.params.get('SELLER_ID') === '59')
      .flush({
        status: true,
        data: [
          {
            SELLER_ID: 59,
            VERIFICATION_STATUS: 'PENDING',
            SELLER_STATUS: 'APPROVED',
            DOCUMENT_STATUS: 'APPROVED',
          },
        ],
      });
    http
      .expectOne((request) => request.params.get('SELLER_ID') === '60')
      .flush({
        status: true,
        data: [{ SELLER_ID: 60, SELLER_STATUS: 'REJECTED' }],
      });
    http
      .expectOne((request) => request.params.get('SELLER_ID') === '61')
      .flush({
        status: true,
        data: [{ SELLER_ID: 61, STATUS: 'APPROVED' }],
      });
    http
      .expectOne((request) => request.params.get('SELLER_ID') === '62')
      .flush({
        status: true,
        data: [{ SELLER_ID: 62, SELLER_STATUS: 'ACTIVE' }],
      });
    http
      .expectOne((request) => request.params.get('SELLER_ID') === '63')
      .flush({
        status: true,
        data: [{ SELLER_ID: 63, SELLER_STATUS: 'active' }],
      });

    expect(approved?.status).toBe('Approved');
    expect(approved?.documentVerificationStatus).toBe('Approved');
    expect(rejected?.status).toBe('Rejected');
    expect(statusAliasApproved?.status).toBe('Approved');
    expect(activeSeller?.status).toBe('Approved');
    expect(lowercaseActiveSeller?.status).toBe('Pending');
  });

  it('maps each document verification status and rejection reason from the API response', () => {
    let result: unknown;
    service.getSellerDetails(59).subscribe((seller) => (result = seller));
    http
      .expectOne((request) => request.params.get('SELLER_ID') === '59')
      .flush({
        status: true,
        data: [
          {
            VERIFICATION_ID: 118,
            SELLER_ID: 59,
            VERIFICATION_STATUS: 'PENDING',
            DOCUMENT_ID: 12,
            GST_CERTIFICATE: 'gst.pdf',
            GST_CERTIFICATE_DOCUMENT_VERIFICATION_STATUS: 'REJECTED',
            GST_CERTIFICATE_REJECTION_REASON: 'Missing stamp',
            PAN_CARD: 'pan.pdf',
            PAN_CARD_DOCUMENT_VERIFICATION_STATUS: 'APPROVED',
          },
        ],
      });

    const documents = (result as SellerVerificationRecord | null)?.documents;
    expect(documents?.find((document) => document.proofType === 'GST_CERTIFICATE')).toMatchObject({
      status: 'Rejected',
      rejectionReason: 'Missing stamp',
    });
    expect(documents?.find((document) => document.proofType === 'PAN_CARD')).toMatchObject({
      status: 'Approved',
    });
  });

  it('maps the API individual status fields and keeps a missing optional document out of the gate', () => {
    let result: unknown;
    service.getSellerDetails(59).subscribe((seller) => (result = seller));
    http
      .expectOne((request) => request.params.get('SELLER_ID') === '59')
      .flush({
        status: true,
        data: [
          {
            VERIFICATION_ID: 118,
            SELLER_ID: 59,
            SELLER_STATUS: 'PENDING',
            DOCUMENT_VERIFICATION_STATUS: 'APPROVED',
            DOCUMENT_STATUS: 'REJECTED',
            DOCUMENT_ID: 12,
            GST_CERTIFICATE: 'gst.pdf',
            GST_CERTIFICATION_STATUS: 'APPROVED',
            PAN_CARD: 'pan.pdf',
            PAN_CARD_STATUS: 'PENDING',
            BUSINESS_REGISTRATION_CERTIFICATE_STATUS: 'REJECTED',
            ADDRESS_PROOF_STATUS: 'APPROVED',
            OWNER_DIRECTOR_ID_PROOF_STATUS: 'APPROVED',
            BANK_PROOF_STATUS: 'APPROVED',
            OTHER_SUPPORTING_DOCUMENT: null,
            BUSINESS_REGISTRATION_CERTIFICATE: null,
          },
        ],
      });

    const documents = (result as SellerVerificationRecord | null)?.documents;
    const seller = result as SellerVerificationRecord;
    expect(seller.status).toBe('Pending');
    expect(seller.documentVerificationStatus).toBe('Approved');
    expect(documents?.find((document) => document.proofType === 'GST_CERTIFICATE')?.status).toBe(
      'Approved',
    );
    expect(documents?.find((document) => document.proofType === 'PAN_CARD')?.status).toBe(
      'Pending',
    );
    expect(
      documents?.find((document) => document.proofType === 'BUSINESS_REGISTRATION_CERTIFICATE'),
    ).toMatchObject({ status: 'Rejected', fileName: 'Not Available' });
    expect(documents?.find((document) => document.proofType === 'ADDRESS_PROOF')?.status).toBe(
      'Approved',
    );
    expect(
      documents?.find((document) => document.proofType === 'OWNER_DIRECTOR_ID_PROOF')?.status,
    ).toBe('Approved');
    expect(documents?.find((document) => document.proofType === 'BANK_PROOF')?.status).toBe(
      'Approved',
    );
    const optionalDocument = documents?.find(
      (document) => document.proofType === 'OTHER_SUPPORTING_DOCUMENT',
    );
    expect(optionalDocument).toMatchObject({ required: false, fileName: 'Not Available' });
    expect(optionalDocument?.status).toBeUndefined();
  });

  it('defaults a null or unexpected document verification status to Pending', () => {
    let result: unknown;
    service.getSellerDetails(59).subscribe((seller) => (result = seller));
    http
      .expectOne((request) => request.params.get('SELLER_ID') === '59')
      .flush({
        status: true,
        data: [
          {
            VERIFICATION_ID: 118,
            SELLER_ID: 59,
            VERIFICATION_STATUS: 'APPROVED',
            DOCUMENT_VERIFICATION_STATUS: null,
          },
        ],
      });

    expect(result).toMatchObject({
      status: 'Approved',
      documentVerificationStatus: 'Pending',
    });
  });

  it('updates seller approval with the dynamic seller ID and approved decision', () => {
    let result: unknown;
    service
      .updateSellerDecision({
        SELLER_ID: 7,
        DECISION: 'APPROVED',
      })
      .subscribe((message) => (result = message));

    const request = http.expectOne('https://api.example.test/api/seller_approve_reject/update');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({
      SELLER_ID: 7,
      DECISION: 'APPROVED',
      UPDATED_BY: 60,
    });
    request.flush({ status: 'SUCCESS', message: 'Seller approved.' });

    expect(result).toBe('Seller approved.');
  });

  // CHANGED: the rejection sends its remarks as REJECTION_REASON (trimmed).
  it('updates seller rejection with its remarks and surfaces API failures', () => {
    let error: unknown;
    service
      .updateSellerDecision({
        SELLER_ID: 9,
        DECISION: 'REJECTED',
        REJECTION_REASON: '  PAN and GST names do not match.  ',
      })
      .subscribe({ error: (result: unknown) => (error = result) });

    const request = http.expectOne('https://api.example.test/api/seller_approve_reject/update');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({
      SELLER_ID: 9,
      DECISION: 'REJECTED',
      UPDATED_BY: 60,
      REJECTION_REASON: 'PAN and GST names do not match.',
    });
    request.flush({ status: false, message: 'Seller cannot be rejected.' });

    expect(error).toEqual(new Error('Seller cannot be rejected.'));
  });

  // CHANGED (new)
  it('requires remarks for a seller rejection and never sends any with an approval', () => {
    for (const reason of [undefined, '', '   ']) {
      expect(() => service.updateSellerDecision({ SELLER_ID: 9, DECISION: 'REJECTED', REJECTION_REASON: reason }))
        .toThrow('A rejection reason is required.');
    }
    http.expectNone(() => true);

    service.updateSellerDecision({ SELLER_ID: 7, DECISION: 'APPROVED', REJECTION_REASON: 'Left over' }).subscribe();
    const request = http.expectOne('https://api.example.test/api/seller_approve_reject/update');
    expect(request.request.body).toEqual({ SELLER_ID: 7, DECISION: 'APPROVED', UPDATED_BY: 60 });
    request.flush({ status: 'SUCCESS', message: 'Seller approved.' });
  });

  it('approves a selected proof using its document ID and proof type', () => {
    let result: unknown;
    service
      .approveDocument({
        DOCUMENT_ID: 12,
        PROOF_TYPE: 'GST_CERTIFICATE',
      })
      .subscribe((message) => (result = message));

    const request = http.expectOne('https://api.example.test/api/document_verification/approve');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({
      DOCUMENT_ID: 12,
      PROOF_TYPE: 'GST_CERTIFICATE',
      UPDATED_BY: 60,
    });
    request.flush({ status: true, message: 'Document approved.' });

    expect(result).toBe('Document approved.');
  });

  it('does not send review requests when the access token has no user ID', () => {
    TestBed.inject(AuthService).setSession(
      { id: '60', email: '', firstName: 'Admin', lastName: '' },
      'invalid-token',
    );
    let failure: unknown;
    service
      .approveDocument({ DOCUMENT_ID: 12, PROOF_TYPE: 'GST_CERTIFICATE' })
      .subscribe({ error: (error: unknown) => (failure = error) });

    expect(failure).toEqual(
      new Error('A valid authenticated user ID is required to review documents.'),
    );
    http.expectNone((request) => request.url.endsWith('/document_verification/approve'));
  });

  it('rejects a selected proof with a trimmed mandatory reason', () => {
    let result: unknown;
    service
      .rejectDocument({
        DOCUMENT_ID: 14,
        PROOF_TYPE: 'PAN_CARD',
        REJECTION_REASON: '  PAN copy is unreadable  ',
      })
      .subscribe((message) => (result = message));

    const request = http.expectOne('https://api.example.test/api/document_verification/reject');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({
      DOCUMENT_ID: 14,
      PROOF_TYPE: 'PAN_CARD',
      REJECTION_REASON: 'PAN copy is unreadable',
      UPDATED_BY: 60,
    });
    request.flush({ status: 'SUCCESS', message: 'Document rejected.' });

    expect(result).toBe('Document rejected.');
  });

  it('rejects an empty rejection reason and API failure envelopes', () => {
    expect(() =>
      service.rejectDocument({
        DOCUMENT_ID: 12,
        PROOF_TYPE: 'GST_CERTIFICATE',
        REJECTION_REASON: ' ',
      }),
    ).toThrowError('A rejection reason is required.');

    let error: unknown;
    service
      .approveDocument({
        DOCUMENT_ID: 12,
        PROOF_TYPE: 'GST_CERTIFICATE',
      })
      .subscribe({ error: (result: unknown) => (error = result) });
    http
      .expectOne('https://api.example.test/api/document_verification/approve')
      .flush({ status: false, message: 'Document is already approved.' });

    expect(error).toEqual(new Error('Document is already approved.'));
  });

  it('returns null for a successful empty details response', () => {
    let result: unknown;
    service.getSellerDetails(59).subscribe((seller) => (result = seller));
    http
      .expectOne((request) => request.params.get('SELLER_ID') === '59')
      .flush({ status: true, data: [] });
    expect(result).toBeNull();
  });

  // CHANGED (new): the Seller Details dialog fields, read with the seller onboarding / bank details column names.
  it('maps the business, contact person, bank and status details of the selected seller', () => {
    let result: SellerVerificationRecord | null | undefined;
    service.getSellerDetails(45).subscribe((seller) => (result = seller));

    http.expectOne((request) =>
      request.url === 'https://api.example.test/api/seller_verification/get' && request.params.get('SELLER_ID') === '45',
    ).flush({
      status: 'SUCCESS',
      data: [{
        SELLER_ID: 45, SELLER_NAME: 'Rahul', BUSINESS_NAME: 'Ocean Electronics',
        BUSINESS_TYPE: 2, BUSINESS_TYPE_NAME: 'Partnership', BUSINESS_ADDRESS: ' 12 Market Road ', CITY: 'Chennai',
        STATE: 31, COUNTRY: 1, PINCODE: '600017', BUSINESS_REGISTRATION_NUMBER: 'REG-778',
        CONTACT_PERSON_NAME: 'Priya', CONTACT_PERSON_MOBILE: 9876500000, CONTACT_PERSON_EMAIL: 'priya@example.com',
        ACCOUNT_HOLDER_NAME: 'Ocean Electronics', BANK_NAME: 'State Bank of India', BRANCH_NAME: 'T Nagar',
        ACCOUNT_NUMBER: '123456789012', IFSC_CODE: 'SBIN0001234', ACCOUNT_TYPE_ID: 2,
        DOCUMENT_VERIFICATION_STATUS: 'PENDING', DOCUMENT_STATUS: 'SUBMITTED', REJECTION_REASON: null,
        VERIFICATION_REMARKS: '', CREATED_BY: 1, UPDATED_BY: 1, CREATED_AT: '2026-11-19T10:00:00Z',
      }],
    });

    expect(result?.details).toEqual({
      businessType: 'Partnership', businessAddress: '12 Market Road', city: 'Chennai', state: '31', country: '1',
      pincode: '600017', registrationNumber: 'REG-778',
      contactPersonName: 'Priya', contactPersonMobile: '9876500000', contactPersonEmail: 'priya@example.com',
      accountHolderName: 'Ocean Electronics', bankName: 'State Bank of India', branchName: 'T Nagar',
      accountNumber: '123456789012', ifscCode: 'SBIN0001234', accountType: '2',
      documentStatus: 'SUBMITTED', rejectionReason: '',
    });
  });

  // CHANGED (new): the Export button (GET seller_verification/export), answered with a file.
  describe('exportSellers', () => {
    const EXPORT_URL = 'https://api.example.test/api/seller_verification/export';
    const EXPORTED_ON = new Date(2026, 10, 30, 10, 0);
    const defaults: SellerExportQuery = {
      BUSINESS_TYPE_ID: -1, SELLER_ID: -1, DOCUMENT_VERIFICATION_STATUS: 'PENDING', DAYS: 7,
    };
    const XLSX_BYTES = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00]);
    const jsonBlob = (body: unknown): Blob => new Blob([JSON.stringify(body)], { type: 'application/json' });

    it('sends the default filters as documented and asks for a file', () => {
      service.exportSellers(defaults, EXPORTED_ON).subscribe();

      const request = http.expectOne((candidate) => candidate.url === EXPORT_URL);
      expect(request.request.method).toBe('GET');
      expect(request.request.responseType).toBe('blob');
      expect(request.request.urlWithParams).toBe(
        `${EXPORT_URL}?BUSINESS_TYPE_ID=-1&SELLER_ID=-1&DOCUMENT_VERIFICATION_STATUS=PENDING&DAYS=7`,
      );
      request.flush(new Blob(['a,b'], { type: 'text/csv' }));
    });

    it('sends the selected business type, seller, status (upper case) and days', () => {
      service
        .exportSellers({ BUSINESS_TYPE_ID: 55, SELLER_ID: 104, DOCUMENT_VERIFICATION_STATUS: ' approved ', DAYS: 30 }, EXPORTED_ON)
        .subscribe();

      const request = http.expectOne((candidate) => candidate.url === EXPORT_URL);
      expect(request.request.urlWithParams).toBe(
        `${EXPORT_URL}?BUSINESS_TYPE_ID=55&SELLER_ID=104&DOCUMENT_VERIFICATION_STATUS=APPROVED&DAYS=30`,
      );
      request.flush(new Blob(['a,b'], { type: 'text/csv' }));
    });

    it('saves the file under the name Content-Disposition gives, else sellers-export-<date>', async () => {
      const named = firstValueFrom(service.exportSellers(defaults, EXPORTED_ON));
      http.expectOne((candidate) => candidate.url === EXPORT_URL).flush(new Blob([XLSX_BYTES]), {
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': 'attachment; filename="Seller_Verification_Report.xlsx"',
        },
      });
      const file = await named;
      expect(file.fileName).toBe('Seller_Verification_Report.xlsx');
      expect(file.file.type).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');

      const unnamed = firstValueFrom(service.exportSellers(defaults, EXPORTED_ON));
      http.expectOne((candidate) => candidate.url === EXPORT_URL).flush(new Blob(['Seller,Status\nGreenMart,PENDING']), {
        headers: { 'Content-Type': 'text/csv; charset=utf-8' },
      });
      expect((await unnamed).fileName).toBe('sellers-export-2026-11-30.csv');
    });

    it('reports a FAILED answer sent instead of a file, and the API message of a failed request', async () => {
      const failed = firstValueFrom(service.exportSellers(defaults, EXPORTED_ON));
      http.expectOne((candidate) => candidate.url === EXPORT_URL).flush(
        jsonBlob({ status: 'FAILED', message: 'No sellers found for the selected filters' }),
        { headers: { 'Content-Type': 'application/json' } },
      );
      await expect(failed).rejects.toThrow('No sellers found for the selected filters');

      const unauthorized = firstValueFrom(service.exportSellers(defaults, EXPORTED_ON));
      http.expectOne((candidate) => candidate.url === EXPORT_URL).flush(
        jsonBlob({ status: 'FAILED', message: 'Access token is required' }),
        { status: 401, statusText: 'Unauthorized' },
      );
      const error = await unauthorized.catch((caught: unknown) => caught);
      expect(service.getExportErrorMessage(error)).toBe('Access token is required');

      const bare = firstValueFrom(service.exportSellers(defaults, EXPORTED_ON));
      http.expectOne((candidate) => candidate.url === EXPORT_URL).flush(null, { status: 502, statusText: 'Bad Gateway' });
      expect(service.getExportErrorMessage(await bare.catch((caught: unknown) => caught)))
        .toBe('Sellers could not be exported. (HTTP 502)');
    });

    it('rejects invalid filters without a request', async () => {
      for (const [query, message] of [
        [{ ...defaults, BUSINESS_TYPE_ID: 0 }, 'BUSINESS_TYPE_ID must be -1 or a positive safe integer.'],
        [{ ...defaults, SELLER_ID: Number.NaN }, 'SELLER_ID must be -1 or a positive safe integer.'],
        [{ ...defaults, DOCUMENT_VERIFICATION_STATUS: ' ' }, 'A document verification status is required.'],
        [{ ...defaults, DAYS: 0 }, 'The date filter must be a positive number of days.'],
      ] as const) {
        await expect(firstValueFrom(service.exportSellers(query))).rejects.toThrow(message);
      }
      http.expectNone((candidate) => candidate.url === EXPORT_URL);
    });
  });
});
