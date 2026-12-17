import { Injectable, inject, signal, computed } from '@angular/core';
import { AltoService, AltoTextBlock, TextRegion } from './alto.service';
import { AiApiService, TtsProvider, isQuotaExceeded } from './ai-api.service';
import { AiPanelService } from './ai-panel.service';
import { DetailViewService } from '../../modules/detail-view-page/services/detail-view.service';
import { IIIFViewerService } from './iiif-viewer.service';
import { SettingsService } from '../../modules/settings/settings.service';
import { ToastService } from './toast.service';
import { AppTranslationService } from '../translation/app-translation.service';
import { TtsVoiceEntry } from '../../modules/settings/settings.model';
import { Observable, of } from 'rxjs';
import { filter, skip, take, switchMap } from 'rxjs/operators';

@Injectable({ providedIn: 'root' })
export class TtsService {

  private altoService = inject(AltoService);
  private aiApiService = inject(AiApiService);
  private detailViewService = inject(DetailViewService);
  private iiifViewerService = inject(IIIFViewerService);
  private settingsService = inject(SettingsService);
  private toastService = inject(ToastService);
  private aiPanelService = inject(AiPanelService);
  private appTranslation = inject(AppTranslationService);

  private audio = new Audio();
  private prefetchedAudio: string | null = null;
  private prefetchingBlockIndex = -1;
  private isPlayingBlock = false;
  /** True once playback has been unlocked by a user gesture (mobile autoplay policy). */
  private audioUnlocked = false;
  /**
   * Consecutive blocks that failed to produce audio. Advancing on failure is what
   * lets reading skip an unreadable block, but without a ceiling it turns into a
   * runaway "speedrun" through blocks and pages (see issue #161).
   */
  private consecutiveFailures = 0;
  private static readonly MAX_CONSECUTIVE_FAILURES = 3;
  /**
   * Bumped whenever pending speech must be thrown away (stop, a voice change).
   * A TTS reply carries the value it was requested under and is dropped when it
   * no longer matches, so audio in the old voice never plays after a restart.
   */
  private generation = 0;
  /** The voice the current block was requested with, to tell a real voice change from any other settings save. */
  private activeVoiceKey: string | null = null;
  /** Bumped on every settings save, so computed state built on the voice settings refreshes. */
  private settingsVersion = signal(0);

  // --- State signals ---
  private _isReading = signal(false);
  private _isPaused = signal(false);
  private _currentBlockIndex = signal(-1);
  private _currentPagePid = signal<string | null>(null);
  private _blocks = signal<AltoTextBlock[]>([]);
  private _detectedLanguage = signal<string | null>(null);
  private _documentUuid = signal<string | null>(null);
  private _playbackBlocked = signal(false);
  private _error = signal<string | null>(null);
  private _loading = signal(false);
  private _readingSelection = signal(false);
  /**
   * Selected area being read, or null for whole pages. A region is read once
   * and reading stops there instead of moving on to the next page.
   */
  private region: TextRegion | null = null;

  // Public readonly signals
  readonly isReading = this._isReading.asReadonly();
  readonly isPaused = this._isPaused.asReadonly();
  readonly currentBlockIndex = this._currentBlockIndex.asReadonly();
  readonly currentPagePid = this._currentPagePid.asReadonly();
  readonly blocks = this._blocks.asReadonly();
  readonly detectedLanguage = this._detectedLanguage.asReadonly();
  /** Set when the browser refused to play audio, so the UI can prompt for a tap. */
  readonly playbackBlocked = this._playbackBlocked.asReadonly();
  /**
   * Translation key for why reading stopped, or null when it stopped normally.
   * Survives `stop()` so the message stays on screen after playback ends.
   */
  readonly error = this._error.asReadonly();

  /**
   * Waiting for audio: the transcript, language detection, translation or the
   * speech itself is still on its way. True from `startReading` (and each page
   * turn or block not prefetched) until the browser actually starts playing.
   */
  readonly loading = this._loading.asReadonly();

  /** The reading is of a selected area, not of the whole page. */
  readonly readingSelection = this._readingSelection.asReadonly();

  /**
   * The language the voice speaks when it is not the document's own, i.e. the
   * text is machine-translated before it is read (`maybeTranslate`); null when
   * the original is read or the language is not known yet.
   */
  readonly translatedTo = computed(() => {
    this.settingsVersion();
    const lang = this._detectedLanguage();
    if (!lang || !this._isReading()) return null;
    const { voiceLangCode } = this.resolveVoiceAndProvider(lang);
    return voiceLangCode && voiceLangCode !== lang ? voiceLangCode : null;
  });

  readonly currentBlock = computed(() => {
    const blocks = this._blocks();
    const index = this._currentBlockIndex();
    return index >= 0 && index < blocks.length ? blocks[index] : null;
  });

  // TTS settings
  private _provider = signal<TtsProvider>('google');
  private _voice = signal<string | null>(null);

  constructor() {
    // A selected area is read only while it is selected: cancelling the
    // selection (its X, Esc, or a page turn) also ends its reading, so the
    // audio never outlives the area it belongs to.
    this.iiifViewerService.isSelectionMode$?.pipe(filter(on => !on)).subscribe(() => {
      if (this._readingSelection()) this.stop();
    });

    // A voice saved in the settings while reading takes over at once: the block
    // being read starts again in the new voice (#161 follow-up).
    this.settingsService.settings$?.pipe(skip(1)).subscribe(() => {
      this.settingsVersion.update(v => v + 1);
      this.onVoiceSettingsChanged();
    });

    this.audio.addEventListener('ended', () => {
      if (this.isPlayingBlock) {
        this.isPlayingBlock = false;
        this.consecutiveFailures = 0;
        this.onBlockEnded();
      }
    });
    this.audio.addEventListener('error', (e) => {
      console.error('TTS audio error:', e);
      if (this.isPlayingBlock) {
        this.isPlayingBlock = false;
        this.onBlockFailed();
      }
    });
  }

  // --- Public API ---

  startReading(pagePid: string, documentUuid?: string, region?: TextRegion | null): void {
    this.stop();
    this.region = region ?? null;
    this._readingSelection.set(!!this.region);
    this._loading.set(true);
    // Cleared here rather than in stop(), so the reason for an aborted run
    // survives the stop() that aborting itself performs.
    this._error.set(null);
    // Called from a click handler, so this is inside a user gesture — the one
    // moment a mobile browser lets us prime the audio element (issue #161).
    this.unlockAudio();
    this._currentPagePid.set(pagePid);
    this._documentUuid.set(documentUuid || null);
    this._isReading.set(true);
    this._isPaused.set(false);

    this.loadPageAndRead(pagePid);
  }

  pause(): void {
    if (this._isReading() && !this._isPaused()) {
      this.audio.pause();
      this._isPaused.set(true);
    }
  }

  resume(): void {
    if (!this._isReading() || !this._isPaused()) return;

    // Resuming after a blocked autoplay: the element has no usable source yet,
    // so re-request the current block rather than playing silence.
    if (this._playbackBlocked()) {
      this._playbackBlocked.set(false);
      this._isPaused.set(false);
      this.unlockAudio();
      this.readCurrentBlock();
      return;
    }

    this.audio.play().catch(err => console.error('Failed to resume TTS audio:', err));
    this._isPaused.set(false);
  }

  togglePlayPause(): void {
    if (this._isPaused()) {
      this.resume();
    } else {
      this.pause();
    }
  }

  stop(): void {
    this.generation++;
    this.activeVoiceKey = null;
    this.isPlayingBlock = false;
    this.audio.pause();
    this.cleanupBlobUrl();
    this.prefetchedAudio = null;
    this.prefetchingBlockIndex = -1;
    this.consecutiveFailures = 0;
    this._playbackBlocked.set(false);
    this._loading.set(false);
    this._readingSelection.set(false);

    this._isReading.set(false);
    this._isPaused.set(false);
    this._currentBlockIndex.set(-1);
    this._currentPagePid.set(null);
    this._blocks.set([]);
    this._detectedLanguage.set(null);
    this._documentUuid.set(null);
    this.region = null;

    this.iiifViewerService.clearTtsHighlight();
  }

  setProvider(provider: TtsProvider): void {
    this._provider.set(provider);
  }

  setVoice(voice: string | null): void {
    this._voice.set(voice);
  }

  /**
   * Check if a specific page is currently being read
   */
  isReadingPage(pagePid: string): boolean {
    return this._isReading() && this._currentPagePid() === pagePid;
  }

  // --- Private methods ---

  /**
   * Primes the audio element inside a user gesture so later programmatic play()
   * calls are allowed. Mobile Safari/Chrome only grant playback permission to an
   * element that has been played during a gesture; the element is constructed in
   * this service's constructor, long before any tap, so without this the very
   * first play() is refused (issue #161).
   */
  private unlockAudio(): void {
    if (this.audioUnlocked) return;

    // A silent WAV is enough to satisfy the gesture requirement.
    this.audio.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
    this.audio.play().then(() => {
      this.audioUnlocked = true;
      // Real block audio may have started while the silent clip was warming up;
      // only rewind the element if it is still the silent clip playing.
      if (!this.isPlayingBlock) {
        this.audio.pause();
        this.audio.currentTime = 0;
      }
    }).catch(() => {
      // Still blocked — playAudioContent surfaces this to the user instead.
    });
  }

  private loadPageAndRead(pagePid: string): void {
    // Falls back to /ocr/text on pages without ALTO; those blocks carry no
    // geometry, so reading works and only the on-page highlight is lost.
    this.altoService.fetchBlocksForReading(pagePid, this.region).pipe(take(1)).subscribe({
      next: (blocks) => {
        if (blocks.length === 0 && this.region) {
          this.abortWithError('ai.no-text-in-selection');
          return;
        }
        if (blocks.length === 0) {
          // No text on this page, try next page
          this.advanceToNextPage();
          return;
        }

        this._blocks.set(blocks);
        this._currentBlockIndex.set(0);

        // Detect language from first block if not already detected
        if (!this._detectedLanguage()) {
          this.aiApiService.detectLanguage(blocks[0].text).pipe(take(1)).subscribe({
            next: (lang) => {
              this._detectedLanguage.set(lang);
              this.syncAiPanel(pagePid, lang);
              this.readCurrentBlock();
            },
            error: (err) => {
              // Quota is terminal: every TTS call that follows would fail the
              // same way, so stop here rather than reading on into them.
              if (isQuotaExceeded(err)) {
                this.abortWithError('ai.quota-exceeded');
                return;
              }
              // Default to Czech if detection fails for any other reason
              this._detectedLanguage.set('cs');
              this.syncAiPanel(pagePid, 'cs');
              this.readCurrentBlock();
            }
          });
        } else {
          this.readCurrentBlock();
        }
      },
      error: (err) => {
        console.error('Failed to fetch ALTO XML for TTS:', err);
        // Try next page on error
        this.advanceToNextPage();
      }
    });
  }

  /**
   * Points an open summary or translation at the text actually being read: the
   * transcript, or its translation when the voice speaks another language (`maybeTranslate`).
   * Runs once per reading, when the language is first known — later pages are
   * followed by the panel's own page-change reload.
   */
  private syncAiPanel(pagePid: string, lang: string): void {
    const { voiceLangCode } = this.resolveVoiceAndProvider(lang);
    const translateTo = voiceLangCode && voiceLangCode !== lang ? voiceLangCode : undefined;
    this.aiPanelService.showReadAlongText(pagePid, this.region, translateTo);
  }

  private readCurrentBlock(): void {
    if (!this._isReading()) return;

    const blocks = this._blocks();
    const index = this._currentBlockIndex();

    if (index < 0 || index >= blocks.length) {
      // All blocks on this page are done, advance to next page
      this.advanceToNextPage();
      return;
    }

    const block = blocks[index];
    const lang = this._detectedLanguage() || 'cs';
    const resolved = this.resolveVoiceAndProvider(lang);
    const { voice, provider, voiceLangCode } = resolved;
    this.activeVoiceKey = this.voiceKey(resolved);
    const generation = this.generation;

    // Show highlight on the current block
    this.iiifViewerService.showTtsHighlight(block);

    // Check if we have prefetched audio for this block
    if (this.prefetchedAudio && this.prefetchingBlockIndex === index) {
      this.playAudioContent(this.prefetchedAudio);
      this.prefetchedAudio = null;
      this.prefetchingBlockIndex = -1;
      // Prefetch next block
      this.prefetchNextBlock();
      return;
    }

    // Request TTS for current block (translate first if languages differ)
    this._loading.set(true);
    this.maybeTranslate(block.text, lang, voiceLangCode).pipe(
      switchMap(text => this.aiApiService.textToSpeech(text, voiceLangCode || lang, provider, voice)),
      take(1)
    ).subscribe({
        next: (audioContent) => {
          if (!this._isReading() || generation !== this.generation) return;
          this.playAudioContent(audioContent);
          // Start prefetching next block
          this.prefetchNextBlock();
        },
        error: (err) => {
          if (generation !== this.generation) return;
          console.error('TTS error for block:', err);
          // Skip to next block, but under the consecutive-failure ceiling —
          // unless this is terminal (quota), which aborts the whole run.
          this.onBlockFailed(err);
        }
      });
  }

  private prefetchNextBlock(): void {
    const blocks = this._blocks();
    const nextIndex = this._currentBlockIndex() + 1;

    if (nextIndex >= blocks.length) return; // No more blocks to prefetch

    const nextBlock = blocks[nextIndex];
    const lang = this._detectedLanguage() || 'cs';
    const { voice, provider, voiceLangCode } = this.resolveVoiceAndProvider(lang);

    this.prefetchingBlockIndex = nextIndex;
    const generation = this.generation;
    this.maybeTranslate(nextBlock.text, lang, voiceLangCode).pipe(
      switchMap(text => this.aiApiService.textToSpeech(text, voiceLangCode || lang, provider, voice)),
      take(1)
    ).subscribe({
        next: (audioContent) => {
          if (this.prefetchingBlockIndex === nextIndex && generation === this.generation) {
            this.prefetchedAudio = audioContent;
          }
        },
        error: (err) => {
          if (generation !== this.generation) return;
          // A prefetch failure is normally harmless — the block is re-requested
          // when playback reaches it. Quota exhaustion is the exception: the
          // retry would fail identically, so abort now instead of letting the
          // current block finish into the same wall.
          this.prefetchedAudio = null;
          if (isQuotaExceeded(err)) {
            this.abortWithError('ai.quota-exceeded');
          }
        }
      });
  }

  private playAudioContent(audioContent: string): void {
    this.cleanupBlobUrl();
    this.isPlayingBlock = false;

    // audioContent is base64 encoded
    const binaryString = atob(audioContent);
    const bytes = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: 'audio/mpeg' });
    const url = URL.createObjectURL(blob);

    this.audio.src = url;
    this.isPlayingBlock = true;
    const generation = this.generation;
    this.audio.play().then(() => {
      if (generation !== this.generation) return;
      // Playback actually started: the block is being read, so reset the guard.
      this.audioUnlocked = true;
      this._loading.set(false);
      this._playbackBlocked.set(false);
      this.consecutiveFailures = 0;
    }).catch(err => {
      // Interrupted by a stop or a voice change: not a failure of this block.
      if (!this.isPlayingBlock || generation !== this.generation) return;
      this.isPlayingBlock = false;

      // A blocked autoplay is NOT a reason to skip the block: advancing here is
      // what made reading race through the whole document highlighting blocks and
      // turning pages while silent (issue #161). Hold position and let the user
      // resume with a tap, which counts as the gesture the browser is waiting for.
      if (this.isAutoplayBlocked(err)) {
        this._loading.set(false);
        this._playbackBlocked.set(true);
        this._isPaused.set(true);
        return;
      }

      console.error('Failed to play TTS audio:', err);
      this.onBlockFailed();
    });
  }

  private cleanupBlobUrl(): void {
    if (this.audio.src && this.audio.src.startsWith('blob:')) {
      URL.revokeObjectURL(this.audio.src);
    }
  }

  /**
   * A rejected play() means "blocked", not "broken", when the browser refused the
   * gesture-less playback. Chrome/Safari report NotAllowedError for this.
   */
  private isAutoplayBlocked(err: unknown): boolean {
    return (err as { name?: string } | null)?.name === 'NotAllowedError';
  }

  /**
   * Stops reading and records why, for errors that will not recover on retry.
   * Quota exhaustion is the motivating case: every further block would spend
   * another failed call to reach the same answer, so abort the whole run at the
   * first one and tell the user instead of skipping blocks silently.
   */
  private abortWithError(messageKey: string): void {
    this.stop();
    this._error.set(messageKey);
    // Reading is driven from the viewer as often as from the AI panel, and the
    // transport controls vanish with `isReading`. A toast is the one surface the
    // user sees either way, so the run never just stops without explanation.
    this.toastService.show(messageKey);
  }

  /**
   * A block produced no audio. Skipping one bad block is fine, but a run of them
   * means something systemic is wrong, so stop instead of racing to the end.
   *
   * `err` is inspected for terminal conditions (quota) that must abort at once
   * rather than burn through the failure ceiling.
   */
  private onBlockFailed(err?: unknown): void {
    if (!this._isReading()) return;

    if (isQuotaExceeded(err)) {
      this.abortWithError('ai.quota-exceeded');
      return;
    }

    this.consecutiveFailures++;
    if (this.consecutiveFailures >= TtsService.MAX_CONSECUTIVE_FAILURES) {
      console.error(`TTS: stopping after ${this.consecutiveFailures} consecutive failures`);
      // Say so: a silent stop looked like the reading skipping through the page.
      this.abortWithError('ai.read-aloud-failed');
      return;
    }

    this.onBlockEnded();
  }

  private onBlockEnded(): void {
    if (!this._isReading()) return;

    const blocks = this._blocks();
    const nextIndex = this._currentBlockIndex() + 1;

    if (nextIndex < blocks.length) {
      // Move to next block on same page
      this._currentBlockIndex.set(nextIndex);
      this.readCurrentBlock();
    } else {
      // All blocks done, advance to next page
      this.advanceToNextPage();
    }
  }

  private advanceToNextPage(): void {
    if (!this._isReading()) return;

    // A selected area is read on its own; the next page is not part of it.
    if (this.region) {
      this.stop();
      return;
    }

    const pages = this.detailViewService.pages;
    const currentPid = this._currentPagePid();
    const currentIndex = pages.findIndex(p => p.pid === currentPid);

    if (currentIndex >= 0 && currentIndex < pages.length - 1) {
      const nextPage = pages[currentIndex + 1];
      this._currentPagePid.set(nextPage.pid);
      this._currentBlockIndex.set(-1);
      this._blocks.set([]);
      this.prefetchedAudio = null;
      this.prefetchingBlockIndex = -1;
      this._loading.set(true);

      // Navigate the viewer to the next page
      this.detailViewService.goToPage(currentIndex + 1);

      // Load ALTO for the next page and continue reading
      // Small delay to let the page navigation settle
      setTimeout(() => {
        this.loadPageAndRead(nextPage.pid);
      }, 500);
    } else {
      // No more pages, stop reading
      this.stop();
    }
  }

  /**
   * Settings were saved. If that changed the voice reading the current text,
   * drop the audio in the old voice (playing, prefetched or still on its way)
   * and read the current block again in the new one. A paused or blocked reading
   * starts playing again, as after a fresh start. Any other settings change
   * leaves the reading alone.
   */
  private onVoiceSettingsChanged(): void {
    if (!this._isReading()) return;
    const lang = this._detectedLanguage();
    // Language not known yet: the first block is still being prepared and will
    // pick its voice from the new settings when it is.
    if (!lang || this.activeVoiceKey === null) return;
    if (this.voiceKey(this.resolveVoiceAndProvider(lang)) === this.activeVoiceKey) return;

    this.generation++;
    this.isPlayingBlock = false;
    this.audio.pause();
    this.cleanupBlobUrl();
    this.prefetchedAudio = null;
    this.prefetchingBlockIndex = -1;
    this.consecutiveFailures = 0;
    this._playbackBlocked.set(false);
    this._isPaused.set(false);
    this.unlockAudio();

    const pagePid = this._currentPagePid();
    // The panel follows the text heard: a new voice language means another translation.
    if (pagePid) this.syncAiPanel(pagePid, lang);
    this.readCurrentBlock();
  }

  private voiceKey(v: { voice?: string; provider: TtsProvider; voiceLangCode?: string }): string {
    return `${v.provider}|${v.voice ?? ''}|${v.voiceLangCode ?? ''}`;
  }

  /**
   * Resolves the voice + provider to use for TTS based on settings.
   * 1. If user set a voice via _voice signal, use that with current provider
   * 2. If settings have a voice for the detected language, use that entry's voice + provider
   * 3. If settings have a primary voice, use that entry's voice + provider
   * 4. Fall back to undefined (API default)
   *
   * A reader who never saved any voices gets the previous client's default
   * (kramerius-web-client `TtsService`): one primary entry for the UI language
   * with the OpenAI "fable" voice — the same entry the reading settings create.
   *
   * Also returns voiceLangCode — the language the voice entry is configured for.
   * When voiceLangCode differs from the detected document language, the text
   * should be translated before TTS.
   */
  private resolveVoiceAndProvider(lang: string): { voice?: string; provider: TtsProvider; voiceLangCode?: string } {
    // Explicit override takes priority
    const override = this._voice();
    if (override) return { voice: override, provider: this._provider() };

    const settings = this.settingsService.settings;
    const voices = settings?.ttsVoices?.length ? settings.ttsVoices : this.defaultVoiceEntries();

    // Look for exact language match
    const langEntry = voices.find(v => v.langCode === lang && v.voice);
    if (langEntry) return { voice: langEntry.voice, provider: langEntry.provider || this._provider(), voiceLangCode: langEntry.langCode };

    // Fall back to primary voice
    const primary = voices.find(v => v.isPrimary && v.voice);
    if (primary) return { voice: primary.voice, provider: primary.provider || this._provider(), voiceLangCode: primary.langCode };

    return this.defaultVoice(lang);
  }

  /**
   * The voices of a reader who has not set any: the UI language, read by the
   * OpenAI "fable" voice. A text in another language is translated into it, as
   * in the previous client. Keep in step with `SettingsReadSectionComponent`.
   */
  private defaultVoiceEntries(): TtsVoiceEntry[] {
    const langCode = this.appTranslation.currentLanguage().code;
    return [{ langCode, voice: 'fable', provider: 'openai', isPrimary: true }];
  }

  /**
   * No voice is set for the language: the API default voice reads it. Google has
   * no voice for some languages (Latin), so such text is translated to the UI
   * language and read in that one instead (#161).
   */
  private defaultVoice(lang: string): { provider: TtsProvider; voiceLangCode?: string } {
    const provider = this._provider();
    if (provider !== 'google' || this.aiApiService.googleTtsSupports(lang)) return { provider };
    const uiLang = this.appTranslation.currentLanguage().code.split('-')[0];
    return { provider, voiceLangCode: this.aiApiService.googleTtsSupports(uiLang) ? uiLang : 'cs' };
  }

  /**
   * Returns an Observable that translates text if the document language
   * differs from the voice entry language, or passes text through as-is.
   */
  private maybeTranslate(text: string, documentLang: string, voiceLangCode?: string): Observable<string> {
    if (!voiceLangCode || documentLang === voiceLangCode) {
      return of(text);
    }
    return this.aiApiService.translate(text, voiceLangCode);
  }
}
