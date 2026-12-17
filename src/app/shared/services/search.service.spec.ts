import { signal } from '@angular/core';
import { SearchService } from './search.service';

/**
 * Paging of dispatchSearch. The real service has a heavy constructor, so we build
 * a bare instance via Object.create and stub only the members dispatchSearch touches.
 */
describe('SearchService.dispatchSearch paging', () => {
  function makeService(storedPage: number) {
    const service = Object.create(SearchService.prototype) as any;
    const dispatched: any[] = [];
    const sig = <T>(v: T) => signal<T>(v);
    service._page = sig(storedPage);
    service._pageReset = sig(false);
    service._pageSize = sig(60);
    service._sortBy = sig('relevance');
    service._sortDirection = sig('desc');
    service._searchTerm = sig('');
    service._submittedTerm = sig('');
    service._groupedOverride = sig<boolean | null>(null);
    service.settingsService = { settings: { displayConfig: { defaultGroupResults: false } } };
    service.queryParamsService = { getFilters: () => [], getOperators: () => ({}) };
    service.customSearchService = {
      getSolrFqFilters: () => [],
      isAvailabilityFilterActive: () => false,
      getUserAvailableLicenses: () => [],
    };
    service.advancedSearchService = { getAdvancedParams: () => ({ advancedQuery: '', advancedQueryMainOperator: '' }) };
    service.userService = { licenses: [] };
    service.captureFacetRequest = () => {};
    service.store = { dispatch: (action: any) => dispatched.push(action) };
    Object.defineProperty(service, 'hasSubmittedQuery', { value: () => true, configurable: true });
    Object.defineProperty(service, 'filtersContainDate', { value: () => false, configurable: true });
    Object.defineProperty(service, 'hasFulltextFilter', { value: () => false, configurable: true });
    return { service, dispatched };
  }

  const searchAction = (dispatched: any[]) => dispatched.find(a => a.type.includes('Search') && 'pageCount' in a);

  it('starts a search without ?page on the first page, whatever page was open before', () => {
    const { service, dispatched } = makeService(3);
    service.dispatchSearch({ query: 'praha' });
    expect(searchAction(dispatched).page).toBe(0);
    expect(service.page).toBe(1);
  });

  it('keeps the page the URL asks for', () => {
    const { service, dispatched } = makeService(1);
    service.dispatchSearch({ query: 'praha', page: '2', pageSize: '60' });
    expect(searchAction(dispatched).page).toBe(60);
  });
});

/** Each results tab keeps its own sort (#211). */
describe('SearchService tab sorts', () => {
  function makeService(sortBy: string, sortDirection: string) {
    const service = Object.create(SearchService.prototype) as any;
    service._sortBy = signal(sortBy);
    service._sortDirection = signal(sortDirection);
    service.tabSorts = new Map();
    return service;
  }

  it('defaults the map to relevance and the All tab to relevance or newest by query', () => {
    const service = makeService('title.sort', 'asc');
    expect(service.sortForTab('map', '')).toEqual({ sortBy: 'score', sortDirection: 'desc' });
    expect(service.sortForTab('all', 'praha')).toEqual({ sortBy: 'score', sortDirection: 'desc' });
    expect(service.sortForTab('all', '')).toEqual({ sortBy: 'created', sortDirection: 'desc' });
  });

  it('restores the sort each tab was left with, independently', () => {
    const service = makeService('title.sort', 'asc');
    service.rememberTabSort('all');
    service.setSort('date.max', 'desc');
    service.rememberTabSort('map');

    expect(service.sortForTab('all', '')).toEqual({ sortBy: 'title.sort', sortDirection: 'asc' });
    expect(service.sortForTab('map', '')).toEqual({ sortBy: 'date.max', sortDirection: 'desc' });
  });

  it('resets the direction with the field on a new default sort', () => {
    const service = makeService('title.sort', 'asc');
    service.setSortByToRelevance();
    expect(service.sortBy).toBe('score');
    expect(service.sortDirection).toBe('desc');
  });
});
