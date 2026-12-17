import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { SolrService } from './solr.service';
import { SolrSortDirections, SolrSortFields } from './solr-helpers';

describe('SolrService pidScope', () => {
  let service: SolrService;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    service = TestBed.inject(SolrService);
  });

  it('buildQParam appends a pid_paths scope clause when pidScope is provided', () => {
    const q = (service as any).buildQParam(
      'hajek', undefined, false, false, false, null, null, true, true,
      ['uuid:aaa', 'uuid:bbb']
    );
    expect(q).toContain('pid_paths:uuid\\:aaa*');
    expect(q).toContain('pid_paths:uuid\\:bbb*');
    // scope is AND-ed into the query
    expect(q).toContain(' AND ');
  });

  it('buildQParam uses an exact pid clause when pidScopeExact is set (folder listing)', () => {
    const q = (service as any).buildQParam(
      '', undefined, false, false, false, null, null, true, true,
      ['uuid:aaa', 'uuid:bbb'], true
    );
    expect(q).toContain('pid:"uuid:aaa"');
    expect(q).toContain('pid:"uuid:bbb"');
    expect(q).not.toContain('pid_paths:');
  });

  it('buildQParam is unchanged when pidScope is empty (main search unaffected)', () => {
    const withEmpty = (service as any).buildQParam(
      'hajek', undefined, false, false, false, null, null, true, true, []
    );
    const withoutArg = (service as any).buildQParam(
      'hajek', undefined, false, false, false, null, null, true, true
    );
    expect(withEmpty).toEqual(withoutArg);
    expect(withEmpty).not.toContain('pid_paths:');
  });
});

describe('SolrService grouped facets', () => {
  let service: SolrService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    service = TestBed.inject(SolrService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  function groupParams(groupTruncate?: boolean): { group: string | null; facet: string | null; truncate: string | null } {
    service.getFacetsWithOperators(
      'hlas', [], ['model'], {}, undefined, false, true, null, undefined, undefined,
      true, ['uuid:a'], false, groupTruncate
    ).subscribe();
    const req = httpMock.expectOne(() => true);
    const p = req.request.params;
    const result = { group: p.get('group'), facet: p.get('group.facet'), truncate: p.get('group.truncate') };
    req.flush({});
    return result;
  }

  it('truncates grouped facets by default (grouped facet.query counts)', () => {
    expect(groupParams()).toEqual({ group: 'true', facet: 'true', truncate: 'true' });
  });

  it('omits group.truncate when groupTruncate is false, so {!ex} exclusions apply', () => {
    expect(groupParams(false)).toEqual({ group: 'true', facet: 'true', truncate: null });
  });
});

describe('SolrService collection scope', () => {
  let service: SolrService;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    service = TestBed.inject(SolrService);
  });

  it('buildQParam no longer embeds the collection filter in q', () => {
    const q = (service as any).buildQParam(
      '', undefined, false, false, false, null, 'uuid:1045ed89-7f7e-48c9-a4c5-9a921b97b9e6'
    );
    expect(q).not.toContain('in_collections');
  });

  it('buildCollectionScopeFq filters by direct membership only', () => {
    const fq = (service as any).buildCollectionScopeFq('uuid:abc');
    expect(fq).toEqual('(in_collections.direct:"uuid:abc")');
  });

  it('buildCollectionScopeFq matches pages/articles/issues transitively when searching fulltext', () => {
    const fq = (service as any).buildCollectionScopeFq('uuid:abc', true, true);
    expect(fq).toEqual(
      '((in_collections.direct:"uuid:abc") OR ((model:page OR model:article OR model:periodicalitem) AND in_collections:"uuid:abc"))'
    );
  });

  it('buildCollectionScopeFq keeps direct-only scope for the plain listing (no pages)', () => {
    const fq = (service as any).buildCollectionScopeFq('uuid:abc', true, false);
    expect(fq).toEqual('(in_collections.direct:"uuid:abc")');
  });
});

describe('SolrService standalone-collection fq', () => {
  let service: SolrService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    service = TestBed.inject(SolrService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  const standaloneFq = '((*:* -model:collection) OR collection.is_standalone:true)';

  function fqParamsOfSearch(pidScope: string[]): string[] {
    service.search('', [], {}, 0, 60, SolrSortFields.relevance, SolrSortDirections.desc,
      undefined, false, false, [], undefined, undefined, true, true, false, pidScope
    ).subscribe();
    const req = httpMock.expectOne(() => true);
    const fqs = req.request.params.getAll('fq') ?? [];
    req.flush({ response: { docs: [], numFound: 0 } });
    return fqs;
  }

  it('applies the standalone fq on the main (unscoped) search', () => {
    expect(fqParamsOfSearch([])).toContain(standaloneFq);
  });

  it('skips the standalone fq when a folder pidScope is present', () => {
    expect(fqParamsOfSearch(['uuid:parent/uuid:child'])).not.toContain(standaloneFq);
  });
});

describe('SolrService periodical children query — cdk.collection scoping', () => {
  let service: SolrService;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    service = TestBed.inject(SolrService);
  });

  function query(cdkCollection?: string | null): string {
    return (service as any).buildPeriodicalChildrenQuery('uuid:1', 'periodicalvolume', undefined, cdkCollection);
  }

  it('omits cdk.collection when no source is given', () => {
    expect(query(null)).not.toContain('cdk.collection');
  });

  it('omits cdk.collection for the empty string', () => {
    expect(query('')).not.toContain('cdk.collection');
  });

  it('appends cdk.collection:<source> when a source is given', () => {
    expect(query('nkp')).toContain('AND cdk.collection:nkp');
  });
});

describe('SolrService periodical search scope', () => {
  let service: SolrService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    service = TestBed.inject(SolrService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  function qOfSearch(scopePidPath: string): string {
    service.searchPeriodicals(scopePidPath, 'dolanský', [], {}, 0, 60, SolrSortFields.relevance, SolrSortDirections.desc,
      '', true, true, false
    ).subscribe();
    const req = httpMock.expectOne(() => true);
    const q = req.request.params.get('q') ?? '';
    req.flush({ response: { docs: [], numFound: 0 } });
    return q;
  }

  it('scopes a root periodical by root.pid', () => {
    const q = qOfSearch('uuid:root');
    expect(q).toContain('root.pid:uuid\\:root');
    expect(q).not.toContain('pid_paths:');
  });

  // Pages of a volume carry the periodical's root.pid, so root.pid:<volume> found nothing (issue #143).
  it('scopes a volume by its pid_paths prefix, not root.pid', () => {
    const q = qOfSearch('uuid:root/uuid:volume');
    expect(q).toContain('pid_paths:uuid\\:root/uuid\\:volume*');
    expect(q).not.toContain('root.pid:');
  });

  it('getOwnPidPath returns the document own_pid_path', () => {
    let path = '';
    service.getOwnPidPath('uuid:volume').subscribe(p => path = p);
    const req = httpMock.expectOne(() => true);
    expect(req.request.params.get('q')).toEqual('pid:"uuid:volume"');
    req.flush({ response: { docs: [{ own_pid_path: 'uuid:root/uuid:volume' }], numFound: 1 } });
    expect(path).toEqual('uuid:root/uuid:volume');
  });

  it('getOwnPidPath falls back to the pid when the document has no path', () => {
    let path = '';
    service.getOwnPidPath('uuid:root').subscribe(p => path = p);
    httpMock.expectOne(() => true).flush({ response: { docs: [], numFound: 0 } });
    expect(path).toEqual('uuid:root');
  });
});

describe('SolrService.getConvolutePages', () => {
  let service: SolrService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    service = TestBed.inject(SolrService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  // getChildrenByModel runs the pid through escapeSolrQuery, so the colon is
  // backslash-escaped and the value is not quoted: own_parent.pid:uuid\:conv
  const childrenClause = (parentPid: string) => `own_parent.pid:${parentPid.replace(/:/g, '\\:')}`;

  /** Answers the pending children request for `parentPid` with `docs`. */
  function flushChildren(parentPid: string, docs: any[]): void {
    const req = httpMock.expectOne(r => r.params.get('q')?.includes(childrenClause(parentPid)) ?? false);
    req.flush({ response: { docs } });
  }

  const page = (pid: string, parent: string) => ({ pid, model: 'page', 'own_parent.pid': parent });

  it('requests date.str for children so volume cards can show the year (issue #190)', () => {
    service.getChildrenByModel('uuid:root').subscribe();
    const req = httpMock.expectOne(r => r.params.get('q')?.includes(childrenClause('uuid:root')) ?? false);
    expect(req.request.params.get('fl')?.split(',')).toContain('date.str');
    req.flush({ response: { docs: [] } });
  });

  it('concatenates each bound work\'s pages in binding order', () => {
    let result: any[] | undefined;
    service.getConvolutePages('uuid:conv').subscribe(pages => (result = pages));

    flushChildren('uuid:conv', [
      { pid: 'uuid:work1', model: 'sheetmusic' },
      { pid: 'uuid:work2', model: 'sheetmusic' },
    ]);
    flushChildren('uuid:work1', [page('uuid:p1', 'uuid:work1'), page('uuid:p2', 'uuid:work1')]);
    flushChildren('uuid:work2', [page('uuid:p3', 'uuid:work2')]);

    // work1's pages precede work2's — the reader shows one continuous sequence.
    expect(result?.map(p => p.pid)).toEqual(['uuid:p1', 'uuid:p2', 'uuid:p3']);
  });

  it('keeps a page that hangs directly off the convolute instead of descending', () => {
    let result: any[] | undefined;
    service.getConvolutePages('uuid:conv').subscribe(pages => (result = pages));

    flushChildren('uuid:conv', [
      page('uuid:loose', 'uuid:conv'),
      { pid: 'uuid:work1', model: 'sheetmusic' },
    ]);
    flushChildren('uuid:work1', [page('uuid:p1', 'uuid:work1')]);

    expect(result?.map(p => p.pid)).toEqual(['uuid:loose', 'uuid:p1']);
  });

  it('skips a work whose pages fail to load rather than blanking the reader', () => {
    let result: any[] | undefined;
    service.getConvolutePages('uuid:conv').subscribe(pages => (result = pages));

    flushChildren('uuid:conv', [
      { pid: 'uuid:work1', model: 'sheetmusic' },
      { pid: 'uuid:work2', model: 'sheetmusic' },
    ]);
    httpMock
      .expectOne(r => r.params.get('q')?.includes(childrenClause('uuid:work1')) ?? false)
      .flush('boom', { status: 500, statusText: 'Server Error' });
    flushChildren('uuid:work2', [page('uuid:p3', 'uuid:work2')]);

    expect(result?.map(p => p.pid)).toEqual(['uuid:p3']);
  });

  it('emits an empty list for a convolute with no children', () => {
    let result: any[] | undefined;
    service.getConvolutePages('uuid:conv').subscribe(pages => (result = pages));

    flushChildren('uuid:conv', []);

    expect(result).toEqual([]);
  });

  it('requests own_parent.pid so the reader can tell the works apart', () => {
    service.getConvolutePages('uuid:conv').subscribe();

    const req = httpMock.expectOne(r => r.params.get('q')?.includes(childrenClause('uuid:conv')) ?? false);
    expect(req.request.params.get('fl')).toContain('own_parent.pid');
    req.flush({ response: { docs: [] } });
  });

  it('scopes every request to the selected cdk collection', () => {
    service.getConvolutePages('uuid:conv', 'mzk').subscribe();

    const rootReq = httpMock.expectOne(r => r.params.get('q')?.includes(childrenClause('uuid:conv')) ?? false);
    expect(rootReq.request.params.get('q')).toContain('cdk.collection:mzk');
    rootReq.flush({ response: { docs: [{ pid: 'uuid:work1', model: 'sheetmusic' }] } });

    const workReq = httpMock.expectOne(r => r.params.get('q')?.includes(childrenClause('uuid:work1')) ?? false);
    expect(workReq.request.params.get('q')).toContain('cdk.collection:mzk');
    workReq.flush({ response: { docs: [] } });
  });
});

describe('SolrService document-type collection fq', () => {
  let service: SolrService;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    service = TestBed.inject(SolrService);
  });

  it('expands root.model:collection to documents inside any collection', () => {
    const fq: string[] = (service as any).buildFqParams(['root.model:collection']);
    expect(fq).toEqual(['{!tag=root.model}(root.model:"collection" OR in_collections:*)']);
  });

  it('keeps OR semantics when collection is combined with other document types', () => {
    const fq: string[] = (service as any).buildFqParams(['root.model:monograph', 'root.model:collection']);
    expect(fq).toEqual(['{!tag=root.model}(root.model:"monograph" OR root.model:"collection" OR in_collections:*)']);
  });

  it('applies the same expansion to filter groups', () => {
    const fq: string[] = (service as any).buildFqParamsFromGroups([['root.model:collection']]);
    expect(fq).toEqual(['{!tag=root.model}(root.model:"collection" OR in_collections:*)']);
  });

  it('leaves other document types untouched', () => {
    const fq: string[] = (service as any).buildFqParams(['root.model:monograph']);
    expect(fq).toEqual(['{!tag=root.model}root.model:"monograph"']);
  });
});

describe('SolrService page text guard', () => {
  let service: SolrService;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    service = TestBed.inject(SolrService);
  });

  const build = (query: string, includePage: boolean, pidScopeExact = false) =>
    (service as any).buildQParam(query, undefined, false, includePage, false, null, null, true, true, [], pidScopeExact);

  it('requires an OCR match for pages when pages are searched', () => {
    const q = build('hájek', true);
    expect(q).toContain('filter((*:* -model:page) OR text_ocr:(hájek) OR text_ocr:(hajek))');
  });

  it('keeps phrase/wildcard queries in the guard', () => {
    expect(build('"karel hájek"', true)).toContain('filter((*:* -model:page) OR text_ocr:("karel hájek"))');
    expect(build('Háj* Kar*', true)).toContain('filter((*:* -model:page) OR text_ocr:(Háj* AND Kar*))');
  });

  it('adds no guard without pages, without a query, for a leading NOT or an exact pid scope', () => {
    expect(build('hájek', false)).not.toContain('filter(');
    expect(build('', true)).not.toContain('filter(');
    expect(build('NOT hájek', true)).not.toContain('filter(');
    expect(build('hájek', true, true)).not.toContain('filter(');
  });
});

describe('SolrService.expandSupplementPages (#222)', () => {
  let service: SolrService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    service = TestBed.inject(SolrService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  const childrenClause = (parentPid: string) => `own_parent.pid:${parentPid.replace(/:/g, '\\:')}`;
  const page = (pid: string, parent: string) => ({ pid, model: 'page', 'own_parent.pid': parent });
  const monograph = { pid: 'uuid:mono', model: 'monograph', 'title.search': 'Pražská otázka nádražní' };

  it('reads the supplement\'s pages straight after the monograph\'s own pages', () => {
    let result: any[] | undefined;
    service.expandSupplementPages([
      page('uuid:p1', 'uuid:mono'),
      page('uuid:p2', 'uuid:mono'),
      { pid: 'uuid:supp', model: 'supplement', 'title.search': 'Příloha' },
    ], monograph).subscribe(pages => (result = pages));

    httpMock.expectOne(r => r.params.get('q')?.includes(childrenClause('uuid:supp')) ?? false)
      .flush({ response: { docs: [page('uuid:s1', 'uuid:supp'), page('uuid:s2', 'uuid:supp')] } });

    expect(result?.map(p => p.pid)).toEqual(['uuid:p1', 'uuid:p2', 'uuid:s1', 'uuid:s2']);
    // Stamped with their work, so the "parts" tab lists the monograph and the supplement.
    expect(result?.map(p => p['convolute.part.pid'])).toEqual(['uuid:mono', 'uuid:mono', 'uuid:supp', 'uuid:supp']);
    expect(result?.[2]['convolute.part.title']).toBe('Příloha');
  });

  it('keeps the monograph\'s pages when the supplement fails to load', () => {
    let result: any[] | undefined;
    service.expandSupplementPages([
      page('uuid:p1', 'uuid:mono'),
      { pid: 'uuid:supp', model: 'supplement' },
    ], monograph).subscribe(pages => (result = pages));

    httpMock.expectOne(r => r.params.get('q')?.includes(childrenClause('uuid:supp')) ?? false)
      .flush('boom', { status: 500, statusText: 'Server Error' });

    expect(result?.map(p => p.pid)).toEqual(['uuid:p1']);
  });

  it('returns the children untouched, without requests or stamps, when there is no supplement', () => {
    const children = [page('uuid:p1', 'uuid:mono')];
    let result: any[] | undefined;
    service.expandSupplementPages(children, monograph).subscribe(pages => (result = pages));
    expect(result).toBe(children);
  });
});
