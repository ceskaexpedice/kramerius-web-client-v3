import { Component, inject } from '@angular/core';
import { MatDialogRef } from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';

/**
 * Cheat sheet of Solr query syntax (wildcards, boolean operators, phrase and
 * proximity search) – ported 1:1 from the old Kramerius web client.
 * Opened from the search input's help button and from the advanced search dialog.
 */
@Component({
  selector: 'app-search-help-dialog',
  imports: [TranslatePipe],
  templateUrl: './search-help-dialog.component.html',
  styleUrls: ['./search-help-dialog.component.scss', '../generic-dialog.scss']
})
export class SearchHelpDialogComponent {
  readonly dialogRef = inject(MatDialogRef<SearchHelpDialogComponent>);
  readonly items = [1, 2, 3, 4, 5, 6, 7];

  onClose(): void {
    this.dialogRef.close();
  }
}
