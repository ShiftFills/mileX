export const API_ENDPOINTS = {
  deals: {
    /** GET, public: `?LIMIT=10&OFFSET=0`, active home offers and the highest-priority offer. */
    get: 'deals/get',
  },
  products: {
    get: 'products/get',
    insert: 'products/insert',
    update: 'products/update',
    // CHANGED (new): Admin All Products' Delete.
    // CHANGED: DELETE (the 2026-12-08 spec said POST; the user confirmed DELETE on 2026-12-09).
    /** DELETE with JSON body `{ PRODUCT_ID, CATEGORY_ID, SUB_CATEGORY_ID, BRAND_ID }` (the product's own IDs). */
    delete: 'products/delete',
    // CHANGED (new): a product's own images and videos (products/get IMAGES / VIDEOS), edited one by one on Admin Edit
    // Product. Never a variant's images (productVariants.images below).
    // CHANGED: Edit Product replaces them for an Admin and a Seller login, all picked images in one request and all
    // picked videos in another (each record ID with its file, in the same order); deleting stays the Admin's.
    // CHANGED: no `insert`: the backend has no products/images|videos/insert (404 "Cannot POST"), so Edit never adds
    // media (the user's decision, 2026-12-10).
    images: {
      /**
       * PUT multipart: PRODUCT_ID once, then PRODUCT_IMAGE_IDS (one field, a JSON array such as "[10,12]") and the new
       * files under the repeated `images` key, in the same order (the Nth file replaces the Nth ID).
       */
      update: 'products/images/update',
      /** DELETE with JSON body `{ PRODUCT_ID, PRODUCT_IMAGE_ID }`. */
      delete: 'products/images/delete',
    },
    videos: {
      /**
       * PUT multipart: as images.update, with PRODUCT_VIDEO_IDS (one field, a JSON array such as "[7]") and the files
       * under the repeated `videos` key.
       */
      update: 'products/videos/update',
      /** DELETE with JSON body `{ PRODUCT_ID, PRODUCT_VIDEO_ID }`. */
      delete: 'products/videos/delete',
    },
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
    // The product forms' Tax Rate list. Admin changes made through taxRateManagement below invalidate its cached
    // response.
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
    /** POST `{ SUB_CATEGORY_NAME, CATEGORY_ID, STATUS, CREATED_BY }` (STATUS "ACTIVE" or "INACTIVE"). */
    // CHANGED: STATUS "ACTIVE" / "INACTIVE" (it was "YES" / "NO"), also for update.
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
  // CHANGED (new): Admin Colour Management (requires an Admin access token). The variant form's Colour list reads the
  // same colours/get through variantLookups.colours; changes made here invalidate its cached response.
  colourManagement: {
    /** GET `?COLOUR_ID=-1` (every colour, the whole list in one answer) or `?COLOUR_ID=<id>` (one colour). */
    get: 'colours/get',
    /** POST `{ COLOUR_NAME }`. */
    insert: 'colours/insert',
    /** PUT `{ COLOUR_ID, COLOUR_NAME }`. */
    update: 'colours/update',
    /** DELETE with body `{ COLOUR_ID }`. */
    delete: 'colours/delete',
  },
  // CHANGED (new): Admin Material Management (requires an Admin access token). The variant form's Material list reads
  // the same materials/get through variantLookups.materials; changes made here invalidate its cached response.
  materialManagement: {
    /** GET `?MATERIAL_ID=-1` (every material, the whole list in one answer) or `?MATERIAL_ID=<id>` (one material). */
    get: 'materials/get',
    /** POST `{ MATERIAL_NAME }`. */
    insert: 'materials/insert',
    /** PUT `{ MATERIAL_ID, MATERIAL_NAME }`. */
    update: 'materials/update',
    /** DELETE with body `{ MATERIAL_ID }`. */
    delete: 'materials/delete',
  },
  // CHANGED (new): Admin Size Management (requires an Admin access token). The variant form's Size list reads the same
  // sizes/get through variantLookups.sizes; changes made here invalidate its cached response.
  sizeManagement: {
    /** GET `?SIZE_ID=-1` (every size, the whole list in one answer) or `?SIZE_ID=<id>` (one size). */
    get: 'sizes/get',
    /** POST `{ SIZE_NAME }`. */
    insert: 'sizes/insert',
    /** PUT `{ SIZE_ID, SIZE_NAME }`. */
    update: 'sizes/update',
    /** DELETE with body `{ SIZE_ID }`. */
    delete: 'sizes/delete',
  },
  // CHANGED (new): Admin Business Type Management. business_type (underscore), the route the backend serves: the
  // requested business-type/get (hyphen) answers 404 "Cannot GET", while business_type/get (also sellerOnboarding's
  // businessTypes) answers `{ STATUS, MESSAGE, COUNT, DATA: [{ BUSINESS_TYPE_ID, BUSINESS_TYPE_NAME, CREATED_BY,
  // UPDATED_BY, CREATED_DATE, UPDATED_DATE }] }`.
  businessTypeManagement: {
    /** GET `?BUSINESS_TYPE_ID=-1` (every business type, the whole list) or `?BUSINESS_TYPE_ID=<id>` (one). */
    get: 'business_type/get',
    /** POST `{ BUSINESS_TYPE_NAME, CREATED_BY }`. */
    insert: 'business_type/insert',
    /** PUT `{ BUSINESS_TYPE_ID, BUSINESS_TYPE_NAME, UPDATED_BY }`. */
    update: 'business_type/update',
    /** DELETE with body `{ BUSINESS_TYPE_ID }`. */
    delete: 'business_type/delete',
  },
  // CHANGED (new): Admin Tax Rate Management (requires an Admin access token). The product forms' Tax Rate list reads
  // the same tax_rate/get through productLookups.taxRates; changes made here invalidate its cached response.
  taxRateManagement: {
    /** GET `?TAX_RATE_ID=-1` (every tax rate, the whole list in one answer) or `?TAX_RATE_ID=<id>` (one tax rate). */
    get: 'tax_rate/get',
    /** POST `{ TAX_PERCENTAGE }`, e.g. `{ TAX_PERCENTAGE: 18 }`. */
    insert: 'tax_rate/insert',
    /** PUT `{ TAX_RATE_ID, TAX_PERCENTAGE }`. */
    update: 'tax_rate/update',
    /** DELETE with body `{ TAX_RATE_ID }`. */
    delete: 'tax_rate/delete',
  },
  // CHANGED (new): Home screen banners (Admin Banner Management and the Home carousel). Every route is banner/…: the
  // requested home-banner/update does not exist on the backend (OPTIONS answers 404, as for any unknown route), while
  // OPTIONS banner/update answers `Allow: PUT`. The insert and update bodies are multipart/form-data with the image
  // file in the `image` field (the backend stores it); the browser sets the multipart Content-Type.
  bannerManagement: {
    /** GET `?BANNER_ID=-1&STATUS=…&LIMIT=…&OFFSET=…` (Admin listing; needs the access token). */
    get: 'banner/get',
    /** GET, public: the active banners for the Home screen, `{ STATUS, MESSAGE, COUNT, DATA }`. */
    active: 'banner/active',
    /**
     * POST multipart: `image`, BANNER_TITLE, BANNER_SUBTITLE, BANNER_DESCRIPTION, BUTTON_TEXT, BUTTON_URL,
     * DISPLAY_ORDER, STATUS.
     */
    insert: 'banner/insert',
    /** PUT multipart: BANNER_ID, the insert's text fields, and `image` only when it is replaced. */
    update: 'banner/update',
    /** DELETE with body `{ BANNER_ID }`. */
    delete: 'banner/delete',
  },
  // Organization logos. The confirmed endpoints are managed from the Admin Logo Management screen.
  logoManagement: {
    get: 'logo/get',
    insert: 'logo/insert',
    update: 'logo/update',
    delete: 'logo/delete',
  },
  productVariants: {
    get: 'product_variant/get',
    /**
     * POST JSON. `SIZE` is an array of sizes/get SIZE_IDs: the backend creates one variant record per size (product 4's
     * variants 11–14 on dev came from one insert with SIZE [1, 2, 3, 4]). COLOR / MATERIAL are single IDs.
     */
    insert: 'product_variant/insert',
    update: 'product_variant/update',
    delete: 'product_variant/delete',
    // CHANGED (new): a variant's own images (several per variant), never the product's images. The spec named them
    // product-variant/images/*, which answers 404; the backend serves product_variant/images/* like the routes above.
    images: {
      /**
       * GET `?PRODUCT_ID=<id>&VARIANT_ID=<id>` (public): `{ status, message, PRODUCT_ID, VARIANT_ID, total_images,
       * data: [...] }`; an unknown pair answers `{ status: "FAILURE", message: "Variant does not exist for this product" }`.
       */
      get: 'product_variant/images/get',
      /** POST multipart: PRODUCT_ID, VARIANT_ID and every file under the repeated `images` key. */
      insert: 'product_variant/images/insert',
      /** PUT multipart: PRODUCT_ID, VARIANT_ID, VARIANT_IMAGE_ID and the replacement file under `images`. */
      update: 'product_variant/images/update',
      /** DELETE with JSON body `{ PRODUCT_ID, VARIANT_ID, VARIANT_IMAGE_ID }`. */
      delete: 'product_variant/images/delete',
    },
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
    verifyGstin: 'seller_onboarding/verify-gstin',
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
    // CHANGED (new): POST at Logout. The backend is to revoke the refresh token and clear its HttpOnly cookie; until it
    // has this route the call fails quietly and Logout still ends the session in the app (AuthService.logout).
    logout: 'user/logout',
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
  // CHANGED (new): the Admin Dashboard (requires an Admin access token). GET `?DATE_FILTER_ID=…&LIMIT=…&OFFSET=…`
  // (DATE_FILTER_ID from date_filter/get, e.g. 2 = 30 Days): DATA `{ SUMMARY { TOTAL_REVENUE, TOTAL_ORDERS,
  // ACTIVE_SELLERS, TOTAL_CUSTOMERS }, SALES_PERFORMANCE [{ PERIOD, TOTAL_SALES }], ORDERS_PERFORMANCE [{ PERIOD,
  // TOTAL_ORDERS }], ORDER_STATUS [{ STATUS_NAME, TOTAL_ORDERS }], RECENT_ORDERS [{ ORDER_ID, CUSTOMER, PRODUCT, AMOUNT,
  // STATUS }], TOP_SELLERS [{ SELLER_NAME, TOTAL_SALES, TOTAL_ORDERS }] }`. LIMIT / OFFSET page the recent orders and
  // top sellers.
  adminDashboard: {
    charts: 'charts',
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
    // CHANGED (new): My Account → Profile. GET `?CUSTOMER_ID=<signed-in customer>&LIMIT=…&OFFSET=…` (-1 would answer
    // every customer, so it is never sent): DATA `[{ CUSTOMER_ID, FIRST_NAME, LAST_NAME, EMAIL, MOBILE_NUMBER, USER_ID,
    // USER_NAME }]`.
    get: 'customer_registration/get',
    // CHANGED (new): My Account → Edit Profile. PUT `{ CUSTOMER_ID, FIRST_NAME, LAST_NAME, EMAIL, MOBILE_NUMBER, USER_ID,
    // USER_NAME, USER_PASSWORD, CONFIRM_PASSWORD, UPDATED_BY }` (the password is saved with the record).
    update: 'customer_registration/update',
  },
  customerAddress: {
    get: 'customer_address/get',
    insert: 'customer_address/insert',
    update: 'customer_address/update',
    delete: 'customer_address/delete',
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
    // CHANGED (new): the customer's Cancel / Return Item request. POST multipart FormData with the request fields and
    // repeated RETURN_IMAGES files (the access token identifies the customer).
    insert: 'return_request',
  },
  returnRequestCounts: {
    get: 'return_count/count',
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
    // CHANGED (new): PUT `{ CART_ID, ACTION: "INCREASE" | "DECREASE" }` changes one cart row's quantity by one; the answer
    // `data` has the row's new QUANTITY.
    quantity: 'quantity',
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
    insert: 'offer_discount/insert',
    update: 'offer_discount/update',
    delete: 'offer_discount/delete',
  },
  // CHANGED (new): the global search (every login type; guests need no access token). GET `?search=…`: up to 10 records
  // per module (PRODUCTS, VARIANTS, ORDERS, SELLERS, CUSTOMERS, CATEGORIES, BRANDS, RETURNS, REFUNDS, SHIPMENTS).
  // CHANGED: no LIMIT / OFFSET: the API ignores them. Read by SearchService; the row fields it maps are listed there.
  search: {
    get: 'search',
  },
  // CHANGED (new): Help & Support requests: one path for creating and listing, as the backend developer gave it.
  // NOTE: not deployed on the dev server yet (on 2026-12-03 GET support answered 404 "Cannot GET"), so the create
  // method is the one MileX's other create routes use (POST, as return_request and place_order). Confirm both.
  // CHANGED: GET support is deployed on the dev server since (on 2026-12-04 it answered 401 "Access token is required"
  // without a token). The Admin Help & Support screen reads the same GET.
  // CHANGED: the Admin screen sends GET support with its filters and paging (SUPPORT_ID, CATEGORY_ID, ORDER_NUMBER,
  // TICKET_STATUS, LIMIT, OFFSET; -1 = every value) and PUT support/status, as the backend gave them. PUT support/status
  // is not confirmed on the dev server: a GET probe can't see a PUT route (GET support/status answers "Cannot GET").
  support: {
    /**
     * POST `{ CATEGORY_ID, ORDER_NUMBER, SUBJECT, DESCRIPTION, ATTACHMENT }`; the access token identifies the user.
     * CATEGORY_ID is a category from productLookups.categories (the tickets come back with its CATEGORY_NAME);
     * ATTACHMENT is the S3 key of the uploaded file ("support/<file name>") or null.
     */
    insert: 'support',
    /**
     * GET: the support tickets, `{ STATUS, MESSAGE, COUNT, DATA: [{ SUPPORT_ID, USER_ID, CATEGORY_ID, CATEGORY_NAME,
     * ORDER_NUMBER, SUBJECT, DESCRIPTION, ATTACHMENT, TICKET_STATUS, CREATED_BY, CREATED_DATE, UPDATED_BY,
     * UPDATED_DATE }] }`.
     * CHANGED: the Admin screen adds `SUPPORT_ID, CATEGORY_ID, ORDER_NUMBER, TICKET_STATUS` (-1 = all) and `LIMIT,
     * OFFSET`; a SUPPORT_ID reads that one ticket.
     */
    get: 'support',
    /** CHANGED (new): PUT `{ SUPPORT_ID, TICKET_STATUS }` (e.g. "IN_PROGRESS"): the Admin changes a ticket's status. */
    status: 'support/status',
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
