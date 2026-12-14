import { Injectable, inject, signal, computed, effect } from '@angular/core';
import { AltoService, TextRegion } from './alto.service';
import { AiApiService, AI_MODELS, AiModel, TranslateProvider, isQuotaExceeded } from './ai-api.service';
import { LocalStorageService } from './local-storage.service';
import { TranslateService } from '@ngx-translate/core';
import { TRANSLATION_LANGUAGES } from '../translation/translation-languages';
import { Subscription } from 'rxjs';
import { take } from 'rxjs/operators';
import { marked } from 'marked';

/**
 * The summary prompts of the previous client (kramerius-web-client,
 * `LanguageService.summaryPromt`), one per summary language.
 */
const SUMMARY_PROMPTS: Record<string, string> = {
  'cs': 'Sumarizuj v odrážkách zadaný text',
  'en': 'Summarize the entered text in bullet points',
  'de': 'Fassen Sie den eingegebenen Text in Stichpunkten zusammen',
  'sk': 'Zhrňte zadaný text do bodov',
  'sl': 'Povzeti vneseno besedilo v oznake',
  'pl': 'Podsumuj wprowadzony tekst w punktach',
  'es': 'Resuma el texto introducido en viñetas',
  'fr': 'Résumez le texte saisi en points',
  'it': 'Sintetizza il testo inserito in punti',
  'ru': 'Суммируйте введенный текст в пунктах',
  'uk': 'Сумуйте введений текст в пунктах',
  'pt': 'Resuma o texto inserido em marcadores',
  'lt': 'Suvesti įvestą tekstą taškuose',
  'lv': 'Summējiet ievadīto tekstu punktos',
  'et': 'Summeerige sisestatud tekst punktides',
  'sv': 'Sammanfatta den inmatade texten i punkter',
  'hu': 'Összefoglalja a beírt szöveget pontokban',
  'zh-CN': '用项目符号总结输入的文本',
};

const AI_PANEL_FONT_SIZE_KEY = 'ai-panel-font-size';
/** The language of the last successful translation, offered first next time. */
const AI_TRANSLATE_LANGUAGE_KEY = 'ai-translate-language';
const DEFAULT_FONT_SIZE = 16;
const MIN_FONT_SIZE = 10;
const MAX_FONT_SIZE = 28;

export type AiPanelContentType = 'translation' | 'summary' | 'text' | null;
export type AiPanelMode = 'split' | 'ai-only';

@Injectable({ providedIn: 'root' })
export class AiPanelService {

  private altoService = inject(AltoService);
  private aiApiService = inject(AiApiService);
  private localStorageService = inject(LocalStorageService);
  private translate = inject(TranslateService);
  private activeSubscription: Subscription | null = null;

  constructor() {
    effect(() => {
      this.localStorageService.set(AI_PANEL_FONT_SIZE_KEY, this.fontSize());
    });
  }

  // --- State ---
  readonly panelVisible = signal(false);
  readonly panelMode = signal<AiPanelMode>('ai-only');
  readonly contentType = signal<AiPanelContentType>(null);
  readonly content = signal<string>('');
  readonly styledHtml = signal<string>('');
  readonly isLoading = signal(false);
  readonly error = signal<string | null>(null);

  // UI state
  readonly showOriginal = signal(true);
  readonly fontSize = signal(this.loadFontSize());
  readonly currentPagePid = signal<string | null>(null);
  /**
   * The selected area the current translation/summary was made from, or null
   * for the whole page. Kept so changing the language redoes the same area.
   */
  readonly currentRegion = signal<TextRegion | null>(null);

  // Settings
  readonly selectedModel = signal<AiModel>(AI_MODELS[1]); // gpt-4o-mini
  readonly translateProvider = signal<TranslateProvider>('google');
  /**
   * Language translations go into. As in the previous client: the last one the
   * reader translated into, otherwise the UI language, otherwise English.
   */
  readonly targetLanguage = signal<string>(this.defaultTargetLanguage());
  /**
   * Language the summary is produced in. Defaults to the UI language, since a
   * summary in a language the reader does not know is of no use (issue #161).
   */
  readonly summaryLanguage = signal<string>(this.defaultSummaryLanguage());

  // Computed: panel mode driven by showOriginal toggle
  readonly effectivePanelMode = computed<AiPanelMode>(() =>
    this.showOriginal() ? 'split' : 'ai-only'
  );

  // --- Actions ---

  showTranslation(pagePid: string, targetLang?: string, region?: TextRegion | null): void {
    const lang = targetLang || this.targetLanguage();
    const isReload = this.panelVisible() && this.contentType() === 'translation';
    this.cancelPending();
    this.panelVisible.set(true);
    if (!isReload) {
      this.panelMode.set(this.showOriginal() ? 'split' : 'ai-only');
    }
    this.contentType.set('translation');
    this.content.set('');
    this.isLoading.set(true);
    this.error.set(null);
    this.currentPagePid.set(pagePid);
    this.currentRegion.set(region ?? null);

    this.activeSubscription = this.fetchText(pagePid, region).pipe(take(1)).subscribe({
      next: ({ text, html }) => {
        if (!text) {
          this.isLoading.set(false);
          this.error.set(region ? this.translate.instant('ai.no-text-in-selection') : 'No text found on this page');
          return;
        }

        // Translate styled HTML to preserve formatting. Without ALTO there is no
        // styling to preserve, so the plain text goes over as text.
        const inputToTranslate = html || text;
        const format = html ? 'html' as const : 'text' as const;

        this.activeSubscription = this.aiApiService.translate(inputToTranslate, lang, this.translateProvider(), format).pipe(take(1)).subscribe({
          next: (translated) => {
            this.localStorageService.set(AI_TRANSLATE_LANGUAGE_KEY, lang);
            if (format === 'html') {
              this.styledHtml.set(translated);
              this.content.set('');
            } else {
              this.styledHtml.set('');
              this.content.set(translated);
            }
            this.isLoading.set(false);
          },
          error: (err) => {
            this.isLoading.set(false);
            this.error.set(this.describeError(err, 'Translation failed'));
          }
        });
      },
      error: () => {
        this.isLoading.set(false);
        this.error.set('Failed to load page text');
      }
    });
  }

  showSummary(pagePid: string, region?: TextRegion | null): void {
    const isReload = this.panelVisible() && this.contentType() === 'summary';
    this.cancelPending();
    this.panelVisible.set(true);
    if (!isReload) {
      this.panelMode.set(this.showOriginal() ? 'split' : 'ai-only');
    }
    this.contentType.set('summary');
    this.content.set('');
    this.isLoading.set(true);
    this.error.set(null);
    this.currentPagePid.set(pagePid);
    this.currentRegion.set(region ?? null);

    // Summarisation only ever needed the words, so it follows the same fallback.
    this.activeSubscription = this.fetchText(pagePid, region).pipe(take(1)).subscribe({
      next: ({ text }) => {
        if (!text) {
          this.isLoading.set(false);
          this.error.set(region ? this.translate.instant('ai.no-text-in-selection') : 'No text found on this page');
          return;
        }

        const instructions = this.buildSummaryInstructions(this.summaryLanguage());
        this.activeSubscription = this.aiApiService.askLLM(text, instructions, this.selectedModel(), 2000).pipe(take(1)).subscribe({
          next: (summary) => {
            // Rendered from Markdown, as in the previous client, so the bullet
            // points show as a list. `content` keeps the raw text for copying.
            this.styledHtml.set(marked.parse(summary, { async: false }));
            this.content.set(summary);
            this.isLoading.set(false);
          },
          error: (err) => {
            this.isLoading.set(false);
            this.error.set(this.describeError(err, 'Summary failed'));
          }
        });
      },
      error: () => {
        this.isLoading.set(false);
        this.error.set('Failed to load page text');
      }
    });
  }

  showText(text: string, pagePid?: string): void {
    this.cancelPending();
    this.panelVisible.set(true);
    this.showOriginal.set(true);
    this.panelMode.set('split');
    this.contentType.set('text');
    this.styledHtml.set('');
    this.content.set(text);
    this.isLoading.set(false);
    this.error.set(null);
    if (pagePid) this.currentPagePid.set(pagePid);
    this.currentRegion.set(null);
  }

  /**
   * Shows the full text of the page — or of the selected area — next to the scan.
   *
   * The selected area matters when read-aloud replaces a summary of a selection
   * (see `showReadAlongText`): the transcript must be of the same area.
   */
  showPageText(pagePid: string, region?: TextRegion | null): void {
    this.cancelPending();
    this.panelVisible.set(true);
    this.showOriginal.set(true);
    this.panelMode.set('split');
    this.contentType.set('text');
    this.content.set('');
    this.styledHtml.set('');
    this.isLoading.set(true);
    this.error.set(null);
    this.currentPagePid.set(pagePid);
    this.currentRegion.set(region ?? null);

    // Falls back to the plain /ocr/text datastream when the page has no ALTO,
    // which costs only the styling — see `AltoService.fetchPageText`.
    this.activeSubscription = this.fetchText(pagePid, region).pipe(take(1)).subscribe({
      next: ({ text, html }) => {
        this.isLoading.set(false);
        if (!text) {
          this.error.set(region ? this.translate.instant('ai.no-text-in-selection') : 'No text found on this page');
          return;
        }
        if (html) {
          this.styledHtml.set(html);
        } else {
          this.content.set(text);
        }
      },
      error: () => {
        this.isLoading.set(false);
        this.error.set('Failed to load page text');
      }
    });
  }

  /**
   * Makes an open panel show the text that read-aloud is speaking.
   *
   * Reading always speaks the whole text, so a summary — or a translation into
   * another language than the voice speaks — on screen while a different text is
   * heard is confusing. The panel switches to the transcript, or to the
   * translation when the reader speaks the text in another language
   * (`translateTo`). A closed panel, a transcript, or a panel already showing
   * the text being read is left as it is.
   */
  showReadAlongText(pagePid: string, region?: TextRegion | null, translateTo?: string): void {
    const type = this.contentType();
    if (!this.panelVisible() || (type !== 'summary' && type !== 'translation')) return;
    const sameArea = this.currentPagePid() === pagePid && this.isSameRegion(this.currentRegion(), region ?? null);
    if (type === 'translation' && translateTo === this.targetLanguage() && sameArea) return;
    if (translateTo) {
      this.targetLanguage.set(translateTo);
      this.showTranslation(pagePid, translateTo, region);
    } else {
      this.showPageText(pagePid, region);
    }
  }

  private isSameRegion(a: TextRegion | null, b: TextRegion | null): boolean {
    if (!a || !b) return a === b;
    return a.imageWidth === b.imageWidth && a.imageHeight === b.imageHeight
      && a.box.length === b.box.length && a.box.every((v, i) => v === b.box[i]);
  }

  resummarize(language: string): void {
    const pid = this.currentPagePid();
    if (!pid) return;
    this.summaryLanguage.set(language);
    this.showSummary(pid, this.currentRegion());
  }

  /**
   * Human-readable text for a failed AI call.
   *
   * Quota exhaustion gets a localized explanation — it is an expected, recurring
   * state the user can act on (wait for the monthly reset), not a glitch. The
   * proxy rejecting our authorization gets one too: it is a service-side state
   * the user can neither diagnose nor fix from the raw `unauthorized` code, and
   * it no longer ends their CDK session, so the panel has to say what happened.
   * Other failures keep the previous behaviour of showing the raw error message.
   */
  private describeError(err: unknown, fallback: string): string {
    if (isQuotaExceeded(err)) {
      return this.translate.instant('ai.quota-exceeded');
    }
    if ((err as { message?: string } | null)?.message === 'unauthorized') {
      return this.translate.instant('ai.unauthorized');
    }
    return (err as { message?: string } | null)?.message || fallback;
  }

  private buildSummaryInstructions(languageCode: string): string {
    const language = TRANSLATION_LANGUAGES.find(l => l.code === languageCode);
    const target = language
      ? `Write the summary in ${language.name} (language code: ${language.code}), regardless of the language of the source text.`
      : 'Keep the summary in the same language as the original text.';
    // The bullet-point prompt of the previous client, in the summary language.
    // A free-form "concise" summary of a short page came back as long as the
    // page itself. The model answers in Markdown, which the panel renders.
    const prompt = SUMMARY_PROMPTS[languageCode] ?? SUMMARY_PROMPTS['en'];
    return `${prompt}. ${target}`;
  }

  private defaultTargetLanguage(): string {
    const isSupported = (code: string | null | undefined) => !!code && TRANSLATION_LANGUAGES.some(l => l.code === code);
    const saved = this.localStorageService.get<string>(AI_TRANSLATE_LANGUAGE_KEY);
    if (isSupported(saved)) return saved!;
    const uiLang = this.translate.getCurrentLang() || this.translate.getDefaultLang() || '';
    return isSupported(uiLang) ? uiLang : 'en';
  }

  /** The UI language when it is one we can ask for, otherwise Czech. */
  private defaultSummaryLanguage(): string {
    const uiLang = this.translate.getCurrentLang() || this.translate.getDefaultLang() || '';
    return TRANSLATION_LANGUAGES.some(l => l.code === uiLang) ? uiLang : 'cs';
  }

  retranslate(targetLang: string): void {
    const pid = this.currentPagePid();
    if (!pid) return;
    this.targetLanguage.set(targetLang);
    this.showTranslation(pid, targetLang, this.currentRegion());
  }

  close(): void {
    this.cancelPending();
    this.panelVisible.set(false);
    this.panelMode.set('ai-only');
    this.showOriginal.set(true);
    this.contentType.set(null);
    this.content.set('');
    this.styledHtml.set('');
    this.isLoading.set(false);
    this.error.set(null);
    this.currentPagePid.set(null);
    this.currentRegion.set(null);
  }

  toggleOriginal(): void {
    const show = !this.showOriginal();
    this.showOriginal.set(show);
    this.panelMode.set(show ? 'split' : 'ai-only');
  }

  increaseFontSize(): void {
    const current = this.fontSize();
    if (current < MAX_FONT_SIZE) this.fontSize.set(current + 2);
  }

  decreaseFontSize(): void {
    const current = this.fontSize();
    if (current > MIN_FONT_SIZE) this.fontSize.set(current - 2);
  }

  private loadFontSize(): number {
    const saved = this.localStorageService.get<number>(AI_PANEL_FONT_SIZE_KEY);
    if (typeof saved === 'number' && saved >= MIN_FONT_SIZE && saved <= MAX_FONT_SIZE) {
      return saved;
    }
    return DEFAULT_FONT_SIZE;
  }

  /** Text of the selected region when there is one, otherwise of the whole page. */
  private fetchText(pagePid: string, region?: TextRegion | null) {
    return region
      ? this.altoService.fetchRegionText(pagePid, region)
      : this.altoService.fetchPageText(pagePid);
  }

  private cancelPending(): void {
    if (this.activeSubscription) {
      this.activeSubscription.unsubscribe();
      this.activeSubscription = null;
    }
  }
}
