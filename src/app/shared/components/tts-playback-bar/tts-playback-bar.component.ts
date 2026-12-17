import { ChangeDetectionStrategy, Component, DestroyRef, HostListener, Input, NgZone, computed, effect, inject, signal, untracked } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { TtsService } from '../../services/tts.service';
import { AccessibilityService } from '../../services/accessibility.service';
import { DetailViewService } from '../../../modules/detail-view-page/services/detail-view.service';
import { SettingsService } from '../../../modules/settings/settings.service';
import { TRANSLATION_LANGUAGES } from '../../translation/translation-languages';
import { CdkTooltipDirective } from '../../directives/cdk-tooltip';

/**
 * The one read-aloud player of the viewer: shown while reading, whatever the
 * viewer is doing (page or selected area, AI panel open or closed, book mode,
 * phone). Says what is read, and whether a machine translation is read instead
 * of the original.
 *
 * Like the previous client's sound controls it gets out of the way while the
 * reader is inactive, with the same timing as the viewer controls column
 * (`ViewerControls`) - but instead of vanishing it collapses to its "now
 * playing" icon, so it is still plain that something is being read, and where
 * to tap to stop it. Any move, key or tap (or a click on the icon) opens it
 * again. It stays open while the audio is loading (as in the previous client)
 * and while playback waits for a tap, which the reader has to see to get any
 * sound at all.
 */
@Component({
  selector: 'app-tts-playback-bar',
  standalone: true,
  imports: [TranslatePipe, CdkTooltipDirective],
  templateUrl: './tts-playback-bar.component.html',
  styleUrl: './tts-playback-bar.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.placement-bottom]': "placement === 'bottom'",
  },
})
export class TtsPlaybackBarComponent {
  readonly tts = inject(TtsService);
  private detailViewService = inject(DetailViewService, { optional: true });
  private settingsService = inject(SettingsService);
  private accessibility = inject(AccessibilityService);
  private zone = inject(NgZone);

  /** Top of the viewer by default; bottom where the top is taken (AI panel alone). */
  @Input() placement: 'top' | 'bottom' = 'top';

  /** Same delays as the viewer controls column, so both fade together. */
  static readonly IDLE_DELAY_MS = 4000;
  static readonly TOUCH_IDLE_DELAY_MS = 6000;

  /** Collapsed to the icon because the reader has been inactive. */
  readonly idle = signal(false);

  /** States the reader must see whatever they are doing. */
  readonly pinned = computed(() => this.tts.loading() || this.tts.playbackBlocked());

  private pointerInside = false;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  /** "page 3" for a whole page; the page's printed number where it has one. */
  readonly pageLabel = computed(() => {
    const pid = this.tts.currentPagePid();
    const pages = this.detailViewService?.pages ?? [];
    const index = pages.findIndex(p => p.pid === pid);
    if (index < 0) return '';
    const page = pages[index];
    return (page['page.number'] || page.number || String(index + 1)).trim();
  });

  readonly translatedToName = computed(() => {
    const code = this.tts.translatedTo();
    if (!code) return null;
    return TRANSLATION_LANGUAGES.find(l => l.code === code)?.name ?? code;
  });

  readonly playPauseKey = computed(() =>
    this.tts.playbackBlocked() ? 'ai.tts-blocked' : this.tts.isPaused() ? 'ai.tts-resume' : 'ai.tts-pause');

  constructor() {
    // Starting, pausing or any change of state shows the player and starts the
    // countdown again, so a change is never made while it is out of sight.
    effect(() => {
      this.tts.isReading();
      this.tts.isPaused();
      this.pinned();
      // Untracked: wake() reads `idle`, and fading out must not count as a change.
      untracked(() => this.wake());
    });
    inject(DestroyRef).onDestroy(() => this.clearIdleTimer());
  }

  /** The collapsed icon was clicked: open the controls and start counting again. */
  expand(): void {
    this.wake();
  }

  onPlayPause(): void {
    this.tts.togglePlayPause();
  }

  onStop(): void {
    this.tts.stop();
  }

  onSettings(): void {
    this.settingsService.openSettingsDialog('reading');
  }

  @HostListener('document:mousemove')
  @HostListener('document:wheel')
  @HostListener('document:keydown')
  onActivity(): void {
    if (!this.tts.isReading()) return;
    this.wake();
  }

  /** A finger on the page shows the player and holds it for the whole gesture. */
  @HostListener('document:touchstart')
  onTouchStart(): void {
    if (!this.tts.isReading()) return;
    this.clearIdleTimer();
    this.setIdle(false);
  }

  @HostListener('document:touchend')
  @HostListener('document:touchcancel')
  onTouchEnd(): void {
    this.scheduleIdle();
  }

  /** Never collapses under a pointer aiming at a button (mouse only; see ViewerControls). */
  @HostListener('mouseenter')
  onPointerEnter(): void {
    if (this.isTouchOnly) return;
    this.holdOpen();
  }

  @HostListener('mouseleave')
  onPointerLeave(): void {
    this.pointerInside = false;
    this.scheduleIdle();
  }

  /** Keyboard and assistive tech keep it open while focus is inside. */
  @HostListener('focusin')
  onFocusIn(): void {
    this.holdOpen();
  }

  @HostListener('focusout')
  onFocusOut(): void {
    this.onPointerLeave();
  }

  private holdOpen(): void {
    this.pointerInside = true;
    this.clearIdleTimer();
    this.setIdle(false);
  }

  private wake(): void {
    this.setIdle(false);
    this.scheduleIdle();
  }

  private setIdle(value: boolean): void {
    if (this.idle() !== value) this.zone.run(() => this.idle.set(value));
  }

  private scheduleIdle(): void {
    this.clearIdleTimer();
    if (this.pointerInside || this.prefersReducedMotion) return;
    this.zone.runOutsideAngular(() => {
      this.idleTimer = setTimeout(() => this.setIdle(true), this.idleDelay);
    });
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private get isTouchOnly(): boolean {
    return typeof window !== 'undefined'
      && !!window.matchMedia?.('(hover: none), (pointer: coarse)').matches;
  }

  private get idleDelay(): number {
    return this.isTouchOnly ? TtsPlaybackBarComponent.TOUCH_IDLE_DELAY_MS : TtsPlaybackBarComponent.IDLE_DELAY_MS;
  }

  private get prefersReducedMotion(): boolean {
    return this.accessibility.settings().reduceMotion
      || (typeof window !== 'undefined'
        && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  }
}
