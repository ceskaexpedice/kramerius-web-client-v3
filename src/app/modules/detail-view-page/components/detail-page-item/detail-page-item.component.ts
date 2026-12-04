import { ChangeDetectionStrategy, Component, EventEmitter, inject, Input, Output } from '@angular/core';
import { EnvironmentService } from '../../../../shared/services/environment.service';
import { CdkSourceService } from '../../../../shared/services/cdk-source.service';
import {LowerCasePipe, NgClass, NgIf} from '@angular/common';
import { CheckboxComponent } from '../../../../shared/components/checkbox/checkbox.component';
import { AdminModeService } from '../../../../shared/services/admin-mode.service';
import { TranslatePipe } from '@ngx-translate/core';
import { ThumbnailImageComponent } from '../../../../shared/components/thumbnail-image/thumbnail-image.component';

export interface PreviewClickEvent {
  page: any;
  pageNumber: string | number | null;
  imageUrl: string;
}

/** Page types whose label differs on a sound document (cover = its sleeve). */
const SOUND_PAGE_TYPES = new Set(['cover', 'frontcover', 'backcover']);

@Component({
  selector: 'app-detail-page-item',
  imports: [
    NgClass,
    NgIf,
    CheckboxComponent,
    TranslatePipe,
    ThumbnailImageComponent,
    LowerCasePipe,
  ],
  templateUrl: './detail-page-item.component.html',
  styleUrl: './detail-page-item.component.scss',
  // OnPush: with ~1000 pages this component is the single hottest template in
  // the app. All of its inputs are plain values recomputed by the parent, and
  // the two signal reads in the template (cdkSource in getImageUrl(),
  // adminModeService in isItemSelected()) mark the view dirty on their own.
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DetailPageItemComponent {
  private krameriusBaseUrl: string;

  private envService = inject(EnvironmentService);
  private cdkSource = inject(CdkSourceService);
  public adminModeService = inject(AdminModeService);

  @Input() page: any; // Replace 'any' with the actual type of 'page' if known
  @Input() pageNumber: string | number | null = '0';
  @Input() pageNumberPosition: 'left' | 'right' | 'bottom-left' | 'bottom-right' = 'right';
  @Input() showPageNumberInSelectionMode: boolean = false;
  @Input() isSelected: boolean = false;

  @Input() type: 'recording' | 'page' = 'page';
  @Input() isLocked: boolean = false;
  @Input() isUnlocked: boolean = false;
  @Input() isAccessible: boolean = false;
  @Input() lockStyle: 'terminal' | 'dnntt' | 'default' = 'default';

  // Local selection mode inputs (when not using global AdminModeService)
  @Input() localSelectionMode: boolean = false;
  @Input() localIsSelected: boolean = false; // Local selection state

  // Page type label (e.g. 'normalpage', 'titlepage', etc.)
  @Input() pageType: string = '';

  /**
   * Translation key of the page-type label. A sound document's cover is its
   * sleeve/case ("obal"), not book boards ("desky"), so the image grid of a
   * recording uses the sound-specific labels where they exist (NDK sound standard, #135).
   */
  get pageTypeKey(): string {
    const type = (this.pageType || '').toLowerCase();
    return this.type === 'recording' && SOUND_PAGE_TYPES.has(type)
      ? `page_type.sound.${type}`
      : `page_type.${type}`;
  }

  // Show preview button
  @Input() showPreviewButton: boolean = false;

  @Output() pageClicked: EventEmitter<any> = new EventEmitter<any>();
  @Output() selectionToggled: EventEmitter<{ selected: boolean; event?: MouseEvent }> = new EventEmitter<{ selected: boolean; event?: MouseEvent }>();
  @Output() previewClicked: EventEmitter<PreviewClickEvent> = new EventEmitter<PreviewClickEvent>();

  constructor() {
    this.krameriusBaseUrl = this.envService.getApiUrl('items');
  }

  // Reads the signal, not getCode(): the CDK source is resolved from an effect
  // that runs after this template was already checked, which made the rendered
  // URL change between the two dev-mode passes (NG0100).
  getImageUrl(): string {
    return this.krameriusBaseUrl + this.cdkSource.prefixedItemPathSignal(this.page.pid, 'image/thumb');
  }

  getFullImageUrl(): string {
    return this.krameriusBaseUrl + this.cdkSource.prefixedItemPath(this.page.pid, 'image');
  }

  onPreviewClick(event: Event): void {
    event.preventDefault();
    event.stopPropagation();

    this.previewClicked.emit({
      page: this.page,
      pageNumber: this.pageNumber,
      imageUrl: this.getFullImageUrl()
    });
  }

  onPageClicked(event: MouseEvent) {
    // Check if we're in local selection mode first
    if (this.localSelectionMode) {
      event.preventDefault();
      this.selectionToggled.emit({ selected: !this.localIsSelected, event });
    } else if (this.adminModeService.adminMode()) {
      event.preventDefault();
      this.adminModeService.toggleItem(this.page.pid);
    } else {
      this.pageClicked.emit();
    }
  }

  onSelectionChange(selected: boolean): void {
    // Check if we're in local selection mode first
    if (this.localSelectionMode) {
      this.selectionToggled.emit({ selected });
    } else {
      if (selected) {
        this.adminModeService.selectItem(this.page.pid);
      } else {
        this.adminModeService.deselectItem(this.page.pid);
      }
    }
  }

  // Helper method to determine if selection mode is active (global or local)
  isInSelectionMode(): boolean {
    return this.localSelectionMode || this.adminModeService.adminMode();
  }

  // Helper method to determine if this item is selected (global or local)
  isItemSelected(): boolean {
    return this.localSelectionMode
      ? this.localIsSelected
      : this.adminModeService.isSelected(this.page.pid);
  }

}
