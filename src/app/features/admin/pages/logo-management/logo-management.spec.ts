import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MASTER_DATA_CHANNEL, MASTER_DATA_REFRESH_DELAY_MS } from '@core/services/master-data-sync.service';
import { ToastService } from '@core/services/toast.service';
import { LogoManagementService, MAX_LOGO_FILE_SIZE_BYTES } from '../../services/logo-management.service';
import { LogoManagement } from './logo-management';

const LOGO_URL = 'https://cdn.example.com/organization-logo/one.png';
// CHANGED: the listing is exactly logo/get?id=-1&status=1 (the user's rule; it was id=1).
// CHANGED: also the Home header's request now (it shows the newest active logo); HOME_URL (id=1) is gone.
const LIST_URL = '/api/logo/get?id=-1&status=1';
/** A LOGO_URL as the page shows it: versioned by UPDATED_AT, so a file replaced at the same URL is not a cached copy. */
// CHANGED (new)
const shown = (url: string, updatedAt = '2026-12-09T05:16:57.000Z'): string => `${url}?v=${Date.parse(updatedAt)}`;
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

function logo(id = 1, overrides: Record<string, unknown> = {}) {
  return {
    ORG_LOGO_ID: id,
    LOGO: 'organization-logo/one.png',
    LOGO_URL,
    CREATED_BY: 8,
    CREATED_AT: '2026-12-09T05:02:38.000Z',
    UPDATED_BY: 8,
    UPDATED_AT: '2026-12-09T05:16:57.000Z',
    STATUS: 1,
    ...overrides,
  };
}

describe('LogoManagement', () => {
  let fixture: ComponentFixture<LogoManagement>;
  let http: HttpTestingController;
  let toast: ToastService;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const text = (element: Element | null | undefined = root()): string =>
    (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const button = (label: string): HTMLButtonElement =>
    Array.from(root().querySelectorAll<HTMLButtonElement>('app-button button'))
      .find((candidate) => text(candidate).includes(label))!;
  const logoActionButton = (action: 'Edit' | 'Delete', id = 1): HTMLButtonElement =>
    root().querySelector<HTMLButtonElement>(`[aria-label="${action} logo ${id}"]`)!;
  const chooseFile = (input: HTMLInputElement, file: File): void => {
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change'));
    fixture.detectChanges();
  };

  beforeEach(async () => {
    Object.assign(URL, {
      createObjectURL: vi.fn((file: File) => `blob:${file.name}`),
      revokeObjectURL: vi.fn(),
    });
    await TestBed.configureTestingModule({
      imports: [LogoManagement],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    fixture = TestBed.createComponent(LogoManagement);
    http = TestBed.inject(HttpTestingController);
    toast = TestBed.inject(ToastService);
    fixture.detectChanges();
    http.expectOne(LIST_URL).flush({
      success: true,
      message: 'Organization logo fetched successfully',
      count: 1,
      data: [logo()],
    });
    fixture.detectChanges();
  });

  /** Another Logo Management screen, whose listing gets `answer`. */
  const openAnother = (answer: () => void): HTMLElement => {
    const other = TestBed.createComponent(LogoManagement);
    other.detectChanges();
    answer();
    other.detectChanges();
    return other.nativeElement as HTMLElement;
  };

  afterEach(() => {
    toast.dismiss();
    http.verify();
    vi.restoreAllMocks();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: originalCreateObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: originalRevokeObjectURL });
  });

  it('lists the logo image, identifier, status and API metadata', () => {
    expect(text(root().querySelector('.logo-card__heading'))).toContain('Logo #1');
    expect(text(root().querySelector('.logo-card__heading'))).toContain('Active');
    const details = root().querySelector('.logo-card__details');
    expect(text(details)).toContain('one.png');
    expect(details?.querySelector('dd')?.getAttribute('title')).toBe('organization-logo/one.png');
    expect(text(details)).toContain('Uploaded');
    expect(text(details)).toContain('2026');
    expect(text(details)).not.toContain('2026-12-09T05:02:38.000Z');
    expect(text(details)).toContain('by 8');
    expect(root().querySelector('.logo-card__media img')?.getAttribute('src')).toBe(shown(LOGO_URL));
    expect(logoActionButton('Edit').disabled).toBe(false);
    expect(logoActionButton('Delete').disabled).toBe(false);
  });

  // CHANGED (new)
  // CHANGED: Home shows the newest active logo of this same request (the user's choice); no second request.
  it('marks the logo Home shows, from the listing\'s own answer', () => {
    expect(root().querySelector('.logo-card')?.classList.contains('is-live')).toBe(true);
    expect(text(root().querySelector('.logo-card__live'))).toBe('Shown on Home');
    expect(TestBed.inject(LogoManagementService).activeLogo()?.id).toBe(1);
    http.expectNone(LIST_URL);
  });

  // CHANGED (new): cross-tab logo sync. Node's BroadcastChannel delivers between channels of one process, so a second
  // channel stands for another tab.
  it('reads the listing again when another tab changed a logo, in one request shared with the toolbar logo', async () => {
    const otherTab = new BroadcastChannel(MASTER_DATA_CHANNEL);
    try {
      otherTab.postMessage({ type: 'master-data-changed', source: 'another-tab', kinds: ['logos'] });
      const request = await vi.waitFor(() => http.expectOne(LIST_URL), { timeout: MASTER_DATA_REFRESH_DELAY_MS + 1000 });
      request.flush({
        success: true,
        data: [logo(), logo(9, { LOGO_URL: 'https://cdn.example.com/organization-logo/nine.png', UPDATED_AT: '2026-12-16T09:00:00.000Z' })],
      });
      fixture.detectChanges();

      const cards = Array.from(root().querySelectorAll('.logo-card'));
      expect(cards.map((card) => text(card.querySelector('.logo-card__heading')))).toEqual([
        expect.stringContaining('Logo #1'),
        expect.stringContaining('Logo #9'),
      ]);
      expect(cards.map((card) => card.classList.contains('is-live'))).toEqual([false, true]);
      expect(TestBed.inject(LogoManagementService).activeLogo()?.id).toBe(9);
    } finally {
      otherTab.close();
    }
  });

  // CHANGED (new): id=-1 answers every active logo: each is listed.
  // CHANGED: the one marked is the most recently uploaded or replaced (dev's case: #3 replaced after #4's upload).
  it('lists every active logo, and marks the most recently uploaded or replaced one as shown on Home', () => {
    const other = openAnother(() =>
      http.expectOne(LIST_URL).flush({
        success: true,
        count: 2,
        data: [
          logo(4, { LOGO: 'organization-logo/four.png', CREATED_AT: '2026-12-09T10:17:00.000Z', UPDATED_AT: null }),
          logo(3, { LOGO: 'organization-logo/three.png', CREATED_AT: '2026-12-09T10:16:00.000Z', UPDATED_AT: '2026-12-09T11:09:00.000Z' }),
        ],
      }),
    );
    const cards = Array.from(other.querySelectorAll('.logo-card'));
    expect(cards.map((card) => text(card.querySelector('.logo-card__heading')))).toEqual([
      expect.stringContaining('Logo #4'),
      expect.stringContaining('Logo #3'),
    ]);
    expect(cards.map((card) => card.classList.contains('is-live'))).toEqual([false, true]);
    expect(TestBed.inject(LogoManagementService).activeLogo()?.id).toBe(3);
  });

  // CHANGED (new): the user's exact listing request.
  // CHANGED: id=-1 (it was id=1).
  it('lists only with logo/get?id=-1&status=1, never logo/get without parameters, and has no filters', () => {
    http.expectNone('/api/logo/get');
    expect(root().querySelector('#logo-id-filter')).toBeNull();
    expect(root().querySelector('#logo-status-filter')).toBeNull();
    expect(button('Apply filters')).toBeUndefined();
    expect(text(root().querySelector('.logo-note'))).toContain('shows the most recently uploaded or replaced active logo');
  });

  it('shows the empty state when the API has no logo data', () => {
    const other = openAnother(() => http.expectOne(LIST_URL).flush({ success: true, count: 0, data: {} }));
    expect(other.querySelector('.logo-card')).toBeNull();
    expect(text(other.querySelector('.logo-management__empty'))).toContain('No active logo');
    // CHANGED: no active logo: Home shows its default logo.
    expect(TestBed.inject(LogoManagementService).activeLogo()).toBeNull();
  });

  it('treats a 404 answer as no logo, not as an error', () => {
    const other = openAnother(() => http.expectOne(LIST_URL).flush(
      { success: false, message: 'Organization logo not found' },
      { status: 404, statusText: 'Not Found' },
    ));
    expect(text(other.querySelector('.logo-management__empty'))).toContain('No active logo');
    expect(other.querySelector('[role="alert"]')).toBeNull();
  });

  it('shows a placeholder when the logo has neither LOGO_URL nor LOGO', () => {
    const other = openAnother(() => http.expectOne(LIST_URL).flush({
      success: true,
      data: [logo(1, { LOGO: null, LOGO_URL: null, CREATED_BY: null, UPDATED_AT: null })],
    }));
    expect(other.querySelector('.logo-card__media img')).toBeNull();
    expect(text(other.querySelector('.logo-card__placeholder'))).toBe('Image unavailable');
    expect(text(other.querySelector('.logo-card__details'))).toContain('—');
  });

  it('shows the API message and retries the same request when the listing fails', () => {
    const other = openAnother(() => http.expectOne(LIST_URL).flush(
      { success: false, message: 'Logos are unavailable.' },
      { status: 500, statusText: 'Server Error' },
    ));
    expect(text(other.querySelector('.logo-state--error'))).toContain('Logos are unavailable.');
    const retry = Array.from(other.querySelectorAll<HTMLButtonElement>('app-button button'))
      .find((candidate) => text(candidate) === 'Try again')!;
    retry.click();
    http.expectOne(LIST_URL).flush({ success: true, data: [logo()] });
  });

  it('falls back to the stored S3 key when the provided LOGO_URL cannot be displayed', () => {
    const image = root().querySelector('.logo-card__media img') as HTMLImageElement;
    image.dispatchEvent(new Event('error'));
    fixture.detectChanges();

    http.expectOne((request) => request.url.endsWith('/s3/images/organization-logo/one.png')).flush({
      success: true,
      imageKey: 'organization-logo/one.png',
      imageUrl: 'https://signed.example.com/fresh-logo.png',
      expiresIn: 3600,
    });
    fixture.detectChanges();
    expect(root().querySelector('.logo-card__media img')?.getAttribute('src'))
      .toBe('https://signed.example.com/fresh-logo.png');
  });

  it('previews the selected file and posts it as multipart field logo, then refreshes the listing', () => {
    button('Upload Logo').click();
    fixture.detectChanges();
    const file = new File(['image'], 'organization.png', { type: 'image/png' });
    const input = root().querySelector('.logo-dialog input[type="file"]') as HTMLInputElement;
    expect(input.accept).toBe('image/*');
    chooseFile(input, file);

    expect(root().querySelector('.logo-upload-form__preview img')?.getAttribute('src')).toBe('blob:organization.png');
    expect(text(root().querySelector('.logo-file'))).toContain('organization.png');
    expect(text(root().querySelector('.logo-file'))).toContain('5 B');
    button('Upload logo').click();
    fixture.detectChanges();
    expect(text(root().querySelector('.logo-dropzone__busy'))).toContain('Uploading…');
    expect(button('Cancel').disabled).toBe(true);
    fixture.detectChanges();
    const request = http.expectOne('/api/logo/insert');
    expect(request.request.method).toBe('POST');
    expect(request.request.headers.has('Content-Type')).toBe(false);
    const sentFile = (request.request.body as FormData).get('logo') as File;
    expect(sentFile.name).toBe(file.name);
    expect(sentFile.type).toBe(file.type);
    request.flush({
      success: true,
      message: 'Organization logo inserted successfully',
      data: logo(1, { LOGO: 'organization-logo/two.png', LOGO_URL: 'https://cdn.example.com/two.png' }),
    });
    fixture.detectChanges();
    http.expectOne(LIST_URL).flush({
      success: true,
      count: 1,
      data: [logo(1, { LOGO: 'organization-logo/two.png', LOGO_URL: 'https://cdn.example.com/two.png' })],
    });
    fixture.detectChanges();

    expect(root().querySelector('.logo-dialog')).toBeNull();
    expect(text(root().querySelector('.logo-card__heading'))).toContain('Logo #1');
    expect(root().querySelector('.logo-card__media img')?.getAttribute('src'))
      .toBe(shown('https://cdn.example.com/two.png'));
    expect(toast.current()).toEqual({ type: 'success', message: 'Organization logo inserted successfully' });
    // The store header now shows the new logo (CHANGED: from the reloaded listing, with no request of its own).
    expect(TestBed.inject(LogoManagementService).activeLogo()?.logoUrl).toBe('https://cdn.example.com/two.png');
  });

  // CHANGED (new)
  it('takes an image dropped on the upload area, and Remove clears it', () => {
    button('Upload Logo').click();
    fixture.detectChanges();
    const dropzone = root().querySelector('.logo-dropzone') as HTMLElement;
    const file = new File(['image'], 'dropped.svg', { type: 'image/svg+xml' });
    const dragOver = Object.assign(new Event('dragover', { cancelable: true }), { dataTransfer: { dropEffect: 'none' } });
    dropzone.dispatchEvent(dragOver);
    fixture.detectChanges();
    expect(dragOver.defaultPrevented).toBe(true);
    expect(dropzone.classList.contains('is-dragging')).toBe(true);

    dropzone.dispatchEvent(Object.assign(new Event('drop', { cancelable: true }), { dataTransfer: { files: [file] } }));
    fixture.detectChanges();
    expect(dropzone.classList.contains('is-dragging')).toBe(false);
    expect(root().querySelector('.logo-upload-form__preview img')?.getAttribute('src')).toBe('blob:dropped.svg');
    expect(button('Upload logo').disabled).toBe(false);

    (root().querySelector('.logo-file__remove') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root().querySelector('.logo-upload-form__preview img')).toBeNull();
    expect(root().querySelector('.logo-file')).toBeNull();
    expect(button('Upload logo').disabled).toBe(true);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:dropped.svg');
  });

  it('rejects a dropped file that is not an image', () => {
    button('Upload Logo').click();
    fixture.detectChanges();
    const file = new File(['text'], 'notes.txt', { type: 'text/plain' });
    root().querySelector('.logo-dropzone')!
      .dispatchEvent(Object.assign(new Event('drop', { cancelable: true }), { dataTransfer: { files: [file] } }));
    fixture.detectChanges();

    expect(text(root().querySelector('.logo-upload-form__error'))).toContain('Choose an image file.');
    expect(root().querySelector('.logo-dropzone')?.classList.contains('is-invalid')).toBe(true);
    expect(button('Upload logo').disabled).toBe(true);
  });

  it('previews a replacement, updates the selected logo, and refreshes the listing', () => {
    logoActionButton('Edit').click();
    fixture.detectChanges();
    expect(text(root().querySelector('.logo-dialog__heading'))).toContain('Replace organization logo');
    expect(root().querySelector('.logo-upload-form__current img')?.getAttribute('src')).toBe(shown(LOGO_URL));
    expect(root().querySelector('.logo-upload-form__preview img')).toBeNull();

    const file = new File(['replacement'], 'replacement.png', { type: 'image/png' });
    const input = root().querySelector('.logo-dialog input[type="file"]') as HTMLInputElement;
    expect(input.accept).toBe('image/*');
    chooseFile(input, file);
    // The current logo and the new one side by side.
    expect(root().querySelector('.logo-upload-form__current img')?.getAttribute('src')).toBe(shown(LOGO_URL));
    expect(root().querySelector('.logo-upload-form__preview img')?.getAttribute('src')).toBe('blob:replacement.png');

    button('Save changes').click();
    fixture.detectChanges();
    const request = http.expectOne('/api/logo/update/1');
    expect(request.request.method).toBe('PUT');
    expect(request.request.headers.has('Content-Type')).toBe(false);
    expect((request.request.body as FormData).get('logo')).toBeInstanceOf(File);
    request.flush({
      success: true,
      message: 'Organization logo updated successfully',
      data: logo(1, {
        LOGO: 'organization-logo/replacement.png',
        LOGO_URL: 'https://cdn.example.com/replacement.png',
      }),
    });
    fixture.detectChanges();

    expect(root().querySelector('.logo-dialog')).toBeNull();
    expect(root().querySelector('.logo-card__media img')?.getAttribute('src'))
      .toBe(shown('https://cdn.example.com/replacement.png'));
    // CHANGED: Home's logo comes from the reloaded listing (the same request), not a request of its own.
    http.expectOne(LIST_URL).flush({
      success: true,
      data: [logo(1, {
        LOGO: 'organization-logo/replacement.png',
        LOGO_URL: 'https://cdn.example.com/replacement.png',
      })],
    });
    fixture.detectChanges();

    expect(text(root().querySelector('.logo-card__heading'))).toContain('Active');
    expect(toast.current()).toEqual({ type: 'success', message: 'Organization logo updated successfully' });
    expect(TestBed.inject(LogoManagementService).activeLogo()?.logoUrl).toBe('https://cdn.example.com/replacement.png');
  });

  // CHANGED (new)
  it('shows the new file after a replace at the same LOGO_URL, not the cached old one', () => {
    const replacedAt = '2026-12-09T10:00:00.000Z';
    logoActionButton('Edit').click();
    fixture.detectChanges();
    chooseFile(
      root().querySelector('.logo-dialog input[type="file"]') as HTMLInputElement,
      new File(['wider'], 'wider.svg', { type: 'image/svg+xml' }),
    );
    button('Save changes').click();
    fixture.detectChanges();
    // The backend overwrote the same object: same LOGO and LOGO_URL, only UPDATED_AT is new.
    http.expectOne('/api/logo/update/1').flush({
      success: true,
      message: 'Organization logo updated successfully',
      data: logo(1, { UPDATED_AT: replacedAt }),
    });
    fixture.detectChanges();

    const cardSrc = root().querySelector('.logo-card__media img')?.getAttribute('src');
    expect(cardSrc).toBe(shown(LOGO_URL, replacedAt));
    expect(cardSrc).not.toBe(shown(LOGO_URL));
    http.expectOne(LIST_URL).flush({ success: true, data: [logo(1, { UPDATED_AT: replacedAt })] });
    fixture.detectChanges();

    expect(root().querySelector('.logo-card__media img')?.getAttribute('src')).toBe(shown(LOGO_URL, replacedAt));
    expect(TestBed.inject(LogoManagementService).activeLogo()?.updatedAt).toBe(replacedAt);
    // The Replace dialog's "current logo" is the new file too.
    logoActionButton('Edit').click();
    fixture.detectChanges();
    expect(root().querySelector('.logo-upload-form__current img')?.getAttribute('src'))
      .toBe(shown(LOGO_URL, replacedAt));
  });

  it('rejects a selected image larger than 2 MB before updating', () => {
    logoActionButton('Edit').click();
    fixture.detectChanges();
    const input = root().querySelector('.logo-dialog input[type="file"]') as HTMLInputElement;
    const file = new File([new Uint8Array(MAX_LOGO_FILE_SIZE_BYTES + 1)], 'large.png', { type: 'image/png' });
    chooseFile(input, file);

    expect(text(root().querySelector('.logo-upload-form__error'))).toContain('2 MB or smaller');
    expect(button('Save changes').disabled).toBe(true);
    http.expectNone('/api/logo/update/1');
  });

  it('requires confirmation, deletes without a body, and clears the deleted logo', () => {
    logoActionButton('Delete').click();
    fixture.detectChanges();
    expect(text(root().querySelector('[role="alertdialog"]'))).toContain('Logo #1');
    http.expectNone('/api/logo/delete/1');

    button('Delete').click();
    fixture.detectChanges();
    const request = http.expectOne('/api/logo/delete/1');
    expect(request.request.method).toBe('DELETE');
    expect(request.request.body).toBeNull();
    expect(button('Cancel').disabled).toBe(true);
    expect(button('Deleting…').disabled).toBe(true);
    request.flush({ success: true, message: 'Organization logo deleted successfully' });
    fixture.detectChanges();

    expect(root().querySelector('[role="alertdialog"]')).toBeNull();
    expect(root().querySelector('.logo-card')).toBeNull();
    expect(text(root().querySelector('.logo-management__empty'))).toContain('No active logo');
    // CHANGED: Home drops the deleted logo at once: none is active any more (its default logo).
    expect(TestBed.inject(LogoManagementService).activeLogo()).toBeNull();
    http.expectOne(LIST_URL).flush({ success: true, count: 0, data: [] });
    fixture.detectChanges();
    expect(toast.current()).toEqual({ type: 'success', message: 'Organization logo deleted successfully' });
    expect(TestBed.inject(LogoManagementService).activeLogo()).toBeNull();
  });

  it('keeps the delete confirmation open and displays an API error', () => {
    logoActionButton('Delete').click();
    fixture.detectChanges();
    button('Delete').click();
    fixture.detectChanges();
    http.expectOne('/api/logo/delete/1').flush({
      success: false,
      message: 'Logo deletion was rejected.',
    });
    fixture.detectChanges();

    expect(text(root().querySelector('[role="alert"]'))).toContain('Logo deletion was rejected.');
    expect(root().querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(toast.current()).toEqual({ type: 'error', message: 'Logo deletion was rejected.' });
  });
});
