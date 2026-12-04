import { signal } from '@angular/core';
import { DetailViewService } from './detail-view.service';

/**
 * The image pager of a sound recording (#135) must count and step through the
 * items its grid shows: pages AND carrier scans on sound units (anything with a
 * JPEG). Counting only `page` models showed "01 / 00" for a record whose images
 * all sit on its sound units. Built without the injector, as in the convolute spec.
 */
describe('DetailViewService recording images', () => {
  const item = (pid: string, model: string, jpeg = true) =>
    ({ pid, model, ...(jpeg ? { 'ds.img_full.mime': 'image/jpeg' } : {}) });

  function service(pages: any[], current = 0): DetailViewService {
    const s = Object.create(DetailViewService.prototype) as DetailViewService;
    (s as any)._pages = signal(pages);
    (s as any)._currentPageIndex = signal(current);
    return s;
  }

  it('counts carrier scans on sound units, not only pages', () => {
    const s = service([item('u1', 'soundunit'), item('u2', 'soundunit')]);
    expect(s.totalPagesOnly).toBe(0);
    expect(s.recordingImages.length).toBe(2);
  });

  it('counts pages and sound-unit scans together, skipping items without an image', () => {
    const s = service([item('p1', 'page'), item('p2', 'page'), item('u1', 'soundunit'), item('u2', 'soundunit', false)]);
    expect(s.recordingImages.map(p => p.pid)).toEqual(['p1', 'p2', 'u1']);
  });

  it('reports the current position among the images', () => {
    const pages = [item('p1', 'page'), item('x', 'soundunit', false), item('u1', 'soundunit')];
    expect(service(pages, 2).currentRecordingImageIndex).toBe(1);
    expect(service(pages, 0).currentRecordingImageIndex).toBe(0);
  });

  it('opens the n-th image by its position in the full list', () => {
    const pages = [item('p1', 'page'), item('x', 'soundunit', false), item('u1', 'soundunit')];
    const s = service(pages);
    const goToPage = spyOn(s, 'goToPage');
    s.goToRecordingImage(1);
    expect(goToPage).toHaveBeenCalledWith(2);
    s.goToRecordingImage(5);
    expect(goToPage).toHaveBeenCalledTimes(1);
  });
});
