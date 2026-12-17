import { TestBed } from '@angular/core/testing';
import { CdkPortal } from '@angular/cdk/portal';
import { OverlayContainer } from '@angular/cdk/overlay';
import { DateAdapter, provideNativeDateAdapter } from '@angular/material/core';
import { provideMockStore } from '@ngrx/store/testing';
import { TranslateModule } from '@ngx-translate/core';
import { PeriodicalYearIssuesCalendarComponent } from './periodical-year-issues-calendar.component';
import { PeriodicalService } from '../../../../shared/services/periodical.service';
import { RecordHandlerService } from '../../../../shared/services/record-handler.service';
import { PopupPositioningService } from '../../../../shared/services/popup-positioning.service';
import { selectPeriodicalChildren } from '../../state/periodical-detail/periodical-detail.selectors';

describe('PeriodicalYearIssuesCalendarComponent', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [PeriodicalYearIssuesCalendarComponent, TranslateModule.forRoot()],
      providers: [
        provideNativeDateAdapter(),
        provideMockStore({ selectors: [{ selector: selectPeriodicalChildren, value: [] }] }),
        { provide: PeriodicalService, useValue: {} },
        { provide: RecordHandlerService, useValue: {} },
        {
          provide: PopupPositioningService,
          useValue: { createPopupState: () => ({}), cleanup: () => {} },
        },
      ],
    });
    // Only the portal matters here; the calendars would need the full periodical state.
    TestBed.overrideComponent(PeriodicalYearIssuesCalendarComponent, {
      set: { imports: [CdkPortal], template: '<ng-template cdkPortal><div class="popup"></div></ng-template>' },
    });
    TestBed.inject(DateAdapter);
  });

  it('keeps the shared CDK overlay container in the document after it is destroyed', () => {
    const container = TestBed.inject(OverlayContainer).getContainerElement();
    const fixture = TestBed.createComponent(PeriodicalYearIssuesCalendarComponent);
    fixture.detectChanges();

    expect(container.querySelector('.popup')).not.toBeNull();

    fixture.destroy();

    // Tooltips, dialogs and menus on the next page all render into this container.
    expect(container.isConnected).toBeTrue();
    expect(container.querySelector('.popup')).toBeNull();
  });
});
