import { Component, effect, EventEmitter, inject, Input, OnChanges, Output, signal, SimpleChanges, untracked } from '@angular/core';
import { NgForOf, NgIf } from '@angular/common';
import { SelectComponent } from '../select/select.component';
import { TranslatePipe } from '@ngx-translate/core';
import { BreakpointService } from '../../services/breakpoint.service';
import { CdkTooltipDirective } from '../../directives/cdk-tooltip/cdk-tooltip.directive';

@Component({
  selector: 'app-paginator',
  imports: [CdkTooltipDirective, NgForOf, NgIf, SelectComponent, TranslatePipe],
  templateUrl: './paginator.component.html',
  styleUrl: './paginator.component.scss'
})
export class PaginatorComponent implements OnChanges {
  protected breakpointService = inject(BreakpointService);

  pages = signal<number[]>([]);

  constructor() {
    // The page window depends on the viewport (see generatePages), so rebuild
    // it when crossing the mobile breakpoint, not only on input changes.
    effect(() => {
      this.breakpointService.isMobile();
      untracked(() => this.generatePages());
    });
  }

  @Input() page = 1;
  @Input() totalCount = 0;
  @Input() pageSize = 25;
  @Input() pageSizeOptions = [25, 50, 100, 200, 500];
  @Input() showPageSizeOptions = true;
  @Input() showOnlyArrows = false;
  @Input() disabledPagination = false;
  @Input() disabledPageSize = false;
  @Input() showArrows = true;

  @Input() layout: 'normal' | 'compact' = 'normal';

  @Output() pageChange = new EventEmitter<number>();
  @Output() pageSizeChange = new EventEmitter<number>();

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['totalCount'] || changes['pageSize'] || changes['page'] || changes['layout']) {
      this.generatePages();
    }
  }

  private generatePages(): void {
    const totalPages = Math.max(1, Math.ceil(this.totalCount / this.pageSize));
    const pages: number[] = [];
    const last = totalPages;

    if (this.layout === 'compact') {
      pages.push(this.page);
      const next = this.page + 1;

      if (next < totalPages) {
        pages.push(next);
        if (next < totalPages - 1) {
          pages.push(-3); // Static Ellipsis
        }
      }

      if (this.page < totalPages) {
        pages.push(totalPages);
      }
    } else {
      // Normal Mode. Phones show only first / current / last (+ ellipses): with
      // the arrows that is at most 7 buttons, which fits a 360px screen; the
      // wider window (current +/- 1 and 3-page buffers) overflowed it.
      const narrow = this.breakpointService.isMobile();
      const delta = narrow ? 0 : 1; // Number of pages around current to show
      const left = this.page - delta;
      const right = this.page + delta;
      const range: number[] = [];
      const rangeWithDots: number[] = [];
      let l: number | undefined;

      for (let i = 1; i <= last; i++) {
        // Show: First, Last, Range (current +/- 1), or Start/End buffers (first 3 or last 3)
        if (
          i === 1 ||
          i === last ||
          (i >= left && i <= right) ||
          (!narrow && this.page < 3 && i <= 3) ||
          (!narrow && this.page > last - 2 && i >= last - 2)
        ) {
          range.push(i);
        }
      }

      for (const i of range) {
        if (l) {
          if (i - l === 2) {
            rangeWithDots.push(l + 1);
          } else if (i - l !== 1) {
            // Determine if it's left or right ellipsis based on position
            if (i < this.page) {
              rangeWithDots.push(-1); // Left Ellipsis
            } else {
              rangeWithDots.push(-2); // Right Ellipsis
            }
          }
        }
        rangeWithDots.push(i);
        l = i;
      }

      // Copy to pages
      pages.push(...rangeWithDots);
    }

    this.pages.set(pages);
  }

  jump(offset: number): void {
    const newPage = this.page + offset;
    this.goToPage(newPage);
  }



  goToPage(page: number): void {
    const totalPages = Math.ceil(this.totalCount / this.pageSize);
    const clampedPage = Math.max(1, Math.min(page, totalPages));
    if (clampedPage !== this.page) {
      this.page = clampedPage;
      this.pageChange.emit(clampedPage);
    }
  }

  changePageSize(newSize: number): void {
    if (newSize !== this.pageSize) {
      this.pageSize = newSize;
      this.pageSizeChange.emit(newSize);
      this.goToPage(1); // Reset to the first page
    }
  }

  lastPage(): number {
    return Math.ceil(this.totalCount / this.pageSize);
  }

}
