import { signal } from '@angular/core';
import { PeriodicalService } from './periodical.service';
import { ViewMode } from '../../modules/periodical/models/view-mode.enum';

/**
 * Focused test for handleDocument's view-mode decision. The real service has a
 * heavy constructor (eager store/router wiring), so we build a bare instance via
 * Object.create and stub only the members handleDocument touches.
 */
function makeService(overrides: {
  queryParams: Record<string, string>;
  submittedTerm: string;
  storedView: string;
}): { service: PeriodicalService; viewMode: ReturnType<typeof signal<ViewMode>> } {
  const service = Object.create(PeriodicalService.prototype) as any;
  const viewMode = signal<ViewMode>(ViewMode.Timeline);

  service.viewMode = viewMode;
  service.route = { snapshot: { queryParams: overrides.queryParams } };
  // hasSubmittedQuery is a getter on the prototype; override it on the instance.
  Object.defineProperty(service, 'hasSubmittedQuery', {
    value: () => overrides.submittedTerm.trim().length > 0,
    configurable: true,
  });
  service.setSelectedYear = () => {};
  service.setView = (view: string) => {
    // Mirror the real setView's relevant outcome: it can only produce
    // non-search view modes, so model it as switching to the years grid.
    viewMode.set(view === 'grid' ? ViewMode.GridYears : ViewMode.Timeline);
  };
  service.loadViewModeFromLocalStorage = () => overrides.storedView;

  return { service, viewMode };
}

describe('PeriodicalService.handleDocument view mode', () => {
  it('keeps SearchResults when a search query is active (not clobbered by stored view)', () => {
    const { service, viewMode } = makeService({
      queryParams: { query: 'chochola' },
      submittedTerm: 'chochola',
      storedView: 'grid',
    });

    service.handleDocument({ model: 'periodical' });

    expect(viewMode()).toBe(ViewMode.SearchResults);
  });

  it('keeps SearchResults when only the submitted term is set (query not yet in URL)', () => {
    const { service, viewMode } = makeService({
      queryParams: {},
      submittedTerm: 'chochola',
      storedView: 'grid',
    });

    service.handleDocument({ model: 'periodical' });

    expect(viewMode()).toBe(ViewMode.SearchResults);
  });

  it('restores the stored view when there is no search query', () => {
    const { service, viewMode } = makeService({
      queryParams: {},
      submittedTerm: '',
      storedView: 'grid',
    });

    service.handleDocument({ model: 'periodical' });

    expect(viewMode()).toBe(ViewMode.GridYears);
  });

  it('lists issue cards on the years level when a date filter is active', () => {
    const { service, viewMode } = makeService({
      queryParams: { dateFrom: '1897-12-01', dateTo: '1898-12-31' },
      submittedTerm: '',
      storedView: 'timeline',
    });

    service.handleDocument({ model: 'periodical' });

    expect(viewMode()).toBe(ViewMode.GridIssues);
  });

  it('keeps the years view for a year filter alone', () => {
    const { service, viewMode } = makeService({
      queryParams: { yearFrom: '1898', yearTo: '1900' },
      submittedTerm: '',
      storedView: 'grid',
    });

    service.handleDocument({ model: 'periodical' });

    expect(viewMode()).toBe(ViewMode.GridYears);
  });
});

/**
 * #219: the service outlives the periodical route, so a page number kept from a
 * periodical opened earlier must not be applied to a search that carries no
 * ?page - it asked Solr for rows past the end and showed "nothing found".
 */
describe('PeriodicalService.dispatchPeriodicalSearch paging', () => {
  function makeSearchService(storedPage: number) {
    const service = Object.create(PeriodicalService.prototype) as any;
    const dispatched: any[] = [];
    const sig = <T>(v: T) => signal<T>(v);
    service.uuid = 'uuid:periodical';
    service._page = sig(storedPage);
    service._pageReset = sig(false);
    service._pageSize = sig(60);
    service._sortBy = sig('date.min');
    service._sortDirection = sig('asc');
    service._searchTerm = sig('');
    service._submittedTerm = sig('');
    service.viewMode = sig(ViewMode.Timeline);
    service.metadataSignal = sig({ uuid: 'uuid:periodical' });
    service.POSSIBLE_FILTERS = [];
    service.configService = { isCdk: () => false };
    service.queryParamsService = { getFilters: () => [] };
    service.customSearchService = { getSolrFqFilters: () => [] };
    service.store = { dispatch: (action: any) => dispatched.push(action) };
    Object.defineProperty(service, 'hasSubmittedQuery', { value: () => true, configurable: true });
    Object.defineProperty(service, 'filtersContainDate', { value: () => false, configurable: true });
    return { service, dispatched };
  }

  const searchAction = (dispatched: any[]) =>
    dispatched.find(a => a.type === '[Periodical Search] Load Periodical Search Results');

  it('starts a search without ?page on the first page, whatever page was open before', () => {
    const { service, dispatched } = makeSearchService(2);
    service.dispatchPeriodicalSearch({ fulltext: '"Prof Jos Mayr"', sortBy: 'date.min', sortDirection: 'asc' });
    expect(searchAction(dispatched).page).toBe(0);
    expect(service.page).toBe(1);
  });

  it('keeps the page the URL asks for', () => {
    const { service, dispatched } = makeSearchService(1);
    service.dispatchPeriodicalSearch({ fulltext: 'der', page: '2', pageSize: '60' });
    expect(searchAction(dispatched).page).toBe(60);
  });
});
