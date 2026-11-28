import type { MockInstance } from 'vitest';
import {
  FILE_FORMATS,
  contentDispositionFileName,
  detectFileFormat,
  downloadableFile,
  saveFile,
  withExtension,
} from './file-download';

// CHANGED (new)
const bytes = async (blob: Blob): Promise<number[]> => Array.from(new Uint8Array(await blob.arrayBuffer()));

describe('contentDispositionFileName', () => {
  it('reads filename*, then a quoted or plain filename', () => {
    expect(contentDispositionFileName(`attachment; filename="orders.csv"; filename*=UTF-8''orders%20%E2%82%B9.xlsx`))
      .toBe('orders ₹.xlsx');
    expect(contentDispositionFileName('attachment; filename="Orders Export.xlsx"')).toBe('Orders Export.xlsx');
    expect(contentDispositionFileName('attachment;filename=orders_2026.csv')).toBe('orders_2026.csv');
    expect(contentDispositionFileName('attachment; filename="say \\"hi\\".csv"')).toBe('say hi.csv');
  });

  it('is null without a usable name, and drops paths and characters a file name cannot have', () => {
    expect(contentDispositionFileName(null)).toBeNull();
    expect(contentDispositionFileName('attachment')).toBeNull();
    expect(contentDispositionFileName('attachment; filename=""')).toBeNull();
    expect(contentDispositionFileName('attachment; filename="../../etc/orders.csv"')).toBe('orders.csv');
    expect(contentDispositionFileName('attachment; filename="ord:ers?.csv"')).toBe('orders.csv');
    // A badly encoded filename* falls back to filename.
    expect(contentDispositionFileName(`attachment; filename*=UTF-8''%E0%A4%A; filename="orders.csv"`)).toBe('orders.csv');
  });
});

describe('detectFileFormat', () => {
  it('recognises XLSX, PDF and XLS from their first bytes, whatever the media type says', async () => {
    const xlsx = new Blob([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00])]);
    expect(await detectFileFormat(xlsx, 'application/octet-stream')).toBe(FILE_FORMATS.xlsx);
    expect(await detectFileFormat(new Blob(['%PDF-1.7']), 'text/html')).toBe(FILE_FORMATS.pdf);
    expect(await detectFileFormat(new Blob([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1])]), null))
      .toBe(FILE_FORMATS.xls);
  });

  it('uses the media type for other content, and treats untyped text as CSV', async () => {
    expect(await detectFileFormat(new Blob(['a,b']), 'text/csv; charset=utf-8')).toBe(FILE_FORMATS.csv);
    expect(await detectFileFormat(new Blob(['a\tb']), 'application/vnd.ms-excel')).toBe(FILE_FORMATS.xls);
    // Express res.send(csv) answers text/html.
    expect(await detectFileFormat(new Blob(['Order No,Amount\nORD0020,3000']), 'text/html; charset=utf-8'))
      .toBe(FILE_FORMATS.csv);
    expect(await detectFileFormat(new Blob(['Order No,Amount']), 'application/octet-stream')).toBe(FILE_FORMATS.csv);
  });

  it('is null for JSON and for a web page, which are not a file to save', async () => {
    expect(await detectFileFormat(new Blob(['{"status":"FAILED"}']), 'application/json; charset=utf-8')).toBeNull();
    expect(await detectFileFormat(new Blob(['  {"status":"SUCCESS","data":[]}']), 'text/html')).toBeNull();
    expect(await detectFileFormat(new Blob(['<!doctype html><html></html>']), 'text/html')).toBeNull();
  });
});

describe('withExtension', () => {
  it('adds the extension only to a name without one', () => {
    expect(withExtension('orders-export-2026-11-28', 'xlsx')).toBe('orders-export-2026-11-28.xlsx');
    expect(withExtension('orders.csv', 'xlsx')).toBe('orders.csv');
  });
});

describe('downloadableFile', () => {
  it('starts a UTF-8 CSV with a byte order mark (once), so Excel reads ₹ correctly', async () => {
    const csv = await downloadableFile(new Blob(['₹']), FILE_FORMATS.csv, 'text/csv');
    expect(csv.type).toBe('text/csv;charset=utf-8');
    expect(await bytes(csv)).toEqual([0xef, 0xbb, 0xbf, 0xe2, 0x82, 0xb9]);

    const already = await downloadableFile(csv, FILE_FORMATS.csv, 'text/csv; charset=utf-8');
    expect((await bytes(already)).slice(0, 4)).toEqual([0xef, 0xbb, 0xbf, 0xe2]);
  });

  it('keeps another charset as it is, and types other formats with their media type', async () => {
    const latin = await downloadableFile(new Blob(['a']), FILE_FORMATS.csv, 'text/csv; charset=ISO-8859-1');
    expect(latin.type).toBe('text/csv;charset=iso-8859-1');
    expect(await bytes(latin)).toEqual([0x61]);

    const xlsx = await downloadableFile(new Blob(['PK']), FILE_FORMATS.xlsx, 'application/octet-stream');
    expect(xlsx.type).toBe(FILE_FORMATS.xlsx.mimeType);
    expect(await bytes(xlsx)).toEqual([0x50, 0x4b]);
  });
});

describe('saveFile', () => {
  const createObjectURL = URL.createObjectURL;
  const revokeObjectURL = URL.revokeObjectURL;
  let click: MockInstance<HTMLAnchorElement['click']>;

  beforeEach(() => {
    vi.useFakeTimers();
    URL.createObjectURL = vi.fn(() => 'blob:orders');
    URL.revokeObjectURL = vi.fn();
    click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    click.mockRestore();
  });

  it('clicks a download link with the file name, removes it, and revokes the URL once the download started', () => {
    const file = new Blob(['a,b'], { type: 'text/csv' });
    saveFile(file, 'orders.csv', document);

    expect(URL.createObjectURL).toHaveBeenCalledWith(file);
    const link = click.mock.contexts[0] as HTMLAnchorElement;
    expect(link.download).toBe('orders.csv');
    expect(link.getAttribute('href')).toBe('blob:orders');
    expect(link.isConnected).toBe(false);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:orders');
  });
});
