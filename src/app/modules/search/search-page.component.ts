import { afterNextRender, Component, DestroyRef, ElementRef, inject } from '@angular/core';
import { CdkScrollable } from '@angular/cdk/scrolling';
import { ActivatedRoute } from '@angular/router';
import { ConfigService } from '../../core/config/config.service';

/** How long the page keeps a linked section in view while the content above it loads. */
const ANCHOR_SETTLE_MS = 4000;

@Component({
  selector: 'app-search-page',
  templateUrl: './search-page.component.html',
  styleUrl: './search-page.component.scss',
  standalone: false,
  hostDirectives: [CdkScrollable],
})
export class SearchPageComponent {
  private configService = inject(ConfigService);
  private route = inject(ActivatedRoute);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private destroyRef = inject(DestroyRef);

  sections = this.configService.homeSections;

  private stopFollowing: (() => void) | null = null;

  constructor() {
    afterNextRender(() => {
      const sub = this.route.fragment.subscribe(fragment => this.scrollToAnchor(fragment));
      this.destroyRef.onDestroy(() => {
        sub.unsubscribe();
        this.stopFollowing?.();
      });
    });
  }

  /**
   * Scrolls to the section whose `anchor` matches the URL fragment (`/#seznamy`).
   * Sections above it load lazily and change height, so the section is kept
   * in view until the page settles or the user scrolls on their own.
   */
  private scrollToAnchor(fragment: string | null): void {
    this.stopFollowing?.();
    this.stopFollowing = null;
    if (!fragment) return;

    const target = this.host.nativeElement.querySelector<HTMLElement>(`.home-section[id="${CSS.escape(fragment)}"]`);
    if (!target) return;

    const align = () => target.scrollIntoView({ block: 'start' });
    align();

    const observer = new ResizeObserver(align);
    observer.observe(this.host.nativeElement);
    const userEvents = ['wheel', 'touchstart', 'keydown', 'mousedown'];
    const timer = setTimeout(() => stop(), ANCHOR_SETTLE_MS);
    const stop = () => {
      observer.disconnect();
      clearTimeout(timer);
      userEvents.forEach(e => window.removeEventListener(e, stop));
    };
    userEvents.forEach(e => window.addEventListener(e, stop, { passive: true }));
    this.stopFollowing = stop;
  }
}
