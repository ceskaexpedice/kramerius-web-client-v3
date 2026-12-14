import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { TranslateService } from '@ngx-translate/core';
import { AiPanelService } from './ai-panel.service';
import { AltoService } from './alto.service';
import { AiApiService } from './ai-api.service';
import { LocalStorageService } from './local-storage.service';

/**
 * Issue #161: the summary was always produced in the language of the original
 * text, which is useless to a reader who does not know that language, and the
 * old client offered a language choice that this one dropped.
 */
describe('AiPanelService summary language', () => {
  let service: AiPanelService;
  let askLLM: jasmine.Spy;
  let currentLang: string;

  /** Instructions passed to the model on the most recent summary request. */
  const lastInstructions = () => askLLM.calls.mostRecent().args[1] as string;

  function configure(uiLang: string): AiPanelService {
    currentLang = uiLang;
    askLLM = jasmine.createSpy('askLLM').and.returnValue(of('a summary'));

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        AiPanelService,
        { provide: AltoService, useValue: {
          fetchAltoXml: () => of('<alto/>'),
          getFullText: () => 'some page text',
          // What the panel actually calls: ALTO when present, /ocr/text otherwise.
          fetchPageText: () => of({ text: 'some page text', html: '' }),
        } },
        { provide: AiApiService, useValue: { askLLM, translate: () => of('') } },
        { provide: LocalStorageService, useValue: { get: () => null, set: () => {} } },
        { provide: TranslateService, useValue: {
          getCurrentLang: () => currentLang,
          getDefaultLang: () => 'cs',
        } },
      ],
    });
    return TestBed.inject(AiPanelService);
  }

  it('defaults the summary language to the UI language', () => {
    service = configure('en');
    expect(service.summaryLanguage()).toBe('en');
  });

  it('falls back to Czech when the UI language is not a supported target', () => {
    service = configure('xx');
    expect(service.summaryLanguage()).toBe('cs');
  });

  it('asks the model for the summary in the selected language', () => {
    service = configure('en');
    service.showSummary('uuid:page-1');

    expect(lastInstructions()).toContain('English');
    expect(lastInstructions()).toContain('en');
  });

  it('no longer pins the summary to the language of the original', () => {
    service = configure('en');
    service.showSummary('uuid:page-1');

    expect(lastInstructions()).not.toContain('same language as the original');
  });

  it('uses the bullet-point prompt of the previous client', () => {
    service = configure('cs');
    service.showSummary('uuid:page-1');

    expect(lastInstructions()).toContain('Sumarizuj v odrážkách zadaný text');
  });

  it('renders the Markdown summary as a list, keeping the raw text for copying', () => {
    service = configure('cs');
    askLLM.and.returnValue(of('- first point\n- second point'));
    service.showSummary('uuid:page-1');

    expect(service.styledHtml()).toContain('<li>first point</li>');
    expect(service.content()).toBe('- first point\n- second point');
  });

  it('re-runs the summary when a different language is picked', () => {
    service = configure('cs');
    service.showSummary('uuid:page-1');
    const before = askLLM.calls.count();

    service.resummarize('de');

    expect(service.summaryLanguage()).toBe('de');
    expect(askLLM.calls.count()).toBeGreaterThan(before);
    expect(lastInstructions()).toContain('Deutsch');
  });

  it('ignores a language change when no page is open', () => {
    service = configure('cs');
    const before = askLLM.calls.count();

    service.resummarize('de');

    expect(askLLM.calls.count()).toBe(before);
  });

  it('keeps the chosen summary language after the panel is closed', () => {
    service = configure('cs');
    service.showSummary('uuid:page-1');
    service.resummarize('fr');

    service.close();

    expect(service.summaryLanguage()).toBe('fr');
  });

  it('keeps summary and translation languages independent', () => {
    service = configure('cs');
    service.showSummary('uuid:page-1');

    service.resummarize('de');

    // Picking a summary language must not silently retarget translation.
    expect(service.targetLanguage()).toBe('cs');
    expect(service.summaryLanguage()).toBe('de');
  });

});

describe('AiPanelService with a selected area', () => {
  let service: AiPanelService;
  let askLLM: jasmine.Spy;
  let translate: jasmine.Spy;
  let fetchPageText: jasmine.Spy;
  let fetchRegionText: jasmine.Spy;
  const region = { box: [0, 0, 100, 100], imageWidth: 1000, imageHeight: 1000 };

  function configure(regionText = 'selected text'): AiPanelService {
    askLLM = jasmine.createSpy('askLLM').and.returnValue(of('a summary'));
    translate = jasmine.createSpy('translate').and.returnValue(of('translated'));
    fetchPageText = jasmine.createSpy('fetchPageText').and.returnValue(of({ text: 'whole page', html: '<p>whole page</p>' }));
    fetchRegionText = jasmine.createSpy('fetchRegionText').and.returnValue(of({ text: regionText, html: '' }));

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        AiPanelService,
        { provide: AltoService, useValue: { fetchPageText, fetchRegionText } },
        { provide: AiApiService, useValue: { askLLM, translate } },
        { provide: LocalStorageService, useValue: { get: () => null, set: () => {} } },
        { provide: TranslateService, useValue: {
          getCurrentLang: () => 'cs',
          getDefaultLang: () => 'cs',
          instant: (key: string) => key,
        } },
      ],
    });
    return TestBed.inject(AiPanelService);
  }

  it('summarises only the selected area', () => {
    service = configure();
    service.showSummary('uuid:page-1', region);

    expect(fetchRegionText).toHaveBeenCalledWith('uuid:page-1', region);
    expect(fetchPageText).not.toHaveBeenCalled();
    expect(askLLM.calls.mostRecent().args[0]).toBe('selected text');
  });

  it('translates only the selected area, as plain text', () => {
    service = configure();
    service.showTranslation('uuid:page-1', 'en', region);

    expect(fetchPageText).not.toHaveBeenCalled();
    expect(translate).toHaveBeenCalledWith('selected text', 'en', 'google', 'text');
    expect(service.content()).toBe('translated');
  });

  it('translates the selected area with its formatting when ALTO styles it', () => {
    service = configure();
    fetchRegionText.and.returnValue(of({ text: 'selected text', html: '<h2>Heading</h2><p>selected text</p>' }));
    service.showTranslation('uuid:page-1', 'en', region);

    expect(translate).toHaveBeenCalledWith('<h2>Heading</h2><p>selected text</p>', 'en', 'google', 'html');
    expect(service.styledHtml()).toBe('translated');
  });

  it('keeps the area when the language is changed', () => {
    service = configure();
    service.showTranslation('uuid:page-1', 'en', region);

    service.retranslate('de');

    expect(fetchRegionText).toHaveBeenCalledTimes(2);
    expect(fetchPageText).not.toHaveBeenCalled();
  });

  it('works on the whole page without a selection', () => {
    service = configure();
    service.showSummary('uuid:page-1');

    expect(fetchPageText).toHaveBeenCalled();
    expect(fetchRegionText).not.toHaveBeenCalled();
    expect(service.currentRegion()).toBeNull();
  });

  it('reports an empty selection instead of falling back to the page', () => {
    service = configure('');
    service.showSummary('uuid:page-1', region);

    expect(askLLM).not.toHaveBeenCalled();
    expect(service.error()).toBe('ai.no-text-in-selection');
  });
});

/**
 * Starting read-aloud while a summary is open used to leave the summary on
 * screen while the full text was heard — two different texts at once.
 */
describe('AiPanelService read-along text', () => {
  let service: AiPanelService;
  let translate: jasmine.Spy;
  let fetchPageText: jasmine.Spy;
  let fetchRegionText: jasmine.Spy;
  const region = { box: [0, 0, 100, 100], imageWidth: 1000, imageHeight: 1000 };

  beforeEach(() => {
    translate = jasmine.createSpy('translate').and.returnValue(of('translated'));
    fetchPageText = jasmine.createSpy('fetchPageText').and.returnValue(of({ text: 'whole page', html: '' }));
    fetchRegionText = jasmine.createSpy('fetchRegionText').and.returnValue(of({ text: 'selected text', html: '' }));

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        AiPanelService,
        { provide: AltoService, useValue: { fetchPageText, fetchRegionText } },
        { provide: AiApiService, useValue: { askLLM: () => of('a summary'), translate } },
        { provide: LocalStorageService, useValue: { get: () => null, set: () => {} } },
        { provide: TranslateService, useValue: {
          getCurrentLang: () => 'cs',
          getDefaultLang: () => 'cs',
          instant: (key: string) => key,
        } },
      ],
    });
    service = TestBed.inject(AiPanelService);
  });

  it('replaces an open summary with the transcript being read', () => {
    service.showSummary('uuid:page-1');

    service.showReadAlongText('uuid:page-1');

    expect(service.contentType()).toBe('text');
    expect(service.content()).toBe('whole page');
  });

  it('shows the translation when the reader speaks another language', () => {
    service.showSummary('uuid:page-1');

    service.showReadAlongText('uuid:page-1', null, 'en');

    expect(service.contentType()).toBe('translation');
    expect(service.targetLanguage()).toBe('en');
    expect(translate).toHaveBeenCalledWith('whole page', 'en', 'google', 'text');
  });

  it('keeps the selected area of the summary', () => {
    service.showSummary('uuid:page-1', region);

    service.showReadAlongText('uuid:page-1', region);

    expect(service.contentType()).toBe('text');
    expect(service.content()).toBe('selected text');
    expect(service.currentRegion()).toEqual(region);
  });

  it('leaves a closed panel closed', () => {
    service.showReadAlongText('uuid:page-1');

    expect(service.panelVisible()).toBeFalse();
    expect(fetchPageText).not.toHaveBeenCalled();
  });

  it('retargets an open translation to the language being read', () => {
    service.showTranslation('uuid:page-1', 'de');

    service.showReadAlongText('uuid:page-1', null, 'en');

    expect(service.contentType()).toBe('translation');
    expect(service.targetLanguage()).toBe('en');
    expect(translate).toHaveBeenCalledWith('whole page', 'en', 'google', 'text');
  });

  it('replaces an open translation with the transcript when the original is read', () => {
    service.showTranslation('uuid:page-1', 'de');

    service.showReadAlongText('uuid:page-1');

    expect(service.contentType()).toBe('text');
    expect(service.content()).toBe('whole page');
  });

  it('keeps a translation that already shows what is being read', () => {
    service.targetLanguage.set('en');
    service.showTranslation('uuid:page-1', 'en');
    translate.calls.reset();

    service.showReadAlongText('uuid:page-1', null, 'en');

    expect(translate).not.toHaveBeenCalled();
    expect(service.contentType()).toBe('translation');
  });

  it('leaves an open transcript alone', () => {
    service.showPageText('uuid:page-1');
    fetchPageText.calls.reset();

    service.showReadAlongText('uuid:page-1', null, 'en');

    expect(service.contentType()).toBe('text');
    expect(fetchPageText).not.toHaveBeenCalled();
  });
});

/**
 * The translation language follows the previous client: the language of the
 * last translation, otherwise the UI language, otherwise English.
 */
describe('AiPanelService translation language', () => {
  let stored: Record<string, unknown>;

  function configure(uiLang: string, saved?: string): AiPanelService {
    stored = saved ? { 'ai-translate-language': saved } : {};
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        AiPanelService,
        { provide: AltoService, useValue: { fetchPageText: () => of({ text: 'page text', html: '' }) } },
        { provide: AiApiService, useValue: { translate: () => of('translated') } },
        { provide: LocalStorageService, useValue: {
          get: (key: string) => stored[key] ?? null,
          set: (key: string, value: unknown) => { stored[key] = value; },
        } },
        { provide: TranslateService, useValue: { getCurrentLang: () => uiLang, getDefaultLang: () => 'cs' } },
      ],
    });
    return TestBed.inject(AiPanelService);
  }

  it('defaults to the UI language', () => {
    expect(configure('sk').targetLanguage()).toBe('sk');
  });

  it('falls back to English when the UI language is not a supported target', () => {
    expect(configure('xx').targetLanguage()).toBe('en');
  });

  it('prefers the language of the last translation', () => {
    expect(configure('sk', 'de').targetLanguage()).toBe('de');
  });

  it('remembers the language of a successful translation', () => {
    configure('cs').showTranslation('uuid:page-1', 'fr');
    expect(stored['ai-translate-language']).toBe('fr');
  });
});
