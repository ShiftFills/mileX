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
  // CHANGED (new): the key of this tab's login (AUTH_TAB_HEADER; one per account) for its refresh cookie, where the auth
  // API keeps one per account (AUTH_TAB_COOKIES). Tab-scoped (sessionStorage), replaced at every login, removed at
  // sign-out. Not a secret: the refresh token itself stays in the HttpOnly cookie.
  authTab: 'milex.authTab',
  // CHANGED (new): which tab is renewing the access token, so the tabs of a plain-http page (no Web Locks) renew one
  // after another (AuthService). Shared by the tabs (localStorage), held only during one refresh; no personal details.
  refreshLease: 'milex.refreshLease',
} as const;
