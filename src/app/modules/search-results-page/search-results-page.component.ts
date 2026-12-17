import { Component, inject, OnInit, OnDestroy, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { SearchService } from '../../shared/services/search.service';
import { AdvancedSearchService } from '../../shared/services/advanced-search.service';
import { AppResultsViewType } from '../settings/settings.model';
import { SettingsService } from '../settings/settings.service';
import { SolrSortDirections, SolrSortFields } from '../../core/solr/solr-helpers';
import { AdminModeService } from '../../shared/services/admin-mode.service';
import { combineLatest, Observable, Subscription } from 'rxjs';
import { map, filter, take } from 'rxjs/operators';
import { SearchDocument } from '../models/search-document';
import { MapSearchService } from '../../shared/services/map-search.service';
import { isMapTab } from './const/map-utils';
import { ScrollPositionService } from '../../shared/services/scroll-position.service';
import { BreakpointService } from '../../shared/services/breakpoint.service';
import { ExportService } from '../../shared/services/export.service';
import { CustomSearchService } from '../../shared/services/custom-search.service';
import { customDefinedFacetsEnum } from './const/facets';

@Component({
  selector: 'app-search-results-page',
  standalone: false,
  templateUrl: './search-results-page.component.html',
  styleUrl: './search-results-page.component.scss'
})
export class SearchResultsPageComponent implements OnInit, OnDestroy {

  viewOptions = [
    { value: AppResultsViewType.grid, icon: 'icon-row-horizontal', ariaLabel: 'view-grid--arialabel' },
    { value: AppResultsViewType.list, icon: 'icon-table', ariaLabel: 'view-list--arialabel' },
  ];

  /** Phones: grid / list / map in one switch, in place of the bottom nav bar. */
  mobileViewOptions = [
    ...this.viewOptions,
    { value: AppResultsViewType.map, icon: 'icon-location', ariaLabel: 'tab-maps' },
  ];

  view = signal<AppResultsViewType>(AppResultsViewType.grid);
  showSectionHeaders = signal<boolean>(true);
  exportRecord = signal<SearchDocument | null>(null);
  showSelectedTags$!: Observable<boolean>;
  noResults$!: Observable<boolean>;

  protected readonly ViewOptions = AppResultsViewType;

  public searchService = inject(SearchService);
  public mapSearchService = inject(MapSearchService);
  public advancedSearchService = inject(AdvancedSearchService);
  public settingsService = inject(SettingsService);
  public adminModeService = inject(AdminModeService);
  private scrollPositionService = inject(ScrollPositionService);
  private exportService = inject(ExportService);
  private customSearchService = inject(CustomSearchService);
  public breakpointService = inject(BreakpointService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  private subscriptions: Subscription[] = [];

  ngOnInit(): void {

    this.searchService.initialize();

    // Reactive on the unified total and the page-hits request: pages load in a
    // follow-up request after titles, so a query matching only pages (fulltext)
    // must not leave the sidebar dimmed once those page hits arrive.
    this.noResults$ = combineLatest([
      this.searchService.loading$,
      this.searchService.pageResultsLoading$,
      this.searchService.totalCount$,
      this.searchService.selectedTags
    ]).pipe(
      map(([loading, pagesLoading, totalCount, tags]) => {
        if (this.view() === AppResultsViewType.map) return false;
        if (loading || pagesLoading || totalCount > 0) return false;
        // Only dim sidebar when there are no active facet filters
        // (i.e. the only tags are the search query itself)
        const hasActiveFilters = tags.some(t => !t.startsWith('search:'));
        return !hasActiveFilters;
      })
    );

    this.showSelectedTags$ = combineLatest([
      this.searchService.selectedTags,
      this.searchService.loading$,
    ]).pipe(
      map(([tags, loading]) => {
        if (tags.length === 0) return false;
        const onlyTextFilter = tags.every(t => t.startsWith('search:'));
        if (!loading && this.searchService.totalCount === 0 && onlyTextFilter) return false;
        return true;
      })
    );

    // Tab (all/map) is driven by the `tab` URL param. Inner view (grid/list)
    // for the All tab is driven by `viewType` URL param, falling back to settings.
    // The map tab is never persisted to settings — a fresh search always lands on All.
    const urlParams = new URLSearchParams(window.location.search);
    const initialParams = Object.fromEntries(urlParams.entries());

    if (isMapTab(initialParams)) {
      this.view.set(AppResultsViewType.map);
    } else {
      const layout = urlParams.get('viewType') as AppResultsViewType;
      if (layout && layout !== AppResultsViewType.map && Object.values(AppResultsViewType).includes(layout)) {
        this.view.set(layout);
        this.settingsService.settings.searchResultsView = layout;
      } else {
        const stored = this.settingsService.settings.searchResultsView;
        const validStored = stored && stored !== AppResultsViewType.map ? stored : AppResultsViewType.grid;
        this.view.set(validStored);
      }
    }

    // React to settings changes (e.g., when user changes view mode in settings dialog)
    this.subscriptions.push(
      this.settingsService.settings$.subscribe(settings => {
        // Only update if no URL override is present and we're not on the map tab
        const currentParams = Object.fromEntries(new URLSearchParams(window.location.search).entries());
        if (!isMapTab(currentParams) && !currentParams['viewType']
          && settings.searchResultsView && settings.searchResultsView !== AppResultsViewType.map) {
          this.view.set(settings.searchResultsView);
        }
      })
    )

    // Set up admin selection service to track current page items
    this.subscriptions.push(
      combineLatest([
        this.searchService.nonPageResults$,
        this.searchService.articleResults$,
        this.searchService.pageResults$,
        this.searchService.attachmentResults$
      ]).pipe(
        map(([nonPageResults, articleResults, pageResults, attachmentResults]) => {
          const allResults: SearchDocument[] = [];
          if (nonPageResults) allResults.push(...nonPageResults);
          if (articleResults) allResults.push(...articleResults);
          if (pageResults) allResults.push(...pageResults);
          if (attachmentResults) allResults.push(...attachmentResults);
          return allResults;
        })
      ).subscribe(allCurrentItems => {
        this.adminModeService.updateCurrentPageItems(allCurrentItems);
      })
    );

    this.subscriptions.push(
      combineLatest([
        this.searchService.nonPageResults$,
        this.searchService.articleResults$,
        this.searchService.pageResults$,
        this.searchService.attachmentResults$
      ]).pipe(
        map(([a, b, c, d]) => {
          let count = 0;
          if (a && a.length) count++;
          if (b && b.length) count++;
          if (c && c.length) count++;
          if (d && d.length) count++;
          return count > 1;
        })
      ).subscribe(show => this.showSectionHeaders.set(show))
    );

    // Notify scroll service when content has finished loading
    this.subscriptions.push(
      this.searchService.loading$.pipe(
        filter(loading => loading === false)
      ).subscribe(() => {
        this.scrollPositionService.notifyContentLoaded();
      })
    );

    const combinedResults$ = combineLatest([
      this.searchService.loading$,
      this.searchService.nonPageResults$,
      this.searchService.articleResults$,
      this.searchService.pageResults$,
      this.searchService.attachmentResults$,
    ]).pipe(
      filter(([loading]) => loading === false),
      map(([, nonPage, articles, pages, attachments]) => [
        ...(nonPage || []),
        ...(articles || []),
        ...(pages || []),
        ...(attachments || []),
      ])
    );

    const sub = this.exportService.rehydrateExportPanel(
      this.route,
      combinedResults$,
      doc => this.exportRecord.set(doc)
    );
    if (sub) this.subscriptions.push(sub);
  }

  onExportRecordChange(record: SearchDocument | null): void {
    this.exportRecord.set(record);
    this.exportService.writeExportPidToUrl(this.route, record?.pid ?? null);
  }

  ngOnDestroy(): void {
    this.subscriptions.forEach(sub => sub.unsubscribe());
    this.searchService.cleanup();
  }

  onTabChanged(tab: string): void {
    if (tab === 'map') {
      this.setView(AppResultsViewType.map);
    } else {
      const prevView = this.settingsService.settings.searchResultsView;
      const validView = prevView && prevView !== AppResultsViewType.map ? prevView : AppResultsViewType.grid;
      this.setView(validView);
    }
  }

  setView(view: AppResultsViewType) {
    this.view.set(view);
    const currentParams = this.route.snapshot.queryParams;

    const wasMapMode = isMapTab(currentParams);
    // Each tab keeps its own sort (#211): remember the one of the tab being
    // left and restore the one of the tab being entered (or its default). It
    // goes into the tab's own navigation below — a separate changeSortBy()
    // navigation would be cancelled by it and the old sort would stay in the URL.
    const leaving = wasMapMode ? 'map' : 'all';
    const entering = view === AppResultsViewType.map ? 'map' : 'all';
    let sortParams = {};
    if (leaving !== entering) {
      this.searchService.rememberTabSort(leaving);
      const { sortBy, sortDirection } = this.searchService.sortForTab(entering, currentParams['query'] ?? '');
      this.searchService.setSort(sortBy, sortDirection);
      sortParams = { sortBy, sortDirection };
    }

    if (view === AppResultsViewType.map) {
      // Map tab: set tab=map; remove viewType; coords written by MapBrowseComponent.
      // The map tab has no "where to search" toggle, so a choice like "Samostatné
      // strany" would linger as a hidden page filter. Drop it in the same navigation.
      const customSearch = this.customSearchService.dropFacetFilters(customDefinedFacetsEnum.whereToSearchModel);
      this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { tab: 'map', viewType: null, ...sortParams, ...(customSearch !== undefined ? { customSearch } : {}) },
        queryParamsHandling: 'merge',
        replaceUrl: true
      });
    } else {
      // All tab: clear tab + map coords so the URL no longer encodes map state
      this.router.navigate([], {
        relativeTo: this.route,
        queryParams: {
          tab: null,
          north: null, south: null, east: null, west: null,
          viewType: view,
          ...sortParams
        },
        queryParamsHandling: 'merge',
        replaceUrl: true
      }).then(() => {
        if (wasMapMode) {
          const cleanParams = { ...this.route.snapshot.queryParams };
          this.searchService.dispatchSearch(cleanParams);
        }
      });
    }
    // Only persist grid/list — map is a transient tab tied to the URL, not a default view.
    if (view !== AppResultsViewType.map) {
      this.settingsService.settings.searchResultsView = view;
      this.settingsService.saveToStorage(this.settingsService.settings);
    }
  }

  onSortChange(event: { value: SolrSortFields; direction: SolrSortDirections }) {
    this.searchService.changeSortBy(event.value, event.direction);
  }

  toggleAdminMode(): void {
    this.adminModeService.toggle();
  }

  downloadCsv(): void {
    this.searchService.results$.pipe(take(1)).subscribe(results => {
      this.exportService.downloadSearchResultsCsv(results);
    });
  }
}
