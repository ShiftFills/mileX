import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';

export interface SidebarLink {
  label: string;
  path: string;
  // CHANGED: 'categories' (Category Management), 'brands' (Brand Management), 'colours' (Colour Management),
  // 'materials' (Material Management), 'sizes' (Size Management), 'business-types' (Business Type Management),
  // 'banners' (Banner Management), 'logos' (Logo Management), 'tax-rates' (Tax Rate Management), 'support' (Help & Support).
  icon?:
    | 'dashboard' | 'products' | 'categories' | 'brands' | 'colours' | 'materials' | 'sizes' | 'tax-rates'
    | 'business-types' | 'banners' | 'logos' | 'offers' | 'cart' | 'orders' | 'returns' | 'sellers' | 'my-orders' | 'support';
  children?: SidebarLink[];
}

@Component({
  selector: 'app-sidebar',
  imports: [RouterLink, RouterLinkActive],
  templateUrl: './sidebar.html',
  styleUrl: './sidebar.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Sidebar {
  readonly title = input<string>('');
  readonly links = input.required<SidebarLink[]>();
  readonly variant = input<'default' | 'admin'>('default');
}
