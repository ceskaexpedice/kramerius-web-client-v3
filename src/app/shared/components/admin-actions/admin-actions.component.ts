import { Component, inject, Input } from '@angular/core';
import { NgIf } from '@angular/common';
import { TranslatePipe } from '@ngx-translate/core';
import { AdminModeService } from '../../services/admin-mode.service';
import { AdminActionsService } from '../../services/admin-actions.service';
import { CdkTooltipDirective } from '../../directives/cdk-tooltip/cdk-tooltip.directive';

@Component({
  selector: 'app-admin-actions',
  standalone: true,
  imports: [CdkTooltipDirective, 
    NgIf,
    TranslatePipe,
  ],
  templateUrl: './admin-actions.component.html',
  styleUrl: './admin-actions.component.scss'
})
export class AdminActionsComponent {
  @Input() compact: boolean = false;

  public adminModeService = inject(AdminModeService);
  private adminActionsService = inject(AdminActionsService);


  onSelectAll(): void {
    this.adminModeService.selectAllVisible();
  }

  onDeselectAll(): void {
    this.adminModeService.deselectAllVisible();
  }

  onToggleAllVisible(): void {
    this.adminModeService.toggleAllVisible();
  }

  onExportSelected(): void {
    const selectedIds = this.adminModeService.getSelectedIds();
    this.adminActionsService.performExportAction(selectedIds);
  }

  onEditSelected(): void {
    const selectedIds = this.adminModeService.getSelectedIds();
    this.adminActionsService.performEditAction(selectedIds);
  }
}
