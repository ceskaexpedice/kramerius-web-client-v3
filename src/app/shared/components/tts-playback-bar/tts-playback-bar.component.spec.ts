import { TestBed, fakeAsync, tick, discardPeriodicTasks } from '@angular/core/testing';
import { signal } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { TtsPlaybackBarComponent } from './tts-playback-bar.component';
import { TtsService } from '../../services/tts.service';
import { DetailViewService } from '../../../modules/detail-view-page/services/detail-view.service';
import { SettingsService } from '../../../modules/settings/settings.service';
import { AccessibilityService } from '../../services/accessibility.service';

describe('TtsPlaybackBarComponent', () => {
  let tts: {
    isReading: ReturnType<typeof signal<boolean>>;
    isPaused: ReturnType<typeof signal<boolean>>;
    playbackBlocked: ReturnType<typeof signal<boolean>>;
    loading: ReturnType<typeof signal<boolean>>;
    readingSelection: ReturnType<typeof signal<boolean>>;
    translatedTo: ReturnType<typeof signal<string | null>>;
    currentPagePid: ReturnType<typeof signal<string | null>>;
    togglePlayPause: jasmine.Spy;
    stop: jasmine.Spy;
  };
  let openSettingsDialog: jasmine.Spy;
  let reduceMotion = false;

  afterEach(() => reduceMotion = false);

  function setup() {
    // A desktop with a mouse and no motion preference; the runner itself may report otherwise.
    spyOn(window, 'matchMedia').and.returnValue({ matches: false } as MediaQueryList);
    tts = {
      isReading: signal(true),
      isPaused: signal(false),
      playbackBlocked: signal(false),
      loading: signal(false),
      readingSelection: signal(false),
      translatedTo: signal<string | null>(null),
      currentPagePid: signal<string | null>('p2'),
      togglePlayPause: jasmine.createSpy('togglePlayPause'),
      stop: jasmine.createSpy('stop'),
    };
    openSettingsDialog = jasmine.createSpy('openSettingsDialog');
    TestBed.configureTestingModule({
      imports: [TtsPlaybackBarComponent, TranslateModule.forRoot()],
      providers: [
        { provide: TtsService, useValue: tts },
        { provide: DetailViewService, useValue: { pages: [
          { pid: 'p1', 'page.number': '1' },
          { pid: 'p2', 'page.number': '[2]' },
        ] } },
        { provide: SettingsService, useValue: { openSettingsDialog } },
        { provide: AccessibilityService, useValue: { settings: signal({ reduceMotion }) } },
      ],
    });
    const fixture = TestBed.createComponent(TtsPlaybackBarComponent);
    fixture.detectChanges();
    return fixture;
  }

  const q = (f: any, sel: string): HTMLElement | null => f.nativeElement.querySelector(sel);
  const text = (f: any) => (f.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ');

  it('is hidden when nothing is read', () => {
    const f = setup();
    tts.isReading.set(false);
    f.detectChanges();
    expect(q(f, '.tts-bar')).toBeNull();
  });

  it('names the page being read by its printed number', () => {
    const f = setup();
    expect(f.componentInstance.pageLabel()).toBe('[2]');
    expect(text(f)).toContain('ai.tts-reading-page');
  });

  it('says when a selected area is read', () => {
    const f = setup();
    tts.readingSelection.set(true);
    f.detectChanges();
    expect(text(f)).toContain('ai.tts-reading-selection');
  });

  it('shows a spinner while the audio is on its way', () => {
    const f = setup();
    tts.loading.set(true);
    f.detectChanges();
    expect(q(f, '.tts-bar__spinner')).not.toBeNull();
    expect(text(f)).toContain('ai.tts-loading');
  });

  it('spells out a blocked start instead of relying on a tooltip', () => {
    const f = setup();
    tts.playbackBlocked.set(true);
    tts.isPaused.set(true);
    f.detectChanges();
    expect(q(f, '.tts-bar__state')!.textContent).toContain('ai.tts-blocked');
    expect(q(f, '.tts-bar.blocked')).not.toBeNull();
  });

  it('marks a machine translation with the language name', () => {
    const f = setup();
    tts.translatedTo.set('sk');
    f.detectChanges();
    expect(f.componentInstance.translatedToName()).toBe('Slovenčina');
    expect(q(f, '.tts-bar__translated')).not.toBeNull();
  });

  it('pauses, stops and opens the reading settings', () => {
    const f = setup();
    const buttons = f.nativeElement.querySelectorAll('.tts-bar__actions button') as NodeListOf<HTMLButtonElement>;
    buttons[0].click();
    buttons[1].click();
    buttons[2].click();
    expect(tts.togglePlayPause).toHaveBeenCalled();
    expect(tts.stop).toHaveBeenCalled();
    expect(openSettingsDialog).toHaveBeenCalledWith('reading');
  });

  describe('collapsing while the reader is inactive', () => {
    const delay = TtsPlaybackBarComponent.IDLE_DELAY_MS;
    const faded = (f: any) => !!q(f, '.tts-bar--idle');
    const settle = (f: any, ms: number) => { tick(ms); f.detectChanges(); };

    it('fades out after the delay and comes back on a mouse move', fakeAsync(() => {
      const f = setup();
      settle(f, delay - 100);
      expect(faded(f)).toBe(false);
      settle(f, 200);
      expect(faded(f)).toBe(true);

      document.dispatchEvent(new MouseEvent('mousemove'));
      f.detectChanges();
      expect(faded(f)).toBe(false);
      settle(f, delay + 100);
      expect(faded(f)).toBe(true);
      discardPeriodicTasks();
    }));

    it('collapses to the playing icon, which opens the controls again', fakeAsync(() => {
      const f = setup();
      expect(q(f, '.tts-bar__expand')).toBeNull();
      settle(f, delay + 100);
      expect(q(f, '.tts-bar__eq')).not.toBeNull();
      const expand = q(f, '.tts-bar__expand')!;
      expect(expand.getAttribute('aria-label')).toBe('ai.tts-show-controls');

      expand.click();
      f.detectChanges();
      expect(faded(f)).toBe(false);
      expect(q(f, '.tts-bar__expand')).toBeNull();
      discardPeriodicTasks();
    }));

    it('comes back on a key or a touch', fakeAsync(() => {
      const f = setup();
      settle(f, delay + 100);
      document.dispatchEvent(new KeyboardEvent('keydown'));
      f.detectChanges();
      expect(faded(f)).toBe(false);

      settle(f, delay + 100);
      document.dispatchEvent(new Event('touchstart'));
      f.detectChanges();
      expect(faded(f)).toBe(false);
      discardPeriodicTasks();
    }));

    it('stays while the audio is loading and while playback waits for a tap', fakeAsync(() => {
      const f = setup();
      tts.loading.set(true);
      settle(f, delay + 100);
      expect(faded(f)).toBe(false);

      tts.loading.set(false);
      tts.playbackBlocked.set(true);
      settle(f, delay + 100);
      expect(faded(f)).toBe(false);
      discardPeriodicTasks();
    }));

    it('shows itself again when the state changes, e.g. on pause', fakeAsync(() => {
      const f = setup();
      settle(f, delay + 100);
      expect(faded(f)).toBe(true);

      tts.isPaused.set(true);
      f.detectChanges();
      expect(faded(f)).toBe(false);
      discardPeriodicTasks();
    }));

    it('does not fade under the pointer or with focus inside', fakeAsync(() => {
      const f = setup();
      f.debugElement.triggerEventHandler('mouseenter', {});
      settle(f, delay * 2);
      expect(faded(f)).toBe(false);

      f.debugElement.triggerEventHandler('mouseleave', {});
      f.debugElement.triggerEventHandler('focusin', {});
      settle(f, delay * 2);
      expect(faded(f)).toBe(false);
      discardPeriodicTasks();
    }));

    it('never fades for a reader who asked for less motion', fakeAsync(() => {
      reduceMotion = true;
      const f = setup();
      settle(f, delay * 2);
      expect(faded(f)).toBe(false);
      discardPeriodicTasks();
    }));
  });
});
