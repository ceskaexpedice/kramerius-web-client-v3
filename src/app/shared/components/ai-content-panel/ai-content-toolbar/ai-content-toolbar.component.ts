import { Component, inject, Input, Output, EventEmitter, signal, computed, ElementRef, DestroyRef, afterNextRender } from '@angular/core';
import { CommonModule, NgTemplateOutlet } from '@angular/common';
import { TranslatePipe } from '@ngx-translate/core';
import { AiPanelService } from '../../../services/ai-panel.service';
import { TtsService } from '../../../services/tts.service';
import { LanguageSelectComponent } from '../../language-select/language-select.component';
import { MatSlideToggle } from '@angular/material/slide-toggle';
import { TRANSLATION_LANGUAGES } from '../../../translation/translation-languages';
import { copyTextToClipboard } from '../../../misc/misc-functions';
import { DetailViewService } from '../../../../modules/detail-view-page/services/detail-view.service';
import { CdkTooltipDirective } from '../../../directives/cdk-tooltip';
import { ClickOutsideDirective } from '../../../directives/click-outside/click-outside.directive';
import { BreakpointService } from '../../../services/breakpoint.service';

@Component({
  selector: 'app-ai-content-toolbar',
  standalone: true,
  imports: [CommonModule, TranslatePipe, LanguageSelectComponent, MatSlideToggle, CdkTooltipDirective, NgTemplateOutlet, ClickOutsideDirective],
  templateUrl: './ai-content-toolbar.component.html',
  styleUrl: './ai-content-toolbar.component.scss'
})
export class AiContentToolbarComponent {
  aiPanelService = inject(AiPanelService);
  ttsService = inject(TtsService);
  private breakpointService = inject(BreakpointService);
  private detailViewService = inject(DetailViewService, { optional: true });

  @Input() isFullscreen: boolean = false;

  @Output() fullscreenToggle = new EventEmitter<void>();
  @Output() closePanel = new EventEmitter<void>();

  translationLanguages = TRANSLATION_LANGUAGES;

  /** Below this toolbar width the full row (toggle + 4 view buttons + reading + close) does not fit. */
  static readonly COMPACT_BELOW_PX = 480;

  private readonly width = signal<number | null>(null);

  /**
   * Compact layout (view actions in a "more" popover) keeps the
   * toolbar on one row. Phones always get it; on desktop it follows the panel's
   * own width, since the AI panel is a narrow column there.
   */
  compact = computed(() => {
    const width = this.width();
    return this.breakpointService.isMobile() || (width !== null && width < AiContentToolbarComponent.COMPACT_BELOW_PX);
  });

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      if (typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(([entry]) => this.width.set(entry.contentRect.width));
      observer.observe(host);
      destroyRef.onDestroy(() => observer.disconnect());
    });
  }

  /** Whether the mobile "more" popover (font size, fullscreen, copy) is open. */
  moreOpen = signal(false);

  get headerKey(): string {
    const type = this.aiPanelService.contentType();
    if (type === 'translation') return 'ai.translation-result';
    if (type === 'summary') return 'ai.summary-result';
    if (type === 'text') return 'ai.selected-text';
    return 'ai';
  }

  toggleOriginal(): void {
    this.aiPanelService.toggleOriginal();
  }

  increaseFontSize(): void {
    this.aiPanelService.increaseFontSize();
  }

  decreaseFontSize(): void {
    this.aiPanelService.decreaseFontSize();
  }

  /**
   * Whether "copy to clipboard" may be offered for the current document.
   *
   * This button writes the text straight to the clipboard, so it bypasses both
   * halves of the `appNoTextCopy` protection on the panel body (`user-select`
   * and the cancelled `copy`/`cut` events). Leaving it enabled under
   * `text: false` would hand over in one click exactly what those blocks
   * prevent — so it goes away with them.
   */
  get canCopyContent(): boolean {
    return this.detailViewService?.isActionAllowed('text') ?? true;
  }

  copyContent(): void {
    this.moreOpen.set(false);
    if (!this.canCopyContent) return;
    const content = this.aiPanelService.content();
    if (content) {
      copyTextToClipboard(content);
    }
  }

  onLangChange(code: string): void {
    if (code !== this.aiPanelService.targetLanguage()) {
      this.aiPanelService.retranslate(code);
    }
  }

  onSummaryLangChange(code: string): void {
    if (code !== this.aiPanelService.summaryLanguage()) {
      this.aiPanelService.resummarize(code);
    }
  }

  onTtsPlayPause(): void {
    this.ttsService.togglePlayPause();
  }

  onTtsStop(): void {
    this.ttsService.stop();
  }

  onFullscreen(): void {
    this.moreOpen.set(false);
    this.fullscreenToggle.emit();
  }

  onClose(): void {
    if (this.isFullscreen) {
      this.fullscreenToggle.emit();
    } else {
      this.closePanel.emit();
    }
  }
}
