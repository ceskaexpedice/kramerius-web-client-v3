import { Component, Input, Output, EventEmitter } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { CdkTooltipDirective } from '../../directives/cdk-tooltip/cdk-tooltip.directive';

@Component({
  selector: 'app-search-navigation',
  standalone: true,
  imports: [CdkTooltipDirective, TranslatePipe],
  templateUrl: './search-navigation.component.html',
  styleUrl: './search-navigation.component.scss'
})
export class SearchNavigationComponent {
  @Input() currentMatchNumber: number = 0;
  @Input() totalMatches: number = 0;
  @Input() isSearching: boolean = false;

  @Output() previousMatch = new EventEmitter<void>();
  @Output() nextMatch = new EventEmitter<void>();

  onPreviousClick(): void {
    this.previousMatch.emit();
  }

  onNextClick(): void {
    this.nextMatch.emit();
  }
}
