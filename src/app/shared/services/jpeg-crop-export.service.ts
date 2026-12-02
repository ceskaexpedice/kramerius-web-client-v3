import { Injectable, inject, signal } from '@angular/core';
import { Subject, Subscription, filter, skip } from 'rxjs';
import { IIIFViewerService } from './iiif-viewer.service';
import { ExportService } from './export.service';
import { DetailViewService } from '../../modules/detail-view-page/services/detail-view.service';

/**
 * Export JPEG of a page area: turns on area selection and exports the first
 * area drawn. The session lives here rather than in the export panel, because
 * on mobile the panel has to close to let the page take touches.
 */
@Injectable({ providedIn: 'root' })
export class JpegCropExportService {
  private readonly iiifViewerService = inject(IIIFViewerService);
  private readonly exportService = inject(ExportService);
  private readonly detailViewService = inject(DetailViewService);

  private session: Subscription | null = null;

  /** A crop is waiting for the user to select an area. */
  readonly active = signal(false);

  /** Emits after a selected area has been exported. */
  readonly exported$ = new Subject<void>();

  start(): void {
    if (this.session) {
      return;
    }
    this.active.set(true);
    // Both are BehaviorSubjects: skip their current value, react to changes only.
    const session = new Subscription();
    this.session = session;
    session.add(this.iiifViewerService.isSelectionMode$.pipe(skip(1), filter(on => !on))
      .subscribe(() => this.end()));
    session.add(this.iiifViewerService.selectedArea$.pipe(skip(1)).subscribe(rect => {
      const pid = this.detailViewService.currentPagePid;
      if (rect && pid && this.detailViewService.isActionAllowed('crop')) {
        this.end();
        this.exportService.exportJpegCrop(pid, rect);
        this.iiifViewerService.setSelectionMode(false);
        setTimeout(() => this.iiifViewerService.clearSelectedArea(), 0);
        this.exported$.next();
      }
    }));
    this.iiifViewerService.setSelectionMode(true);
  }

  cancel(): void {
    if (!this.session) {
      return;
    }
    this.end();
    this.iiifViewerService.setSelectionMode(false);
  }

  private end(): void {
    this.session?.unsubscribe();
    this.session = null;
    this.active.set(false);
  }
}
