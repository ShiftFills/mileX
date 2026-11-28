import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { Button } from '../button/button';

/** Accent "Export" action used in admin page headings. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button],
  selector: 'app-export-button',
  styleUrl: './export-button.scss',
  templateUrl: './export-button.html',
})
export class ExportButton {
  readonly label = input('Export');
  readonly disabled = input(false);
  /** Shows the button's spinner and disables it, e.g. while an export request runs. */
  // CHANGED (new)
  readonly loading = input(false);
  readonly exported = output<void>();
}
