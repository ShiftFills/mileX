import { Routes } from '@angular/router';
import { AdminLayout } from '@layouts/admin-layout/admin-layout';

export const ADMIN_ROUTES: Routes = [
  {
    path: '',
    component: AdminLayout,
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'products/new' },
      {
        path: 'dashboard',
        title: 'Dashboard',
        loadComponent: () => import('./pages/dashboard/dashboard').then((m) => m.Dashboard),
      },
      { path: 'products', pathMatch: 'full', redirectTo: 'products/all' },
      {
        path: 'products/all',
        title: 'All Products',
        loadComponent: () => import('./pages/all-products/all-products').then((m) => m.AllProducts),
      },
      {
        path: 'products/new',
        title: 'Add Product',
        loadComponent: () => import('./pages/add-product/add-product').then((m) => m.AddProduct),
      },
      {
        path: 'products/:id/edit',
        title: 'Edit Product',
        loadComponent: () => import('./pages/edit-product/edit-product').then((m) => m.EditProduct),
      },
      // CHANGED (new): several products at once (`?ids=4,7,12`, the products ticked on All Products). Admin and Seller.
      {
        path: 'products/edit',
        title: 'Edit Products',
        loadComponent: () => import('./pages/edit-products/edit-products').then((m) => m.EditProducts),
      },
      {
        path: 'products/variants',
        title: 'Variants',
        loadComponent: () => import('./pages/product-variants/product-variants').then((m) => m.ProductVariants),
      },
      // CHANGED (new): Admin only. roleMatchGuard lets Sellers open product, order and return pages under /admin, not this.
      {
        path: 'categories',
        title: 'Category Management',
        loadComponent: () =>
          import('./pages/category-management/category-management').then((m) => m.CategoryManagement),
      },
      // CHANGED (new): Admin only (roleMatchGuard does not let Sellers open it). The sub_category records the product
      // and brand forms list under a category.
      {
        path: 'subcategories',
        title: 'Subcategory Management',
        loadComponent: () =>
          import('./pages/subcategory-management/subcategory-management').then((m) => m.SubcategoryManagement),
      },
      // CHANGED (new): Admin only (roleMatchGuard does not let Sellers open it).
      {
        path: 'brands',
        title: 'Brand Management',
        loadComponent: () => import('./pages/brand-management/brand-management').then((m) => m.BrandManagement),
      },
      // CHANGED (new): Admin only (roleMatchGuard does not let Sellers open it). The colours the variant form lists.
      {
        path: 'colours',
        title: 'Colour Management',
        loadComponent: () => import('./pages/colour-management/colour-management').then((m) => m.ColourManagement),
      },
      // CHANGED (new): Admin only (roleMatchGuard does not let Sellers open it). The materials the variant form lists.
      {
        path: 'materials',
        title: 'Material Management',
        loadComponent: () =>
          import('./pages/material-management/material-management').then((m) => m.MaterialManagement),
      },
      // CHANGED (new): Admin only (roleMatchGuard does not let Sellers open it). The sizes the variant form lists.
      {
        path: 'sizes',
        title: 'Size Management',
        loadComponent: () => import('./pages/size-management/size-management').then((m) => m.SizeManagement),
      },
      // CHANGED (new): Admin only (roleMatchGuard does not let Sellers open it). The tax rates the product forms list.
      {
        path: 'tax-rates',
        title: 'Tax Rate Management',
        loadComponent: () =>
          import('./pages/tax-rate-management/tax-rate-management').then((m) => m.TaxRateManagement),
      },
      // CHANGED (new): Admin only (roleMatchGuard does not let Sellers open it). The business types sellers register under.
      {
        path: 'business-types',
        title: 'Business Type Management',
        loadComponent: () =>
          import('./pages/business-type-management/business-type-management').then((m) => m.BusinessTypeManagement),
      },
      // CHANGED (new): Admin only (roleMatchGuard does not let Sellers open it). The Home screen banners.
      {
        path: 'banners',
        title: 'Banner Management',
        loadComponent: () => import('./pages/banner-management/banner-management').then((m) => m.BannerManagement),
      },
      {
        path: 'offers',
        title: 'Offers & Discounts',
        loadComponent: () =>
          import('./pages/offer-management/offer-management').then((m) => m.OfferManagement),
      },
      {
        path: 'logos',
        title: 'Logo Management',
        loadComponent: () => import('./pages/logo-management/logo-management').then((m) => m.LogoManagement),
      },
      {
        path: 'orders',
        title: 'Order Management',
        loadComponent: () => import('./pages/order-management/order-management').then((m) => m.OrderManagement),
      },
      {
        path: 'returns',
        title: 'Return Request',
        loadComponent: () => import('./pages/return-request/return-request').then((m) => m.ReturnRequest),
      },
      {
        path: 'sellers',
        title: 'Seller Verification',
        loadComponent: () => import('./pages/seller-verification/seller-verification').then((m) => m.SellerVerification),
      },
      // CHANGED (new): Admin only (roleMatchGuard does not let Sellers open it). The support requests customers raise
      // from Help & Support.
      {
        path: 'support',
        title: 'Help & Support',
        loadComponent: () => import('./pages/support-tickets/support-tickets').then((m) => m.SupportTickets),
      },
      // CHANGED: My Orders is a customer screen (/orders), so Admins no longer have a route to it; an old link or
      // bookmark to /admin/my-orders opens Order Management instead. (The MyOrders component is kept.)
      { path: 'my-orders', pathMatch: 'full', redirectTo: 'orders' },
    ],
  },
];
