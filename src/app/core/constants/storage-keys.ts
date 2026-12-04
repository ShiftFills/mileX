export const STORAGE_KEYS = {
  accessToken: 'milex.accessToken',
  user: 'milex.user',
  cart: 'milex.cart',
  addresses: 'milex.addresses',
  selectedAddress: 'milex.selectedAddress',
  wishlist: 'milex.wishlist',
  // CHANGED (new): a guest's Buy Now (product, option, quantity), kept while they sign in.
  buyNow: 'milex.buyNow',
} as const;
