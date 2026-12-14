import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { signal } from '@angular/core';
import { AiContentToolbarComponent } from './ai-content-toolbar.component';
import { AiPanelService } from '../../../services/ai-panel.service';
import { TtsService } from '../../../services/tts.service';
import { BreakpointService } from '../../../services/breakpoint.service';
import { DetailViewService } from '../../../../modules/detail-view-page/services/detail-view.service';

/**
 * The "copy to clipboard" button writes the panel text out directly, so it
 * sidesteps the `appNoTextCopy` protection on the panel body (user-select plus
 * the cancelled copy/cut events). Under `text: false` (DNNTO) it must not be
 * offered, or one click hands over exactly what those blocks prevent.
 */
describe('AiContentToolbarComponent copy gating', () => {
  function setup(textAllowed: boolean) {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [AiContentToolbarComponent, TranslateModule.forRoot()],
      providers: [
        {
          provide: AiPanelService,
          useValue: {
            contentType: signal('text'),
            content: signal('page text'),
            showOriginal: signal(false),
            targetLanguage: signal('cs'),
            summaryLanguage: signal('cs'),
          },
        },
        {
          provide: TtsService,
          useValue: { isReading: signal(false), isPaused: signal(false), playbackBlocked: signal(false) },
        },
        { provide: DetailViewService, useValue: { isActionAllowed: () => textAllowed } },
      ],
    });

    const fixture = TestBed.createComponent(AiContentToolbarComponent);
    fixture.detectChanges();
    return fixture;
  }

  it('offers the copy button when the license permits the text', () => {
    const fixture = setup(true);
    expect(fixture.componentInstance.canCopyContent).toBe(true);
    expect(fixture.nativeElement.querySelector('.icon-copy')).not.toBeNull();
  });

  it('hides the copy button when the license forbids taking the text', () => {
    const fixture = setup(false);
    expect(fixture.componentInstance.canCopyContent).toBe(false);
    expect(fixture.nativeElement.querySelector('.icon-copy')).toBeNull();
  });

  // Spies on the actual clipboard write (copyTextToClipboard is a plain module
  // export, so it is not patchable — and execCommand is what really matters).
  it('does not write to the clipboard even if copyContent is called directly', () => {
    // Hiding the button does not close the code path — the handler is the guard.
    const spy = spyOn(document, 'execCommand');
    const fixture = setup(false);

    fixture.componentInstance.copyContent();

    expect(spy).not.toHaveBeenCalled();
  });

  it('still copies when allowed', () => {
    const spy = spyOn(document, 'execCommand');
    const fixture = setup(true);

    fixture.componentInstance.copyContent();

    expect(spy).toHaveBeenCalledWith('copy');
  });
});

/**
 * On phones the toolbar must fit one row: the rarely used view actions move
 * into a popover, while "Original", close and the
 * read-aloud controls stay directly reachable.
 */
describe('AiContentToolbarComponent mobile layout', () => {
  function setup(mobile: boolean, reading = false, paused = false) {
    TestBed.resetTestingModule();
    const isReading = signal(reading);
    TestBed.configureTestingModule({
      imports: [AiContentToolbarComponent, TranslateModule.forRoot()],
      providers: [
        {
          provide: AiPanelService,
          useValue: {
            contentType: signal('translation'),
            content: signal('page text'),
            showOriginal: signal(true),
            targetLanguage: signal('cs'),
            summaryLanguage: signal('cs'),
          },
        },
        { provide: TtsService, useValue: { isReading, isPaused: signal(paused), playbackBlocked: signal(false) } },
        { provide: DetailViewService, useValue: { isActionAllowed: () => true } },
        { provide: BreakpointService, useValue: { isMobile: signal(mobile) } },
      ],
    });
    const fixture = TestBed.createComponent(AiContentToolbarComponent);
    // Wide host by default so the desktop layout does not depend on the runner's window.
    fixture.nativeElement.style.width = '800px';
    fixture.detectChanges();
    return fixture;
  }

  const q = (f: any, sel: string): HTMLElement | null => f.nativeElement.querySelector(sel);

  it('keeps the inline buttons and slide toggle on desktop', () => {
    const f = setup(false);
    expect(q(f, 'mat-slide-toggle')).not.toBeNull();
    expect(q(f, '.more-button')).toBeNull();
    expect(q(f, '.icon-copy')).not.toBeNull();
    expect(q(f, '.icon-maximize-3')).not.toBeNull();
  });

  it('keeps the Original switch and shows a collapsed more button on mobile', () => {
    const f = setup(true);
    expect(q(f, 'mat-slide-toggle')).not.toBeNull();
    expect(q(f, '.more-button')!.getAttribute('aria-expanded')).toBe('false');
    expect(q(f, '.icon-copy')).toBeNull();
    expect(q(f, '.icon-close')).not.toBeNull();
  });

  it('opens the popover with font size, fullscreen and copy, and closes it after fullscreen', () => {
    const f = setup(true);
    q(f, '.more-button')!.click();
    f.detectChanges();
    const pop = q(f, '.ai-content-toolbar__popover')!;
    expect(pop.querySelectorAll('button').length).toBe(4);

    spyOn(f.componentInstance.fullscreenToggle, 'emit');
    (pop.querySelector('.icon-maximize-3')!.parentElement as HTMLElement).click();
    f.detectChanges();
    expect(f.componentInstance.fullscreenToggle.emit).toHaveBeenCalled();
    expect(q(f, '.ai-content-toolbar__popover')).toBeNull();
  });

  it('shows the read-aloud controls in a block outside the popover while reading', () => {
    const f = setup(true, true);
    expect(q(f, '.ai-content-toolbar__reading')!.querySelectorAll('button').length).toBe(2);
  });

  it('switches to the compact layout on desktop when the panel is narrow, and back when wide', async () => {
    const f = setup(false);
    document.body.appendChild(f.nativeElement);
    const settle = async () => {
      await new Promise(r => setTimeout(r, 50));
      f.detectChanges();
    };

    f.nativeElement.style.width = '360px';
    await settle();
    expect(q(f, '.more-button')).not.toBeNull();
    expect(q(f, '.icon-copy')).toBeNull();

    f.nativeElement.style.width = '800px';
    await settle();
    expect(q(f, '.more-button')).toBeNull();
    expect(q(f, '.icon-copy')).not.toBeNull();
    f.nativeElement.remove();
  });

  it('groups the read-aloud controls on desktop too', () => {
    const f = setup(false, true);
    expect(q(f, '.ai-content-toolbar__reading')!.querySelectorAll('button').length).toBe(2);
  });

  it('animates the equalizer while playing and freezes it while paused', () => {
    expect(q(setup(true, true), '.ai-content-toolbar__eq')!.classList).not.toContain('paused');
    expect(q(setup(true, true, true), '.ai-content-toolbar__eq')!.classList).toContain('paused');
  });
});
