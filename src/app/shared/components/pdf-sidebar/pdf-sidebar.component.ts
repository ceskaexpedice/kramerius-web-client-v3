import {Component, inject, OnDestroy} from '@angular/core';
import {PdfService} from '../../services/pdf.service';
import {SearchDebounceService} from '../../services/search-debounce.service';
import {PdfContentTreeComponent} from '../pdf-content-tree/pdf-content-tree.component';
import {InputComponent} from '../input/input.component';
import { SheetCloseButtonComponent } from '../sheet-close-button/sheet-close-button.component';
import {PageNavigatorComponent} from '../page-navigator/page-navigator.component';
import {TranslatePipe} from '@ngx-translate/core';
import {AsyncPipe} from '@angular/common';
import { FindState } from '../../models/pdf-find-state';
import {SearchNavigationComponent} from '../search-navigation/search-navigation.component';

@Component({
  selector: 'app-pdf-sidebar',
  imports: [
    PdfContentTreeComponent,
    InputComponent,
    SheetCloseButtonComponent,
    PageNavigatorComponent,
    TranslatePipe,
    AsyncPipe,
    SearchNavigationComponent
  ],
  templateUrl: './pdf-sidebar.component.html',
  styleUrl: './pdf-sidebar.component.scss'
})
export class PdfSidebarComponent implements OnDestroy {
  public pdfService = inject(PdfService);
  private searchDebounceService = inject(SearchDebounceService);

  goToNext(): void {
    const currentPage = this.pdfService.getCurrentPage();
    const totalPages = this.pdfService.getTotalPages();
    if (currentPage < totalPages) {
      this.pdfService.navigateToPage(currentPage + (this.pdfService.pdfProperties.bookMode ? 2 : 1));
    }
  }

  goToPrevious(): void {
    const currentPage = this.pdfService.getCurrentPage();
    if (currentPage > 1) {
      this.pdfService.navigateToPage(currentPage - (this.pdfService.pdfProperties.bookMode ? 2 : 1));
    }
  }

  /** The page navigator emits a 0-based index; PDF pages are numbered from 1. */
  goToPageIndex(index: number): void {
    this.pdfService.navigateToPage(index + 1);
  }

  onSearchChange(query: string | number): void {
    const searchQuery = typeof query === 'string' ? query : query.toString();
    this.pdfService.setSearchQuery(searchQuery);

    // Use centralized debounce service instead of manual timeout
    this.searchDebounceService.debounce('pdf-search', () => {
      this.pdfService.find();
    });
  }

  findNextMatch(): void {
    this.pdfService.findNext();
  }

  findPreviousMatch(): void {
    this.pdfService.findPrevious();
  }

  ngOnDestroy(): void {
    this.searchDebounceService.cancel('pdf-search');
  }

  protected readonly FindState = FindState;
}
