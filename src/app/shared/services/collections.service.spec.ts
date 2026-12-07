import { signal } from '@angular/core';
import { CollectionsService } from './collections.service';

/**
 * Paging of dispatchCollectionsSearch. The real service has a heavy constructor,
 * so we build a bare instance via Object.create and stub only what it touches.
 */
describe('CollectionsService.dispatchCollectionsSearch paging', () => {
  function makeService(storedPage: number) {
    const service = Object.create(CollectionsService.prototype) as any;
    const dispatched: any[] = [];
    const sig = <T>(v: T) => signal<T>(v);
    service.uuid = 'uuid:collection';
    service._page = sig(storedPage);
    service._pageReset = sig(false);
    service._pageSize = sig(60);
    service._sortBy = sig('created_at');
    service._sortDirection = sig('desc');
    service._searchTerm = sig('');
    service._submittedTerm = sig('');
    service.POSSIBLE_FILTERS = [];
    service.configService = { isCdk: () => false };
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
    Object.defineProperty(service, 'hasSubmittedQuery', { value: () => false, configurable: true });
    Object.defineProperty(service, 'filtersContainDate', { value: () => false, configurable: true });
    Object.defineProperty(service, 'hasFulltextFilter', { value: () => false, configurable: true });
    return { service, dispatched };
  }

  const searchAction = (dispatched: any[]) => dispatched.find(a => 'pageCount' in a);

  it('opens a collection without ?page on the first page, whatever page was open before', () => {
    const { service, dispatched } = makeService(4);
    service.dispatchCollectionsSearch({ sortBy: 'created_at', sortDirection: 'desc' });
    expect(searchAction(dispatched).page).toBe(0);
    expect(service.page).toBe(1);
  });

  it('keeps the page the URL asks for', () => {
    const { service, dispatched } = makeService(1);
    service.dispatchCollectionsSearch({ page: '3', pageSize: '60', sortBy: 'created_at' });
    expect(searchAction(dispatched).page).toBe(120);
  });
});
