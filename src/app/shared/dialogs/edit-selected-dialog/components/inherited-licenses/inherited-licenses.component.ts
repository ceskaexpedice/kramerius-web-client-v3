import { Component, effect, inject, input, signal } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { Subscription, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { SolrService } from '../../../../../core/solr/solr.service';
import { ConfigLabelPipe } from '../../../../pipes/config-label.pipe';

/**
 * Read-only list of the licenses a single object inherits from its ancestors.
 * The admin license sections only load the object's own licenses, so without this
 * an admin cannot tell what already applies from a parent (issue #127).
 * Shown only for a single selected object: several objects may inherit different sets.
 */
@Component({
  selector: 'app-inherited-licenses',
  standalone: true,
  imports: [TranslatePipe, ConfigLabelPipe],
  template: `
    @if (licenses().length > 0) {
      <div class="inherited-licenses">
        <span class="inherited-licenses__label">{{ 'inherited-licenses-label' | translate }}:</span>
        @for (license of licenses(); track license) {
          <span class="inherited-licenses__item">{{ license | configLabel:'license' }}</span>
        }
      </div>
    }
  `,
  styles: [`
    .inherited-licenses {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--spacing-x2);
      font-size: var(--font-size-small);
      color: var(--color-text-primary);
      margin-bottom: var(--spacing-x3);
    }

    .inherited-licenses__label {
      font-weight: 600;
    }

    .inherited-licenses__item {
      padding: 2px var(--spacing-x2);
      border-radius: var(--spacing-x1);
      border: 1px solid var(--color-border-bright);
      color: var(--color-text-primary);
    }
  `]
})
export class InheritedLicensesComponent {
  selectedIds = input<string[]>([]);

  licenses = signal<string[]>([]);

  private solrService = inject(SolrService);
  private sub?: Subscription;

  constructor() {
    effect(onCleanup => {
      const ids = this.selectedIds();
      this.licenses.set([]);
      if (ids.length !== 1) return;

      this.sub = this.solrService.getLicensesOfAncestors(ids[0]).pipe(
        catchError(() => of([] as string[]))
      ).subscribe(licenses => this.licenses.set([...new Set(licenses)]));
      onCleanup(() => this.sub?.unsubscribe());
    });
  }
}
