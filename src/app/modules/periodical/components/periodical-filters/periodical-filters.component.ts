import { Component, inject } from '@angular/core';
import { AsyncPipe, DecimalPipe, NgForOf, NgIf } from '@angular/common';
import { FilterCategoryComponent } from '../../../../shared/components/filter-category/filter-category.component';
import { BaseFiltersComponent } from '../../../../shared/components/filters/base-filters.component';
import { TranslatePipe } from '@ngx-translate/core';
import { AutocompleteComponent } from '../../../../shared/components/autocomplete/autocomplete.component';
import {
  getCustomDefinedFacets,
  customDefinedFacetsEnum,
  FacetElementType,
  facetKeysEnum,
} from '../../../search-results-page/const/facets';
import { PeriodicalService } from '../../../../shared/services/periodical.service';

@Component({
  selector: 'app-periodical-filters',
  standalone: true,
  imports: [AsyncPipe, DecimalPipe, NgForOf, FilterCategoryComponent, TranslatePipe, AutocompleteComponent, NgIf],
  styles: `
    .show-licenses--header {
      display: flex;
      align-items: center;
      cursor: pointer;
      gap: var(--spacing-x2);
      color: var(--color-text-base);
      margin-top: var(--spacing-x4);
      font-size: var(--font-size-small);
      font-weight: 500;

      i {
        transition: transform 0.3s ease;
        transform: rotate(180deg);
      }

      &.expanded i {
        transform: rotate(0deg);
      }
    }

    .results-count {
      margin-top: var(--spacing-x2);
      font-size: var(--font-size-small);
      font-weight: 500;
      line-height: var(--line-height-1);
      color: var(--color-text-tertiary);
    }

    .submit-year-range-btn {
      margin-top: var(--spacing-x3);
      cursor: pointer;
      font-size: calc(12px * var(--accessibility-text-scale));
      transition: background-color 0.2s ease;

      &.disabled, &:disabled {
        cursor: not-allowed;
      }
    }
  `,
  template: `
    <div class="filters-content">

      <app-autocomplete
        [inputTheme]="'dark'"
        [placeholder]="'search-in-periodicals--placeholder' | translate"
        [size]="'sm'"
        [minTermLength]="2"
        [initialValue]="periodicalService.inputSearchTerm"
        [getSuggestions]="periodicalService.getSuggestionsFn"
        [prefixIcon]="'icon-search-normal-1'"
        [showHelpButton]="false"
        [showMicrophoneButton]="true"
        [showSubmitButton]="false"
        [showClearButton]="true"
        (onClearEvent)="periodicalService.onSearch('')"
        (search)="periodicalService.onSearch($event)"
        [inputTerm]="periodicalService.searchTerm"
        [showHistorySuggestions]="true"
        (suggestionSelected)="periodicalService.onSuggestionSelected($event)">
      </app-autocomplete>

      <p class="results-count" *ngIf="periodicalService.totalCount > 0">
        {{ 'results' | translate }}: {{ periodicalService.totalCount | number }}
      </p>

      <hr aria-hidden="true">

      <ng-container
        *ngFor="let facetKey of getFacetKeys"
      >
        <app-filter-category
          [label]="facetKey"
          [facetKey]="facetKey"
          [items]="(facets$ | async)?.[facetKey] || []"
          [selected]="selectedFilters"
          [loading]="(periodicalService.facetsLoading$ | async) || false"
          [operators]="(filterService.getFiltersWithOperators() | async) || {}"
          [showShowMoreButton]="true"
          [type]="getElementTypeByFacetKey(facetKey)"
          (toggle)="onToggleFacet($event)">

          <ng-container *ngIf="facetKey === customDefinedFacetsEnum.accessibility">

            <div class="show-licenses--header" [class.expanded]="expandLicenses" (click)="toggleLicenses()">
              {{ expandLicenses ? ('hide-licenses-label' | translate) : ('show-licenses-label' | translate) }} <i class="icon-arrow-up-1"></i>
            </div>

            <app-filter-category
              *ngIf="expandLicenses"
              [facetKey]="facetKeysEnum.license"
              [items]="(facets$ | async)?.[facetKeysEnum.license] || []"
              [selected]="selectedFilters"
              [loading]="(periodicalService.facetsLoading$ | async) || false"
              [operators]="(filterService.getFiltersWithOperators() | async) || {}"
              [showShowMoreButton]="false"
              [showBottomBorder]="false"
              [showToggleExpand]="false"
              (toggle)="onToggleFacet($event)">
            </app-filter-category>

          </ng-container>

        </app-filter-category>

      </ng-container>

      <!-- Year Range Filter -->
      <app-filter-category
        [label]="customDefinedFacetsEnum.yearRange"
        [facetKey]="customDefinedFacetsEnum.yearRange"
        [showToggleExpand]="true"
        [items]="[]"
        [selected]="selectedFilters"
        [loading]="(periodicalService.facetsLoading$ | async) || false"
        [type]="getElementTypeByFacetKey(customDefinedFacetsEnum.yearRange)"
        [yearRangeMin]="periodicalYearMin"
        [yearRangeMax]="periodicalYearMax"
        [yearRangeFrom]="periodicalYearFrom"
        [yearRangeTo]="periodicalYearTo"
        (rangeChange)="onYearRangeChange($event)"
        (rangeSubmit)="submitYearRange()"
      >
        <button
          class="outlined submit-year-range-btn w-100"
          [class.disabled]="!hasYearRangeChanged"
          [disabled]="!hasYearRangeChanged"
          (click)="submitYearRange()">
          {{ 'submit' | translate }}
        </button>
      </app-filter-category>

      <!-- Date Range Filter -->
      <app-filter-category
        [label]="customDefinedFacetsEnum.dateRange"
        [facetKey]="customDefinedFacetsEnum.dateRange"
        [showToggleExpand]="true"
        [items]="[]"
        [selected]="selectedFilters"
        [loading]="(periodicalService.facetsLoading$ | async) || false"
        [type]="getElementTypeByFacetKey(customDefinedFacetsEnum.dateRange)"
        [dateFrom]="dateFrom"
        [dateTo]="dateTo"
        [dateOffset]="dateOffset"
        [datePickerDefault]="periodicalDefaultDate"
        [datePickerMin]="periodicalService.dateFilterBounds().min"
        [datePickerMax]="periodicalService.dateFilterBounds().max"
        (datePickerChange)="onDateRangeChange($event)"
      >
        <button
          class="outlined submit-year-range-btn w-100"
          [class.disabled]="!hasDateRangeChanged"
          [disabled]="!hasDateRangeChanged"
          (click)="submitDateRange()">
          {{ 'submit' | translate }}
        </button>
      </app-filter-category>

    </div>
  `
})
export class PeriodicalFiltersComponent extends BaseFiltersComponent {
  public periodicalService = inject(PeriodicalService);

  facetKeys = [];
  customDefinedFacetsKeys = [customDefinedFacetsEnum.accessibility];

  protected readonly customDefinedFacetsEnum = customDefinedFacetsEnum;
  protected readonly facetKeysEnum = facetKeysEnum;

  // Year range slider bounds follow the whole periodical's publication span -
  // inside a volume too, so a range beyond the volume can be chosen (#50; it
  // then leads to the years level). Global defaults until metadata loads.
  get periodicalYearMin(): number {
    return this.periodicalService.periodicalYearSpan().start ?? this.defaultYearRangeFrom;
  }

  get periodicalYearMax(): number {
    return this.periodicalService.periodicalYearSpan().end ?? this.currentYear;
  }

  /**
   * Date picker opens on the first date that actually exists in the current
   * volume (its first issue) or periodical (1.1. of its first year) instead of today.
   */
  get periodicalDefaultDate(): Date | null {
    return this.periodicalService.dateFilterDefault();
  }

  // Clamped to the slider bounds (the periodical's span) so a hand-edited URL
  // can't push the year range outside the periodical.
  // Without a year filter the range shows the opened document's own years: the
  // volume's year inside a volume, the whole span on the years level.
  get periodicalYearFrom(): number {
    return this.clampYear(this.customSearchService.getYearFrom() ?? this.documentYear('dateRangeStartYear') ?? this.periodicalYearMin);
  }

  get periodicalYearTo(): number {
    return this.clampYear(this.customSearchService.getYearTo() ?? this.documentYear('dateRangeEndYear') ?? this.periodicalYearMax);
  }

  // The applied year range here is the periodical's (clamped) span, not the
  // global default. BaseFiltersComponent compares slider output against these
  // to decide whether "Submit" is enabled; the slider echoes its inputs back
  // (rangeChange on init / input change, during change detection), so
  // comparing against the global default flipped hasYearRangeChanged mid-check
  // (NG0100) and left Submit enabled although nothing was changed.
  override get yearRangeFrom(): number {
    return this.periodicalYearFrom;
  }

  override get yearRangeTo(): number {
    return this.periodicalYearTo;
  }

  private documentYear(field: 'dateRangeStartYear' | 'dateRangeEndYear'): number | null {
    const meta = this.periodicalService.metadata;
    const year = Number(meta?.[field] ?? meta?.dateRangeStartYear);
    return Number.isFinite(year) && year > 0 ? year : null;
  }

  private clampYear(year: number): number {
    return Math.min(Math.max(year, this.periodicalYearMin), this.periodicalYearMax);
  }

  getElementTypeByFacetKey(facetKey: string): FacetElementType {
    const facet = getCustomDefinedFacets().find(f => f.facetKey === facetKey);
    return facet?.type || FacetElementType.checkbox;
  }

  get getFacetKeys(): string[] {
    // we are showing licenses under accessibility facet so we need to return all facet keys except 'licenses.facet'
    return [...this.customDefinedFacetsKeys, ...this.facetKeys].filter(key => key !== facetKeysEnum.license);
  }
}
