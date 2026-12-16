import { inject, Injectable, signal, effect, computed, untracked } from '@angular/core';
import { getOpenLicenses, getTerminalLicenses } from '../../../core/solr/solr-misc';
import { Page } from '../../../shared/models/page.model';
import { Store } from '@ngrx/store';
import { ActivatedRoute, Router } from '@angular/router';
import { APP_ROUTES_ENUM } from '../../../app.routes';
import {
  selectDocumentDetail,
  selectDocumentDetailError,
  selectDocumentDetailLoading,
  selectDocumentDetailOnlyRecordings,
  selectDocumentDetailPages,
  selectDocumentDetailOnlyArticles,
  selectDocumentDetailOnlyPages,
} from '../../../shared/state/document-detail/document-detail.selectors';
import {
  clearDocumentDetail,
  loadDocumentDetail,
} from '../../../shared/state/document-detail/document-detail.actions';
import { filter, map, Observable, skip, Subject, take, takeUntil } from 'rxjs';
import { SolrService } from '../../../core/solr/solr.service';
import {
  selectAvailableYears,
  selectPeriodicalChildren,
  selectPidFromAvailableYears,
} from '../../periodical/state/periodical-detail/periodical-detail.selectors';
import { RecordInfoService } from '../../../shared/services/record-info.service';
import { Metadata } from '../../../shared/models/metadata.model';
import { toSignal } from '@angular/core/rxjs-interop';
import { DocumentTypeEnum } from '../../constants/document-type';
import { canHaveVolumes } from '../../../shared/utils/multivolume';
import { loadPeriodical, loadPeriodicalItems } from '../../periodical/state/periodical-detail/periodical-detail.actions';
import { SolrSortDirections, SolrSortFields } from '../../../core/solr/solr-helpers';
import { IIIFViewerService } from '../../../shared/services/iiif-viewer.service';
import { IiifInfoPrefetchService } from '../../../shared/services/iiif-info-prefetch.service';
import { DocumentInfoService } from '../../../shared/services/document-info.service';
import { UiStateService } from '../../../shared/services/ui-state.service';
import { hasCalendarDisplayableChildren } from '../../models/periodical-item';
import { PdfService } from '../../../shared/services/pdf.service';
import { UserService } from '../../../shared/services/user.service';
import { RecordHandlerService } from '../../../shared/services/record-handler.service';
import { ConfigService } from '../../../core/config/config.service';
import { LicenseActionsConfig } from '../../../core/config/config.interfaces';
import { CdkSourceService } from '../../../shared/services/cdk-source.service';
import { coverAndContentUnlockedPids } from './cover-and-content-rule';
import { DetailViewStateService } from '../../../shared/services/detail-view-state.service';
import { parseIssueStartDate } from '../../../shared/utils/periodical-date';
import { Actions, ofType } from '@ngrx/effects';
import { reloadPagesForCdkCollectionSuccess } from '../../../shared/state/document-detail/document-detail.actions';

@Injectable({
  providedIn: 'root'
})
export class DetailViewService {

  // Plain detail state lives in DetailViewStateService so light consumers do
  // not import this viewer-heavy service; these are the very same signals.
  private state = inject(DetailViewStateService);

  _currentPageIndex = this.state.currentPageIndex;
  _pages = this.state.pages;
  _currentArticleIndex = signal<number>(0);
  _articles = signal<Page[]>([]);
  // PID of the page that the current article is displayed on (via foster_parents)
  _articlePagePid = this.state.articlePagePid;

  // Map of page PIDs that have been confirmed accessible (thumbnail loaded successfully)
  _pageAccessMap = signal<Map<string, boolean>>(new Map());

  soundRecordingViewMode = this.state.soundRecordingViewMode;

  private destroy$ = new Subject<void>();

  private store = inject(Store);
  private recordInfoService = inject(RecordInfoService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private iiifViewerService = inject(IIIFViewerService);
  private iiifInfoPrefetch = inject(IiifInfoPrefetchService);
  private documentInfoService = inject(DocumentInfoService);
  private uiStateService = inject(UiStateService);
  private pdfService = inject(PdfService);
  private userService = inject(UserService);
  private recordHandlerService = inject(RecordHandlerService);
  private configService = inject(ConfigService);
  private cdkSource = inject(CdkSourceService);
  private actions$ = inject(Actions, { optional: true });
  private solrService = inject(SolrService);

  pages$ = this.store.select(selectDocumentDetailPages);
  pagesOnly$ = this.store.select(selectDocumentDetailOnlyPages);

  filterJpegPages(pages: Page[]): Page[] {
    return pages.filter((p: any) => p['ds.img_full.mime'] === 'image/jpeg');
  }
  articles$ = this.store.select(selectDocumentDetailOnlyArticles);
  hasArticles$ = this.articles$.pipe(map(articles => articles && articles.length > 0));
  document$ = this.store.select(selectDocumentDetail);
  loading$ = this.store.select(selectDocumentDetailLoading);
  error$ = this.store.select(selectDocumentDetailError);
  periodicalChildren$ = this.store.select(selectPeriodicalChildren);

  private documentSignal = toSignal(this.document$, { initialValue: null });
  private periodicalChildrenSignal = toSignal(this.periodicalChildren$, { initialValue: [] as any[] });

  /** True only when at least one sibling issue has day+month, making the date navigator meaningful */
  canShowDateNavigator = computed<boolean>(() => hasCalendarDisplayableChildren(this.periodicalChildrenSignal()));

  /** Single source of truth for PDF document detection */
  isPdfComputed = computed<boolean>(() => {
    const doc = this.documentSignal();
    const pages = this._pages();
    return !!(doc?.pdf || pages.some((p: any) => p['ds.img_full.mime'] === 'application/pdf'));
  });

  /** Single source of truth for EPUB document detection */
  isEpubComputed = computed<boolean>(() => {
    const doc = this.documentSignal();
    const pages = this._pages();
    return !!(pages.some((p: any) => p['ds.img_full.mime'] === 'application/epub+zip') || doc?.model === 'epub');
  });

  constructor() {
    // Re-evaluate isDocumentAccessDenied whenever the document metadata is available
    // OR the user's licenses change (e.g. after login). Uses only static document-level
    // licenses so the flag is set before any page loads — preventing the first page's
    // runtime license from unlocking all grid pages.
    effect(() => {
      this.userService.licenses$(); // re-run when licenses change (login/logout)
      if (this.documentSignal()) {
        this.updateDocumentAccessDenied();
      }
    });

    // The backend's page info is the final word on a page of a locked document: when it
    // names no license, the page is locked even if the cover-and-content rule guessed
    // otherwise (the rule is a client-side copy of the backend's and can be wrong).
    effect(() => {
      if (this.documentInfoService.state() !== 'LOADED') return;
      const pid = this.documentInfoService.currentPageInfoPid();
      const info = this.documentInfoService.currentPageInfo();
      if (!pid || !info || !this.isDocumentAccessDenied()) return;
      // `image.type: 'none'` means the object is not in the source the info was asked
      // from (e.g. a request still carrying the previous document's library prefix),
      // not that the reader is denied it — that answer must not lock the page.
      if (info.image?.type === 'none') return;
      if (!info.providedByLicenses?.length) {
        untracked(() => this.markPageAsInaccessible(pid));
      }
    });

    // The metadata sidebar's initial open state (and its breakpoint re-apply)
    // is set up by DetailViewStateService, injected above.

    // Listen to pages changes and update the signal automatically
    this.pages$.pipe(takeUntil(this.destroy$)).subscribe(pages => {
      if (!this.isOnDetailViewPage()) {
        return;
      }

      if (pages) {
        this._pages.set(pages);

        const hasArticles = pages.some(p => p.model === DocumentTypeEnum.article);

        // Skip page URL check for PDF documents - PDF viewer handles its own page navigation
        // with format uuid_pageNumber instead of page PIDs
        if (!this.isPdf) {
          this.checkAndSetCurrentPageFromUrl();
        }

        // The detail page is reused between documents (links inside the detail,
        // browser back/forward), and only the first document read its page info
        // (loadDocument → loadPages). The next one kept the previous document's
        // access, licences and OCR flags, so the AI actions and the access gates
        // answered for a page no longer on screen.
        this.loadPageInfoIfStale();

        if (!hasArticles) {
          this._articles.set([]);
          // Only clear PDF data if we're NOT viewing a PDF document
          // Otherwise this resets the PDF viewer's page to 1
          if (!this.isPdf) {
            this.pdfService.clearPdfData();
          }
        }
      }
    });

    // Switching the CDK source swaps in the other library's copy, whose pages
    // have their own pids. The ?page= pid of the old library matches none of
    // them, so the reader kept the old pid in the URL and never re-read the page
    // info (licences, actions). Stay at the same position in the new copy.
    this.actions$?.pipe(
      ofType(reloadPagesForCdkCollectionSuccess),
      takeUntil(this.destroy$)
    ).subscribe(() => this.followPagesAfterSourceSwitch());

    // Listen to articles changes and update the signal automatically
    this.articles$.pipe(takeUntil(this.destroy$)).subscribe(articles => {
      if (!this.isOnDetailViewPage()) {
        return;
      }

      if (articles) {
        this._articles.set(articles);
        this._currentArticleIndex.set(0);

        // After articles are loaded, check if there's an article parameter in URL
        this.checkAndSetCurrentArticleFromUrl();
      } else {
        this.pdfService.clearPdfData();
      }
    });

  }

  private followPagesAfterSourceSwitch(): void {
    if (!this.isOnDetailViewPage() || this.isPdf) return;
    const pages = this._pages();
    if (!pages.length) return;
    const pageParam = this.router.parseUrl(this.router.url).queryParams['page'];
    // ?page= already names a page of this copy: the regular pages$ handling has it.
    if (pageParam && pages.some(p => p.pid === pageParam)) {
      this.loadPageInfo();
      return;
    }
    const index = Math.min(this._currentPageIndex(), pages.length - 1);
    this._currentPageIndex.set(index);
    this.changePageUrl(); // also reloads the page info
  }

  resetState(): void {
    this._pages.set([]);
    this._articles.set([]);
    this._currentPageIndex.set(0);
    this._currentArticleIndex.set(0);
    this._articlePagePid.set(null);
    this._pageAccessMap.set(new Map());
    this._isDocumentAccessDenied.set(false);
    // Leaving the document frees its lock slot for the next reader.
    this.documentInfoService.reset();
    this.pdfService.clearPdfData();
    this.store.dispatch(clearDocumentDetail());
    // Clear the CDK member-library source so the next document can't inherit the
    // previous one's code (e.g. an `svkhk` doc leaking `svkhk` into an `nkp` doc's
    // `items/…/info` and image calls before its own source is resolved).
    this.cdkSource.setCode(null);
    this.soundRecordingViewMode.set('records');
    this.uiStateService.setMetadataSidebarActiveTab(null);
    this.stripDetailViewOnlyParams();
  }

  // Strip detail-view-only params that may have leaked into the destination URL
  // via queryParamsHandling: 'merge' on the outgoing navigation.
  private stripDetailViewOnlyParams(): void {
    const url = new URL(window.location.href);
    if (url.searchParams.has('article')) {
      url.searchParams.delete('article');
      window.history.replaceState({}, '', url.toString());
    }
  }

  /**
   * Checks if the current route is a detail view or music view page
   */
  private isOnDetailViewPage(): boolean {
    return this.router.url.includes(`/${APP_ROUTES_ENUM.DETAIL_VIEW}`) ||
      this.router.url.includes(`/${APP_ROUTES_ENUM.MUSIC_VIEW}`);
  }

  setSoundRecordingViewView(view: any): void {
    this.soundRecordingViewMode.set(view);
  }

  get document(): Metadata | null {
    return this.documentSignal();
  }

  get pages() {
    return this._pages();
  }

  get pagesOnly() {
    return this.pages.filter(p => p.model === DocumentTypeEnum.page);
  }

  get currentPageIndex() {
    return this._currentPageIndex();
  }

  get totalPages(): number {
    return this._pages().length;
  }

  get totalPagesOnly(): number {
    return this._pages().filter(p => p.model === DocumentTypeEnum.page).length;
  }

  /**
   * Images of a sound recording, as its image grid shows them: pages AND the
   * carrier scans of its sound units (any item with a JPEG). The pager over that
   * grid must count and step through exactly these — counting only `page`
   * models showed "00" for a record whose images all sit on its sound units.
   */
  get recordingImages(): Page[] {
    return this.filterJpegPages(this._pages());
  }

  /** 0-based position of the current item among `recordingImages` (0 when it is not an image). */
  get currentRecordingImageIndex(): number {
    const current = this._pages()[this._currentPageIndex()];
    return Math.max(0, this.recordingImages.findIndex(p => p.pid === current?.pid));
  }

  /** Opens the `index`-th (0-based) recording image. */
  goToRecordingImage(index: number): void {
    const target = this.recordingImages[index];
    if (!target) return;
    this.goToPage(this._pages().findIndex(p => p.pid === target.pid));
  }

  get articles() {
    return this._articles();
  }

  get currentArticleIndex() {
    return this._currentArticleIndex();
  }

  get totalArticles(): number {
    return this._articles().length;
  }

  /**
   * The works bound in a convolute, in binding order, derived from the loaded
   * pages (SolrService.getConvolutePages stamps each page with its work).
   *
   * Empty for every other document, which is what keeps the "parts" sidebar tab
   * hidden outside convolutes.
   */
  convoluteParts(): { pid: string; title: string; firstPageIndex: number }[] {
    const parts: { pid: string; title: string; firstPageIndex: number }[] = [];
    this._pages().forEach((page: any, index: number) => {
      const pid = page['convolute.part.pid'];
      if (!pid || parts.some(p => p.pid === pid)) {
        return;
      }
      parts.push({ pid, title: page['convolute.part.title'] || '', firstPageIndex: index });
    });
    return parts;
  }

  hasConvoluteParts(): boolean {
    return this.convoluteParts().length > 0;
  }

  /** Index of the part that the currently displayed page belongs to (-1 when none). */
  currentConvolutePartIndex(): number {
    const current: any = this._pages()[this._currentPageIndex()];
    const pid = current?.['convolute.part.pid'];
    return pid ? this.convoluteParts().findIndex(p => p.pid === pid) : -1;
  }

  /** Jumps the reader to the first page of a bound work. */
  goToConvolutePart(index: number): void {
    const part = this.convoluteParts()[index];
    if (part) {
      this.goToPage(part.firstPageIndex);
    }
  }

  /**
   * True when the document is access-denied for the current user. Evaluated from static
   * document-level licenses only, so it stays stable during per-page loads (no lock blinking
   * when navigating between pages). Re-evaluated when the user's licenses change (login/logout).
   */
  private _isDocumentAccessDenied = signal<boolean>(false);
  readonly isDocumentAccessDenied = this._isDocumentAccessDenied.asReadonly();

  /**
   * Computed: lock icon style based on the document's licenses.
   * 'terminal' = terminal/onsite license (dnntt, onsite, onsite-sheetmusic)
   * 'default'  = other restricted license
   */
  pageLockStyle = computed<'terminal' | 'dnntt' | 'default'>(() => {
    const doc = this.documentSignal();
    if (!doc?.licences?.length) return 'default';
    const terminalLicenses = getTerminalLicenses();
    if (doc.licences.includes('dnntt')) return 'dnntt';
    if (doc.licences.some(l => terminalLicenses.includes(l))) return 'terminal';
    return 'default';
  });

  /**
   * Whether the licences permit `action` on the page the reader has open.
   *
   * The single place components ask "may this reader do X to *this page*".
   * Before this existed the permission matrix was configured but never read, so
   * every restricted action (text selection, area crop, JPEG/PDF/print export)
   * was offered on DNNTO documents. See `ConfigService.isLicenseActionAllowed`
   * for the most-restrictive-wins semantics.
   *
   * PAGE SCOPE. Use this only for actions whose output is the open page — crop,
   * text selection, single-page JPEG. For anything that produces the whole
   * document use `isDocumentActionAllowed`: a permissive page must not unlock an
   * export that reaches pages the reader never opened.
   *
   * Reads `currentPageInfo()`, `documentSignal()`, `_pages()` and `_currentPageIndex()`,
   * so calling this from a template or a `computed` registers a dependency on the
   * document, on the open page and on that page's loaded runtime info, and
   * re-evaluates when any of them changes. Callers that cache the result in a plain
   * field instead would go stale on the next page.
   */
  isActionAllowed(action: keyof LicenseActionsConfig): boolean {
    return this.configService.isLicenseActionAllowed(this.effectiveLicences(), action);
  }

  /**
   * Whether the licences permit `action` on the document as a whole.
   *
   * DOCUMENT SCOPE — the counterpart to `isActionAllowed`, for exports that
   * deliver more than the open page: whole-document PDF, print, EPUB, TXT.
   *
   * The runtime `providedByLicenses` is deliberately NOT consulted here. It answers
   * "under which licence is this ONE page being served", which says nothing about
   * the pages the reader has not opened. On a `dnnto` document with a single public
   * page, honouring it would hand out an export of all 230 pages — including the
   * restricted ones — off the back of the one page that happens to be open.
   *
   * So this stays on the static licences, where a `dnnto` flag anywhere in the
   * document's own licences still denies the whole-document export.
   */
  isDocumentActionAllowed(action: keyof LicenseActionsConfig): boolean {
    return this.configService.isLicenseActionAllowed(this.documentLicences(), action);
  }

  /**
   * The licences that govern what the reader may do to the page on screen.
   *
   * `providedByLicenses` from `items/{pid}/info` wins whenever it is non-empty. It
   * is the backend's runtime answer to "under which licence am I serving this page
   * to this reader", which is not the same question as "which licence flags hang on
   * this object". A page flagged `dnnto` in Solr whose protection no longer applies
   * is served as `["public"]` — the viewer renders it as public, so gating page
   * actions on the Solr flag contradicted the very response that put the page on
   * screen and emptied the export tab on a document the reader was plainly allowed
   * to read.
   *
   * Its authority stops at the open page, which is why only `isActionAllowed` reads
   * this and `isDocumentActionAllowed` does not.
   *
   * An empty `providedByLicenses` means the backend is serving nothing, so it grants
   * nothing: that case falls through to the static fields below rather than being
   * read as "no licence, therefore unrestricted".
   *
   * The static fallback keeps the page on screen deciding over the parent document.
   * `Metadata.licences` comes from Solr's `licenses.facet`, which is the union of the
   * whole tree — the object's own licences, its ancestors' AND its descendants'
   * (`contains_licenses`). Under most-restrictive-wins that union is far too broad: a
   * periodical issue of a `dnnto` title reports `["public","dnnto","covid"]`.
   *
   * A page carries both licences set directly on it and those inherited from its
   * ancestors, and both bind it, so the two are combined. The document stays as the
   * fallback for views with no page list (sound recordings, PDF documents) and for a
   * page indexed without any licence — otherwise a gap in the index would silently
   * unlock a restricted document.
   */
  private effectiveLicences(): string[] | null | undefined {
    // Reads the `currentPageInfo` signal, so `isActionAllowed` re-evaluates once the
    // info request resolves — the gates are rendered before it lands.
    const runtimeLicences = this.documentInfoService.currentPageInfo()?.providedByLicenses;
    const openLicence = this.openLicenceOfPage(runtimeLicences);
    if (openLicence) {
      return [openLicence];
    }
    if (runtimeLicences?.length) {
      return runtimeLicences;
    }

    return this.pageLicences() ?? this.documentLicences();
  }

  /**
   * The open licence the page on screen is public under, or null.
   *
   * A public page wins over a restricting licence that also applies to it. For a
   * reader who holds `dnnto`, the backend names `dnnto` as the licence serving a
   * page that it serves anonymously as `public` (a public issue of Lidové noviny,
   * whose title also carries `dnnto`), and the AI actions and text exports then
   * reported a copyright block on a public page.
   *
   * Only the open page counts: its runtime licences, its own static licences and
   * its Solr `accessibility`. The document's `licences` are left out — they are
   * the union of the whole tree, descendants included, and would open restricted
   * pages of a title that has some public issues.
   */
  private openLicenceOfPage(runtimeLicences: string[] | undefined): string | null {
    const configured = getOpenLicenses();
    const open = configured.length ? configured : ['public'];
    const page = this.getCurrentPage() as any;
    const own: string[] = page?.licences ?? page?.['licenses'] ?? [];
    const match = [...(runtimeLicences ?? []), ...own].find(l => open.includes(l));
    if (match) return match;
    return page?.accessibility === 'public' ? open[0] : null;
  }

  /**
   * The static licences of the page on screen — its own plus its ancestors', which
   * both bind it. Null when there is no page or the page is indexed without any
   * licence, so callers fall back to the document rather than treating the gap as
   * permission.
   */
  private pageLicences(): string[] | null {
    const page = this.getCurrentPage() as any;
    if (!page) return null;
    // Pages reach the store as raw Solr docs, so the field is `licenses`; the
    // `Page` model spells its own copy `licences`. Read whichever is present.
    const licences = [
      ...(page.licences ?? page['licenses'] ?? []),
      ...(page.licenses_of_ancestors ?? []),
    ];
    return licences.length ? licences : null;
  }

  private documentLicences(): string[] | null | undefined {
    return this.documentSignal()?.licences;
  }

  /**
   * Computed: true when a license bar is shown — document has a bar-configured license (non-public)
   * and the user is authenticated. Mirrors the LicenseBarComponent visibility condition.
   * Used to show the green open-lock badge on every grid page thumbnail.
   */
  isDocumentRestrictedButAccessible = computed<boolean>(() => {
    const doc = this.documentSignal();
    if (!doc?.licences?.length) return false;
    const docLicenses = doc.licences;
    if (docLicenses.includes('public')) return false;
    const bars = this.configService.getLicenseBars();
    return bars.some(bar => bar.licenses.some(l => docLicenses.includes(l))) && this.userService.isLoggedIn;
  });

  /**
   * Re-evaluates whether the document is access-denied. Runs when document metadata arrives
   * and whenever the user's licenses change (e.g. after login), so gaining access clears the
   * flag and unlocks the grid without requiring a full page reload.
   *
   * Uses only static document-level licenses to determine restricted access — NOT the per-page
   * runtime providedByLicenses. This prevents the first accessible page's runtime license from
   * making the document appear fully open on initial load.
   */
  updateDocumentAccessDenied(): void {
    const doc = this.documentSignal();
    if (!doc) return;
    // A document whose every library is switched off is unavailable, not locked:
    // no lock icons and no "why are some pages locked" dialog.
    if (doc.unavailableCdkSources?.length) {
      this._isDocumentAccessDenied.set(false);
      return;
    }
    const licences = doc.licences ?? [];
    const isPublic = this.recordHandlerService.isRecordPublic(licences);
    const userHasAccess = this.userService.hasAnyLicense(licences);
    this._isDocumentAccessDenied.set(!isPublic && !userHasAccess);
  }

  /**
   * Mark a page as accessible (thumbnail loaded successfully — runtime license applied).
   */
  markPageAsAccessible(pid: string): void {
    const map = new Map(this._pageAccessMap());
    map.set(pid, true);
    this._pageAccessMap.set(map);
  }

  /**
   * Mark a page as not accessible: the backend's page info for it named no license.
   * Overrides a guess from the cover-and-content rule that turned out wrong.
   */
  markPageAsInaccessible(pid: string): void {
    if (this._pageAccessMap().get(pid) === false) return;
    const map = new Map(this._pageAccessMap());
    map.set(pid, false);
    this._pageAccessMap.set(map);
  }

  /**
   * Pages of a locked document that the backend's "cover and content" runtime license
   * opens (cover, title page, table of contents…), precomputed from the configured rule
   * so they show as unlocked before the reader opens each one (issue #121).
   * See coverAndContentUnlockedPids for when it is empty.
   */
  private _ruleUnlockedPids = computed<Set<string>>(() => {
    if (!this.isDocumentAccessDenied()) return new Set();
    return coverAndContentUnlockedPids(
      this.configService.coverAndContentRule,
      this.documentSignal(),
      this._pages(),
      this.cdkSource.codeSignal(),
    );
  });

  /**
   * Whether a page of a locked document is accessible: the backend's answer for that
   * page once known (page opened), otherwise the cover-and-content rule's guess.
   */
  private isPageKnownAccessible(pid: string): boolean {
    const known = this._pageAccessMap().get(pid);
    return known !== undefined ? known : this._ruleUnlockedPids().has(pid);
  }

  /**
   * Returns true if the page should show a lock overlay:
   * document access is denied AND the page is not known to be accessible.
   */
  isPageLocked(pid: string): boolean {
    if (!this.isDocumentAccessDenied()) return false;
    return !this.isPageKnownAccessible(pid);
  }

  /**
   * Returns true if the page is accessible (runtime license unlocked it, or the
   * cover-and-content rule says it will) while the document itself is access-denied.
   */
  isPageUnlocked(pid: string): boolean {
    if (!this.isDocumentAccessDenied()) return false;
    return this.isPageKnownAccessible(pid);
  }

  get isPdf(): boolean {
    return this.isPdfComputed();
  }

  get isEpub(): boolean {
    return this.isEpubComputed();
  }

  get currentPagePid(): string | null {
    // When viewing an article, use the foster-child page PID
    const articlePagePid = this._articlePagePid();
    if (articlePagePid) {
      return articlePagePid;
    }
    const currentPage = this.getCurrentPage();
    return currentPage ? currentPage.pid : null;
  }

  get isCurrentPageAccessible(): boolean {
    const currentPage = this.getCurrentPage();
    if (!currentPage) {
      return false;
    }

    return this.userService.hasAnyLicense(currentPage.licenses_of_ancestors);
  }

  get currentArticlePid(): string | null {
    const currentArticle = this.getCurrentArticle();
    return currentArticle ? currentArticle.pid : null;
  }

  get metadataSidebarVisible(): boolean {
    return this.uiStateService.metadataSidebarOpen();
  }

  get title(): string {
    // if model is soundrecording return title · author[0] · year
    if (this.document?.model === DocumentTypeEnum.soundrecording) {
      const title = this.document.mainTitle;
      const author = this.document.authors[0]?.name || '';
      const year = this.document.dateStr || '';

      return `${title} · ${author} · ${year}`;
    }

    return this.document?.mainTitle || '';
  }

  loadDocument() {
    this.store.dispatch(loadDocumentDetail({}));

    if (this.uiStateService.metadataSidebarActiveTab() !== 'search') {
      this.uiStateService.setMetadataSidebarActiveTab('description');
    }

    this.document$.pipe(
      skip(1),
      take(1)
    ).subscribe((doc) => {
      this.loadPages(doc);

      // If document is from a periodical, proactively load periodical children data
      // Skip for periodicalvolume — its pages are already loaded as children
      if (doc?.model !== DocumentTypeEnum.periodicalvolume &&
          ((doc?.rootModel === DocumentTypeEnum.periodical && doc?.model !== DocumentTypeEnum.supplement) || doc?.model === DocumentTypeEnum.periodicalitem)) {
        this.loadPeriodicalChildren(doc);
      }
    });
  }

  /**
   * The detail page is reused between documents, so loadDocument() (run once,
   * on init) does not reload the volume's issues. An issue reached by a plain
   * link (the neighbour block, search results) from another volume would keep
   * the old volume's list: the date arrows and the neighbour block then find
   * nothing. Load its volume unless the issue is already in the list.
   */
  syncPeriodicalChildren(doc: any) {
    if (doc?.model !== DocumentTypeEnum.periodicalitem || !doc.uuid) return;
    this.periodicalChildren$.pipe(take(1)).subscribe(children => {
      if (!children?.some(child => child.pid === doc.uuid)) {
        this.loadPeriodicalChildren(doc);
      }
    });
  }

  private loadPeriodicalChildren(doc: any) {
    if (doc?.rootModel === DocumentTypeEnum.periodical || doc?.model === DocumentTypeEnum.periodicalitem) {

      // Fallback: If document is directly a periodicalitem, try to get parent info
      if (doc?.model === DocumentTypeEnum.periodicalitem && doc?.ownParentPid) {
        this.store.dispatch(loadPeriodicalItems({
          parentVolumeUuid: doc.ownParentPid
        }));

        return;
      }

      // Default fallback: Load entire periodical structure
      const rootPid = doc?.rootPid || doc?.uuid;
      if (rootPid) {
        this.store.dispatch(loadPeriodical({
          uuid: rootPid,
          filters: [],
          advancedQuery: '',
          page: 0,
          pageCount: 1000,
          sortBy: SolrSortFields.relevance,
          sortDirection: SolrSortDirections.asc
        }));
      }
    }
  }

  loadPages(doc?: Metadata | null) {
    this.store.select(selectDocumentDetailPages)
      .pipe(take(1))
      .subscribe(pages => {
        let safePages = pages ?? [];
        const model = doc?.model || this.document?.model;

        // When the document is a periodicalvolume, children may include both
        // pages and periodicalitems. Keep only actual pages for the viewer.
        if (model === DocumentTypeEnum.periodicalvolume) {
          safePages = safePages.filter((p: any) => p.model === DocumentTypeEnum.page);
        }

        this._pages.set(safePages);

        // Skip page URL check for sound recordings and PDF documents
        // PDF viewer handles its own page navigation with format uuid_pageNumber
        if (model !== DocumentTypeEnum.soundrecording && !this.isPdf) {
          this.checkAndSetCurrentPageFromUrl();
        }

        // The pages$ subscription may have requested it already.
        this.loadPageInfoIfStale();
      });
  }

  getSoundRecordings(): Observable<Page[] | undefined> {
    // selectDocumentDetailOnlyRecordings
    return this.store.select(selectDocumentDetailOnlyRecordings);
  }

  checkAndSetCurrentPageFromUrl() {
    // Only run this logic if we are on the Detail View or Music View page
    if (!this.router.url.includes(`/${APP_ROUTES_ENUM.DETAIL_VIEW}`) && !this.router.url.includes(`/${APP_ROUTES_ENUM.MUSIC_VIEW}`)) {
      return;
    }

    // Check if there is a page parameter in the URL
    // Use parseUrl to avoid ActivatedRoute scoping issues in Singleton service
    const urlTree = this.router.parseUrl(this.router.url);
    const queryParams = urlTree.queryParams;
    const pageParam = queryParams['page'];

    if (pageParam) {
      const pageIndex = this._pages().findIndex(page => page.pid === pageParam);

      if (pageIndex !== -1) {
        this._currentPageIndex.set(pageIndex);
      }
    } else {
      // If article is selected, don't force a default page
      if (queryParams['article']) {
        return;
      }
      // No page param - default to first page
      // Children that are volumes/issues mean a multi-volume work or periodical — the
      // page redirects to its volumes list, so no default page is set. A
      // sheetmusic/map/graphic child is a volume of a multi-volume work (#136).
      const isMonographUnit = this.pages.some(page => page.model === DocumentTypeEnum.monographunit || page.model === DocumentTypeEnum.periodicalvolume || page.model === DocumentTypeEnum.periodicalitem
        || canHaveVolumes(page.model) && page.model !== DocumentTypeEnum.monograph);
      if (this._pages().length > 0 && !isMonographUnit) {
        // Inside a convolute the reader holds every bound work's pages, so index
        // 0 is the first page of the *first* work. Start at the opened work's own
        // first page instead; other documents keep starting at 0.
        const startIndex = this.firstPageIndexOfOpenedDocument();
        this._currentPageIndex.set(startIndex);
        this.router.navigate([], {
          relativeTo: this.route,
          queryParams: { page: this.pages[startIndex].pid },
          queryParamsHandling: "merge",
          replaceUrl: true
        })
      }
    }
  }

  /**
   * Index of the first page belonging to the document that was actually opened.
   *
   * Normally that is 0. Inside a convolute the reader holds the pages of every
   * bound work (see SolrService.getConvolutePages), so opening the second work
   * must not drop the user on the first work's opening page.
   *
   * Falls back to 0 whenever the pages carry no parent information or none match
   * — a wrong-but-harmless first page beats an out-of-range index.
   */
  private firstPageIndexOfOpenedDocument(): number {
    const openedPid = this.document?.uuid;
    if (!openedPid) {
      return 0;
    }
    const index = this._pages().findIndex((page: any) => page['own_parent.pid'] === openedPid);
    return index === -1 ? 0 : index;
  }

  checkAndSetCurrentArticleFromUrl() {
    // Only run this logic if we are on the Detail View or Music View page
    if (!this.router.url.includes(`/${APP_ROUTES_ENUM.DETAIL_VIEW}`) && !this.router.url.includes(`/${APP_ROUTES_ENUM.MUSIC_VIEW}`)) {
      return;
    }

    // Check if there is an article parameter in the URL
    const articleParam = this.route.snapshot.queryParams['article'];

    if (articleParam) {
      const articleIndex = this._articles().findIndex(article => article.pid === articleParam);

      if (articleIndex !== -1) {
        this._currentArticleIndex.set(articleIndex);
        // For non-PDF articles, fetch the foster-child page and navigate to ?page=
        if (!this.isPdf) {
          this.goToArticle(articleIndex);
        }
      }
    } else {
      // Auto-select first article only if isPdf (document has PDF or pages have PDF mime type)
      if (this._articles().length > 0 && this.isPdf) {
        this._currentArticleIndex.set(0);
        this.router.navigate([], {
          relativeTo: this.route,
          queryParams: {
            article: this.articles[0].pid,
            page: null
          },
          queryParamsHandling: "merge",
          replaceUrl: true
        });
      }
    }
  }

  setPages(pages: Page[]) {
    this._pages.set(pages);
    this._articles.set([]);
    this.pdfService.clearPdfData();
    this._currentPageIndex.set(0);
  }

  goToPage(index: number) {
    if (index >= 0 && index < this._pages().length) {
      this._currentPageIndex.set(index);

      if (this.document?.model === DocumentTypeEnum.soundrecording && this.soundRecordingViewMode() === 'records') {
        this.soundRecordingViewMode.set('images');
      }

      this.changePageUrl();
    }
  }

  /**
   * Navigates to a specific page by its PID
   * @param pid - Page PID to navigate to
   */
  navigateToPage(pid: string): void {
    const pages = this._pages();
    const pageIndex = pages.findIndex(page => page.pid === pid);

    if (pageIndex !== -1) {
      this.goToPage(pageIndex);
    } else {
      console.warn(`Page with PID ${pid} not found in pages array`);
    }
  }

  goToArticle(index: number) {
    if (index >= 0 && index < this._articles().length) {
      this._currentArticleIndex.set(index);
      const article = this._articles()[index];

      if (this.isPdf) {
        // PDF article: set ?article=<pid> so the PDF viewer loads the correct article
        this._articlePagePid.set(null);
        this.changeArticleUrl();
        this.loadPageInfo();
      } else {
        // Non-PDF periodical article: fetch the foster-child page and navigate to
        // ?page=<foster_page_pid>&article=<article_pid> — keeping ?article= in the URL
        // so downstream consumers (hierarchy selector, citation dialog) know the current
        // article context. The viewer routing is gated by articleMetadata.pdf in the
        // template, so the IIIF viewer still renders for non-PDF articles.
        this.solrService.getPagesByFosterParent(article.pid).pipe(take(1)).subscribe(pages => {
          if (pages && pages.length > 0) {
            this._articlePagePid.set(pages[0].pid);
            this.router.navigate([], {
              relativeTo: this.route,
              queryParams: { page: pages[0].pid, article: article.pid },
              queryParamsHandling: 'merge',
              replaceUrl: true,
            });
            this.loadPageInfo();
          }
        });
      }
    }
  }

  /**
   * Navigates to a specific article by its PID
   * @param pid - Article PID to navigate to
   */
  navigateToArticle(pid: string): void {
    const articles = this._articles();
    const articleIndex = articles.findIndex(article => article.pid === pid);

    if (articleIndex !== -1) {
      this.goToArticle(articleIndex);
    } else {
      console.warn(`Article with PID ${pid} not found in articles array`);
    }
  }

  changeArticleUrl() {
    const currentArticle = this.getCurrentArticle();

    if (currentArticle) {
      this.router.navigate([], {
        relativeTo: this.route,
        queryParams: {
          article: currentArticle.pid,
          page: null
        },
        queryParamsHandling: 'merge',
        replaceUrl: true
      });
    }
  }

  changePageUrl() {
    const currentPage = this.getCurrentPage();
    // add to url ?page=PAGE_PID

    if (currentPage) {
      // Clear article page pid when navigating to a regular page
      this._articlePagePid.set(null);

      // Preserve fulltext param from URL (set via window.history.replaceState)
      const url = new URL(window.location.href);
      const fulltext = url.searchParams.get('fulltext');

      this.router.navigate([], {
        relativeTo: this.route,
        queryParams: {
          page: currentPage.pid,
          article: null,
          fulltext: fulltext || null
        },
        queryParamsHandling: 'merge',
        replaceUrl: true
      });

      // Fetch page info from API
      this.loadPageInfo();
    }
  }

  /**
   * The pid whose info `loadPageInfo()` would load: the foster-child page of a
   * non-PDF article, the current page, or the document itself (PDF, no pages).
   */
  private pageInfoTarget(): string | null {
    const articlePagePid = this._articlePagePid();
    if (articlePagePid) return articlePagePid;
    if (this.isPdf && this.document?.uuid) return this.document.uuid;
    const currentPage = this.getCurrentPage();
    if (currentPage && currentPage.model === DocumentTypeEnum.page) return currentPage.pid;
    return this.document?.uuid ?? null;
  }

  /** Loads the page info unless the info for that pid is already loaded or loading. */
  private loadPageInfoIfStale() {
    const target = this.pageInfoTarget();
    if (target && this.documentInfoService.isLoadedOrLoading(target)) return;
    this.loadPageInfo();
  }

  /**
   * Loads page/document info for access checking
   */
  private loadPageInfo() {
    const articlePagePid = this._articlePagePid();
    const currentPage = this.getCurrentPage();

    if (articlePagePid) {
      // Non-PDF article: load info for the foster-child page that is displayed
      this.documentInfoService.loadPageInfo(articlePagePid);
    } else if (this.isPdf && this.document?.uuid) {
      // PDF document: its pages are virtual `{uuid}_{n}` children with no
      // `items/…/info` of their own (404) — the PDF and its access live on the document.
      this.documentInfoService.loadPageInfo(this.document.uuid);
    } else if (currentPage && currentPage.model === DocumentTypeEnum.page) {
      // Page-based document - load page info
      this.documentInfoService.loadPageInfo(currentPage.pid);
      // The IIIF viewer needs this page's info.json once access is confirmed;
      // request it now instead of after the access check.
      this.iiifInfoPrefetch.prefetch(currentPage.pid, (this.document?.cdkCollections?.length ?? 0) > 0);
    } else if (this.document?.uuid) {
      // PDF or document without pages - load document info using document UUID
      this.documentInfoService.loadPageInfo(this.document.uuid);
    } else {
      this.documentInfoService.clearPageInfo();
    }
  }

  /**
   * Updates the fulltext query parameter in the URL
   * @param searchTerm - The search term to add to the URL, or null to remove it
   */
  setFulltextParam(searchTerm: string | null): void {
    // Skip when the viewer is being torn down after navigating away (e.g. the
    // multi-volume redirect to /monograph): window.location already points at
    // the destination, and rewriting it here would strip its ?fulltext param.
    if (!this.isOnDetailViewPage()) {
      return;
    }
    const url = new URL(window.location.href);

    if (searchTerm && searchTerm.trim().length > 0) {
      url.searchParams.set('fulltext', searchTerm.trim());
    } else {
      url.searchParams.delete('fulltext');
    }

    window.history.replaceState({}, '', url.toString());
  }

  goToNext(pagesToGoForward?: number) {
    // If book mode is active and no explicit step is provided, move by 2
    const step = pagesToGoForward ?? (this.iiifViewerService.isBookMode() ? 2 : 1);
    this.goToPage(this._currentPageIndex() + step);
  }

  goToPrevious(pagesToGoBack?: number) {
    // If book mode is active and no explicit step is provided, move by 2
    const step = pagesToGoBack ?? (this.iiifViewerService.isBookMode() ? 2 : 1);
    const current = this._currentPageIndex();
    // Book mode from an odd spread (e.g. index 1): land on the first page
    // instead of doing nothing.
    if (current > 0) this.goToPage(Math.max(0, current - step));
  }

  goToNextPeriodicalIssue() {
    const currentDoc = this.document;
    if (!currentDoc?.uuid) return;

    this.periodicalChildren$.pipe(take(1)).subscribe(children => {
      const currentIndex = children.findIndex(child => child.pid === currentDoc.uuid);

      if (currentIndex !== -1 && currentIndex < children.length - 1) {
        // Navigate to next issue in current volume
        const nextIssue = children[currentIndex + 1];
        this.router.navigate([APP_ROUTES_ENUM.DETAIL_VIEW, nextIssue.pid]);
      } else if (currentIndex === children.length - 1) {
        // At last issue of volume, try to navigate to first issue of next volume
        this.navigateToNextVolume();
      }
    });
  }

  private navigateToNextVolume() {
    const currentDoc = this.document;
    if (!currentDoc?.ownParentPid) {
      console.warn('Cannot navigate to next volume: no parent volume information');
      return;
    }

    this.store.select(selectAvailableYears).pipe(take(1)).subscribe(availableYears => {
      if (!availableYears || availableYears.length === 0) {
        console.warn('Cannot navigate to next volume: no available years data');
        return;
      }

      // Find current volume in available years
      const currentVolumeIndex = availableYears.findIndex(
        year => year.pid === currentDoc.ownParentPid
      );

      if (currentVolumeIndex === -1) {
        console.warn('Cannot navigate to next volume: current volume not found in available years');
        return;
      }

      if (currentVolumeIndex >= availableYears.length - 1) {
        return;
      }

      // Get next volume
      const nextVolume = availableYears[currentVolumeIndex + 1];

      // Load issues for next volume
      this.store.dispatch(loadPeriodicalItems({
        parentVolumeUuid: nextVolume.pid
      }));

      // Wait for NEW issues to load (skip current emission), then navigate to first issue
      this.store.select(selectPeriodicalChildren).pipe(
        skip(1), // Skip the current volume's children
        filter(children => children && children.length > 0),
        take(1)
      ).subscribe(children => {
        // Navigate to first issue of next volume
        const firstIssue = children[0];
        this.router.navigate([APP_ROUTES_ENUM.DETAIL_VIEW, firstIssue.pid]);
      });
    });
  }

  goToPreviousPeriodicalIssue() {
    const currentDoc = this.document;
    if (!currentDoc?.uuid) return;

    this.periodicalChildren$.pipe(take(1)).subscribe(children => {
      const currentIndex = children.findIndex(child => child.pid === currentDoc.uuid);

      if (currentIndex > 0) {
        // Navigate to previous issue in current volume
        const previousIssue = children[currentIndex - 1];
        this.router.navigate([APP_ROUTES_ENUM.DETAIL_VIEW, previousIssue.pid]);
      } else if (currentIndex === 0) {
        // At first issue of volume, try to navigate to last issue of previous volume
        this.navigateToPreviousVolume();
      }
    });
  }

  private navigateToPreviousVolume() {
    const currentDoc = this.document;
    if (!currentDoc?.ownParentPid) {
      console.warn('Cannot navigate to previous volume: no parent volume information');
      return;
    }

    this.store.select(selectAvailableYears).pipe(take(1)).subscribe(availableYears => {
      if (!availableYears || availableYears.length === 0) {
        console.warn('Cannot navigate to previous volume: no available years data');
        return;
      }

      // Find current volume in available years
      const currentVolumeIndex = availableYears.findIndex(
        year => year.pid === currentDoc.ownParentPid
      );

      if (currentVolumeIndex === -1) {
        console.warn('Cannot navigate to previous volume: current volume not found in available years');
        return;
      }

      if (currentVolumeIndex <= 0) {
        return;
      }

      // Get previous volume
      const previousVolume = availableYears[currentVolumeIndex - 1];

      // Load issues for previous volume
      this.store.dispatch(loadPeriodicalItems({
        parentVolumeUuid: previousVolume.pid
      }));

      // Wait for NEW issues to load (skip current emission), then navigate to last issue
      this.store.select(selectPeriodicalChildren).pipe(
        skip(1), // Skip the current volume's children
        filter(children => children && children.length > 0),
        take(1)
      ).subscribe(children => {
        // Navigate to last issue of previous volume
        const lastIssue = children[children.length - 1];
        this.router.navigate([APP_ROUTES_ENUM.DETAIL_VIEW, lastIssue.pid]);
      });
    });
  }


  getCurrentPage(): Page | null {
    const pages = this._pages();
    return pages[this._currentPageIndex()] ?? null;
  }

  getCurrentArticle(): Page | null {
    const articles = this._articles();
    return articles[this._currentArticleIndex()] ?? null;
  }

  openRecordInfo() {
    this.document$.pipe(take(1)).subscribe((doc: Metadata | null) => {
      if (!doc) return;

      const uuid = doc?.uuid;
      if (uuid) {
        this.recordInfoService.openRecordInfoDialog(uuid);
      }
    });
  }

  navigateToDate(pid: string, year?: number) {
    if (year && this.needsYearDataLoading(year)) {
      this.loadYearDataAndNavigate(pid, year);
    } else {
      this.router.navigate([APP_ROUTES_ENUM.DETAIL_VIEW, pid]);
    }
  }

  private needsYearDataLoading(targetYear: number): boolean {
    const currentLoadedYear = this.getCurrentLoadedYear();
    return currentLoadedYear !== null && currentLoadedYear !== targetYear;
  }

  private getCurrentLoadedYear(): number | null {
    let currentYear: number | null = null;
    this.periodicalChildren$.pipe(take(1)).subscribe(children => {
      if (children && children.length > 0) {
        // Get year from first child's date
        const firstChild = children[0];
        // Ranges like "03.-09.01.1986" have no year in the third '.'-part.
        const firstChildDate = parseIssueStartDate(firstChild);
        if (firstChildDate) {
          currentYear = firstChildDate.getFullYear();
        }
      }
    });
    return currentYear;
  }

  private loadYearDataAndNavigate(pid: string, year: number) {
    // First, get the volume UUID for the target year
    this.store.select(selectPidFromAvailableYears(year.toString())).pipe(take(1)).subscribe(volumeUuid => {
      const uuid = volumeUuid as string;

      if (!uuid) {
        console.warn(`No volume UUID found for year ${year}, navigating anyway`);
        this.router.navigate([APP_ROUTES_ENUM.DETAIL_VIEW, pid]);
        return;
      }

      // Dispatch action to load the year's children
      this.store.dispatch(loadPeriodicalItems({
        parentVolumeUuid: uuid
      }));

      // Wait for the data to load, then navigate
      this.store.select(selectPeriodicalChildren).pipe(
        filter(children => children && children.length > 0),
        take(1)
      ).subscribe(() => {
        this.router.navigate([APP_ROUTES_ENUM.DETAIL_VIEW, pid]);
      });
    });
  }

  toggleMetadataSidebar(): void {
    this.uiStateService.toggleMetadataSidebar();
  }

  showMetadataSidebar(): void {
    this.uiStateService.setMetadataSidebarState(true);
  }

  hideMetadataSidebar(): void {
    this.uiStateService.setMetadataSidebarState(false);
  }

  /**
   * Check if a page with given PID is currently active/selected
   * @param pid - Page PID to check
   * @returns true if the page is active
   */
  isPageActiveByPid(pid: string): boolean {
    const pages = this._pages();
    const currentIndex = this._currentPageIndex();
    const currentPage = pages[currentIndex];

    if (this.iiifViewerService.isBookMode()) {
      const nextPage = pages[currentIndex + 1];
      return currentPage?.pid === pid || nextPage?.pid === pid;
    }

    return currentPage?.pid === pid;
  }

  /**
   * Check if an article index is currently active/selected
   * @param index - Article index to check
   * @returns true if the article is active
   */
  isArticleActive(index: number): boolean {
    return index === this._currentArticleIndex();
  }
}
