import { PanelToggleButtonComponent } from '../../shared/components/panel-toggle-button/panel-toggle-button.component';
import { PanelResizeHandleComponent } from '../../shared/components/panel-resize-handle/panel-resize-handle.component';
import { NgModule } from '@angular/core';
import { DetailViewPageComponent } from './detail-view-page.component';
import { RouterModule, Routes } from '@angular/router';
import {AsyncPipe, DatePipe, JsonPipe, NgIf} from '@angular/common';
import { ActionToolbarComponent } from '../../shared/components/action-toolbar/action-toolbar.component';
import { FilterSidebarComponent } from '../search-results-page/components/filter-sidebar/filter-sidebar.component';
import { ToolbarControlsComponent } from '../../shared/components/toolbar-controls/toolbar-controls.component';
import { ToolbarHeaderComponent } from '../../shared/components/toolbar-header/toolbar-header.component';
import { DetailPagesGridComponent } from './components/detail-pages-grid/detail-pages-grid.component';
import { InputComponent } from '../../shared/components/input/input.component';
import {SheetCloseButtonComponent} from "../../shared/components/sheet-close-button/sheet-close-button.component";
import {
  DetailViewBottomToolbarComponent
} from './components/detail-view-bottom-toolbar/detail-view-bottom-toolbar.component';
import { PageNavigatorComponent } from '../../shared/components/page-navigator/page-navigator.component';
import { TabsComponent } from '../../shared/components/tabs/tabs.component';
import { TabItemComponent } from '../../shared/components/tabs/tab-item.component';
import { DateNavigatorComponent } from '../../shared/components/date-navigator/date-navigator.component';
import { DetailLayoutComponent } from "../../shared/components/detail-layout/detail-layout.component";
import { TranslatePipe } from '@ngx-translate/core';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatNativeDateModule } from '@angular/material/core';
import { AdminActionsComponent } from '../../shared/components/admin-actions';
import { PdfViewerLazyComponent } from '../../shared/components/pdf-viewer/pdf-viewer-lazy.component';
import { PdfSidebarComponent } from '../../shared/components/pdf-sidebar/pdf-sidebar.component';
import { DocumentSidebarComponent } from '../../shared/components/document-sidebar/document-sidebar.component';
import { MetadataSidebarComponent } from '../../shared/components/metadata-sidebar/metadata-sidebar.component';
import { IIIFViewer } from '../../shared/components/iiif-viewer/iiif-viewer';
import { GeoreferenceViewerComponent } from '../../shared/components/georeference-viewer/georeference-viewer';
import { ViewerControls } from '../../shared/components/viewer-controls/viewer-controls';
import { ViewerTapToggleDirective } from '../../shared/directives/viewer-tap-toggle.directive';
import { FavoritesPopupComponent } from '../../shared/components/favorites-popup/favorites-popup.component';
import {InlineLoaderComponent} from '../../shared/components/inline-loader/inline-loader.component';
import { SelectionModeInfoComponent } from '../../shared/components/selection-mode-info/selection-mode-info.component';
import { TtsPlaybackBarComponent } from '../../shared/components/tts-playback-bar/tts-playback-bar.component';
import { DetailArticlesListComponent } from './components/detail-articles-list/detail-articles-list.component';
import { DetailPartsListComponent } from './components/detail-parts-list/detail-parts-list.component';
import {DocumentAccessDenied} from './components/access-denied/document-access-denied/document-access-denied';
import {DocumentSourceUnavailable} from './components/access-denied/document-source-unavailable/document-source-unavailable';
import { LicenseBarComponent } from './components/license-bar/license-bar.component';
import { MatDialogModule } from '@angular/material/dialog';
import { RestrictedPagesInfoDialogComponent } from '../../shared/dialogs/restricted-pages-info-dialog/restricted-pages-info-dialog.component';
import { EpubViewerComponent } from '../../shared/components/epub-viewer/epub-viewer';
import { EpubSidebarComponent } from '../../shared/components/epub-sidebar/epub-sidebar.component';
import { MobileNavBarComponent } from '../../shared/components/mobile-nav-bar/mobile-nav-bar.component';
import { FixedPanelComponent } from '../../shared/components/fixed-panel/fixed-panel.component';
import { FixedPanelEdgeDirective } from '../../shared/components/fixed-panel/fixed-panel-edge.directive';
import { MetadataSection } from '../../shared/components/metadata-section/metadata-section';
import { ExportDocumentSectionComponent } from '../../shared/components/metadata-sidebar/export-document-section-component/export-document-section-component';
import { SearchResultsSidebarComponent } from '../../shared/components/metadata-sidebar/search-results-sidebar/search-results-sidebar.component';
import { AiContentPanelComponent } from '../../shared/components/ai-content-panel/ai-content-panel.component';
import { AiActionsComponent } from '../../shared/components/metadata-sidebar/ai-actions/ai-actions.component';
import { FullscreenComponent } from '../../shared/components/fullscreen/fullscreen.component';
import { MusicTrackListComponent } from '../music/components/music-track-list/music-track-list.component';
import { devToolsGuard } from '../../core/guards/feature.guard';

const routes: Routes = [
  {
    // Developer page for opening a local EPUB file; not part of the product.
    path: 'test/epub',
    loadComponent: () => import('../../core/pages/epub-test/epub-test-page.component').then(c => c.EpubTestPageComponent),
    canActivate: [devToolsGuard]
  },
  {
    path: ':uuid', component: DetailViewPageComponent
  }
]

@NgModule({
  declarations: [
    DetailViewPageComponent
  ],
	imports: [
		RouterModule.forChild(routes),
    PanelToggleButtonComponent,
    PanelResizeHandleComponent,
		MatDatepickerModule,
		MatNativeDateModule,
		NgIf,
		AsyncPipe,
		JsonPipe,
		ActionToolbarComponent,
		FilterSidebarComponent,
		ToolbarControlsComponent,
		ToolbarHeaderComponent,
		DetailPagesGridComponent,
		InputComponent,
		SheetCloseButtonComponent,
		DetailViewBottomToolbarComponent,
		PageNavigatorComponent,
		TabsComponent,
		TabItemComponent,
		DateNavigatorComponent,
		DetailLayoutComponent,
		TranslatePipe,
		AdminActionsComponent,
		PdfViewerLazyComponent,
		PdfSidebarComponent,
		DocumentSidebarComponent,
		MetadataSidebarComponent,
		IIIFViewer,
		GeoreferenceViewerComponent,
		ViewerControls,
		ViewerTapToggleDirective,
		FavoritesPopupComponent,
		InlineLoaderComponent,
		SelectionModeInfoComponent,
		TtsPlaybackBarComponent,
		DetailArticlesListComponent,
		DetailPartsListComponent,
		DocumentAccessDenied,
		DocumentSourceUnavailable,
		DatePipe,
		LicenseBarComponent,
		MatDialogModule,
		RestrictedPagesInfoDialogComponent,
		EpubViewerComponent,
		EpubSidebarComponent,
		MobileNavBarComponent,
		FixedPanelComponent,
		FixedPanelEdgeDirective,
		MetadataSection,
		ExportDocumentSectionComponent,
		SearchResultsSidebarComponent,
		AiContentPanelComponent,
		AiActionsComponent,
		FullscreenComponent,
		MusicTrackListComponent,
	],
})

export class DetailViewPageModule { }
