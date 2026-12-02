import { Component, EventEmitter, Input, Output } from '@angular/core';
import { NgForOf, NgIf } from '@angular/common';
import { MatChip, MatChipsModule } from '@angular/material/chips';
import { MatButton } from '@angular/material/button';
import { TranslatePipe } from '@ngx-translate/core';
import { MatTooltip } from '@angular/material/tooltip';
import { customDefinedFacetsEnum, facetKeysEnum } from '../../../modules/search-results-page/const/facets';
import { ConfigLabelPipe } from '../../pipes/config-label.pipe';
import { NamespacedTranslatePipe } from '../../pipes/namespaced-translate.pipe';
import { CdkTooltipDirective } from '../../directives/cdk-tooltip/cdk-tooltip.directive';
import { splitFacetFilter } from '../../utils/facet-filter';

@Component({
  selector: 'app-selected-tags',
  imports: [CdkTooltipDirective, 
    NgIf,
    MatChip,
    NgForOf,
    MatButton,
    MatChipsModule,
    TranslatePipe,
    MatTooltip,
    ConfigLabelPipe,
    NamespacedTranslatePipe,
  ],
  templateUrl: './selected-tags.component.html',
  styleUrl: './selected-tags.component.scss'
})
export class SelectedTagsComponent {
  @Input() items: string[] = [];
  @Input() clearButtonPosition: 'left' | 'right' = 'right';
  @Input() operators: Record<string, string> = {};
  @Input() showOperators: boolean = true;
  @Input() showFieldNames: boolean = true;
  @Input() translateItems: boolean = true;
  @Input() maxTagLength: number = 30;
  @Input() showClearAll = true;
  @Input() textTransform: 'none' | 'uppercase' | 'lowercase' | 'capitalize' = 'none';
  @Input() maxVisibleTags: number = 10;
  @Input() enableClamping: boolean = false;
  @Input() enableCollapse: boolean = false;

  isExpanded = false;

  @Output() remove = new EventEmitter<string>();
  @Output() removeGroup = new EventEmitter<string>();
  @Output() clearAll = new EventEmitter<void>();

  get displayedItems(): string[] {
    if (!this.enableClamping) {
      return this.items;
    }
    return this.isExpanded ? this.items : this.items.slice(0, this.maxVisibleTags);
  }

  get hiddenCount(): number {
    return this.items.length - this.displayedItems.length;
  }

  get uniqueFields(): string[] {
    const fields = new Set<string>();
    this.displayedItems.forEach(item => {
      const field = this.getFieldName(item);
      fields.add(field);
    });
    return Array.from(fields);
  }

  getFieldName(filter: string): string {
    return splitFacetFilter(filter).facetKey ?? 'default';
  }

  getItemsForField(field: string): string[] {
    return this.displayedItems.filter(item => this.getFieldName(item) === field);
  }

  getOperatorForField(field: string): string | null {
    return this.operators[field] === 'AND' ? 'AND' : null;
  }

  getValue(item: string): string {
    const value = splitFacetFilter(item).value;

    if (value.length > this.maxTagLength) {
      return value.substring(0, this.maxTagLength - 3) + '...';
    }

    return value;
  }

  /**
   * Returns the raw value for translation (used with i18n pipe in template).
   * For custom-accessibility filters, returns the custom label format.
   */
  getTranslationKey(item: string): string {
    const field = this.getFieldName(item);
    const value = this.getValue(item);

    // Handle custom-accessibility filter with custom translation keys
    if (field === customDefinedFacetsEnum.accessibility) {
      return `custom-accessibility--${value}`;
    }

    return value;
  }

  /**
   * Check if item is a license (uses configLabel pipe instead of translate)
   */
  isLicense(item: string): boolean {
    return this.getFieldName(item) === facetKeysEnum.license;
  }

  /**
   * Check if item is a language facet value (translated within the 'language'
   * namespace to avoid collisions with the global translation namespace).
   */
  isLanguage(item: string): boolean {
    return this.getFieldName(item) === facetKeysEnum.languages;
  }

  getOriginalValue(item: string): string {
    return splitFacetFilter(item).value;
  }
}
