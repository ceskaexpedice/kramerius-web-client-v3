import { enabledCdkCollections, isCdkSourceDisabled, setDisabledCdkSources, unavailableCdkSources } from './cdk-source-status';
import { pickCdkCollection } from './cdk-collection';

describe('CDK source status (switched-off member libraries)', () => {
  afterEach(() => setDisabledCdkSources(new Set()));

  it('keeps every library when none is switched off', () => {
    expect(enabledCdkCollections(['nkp', 'mzk'])).toEqual(['nkp', 'mzk']);
  });

  it('drops switched-off libraries', () => {
    setDisabledCdkSources(new Set(['nkp']));
    expect(enabledCdkCollections(['nkp', 'mzk', 'knav'])).toEqual(['mzk', 'knav']);
    expect(isCdkSourceDisabled('nkp')).toBeTrue();
    expect(isCdkSourceDisabled('mzk')).toBeFalse();
  });

  it('treats a missing list as empty', () => {
    expect(enabledCdkCollections(undefined)).toEqual([]);
  });

  it('never picks a switched-off library, not even as leader or from ?source=', () => {
    setDisabledCdkSources(new Set(['nkp']));
    const collections = enabledCdkCollections(['nkp', 'mzk']);
    expect(pickCdkCollection('nkp', 'nkp', collections)).toBe('mzk');
  });

  it('skips a switched-off library that grants the more open license', () => {
    setDisabledCdkSources(new Set(['nkp']));
    const collections = enabledCdkCollections(['nkp', 'mzk']);
    expect(pickCdkCollection(null, 'nkp', collections, ['nkp_public', 'mzk_dnnto'], ['public', 'dnnto'])).toBe('mzk');
  });

  it('picks nothing when the work is only in switched-off libraries', () => {
    setDisabledCdkSources(new Set(['nkp']));
    expect(pickCdkCollection(null, 'nkp', enabledCdkCollections(['nkp']))).toBeNull();
  });

  it('reports the libraries of a work that is only in switched-off libraries', () => {
    setDisabledCdkSources(new Set(['svkhk', 'nkp']));
    expect(unavailableCdkSources(['svkhk'])).toEqual(['svkhk']);
    expect(unavailableCdkSources(['svkhk', 'nkp', 'svkhk'])).toEqual(['svkhk', 'nkp']);
  });

  it('reports nothing while the work can still be read from another library', () => {
    setDisabledCdkSources(new Set(['svkhk']));
    expect(unavailableCdkSources(['svkhk', 'mzk'])).toEqual([]);
  });

  it('reports nothing for a work that lists no library or when none is switched off', () => {
    setDisabledCdkSources(new Set(['svkhk']));
    expect(unavailableCdkSources([])).toEqual([]);
    expect(unavailableCdkSources(undefined)).toEqual([]);
    setDisabledCdkSources(new Set());
    expect(unavailableCdkSources(['svkhk'])).toEqual([]);
  });
});
