import { Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { BehaviorSubject } from 'rxjs';
import { DetailPagesGridComponent } from './detail-pages-grid.component';
import { DetailPageItemComponent } from '../detail-page-item/detail-page-item.component';
import { DetailViewService } from '../../services/detail-view.service';

/**
 * Stands in for the real item: same selector and inputs, but none of the
 * translate/environment/admin dependencies. What these tests measure is how
 * many of these end up in the DOM.
 */
@Component({
  selector: 'app-detail-page-item',
  standalone: true,
  host: { style: 'display: block' },
  template: `<div class="stub-item" style="aspect-ratio: 82.67/124;"></div>`,
})
class StubPageItemComponent {
  @Input() page: any;
  @Input() type: 'recording' | 'page' = 'page';
  @Input() pageType = '';
  @Input() pageNumber: string | number | null = null;
  @Input() isSelected = false;
  @Input() isLocked = false;
  @Input() isUnlocked = false;
  @Input() isAccessible = false;
  @Input() lockStyle: 'terminal' | 'dnntt' | 'default' = 'default';
  @Output() pageClicked = new EventEmitter<any>();
}

/**
 * Guards the virtualization of the page grid.
 *
 * A 1000-page document used to render one `app-detail-page-item` per page —
 * ~10k DOM nodes and 1000 `<img>`s that every change-detection tick then swept.
 * That made the old mobile slide-up panel stutter as it opened, since it ran
 * detectChanges() on each touchmove while the sidebar was still mounted.
 *
 * The assertions below are about *count*, not pixels: only the rows near the
 * scroll position may exist in the DOM, no matter how long the document is.
 */
describe('DetailPagesGridComponent virtualization', () => {

  const PAGE_COUNT = 1000;
  const COLUMNS = 3;

  const makePages = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      pid: `uuid:page-${i}`,
      model: 'page',
      'page.number': `${i + 1}`,
      'page.type': 'normalPage',
      'ds.img_full.mime': 'image/jpeg',
    }));

  /** Host giving the grid a bounded height, as the real sidebar does. */
  @Component({
    standalone: true,
    imports: [DetailPagesGridComponent],
    template: `
      <div class="scroll-host" style="height: 600px; width: 300px; display: flex; flex-direction: column;">
        <app-detail-pages-grid [type]="'page'"></app-detail-pages-grid>
      </div>
    `,
  })
  class HostComponent {}

  let fixture: ComponentFixture<HostComponent>;
  let pagesOnly$: BehaviorSubject<any[]>;
  let currentPageIndex: ReturnType<typeof signal<number>>;

  beforeEach(async () => {
    pagesOnly$ = new BehaviorSubject<any[]>(makePages(PAGE_COUNT));

    currentPageIndex = signal(0);
    const detailViewServiceStub: Partial<DetailViewService> = {
      pages$: pagesOnly$.asObservable(),
      pagesOnly$: pagesOnly$.asObservable(),
      filterJpegPages: (pages: any[]) => pages,
      isPageActiveByPid: (pid: string) => pid === `uuid:page-${currentPageIndex()}`,
      isPageLocked: () => false,
      isPageUnlocked: () => false,
      isDocumentRestrictedButAccessible: (() => false) as any,
      pageLockStyle: (() => 'default') as any,
      navigateToPage: jasmine.createSpy('navigateToPage'),
    };
    Object.defineProperty(detailViewServiceStub, 'currentPagePid', {
      get: () => `uuid:page-${currentPageIndex()}`,
    });
    Object.defineProperty(detailViewServiceStub, 'currentPageIndex', {
      get: () => currentPageIndex(),
    });

    await TestBed.configureTestingModule({
      imports: [HostComponent],
      providers: [
        { provide: DetailViewService, useValue: detailViewServiceStub },
      ],
    })
      // The item template pulls in translate/env/admin services that are
      // irrelevant here; the count of rendered items is what matters.
      .overrideComponent(DetailPagesGridComponent, {
        remove: { imports: [DetailPageItemComponent] },
        add: { imports: [StubPageItemComponent] },
      })
      .compileComponents();

    fixture = TestBed.createComponent(HostComponent);
  });

  /** Most tests start on page 1; the deep-link ones set the page first. */
  function render(): void {
    fixture.detectChanges();
  }

  function renderedItems(): number {
    return fixture.nativeElement.querySelectorAll('app-detail-page-item').length;
  }

  function gridInstance(): DetailPagesGridComponent {
    return fixture.debugElement.children[0].children[0].componentInstance;
  }

  /**
   * Lets the viewport measure itself and attach its embedded views. The CDK
   * measures on an animation frame and renders through its own scheduler, so a
   * synchronous detectChanges() alone leaves the range computed but unrendered.
   */
  async function settleViewport(): Promise<void> {
    fixture.detectChanges();
    gridInstance().viewport?.checkViewportSize();
    for (let i = 0; i < 3; i++) {
      await new Promise(resolve => requestAnimationFrame(() => resolve(null)));
      fixture.detectChanges();
      await fixture.whenStable();
    }
  }

  it('renders only a small window of a 1000-page document', async () => {
    await settleViewport();

    const rendered = renderedItems();

    expect(rendered).toBeGreaterThan(0);
    // The whole point: the DOM must not hold the full document. Generous upper
    // bound so buffer-size tuning does not turn into a failing test.
    expect(rendered).toBeLessThan(PAGE_COUNT / 4);
  });

  it('chunks pages into rows matching the grid column count', () => {
    render();
    const grid = gridInstance();

    const rows = grid.rows();
    expect(rows.length).toBe(Math.ceil(PAGE_COUNT / COLUMNS));
    expect(rows[0].length).toBe(COLUMNS);
    // Row contents stay in document order across the chunk boundary.
    expect(rows[0].map(p => p.pid)).toEqual(['uuid:page-0', 'uuid:page-1', 'uuid:page-2']);
    expect(rows[1][0].pid).toBe('uuid:page-3');
  });

  it('keeps the last row when the page count is not a multiple of the columns', () => {
    render();
    pagesOnly$.next(makePages(7));
    fixture.detectChanges();

    const grid = gridInstance();

    const rows = grid.rows();
    expect(rows.length).toBe(3);
    expect(rows[2].length).toBe(1);
    expect(rows[2][0].pid).toBe('uuid:page-6');
  });

  // The viewport places rows at index * itemSize. A row whose real height
  // differed (it used to be 8px shorter) drifted from that offset, and the
  // grid jumped each time the rendered range moved while scrolling.
  it('lays rows out exactly itemSize apart', async () => {
    await settleViewport();
    await new Promise(resolve => requestAnimationFrame(() => resolve(null)));
    await settleViewport();

    const grid = gridInstance();
    const cell = fixture.nativeElement.querySelector('app-detail-page-item') as HTMLElement;
    const rows = Array.from(fixture.nativeElement.querySelectorAll('.page--grid__row')) as HTMLElement[];

    expect(grid.rowHeight()).toBe(Math.ceil(cell.getBoundingClientRect().height) + 8);
    expect(rows[1].getBoundingClientRect().top - rows[0].getBoundingClientRect().top)
      .toBeCloseTo(grid.rowHeight(), 1);
  });

  it('renders every page of a short document (no virtualization loss)', async () => {
    pagesOnly$.next(makePages(6));
    await settleViewport();

    expect(renderedItems()).toBe(6);
  });

  function scrollTop(): number {
    return gridInstance().viewport!.measureScrollOffset();
  }

  async function frames(count: number): Promise<void> {
    for (let i = 0; i < count; i++) {
      await new Promise(resolve => requestAnimationFrame(() => resolve(null)));
      fixture.detectChanges();
    }
  }

  // Opening /view/…?page=… used to leave the grid at the first page: the jump
  // to the active row ran before the viewport could scroll and was clamped to 0.
  it('opens a deep link with the active page row at the top', async () => {
    currentPageIndex.set(300);
    render();
    await settleViewport();
    await frames(2);

    const grid = gridInstance();
    expect(scrollTop()).toBeCloseTo(100 * grid.rowHeight(), 0);
    const selected = fixture.debugElement.queryAll(By.directive(StubPageItemComponent))
      .find(item => item.componentInstance.isSelected);
    expect(selected?.componentInstance.page.pid).toBe('uuid:page-300');
  });

  // A deferred jump must never outlive a later page change.
  it('jumps to the latest active page, not a stale deferred one', async () => {
    currentPageIndex.set(300);
    render();
    currentPageIndex.set(600);
    fixture.detectChanges();
    await settleViewport();
    await frames(2);

    expect(scrollTop()).toBeCloseTo(200 * gridInstance().rowHeight(), 0);
  });

  // Browser scroll anchoring treats the rows the viewport swaps out above the
  // visible ones as a layout shift and pulls scrollTop back by them, so the
  // list kept snapping towards the top. Guarded by the global
  // `.cdk-virtual-scroll-viewport { overflow-anchor: none }` in styles.scss.
  it('keeps the scroll position while scrolling through swapped rows', async () => {
    render();
    await settleViewport();
    await frames(2);

    const element = gridInstance().viewport!.elementRef.nativeElement;
    expect(getComputedStyle(element).overflowAnchor).toBe('none');

    let expected = 0;
    for (let i = 0; i < 40; i++) {
      expected += 60;
      element.scrollTop = expected;
      await frames(1);
      expect(element.scrollTop).withContext(`step ${i}`).toBeCloseTo(expected, 0);
    }
  });

  // Cells are sized from the width. With a classic (space-taking) scrollbar, a
  // list just about as tall as the viewport flickered: the scrollbar narrowed
  // the cells, the rows got shorter, the scrollbar went away, and back (#213).
  // Guarded by `scrollbar-gutter: stable` on the viewport.
  it('keeps a stable width when the rows end right at the viewport bottom', async () => {
    const style = document.createElement('style');
    style.textContent = '::-webkit-scrollbar { width: 14px; }';
    document.head.appendChild(style);
    try {
      render();
      pagesOnly$.next(makePages(12));
      await settleViewport();
      await frames(2);

      const element = gridInstance().viewport!.elementRef.nativeElement;
      const host = fixture.nativeElement.querySelector('.scroll-host') as HTMLElement;
      // Just below the content height at full width: a scrollbar would be needed
      // there, but not once it has narrowed the rows.
      host.style.height = `${4 * gridInstance().rowHeight() - 4}px`;
      await frames(3);

      const widths = new Set<number>();
      for (let i = 0; i < 10; i++) {
        await frames(1);
        widths.add(element.clientWidth);
      }
      expect(widths.size).toBe(1);
    } finally {
      style.remove();
    }
  });

  // Unrelated store updates hand out a new pages array; that must not pull a
  // scrolled grid back to the active page.
  it('does not scroll back when the same pages are emitted again', async () => {
    render();
    await settleViewport();
    await frames(2);

    const element = gridInstance().viewport!.elementRef.nativeElement;
    element.scrollTop = 3000;
    await frames(2);

    pagesOnly$.next(makePages(PAGE_COUNT));
    await settleViewport();
    await frames(2);

    expect(element.scrollTop).toBeCloseTo(3000, 0);
  });
  // Paging with the arrows used to run up to three rows past the visible area
  // before the grid followed: the check used the rendered range, which holds
  // buffer rows beyond each edge (#212).
  it('keeps the active row and one row of context visible while paging', async () => {
    render();
    await settleViewport();
    await frames(2);

    const viewport = gridInstance().viewport!;
    const element = viewport.elementRef.nativeElement;
    // Land instantly instead of animating, so each step reads the final offset.
    spyOn(viewport, 'scrollToOffset').and.callFake((offset: number) => {
      element.scrollTop = offset;
    });

    const rowHeight = gridInstance().rowHeight();
    const check = (step: string) => {
      const row = Math.floor(currentPageIndex() / COLUMNS);
      const top = row * rowHeight;
      expect(top - rowHeight).withContext(`${step}: previous row`).toBeGreaterThanOrEqual(element.scrollTop - 1);
      expect(top + 2 * rowHeight).withContext(`${step}: next row`)
        .toBeLessThanOrEqual(element.scrollTop + element.clientHeight + 1);
    };

    for (let page = 3; page <= 60; page++) {
      currentPageIndex.set(page);
      fixture.detectChanges();
      await Promise.resolve();
      check(`forward to ${page}`);
    }
    // The grid moved one row at a time, not in jumps of several rows.
    const forwardTop = element.scrollTop;
    expect(forwardTop).toBeGreaterThan(0);

    for (let page = 59; page >= 3; page--) {
      currentPageIndex.set(page);
      fixture.detectChanges();
      await Promise.resolve();
      check(`back to ${page}`);
    }
  });

  it('does not scroll when the active page is already in view', async () => {
    render();
    await settleViewport();
    await frames(2);

    const viewport = gridInstance().viewport!;
    const spy = spyOn(viewport, 'scrollToOffset');
    currentPageIndex.set(4);
    fixture.detectChanges();
    await Promise.resolve();

    expect(spy).not.toHaveBeenCalled();
  });
});
