export interface Product {
  id: string;
  name: string;
  description: string;
  price: number;
  currency: string;
  imageUrl: string;
  category: string;
  inStock: boolean;
  sku?: string;
  productCodeId?: string;
  brand?: string;
  isActive?: boolean;
  originalPrice?: number;
  discountLabel?: string;
  rating?: number;
  reviewCount?: string;
  variantDetails?: string;
  /** Gallery images; falls back to `imageUrl` when omitted. */
  images?: string[];
  // CHANGED (new): set only when products/get PRODUCT_IMAGE is an S3 key ("<folder>/<file name>"). Its URL comes
  // from S3ImageService.imageUrl(); `imageUrl` above keeps its existing value.
  imageKey?: string;
  // CHANGED (new): PRODUCT_IMAGE when it is not an S3 key, e.g. a legacy "uploads/products/<file name>" path
  // (shown through the existing /uploads route, never sent to the S3 API).
  imagePath?: string;
  /**
   * The product's own images: products/get IMAGES, in the API's order (the first is usually PRODUCT_IMAGE itself),
   * absent when it sends none. Product-level only: a variant's image is its VARIANT_IMAGE (product_variant/get) and is
   * never one of these. The Product View's gallery shows them after the product's own image.
   */
  // CHANGED (new)
  galleryImages?: ProductGalleryImage[];
  colors?: ProductColor[];
  sizes?: string[];
  /** Units left; surfaced as "Only N left" when low. */
  stockLeft?: number;
  /** Maximum quantity allowed per order by the catalog API. */
  maxOrderQuantity?: number;
  /** Variant ID from VARIANT_ID in the products API response. */
  variantId?: number;
  // CHANGED (new): the VARIANTS products/get sends with a product (absent when it sends none).
  variantOptions?: ProductVariantOption[];
  /** Seller who owns the product (SELLER_ID from products/get). Needed by shopping_cart/insert. */
  sellerId?: number;
  /** Tax rate from products/get (TAX_RATE), as returned by the API. */
  taxRate?: number;
  /** Discount from products/get (DISCOUNT), as returned by the API. */
  discount?: number;
  highlights?: string[];
  specifications?: ProductSpecification[];
  // CHANGED (new): display names from products/get (CATEGORY_NAME, SUB_CATEGORY_NAME, BRAND_NAME),
  // set only when the API sends them. `category` / `brand` above keep their existing ID-based values.
  categoryName?: string;
  subCategoryName?: string;
  brandName?: string;
  // CHANGED (new): CATEGORY_ID, SUB_CATEGORY_ID and BRAND_ID from products/get as numbers, set only when the API sends
  // a positive ID. Admin All Products deletes a product by them (products/delete).
  categoryId?: number;
  subCategoryId?: number;
  brandId?: number;
}

/** One entry of a products/get record's VARIANTS: its VARIANT_ID, selling price and whether it is in stock. */
// CHANGED (new)
export interface ProductVariantOption {
  id: string;
  price: number;
  inStock: boolean;
}

/**
 * One products/get IMAGES entry, as ProductImageDisplayService shows it (the same fields as the product's own image):
 * `imageKey` for an IMAGE_PATH that is an S3 key ("<folder>/<file name>", shown by its signed URL), else `imageUrl`
 * (IMAGE_URL) with its `imagePath`, or a legacy "uploads/..." `imagePath` alone.
 */
// CHANGED (new)
export interface ProductGalleryImage {
  imageKey?: string;
  imagePath?: string;
  imageUrl?: string;
}

export interface ProductColor {
  name: string;
  hex: string;
}

export interface ProductSpecification {
  label: string;
  value: string;
}