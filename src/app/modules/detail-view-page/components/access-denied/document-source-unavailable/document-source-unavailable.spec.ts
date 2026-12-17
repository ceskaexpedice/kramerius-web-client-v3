import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { DocumentSourceUnavailable } from './document-source-unavailable';
import { CdkSourceStatusService } from '../../../../../shared/services/cdk-source-status.service';

describe('DocumentSourceUnavailable', () => {
  let fixture: ComponentFixture<DocumentSourceUnavailable>;
  let sourceStatus: jasmine.SpyObj<CdkSourceStatusService>;

  beforeEach(async () => {
    sourceStatus = jasmine.createSpyObj('CdkSourceStatusService', ['forgetSeen']);
    await TestBed.configureTestingModule({
      imports: [DocumentSourceUnavailable, TranslateModule.forRoot()],
      providers: [{ provide: CdkSourceStatusService, useValue: sourceStatus }],
    }).compileComponents();
    fixture = TestBed.createComponent(DocumentSourceUnavailable);
  });

  it('names the switched-off library in upper case', () => {
    fixture.componentRef.setInput('sources', ['svkhk']);
    expect(fixture.componentInstance.sourceLabel()).toBe('SVKHK');
  });

  it('lists every switched-off library', () => {
    fixture.componentRef.setInput('sources', ['svkhk', 'nkp']);
    expect(fixture.componentInstance.sourceLabel()).toBe('SVKHK, NKP');
  });

  it('says the document is unavailable, not locked', () => {
    fixture.componentRef.setInput('sources', ['svkhk']);
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('cdk.document-unavailable.title');
    expect(text).toContain('cdk.document-unavailable.description');
    expect(text).not.toContain('access-denied');
  });

  it('forgets the libraries learnt from a 503 and reloads on retry', () => {
    fixture.componentRef.setInput('sources', ['svkhk']);
    const reload = spyOn<any>(fixture.componentInstance, 'reload');
    fixture.componentInstance.retry();
    expect(sourceStatus.forgetSeen).toHaveBeenCalledWith(['svkhk']);
    expect(reload).toHaveBeenCalled();
  });
});
