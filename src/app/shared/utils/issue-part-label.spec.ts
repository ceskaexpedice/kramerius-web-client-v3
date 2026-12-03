import { isMutationalEdition, issuePartLabel, mutationalEditionPids, withAlternativeNumber } from './issue-part-label';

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

/** Mutational editions (#131): same date + number → show the edition mark next to the number. */
describe('issuePartLabel for mutational editions', () => {
  it('appends the mark to the number', () => {
    expect(issuePartLabel('Číslo', '110', '★★', true)).toBe('Číslo 110 · ★★');
  });

  it('shows just the number when the edition has no mark', () => {
    expect(issuePartLabel('Číslo', '110', '', true)).toBe('Číslo 110');
  });

  it('keeps a regular issue with a thematic partName as the number only (#138)', () => {
    expect(issuePartLabel('Číslo', '1', 'Antonín Hobza 140 let', false)).toBe('Číslo 1');
  });
});

describe('mutationalEditionPids', () => {
  const issue = (pid: string, date: string, num: string, extra: any = {}) =>
    ({ pid, model: 'periodicalitem', 'date.str': date, 'part.number.str': num, ...extra });

  it('flags issues sharing date and number', () => {
    const items = [
      issue('a', '12.05.1960', '110'),
      issue('b', '12.05.1960', '110', { 'part.name': '★' }),
      issue('c', '13.05.1960', '111'),
    ];
    expect([...mutationalEditionPids(items)].sort()).toEqual(['a', 'b']);
  });

  it('does not treat morning and evening issues of one day as mutations', () => {
    const items = [
      issue('a', '12.05.1960', '110', { 'issue.type.code': 'morning' }),
      issue('b', '12.05.1960', '110', { 'issue.type.code': 'evening' }),
    ];
    expect(mutationalEditionPids(items).size).toBe(0);
  });

  it('ignores pages and supplements in the list', () => {
    const items = [
      { pid: 'p1', model: 'page', 'date.str': '12.05.1960' },
      { pid: 'p2', model: 'page', 'date.str': '12.05.1960' },
      issue('a', '12.05.1960', '110'),
      { pid: 's', model: 'supplement', 'date.str': '12.05.1960', 'part.number.str': '110' },
    ];
    expect(mutationalEditionPids(items).size).toBe(0);
  });

  it('isMutationalEdition answers per item', () => {
    const items = [issue('a', '1.1.1960', '1'), issue('b', '1.1.1960', '1'), issue('c', '2.1.1960', '2')];
    expect(isMutationalEdition(items[0], items)).toBeTrue();
    expect(isMutationalEdition(items[2], items)).toBeFalse();
  });
});

/** Parallel numbering (#130). */
describe('withAlternativeNumber', () => {
  it('appends the alternative number in parentheses', () => {
    expect(withAlternativeNumber('18', '6')).toBe('18 (6)');
  });
  it('keeps the main number alone when there is no alternative', () => {
    expect(withAlternativeNumber('18', '')).toBe('18');
    expect(withAlternativeNumber('18', undefined)).toBe('18');
  });
  it('falls back to the alternative when the main number is missing', () => {
    expect(withAlternativeNumber('', '6')).toBe('6');
  });
  it('does not duplicate a number already written as "6 (18)"', () => {
    expect(withAlternativeNumber('6 (18)', '18')).toBe('6 (18)');
    expect(withAlternativeNumber('6', '6')).toBe('6');
  });
});
