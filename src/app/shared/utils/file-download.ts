// CHANGED (new): saving a file an API sends (the Order Management export).

/** A file format: the extension a saved file's name gets and the media type it is saved with. */
export interface FileFormat {
  extension: string;
  mimeType: string;
}

export const FILE_FORMATS = {
  csv: { extension: 'csv', mimeType: 'text/csv;charset=utf-8' },
  xlsx: { extension: 'xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
  xls: { extension: 'xls', mimeType: 'application/vnd.ms-excel' },
  pdf: { extension: 'pdf', mimeType: 'application/pdf' },
} as const satisfies Record<string, FileFormat>;

/** Media types (without parameters) that name a format. */
const FORMAT_BY_MEDIA_TYPE: Readonly<Record<string, FileFormat>> = {
  'text/csv': FILE_FORMATS.csv,
  'application/csv': FILE_FORMATS.csv,
  'text/comma-separated-values': FILE_FORMATS.csv,
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': FILE_FORMATS.xlsx,
  'application/vnd.ms-excel': FILE_FORMATS.xls,
  'application/pdf': FILE_FORMATS.pdf,
};

/** How long an object URL is kept after the click: revoking it at once can cancel the download in some browsers. */
const REVOKE_DELAY_MS = 1000;
/** Characters a file name cannot have on Windows or macOS (besides control characters). */
const UNSAFE_NAME_CHARACTERS = '<>:"/\\|?*';

/** "text/csv; charset=utf-8" → "text/csv". */
function baseMediaType(mediaType: string | null | undefined): string {
  return (mediaType ?? '').split(';')[0].trim().toLowerCase();
}

function charsetOf(mediaType: string | null | undefined): string | null {
  return /;\s*charset\s*=\s*"?([^";\s]+)/i.exec(mediaType ?? '')?.[1].toLowerCase() ?? null;
}

async function startsWithBytes(file: Blob, bytes: readonly number[]): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, bytes.length).arrayBuffer());
  return head.length === bytes.length && bytes.every((byte, index) => head[index] === byte);
}

/** The last path segment of a name, without control characters or characters a file name cannot have; null if empty. */
function safeFileName(name: string): string | null {
  const base = name.split(/[\\/]/).pop() ?? '';
  const cleaned = Array.from(base)
    .filter((character) => character.charCodeAt(0) >= 32 && character !== '\u007f')
    .filter((character) => !UNSAFE_NAME_CHARACTERS.includes(character))
    .join('')
    .trim()
    .replace(/^\.+/, '');
  return cleaned || null;
}

/**
 * The file name a Content-Disposition header gives (`filename*=UTF-8''…` first, then `filename="…"` or
 * `filename=…`), made safe to save; null without one.
 */
export function contentDispositionFileName(header: string | null | undefined): string | null {
  if (!header) return null;
  const extended = /filename\*\s*=\s*[^']*'[^']*'("?)([^";]+)\1/i.exec(header);
  if (extended) {
    try {
      const name = safeFileName(decodeURIComponent(extended[2].trim()));
      if (name) return name;
    } catch {
      // Badly encoded: fall back to the plain filename.
    }
  }
  const plain = /(?:^|;)\s*filename\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]+))/i.exec(header);
  if (!plain) return null;
  return safeFileName(plain[1] !== undefined ? plain[1].replace(/\\(.)/g, '$1') : plain[2]);
}

/**
 * What a file an API sent is: from its first bytes (XLSX, PDF, legacy XLS), else from its media type (CSV, XLSX,
 * XLS, PDF). Other text, e.g. a CSV sent as text/html, text/plain or application/octet-stream, is CSV. Null when it
 * is JSON or a web page, which is an API answer rather than a file to save.
 */
export async function detectFileFormat(file: Blob, mediaType?: string | null): Promise<FileFormat | null> {
  if (await startsWithBytes(file, [0x50, 0x4b, 0x03, 0x04])) return FILE_FORMATS.xlsx;
  if (await startsWithBytes(file, [0x25, 0x50, 0x44, 0x46])) return FILE_FORMATS.pdf;
  if (await startsWithBytes(file, [0xd0, 0xcf, 0x11, 0xe0])) return FILE_FORMATS.xls;

  const type = baseMediaType(mediaType ?? file.type);
  const named = FORMAT_BY_MEDIA_TYPE[type];
  if (named) return named;
  if (type === 'application/json' || type.endsWith('+json')) return null;
  const start = (await file.slice(0, 64).text()).replace(/^﻿/, '').trimStart();
  if (start.startsWith('{') || start.startsWith('[')) return null;
  if (type === 'text/html' && start.startsWith('<')) return null;
  return FILE_FORMATS.csv;
}

/** `name` with `.extension` added when it has no extension of its own. */
export function withExtension(name: string, extension: string): string {
  return /\.[a-z0-9]{1,8}$/i.test(name) ? name : `${name}.${extension}`;
}

/**
 * The file as it is saved, typed with its format's media type. A CSV in UTF-8 (the media type names no other
 * charset) starts with a byte order mark, so Excel reads ₹ and other non-ASCII text correctly.
 */
export async function downloadableFile(file: Blob, format: FileFormat, mediaType?: string | null): Promise<Blob> {
  if (format.extension !== FILE_FORMATS.csv.extension) return new Blob([file], { type: format.mimeType });
  const charset = charsetOf(mediaType);
  if (charset && charset !== 'utf-8' && charset !== 'utf8') return new Blob([file], { type: `text/csv;charset=${charset}` });
  const hasBom = await startsWithBytes(file, [0xef, 0xbb, 0xbf]);
  return new Blob(hasBom ? [file] : ['﻿', file], { type: format.mimeType });
}

/** Saves a file to the browser's downloads (a link click); the object URL is revoked once the download started. */
export function saveFile(file: Blob, fileName: string, document: Document): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  link.hidden = true;
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
  }
}
