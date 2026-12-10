import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of } from 'rxjs';
import OpenSeadragon from 'openseadragon';
import { IIIFViewerService } from './iiif-viewer.service';
import { EnvironmentService } from './environment.service';
import { CdkSourceService } from './cdk-source.service';
import { AltoService } from './alto.service';
import { AuthService } from '../../core/auth/auth.service';
import { ToastService } from './toast.service';
import { DetailFullscreenService } from './detail-fullscreen.service';

describe('IIIFViewerService.releaseViewer', () => {
  let service: IIIFViewerService;
  const fakeViewer = () => ({ setMouseNavEnabled: () => {}, removeOverlay: () => {} }) as unknown as OpenSeadragon.Viewer;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        IIIFViewerService,
        { provide: EnvironmentService, useValue: {} },
        { provide: CdkSourceService, useValue: { code$: of(null) } },
        { provide: AltoService, useValue: {} },
        { provide: AuthService, useValue: {} },
        { provide: ToastService, useValue: {} },
        { provide: DetailFullscreenService, useValue: {} },
        { provide: Router, useValue: {} },
      ],
    });
    service = TestBed.inject(IIIFViewerService);
  });

  /** Puts the service in selection mode on `viewer`, with its document Esc handler attached. */
  function enterSelectionMode(viewer: OpenSeadragon.Viewer): void {
    const s = service as any;
    s.viewer = viewer;
    s.isSelectionMode = true;
    s.attachKeyboardHandler();
  }

  it('leaves selection mode and drops the document Esc listener when its viewer is destroyed', () => {
    const viewer = fakeViewer();
    enterSelectionMode(viewer);
    const removeListener = spyOn(document, 'removeEventListener').and.callThrough();

    service.releaseViewer(viewer);

    expect((service as any).isSelectionMode).toBeFalse();
    expect(removeListener).toHaveBeenCalledWith('keydown', jasmine.any(Function));
  });

  it('leaves the selection alone when an older, already replaced viewer is destroyed', () => {
    enterSelectionMode(fakeViewer());

    service.releaseViewer(fakeViewer());

    expect((service as any).isSelectionMode).toBeTrue();
    service.releaseViewer((service as any).viewer);
  });
});
