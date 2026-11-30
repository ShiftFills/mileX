export const API_ENDPOINTS = {
  products: {
    get: 'products/get',
    insert: 'products/insert',
    update: 'products/update',
  },
  productLookups: {
    // Public endpoint: storefront visitors who are not logged in have no access token.
    // The category list of every screen that consumes categories (Add/Edit Product, All Products, Home, Product
    // Listing, Header Menu). Admin changes made through categoryManagement below invalidate its cached response.
    categories: 'all_category/get',
    subCategories: 'sub_category/get',
    // The brand dropdowns (Add/Edit Product, All Products, Wishlist). Admin changes made through brandManagement
    // below invalidate its cached responses. (brand/get is not used: the backend has no such route.)
    brands: 'brand_management/get',
    taxRates: 'tax_rate/get',
    productCodes: 'product_code/get',
  },
  // CHANGED (new): Admin Category Management (requires an Admin access token).
  categoryManagement: {
    /**
     * The Admin listing: GET `?CATEGORY_ID=-1&STATUS=-1` (-1: every category, parents and subcategories, of every
     * status), the whole list in one answer (no LIMIT / OFFSET).
     */
    // CHANGED: admincat (it was category_management/get, read 100 at a time with LIMIT / OFFSET).
    get: 'admincat',
    /** POST `{ CATEGORY_NAME, PARENT_CATEGORY_ID, CATEGORY_IMAGE, DESCRIPTION, STATUS, CREATED_BY }`. */
    insert: 'category_management/insert',
    /** PUT `{ CATEGORY_ID, CATEGORY_NAME, PARENT_CATEGORY_ID, CATEGORY_IMAGE, DESCRIPTION, STATUS, UPDATED_BY }`. */
    update: 'category_management/update',
    /** DELETE with body `{ CATEGORY_ID }`. */
    delete: 'category_management/delete',
  },
  // CHANGED (new): Admin Subcategory Management (requires an Admin access token): the sub_category records the product
  // and brand forms list under a category (productLookups.subCategories).
  subCategoryManagement: {
    /** GET `?CATEGORY_ID=…&SUB_CATEGORY_ID=-1&STATUS=…` (-1: every category / subcategory / status; STATUS -1 by default). */
    get: 'adminsubcat',
    /** POST `{ SUB_CATEGORY_NAME, CATEGORY_ID, STATUS, CREATED_BY }` (STATUS "YES" for an active subcategory). */
    insert: 'sub_category/insert',
    /** PUT `{ SUB_CATEGORY_ID, CATEGORY_ID, SUB_CATEGORY_NAME, STATUS, UPDATED_BY }`. */
    update: 'sub_category/update',
    /** DELETE with body `{ SUB_CATEGORY_ID, CATEGORY_ID }`. */
    delete: 'sub_category/delete',
  },
  // CHANGED (new): Admin Brand Management (requires an Admin access token). STATUS is "ACTIVE" / "INACTIVE".
  brandManagement: {
    /**
     * The Admin listing: GET `?BRAND_ID=-1&CATEGORY_ID=…&SUB_CATEGORY_ID=…&STATUS=…` (-1: every brand / category /
     * subcategory / status; STATUS otherwise ACTIVE or INACTIVE), the whole filtered list in one answer (no LIMIT /
     * OFFSET).
     */
    // CHANGED: adminbrand (it was brand_management/get, a LIMIT / OFFSET page; the brand dropdowns of the product
    // forms still read brand_management/get through productLookups.brands).
    get: 'adminbrand',
    /** POST `{ BRAND_NAME, BRAND_LOGO, DESCRIPTION, STATUS, CATEGORY_ID, SUB_CATEGORY_ID, CREATED_BY }`. */
    insert: 'brand_management/insert',
    /** PUT `{ BRAND_ID, BRAND_NAME, BRAND_LOGO, DESCRIPTION, STATUS, CATEGORY_ID, SUB_CATEGORY_ID, UPDATED_BY }`. */
    update: 'brand_management/update',
    /** DELETE with body `{ BRAND_ID, CATEGORY_ID, SUB_CATEGORY_ID }`. */
    delete: 'brand_management/delete',
  },
  productVariants: {
    get: 'product_variant/get',
    insert: 'product_variant/insert',
    update: 'product_variant/update',
    delete: 'product_variant/delete',
  },
  variantLookups: {
    colours: 'colours/get',
    sizes: 'sizes/get',
    materials: 'materials/get',
  },
  sellerOnboarding: {
    businessTypes: 'business_type/get',
    countries: 'country/get',
    states: 'state/get',
    get: 'seller_onboarding/get',
    insert: 'seller_onboarding/insert',
    update: 'seller_onboarding/update',
  },
  sellerDocuments: {
    get: 'seller_docs/get',
    insert: 'seller_docs/insert',
    update: 'seller_docs/update',
  },
  sellerBankDetails: {
    get: 'seller_bank_details/get',
    insert: 'seller_bank_details/insert',
    update: 'seller_bank_details/update',
    // CHANGED (new): Account Type dropdown options (-1 = all account types).
    accountTypes: 'bank_account_type/get/-1',
  },
  sellerVerification: {
    get: 'seller_verification/get',
    updateDecision: 'seller_approve_reject/update',
    // CHANGED (new): the Admin Export button. GET `?BUSINESS_TYPE_ID=…&SELLER_ID=…&DOCUMENT_VERIFICATION_STATUS=…&DAYS=…`
    // (-1: every business type / seller), the listing's filters; it answers with the file to download (an error is the
    // usual JSON envelope).
    export: 'seller_verification/export',
  },
  user: {
    login: 'user/login',
    // CHANGED (new): POST, no body. The backend reads the HttpOnly `refreshToken` cookie it sets at login.
    refresh: 'user/refresh',
  },
  orderManagement: {
    get: 'order_dashboard/get',
    // CHANGED (new): the Export button. GET `?DAYS=…&SEARCH=…&ORDER_STATUS=…&PAYMENT_STATUS=…&SHIPPING_STATUS=…` (-1:
    // every status), the listing's filters; it answers with the file to download (an error is the usual JSON envelope).
    export: 'order_dashboard/export',
    orderCount: 'order_count/get',
    orderStatuses: 'all_status/get',
    paymentStatuses: 'payment_status/get',
    shippingStatuses: 'shipping_status/get',
  },
  sellerDashboard: {
    summary: 'seller_dashboard/dashboard',
  },
  dateFilter: {
    get: 'date_filter/get',
  },
  status: {
    get: 'status/get/-1',
  },
  documentVerification: {
    approve: 'document_verification/approve',
    reject: 'document_verification/reject',
  },
  customerRegistration: {
    insert: 'customer_registration/insert',
  },
  customerAddress: {
    get: 'customer_address/get',
    insert: 'customer_address/insert',
    update: 'customer_address/update',
  },
  customerOrders: {
    get: 'customer_orders/get',
  },
  // CHANGED (new): customer Shipment Tracking. GET `?ORDER_NUMBER=…&LIMIT=…&OFFSET=…`: one row per product of the
  // order, each with the order's shipping and carrier details.
  shipmentTracking: {
    get: 'tracking',
  },
  returnReasons: {
    get: 'return_reason/get',
  },
  // CHANGED (new): the Return Request Review's Return status options. GET `?RETURN_STATUS_ID=-1&LIMIT=…&OFFSET=…`
  // (-1: every return status): DATA `[{ RETURN_STATUS_ID, RETURN_STATUS_NAME, CREATED_AT }]`.
  returnStatuses: {
    get: 'return_status',
  },
  // CHANGED (new): the customer's Cancel / Return Item dialog. GET `?ORDER_NUMBER=…&LIMIT=…&OFFSET=…`: the order's
  // products a return can be requested for, DATA `[{ ORDER_ID, ORDER_NUMBER, PRODUCT_ID, PRODUCT_VARIANT_ID,
  // PRODUCT_NAME }]`.
  returnProducts: {
    get: 'return_dropdown',
  },
  // CHANGED (new): the Cancel / Return Item dialog's Refund Method. GET `?REFUND_METHOD_ID=-1&LIMIT=…&OFFSET=…` (-1:
  // every method): DATA `[{ REFUND_METHOD_ID, REFUND_METHOD_NAME, IS_ACTIVE }]`.
  refundMethods: {
    get: 'refund_method',
  },
  // CHANGED (new): the customer Refund screen. GET `?ORDER_NUMBER=…&ORDER_ID=…` (ORDER_ID: one order line, i.e. one
  // product of the order): DATA `[{ REFUND_ID, ORDER_NUMBER, ORDER_ID, RETURN_ID, RETURN_NUMBER, PRODUCT_ID,
  // PRODUCT_NAME, VARIANT_ID, VARIANT_NAME, REFUND_AMOUNT, REFUND_METHOD, REFUND_METHOD_NAME, REFUND_REFERENCE,
  // REFUND_DATE, REFUND_STATUS, RETURN_STATUS, RETURN_STATUS_NAME, CUSTOMER_ID, SELLER_ID }]`.
  refunds: {
    get: 'refund',
  },
  returnRequests: {
    get: 'return_request/get',
    update: 'return_request/update',
    // CHANGED (new): the Admin Export button. GET `?DAYS=…&RETURN_STATUS=…&RETURN_REASON=…` (-1: every status / reason),
    // the listing's filters; it answers with the file to download (an error is the usual JSON envelope).
    export: 'return_request/export',
    // CHANGED (new): the customer's Cancel / Return Item request. POST `{ ORDER_NUMBER, REASON_ID, RETURN_DESCRIPTION }`
    // (the access token identifies the customer); REASON_ID from return_reason/get.
    insert: 'return_request',
  },
  paymentMethod: {
    get: 'payment_method/get',
  },
  placeOrder: {
    insert: 'place_order',
    // CHANGED (new): Order Management (Admin). PUT `{ ORDER_ID, ORDER_STATUS, PAYMENT_STATUS, SHIPPING_STATUS }`, the
    // status IDs from the order, payment and shipping status lookups.
    update: 'place_order/update',
  },
  shoppingCart: {
    get: 'shopping_cart/get',
    insert: 'shopping_cart/insert',
    delete: 'shopping_cart/delete',
  },
  // CHANGED: the wishlist has its own APIs. They replace wishlist/save_for_later (the hearts and the cart's Save for
  // later) and move_to_cart/get + move_to_cart/update (the Wishlist screen), which worked on saved cart rows (CART_ID).
  // The access token identifies the customer; a wishlist item is a PRODUCT_ID with its PRODUCT_VARIANT_ID.
  wishlist: {
    /** POST `{ PRODUCT_ID, PRODUCT_VARIANT_ID, ACTION: "ADD" | "REMOVE" }`: adds or removes one product variant. */
    manage: 'wishlist/manage',
    /** GET `?LIMIT=…&OFFSET=…`: one page of the signed-in customer's wishlist, with each product's details. */
    get: 'wishlist/get',
  },
  // CHANGED (new): the customer Offers & Discounts page. Requires an access token.
  offerDiscount: {
    /**
     * GET `?OFFER_ID=…&LIMIT=…&OFFSET=…`: one row per offer and applicable product, so an offer for several products
     * comes back as several rows with the same OFFER_ID. OFFER_ID=-1 asks for every offer (as in the other listings).
     */
    get: 'offer_discount/get',
  },
  // CHANGED (new): the global search (every login type; guests need no access token). GET `?search=…`: up to 10 records
  // per module (PRODUCTS, VARIANTS, ORDERS, SELLERS, CUSTOMERS, CATEGORIES, BRANDS, RETURNS, REFUNDS, SHIPMENTS).
  // CHANGED: no LIMIT / OFFSET: the API ignores them. Read by SearchService; the row fields it maps are listed there.
  search: {
    get: 'search',
  },
  // CHANGED (new): product image storage on AWS S3.
  s3Images: {
    /** POST multipart/form-data with the file in the `image` field. */
    upload: 's3/upload',
    /**
     * GET `s3/images/<folder>/<file name>` (the image key, e.g. `s3/images/images/a1.png`) returns a signed URL.
     * `s3/image/<name>` is not a route (404).
     */
    image: 's3/images',
  },
} as const;