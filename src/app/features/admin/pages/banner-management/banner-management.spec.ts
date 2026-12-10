// CHANGED (new): Admin Banner Management screen.
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API_BASE_URL } from '@core/config/api.config';
import { ToastService } from '@core/services/toast.service';
import { BannerManagement } from './banner-management';

const pageUrl = (offset = 0, status = -1): string =>
  `/api/banner/get?BANNER_ID=-1&STATUS=${status}&LIMIT=5&OFFSET=${offset}`;

function banner(id: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    BANNER_ID: id,
    BANNER_TITLE: `Banner ${id}`,
    BANNER_SUBTITLE: '',
    BANNER_DESCRIPTION: '',
    BUTTON_TEXT: '',
    BUTTON_URL: '',
    DISPLAY_ORDER: id,
    STATUS: 1,
    BANNER_TYPE: 'hero_slider',
    BANNER_IMAGE: `https://cdn.example.com/banner-${id}.png`,
    ...overrides,
  };
}

const SUMMER = banner(1, {
  BANNER_TITLE: 'Everything You Need',
  BANNER_SUBTITLE: 'All in One Place',
  BANNER_DESCRIPTION: 'Fashion, Electronics, Home',
  BUTTON_TEXT: 'Shop Now',
  BUTTON_URL: '/products',
  DISPLAY_ORDER: 1,
});
const WINTER = banner(2, {
  BANNER_TITLE: 'Winter Deals', STATUS: 0, DISPLAY_ORDER: 2, BANNER_IMAGE: 'banners/winter.png',
  BANNER_TYPE: 'promo_card',
});

/** A FormData body as [key, value] pairs, a file as "file:<name>". */
function entries(request: TestRequest): [string, string][] {
  const body = request.request.body;
  expect(body).toBeInstanceOf(FormData);
  return [...(body as FormData).entries()].map(([key, value]) => [key, value instanceof File ? `file:${value.name}` : value]);
}

/** A sent file's text (an SVG's markup). */
function readText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

describe('BannerManagement', () => {
  let fixture: ComponentFixture<BannerManagement>;
  let http: HttpTestingController;
  let toast: ToastService;
  const createObjectURL = vi.fn((file: File) => `blob:${file.name}`);
  const revokeObjectURL = vi.fn();
  const image = new File(['png-bytes'], 'sale.png', { type: 'image/png' });

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const text = (element: Element | null | undefined = root()): string =>
    (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const rows = (): HTMLElement[] => Array.from(root().querySelectorAll('tbody tr'));
  const titles = (): string[] => rows().map((row) => text(row.querySelector('.banner-text__title')));
  const headers = (): string[] => Array.from(root().querySelectorAll('thead th'), (th) => text(th));
  const dialog = (): HTMLElement | null => root().querySelector('.banner-dialog:not(.banner-dialog--delete)');
  const deleteDialog = (): HTMLElement | null => root().querySelector('.banner-dialog--delete');
  const field = <T extends HTMLElement = HTMLInputElement>(id: string): T => root().querySelector(`#${id}`) as T;
  const errors = (): string[] => Array.from(dialog()?.querySelectorAll('.banner-field__error') ?? [], (error) => text(error));
  const pagination = (): string => text(root().querySelector('app-pagination'));
  const buttonIn = (container: Element | null, label: string): HTMLButtonElement =>
    Array.from(container?.querySelectorAll<HTMLButtonElement>('button') ?? []).find((button) => text(button).includes(label))!;
  const actionButton = (title: string, action: 'Edit' | 'Delete'): HTMLButtonElement =>
    root().querySelector(`button[aria-label="${action} ${title}"]`) as HTMLButtonElement;
  const nextPage = (): HTMLButtonElement => root().querySelector('app-pagination button[aria-label="Next page"]') as HTMLButtonElement;

  const settle = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  async function type(id: string, value: string): Promise<void> {
    const input = field<HTMLInputElement | HTMLTextAreaElement>(id);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await settle();
  }

  async function choose(id: string, value: string): Promise<void> {
    const select = field<HTMLSelectElement>(id);
    select.value = value;
    select.dispatchEvent(new Event('change'));
    await settle();
  }

  async function pickImage(file: File): Promise<void> {
    const input = dialog()!.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change'));
    await settle();
  }

  async function click(button: HTMLButtonElement): Promise<void> {
    button.click();
    await settle();
  }

  async function submit(): Promise<void> {
    dialog()!.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
  }

  async function flushPage(data: unknown[], extra: Record<string, unknown> = {}, url = pageUrl()): Promise<void> {
    http.expectOne(url).flush({ STATUS: 'SUCCESS', COUNT: data.length, DATA: data, ...extra });
    await settle();
  }

  /** The S3 key's signed URL (Winter Deals' image). */
  function flushSignedUrls(): void {
    for (const request of http.match((req) => req.url.includes('/s3/images/'))) {
      const key = request.request.url.split('/s3/images/')[1];
      request.flush({ success: true, imageKey: key, imageUrl: `https://signed.example/${key}`, expiresIn: 3600 });
    }
  }

  async function open(data: unknown[] = [SUMMER, WINTER], extra: Record<string, unknown> = {}): Promise<void> {
    fixture = TestBed.createComponent(BannerManagement);
    fixture.detectChanges();
    await flushPage(data, extra);
    flushSignedUrls();
    await settle();
  }

  beforeEach(async () => {
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    createObjectURL.mockClear();
    await TestBed.configureTestingModule({
      imports: [BannerManagement],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: API_BASE_URL, useValue: '/api' },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    toast = TestBed.inject(ToastService);
  });

  afterEach(() => {
    toast.dismiss();
    http.verify();
  });

  describe('listing', () => {
    it('reads a page (BANNER_ID=-1, every status, LIMIT 5) and shows each banner\'s image, text, button, order and status', async () => {
      fixture = TestBed.createComponent(BannerManagement);
      fixture.detectChanges();
      expect(text(root().querySelector('[role="status"]'))).toContain('Loading banners');
      await flushPage([SUMMER, WINTER]);
      flushSignedUrls();
      await settle();

      expect(text(root().querySelector('h1'))).toContain('Banner Management');
      expect(headers()).toEqual(['Image', 'Banner', 'Button', 'Type', 'Order', 'Status', 'Actions']);
      expect(titles()).toEqual(['Everything You Need', 'Winter Deals']);
      const [summer, winter] = rows();
      expect(text(summer)).toContain('All in One Place');
      expect(text(summer)).toContain('Fashion, Electronics, Home');
      expect(text(summer)).toContain('ID 1');
      expect(text(summer.querySelector('.banner-button__text'))).toBe('Shop Now');
      expect(text(summer.querySelector('.banner-button__url'))).toBe('/products');
      expect(text(summer.querySelector('.banner-type'))).toBe('Hero Slider');
      expect(text(summer.querySelectorAll('td')[4])).toBe('1');
      expect(text(summer.querySelector('app-badge'))).toBe('Active');
      expect(summer.querySelector('img.banner-thumb')?.getAttribute('src')).toBe('https://cdn.example.com/banner-1.png');
      // An S3 key is shown through its signed URL.
      expect(winter.querySelector('img.banner-thumb')?.getAttribute('src')).toBe('https://signed.example/banners/winter.png');
      expect(text(winter.querySelector('.banner-muted'))).toBe('No button');
      expect(text(winter.querySelector('.banner-type'))).toBe('Promo Card');
      expect(text(winter.querySelector('app-badge'))).toBe('Inactive');
      expect(actionButton('Winter Deals', 'Edit')).toBeTruthy();
      expect(actionButton('Winter Deals', 'Delete')).toBeTruthy();
      expect(pagination()).toContain('Showing 1–2 of 2 banners');
    });

    it('shows a dash for a missing or null BANNER_TYPE', async () => {
      await open([
        banner(3, { BANNER_TYPE: null }),
        banner(4, { BANNER_TYPE: undefined }),
      ]);
      expect(rows().map((row) => text(row.querySelector('.banner-type')))).toEqual(['—', '—']);
    });

    it('pages with LIMIT / OFFSET, taking the total from COUNT', async () => {
      await open([1, 2, 3, 4, 5].map((id) => banner(id)), { COUNT: 7 });
      expect(pagination()).toContain('Showing 1–5 of 7 banners');

      await click(nextPage());
      await flushPage([banner(6), banner(7)], { COUNT: 7 }, pageUrl(5));
      expect(titles()).toEqual(['Banner 6', 'Banner 7']);
      expect(pagination()).toContain('Showing 6–7 of 7 banners');
    });

    it('without a total, offers the next page of a full one, and steps back when it is empty', async () => {
      const five = [1, 2, 3, 4, 5].map((id) => banner(id));
      await open(five);
      expect(pagination()).toContain('Showing 1–5 banners on this page');
      expect(nextPage().disabled).toBe(false);

      await click(nextPage());
      await flushPage([], {}, pageUrl(5));
      // Page 2 is empty: page 1 is read again and is the last.
      await flushPage(five, {}, pageUrl(0));
      expect(titles()).toEqual(['Banner 1', 'Banner 2', 'Banner 3', 'Banner 4', 'Banner 5']);
      expect(pagination()).toContain('Showing 1–5 of 5 banners');
      expect(nextPage().disabled).toBe(true);
    });

    it('pages an API that ignores LIMIT itself, without another request', async () => {
      await open([1, 2, 3, 4, 5, 6, 7].map((id) => banner(id)));
      expect(titles()).toEqual(['Banner 1', 'Banner 2', 'Banner 3', 'Banner 4', 'Banner 5']);
      expect(pagination()).toContain('Showing 1–5 of 7 banners');

      await click(nextPage());
      expect(titles()).toEqual(['Banner 6', 'Banner 7']);
      http.expectNone((request) => request.url.includes('banner/get'));
    });

    it('filters by status through the API (STATUS=1 / 0), from the first page', async () => {
      await open();
      await choose('banner-status-filter', 'active');
      await flushPage([SUMMER], {}, pageUrl(0, 1));
      expect(titles()).toEqual(['Everything You Need']);

      await choose('banner-status-filter', 'inactive');
      await flushPage([], {}, pageUrl(0, 0));
      flushSignedUrls();
      expect(text(root().querySelector('tbody'))).toContain('No inactive banners.');
    });

    it('shows the empty state, and a failed read with Try again', async () => {
      await open([]);
      expect(text(root().querySelector('.banner-empty'))).toContain('No banners yet');

      fixture.destroy();
      fixture = TestBed.createComponent(BannerManagement);
      fixture.detectChanges();
      http.expectOne(pageUrl()).flush({ STATUS: 'FAILED', MESSAGE: 'Access token is required' }, { status: 401, statusText: 'Unauthorized' });
      await settle();
      expect(text(root().querySelector('.alert-danger'))).toContain('Access token is required');

      await click(buttonIn(root().querySelector('.alert-danger'), 'Try again'));
      await flushPage([SUMMER]);
      expect(titles()).toEqual(['Everything You Need']);
    });
  });

  describe('Add', () => {
    it('requires a title and an image, and checks the button, display order and image file', async () => {
      await open();
      await click(root().querySelector('.banner-add button') as HTMLButtonElement);
      expect(text(dialog()?.querySelector('h2'))).toBe('Add Banner');
      // After the banners known so far.
      expect(field('banner-display-order').value).toBe('3');

      await submit();
      expect(errors()).toEqual(['Choose a banner image.', 'Enter a banner title.']);

      await type('banner-title', 'Summer Sale');
      await type('banner-button-url', 'javascript:alert(1)');
      await type('banner-display-order', '0');
      await submit();
      expect(errors()).toEqual([
        'Choose a banner image.',
        'Enter the button text, or clear the button link.',
        'Use an in-app path such as /products, or a full https:// link (no spaces).',
        'Enter a whole number from 1 to 9999.',
      ]);

      await type('banner-button-url', '');
      await type('banner-button-text', 'Shop Now');
      await submit();
      expect(errors()).toContain('Enter where the button goes, e.g. /products.');

      await pickImage(new File(['gif'], 'anim.gif', { type: 'image/gif' }));
      expect(errors()[0]).toBe('This file type is not supported. Choose an SVG, PNG, JPG, JPEG or WEBP image.');
      await pickImage(new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'huge.png', { type: 'image/png' }));
      expect(errors()[0]).toBe('The banner image must be 5 MB or smaller.');
      http.expectNone((request) => request.url.includes('banner/insert'));
    });

    // CHANGED (new): SVG banners.
    it('accepts SVG, PNG, JPG, JPEG and WEBP files up to 5 MB, told by their extension, and nothing else', async () => {
      await open();
      await click(root().querySelector('.banner-add button') as HTMLButtonElement);
      const input = dialog()!.querySelector('input[type="file"]') as HTMLInputElement;
      expect(input.accept.split(',')).toEqual([
        '.svg', '.png', '.jpg', '.jpeg', '.webp', 'image/svg+xml', 'image/png', 'image/jpeg', 'image/webp',
      ]);
      expect(text(dialog()?.querySelector('#banner-image-hint'))).toContain('SVG, PNG, JPG, JPEG or WEBP, up to 5 MB');
      const preview = (): string | null | undefined => dialog()?.querySelector('.banner-upload img')?.getAttribute('src');

      for (const [name, type] of [
        ['promo.svg', 'image/svg+xml'], ['promo.PNG', 'image/png'], ['promo.jpg', 'image/jpeg'],
        ['promo.jpeg', 'image/jpeg'], ['promo.webp', 'image/webp'],
      ]) {
        await pickImage(new File(['x'], name, { type }));
        expect(errors()).toEqual([]);
        expect(preview()).toBe(`blob:${name}`);
      }
      await pickImage(new File([new Uint8Array(5 * 1024 * 1024)], 'exactly-5-mb.svg', { type: 'image/svg+xml' }));
      expect(preview()).toBe('blob:exactly-5-mb.svg');

      // A rejected file leaves the image chosen before it.
      for (const file of [
        new File(['%PDF'], 'flyer.pdf', { type: 'application/pdf' }),
        new File(['<svg/>'], 'promo.svg.txt', { type: 'text/plain' }),
        new File(['x'], 'promo', { type: 'image/png' }),
      ]) {
        await pickImage(file);
        expect(errors()).toEqual(['This file type is not supported. Choose an SVG, PNG, JPG, JPEG or WEBP image.']);
        expect(preview()).toBe('blob:exactly-5-mb.svg');
      }
      await pickImage(new File([], 'empty.svg', { type: 'image/svg+xml' }));
      expect(errors()).toEqual(['The selected image is empty. Choose another file.']);

      // A file the browser cannot show (e.g. an .svg that is not SVG) is dropped.
      await pickImage(new File(['not svg'], 'broken.svg', { type: 'image/svg+xml' }));
      dialog()!.querySelector('.banner-upload img')!.dispatchEvent(new Event('error'));
      await settle();
      expect(preview()).toBeUndefined();
      expect(errors()).toEqual(['This file could not be read as an image. Choose another SVG, PNG, JPG, JPEG or WEBP file.']);
    });

    it('previews an SVG and POSTs it as it is in `image`, as image/svg+xml even when the browser gave it no type', async () => {
      await open();
      await click(root().querySelector('.banner-add button') as HTMLButtonElement);
      const markup =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1408 288"><rect width="1408" height="288" fill="#ffcf08"/></svg>';
      await pickImage(new File([markup], 'promo.svg', { type: '' }));
      expect(dialog()?.querySelector('.banner-upload img')?.getAttribute('src')).toBe('blob:promo.svg');
      // The preview is made from an image/svg+xml file, which an <img> shows.
      expect((createObjectURL.mock.calls.at(-1)![0] as File).type).toBe('image/svg+xml');

      await type('banner-title', 'Summer Sale');
      await submit();
      const request = http.expectOne('/api/banner/insert');
      const sent = (request.request.body as FormData).get('image') as File;
      expect(sent.name).toBe('promo.svg');
      expect(sent.type).toBe('image/svg+xml');
      // The SVG markup itself: not converted to PNG or Base64.
      expect(await readText(sent)).toBe(markup);
      request.flush({ STATUS: 'SUCCESS' });
      await settle();
      expect(dialog()).toBeNull();
      await flushPage([SUMMER, WINTER]);
      flushSignedUrls();
    });

    it('POSTs the banner as multipart/form-data with its image, once, then reads the first page again', async () => {
      const showSuccess = vi.spyOn(toast, 'showSuccess');
      await open();
      await click(root().querySelector('.banner-add button') as HTMLButtonElement);
      expect(field<HTMLSelectElement>('banner-type').value).toBe('hero_slider');
      expect([...field<HTMLSelectElement>('banner-type').options].map((option) => [option.value, option.text]))
        .toEqual([['', 'Select banner type'], ['hero_slider', 'Hero Slider'], ['promo_card', 'Promo Card']]);
      await pickImage(image);
      expect(dialog()?.querySelector('.banner-upload img')?.getAttribute('src')).toBe('blob:sale.png');

      await type('banner-title', ' Everything  You Need ');
      await type('banner-subtitle', 'All in One Place');
      await type('banner-description', 'Fashion, Electronics, Home');
      await type('banner-button-text', 'Shop Now');
      await type('banner-button-url', '/products');
      await type('banner-display-order', '1');
      await choose('banner-type', 'hero_slider');
      await submit();
      // A second Save while the first is sent sends nothing.
      await submit();

      const request = http.expectOne('/api/banner/insert');
      expect(request.request.method).toBe('POST');
      expect(request.request.headers.has('Content-Type')).toBe(false);
      expect(entries(request)).toEqual([
        ['BANNER_TITLE', 'Everything You Need'],
        ['BANNER_SUBTITLE', 'All in One Place'],
        ['BANNER_DESCRIPTION', 'Fashion, Electronics, Home'],
        ['BUTTON_TEXT', 'Shop Now'],
        ['BUTTON_URL', '/products'],
        ['DISPLAY_ORDER', '1'],
        ['STATUS', '1'],
        ['BANNER_TYPE', 'hero_slider'],
        ['image', 'file:sale.png'],
      ]);
      expect(text(buttonIn(dialog(), 'Uploading'))).toContain('Uploading…');
      request.flush({ STATUS: 'SUCCESS', MESSAGE: 'Banner inserted successfully' });
      await settle();

      expect(dialog()).toBeNull();
      expect(showSuccess).toHaveBeenCalledWith('Banner inserted successfully');
      await flushPage([SUMMER, WINTER, banner(3, { BANNER_TITLE: 'Everything You Need' })]);
      flushSignedUrls();
      expect(rows().length).toBe(3);
    });

    it('keeps the dialog open with the API\'s message when saving fails, and saves on a retry', async () => {
      const showError = vi.spyOn(toast, 'showError');
      await open();
      await click(root().querySelector('.banner-add button') as HTMLButtonElement);
      await pickImage(image);
      await type('banner-title', 'Summer Sale');
      await submit();
      http.expectOne('/api/banner/insert').flush({ STATUS: 'FAILED', MESSAGE: 'Display order already exists' });
      await settle();

      expect(text(dialog()?.querySelector('.banner-dialog__error'))).toBe('Display order already exists');
      expect(showError).toHaveBeenCalledWith('Display order already exists');
      await submit();
      http.expectOne('/api/banner/insert').flush({ STATUS: 'SUCCESS' });
      await settle();
      expect(dialog()).toBeNull();
      await flushPage([SUMMER, WINTER]);
      flushSignedUrls();
    });
  });

  describe('Edit', () => {
    it('opens with the banner\'s details and current image, and PUTs them without `image` when it is kept', async () => {
      await open();
      await click(actionButton('Everything You Need', 'Edit'));
      expect(text(dialog()?.querySelector('h2'))).toBe('Edit Banner');
      expect(field('banner-title').value).toBe('Everything You Need');
      expect(field('banner-subtitle').value).toBe('All in One Place');
      expect(field<HTMLTextAreaElement>('banner-description').value).toBe('Fashion, Electronics, Home');
      expect(field('banner-button-text').value).toBe('Shop Now');
      expect(field('banner-button-url').value).toBe('/products');
      expect(field('banner-display-order').value).toBe('1');
      expect(field<HTMLSelectElement>('banner-status').value).toBe('1');
      expect(field<HTMLSelectElement>('banner-type').value).toBe('hero_slider');
      expect(dialog()?.querySelector('.banner-upload img')?.getAttribute('src')).toBe('https://cdn.example.com/banner-1.png');

      // Disable it and move it down.
      await type('banner-subtitle', 'New Collection');
      await choose('banner-status', '0');
      await type('banner-display-order', '4');
      await choose('banner-type', 'promo_card');
      await submit();

      const request = http.expectOne('/api/banner/update');
      expect(request.request.method).toBe('PUT');
      expect(entries(request)).toEqual([
        ['BANNER_ID', '1'],
        ['BANNER_TITLE', 'Everything You Need'],
        ['BANNER_SUBTITLE', 'New Collection'],
        ['BANNER_DESCRIPTION', 'Fashion, Electronics, Home'],
        ['BUTTON_TEXT', 'Shop Now'],
        ['BUTTON_URL', '/products'],
        ['DISPLAY_ORDER', '4'],
        ['STATUS', '0'],
        ['BANNER_TYPE', 'promo_card'],
      ]);
      request.flush({ STATUS: 'SUCCESS', MESSAGE: 'Banner updated successfully' });
      await settle();
      expect(dialog()).toBeNull();
      await flushPage([WINTER, banner(1, { BANNER_TITLE: 'Everything You Need', STATUS: 0, DISPLAY_ORDER: 4 })]);
      flushSignedUrls();
      expect(titles()).toEqual(['Winter Deals', 'Everything You Need']);
    });

    it('lets a banner with no BANNER_TYPE choose one before updating', async () => {
      await open([banner(3, { BANNER_TYPE: null })]);
      await click(actionButton('Banner 3', 'Edit'));
      expect(field<HTMLSelectElement>('banner-type').value).toBe('');

      await choose('banner-type', 'promo_card');
      await submit();
      const request = http.expectOne('/api/banner/update');
      expect(entries(request)).toContainEqual(['BANNER_TYPE', 'promo_card']);
      request.flush({ STATUS: 'SUCCESS' });
      await settle();
      await flushPage([banner(3, { BANNER_TYPE: 'promo_card' })]);
      flushSignedUrls();
      expect(text(rows()[0].querySelector('.banner-type'))).toBe('Promo Card');
    });

    // CHANGED: checks every field and the selected File, and that the listing then shows the stored new image.
    it('replaces the image: PUTs `image` with the new file, and can go back to the current one first', async () => {
      const showSuccess = vi.spyOn(toast, 'showSuccess');
      await open();
      await click(actionButton('Winter Deals', 'Edit'));
      expect(field<HTMLSelectElement>('banner-status').value).toBe('0');
      expect(field<HTMLSelectElement>('banner-type').value).toBe('promo_card');
      expect(dialog()?.querySelector('.banner-upload img')?.getAttribute('src')).toBe('https://signed.example/banners/winter.png');

      await pickImage(new File(['x'], 'first.png', { type: 'image/png' }));
      await click(buttonIn(dialog(), 'Keep current image'));
      expect(dialog()?.querySelector('.banner-upload img')?.getAttribute('src')).toBe('https://signed.example/banners/winter.png');

      await pickImage(image);
      expect(dialog()?.querySelector('.banner-upload img')?.getAttribute('src')).toBe('blob:sale.png');
      await submit();
      const request = http.expectOne('/api/banner/update');
      expect(request.request.method).toBe('PUT');
      expect(request.request.headers.has('Content-Type')).toBe(false);
      expect(entries(request)).toEqual([
        ['BANNER_ID', '2'],
        ['BANNER_TITLE', 'Winter Deals'],
        ['BANNER_SUBTITLE', ''],
        ['BANNER_DESCRIPTION', ''],
        ['BUTTON_TEXT', ''],
        ['BUTTON_URL', ''],
        ['DISPLAY_ORDER', '2'],
        ['STATUS', '0'],
        ['BANNER_TYPE', 'promo_card'],
        ['image', 'file:sale.png'],
      ]);
      // The picked file's bytes, as a File (not a name or a key).
      const sent = (request.request.body as FormData).get('image');
      expect(sent).toBeInstanceOf(File);
      expect([(sent as File).name, (sent as File).type, (sent as File).size]).toEqual([image.name, image.type, image.size]);
      expect(await readText(sent as File)).toBe('png-bytes');
      request.flush({ STATUS: 'SUCCESS' });
      await settle();
      expect(showSuccess).toHaveBeenCalledWith('Banner updated successfully.');

      // The backend stores the upload under a new key: the listing read again shows it, not the old image.
      await flushPage([SUMMER, { ...WINTER, BANNER_IMAGE: 'home-banners/banner_new.png' }]);
      flushSignedUrls();
      await settle();
      expect(rows()[1].querySelector('img.banner-thumb')?.getAttribute('src')).toBe(
        'https://signed.example/home-banners/banner_new.png',
      );
    });

    // CHANGED (new): details and a new image in one save.
    it('saves changed details together with a new image in one multipart PUT', async () => {
      await open();
      await click(actionButton('Everything You Need', 'Edit'));
      await type('banner-title', 'Updated Banner');
      await type('banner-subtitle', 'New Collection');
      await type('banner-description', 'Updated description');
      await type('banner-button-text', 'Explore Now');
      await type('banner-button-url', '/products');
      await pickImage(image);
      await submit();

      const request = http.expectOne('/api/banner/update');
      expect(entries(request)).toEqual([
        ['BANNER_ID', '1'],
        ['BANNER_TITLE', 'Updated Banner'],
        ['BANNER_SUBTITLE', 'New Collection'],
        ['BANNER_DESCRIPTION', 'Updated description'],
        ['BUTTON_TEXT', 'Explore Now'],
        ['BUTTON_URL', '/products'],
        ['DISPLAY_ORDER', '1'],
        ['STATUS', '1'],
        ['BANNER_TYPE', 'hero_slider'],
        ['image', 'file:sale.png'],
      ]);
      request.flush({ STATUS: 'SUCCESS', MESSAGE: 'Banner updated successfully' });
      await settle();
      expect(dialog()).toBeNull();
      await flushPage([
        banner(1, { BANNER_TITLE: 'Updated Banner', BANNER_IMAGE: 'home-banners/banner_updated.png' }),
        WINTER,
      ]);
      flushSignedUrls();
      await settle();
      expect(titles()).toEqual(['Updated Banner', 'Winter Deals']);
      expect(rows()[0].querySelector('img.banner-thumb')?.getAttribute('src')).toBe(
        'https://signed.example/home-banners/banner_updated.png',
      );
    });

    // CHANGED (new)
    it('replaces the image with an SVG, and shows a saved SVG banner through its signed URL', async () => {
      await open([SUMMER, banner(2, { BANNER_TITLE: 'Winter Deals', BANNER_IMAGE: 'banners/winter.svg' })]);
      await click(actionButton('Winter Deals', 'Edit'));
      expect(dialog()?.querySelector('.banner-upload img')?.getAttribute('src')).toBe('https://signed.example/banners/winter.svg');

      const svg = new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], 'snow.svg', { type: 'image/svg+xml' });
      await pickImage(svg);
      expect(dialog()?.querySelector('.banner-upload img')?.getAttribute('src')).toBe('blob:snow.svg');
      await submit();
      const request = http.expectOne('/api/banner/update');
      const sent = (request.request.body as FormData).get('image') as File;
      expect([sent.name, sent.type, sent.size]).toEqual(['snow.svg', 'image/svg+xml', svg.size]);
      request.flush({ STATUS: 'SUCCESS' });
      await settle();
      await flushPage([SUMMER, WINTER]);
      flushSignedUrls();
    });
  });

  describe('Delete', () => {
    it('asks first, DELETEs { BANNER_ID } and reads the page again', async () => {
      const showSuccess = vi.spyOn(toast, 'showSuccess');
      await open();
      await click(actionButton('Winter Deals', 'Delete'));
      expect(text(deleteDialog())).toContain('Delete “Winter Deals”? It will no longer show on the Home screen.');

      await click(buttonIn(deleteDialog(), 'Cancel'));
      expect(deleteDialog()).toBeNull();
      http.expectNone('/api/banner/delete');

      await click(actionButton('Winter Deals', 'Delete'));
      await click(buttonIn(deleteDialog(), 'Delete'));
      const request = http.expectOne('/api/banner/delete');
      expect(request.request.method).toBe('DELETE');
      expect(request.request.body).toEqual({ BANNER_ID: 2 });
      request.flush({ STATUS: 'SUCCESS', MESSAGE: 'Banner deleted successfully' });
      await settle();

      expect(deleteDialog()).toBeNull();
      expect(titles()).toEqual(['Everything You Need']);
      await flushPage([SUMMER]);
      expect(showSuccess).toHaveBeenCalledWith('Banner deleted successfully');
    });

    it('keeps the dialog open with the reason when the delete fails', async () => {
      await open();
      await click(actionButton('Everything You Need', 'Delete'));
      await click(buttonIn(deleteDialog(), 'Delete'));
      http.expectOne('/api/banner/delete').flush({ STATUS: 'FAILED', MESSAGE: 'Banner not found' }, { status: 404, statusText: 'Not Found' });
      await settle();
      expect(text(deleteDialog()?.querySelector('.banner-dialog__error'))).toBe('Banner not found');
      expect(titles()).toEqual(['Everything You Need', 'Winter Deals']);
    });
  });
});
