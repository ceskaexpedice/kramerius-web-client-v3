import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { CdkSourceStatusService } from '../../../../../shared/services/cdk-source-status.service';

/**
 * Shown in place of the reader when every CDK member library that holds the
 * document is switched off (e.g. an outage at the library). The document is not
 * locked: it simply cannot be read from anywhere until a library is back.
 */
@Component({
  selector: 'app-document-source-unavailable',
  imports: [TranslatePipe],
  templateUrl: './document-source-unavailable.html',
  styleUrls: ['./document-source-unavailable.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DocumentSourceUnavailable {
  /** Codes of the switched-off libraries (e.g. `svkhk`). */
  readonly sources = input<string[]>([]);

  private sourceStatus = inject(CdkSourceStatusService);

  readonly sourceLabel = computed(() => this.sources().map(code => code.toUpperCase()).join(', '));

  /** Reloads the page, so the library status is read again and the document reopened. */
  retry(): void {
    this.sourceStatus.forgetSeen(this.sources());
    this.reload();
  }

  /** Seam for tests. */
  protected reload(): void {
    window.location.reload();
  }
}
