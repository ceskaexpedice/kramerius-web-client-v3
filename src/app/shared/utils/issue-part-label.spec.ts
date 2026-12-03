import { issuePartLabel } from './issue-part-label';

/** NDK standard: an issue without <partNumber> is labelled by its <partName> (web-client #138). */
describe('issuePartLabel', () => {
  it('uses the number when present', () => {
    expect(issuePartLabel('Číslo', '5', 'Speciál')).toBe('Číslo 5');
  });

  it('falls back to partName when there is no number', () => {
    expect(issuePartLabel('Číslo', '', 'Obsah ročníku')).toBe('Obsah ročníku');
    expect(issuePartLabel('Číslo', undefined, 'Zvláštní vydání')).toBe('Zvláštní vydání');
  });

  it('treats a blank number as missing', () => {
    expect(issuePartLabel('Číslo', '  ', 'Speciál')).toBe('Speciál');
  });

  it('returns empty when neither is filled (never "Číslo undefined")', () => {
    expect(issuePartLabel('Číslo', undefined, undefined)).toBe('');
    expect(issuePartLabel('Číslo', null, '')).toBe('');
  });
});
