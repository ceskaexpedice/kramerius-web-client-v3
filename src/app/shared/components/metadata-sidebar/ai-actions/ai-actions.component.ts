import { Component, inject, output } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { TtsService } from '../../../services/tts.service';
import { AiPanelService } from '../../../services/ai-panel.service';
import { DetailViewService } from '../../../../modules/detail-view-page/services/detail-view.service';
import { UserService } from '../../../services/user.service';
import { SettingsService } from '../../../../modules/settings/settings.service';
import { DocumentInfoService } from '../../../services/document-info.service';
import { AuthService } from '../../../../core/auth/auth.service';
import { IIIFViewerService } from '../../../services/iiif-viewer.service';
import { TextRegion } from '../../../services/alto.service';
import { CdkTooltipDirective } from '../../../directives/cdk-tooltip';

export type AiDisabledReason = 'no-access' | 'license' | 'no-text' | 'unavailable';

@Component({
  selector: 'app-ai-actions',
  standalone: true,
  imports: [TranslatePipe, CdkTooltipDirective],
  templateUrl: './ai-actions.component.html',
  styleUrl: './ai-actions.component.scss'
})
export class AiActionsComponent {

  ttsService = inject(TtsService);
  aiPanelService = inject(AiPanelService);
  private detailViewService = inject(DetailViewService);
  userService = inject(UserService);
  private authService = inject(AuthService);
  private settingsService = inject(SettingsService);
  documentInfoService = inject(DocumentInfoService);
  private iiifViewerService = inject(IIIFViewerService);

  /**
   * An action was started (reading, translation, summary). The mobile detail
   * closes its bottom panel on it: the panel covered the output (#161).
   */
  readonly actionStarted = output<void>();

  /**
   * Whether the page has any OCR to work with.
   *
   * Read-aloud, translation and summarisation all need only the words, and
   * `AltoService` falls back to the plain `/ocr/text` datastream when a page has
   * no ALTO — so gating these on ALTO alone disabled them on pages whose text was
   * available all along. In a CDK document held by several libraries the same
   * page exists once per source and one copy can have ALTO where another has only
   * the text, so this is a real state, not a theoretical one.
   *
   * ALTO remains required for coordinates (search highlighting in the scan, and
   * the highlight that follows read-aloud), which degrade on their own.
   */
  get textAvailable(): boolean {
    return this.documentInfoService.hasAlto() || this.documentInfoService.hasOcrText();
  }

  /**
   * Whether the licences allow working with the page's text.
   *
   * Goes through `DetailViewService.isActionAllowed`, the same gate as text
   * selection, copying and the text export. The component used to keep its own
   * rule ("some licence must have `text: true`"), under which a licence id
   * missing from `config-licenses.json` denied the AI actions on a page the rest
   * of the detail treated as open.
   */
  get textActionAllowed(): boolean {
    return this.detailViewService.isActionAllowed('text');
  }

  /**
   * Whether the reader may see the page at all — the same condition that puts
   * the access-denied screen in place of the viewer. A page that is not served
   * has an empty `providedByLicenses`, so the licence gate falls back to the
   * static licences, and a licence missing from the config denies nothing: the
   * actions stayed on next to "you do not have access".
   */
  get pageAccessible(): boolean {
    return this.documentInfoService.canAccessDocument(this.detailViewService.document?.licences);
  }

  get actionsDisabled(): boolean {
    return !this.pageAccessible || !this.textAvailable || !this.textActionAllowed;
  }

  /**
   * Why the actions are off, for the note under them. `null` while there is
   * nothing to explain: the actions are on, or the page info is still loading.
   *
   * While the next page (or another library's copy) is loading, the service
   * still holds the previous page's info, so no reason is given until the new
   * one lands — otherwise the previous page's note stayed up during the switch.
   */
  get disabledReason(): AiDisabledReason | null {
    const state = this.documentInfoService.state();
    if (state === 'INITIAL' || state === 'LOADING') return null;
    if (state === 'LOADED' && !this.pageAccessible) return 'no-access';
    if (!this.textActionAllowed) return 'license';
    if (this.textAvailable) return null;
    if (state === 'ERROR') return 'unavailable';
    if (state !== 'LOADED') return null;
    return 'no-text';
  }

  /**
   * Copyright has its own note; every other reason (no OCR, page info that
   * failed to load, no access) shares one about missing metadata.
   */
  get disabledNoteKey(): string | null {
    const reason = this.disabledReason;
    if (!reason) return null;
    return reason === 'license' ? 'ai.disabled-license' : 'ai.disabled-missing-data';
  }

  openReadingSettings(event: Event): void {
    event.stopPropagation();
    this.settingsService.openSettingsDialog('reading');
  }

  login(): void {
    // Carries the full router URL (incl. ?page=) so the user comes back to the
    // page they were on rather than the first page of the document.
    this.authService.startLogin();
  }

  onRead(): void {
    if (!this.userService.isLoggedIn || this.actionsDisabled) return;
    const pid = this.detailViewService.currentPagePid;
    if (!pid) return;

    if (this.ttsService.isReading()) {
      this.ttsService.stop();
    } else {
      this.ttsService.startReading(pid, this.detailViewService.document?.uuid, this.selectedRegion());
      this.actionStarted.emit();
    }
  }

  onTranslate(): void {
    if (!this.userService.isLoggedIn || this.actionsDisabled) return;
    const pid = this.detailViewService.currentPagePid;
    if (!pid) return;
    this.aiPanelService.showTranslation(pid, undefined, this.selectedRegion());
    this.actionStarted.emit();
  }

  onSummarize(): void {
    if (!this.userService.isLoggedIn || this.actionsDisabled) return;
    const pid = this.detailViewService.currentPagePid;
    if (!pid) return;
    this.aiPanelService.showSummary(pid, this.selectedRegion());
    this.actionStarted.emit();
  }

  /**
   * The area selected on the scan, if any.
   *
   * With a selection on screen the reader means that area, not the page: the
   * sidebar actions used to ignore it and translate the whole page, which came
   * back as other articles the reader never selected.
   */
  private selectedRegion(): TextRegion | null {
    return this.iiifViewerService.getSelectedRegion();
  }
}
