/**
 * Storefront URL of a PRODUCT_IMAGE path ("uploads/products/a.png" -> "/uploads/products/a.png").
 * Full URLs are kept as they are. Undefined when the product has no image.
 */
import { environment } from '@env/environment';
export function productImageUrl(path: string | null | undefined): string | undefined {
  if (!path?.trim()) return undefined;
  if (/^(?:https?:|blob:|data:)/i.test(path)) return path;
  return uploadsUrl(`/${path.replace(/^\/+/, '')}`);
}

/** "/uploads/..." path -> full URL on the backend (environment.uploadsBaseUrl + path). Other values unchanged. */
export function uploadsUrl(path: string): string {
  if (!/^\/uploads\//i.test(path)) return path;
  return `${environment.uploadsBaseUrl.replace(/\/+$/, '')}${path}`;
}