import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Subject } from 'rxjs';
import { DocumentInfoService } from './document-info.service';
import { SolrService } from '../../core/solr/solr.service';
import { UserService } from './user.service';
import { LockService } from './lock.service';
import { DocumentInfo } from '../models/document-info';

describe('DocumentInfoService out-of-order responses', () => {
  let responses: Record<string, Subject<DocumentInfo>>;
  let service: DocumentInfoService;

  beforeEach(() => {
    responses = {};
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SolrService,
          useValue: { getPageInfo: (pid: string) => (responses[pid] = new Subject<DocumentInfo>()) },
        },
        { provide: UserService, useValue: { hasAnyLicense: () => false, licenses: [] } },
        {
          provide: LockService,
          useValue: {
            lost$: new Subject<void>(),
            held: signal(null),
            idleReleased: signal(null),
            unavailable: signal(null),
            clearUnavailable: () => {},
            clearIdleReleased: () => {},
            release: () => {},
          },
        },
      ],
    });
    service = TestBed.inject(DocumentInfoService);
  });

  function info(pid: string): DocumentInfo {
    return { pid, providedByLicenses: ['public'], data: { ocr: { alto: pid === 'a', text: pid === 'a' } } } as any;
  }

  it('ignores a late answer for the previous page', async () => {
    service.loadPageInfo('a');
    service.loadPageInfo('b');
    responses['b'].next(info('b'));
    responses['a'].next(info('a'));
    await new Promise(r => setTimeout(r, 0));
    expect((service.currentPageInfo() as any)?.pid).toBe('b');
    expect(service.hasAlto()).toBe(false);
  });

  it('ignores an answer that lands after leaving the document', async () => {
    service.loadPageInfo('a');
    service.reset();
    responses['a'].next(info('a'));
    await new Promise(r => setTimeout(r, 0));
    expect(service.currentPageInfo()).toBeNull();
    expect(service.state()).toBe('INITIAL');
  });
});
