import {
  Component,
  EventEmitter,
  inject,
  Input,
  OnChanges,
  OnDestroy,
  OnInit,
  Output,
  signal,
  computed,
  SimpleChanges,
  ChangeDetectorRef,
  ViewChild,
  AfterViewInit,
} from '@angular/core';
import { MatCalendar } from '@angular/material/datepicker';
import { NgIf } from '@angular/common';
import { DateAdapter, MAT_DATE_LOCALE } from '@angular/material/core';
import { TranslateService } from '@ngx-translate/core';
import { RecordHandlerService } from '../../services/record-handler.service';
import { Store } from '@ngrx/store';
import { loadMonthIssues } from '../../../modules/periodical/state/periodical-detail/periodical-detail.actions';
import {
  selectMonthIssues,
  selectPidsCoveringYear,
  selectPeriodicalState,
  selectAvailableYearsForCurrentDocument,
  monthCacheKey,
} from '../../../modules/periodical/state/periodical-detail/periodical-detail.selectors';
import { toSignal } from '@angular/core/rxjs-interop';
import { Subject, take } from 'rxjs';
import { takeUntil, distinctUntilChanged } from 'rxjs/operators';
import { MonthYearSelectorComponent, MonthYearChange } from '../month-year-selector/month-year-selector.component';
import { ClickOutsideDirective } from '../../directives/click-outside/click-outside.directive';
import { formatLocalDateKey, parseIssueDateStr, parseIssueStartDate } from '../../utils/periodical-date';
import { PeriodicalDayIssuesPopupComponent } from '../../../modules/periodical/components/periodical-day-issues-popup/periodical-day-issues-popup.component';
import { PopupPositioningService, PopupState } from '../../services/popup-positioning.service';
import { RecordItem } from '../record-item/record-item.model';
import { DocumentTypeEnum } from '../../../modules/constants/document-type';
import { normalizeIssueTypeCode } from '../../utils/issue-type-code';
import { issuePartLabel, mutationalEditionPids } from '../../utils/issue-part-label';

interface CalendarPopupIssue {
  pid: string;
  accessibility: string;
  licenses: string[];
  model?: string;
  partNumber?: string;
  partName?: string;
  issueTypeCode?: string;
  dateStr?: string;
  startDate?: Date;
}

@Component({
  selector: 'app-calendar-popup',
  imports: [
    MatCalendar,
    NgIf,
    MonthYearSelectorComponent,
    ClickOutsideDirective,
    PeriodicalDayIssuesPopupComponent,
  ],
  providers: [
    {
      provide: MAT_DATE_LOCALE,
      useFactory: (translate: TranslateService) => translate.getCurrentLang(),
      deps: [TranslateService],
    },
  ],
  template: `
    <div class="calendar-dropdown" appClickOutside (clickOutside)="onClickOutside($event)">
<!--      <div class="calendar-popup-header">-->
<!--        <button class="nav-btn" (click)="previousMonth()">-->
<!--          <i class="icon-arrow-left-1"></i>-->
<!--        </button>-->
<!--        <h3>{{ monthNames[currentMonth()] }} {{ currentYear() }}</h3>-->
<!--        <button class="nav-btn" (click)="nextMonth()">-->
<!--          <i class="icon-arrow-right-1"></i>-->
<!--        </button>-->
<!--        <button class="close-btn" (click)="close()">×</button>-->
<!--      </div>-->
      <div class="calendar-popup-selectors">
        <app-month-year-selector
          [month]="currentMonth()"
          [year]="currentYear()"
          [availableYears]="availableYearNumbers()"
          [showMonthNavigation]="true"
          (monthYearChange)="onMonthYearChange($event)">
        </app-month-year-selector>
      </div>
      <div class="single-calendar-container" (mousedown)="onCalendarClick($event)">
        <div class="loading-overlay" *ngIf="isLoadingCalendar()">
          <div class="loading-spinner">
            <div class="spinner"></div>
            <span>Loading...</span>
          </div>
        </div>
        <mat-calendar class="custom-label"
                      [class.loading]="isLoadingCalendar()"
                      [dateClass]="dateClass"
                      [startAt]="currentDate()"
                      [startView]="'month'"
                      (selectedChange)="onDateSelected($event)">
        </mat-calendar>
      </div>

    </div>

    <!-- Deliberately a SIBLING of .calendar-dropdown, not a child: the dropdown
         carries transform: translateX(-50%), which makes it the containing block
         for position:fixed descendants. Nested, the popup's viewport coordinates
         were resolved against the dropdown and it rendered off-screen. Clicks in
         it are excluded from the calendar's click-outside by onDocumentClick(). -->
    @if (issuesPopupState.showPopup()) {
      <div class="issues-popup-wrapper" [class.positioned]="issuesPopupState.popupPositioned()">
        <app-periodical-day-issues-popup
          [items]="popupRecordItems()"
          (close)="closeIssuesPopup()">
        </app-periodical-day-issues-popup>
      </div>
    }
  `,
  styles: `
    :host { display: contents; }
    .calendar-dropdown {
      position: absolute;
      top: 100%;
      left: 50%;
      transform: translateX(-50%);
      background: var(--color-bg-base);
      border-radius: var(--spacing-x2);
      border: 1px solid var(--color-primary);
      box-shadow: 0 2px 16px 2px rgba(0, 0, 0, 0.08);
      width: 320px;
      z-index: 800;
      margin-top: 4px;
      padding: var(--spacing-x2);
    }

    .issues-popup-wrapper {
      position: fixed;
      top: 0;
      left: 0;
      z-index: 900;
      pointer-events: auto;
      opacity: 0;
      transition: opacity 0.1s ease;
    }

    .issues-popup-wrapper.positioned {
      opacity: 1;
    }

    .calendar-popup-header {
      display: flex;
      align-items: center;
      padding: 16px 20px;
      border-bottom: 1px solid #e0e0e0;
      background: #f5f5f5;
      border-radius: 8px 8px 0 0;
      gap: 12px;
    }

    .calendar-popup-header h3 {
      margin: 0;
      font-size: calc(18px * var(--accessibility-text-scale));
      font-weight: 600;
      color: #333;
      flex: 1;
      text-align: center;
    }

    .nav-btn {
      background: none;
      border: none;
      cursor: pointer;
      color: #666;
      padding: 8px;
      border-radius: 50%;
      transition: background-color 0.2s;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .nav-btn:hover {
      background-color: #e0e0e0;
    }

    .close-btn {
      background: none;
      border: none;
      font-size: calc(20px * var(--accessibility-text-scale));
      cursor: pointer;
      color: #666;
      padding: 4px;
      width: 28px;
      height: 28px;
      display: flex;
      align-items: center;
      justify-content: center;
      border-radius: 50%;
      transition: background-color 0.2s;
    }

    .close-btn:hover {
      background-color: #e0e0e0;
    }

    .calendar-popup-selectors {
      padding: 0 0 var(--spacing-x2) 0;
      border-bottom: 1px solid var(--color-border-bright);
    }

    .single-calendar-container {
      margin-top: var(--spacing-x2);
      display: flex;
      justify-content: center;
      position: relative;
    }

    .loading-overlay {
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
      background: rgba(255, 255, 255, 0.8);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: var(--calendar-popup-content-ts);
      border-radius: 8px;
    }

    .loading-spinner {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 12px;
    }

    .spinner {
      width: 24px;
      height: 24px;
      border: 3px solid #f3f3f3;
      border-top: 3px solid var(--color-primary, #007bff);
      border-radius: 50%;
      animation: spin 1s linear infinite;
    }

    .loading-spinner span {
      font-size: var(--font-size-small);
      color: #666;
      font-weight: 500;
    }

    @keyframes spin {
      0% {
        transform: rotate(0deg);
      }
      100% {
        transform: rotate(360deg);
      }
    }

    :host ::ng-deep .mat-calendar-header {
      display: none !important;
    }

    :host ::ng-deep .mat-calendar {
      width: 100%;
      transition: opacity 0.2s ease;
    }

    :host ::ng-deep .mat-calendar.loading {
      opacity: 0.5;
    }

    :host ::ng-deep .mat-calendar-content {
      padding: 0 !important;
    }

    :host ::ng-deep .mat-calendar-table {
      width: 100%;
      border-collapse: collapse;
    }

    :host ::ng-deep button {
      padding: 8px 2px;
    }

    :host ::ng-deep .mat-calendar-body-label {
      visibility: hidden !important;
      padding: 0 !important;
      height: 0 !important;
      line-height: 0 !important;
      font-size: 0 !important;
    }

    :host ::ng-deep .mat-calendar-table-header th {
      font-size: var(--font-size-small);
      font-weight: 500;
      color: var(--color-text-tertiary);
      padding: var(--spacing-x2) 0;
      text-align: center;
    }

    :host ::ng-deep .mat-calendar-table-header-divider {
      display: none;
    }

    :host ::ng-deep .mat-calendar-body-cell {
      height: 90%;
      width: 90%;
    }

    :host ::ng-deep .mat-calendar-body-cell-content {
      font-size: var(--font-size-small) !important;
      font-weight: 400;
      color: var(--color-text-tertiary) !important;
      border-radius: var(--spacing-x2) !important;
      top: 7.5% !important;
      left: 7.5% !important;
      width: 85% !important;
      height: 85% !important;
      line-height: 1 !important;
    }

    :host ::ng-deep .has-issue .mat-calendar-body-cell-content {
      background-color: var(--accessibility-public-bg) !important;
      color: var(--accessibility-public-text-color) !important;
      border-radius: var(--spacing-x2) !important;
      font-weight: 500;
    }

    :host ::ng-deep .has-issue.accessibility-private .mat-calendar-body-cell-content {
      background-color: var(--accessibility-private-bg) !important;
      color: var(--accessibility-private-text-color) !important;
    }

    /* Issue count dots — on the cell so they don't move on hover */
    :host ::ng-deep .mat-calendar-body-cell.multiple-issues.issue-count-2::after {
      content: '••';
      position: absolute;
      top: 65%;
      left: 50%;
      transform: translateX(-50%);
      font-size: calc(10px * var(--accessibility-text-scale, 1));
      line-height: 1;
      color: var(--accessibility-public-text-color);
      letter-spacing: 1px;
      pointer-events: none;
      z-index: 1;
    }

    :host ::ng-deep .mat-calendar-body-cell.multiple-issues.issue-count-3plus::after {
      content: '•••';
      position: absolute;
      top: 65%;
      left: 50%;
      transform: translateX(-50%);
      font-size: calc(10px * var(--accessibility-text-scale, 1));
      line-height: 1;
      color: var(--accessibility-public-text-color);
      letter-spacing: 1px;
      pointer-events: none;
      z-index: 1;
    }

    :host ::ng-deep .mat-calendar-body-cell.has-issue.accessibility-private::after {
      color: var(--accessibility-private-text-color) !important;
    }

    :host ::ng-deep .has-issue:hover .mat-calendar-body-cell-content {
      filter: brightness(0.95);
    }

    :host ::ng-deep .mat-calendar-body-selected {
      background-color: transparent !important;
      box-shadow: none !important;
    }

    :host ::ng-deep .mat-calendar-body-active > .mat-calendar-body-cell-content:not(.mat-calendar-body-selected) {
      background-color: transparent !important;
    }

    :host ::ng-deep .mat-calendar-body-cell:not(.mat-calendar-body-disabled) {
      cursor: pointer;
    }

    :host ::ng-deep .mat-calendar-body-cell:not(.mat-calendar-body-disabled):hover > .mat-calendar-body-cell-content:not(.mat-calendar-body-selected):not(.mat-calendar-body-comparison-identical) {
      background-color: var(--color-bg-light) !important;
      top: 0 !important;
      left: 0 !important;
      width: 100% !important;
      height: 100% !important;
    }

    /* Specificita musi odpovidat obecnemu hover pravidlu vyse (0,6,0), jinak
       vyhraje ono a zelena/amber dlazdice pri hoveru zcerna (1.18:1). */
    :host ::ng-deep .mat-calendar-body-cell.has-issue:not(.mat-calendar-body-disabled):hover > .mat-calendar-body-cell-content:not(.mat-calendar-body-selected):not(.mat-calendar-body-comparison-identical) {
      background-color: var(--accessibility-public-bg) !important;
      color: var(--accessibility-public-text-color) !important;
      filter: brightness(0.95);
    }

    :host ::ng-deep .mat-calendar-body-cell.has-issue.accessibility-private:not(.mat-calendar-body-disabled):hover > .mat-calendar-body-cell-content:not(.mat-calendar-body-selected):not(.mat-calendar-body-comparison-identical) {
      background-color: var(--accessibility-private-bg) !important;
      color: var(--accessibility-private-text-color) !important;
    }

    :host ::ng-deep .mat-calendar-body-today:not(.mat-calendar-body-selected):not(.mat-calendar-body-comparison-identical) {
      border-color: transparent !important;
    }

    /* Preselected date — fill the full cell */
    :host ::ng-deep .mat-calendar-body-cell.preselected-date .mat-calendar-body-cell-content {
      background-color: var(--color-primary) !important;
      color: white !important;
      top: 0 !important;
      left: 0 !important;
      width: 100% !important;
      height: 100% !important;
    }

    /* Preselected ma prednost pred has-issue hover pravidly vyse (0,7,0 / 0,8,0),
       proto musi mit vyssi specificitu - jinak by predvybrane datum s vydanim
       pri hoveru ztratilo modrou a zezelenalo. */
    :host ::ng-deep .mat-calendar-body-cell.preselected-date:hover .mat-calendar-body-cell-content,
    :host ::ng-deep .mat-calendar-body-cell.preselected-date.has-issue:not(.mat-calendar-body-disabled):not(.mat-calendar-body-comparison-identical):hover > .mat-calendar-body-cell-content:not(.mat-calendar-body-selected):not(.mat-calendar-body-comparison-identical) {
      background-color: var(--color-primary-hover) !important;
      color: white !important;
    }

    :host ::ng-deep .mat-calendar-body-cell.preselected-date.multiple-issues::after,
    :host ::ng-deep .mat-calendar-body-cell.preselected-date.has-issue.accessibility-private::after {
      color: white !important;
    }
  `,
})
export class CalendarPopupComponent implements OnInit, OnChanges, OnDestroy, AfterViewInit {
  private adapter = inject(DateAdapter);
  private translate = inject(TranslateService);
  private recordHandler = inject(RecordHandlerService);
  private store = inject(Store);
  private cdr = inject(ChangeDetectorRef);
  private popupPositioningService = inject(PopupPositioningService);

  @Input() year!: string;
  @Input() preselectedDate?: string;
  @Output() dateSelected = new EventEmitter<{ pid: string, year: number }>();
  @Output() closePopup = new EventEmitter<void>();

  // Current view state
  currentMonth = signal(0);
  currentYear = signal(2024);
  currentDate = signal(new Date());
  isLoadingCalendar = signal(false);
  isOpen = false;

  // Data map for current month only
  issueMap = signal(new Map<string, CalendarPopupIssue[]>());

  // Day with more than one issue opens a picker instead of jumping straight to
  // the first one, same as the year calendar (issue #169).
  popupIssues = signal<CalendarPopupIssue[]>([]);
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

  // Set when a month load found no volumes yet, so the retry above knows to fire.
  private awaitingVolumes = false;

  // Always lazy load
  currentMonthIssues = signal<any[]>([]);

  // Real years carried by this periodical (drives the year dropdown).
  // Scoped to the open document: the raw store list can still hold the previously
  // viewed periodical's volumes while a new title loads (issue #169).
  private availableYearsSig = toSignal(this.store.select(selectAvailableYearsForCurrentDocument), { initialValue: [] as any[] });
  // A volume may span two calendar years ("1905-1906"); parseInt on the label
  // would expose only its first year and the second would be unreachable in the
  // dropdown. Expand each volume over the years it actually covers (issue #169).
  availableYearNumbers = computed(() => {
    const years = new Set<number>();

    for (const volume of (this.availableYearsSig() || []) as any[]) {
      const start = parseInt(String(volume['date_range_start.year'] ?? volume.year), 10);
      const end = parseInt(String(volume['date_range_end.year'] ?? volume.year), 10);
      if (!Number.isFinite(start) && !Number.isFinite(end)) continue;

      const from = Number.isFinite(start) ? start : end;
      const to = Number.isFinite(end) ? end : start;
      for (let year = Math.min(from, to); year <= Math.max(from, to); year++) {
        years.add(year);
      }
    }

    return Array.from(years);
  });


  private destroy$ = new Subject<void>();
  private loadingTimeouts = new Map<string, any>();

  @ViewChild(MatCalendar) calendar!: MatCalendar<Date>;

  monthNames: string[] = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];

  constructor() {
    // Init date locale; mat-calendar header uses 'narrow' day names — alias it to 'short'
    // so we get "Po, Út, St…" instead of "P, Ú, S…".
    const originalGetDayOfWeekNames = this.adapter.getDayOfWeekNames.bind(this.adapter);
    this.adapter.getDayOfWeekNames = (style: 'long' | 'short' | 'narrow') =>
      originalGetDayOfWeekNames(style === 'narrow' ? 'short' : style);

    this.adapter.setLocale(this.translate.getCurrentLang());
    this.translate.onLangChange
      .pipe(takeUntil(this.destroy$))
      .subscribe(e => this.adapter.setLocale(e.lang));

    // Set up reactive data loading for current month
    this.setupReactiveDataLoading();
    this.setupVolumeArrivalRetry();
  }

  ngOnInit(): void {
    // Set calendar as open after a small delay to prevent immediate close from click-outside
    setTimeout(() => {
      this.isOpen = true;
    }, 0);
  }

  ngAfterViewInit(): void {
    // Calendar ViewChild is now available
  }

  ngOnChanges(changes: SimpleChanges): void {
    // Handle year changes (including initial setup)
    if (changes['year'] && this.year) {
      const yearNum = parseInt(this.year, 10);
      this.currentYear.set(yearNum);

      // Check if we have a preselected date to determine the starting month
      let startingMonth = 0; // Default to January
      if (this.preselectedDate) {
        const preselectedDateObj = this.parseDate(this.preselectedDate);
        if (preselectedDateObj && preselectedDateObj.getFullYear() === yearNum) {
          startingMonth = preselectedDateObj.getMonth();
        }
      }

      this.currentMonth.set(startingMonth);
      this.updateCurrentDate();
      this.loadCurrentMonthIssues();
      return; // Early return to avoid duplicate processing
    }

    // Handle preselected date changes (only if year didn't change)
    if (changes['preselectedDate'] && this.preselectedDate) {
      this.updateCalendarToPreselectedDate();
    }
  }

  private updateCurrentDate(): void {
    const date = new Date(this.currentYear(), this.currentMonth(), 1);
    this.currentDate.set(date);
  }

  private updateCalendarToPreselectedDate(): void {
    if (!this.preselectedDate) return;

    const preselectedDateObj = this.parseDate(this.preselectedDate);
    if (preselectedDateObj) {
      const newMonth = preselectedDateObj.getMonth();
      const newYear = preselectedDateObj.getFullYear();

      if (newMonth !== this.currentMonth() || newYear !== this.currentYear()) {
        this.isLoadingCalendar.set(true);
        this.currentMonth.set(newMonth);
        this.currentYear.set(newYear);
        this.updateCurrentDate();
        this.loadCurrentMonthIssues(); // Lazy load the new month
      } else {
        setTimeout(() => {
          if (this.calendar) {
            this.calendar.updateTodaysDate();
          }
          this.refreshCalendar();
        }, 0);
      }
    }
  }

  previousMonth(): void {
    const currentM = this.currentMonth();
    const currentY = this.currentYear();

    if (currentM === 0) {
      this.currentMonth.set(11);
      this.currentYear.set(currentY - 1);
    } else {
      this.currentMonth.set(currentM - 1);
    }
    this.updateCurrentDate();
    this.navigateCalendar();
    this.loadCurrentMonthIssues();
  }

  nextMonth(): void {
    const currentM = this.currentMonth();
    const currentY = this.currentYear();

    if (currentM === 11) {
      this.currentMonth.set(0);
      this.currentYear.set(currentY + 1);
    } else {
      this.currentMonth.set(currentM + 1);
    }
    this.updateCurrentDate();
    this.navigateCalendar();
    this.loadCurrentMonthIssues();
  }

  private navigateCalendar(): void {
    // Programmatically navigate the Material Calendar to the current month/year
    if (this.calendar) {
      this.calendar.activeDate = new Date(this.currentYear(), this.currentMonth(), 1);
      // Force the calendar to update its view
      this.cdr.detectChanges();
    }
  }

  private refreshCalendar(): void {
    // Force change detection to update calendar display
    this.cdr.detectChanges();
  }


  // Utility: parse a publication date, tolerating day ranges (see issue #166).
  parseDate(str: string): Date | null {
    return parseIssueDateStr(str);
  }

  formatDateKey(date: Date): string {
    return formatLocalDateKey(date);
  }


  dateClass = (date: Date): string => {
    const dateKey = this.formatDateKey(date);
    let classes = '';

    // Check if this is the preselected date
    if (this.preselectedDate) {
      const preselectedDateObj = this.parseDate(this.preselectedDate);
      if (preselectedDateObj && this.formatDateKey(preselectedDateObj) === dateKey) {
        classes += ' preselected-date';
      }
    }

    // Get current issues from the issueMap signal
    const currentIssueMap = this.issueMap();
    const issues = currentIssueMap.get(dateKey);

    if (issues && issues.length > 0) {
      const hasLockedIssue = issues.some(issue =>
        this.recordHandler.isRecordLocked(issue.licenses || []),
      );

      classes += ' has-issue';
      if (issues.length > 1) {
        classes += ' multiple-issues';
        if (issues.length === 2) {
          classes += ' issue-count-2';
        } else {
          classes += ' issue-count-3plus';
        }
      }
      classes += ` accessibility-${hasLockedIssue ? 'private' : 'public'}`;
    }

    return classes.trim();
  };

  onDateSelected(date: Date | null): void {
    if (!date) return;
    const issues = this.issueMap().get(this.formatDateKey(date));
    if (!issues || issues.length === 0) return;

    // More than one issue on the day: let the user pick instead of silently
    // opening the first one (issue #169).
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

    this.dateSelected.emit({
      pid: issues[0].pid,
      year: date.getFullYear()
    });
  }

  onCalendarClick(event: MouseEvent): void {
    this.pendingClickEvent = event;
  }

  closeIssuesPopup(): void {
    this.issuesPopupState.closePopup();
    this.popupIssues.set([]);
  }

  // PopupPositioningService positions relative to event.target. For mat-calendar
  // clicks the target is usually an inner span; align to the whole day cell.
  private synthesizeCellTrigger(event: Event): Event {
    const target = event.target as HTMLElement | null;
    const cell = target?.closest('.mat-calendar-body-cell') as HTMLElement | null;
    if (!cell) return event;
    return { ...event, target: cell } as unknown as Event;
  }

  private toRecordItem(issue: CalendarPopupIssue, mutationalEdition = false): RecordItem {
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
      model: (issue.model as DocumentTypeEnum) ?? '',
      licenses: issue.licenses || [],
      className: 'card--fluid',
      showFavoriteButton: false,
      showAccessibilityBadge: true,
    };
  }

  // The day-issues popup renders outside the click-outside host (it has to escape
  // the dropdown's transform), so a click inside it looks "outside" to the
  // directive. Treat it as part of the calendar, otherwise picking an issue tears
  // the calendar down before the record item can handle the click.
  onClickOutside(event?: MouseEvent | void): void {
    const target = (event as MouseEvent | undefined)?.target as HTMLElement | null;
    if (target?.closest('.issues-popup-wrapper')) {
      return;
    }
    this.close();
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.closeIssuesPopup();
    this.closePopup.emit();
  }

  onMonthYearChange(change: MonthYearChange): void {
    this.currentMonth.set(change.month);
    this.currentYear.set(change.year);
    this.updateCurrentDate();
    this.navigateCalendar();
    this.loadCurrentMonthIssues();
  }


  /**
   * Retry the month load once the periodical's volumes arrive.
   *
   * The calendar can be opened before `availableYears` is in the store - straight
   * after navigating to an issue, the volumes request may still be in flight.
   * `loadCurrentMonthIssues` then finds no volume to ask, gives up, and nothing
   * ever calls it again: the calendar stayed empty until the user closed and
   * reopened it (issue #169). Watch the volume list and load once it can answer.
   */
  private setupVolumeArrivalRetry(): void {
    // Watch the raw volume list rather than a year-bound selector: the year is
    // only known once ngOnChanges runs, which is after the constructor.
    this.store.select(selectAvailableYearsForCurrentDocument)
      .pipe(
        takeUntil(this.destroy$),
        distinctUntilChanged((prev, curr) => JSON.stringify(prev) === JSON.stringify(curr)),
      )
      .subscribe(() => {
        if (!this.awaitingVolumes) return;
        if (this.volumesForCurrentYear().length === 0) return;
        this.awaitingVolumes = false;
        this.loadCurrentMonthIssues();
      });
  }

  private setupReactiveDataLoading(): void {
    // Much simpler approach: just listen to the entire periodical state
    // but add a flag to prevent duplicate processing
    this.store.select(selectPeriodicalState)
      .pipe(
        takeUntil(this.destroy$),
        distinctUntilChanged((prev, curr) => {
          // Only trigger if monthIssues actually changed
          return JSON.stringify(prev?.monthIssues) === JSON.stringify(curr?.monthIssues);
        })
      )
      .subscribe((state) => {
        // Repaint on every monthIssues change, not only while the spinner is up.
        // A season-spanning year is answered by two volumes: the first response
        // used to clear the loading flag, and the second one was then ignored -
        // half the year stayed missing until the calendar was reopened.
        if (state?.monthIssues) {
          this.updateCurrentMonthFromStore();
        }
      });
  }

  /** Volumes covering the displayed year; a season-spanning year has two. */
  private volumesForCurrentYear(): string[] {
    let uuids: string[] = [];
    this.store.select(selectPidsCoveringYear(this.currentYear().toString()))
      .pipe(take(1))
      .subscribe(pids => {
        uuids = (pids as string[]) || [];
      });
    return uuids;
  }

  private updateCurrentMonthFromStore(): void {
    const year = this.currentYear();
    const month = this.currentMonth() + 1;

    // The month cache is scoped per volume, so read it under every volume that
    // covers the displayed year. Without a volume there is nothing cached to show.
    const volumeUuids = this.volumesForCurrentYear();

    if (volumeUuids.length === 0) {
      this.currentMonthIssues.set([]);
      this.issueMap.set(new Map());
      this.isLoadingCalendar.set(false);
      return;
    }

    // Keep the spinner up until every covering volume has answered, so a
    // half-loaded season-spanning year does not read as a finished one.
    let stillLoading = false;
    this.store.select(selectPeriodicalState).pipe(take(1)).subscribe(state => {
      stillLoading = volumeUuids.some(uuid => {
        const key = monthCacheKey(uuid, year, month);
        return !!state?.monthLoading[key] || !(key in (state?.monthIssues || {}));
      });
    });

    // Merge what the store holds for each covering volume, de-duplicated by pid:
    // a month near the volume boundary can legitimately be answered by both.
    const byPid = new Map<string, any>();
    for (const uuid of volumeUuids) {
      this.store.select(selectMonthIssues(uuid, year, month))
        .pipe(take(1))
        .subscribe(issues => {
          for (const issue of (issues as any[])) {
            if (issue?.pid) byPid.set(issue.pid, issue);
          }
        });
    }
    const currentData = Array.from(byPid.values());

    // Always clear loading state when data arrives, even if empty

    if (currentData.length > 0) {
      this.currentMonthIssues.set(currentData);
      this.updateIssueMapForMonth(currentData);
    } else {
      this.issueMap.set(new Map())
    }
    this.isLoadingCalendar.set(stillLoading);

  }


  // Always lazy load current month
  loadCurrentMonthIssues(): void {

    const year = this.currentYear();
    const month = this.currentMonth() + 1; // Convert 0-based to 1-based month
    const monthKey = `${year}-${month}`;

    // Clear any existing timeout for this month
    if (this.loadingTimeouts.has(monthKey)) {
      clearTimeout(this.loadingTimeouts.get(monthKey));
    }

    // Set loading state
    this.isLoadingCalendar.set(true);

    // Debounce the loading to prevent rapid calls
    const timeoutId = setTimeout(() => {
      this.loadingTimeouts.delete(monthKey);

      // Get current state and dispatch if needed. A season-spanning year is split
      // across two volumes, so the month has to be asked of each of them.
      const uuids = this.volumesForCurrentYear();

      if (uuids.length === 0) {
        // The volumes have not arrived yet; setupVolumeArrivalRetry() will call
        // us again as soon as they do.
        console.warn(`No volume UUID found for year ${year} yet, waiting for volumes`);
        this.awaitingVolumes = true;
        this.isLoadingCalendar.set(false);
        return;
      }

      // Check current state by looking at the raw store data
      this.store.select(selectPeriodicalState).pipe(take(1)).subscribe(state => {
        const pending = uuids.filter(uuid => {
          const key = monthCacheKey(uuid, year, month);
          return !(key in (state?.monthIssues || {})) && !state?.monthLoading[key];
        });

        const monthIssues = uuids.flatMap(uuid => state?.monthIssues[monthCacheKey(uuid, year, month)] ?? []);

        if (pending.length > 0) {
          // Not cached and not loading - dispatch a request per missing volume.
          for (const uuid of pending) {
            this.store.dispatch(loadMonthIssues({
              parentVolumeUuid: uuid,
              year,
              month,
            }));
          }
          // Keep loading state - it will be cleared when data arrives via reactive subscription
        } else {
          // Data already exists or is loading, clear loading state
          this.isLoadingCalendar.set(false);

          if (monthIssues.length > 0) {
            // Update calendar with existing issues
            this.currentMonthIssues.set(monthIssues);
            this.updateIssueMapForMonth(monthIssues);
          } else {
            // Clear calendar for empty month (including cached empty data)
            this.currentMonthIssues.set([]);
            this.issueMap.set(new Map());
          }
        }
      });
    }, 100); // 100ms debounce

    this.loadingTimeouts.set(monthKey, timeoutId);
  }

  private updateIssueMapForMonth(items: any[]): void {
    const map = new Map<string, CalendarPopupIssue[]>();

    for (const item of items) {
      const date = parseIssueStartDate(item);
      if (!date || !item.pid) continue;

      const key = this.formatDateKey(date);
      const issueData: CalendarPopupIssue = {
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

    // Force calendar to update its date classes
    setTimeout(() => {
      if (this.calendar) {
        this.calendar.updateTodaysDate();
      }
      this.refreshCalendar();
    }, 20);
  }

  ngOnDestroy(): void {
    // Clear all pending timeouts
    this.loadingTimeouts.forEach(timeoutId => clearTimeout(timeoutId));
    this.loadingTimeouts.clear();

    // Close our own popup rather than calling the service's cleanup(): the
    // service is a root singleton holding a single click-outside listener, so
    // cleanup() would also detach a listener belonging to another popup.
    this.closeIssuesPopup();

    this.destroy$.next();
    this.destroy$.complete();
  }

}
