import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import { TtsService } from './tts.service';
import { AltoService } from './alto.service';
import { AiApiService } from './ai-api.service';
import { DetailViewService } from '../../modules/detail-view-page/services/detail-view.service';
import { IIIFViewerService } from './iiif-viewer.service';
import { SettingsService } from '../../modules/settings/settings.service';
import { ToastService } from './toast.service';
import { AiPanelService } from './ai-panel.service';
import { AppTranslationService } from '../translation/app-translation.service';

/** Google voices exist for every language here except Latin. */
const googleTtsSupports = (lang: string) => lang !== 'la';
const appTranslationStub = { provide: AppTranslationService, useValue: { currentLanguage: () => ({ code: 'sk' }) } };

/**
 * Regression tests for issue #161: on mobile, a blocked autoplay made reading
 * race through every block and page — highlighting text and turning pages while
 * playing nothing at all.
 */
describe('TtsService playback failure handling', () => {
  let service: TtsService;
  let detailViewStub: { pages: { pid: string }[]; goToPage: jasmine.Spy };
  let aiApiStub: { textToSpeech: jasmine.Spy; detectLanguage: jasmine.Spy; translate: jasmine.Spy; googleTtsSupports: (l: string) => boolean };
  let audio: HTMLAudioElement;

  /** Blocks so we can tell "advanced" from "held position". */
  const BLOCKS = [
    { text: 'first block' },
    { text: 'second block' },
    { text: 'third block' },
    { text: 'fourth block' },
  ];

  beforeEach(() => {
    detailViewStub = {
      pages: [{ pid: 'page-1' }, { pid: 'page-2' }],
      goToPage: jasmine.createSpy('goToPage'),
    };
    aiApiStub = {
      textToSpeech: jasmine.createSpy('textToSpeech').and.returnValue(of('AAAA')),
      detectLanguage: jasmine.createSpy('detectLanguage').and.returnValue(of('cs')),
      translate: jasmine.createSpy('translate').and.callFake((t: string) => of(t)),
      googleTtsSupports,
    } as any;

    TestBed.configureTestingModule({
      providers: [
        TtsService,
        { provide: AltoService, useValue: {
          fetchAltoXml: () => of('<alto/>'),
          getBlocksForReading: () => BLOCKS,
          // What TTS actually calls: ALTO blocks when present, /ocr/text otherwise.
          fetchBlocksForReading: () => of(BLOCKS),
        } },
        { provide: AiApiService, useValue: aiApiStub },
        { provide: DetailViewService, useValue: detailViewStub },
        { provide: IIIFViewerService, useValue: {
          showTtsHighlight: () => {},
          clearTtsHighlight: () => {},
        } },
        { provide: SettingsService, useValue: { settings: null } },
        { provide: ToastService, useValue: { show: () => {} } },
        { provide: AiPanelService, useValue: { showReadAlongText: () => {} } },
        appTranslationStub,
      ],
    });
    service = TestBed.inject(TtsService);
    audio = (service as any).audio as HTMLAudioElement;
  });

  afterEach(() => service.stop());

  /** Makes every play() attempt fail the way a mobile autoplay block does. */
  function blockAutoplay(): void {
    const err = new DOMException('play() failed', 'NotAllowedError');
    spyOn(audio, 'play').and.returnValue(Promise.reject(err));
  }

  function failPlaybackWith(name: string): void {
    spyOn(audio, 'play').and.returnValue(Promise.reject(new DOMException('nope', name)));
  }

  it('does not advance through blocks when autoplay is blocked', async () => {
    blockAutoplay();

    service.startReading('page-1');
    await new Promise(r => setTimeout(r, 0));

    // It must hold on the first block rather than racing to the end.
    expect(service.currentBlockIndex()).toBe(0);
    expect(detailViewStub.goToPage).not.toHaveBeenCalled();
  });

  it('reports blocked playback and pauses so the user can resume with a tap', async () => {
    blockAutoplay();

    service.startReading('page-1');
    await new Promise(r => setTimeout(r, 0));

    expect(service.playbackBlocked()).toBe(true);
    expect(service.isPaused()).toBe(true);
    // Still "reading" — the session is alive, just waiting for a gesture.
    expect(service.isReading()).toBe(true);
  });

  it('does not turn pages while blocked', async () => {
    blockAutoplay();

    service.startReading('page-1');
    await new Promise(r => setTimeout(r, 0));

    expect(detailViewStub.goToPage).not.toHaveBeenCalled();
    expect(service.currentPagePid()).toBe('page-1');
  });

  it('stops after repeated genuine playback failures instead of racing on', async () => {
    // A non-autoplay failure is a real error: skipping is allowed, but only up
    // to the ceiling, after which reading stops.
    failPlaybackWith('NotSupportedError');

    service.startReading('page-1');
    await new Promise(r => setTimeout(r, 0));

    expect(service.isReading()).toBe(false);
    expect(detailViewStub.goToPage).not.toHaveBeenCalled();
  });

  it('stops after repeated TTS API errors rather than skipping the whole document', async () => {
    aiApiStub.textToSpeech.and.returnValue(throwError(() => new Error('api down')));

    service.startReading('page-1');
    await new Promise(r => setTimeout(r, 0));

    expect(service.isReading()).toBe(false);
    expect(detailViewStub.goToPage).not.toHaveBeenCalled();
  });

  it('clears blocked state when reading stops', async () => {
    blockAutoplay();

    service.startReading('page-1');
    await new Promise(r => setTimeout(r, 0));
    expect(service.playbackBlocked()).toBe(true);

    service.stop();
    expect(service.playbackBlocked()).toBe(false);
    expect(service.isReading()).toBe(false);
  });

  it('re-requests the current block when resuming from a blocked start', async () => {
    blockAutoplay();

    service.startReading('page-1');
    await new Promise(r => setTimeout(r, 0));

    const callsBefore = aiApiStub.textToSpeech.calls.count();
    service.resume();
    await new Promise(r => setTimeout(r, 0));

    // Resume must fetch audio again, not play an element with no usable source.
    // (Playback stays blocked here because the stub rejects every play(); on a
    // real device the tap that triggered resume() is what lifts the block.)
    expect(aiApiStub.textToSpeech.calls.count()).toBeGreaterThan(callsBefore);
    // It must still not have raced ahead while blocked.
    expect(service.currentBlockIndex()).toBe(0);
    expect(detailViewStub.goToPage).not.toHaveBeenCalled();
  });

});

describe('TtsService reading a selected area', () => {
  let service: TtsService;
  let detailViewStub: { pages: { pid: string }[]; goToPage: jasmine.Spy };
  let fetchBlocksForReading: jasmine.Spy;
  let toastShow: jasmine.Spy;
  let selectionMode: BehaviorSubject<boolean>;
  const region = { box: [0, 0, 100, 100], imageWidth: 1000, imageHeight: 1000 };

  function configure(blocks: { text: string }[]): void {
    detailViewStub = {
      pages: [{ pid: 'page-1' }, { pid: 'page-2' }],
      goToPage: jasmine.createSpy('goToPage'),
    };
    fetchBlocksForReading = jasmine.createSpy('fetchBlocksForReading').and.returnValue(of(blocks));
    toastShow = jasmine.createSpy('show');
    selectionMode = new BehaviorSubject<boolean>(true);

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        TtsService,
        { provide: AltoService, useValue: { fetchBlocksForReading } },
        { provide: AiApiService, useValue: {
          textToSpeech: () => of('AAAA'),
          detectLanguage: () => of('cs'),
          translate: (t: string) => of(t),
          googleTtsSupports,
        } },
        { provide: DetailViewService, useValue: detailViewStub },
        { provide: IIIFViewerService, useValue: {
          showTtsHighlight: () => {},
          clearTtsHighlight: () => {},
          isSelectionMode$: selectionMode.asObservable(),
        } },
        { provide: SettingsService, useValue: { settings: null } },
        { provide: ToastService, useValue: { show: toastShow } },
        { provide: AiPanelService, useValue: { showReadAlongText: () => {} } },
        appTranslationStub,
      ],
    });
    service = TestBed.inject(TtsService);
    spyOn((service as any).audio as HTMLAudioElement, 'play').and.returnValue(Promise.resolve());
  }

  afterEach(() => service.stop());

  it('asks for the blocks of the selected area', () => {
    configure([{ text: 'selected' }]);
    service.startReading('page-1', undefined, region);

    expect(fetchBlocksForReading).toHaveBeenCalledWith('page-1', region);
  });

  it('reads the whole page when nothing is selected', () => {
    configure([{ text: 'page' }]);
    service.startReading('page-1');

    expect(fetchBlocksForReading).toHaveBeenCalledWith('page-1', null);
  });

  it('stops after the area instead of turning to the next page', async () => {
    configure([{ text: 'selected' }]);
    service.startReading('page-1', undefined, region);
    await new Promise(r => setTimeout(r, 0));

    ((service as any).audio as HTMLAudioElement).dispatchEvent(new Event('ended'));

    expect(service.isReading()).toBe(false);
    expect(detailViewStub.goToPage).not.toHaveBeenCalled();
  });

  it('reports an empty area instead of moving on to the next page', () => {
    configure([]);
    service.startReading('page-1', undefined, region);

    expect(service.isReading()).toBe(false);
    expect(service.error()).toBe('ai.no-text-in-selection');
    expect(toastShow).toHaveBeenCalledWith('ai.no-text-in-selection');
    expect(detailViewStub.goToPage).not.toHaveBeenCalled();
  });

  it('tells the player that a selected area is read', () => {
    configure([{ text: 'selected' }]);
    service.startReading('page-1', undefined, region);
    expect(service.readingSelection()).toBe(true);

    service.stop();
    service.startReading('page-1');
    expect(service.readingSelection()).toBe(false);
  });

  it('stops reading the area when the selection is cancelled', () => {
    configure([{ text: 'selected' }]);
    service.startReading('page-1', undefined, region);

    selectionMode.next(false);

    expect(service.isReading()).toBe(false);
  });

  it('keeps reading the page when a selection is cancelled', () => {
    configure([{ text: 'page' }]);
    service.startReading('page-1');

    selectionMode.next(false);

    expect(service.isReading()).toBe(true);
  });
});

/**
 * Reading always speaks the full text, so an open summary must give way to the
 * text being heard — the transcript, or its translation when the voice speaks
 * another language.
 */
describe('TtsService and the AI panel', () => {
  let service: TtsService;
  let showReadAlongText: jasmine.Spy;
  const region = { box: [0, 0, 100, 100], imageWidth: 1000, imageHeight: 1000 };

  function configure(ttsVoices: unknown[] | null): void {
    showReadAlongText = jasmine.createSpy('showReadAlongText');
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        TtsService,
        { provide: AltoService, useValue: { fetchBlocksForReading: () => of([{ text: 'page' }]) } },
        { provide: AiApiService, useValue: {
          textToSpeech: () => of('AAAA'),
          detectLanguage: () => of('cs'),
          translate: (t: string) => of(t),
          googleTtsSupports,
        } },
        { provide: DetailViewService, useValue: { pages: [{ pid: 'page-1' }], goToPage: () => {} } },
        { provide: IIIFViewerService, useValue: { showTtsHighlight: () => {}, clearTtsHighlight: () => {} } },
        { provide: SettingsService, useValue: { settings: ttsVoices ? { ttsVoices } : null } },
        { provide: ToastService, useValue: { show: () => {} } },
        { provide: AiPanelService, useValue: { showReadAlongText } },
        appTranslationStub,
      ],
    });
    service = TestBed.inject(TtsService);
    spyOn((service as any).audio as HTMLAudioElement, 'play').and.returnValue(Promise.resolve());
  }

  afterEach(() => service.stop());

  it('asks the panel for the transcript when the voice speaks the text as is', () => {
    configure([{ langCode: 'cs', voice: 'cs-voice', isPrimary: true }]);
    service.startReading('page-1');

    expect(showReadAlongText).toHaveBeenCalledOnceWith('page-1', null, undefined);
  });

  it('asks the panel for the translation the voice speaks', () => {
    configure([{ langCode: 'en', voice: 'en-voice', isPrimary: true }]);
    service.startReading('page-1');

    expect(showReadAlongText).toHaveBeenCalledOnceWith('page-1', null, 'en');
  });

  it('keeps the selected area being read', () => {
    configure([{ langCode: 'cs', voice: 'cs-voice', isPrimary: true }]);
    service.startReading('page-1', undefined, region);

    expect(showReadAlongText).toHaveBeenCalledOnceWith('page-1', region, undefined);
  });
});

/**
 * A reader with no voices set gets the previous client's default: the UI
 * language read by OpenAI "fable", with text in other languages translated into
 * it. This also covers #161 — a Latin book no longer goes to Google, which has
 * no Latin voice and failed every block.
 */
describe('TtsService default voice', () => {
  let service: TtsService;
  let textToSpeech: jasmine.Spy;
  let translate: jasmine.Spy;
  let toastShow: jasmine.Spy;

  function configure(lang: string, ttsVoices: unknown[] | null = null): void {
    textToSpeech = jasmine.createSpy('textToSpeech').and.returnValue(of('AAAA'));
    translate = jasmine.createSpy('translate').and.callFake((t: string) => of(`[${t}]`));
    toastShow = jasmine.createSpy('show');
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        TtsService,
        { provide: AltoService, useValue: { fetchBlocksForReading: () => of([{ text: 'lorem' }, { text: 'ipsum' }, { text: 'dolor' }]) } },
        { provide: AiApiService, useValue: { textToSpeech, translate, detectLanguage: () => of(lang), googleTtsSupports } },
        { provide: DetailViewService, useValue: { pages: [{ pid: 'page-1' }], goToPage: () => {} } },
        { provide: IIIFViewerService, useValue: { showTtsHighlight: () => {}, clearTtsHighlight: () => {} } },
        { provide: SettingsService, useValue: { settings: ttsVoices ? { ttsVoices } : null } },
        { provide: ToastService, useValue: { show: toastShow } },
        { provide: AiPanelService, useValue: { showReadAlongText: () => {} } },
        appTranslationStub,
      ],
    });
    service = TestBed.inject(TtsService);
    spyOn((service as any).audio as HTMLAudioElement, 'play').and.returnValue(Promise.resolve());
  }

  afterEach(() => service.stop());

  it('translates text in another language to the UI language and reads it with fable', () => {
    configure('la');
    service.startReading('page-1');

    expect(translate).toHaveBeenCalledWith('lorem', 'sk');
    expect(textToSpeech).toHaveBeenCalledWith('[lorem]', 'sk', 'openai', 'fable');
  });

  it('reads text in the UI language as is with fable', () => {
    configure('sk');
    service.startReading('page-1');

    expect(translate).not.toHaveBeenCalled();
    expect(textToSpeech).toHaveBeenCalledWith('lorem', 'sk', 'openai', 'fable');
  });

  it('tells the player which language the text is translated into', () => {
    configure('la');
    service.startReading('page-1');
    expect(service.translatedTo()).toBe('sk');

    service.stop();
    configure('sk');
    service.startReading('page-1');
    expect(service.translatedTo()).toBeNull();
  });

  it('is loading until the audio starts playing', async () => {
    configure('sk');
    service.startReading('page-1');
    expect(service.loading()).toBe(true);

    await new Promise(r => setTimeout(r, 0));
    expect(service.loading()).toBe(false);

    service.stop();
    expect(service.loading()).toBe(false);
  });

  it('keeps a voice the reader set for other languages', () => {
    configure('la', [{ langCode: 'en', voice: 'en-voice', isPrimary: true }]);
    service.startReading('page-1');

    expect(textToSpeech).toHaveBeenCalledWith('[lorem]', 'en', 'google', 'en-voice');
  });

  it('tells the reader when reading keeps failing instead of stopping silently', async () => {
    configure('cs');
    textToSpeech.and.returnValue(throwError(() => new Error('api down')));

    service.startReading('page-1');
    await new Promise(r => setTimeout(r, 0));

    expect(service.isReading()).toBe(false);
    expect(toastShow).toHaveBeenCalledWith('ai.read-aloud-failed');
  });
});

/**
 * A voice saved in the settings while reading takes over at once: the block
 * being read starts again in the new voice, and nothing in the old voice plays.
 */
describe('TtsService voice change while reading', () => {
  let service: TtsService;
  let settings$: BehaviorSubject<any>;
  let replies: { args: unknown[]; reply: Subject<string> }[];
  let play: jasmine.Spy;
  let showReadAlongText: jasmine.Spy;

  const voices = (voice: string, langCode = 'cs') => ({ ttsVoices: [{ langCode, voice, provider: 'openai', isPrimary: true }] });
  const flush = () => new Promise(r => setTimeout(r, 0));

  beforeEach(() => {
    settings$ = new BehaviorSubject<any>(voices('alloy'));
    replies = [];
    showReadAlongText = jasmine.createSpy('showReadAlongText');
    const textToSpeech = jasmine.createSpy('textToSpeech').and.callFake((...args: unknown[]) => {
      const reply = new Subject<string>();
      replies.push({ args, reply });
      return reply;
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        TtsService,
        { provide: AltoService, useValue: { fetchBlocksForReading: () => of([{ text: 'one' }, { text: 'two' }, { text: 'three' }]) } },
        { provide: AiApiService, useValue: {
          textToSpeech, detectLanguage: () => of('cs'), googleTtsSupports,
          translate: (t: string, l: string) => of(`${l}:${t}`),
        } },
        { provide: DetailViewService, useValue: { pages: [{ pid: 'page-1' }], goToPage: () => {} } },
        { provide: IIIFViewerService, useValue: { showTtsHighlight: () => {}, clearTtsHighlight: () => {} } },
        { provide: SettingsService, useValue: { get settings() { return settings$.value; }, settings$ } },
        { provide: ToastService, useValue: { show: () => {} } },
        { provide: AiPanelService, useValue: { showReadAlongText } },
        appTranslationStub,
      ],
    });
    service = TestBed.inject(TtsService);
    play = spyOn((service as any).audio as HTMLAudioElement, 'play').and.returnValue(Promise.resolve());
  });

  afterEach(() => service.stop());

  /** Starts reading and lets the first block play in "alloy"; the prefetch of block two stays pending. */
  async function readFirstBlock(): Promise<void> {
    service.startReading('page-1');
    replies[0].reply.next('AAAA');
    await flush();
  }

  it('reads the current block again in the new voice', async () => {
    await readFirstBlock();
    expect(replies[0].args).toEqual(['one', 'cs', 'openai', 'alloy']);
    const before = replies.length;

    settings$.next(voices('nova'));

    const restarted = replies.slice(before);
    expect(restarted[0].args).toEqual(['one', 'cs', 'openai', 'nova']);
    expect(service.isReading()).toBe(true);
    expect(service.currentBlockIndex()).toBe(0);
  });

  it('never plays audio that was still on its way in the old voice', async () => {
    await readFirstBlock();
    const prefetchInOldVoice = replies[1];
    expect(prefetchInOldVoice.args[3]).toBe('alloy');

    settings$.next(voices('nova'));
    const restart = replies[replies.length - 1];
    restart.reply.next('BBBB');
    await flush();
    prefetchInOldVoice.reply.next('OLD!');
    await flush();

    // Block one ends: block two must be requested in the new voice, not taken from the old prefetch.
    ((service as any).audio as HTMLAudioElement).dispatchEvent(new Event('ended'));
    const next = replies[replies.length - 1];
    expect(next.args).toEqual(['two', 'cs', 'openai', 'nova']);
  });

  it('ignores a reply in the old voice that arrives after the restart', async () => {
    service.startReading('page-1');
    const firstInOldVoice = replies[0];
    const playAudioContent = spyOn(service as any, 'playAudioContent').and.callThrough();

    settings$.next(voices('nova'));
    firstInOldVoice.reply.next('OLD!');
    await flush();

    expect(playAudioContent).not.toHaveBeenCalled();
    expect(service.loading()).toBe(true);
  });

  it('plays again in the new voice when it was paused', async () => {
    await readFirstBlock();
    service.pause();

    settings$.next(voices('nova'));

    expect(service.isPaused()).toBe(false);
    expect(replies[replies.length - 1].args[3]).toBe('nova');
  });

  it('leaves the reading alone when the saved settings keep the same voice', async () => {
    await readFirstBlock();
    const before = replies.length;

    settings$.next({ ...voices('alloy'), theme: 'dark' });

    expect(replies.length).toBe(before);
  });

  it('switches to the translation the new voice speaks, in the player and the panel', async () => {
    await readFirstBlock();
    expect(service.translatedTo()).toBeNull();

    settings$.next(voices('fable', 'en'));

    expect(service.translatedTo()).toBe('en');
    expect(replies[replies.length - 1].args).toEqual(['en:one', 'en', 'openai', 'fable']);
    expect(showReadAlongText).toHaveBeenCalledWith('page-1', null, 'en');
  });

  it('does nothing when not reading', () => {
    settings$.next(voices('nova'));
    expect(replies.length).toBe(0);
  });
});
