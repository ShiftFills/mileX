export const STORAGE_KEYS = {
  accessToken: 'milex.accessToken',
  user: 'milex.user',
  cart: 'milex.cart',
  addresses: 'milex.addresses',
  selectedAddress: 'milex.selectedAddress',
  wishlist: 'milex.wishlist',
  // Tab-scoped pending Buy Now / Add to Cart action, kept while this tab signs in.
  buyNow: 'milex.buyNow',
  // Tab-scoped guest cart rows (product, variant, size, quantity, price).
  guestCart: 'milex.guestCart',
  // Tab-scoped image choice for each cart line.
  cartImages: 'milex.cartImages',
  // This tab's random auth-cookie namespace. Tab-scoped (sessionStorage), replaced at login, removed at sign-out.
  authTab: 'milex.authTab',
  // Base key for per-tab refresh leases (AuthService appends the tab ID).
  refreshLease: 'milex.refreshLease',
} as const;
