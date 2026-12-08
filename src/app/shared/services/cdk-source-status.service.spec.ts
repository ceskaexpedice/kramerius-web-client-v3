import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { CdkSourceStatusService } from './cdk-source-status.service';
import { EnvironmentService } from './environment.service';
import { enabledCdkCollections, setDisabledCdkSources } from '../utils/cdk-source-status';
import { CdkSourceService } from './cdk-source.service';

describe('CdkSourceStatusService', () => {
  let service: CdkSourceStatusService;
  let http: HttpTestingController;

  beforeEach(() => {
    sessionStorage.removeItem('cdk.sourcesSeenDisabled');
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: EnvironmentService, useValue: { getApiUrl: (p: string) => `https://api/client/v7.0/${p}` } },
      ],
    });
    service = TestBed.inject(CdkSourceStatusService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    setDisabledCdkSources(new Set());
    sessionStorage.removeItem('cdk.sourcesSeenDisabled');
  });

  it('marks libraries the sources endpoint reports as disabled', async () => {
    const done = service.load();
    http.expectOne('https://api/client/v7.0/sources').flush({
      sources: [{ acronym: 'nkp', enabled: false }, { acronym: 'mzk', enabled: true }],
    });
    await done;
    expect([...service.disabled()]).toEqual(['nkp']);
    expect(enabledCdkCollections(['nkp', 'mzk'])).toEqual(['mzk']);
  });

  it('treats every library as enabled when sources cannot be read', async () => {
    const done = service.load();
    http.expectOne('https://api/client/v7.0/sources').flush('', { status: 500, statusText: 'Error' });
    await done;
    expect(service.disabled().size).toBe(0);
    expect(enabledCdkCollections(['nkp', 'mzk'])).toEqual(['nkp', 'mzk']);
  });

  it('reloads without ?source= when the open document reads from a library just switched off', async () => {
    const reload = spyOn<any>(service, 'reload');
    TestBed.inject(CdkSourceService).setCode('nkp');
    const done = service.load();
    http.expectOne('https://api/client/v7.0/sources').flush({ sources: [{ acronym: 'nkp', enabled: false }] });
    await done;
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reload.calls.mostRecent().args[0]).not.toContain('source=');
  });

  it('stays put when the open document reads from a library that is on', async () => {
    const reload = spyOn<any>(service, 'reload');
    TestBed.inject(CdkSourceService).setCode('mzk');
    const done = service.load();
    http.expectOne('https://api/client/v7.0/sources').flush({ sources: [{ acronym: 'nkp', enabled: false }] });
    await done;
    expect(reload).not.toHaveBeenCalled();
  });

  it('adds a library seen as disabled in a 503, on top of the endpoint', async () => {
    const done = service.load();
    http.expectOne('https://api/client/v7.0/sources').flush({ sources: [{ acronym: 'mzk', enabled: true }] });
    await done;
    service.markDisabled('knav');
    expect(enabledCdkCollections(['knav', 'mzk'])).toEqual(['mzk']);
  });
});
