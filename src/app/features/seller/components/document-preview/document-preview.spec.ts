import { TestBed } from '@angular/core/testing';
import { DocumentPreview } from './document-preview';

describe('DocumentPreview', () => {
  const createObjectURL = vi.fn(() => 'blob:preview');
  const revokeObjectURL = vi.fn();

  beforeEach(() => {
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    createObjectURL.mockClear();
    revokeObjectURL.mockClear();
  });

  function setup(file: File) {
    const fixture = TestBed.createComponent(DocumentPreview);
    fixture.componentRef.setInput('file', file);
    fixture.componentRef.setInput('title', 'GST Certificate');
    fixture.detectChanges();
    return fixture;
  }

  it('shows the title, success status and the file actions', () => {
    const fixture = setup(new File(['x'], 'gst.pdf', { type: 'application/pdf' }));
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';

    expect(text).toContain('GST Certificate');
    expect(text).toContain('Uploaded successfully');
    expect(text).toContain('Replace file');
    expect(text).toContain('Remove');
    expect(text).toContain('Preview available for PDF, JPG and PNG files.');
  });

  it('renders an image preview for PNG files and a frame for PDFs', () => {
    const image = setup(new File(['x'], 'gst.png', { type: 'image/png' }));
    expect((image.nativeElement as HTMLElement).querySelector('img')).not.toBeNull();

    const pdf = setup(new File(['x'], 'gst.pdf', { type: 'application/pdf' }));
    expect((pdf.nativeElement as HTMLElement).querySelector('iframe')).not.toBeNull();
  });

  it('previews remote image URLs in read-only mode without file replacement actions', () => {
    const fixture = TestBed.createComponent(DocumentPreview);
    fixture.componentRef.setInput('src', '/uploads/gst-certificate.png');
    fixture.componentRef.setInput('title', 'GST Certificate');
    fixture.componentRef.setInput('readOnly', true);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('img')?.getAttribute('src')).toBe('/uploads/gst-certificate.png');
    expect(root.querySelector('.document-preview__details')).toBeNull();
    expect(root.querySelector('.document-preview__toolbar--readonly')).not.toBeNull();
    expect(root.querySelector('.document-preview__replace')).toBeNull();
    expect(root.querySelector('.document-preview__remove')).toBeNull();
  });

  it('keeps zoom within 50%-200% in 25% steps', () => {
    const fixture = setup(new File(['x'], 'gst.png', { type: 'image/png' }));
    const component = fixture.componentInstance as unknown as {
      zoom: () => number;
      zoomIn: () => void;
      zoomOut: () => void;
    };

    for (let i = 0; i < 10; i += 1) component.zoomIn();
    expect(component.zoom()).toBe(200);
    for (let i = 0; i < 10; i += 1) component.zoomOut();
    expect(component.zoom()).toBe(50);
  });

  it('rejects unsupported replacement files and emits supported ones', () => {
    const fixture = setup(new File(['x'], 'gst.pdf', { type: 'application/pdf' }));
    const emitted: File[] = [];
    fixture.componentInstance.replaced.subscribe((file) => emitted.push(file));
    const component = fixture.componentInstance as unknown as { onReplace: (event: Event) => void };

    const pick = (file: File) => {
      const input = document.createElement('input');
      Object.defineProperty(input, 'files', { value: [file] });
      component.onReplace({ target: input } as unknown as Event);
    };

    pick(new File(['x'], 'notes.txt', { type: 'text/plain' }));
    expect(emitted).toHaveLength(0);

    const next = new File(['y'], 'new.jpg', { type: 'image/jpeg' });
    pick(next);
    expect(emitted).toEqual([next]);
  });

  it('emits removed when Remove is pressed', () => {
    const fixture = setup(new File(['x'], 'gst.pdf', { type: 'application/pdf' }));
    const removed = vi.fn();
    fixture.componentInstance.removed.subscribe(removed);

    (fixture.nativeElement as HTMLElement)
      .querySelector<HTMLButtonElement>('.document-preview__remove button')
      ?.click();

    expect(removed).toHaveBeenCalledOnce();
  });

  // CHANGED (new): Close, for a screen that shows the preview in place of its content (Seller Onboarding).
  describe('Close', () => {
    function render(inputs: { file?: File; src?: string; readOnly?: boolean; closable?: boolean }) {
      const fixture = TestBed.createComponent(DocumentPreview);
      for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
      fixture.componentRef.setInput('title', 'GST Certificate');
      fixture.detectChanges();
      return fixture;
    }
    const closeButton = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('.document-preview__close button');

    it('is not shown unless the screen asks for it (Seller Verification has its own)', () => {
      const pdf = render({ file: new File(['x'], 'gst.pdf', { type: 'application/pdf' }) });
      const readOnly = render({ src: '/uploads/gst.png', readOnly: true });

      expect(closeButton(pdf.nativeElement)).toBeNull();
      expect(closeButton(readOnly.nativeElement)).toBeNull();
    });

    it('is shown at the end of the toolbar, next to Open fullscreen, and emits closed each time it is pressed', () => {
      const fixture = render({ file: new File(['x'], 'gst.pdf', { type: 'application/pdf' }), closable: true });
      const root = fixture.nativeElement as HTMLElement;
      const closed = vi.fn();
      fixture.componentInstance.closed.subscribe(closed);

      const button = closeButton(root)!;
      expect(button.textContent?.trim()).toBe('Close');
      expect(button.getAttribute('aria-label')).toBe('Close preview');
      expect(button.disabled).toBe(false);
      expect(button.closest('.document-preview__toolbar .document-preview__group--end')).not.toBeNull();
      expect(root.querySelector('.document-preview__group--end .document-preview__fullscreen')).not.toBeNull();

      button.click();
      button.click();
      expect(closed).toHaveBeenCalledTimes(2);
    });

    it('works for every document: PDF, JPG, PNG, a saved document, and a file that cannot be previewed', () => {
      const cases = [
        { file: new File(['x'], 'gst.pdf', { type: 'application/pdf' }) },
        { file: new File(['x'], 'pan.jpg', { type: 'image/jpeg' }) },
        { file: new File(['x'], 'pan.png', { type: 'image/png' }) },
        { src: 'https://bucket.s3.ap-south-1.amazonaws.com/documents/0a1b.pdf?X-Amz-Signature=abc' },
        { src: 'https://bucket.s3.ap-south-1.amazonaws.com/documents/0a1b.png?X-Amz-Signature=abc' },
        { file: new File(['x'], 'notes.txt', { type: 'text/plain' }) },
      ];
      for (const inputs of cases) {
        const fixture = render({ ...inputs, closable: true });
        const closed = vi.fn();
        fixture.componentInstance.closed.subscribe(closed);

        closeButton(fixture.nativeElement)!.click();

        expect(closed, JSON.stringify(inputs.src ?? inputs.file?.name)).toHaveBeenCalledOnce();
      }
    });
  });

  // CHANGED (new): Open fullscreen shows only the document, so the fullscreen view has its own close (×).
  describe('fullscreen close', () => {
    // jsdom has no Fullscreen API: a browser-like stand-in on the element and the document.
    let fullscreenElement: Element | null;
    const fullscreenChanged = () => document.dispatchEvent(new Event('fullscreenchange'));
    const exitFullscreen = vi.fn(() => {
      fullscreenElement = null;
      fullscreenChanged();
      return Promise.resolve();
    });

    beforeEach(() => {
      fullscreenElement = null;
      exitFullscreen.mockClear();
      Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => fullscreenElement });
      Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exitFullscreen });
      Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', {
        configurable: true,
        value(this: HTMLElement) {
          fullscreenElement = this;
          fullscreenChanged();
          return Promise.resolve();
        },
      });
    });

    afterEach(() => {
      const target = document as unknown as Record<string, unknown>;
      delete target['fullscreenElement'];
      delete target['exitFullscreen'];
      delete (HTMLElement.prototype as unknown as Record<string, unknown>)['requestFullscreen'];
    });

    function render(inputs: { file?: File; src?: string; readOnly?: boolean; closable?: boolean }) {
      const fixture = TestBed.createComponent(DocumentPreview);
      for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
      fixture.componentRef.setInput('title', 'GST Certificate');
      fixture.detectChanges();
      return fixture;
    }
    const exitButton = (root: HTMLElement) =>
      root.querySelector<HTMLButtonElement>('.document-preview__exit-fullscreen button');
    const openFullscreen = (root: HTMLElement) =>
      root.querySelector<HTMLButtonElement>('.document-preview__fullscreen button')!.click();

    it('shows a close (×) only while the document is fullscreen, inside the fullscreen area, and focuses it', async () => {
      const fixture = render({ file: new File(['x'], 'gst.pdf', { type: 'application/pdf' }), closable: true });
      const root = fixture.nativeElement as HTMLElement;
      expect(exitButton(root)).toBeNull();

      openFullscreen(root);
      fixture.detectChanges();
      await fixture.whenStable();

      const button = exitButton(root)!;
      expect(fullscreenElement).toBe(root.querySelector('.document-preview__canvas'));
      expect(button.getAttribute('aria-label')).toBe('Close fullscreen');
      expect(button.textContent?.trim()).toBe('×');
      expect(button.closest('.document-preview__canvas')).toBe(fullscreenElement);
      expect(document.activeElement).toBe(button);
    });

    it('leaves fullscreen and goes back to the preview, as often as it is opened', () => {
      const fixture = render({ file: new File(['x'], 'gst.pdf', { type: 'application/pdf' }), closable: true });
      const root = fixture.nativeElement as HTMLElement;
      const closed = vi.fn();
      fixture.componentInstance.closed.subscribe(closed);

      for (let round = 1; round <= 3; round += 1) {
        openFullscreen(root);
        fixture.detectChanges();
        exitButton(root)!.click();
        fixture.detectChanges();

        expect(exitFullscreen).toHaveBeenCalledTimes(round);
        expect(fullscreenElement).toBeNull();
        expect(exitButton(root)).toBeNull();
        expect(root.querySelector('iframe')).not.toBeNull();
      }
      // Leaving fullscreen keeps the preview open: only its own Close closes it.
      expect(closed).not.toHaveBeenCalled();
    });

    it('hides the close (×) when the browser leaves fullscreen on its own (Esc)', () => {
      const fixture = render({ file: new File(['x'], 'pan.png', { type: 'image/png' }) });
      const root = fixture.nativeElement as HTMLElement;
      openFullscreen(root);
      fixture.detectChanges();
      expect(exitButton(root)).not.toBeNull();

      fullscreenElement = null;
      fullscreenChanged();
      fixture.detectChanges();

      expect(exitButton(root)).toBeNull();
      expect(exitFullscreen).not.toHaveBeenCalled();
    });

    it('works for every previewable document, in Seller Onboarding and in Seller Verification (read-only)', () => {
      const cases = [
        { file: new File(['x'], 'gst.pdf', { type: 'application/pdf' }), closable: true },
        { file: new File(['x'], 'pan.jpg', { type: 'image/jpeg' }), closable: true },
        { file: new File(['x'], 'pan.png', { type: 'image/png' }), closable: true },
        { src: 'https://bucket.s3.ap-south-1.amazonaws.com/documents/0a1b.pdf?X-Amz-Signature=abc', closable: true },
        { src: '/uploads/gst-certificate.png', readOnly: true },
        { src: '/uploads/gst-certificate.pdf', readOnly: true },
      ];
      for (const inputs of cases) {
        const label = JSON.stringify(inputs.src ?? inputs.file?.name);
        const fixture = render(inputs);
        const root = fixture.nativeElement as HTMLElement;

        openFullscreen(root);
        fixture.detectChanges();
        exitButton(root)!.click();
        fixture.detectChanges();

        expect(fullscreenElement, label).toBeNull();
        expect(exitButton(root), label).toBeNull();
        fixture.destroy();
      }
      expect(exitFullscreen).toHaveBeenCalledTimes(cases.length);
    });

    it('shows the close (×) only on the preview that is fullscreen', () => {
      const first = render({ file: new File(['x'], 'gst.pdf', { type: 'application/pdf' }), closable: true });
      const second = render({ src: '/uploads/pan.png', readOnly: true });

      openFullscreen(second.nativeElement);
      first.detectChanges();
      second.detectChanges();

      expect(exitButton(first.nativeElement)).toBeNull();
      expect(exitButton(second.nativeElement)).not.toBeNull();
    });

    it('stops following fullscreen changes once the preview is gone', () => {
      const removeEventListener = vi.spyOn(document, 'removeEventListener');
      const fixture = render({ file: new File(['x'], 'gst.pdf', { type: 'application/pdf' }), closable: true });

      fixture.destroy();

      expect(removeEventListener).toHaveBeenCalledWith('fullscreenchange', expect.any(Function));
      removeEventListener.mockRestore();
    });
  });
});
