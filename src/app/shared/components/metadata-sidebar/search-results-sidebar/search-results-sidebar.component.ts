import { Component, inject, OnDestroy, OnInit, Input, Output, EventEmitter } from '@angular/core';
import { CommonModule } from '@angular/common';
import { SearchService } from '../../../services/search.service';
import { DetailViewStateService } from '../../../services/detail-view-state.service';
import { RecordHandlerService } from '../../../services/record-handler.service';
import { SearchDocument } from '../../../../modules/models/search-document';
import { Observable, Subscription, combineLatest, of } from 'rxjs';
import { map } from 'rxjs/operators';
import { PaginatorComponent } from '../../paginator/paginator.component';
import { TranslatePipe } from '@ngx-translate/core';
import { RecordItemComponent } from '../../record-item/record-item.component';
import { RecordItem, searchDocumentToRecordItem } from '../../record-item/record-item.model';
import { Metadata } from '../../../models/metadata.model';
import {PaginatorInfoComponent} from '../../paginator-info/paginator-info.component';
import {AppResultsViewType} from '../../../../modules/settings/settings.model';
import { CdkTooltipDirective } from '../../../directives/cdk-tooltip/cdk-tooltip.directive';

@Component({
    selector: 'app-search-results-sidebar',
    standalone: true,
  imports: [CdkTooltipDirective, 
    CommonModule,
    PaginatorComponent,
    TranslatePipe,
    RecordItemComponent,
    PaginatorInfoComponent,
  ],
    templateUrl: './search-results-sidebar.component.html',
    styleUrls: ['./search-results-sidebar.component.scss']
})
export class SearchResultsSidebarComponent implements OnInit, OnDestroy {
    public searchService = inject(SearchService);
    public detailState = inject(DetailViewStateService);
    public recordHandler = inject(RecordHandlerService);

    @Input() currentDocument: SearchDocument | Metadata | null = null;

    // Optional override for map mode: pass external results/loading/count streams
    @Input() externalResults$?: Observable<SearchDocument[]>;
    @Input() externalLoading$?: Observable<boolean>;
    @Input() externalTotalCount$?: Observable<number>;
    @Input() externalPage?: number;
    @Input() externalPageSize?: number;

    @Output() itemHover = new EventEmitter<SearchDocument>();
    @Output() itemLeave = new EventEmitter<void>();
    @Output() pageChange = new EventEmitter<number>();
    @Output() pageSizeChange = new EventEmitter<number>();

    // Combined results from all categories
    results: SearchDocument[] = [];

    // Resolved observables (either external or from searchService)
    resolvedLoading$!: Observable<boolean>;
    resolvedTotalCount$!: Observable<number>;

    private subscriptions: Subscription[] = [];
    private pendingNavigation: 'prev' | 'next' | null = null;

    get resolvedPage(): number {
        return this.externalPage ?? this.searchService.page;
    }

    get resolvedPageSize(): number {
        return this.externalPageSize ?? this.searchService.pageSize;
    }

    get resolvedTotalCount(): number {
        return this.searchService.totalCount;
    }

    ngOnInit() {
        this.resolvedLoading$ = this.externalLoading$ ?? this.searchService.loading$;
        this.resolvedTotalCount$ = this.externalTotalCount$ ?? of(this.searchService.totalCount);

        const results$ = this.externalResults$ ?? combineLatest([
            this.searchService.nonPageResults$,
            this.searchService.articleResults$,
            this.searchService.pageResults$,
            this.searchService.attachmentResults$
        ]).pipe(
            map(([nonPage, article, page, attachment]) => {
                const allDocs: SearchDocument[] = [];
                if (nonPage) allDocs.push(...nonPage);
                if (article) allDocs.push(...article);
                if (page) allDocs.push(...page);
                if (attachment) allDocs.push(...attachment);
                return allDocs;
            })
        );

        this.subscriptions.push(
            results$.subscribe(docs => {
                this.results = docs;

                // Handle pending cross-page navigation
                if (this.pendingNavigation && this.results.length > 0) {
                    if (this.pendingNavigation === 'next') {
                        this.navigateToItem(this.results[0]);
                    } else if (this.pendingNavigation === 'prev') {
                        this.navigateToItem(this.results[this.results.length - 1]);
                    }
                    this.pendingNavigation = null;
                }
            })
        );
    }

    onPreviousResult(event: MouseEvent) {
        const currentIndex = this.getCurrentItemIndex();
        if (currentIndex === -1) return;

        if (currentIndex > 0) {
            this.navigateToItem(this.results[currentIndex - 1], event);
        } else {
            // Load previous page
            const currentPage = this.searchService.page;
            if (currentPage > 1) {
                this.pendingNavigation = 'prev';
                this.searchService.goToPageLocal(currentPage - 1);
            }
        }
    }

    onNextResult(event: MouseEvent) {
        const currentIndex = this.getCurrentItemIndex();
        if (currentIndex === -1) return;

        if (currentIndex < this.results.length - 1) {
            this.navigateToItem(this.results[currentIndex + 1], event);
        } else {
            // Load next page
            const currentPage = this.searchService.page;
            // We don't know total pages easily here without calculation, but searchService.totalCount is available
            const totalPages = Math.ceil((this.searchService.totalCount || 0) / this.searchService.pageSize);

            if (currentPage < totalPages) {
                this.pendingNavigation = 'next';
                this.searchService.goToPageLocal(currentPage + 1);
            }
        }
    }

    public getCurrentItemIndex(): number {
        const currentDoc = this.currentDocument || this.detailState.document();
        // SearchDocument uses 'pid', Metadata uses 'uuid'
        const currentPid = (currentDoc as any)?.pid || (currentDoc as any)?.uuid;
        if (!currentPid) return -1;
        const index = this.results.findIndex(r => r.pid === currentPid);
        if (index !== -1) return index;

        // The current document may be a descendant of a search result (e.g. a volume or issue
        // opened from a periodical found in search) — anchor navigation to its nearest ancestor in results.
        for (const ancestorPid of this.getAncestorPids(currentDoc)) {
            const ancestorIndex = this.results.findIndex(r => r.pid === ancestorPid);
            if (ancestorIndex !== -1) return ancestorIndex;
        }
        return -1;
    }

    // Ancestor pids ordered from the nearest parent up to the root
    private getAncestorPids(doc: SearchDocument | Metadata | null | undefined): string[] {
        const ownPidPath: string = (doc as any)?.ownPidPath || '';
        const pids = ownPidPath ? ownPidPath.split('/').slice(0, -1).reverse() : [];
        const ownParentPid: string | undefined = (doc as any)?.ownParentPid;
        const rootPid: string | undefined = (doc as any)?.rootPid;
        if (ownParentPid && !pids.includes(ownParentPid)) pids.unshift(ownParentPid);
        if (rootPid && !pids.includes(rootPid)) pids.push(rootPid);
        return pids;
    }

    private navigateToItem(item: SearchDocument, event: MouseEvent | null = null) {
        let url = '';
        const pid = item.pid;
        const model = item.model;
        const ownParentPid = item.ownParentPid;
        const ownParentModel = item.ownParentModel;

        url = this.recordHandler.getHandleDocumentUrlByModelAndPid(model as any, pid, ownParentPid, ownParentModel ?? null, item.fulltext ?? null);

        if (url) {
            const navEvent = event || {
                ctrlKey: false,
                metaKey: false,
                shiftKey: false,
                button: 0,
                preventDefault: () => { }
            } as any;

            this.recordHandler.onNavigate(navEvent, url);
        }
    }

    onPageChange(page: number) {
        if (this.externalResults$) {
            this.pageChange.emit(page);
        } else {
            this.searchService.goToPageLocal(page);
        }
    }

    onPageSizeChange(size: number) {
        if (this.externalResults$) {
            this.pageSizeChange.emit(size);
        } else {
            this.searchService.changePageSizeLocal(size);
        }
    }

    ngOnDestroy() {
        this.subscriptions.forEach(sub => sub.unsubscribe());
    }

    toRecordItem(doc: SearchDocument): RecordItem {
        return searchDocumentToRecordItem(doc);
    }

  protected readonly ViewOptions = AppResultsViewType;
}
