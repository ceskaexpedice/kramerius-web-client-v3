import {Component, inject, OnInit} from '@angular/core';
import {MatDialog, MatDialogRef} from '@angular/material/dialog';
import {SearchHelpDialogComponent} from '../search-help-dialog/search-help-dialog.component';
import {TranslatePipe} from '@ngx-translate/core';
import {NgForOf, NgIf} from '@angular/common';
import {SelectedTagsComponent} from '../../components/selected-tags/selected-tags.component';
import {SearchService} from '../../services/search.service';
import {AdvancedSearchService} from '../../services/advanced-search.service';
import {
  AdvancedSearchFilterGroupComponent,
} from './components/advanced-search-filter-group/advanced-search-filter-group.component';
import {MatNativeDateModule} from '@angular/material/core';
import {CdkScrollable} from '@angular/cdk/scrolling';

@Component({
  selector: 'app-advanced-search-dialog',
  imports: [
    TranslatePipe,
    SelectedTagsComponent,
    NgIf,
    AdvancedSearchFilterGroupComponent,
    NgForOf,
    MatNativeDateModule,
    CdkScrollable,
  ],
  templateUrl: './advanced-search-dialog.component.html',
  styleUrl: './advanced-search-dialog.component.scss'
})
export class AdvancedSearchDialogComponent implements OnInit {

  private dialogRef = inject(MatDialogRef<AdvancedSearchDialogComponent>);
  public searchService = inject(SearchService);
  public advancedSearchService = inject(AdvancedSearchService);
  private dialog = inject(MatDialog);

  ngOnInit(): void {
    this.advancedSearchService.initializeFromRoute();
  }

  removePendingTag(tag: string) {
    const filters = this.advancedSearchService.getFilters().filter(f => f !== tag);
    this.advancedSearchService.setPendingFilters(filters);
  }

  clearPendingOperator(facet: string) {
    const ops = { ...this.advancedSearchService.getOperators() };
    delete ops[facet];
    this.advancedSearchService.setPendingOperators(ops);
  }

  clearAllPending() {
    this.advancedSearchService.clear();
  }

  submit() {
    this.searchService.resetPage();

    this.advancedSearchService.onSubmitAdvancedSearch();

    this.dialogRef.close('submit');
  }

  deleteAll() {
    this.clearAllPending();
  }

  openSearchHelp() {
    this.dialog.open(SearchHelpDialogComponent, {
      autoFocus: false,
      panelClass: 'simple-dialog-panel',
      ariaLabelledBy: 'search-help-dialog-title',
    });
  }

  close() {
    this.dialogRef.close();
  }

}
