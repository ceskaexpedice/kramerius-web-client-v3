import {
  AfterViewInit,
  Component,
  computed,
  inject,
  Input,
  OnChanges,
  OnDestroy,
  QueryList,
  signal,
  SimpleChanges,
  viewChild,
  ViewChildren,
} from '@angular/core';
import { CdkPortal, DomPortalOutlet } from '@angular/cdk/portal';
import { OverlayContainer } from '@angular/cdk/overlay';
import { MatCalendar } from '@angular/material/datepicker';
import { NgIf } from '@angular/common';
import { Store } from '@ngrx/store';
import { selectPeriodicalChildren } from '../../state/periodical-detail/periodical-detail.selectors';
import { DateAdapter, MAT_DATE_LOCALE } from '@angular/material/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { PeriodicalService } from '../../../../shared/services/periodical.service';
import { RecordHandlerService } from '../../../../shared/services/record-handler.service';
import { RecordItem } from '../../../../shared/components/record-item/record-item.model';
import { DocumentTypeEnum } from '../../../constants/document-type';
import { PopupPositioningService, PopupState } from '../../../../shared/services/popup-positioning.service';
import { normalizeIssueTypeCode } from '../../../../shared/utils/issue-type-code';
import { PeriodicalDayIssuesPopupComponent } from '../periodical-day-issues-popup/periodical-day-issues-popup.component';
import { formatLocalDateKey, parseIssueStartDate } from '../../../../shared/utils/periodical-date';
import { issuePartLabel, mutationalEditionPids } from '../../../../shared/utils/issue-part-label';

interface CalendarIssue {
  pid: string;
  accessibility: string;
  licenses: string[];
  model: string;
  partNumber?: string;
  partName?: string;
  issueTypeCode?: string;
  dateStr?: string;
  startDate?: Date;
}

@Component({
  selector: 'app-periodical-year-issues-calendar',
  imports: [
    MatCalendar,
    NgIf,
    TranslatePipe,
    PeriodicalDayIssuesPopupComponent,
    CdkPortal,
  ],
  providers: [
    {
      provide: MAT_DATE_LOCALE,
      useFactory: (translate: TranslateService) => translate.getCurrentLang(),
      deps: [TranslateService],
    },
  ],
  templateUrl: './periodical-year-issues-calendar.component.html',
  styleUrl: './periodical-year-issues-calendar.component.scss'
})
export class PeriodicalYearIssuesCalendarComponent implements OnChanges, AfterViewInit, OnDestroy {
  private store = inject(Store);
  private adapter = inject(DateAdapter);
  private translate = inject(TranslateService);
  public periodicalService = inject(PeriodicalService);
  private recordHandler = inject(RecordHandlerService);
  private popupPositioningService = inject(PopupPositioningService);
  private overlayContainer = inject(OverlayContainer);

  @Input() year!: string;
  @Input() pid!: string;

  yearNum = 0;
  selectedDate: Date | null = null;
  shouldShowCalendars = signal(true);

  issueMap = signal(new Map<string, CalendarIssue[]>());

  // Popup state for multi-issue cells (managed by PopupPositioningService)
  popupIssues = signal<CalendarIssue[]>([]);
  popupRecordItems = computed<RecordItem[]>(() => {
    const issues = this.popupIssues();
    // Same number on the same day = mutational editions (#131): label them by their mark.
    const mutations = mutationalEditionPids(issues.map(i => ({
      pid: i.pid, model: i.model, 'date.str': i.dateStr, 'part.number.str': i.partNumber, 'issue.type.code': i.issueTypeCode,
    })));
    return issues.map(issue => this.toRecordItem(issue, mutations.has(issue.pid)));
  });
  issuesPopupState: PopupState = this.popupPositioningService.createPopupState();
  private pendingClickEvent: Event | null = null;
  private issuesPopupPortal = viewChild.required(CdkPortal);
  private issuesPopupOutlet: DomPortalOutlet | null = null;

  months = Array.from({ length: 12 }, (_, i) => i);

  monthNames = [
    'months.january', 'months.february', 'months.march', 'months.april', 'months.may', 'months.june',
    'months.july', 'months.august', 'months.september', 'months.october', 'months.november', 'months.december',
  ];

  @ViewChildren(MatCalendar) calendars!: QueryList<MatCalendar<Date>>;

  constructor() {
    // Init date locale
    this.adapter.setLocale(this.translate.getCurrentLang());
    this.translate.onLangChange
      .pipe(takeUntilDestroyed())
      .subscribe(e => this.adapter.setLocale(e.lang));

    // Listen to children and populate map
    this.store.select(selectPeriodicalChildren)
      .pipe(takeUntilDestroyed())
      .subscribe(items => {
        this.updateIssueMap(items);
      });
  }

  ngAfterViewInit(): void {
    this.attachIssuesPopupPortal();
  }

  /**
   * Renders the multi-issue popup inside the CDK overlay container (body level),
   * so it stacks above the sticky toolbars and the header like the app's other
   * overlays instead of inside the page scroller's stacking context. The portal
   * stays attached for the component's lifetime; the @if inside it still follows
   * issuesPopupState, so PopupPositioningService finds and positions the wrapper
   * exactly as before.
   *
   * The outlet gets its own host element: DomPortalOutlet.dispose() removes its
   * outlet element from the DOM, and disposing an outlet on the shared overlay
   * container itself took that container out of <body>, so every tooltip, menu
   * and dialog opened after leaving this page rendered off-document.
   */
  private attachIssuesPopupPortal(): void {
    const host = document.createElement('div');
    host.className = 'periodical-issues-popup-host';
    this.overlayContainer.getContainerElement().appendChild(host);
    this.issuesPopupOutlet = new DomPortalOutlet(host);
    this.issuesPopupOutlet.attach(this.issuesPopupPortal());
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['year'] && this.year) {
      this.yearNum = parseInt(this.year, 10);
      this.selectedDate = new Date(this.yearNum, 0, 1);
    }
  }

  private updateIssueMap(items: any[]): void {
    const map = new Map<string, CalendarIssue[]>();

    for (const item of items) {
      const date = parseIssueStartDate(item);
      if (!date || !item.pid) continue;

      const key = this.formatDateKey(date);
      const issueData: CalendarIssue = {
        pid: item.pid,
        accessibility: item.accessibility || 'private',
        licenses: item['licenses.facet'] || item.licenses || [],
        model: item.model,
        partNumber: item['part.number.str'],
        partName: item['part.name'],
        issueTypeCode: normalizeIssueTypeCode(item['issue.type.code']),
        dateStr: item['date.str'],
        startDate: date,
      };

      if (map.has(key)) {
        map.get(key)!.push(issueData);
      } else {
        map.set(key, [issueData]);
      }
    }

    this.issueMap.set(map);

    this.shouldShowCalendars.set(false);

    setTimeout(() => {
      this.shouldShowCalendars.set(true);
    }, 0);
  }

  formatDateKey(date: Date): string {
    return formatLocalDateKey(date);
  }

  getMonthDate(monthIndex: number): Date {
    return new Date(this.yearNum, monthIndex, 1);
  }

  getMonthMinDate(monthIndex: number): Date {
    return new Date(this.yearNum, monthIndex, 1);
  }

  getMonthMaxDate(monthIndex: number): Date {
    return new Date(this.yearNum, monthIndex + 1, 0);
  }

  dateClass = (date: Date): string => {
    const issues = this.issueMap().get(this.formatDateKey(date));
    if (!issues || issues.length === 0) return '';

    const hasLockedIssue = issues.some(issue =>
      !this.recordHandler.isRecordPublic(issue.licenses || [])
    );

    let classes = 'has-issue';
    if (issues.length > 1) {
      classes += ' multiple-issues';
      if (issues.length === 2) {
        classes += ' issue-count-2';
      } else {
        classes += ' issue-count-3plus';
      }
    }
    classes += ` accessibility-${hasLockedIssue ? 'private' : 'public'}`;

    return classes;
  };

  /**
   * Days without an issue are disabled: not selectable, and announced as
   * unavailable by screen readers instead of as 365 identical buttons.
   */
  hasIssueOnDate = (date: Date | null): boolean =>
    !!date && (this.issueMap().get(this.formatDateKey(date))?.length ?? 0) > 0;

  onDateSelected(date: Date | null): void {
    if (!date) return;
    const issues = this.issueMap().get(this.formatDateKey(date));
    if (!issues || issues.length === 0) return;

    if (issues.length > 1) {
      this.popupIssues.set(issues);
      const triggerEvent = this.pendingClickEvent
        ? this.synthesizeCellTrigger(this.pendingClickEvent)
        : undefined;
      this.popupPositioningService.showPopup(
        this.issuesPopupState,
        {
          triggerEvent,
          preferredSide: 'right',
          offsetY: 4,
        },
        '.issues-popup-wrapper',
      );
      return;
    }

    this.periodicalService.onCalendarDateSelected(issues[0].pid);
  }

  onCalendarClick(event: MouseEvent): void {
    this.pendingClickEvent = event;
  }

  closePopup(): void {
    this.issuesPopupState.closePopup();
    this.popupIssues.set([]);
  }

  // PopupPositioningService positions relative to event.target. For mat-calendar clicks,
  // the target is often an inner span; align the popup to the full cell instead.
  private synthesizeCellTrigger(event: Event): Event {
    const target = event.target as HTMLElement | null;
    const cell = target?.closest('.mat-calendar-body-cell') as HTMLElement | null;
    if (!cell) return event;
    return { ...event, target: cell } as unknown as Event;
  }

  toRecordItem(issue: CalendarIssue, mutationalEdition = false): RecordItem {
    const subtitlePrefix = this.translate.instant('periodicalvolume-part-subtitle');
    let title = '';
    // No number but a <partName> (special issue, supplement): show the name, so
    // it is told apart from the regular issue of the same day (#138).
    const subtitle = mutationalEdition
      ? issuePartLabel(subtitlePrefix, issue.partNumber, issue.partName, true)
      : (!issue.partNumber && issue.partName) ? issue.partName : (issue.dateStr ?? '');
    if (issue.issueTypeCode) {
      title = this.translate.instant(`${issue.issueTypeCode}-issue`);
    } else if (issue.startDate) {
      title = `${issue.startDate.getDate()}.${issue.startDate.getMonth() + 1}.`;
    } else {
      title = issuePartLabel(subtitlePrefix, issue.partNumber, issue.partName);
    }
    return {
      id: issue.pid,
      title,
      subtitle,
      model: issue.model as DocumentTypeEnum,
      licenses: issue.licenses || [],
      className: 'card--fluid',
      showFavoriteButton: false,
      showAccessibilityBadge: true,
    };
  }

  ngOnDestroy(): void {
    this.popupPositioningService.cleanup();
    this.issuesPopupOutlet?.dispose();
    this.issuesPopupOutlet = null;
  }
}
