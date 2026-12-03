import { Component, inject } from '@angular/core';
import { NgIf } from '@angular/common';
import { TranslatePipe } from '@ngx-translate/core';
import { AdminModeService } from '../../services/admin-mode.service';
import { CdkTooltipDirective } from '../../directives/cdk-tooltip/cdk-tooltip.directive';

@Component({
  selector: 'app-admin-selection-count',
  standalone: true,
  imports: [CdkTooltipDirective, 
    NgIf,
    TranslatePipe,
  ],
  templateUrl: './admin-selection-count.component.html',
  styleUrl: './admin-selection-count.component.scss'
})
export class AdminSelectionCountComponent {
  public adminModeService = inject(AdminModeService);
}
