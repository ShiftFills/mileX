// CHANGED (new): Edit Products (several products at once). Kept apart from the page so All Products can use these
// without loading the page.

/** Edit Products opens at most this many products at once (each is a full Edit Product form with its own requests). */
export const MAX_PRODUCTS_PER_EDIT = 10;

/** The query parameter that lists the products to edit: `/admin/products/edit?ids=4,7,12`. */
export const EDIT_PRODUCTS_IDS_PARAM = 'ids';

/** What All Products passes with the navigation: the selected products' names, for the tabs until each one is read. */
export interface EditProductsNavigationState {
  productNames?: Record<string, string>;
}

/** The product IDs of the `ids` query parameter ("4,7,12"): positive whole numbers, each once, in their order. */
export function parseProductIds(raw: string | null | undefined): number[] {
  const ids: number[] = [];
  for (const part of (raw ?? '').split(',')) {
    const text = part.trim();
    if (!/^\d+$/.test(text)) continue;
    const id = Number(text);
    if (Number.isSafeInteger(id) && id > 0 && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** The product names of a navigation state (history.state), or none. */
export function navigationProductNames(state: unknown): Record<string, string> {
  const names = (state as EditProductsNavigationState | null | undefined)?.productNames;
  if (!names || typeof names !== 'object') return {};
  return Object.fromEntries(
    Object.entries(names).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && !!entry[1].trim()),
  );
}
