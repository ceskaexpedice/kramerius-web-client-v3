import { initialState, searchReducer } from './search.reducer';
import * as SearchActions from './search.actions';

describe('searchReducer', () => {
  // The pages request is dispatched only after the titles request succeeds, so
  // a failed titles request must clear the pages skeleton itself.
  it('clears pageResultsLoading when the results request fails', () => {
    const loading = { ...initialState, loading: true, resultsLoading: true, facetsLoading: true, pageResultsLoading: true };

    const state = searchReducer(loading, SearchActions.loadSearchResultsFailure({ error: 'timeout' }));

    expect(state.pageResultsLoading).toBeFalse();
    expect(state.resultsLoading).toBeFalse();
    expect(state.loading).toBeFalse();
    expect(state.error).toBe('timeout');
  });
});
