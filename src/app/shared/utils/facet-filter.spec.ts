import { splitFacetFilter } from './facet-filter';

describe('splitFacetFilter', () => {
  it('keeps colons inside the value', () => {
    expect(splitFacetFilter('keywords:Praha: dějiny')).toEqual({ facetKey: 'keywords', value: 'Praha: dějiny' });
  });

  it('splits a plain filter', () => {
    expect(splitFacetFilter('model:periodical')).toEqual({ facetKey: 'model', value: 'periodical' });
  });

  it('returns the whole string as the value when there is no facet key', () => {
    expect(splitFacetFilter('periodical')).toEqual({ facetKey: null, value: 'periodical' });
  });
});
