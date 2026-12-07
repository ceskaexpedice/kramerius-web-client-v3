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
