import { signal } from '@angular/core';
import { DetailViewService } from './detail-view.service';

/**
 * A CDK document whose every member library is switched off (outage) cannot be
 * read from anywhere. It must not be presented as locked: no lock icons on the
 * pages and no "why are some pages locked" dialog, both of which hang off
 * `isDocumentAccessDenied`. The service is built without Angular's injector, as
 * in detail-view.convolute.spec.ts.
 */
describe('DetailViewService.updateDocumentAccessDenied', () => {
  function serviceWith(doc: { licences: string[]; unavailableCdkSources?: string[] }): DetailViewService {
    const service = Object.create(DetailViewService.prototype) as DetailViewService;
    (service as any).documentSignal = signal(doc);
    const denied = signal(false);
    (service as any)._isDocumentAccessDenied = denied;
    (service as any).isDocumentAccessDenied = denied.asReadonly();
    (service as any).recordHandlerService = { isRecordPublic: (l: string[]) => l.includes('public') };
    (service as any).userService = { hasAnyLicense: () => false };
    return service;
  }

  it('locks a restricted document the reader holds no license for', () => {
    const service = serviceWith({ licences: ['dnnto'] });
    service.updateDocumentAccessDenied();
    expect(service.isDocumentAccessDenied()).toBeTrue();
  });

  it('does not lock a restricted document whose every library is switched off', () => {
    const service = serviceWith({ licences: ['dnnto'], unavailableCdkSources: ['svkhk'] });
    service.updateDocumentAccessDenied();
    expect(service.isDocumentAccessDenied()).toBeFalse();
  });
});
