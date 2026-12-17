import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../../../core/auth/auth.service';
import { AiActionsComponent } from './ai-actions.component';
import { TtsService } from '../../../services/tts.service';
import { AiPanelService } from '../../../services/ai-panel.service';
import { DetailViewService } from '../../../../modules/detail-view-page/services/detail-view.service';
import { UserService } from '../../../services/user.service';
import { SettingsService } from '../../../../modules/settings/settings.service';
import { DocumentInfoService, DocumentInfoState } from '../../../services/document-info.service';
import { IIIFViewerService } from '../../../services/iiif-viewer.service';

/**
 * Read-aloud, translation and summarisation need the page's words, not their
 * coordinates, and `AltoService` falls back to `/ocr/text` when a page has no
 * ALTO. Gating them on ALTO alone therefore disabled them on pages whose text
 * was available all along — the NKP copy of a CDK document being a real case.
 */
describe('AiActionsComponent OCR availability', () => {
  function setup(
    ocr: { alto: boolean; text: boolean },
    textAllowed = true,
    state: DocumentInfoState = 'LOADED',
    accessible = true,
  ) {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: TtsService, useValue: {} },
        { provide: AiPanelService, useValue: {} },
        { provide: DetailViewService, useValue: { document: { licences: [] }, isActionAllowed: (a: string) => a !== 'text' || textAllowed } },
        { provide: UserService, useValue: { isLoggedIn: true } },
        { provide: SettingsService, useValue: {} },
        { provide: AuthService, useValue: { startLogin: () => {} } },
        { provide: IIIFViewerService, useValue: { getSelectedRegion: () => null } },
        {
          provide: DocumentInfoService,
          useValue: { hasAlto: () => ocr.alto, hasOcrText: () => ocr.text, state: () => state, canAccessDocument: () => accessible },
        },
      ],
    });
    return TestBed.runInInjectionContext(() => new AiActionsComponent());
  }

  it('enables the actions when the page has ALTO', () => {
    const c = setup({ alto: true, text: true });
    expect(c.actionsDisabled).toBe(false);
    expect(c.disabledReason).toBeNull();
  });

  it('enables the actions on a page with OCR text but no ALTO', () => {
    expect(setup({ alto: false, text: true }).actionsDisabled).toBe(false);
  });

  it('disables the actions when the page has no OCR at all', () => {
    const c = setup({ alto: false, text: false });
    expect(c.actionsDisabled).toBe(true);
    expect(c.disabledReason).toBe('no-text');
  });

  it('defers to the shared licence gate when text is forbidden', () => {
    const c = setup({ alto: true, text: true }, false);
    expect(c.actionsDisabled).toBe(true);
    expect(c.disabledReason).toBe('license');
  });

  it('explains a page info that failed to load', () => {
    expect(setup({ alto: false, text: false }, true, 'ERROR').disabledReason).toBe('unavailable');
  });

  it('shows no reason while the page info is loading', () => {
    const c = setup({ alto: false, text: false }, true, 'LOADING');
    expect(c.actionsDisabled).toBe(true);
    expect(c.disabledReason).toBeNull();
  });

  it('disables the actions on a page the reader cannot open', () => {
    const c = setup({ alto: true, text: true }, true, 'LOADED', false);
    expect(c.actionsDisabled).toBe(true);
    expect(c.disabledReason).toBe('no-access');
  });
  it('keeps the copyright note for a licence block', () => {
    expect(setup({ alto: true, text: true }, false).disabledNoteKey).toBe('ai.disabled-license');
  });

  it('uses the missing-metadata note for every other reason', () => {
    expect(setup({ alto: false, text: false }).disabledNoteKey).toBe('ai.disabled-missing-data');
    expect(setup({ alto: false, text: false }, true, 'ERROR').disabledNoteKey).toBe('ai.disabled-missing-data');
    expect(setup({ alto: true, text: true }, true, 'LOADED', false).disabledNoteKey).toBe('ai.disabled-missing-data');
  });

  it('drops the previous page note while the next page info loads', () => {
    // The service still holds the previous page's licences during LOADING.
    expect(setup({ alto: true, text: true }, false, 'LOADING').disabledNoteKey).toBeNull();
  });
});

/** #161: on a phone the bottom panel with the actions covered their output. */
describe('AiActionsComponent actionStarted', () => {
  function setup(reading = false) {
    const tts = { isReading: () => reading, startReading: jasmine.createSpy('startReading'), stop: jasmine.createSpy('stop') };
    const panel = { showTranslation: jasmine.createSpy('showTranslation'), showSummary: jasmine.createSpy('showSummary') };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: TtsService, useValue: tts },
        { provide: AiPanelService, useValue: panel },
        { provide: DetailViewService, useValue: { document: { licences: [], uuid: 'doc' }, currentPagePid: 'page-1', isActionAllowed: () => true } },
        { provide: UserService, useValue: { isLoggedIn: true } },
        { provide: SettingsService, useValue: {} },
        { provide: AuthService, useValue: { startLogin: () => {} } },
        { provide: IIIFViewerService, useValue: { getSelectedRegion: () => null } },
        { provide: DocumentInfoService, useValue: { hasAlto: () => true, hasOcrText: () => true, state: () => 'LOADED', canAccessDocument: () => true } },
      ],
    });
    const c = TestBed.runInInjectionContext(() => new AiActionsComponent());
    const started = jasmine.createSpy('actionStarted');
    c.actionStarted.subscribe(started);
    return { c, started, tts, panel };
  }

  it('fires when reading, translation or summary starts', () => {
    const { c, started, tts, panel } = setup();

    c.onRead();
    c.onTranslate();
    c.onSummarize();

    expect(tts.startReading).toHaveBeenCalled();
    expect(panel.showTranslation).toHaveBeenCalled();
    expect(panel.showSummary).toHaveBeenCalled();
    expect(started).toHaveBeenCalledTimes(3);
  });

  it('does not fire when the tap stops the reading', () => {
    const { c, started, tts } = setup(true);

    c.onRead();

    expect(tts.stop).toHaveBeenCalled();
    expect(started).not.toHaveBeenCalled();
  });
});
