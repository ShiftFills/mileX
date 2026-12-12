export const STORAGE_KEYS = {
  accessToken: 'milex.accessToken',
  user: 'milex.user',
  cart: 'milex.cart',
  addresses: 'milex.addresses',
  selectedAddress: 'milex.selectedAddress',
  wishlist: 'milex.wishlist',
  // CHANGED (new): a guest's Buy Now (product, option, quantity), kept while they sign in.
  // CHANGED: or their Add to Cart (its `action` says which).
  buyNow: 'milex.buyNow',
  // CHANGED (new): a guest's cart rows (product, variant, size, quantity, price), kept until they sign in and Proceed
  // to Checkout moves them into their cart.
  guestCart: 'milex.guestCart',
  // CHANGED (new): the image each of a customer's cart lines shows (the Product View image they added it with), by
  // customer, product, variant and size. Kept across sign-outs (it has no personal details; the cart itself is read
  // from the server again).
  cartImages: 'milex.cartImages',
  // CHANGED (new): the key of this tab's login (AUTH_TAB_HEADER; one per account) for the development proxy's refresh
  // cookie. Tab-scoped (sessionStorage), replaced at every login, removed at sign-out.
  authTab: 'milex.authTab',
  // CHANGED (new): the refresh token the backend may return in the login / refresh JSON (REFRESHTOKEN), so each tab
  // renews its own login. Tab-scoped (sessionStorage), removed at sign-out. Unused while the backend sends only the cookie.
  refreshToken: 'milex.refreshToken',
} as const;
