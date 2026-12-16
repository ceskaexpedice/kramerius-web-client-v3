import { Injectable } from '@angular/core';
import { Actions, createEffect, ofType } from '@ngrx/effects';
import { catchError, map, switchMap, tap, withLatestFrom, distinctUntilChanged, filter, take, finalize } from 'rxjs/operators';
import { forkJoin, of } from 'rxjs';
import * as DocumentDetailActions from './document-detail.actions';
import { SolrService } from '../../../core/solr/solr.service';
import { Store } from '@ngrx/store';
import * as DocumentDetailSelectors from './document-detail.selectors';
import { fromSolrToMetadata, mergeMetadata } from '../../models/metadata.model';
import { ModsParserService } from '../../services/mods-parser.service';
import { Router } from '@angular/router';
import { DocumentTypeEnum } from '../../../modules/constants/document-type';
import { hasVolumes } from '../../utils/multivolume';
import { APP_ROUTES_ENUM } from "../../../app.routes";
import { ROUTER_NAVIGATED } from '@ngrx/router-store';
import { selectRouterUrl, selectRouterQueryParams } from '../router/router.selectors';
import { loadPagesWithSourceFallback, pickCdkCollection } from '../../utils/cdk-collection';
import { LibraryContextService } from '../../services/library-context.service';
import { UserService } from '../../services/user.service';
import { CdkSourceService } from '../../services/cdk-source.service';
import { enabledCdkCollections, unavailableCdkSources } from '../../utils/cdk-source-status';

/**
 * Whether a document's supplements are read inline after its own pages (#222).
 * A periodical and its volumes list their supplements next to the issues
 * instead, as entries of their own.
 */
function expandsSupplements(model: string | null | undefined): boolean {
  return model !== DocumentTypeEnum.periodical && model !== DocumentTypeEnum.periodicalvolume;
}

@Injectable()
export class DocumentDetailEffects {
  constructor(
    private actions$: Actions,
    private solr: SolrService,
    private store: Store,
    private router: Router,
    private libraryContext: LibraryContextService,
    private modsParser: ModsParserService,
    private userService: UserService,
    private cdkSource: CdkSourceService,
  ) {
  }

  // Tracks the uuid currently being loaded so back-to-back dispatches for the same
  // document (e.g. ngOnInit's loadDocument() AND reloadOnUuidChange$ on initial
  // navigation) don't each fire the same detail + children Solr requests.
  private inFlightUuid: string | null = null;

  /** Loads parsed MODS for a pid, failing soft to null so a MODS error never
   *  blocks the Solr-backed detail load. */
  private fetchMods(pid: string, libraryCode: string | null) {
    return this.modsParser.getModsOrAggregate(pid, 'full', libraryCode ?? undefined).catch(err => {
      console.warn('Failed to load MODS data for', pid, '- continuing with Solr data only:', err);
      return null;
    });
  }

  loadDocumentDetail$ = createEffect(() => {
    return this.actions$.pipe(
      ofType(DocumentDetailActions.loadDocumentDetail),
      // Resolve the target uuid (action may omit it; fall back to the router param)
      switchMap(({ uuid }) =>
        uuid
          ? of(uuid)
          : this.store.select(DocumentDetailSelectors.selectDocumentDetailUuid).pipe(
              filter(storeUuid => !!storeUuid),
              take(1)
            )
      ),
      // Drop a duplicate load while the same uuid is already in flight
      filter(uuid => uuid !== this.inFlightUuid),
      switchMap(uuid => {
        this.inFlightUuid = uuid;
        return this.loadDetail(uuid).pipe(
          finalize(() => {
            if (this.inFlightUuid === uuid) {
              this.inFlightUuid = null;
            }
          })
        );
      })
    )
  });

  private loadDetail(uuid: string) {
    // Fetch detail first so we know `cdk.leader` — on CDK, pages must be scoped to a
    // member library (`AND cdk.collection:<code>`), otherwise the aggregator returns
    // pages from every source that digitised the item. `?source=` in the URL wins
    // over `cdk.leader` so shared links restore the same source for the receiver.
    return this.solr.getDetailItem(uuid).pipe(
      withLatestFrom(this.store.select(selectRouterQueryParams)),
      switchMap(([detailItem, queryParams]) => {
        const collections: string[] = enabledCdkCollections(detailItem?.['cdk.collection']);
        const cdkCollection = pickCdkCollection(
          queryParams?.['source'] || this.cdkSource.rememberedForRoot(detailItem?.['root.pid']),
          detailItem?.['cdk.leader'],
          collections,
          detailItem?.['cdk.licenses'] ?? [],
          this.userService.licenses,
        );
        // Fetch the document's own MODS and (when distinct) its root's MODS.
        // The toolbar title comes from the root's MODS — e.g. a periodical
        // issue's own MODS only carries a part designation, while the title
        // belongs to the periodical (root). ModsParserService caches by
        // uuid/library, so the metadata sidebar's own getMods calls reuse these.
        const rootPid: string = detailItem?.['root.pid'] ?? uuid;
        const hasDistinctRoot = !!rootPid && rootPid !== uuid;
        // A work bound in a convolute is read as part of the whole convolute:
        // the reader shows every bound work's pages as one continuous sequence
        // (e.g. 28 + 13 = 41), matching the legacy client. The volumes list at
        // /monograph stays the entry point — this only affects what the reader
        // gets once a work is opened.
        const isInConvolute = detailItem?.['root.model'] === DocumentTypeEnum.convolute
          && detailItem?.model !== DocumentTypeEnum.convolute
          && hasDistinctRoot;
        // Every library of the document is switched off (outage): there is no
        // source to read its pages or MODS from, and asking the aggregator anyway
        // only brings back 503s that the reader would show as locked pages. Load
        // the Solr record alone; the reader says the document is unavailable.
        if (unavailableCdkSources(detailItem?.['cdk.collection']).length) {
          return of({ detailItem, children: [] as any[], currentMods: null, rootMods: null });
        }
        return forkJoin({
          detailItem: of(detailItem),
          children: loadPagesWithSourceFallback(
            code => isInConvolute
              ? this.solr.getConvolutePages(rootPid, code)
              : this.solr.getChildrenByModel(uuid, 'rels_ext_index.sort asc', null, false, [], [], {}, undefined, code).pipe(
                  // A supplement of a monograph is read after the work's own pages
                  // (#222). Supplements of a periodical volume are listed next to
                  // its issues instead, so they stay as they are there.
                  switchMap((children: any[]) => expandsSupplements(detailItem?.model)
                    ? this.solr.expandSupplementPages(children, detailItem, code)
                    : of(children)),
                ),
            cdkCollection,
          ),
          currentMods: this.fetchMods(uuid, cdkCollection),
          rootMods: hasDistinctRoot
            ? this.fetchMods(rootPid, cdkCollection)
            : of(null),
        }).pipe(
          // When the document is its own root, root MODS === current MODS.
          map(result => ({
            ...result,
            rootMods: hasDistinctRoot ? result.rootMods : result.currentMods,
          })),
        );
      }),
      tap(({ detailItem, children }) => {
        // A multi-volume work (book, sheet music, map, graphic — #136) opens on its
        // volumes list instead of the reader.
        const isMultivolume = hasVolumes(detailItem?.model, children);

        const isConvolute = detailItem?.model === DocumentTypeEnum.convolute;

        if (isMultivolume || isConvolute) {
          // Carry ?fulltext through the redirect so an in-document search term
          // (e.g. from the saved-lists page) survives, matching the periodical
          // flow which keeps it because no redirect happens there. Other params
          // (?page, ?article) target a concrete page/article and are meaningless
          // on the volumes list, so they are intentionally dropped.
          const fulltext = this.router.parseUrl(this.router.url).queryParams['fulltext'];
          this.router.navigate([APP_ROUTES_ENUM.MONOGRAPH_VIEW, uuid], {
            queryParams: fulltext ? { fulltext } : {},
            replaceUrl: true,
          });
        }
      }),
      tap(({ detailItem }) => {
        // Article landed as the route doc (e.g. via a search-result link). Redirect to
        // its parent issue so the periodical articles list / sibling navigation works,
        // while preserving ?article=<this article> and any ?page=/?fulltext= params.
        const isArticle = detailItem?.model === DocumentTypeEnum.article;
        const parentPid = detailItem?.['own_parent.pid'];
        if (isArticle && parentPid && parentPid !== uuid) {
          const currentTree = this.router.parseUrl(this.router.url);
          const queryParams = { ...currentTree.queryParams, article: uuid };
          this.router.navigate(
            this.libraryContext.prependLibraryPrefix([APP_ROUTES_ENUM.DETAIL_VIEW, parentPid]),
            { queryParams, replaceUrl: true }
          );
        }
      }),
      switchMap(({ detailItem, children, currentMods, rootMods }) => {
        if (!detailItem) {
          throw new Error('Document detail item is null');
        }

        // Check if children contain any articles
        const hasArticles = children?.some((child: any) => child.model === DocumentTypeEnum.article);

        // Enrich the document's metadata with its own MODS (authors, publishers,
        // extent, …). The title is then overridden with the root's MODS title so
        // an issue/volume shows the periodical title, falling back to Solr's
        // `root.title` when root MODS provides none.
        let metadata = fromSolrToMetadata(detailItem);
        if (currentMods) {
          metadata = mergeMetadata(metadata, currentMods);
        }
        const rootTitle = rootMods?.titles?.[0]?.mainTitle();
        if (rootTitle && metadata.model !== 'collection') {
          metadata.mainTitle = rootTitle;
        }

        const successAction = DocumentDetailActions.loadDocumentDetailSuccess({
          data: metadata,
          pages: children,
        });

        // If no articles, also dispatch clearArticleDetail
        if (!hasArticles) {
          return of(successAction, DocumentDetailActions.clearArticleDetail());
        }

        return of(successAction);
      }),
      catchError(error => {
        return of(DocumentDetailActions.loadDocumentDetailFailure({ error }));
      })
    );
  }

  // Effect to reload document when the :uuid route param changes while the component is reused
  reloadOnUuidChange$ = createEffect(() => {
    return this.actions$.pipe(
      ofType(ROUTER_NAVIGATED),
      withLatestFrom(
        this.store.select(DocumentDetailSelectors.selectDocumentDetailUuid),
        this.store.select(DocumentDetailSelectors.selectDocumentDetail),
        this.store.select(selectRouterUrl)
      ),
      filter(([_, __, ___, url]) =>
        url?.includes(`/${APP_ROUTES_ENUM.DETAIL_VIEW}`) ||
        url?.includes(`/${APP_ROUTES_ENUM.MUSIC_VIEW}`)
      ),
      filter(([_, routerUuid, loadedDoc]) =>
        !!routerUuid && routerUuid !== loadedDoc?.uuid
      ),
      map(([_, routerUuid]) => DocumentDetailActions.loadDocumentDetail({ uuid: routerUuid! }))
    );
  });

  // Effect to watch for article UUID changes in query params and load article detail
  loadArticleDetailOnQueryParamChange$ = createEffect(() => {
    return this.actions$.pipe(
      ofType(ROUTER_NAVIGATED),
      withLatestFrom(
        this.store.select(DocumentDetailSelectors.selectArticleUuidFromQuery),
        this.store.select(selectRouterUrl)
      ),
      filter(([_, __, url]) =>
        url?.includes(`/${APP_ROUTES_ENUM.DETAIL_VIEW}`) ||
        url?.includes(`/${APP_ROUTES_ENUM.MUSIC_VIEW}`)
      ),
      map(([_, articleUuid]) => articleUuid),
      distinctUntilChanged(),
      filter(articleUuid => !!articleUuid),
      map(articleUuid => DocumentDetailActions.loadArticleDetail({ articleUuid: articleUuid! }))
    );
  });

  reloadPagesForCdkCollection$ = createEffect(() => {
    return this.actions$.pipe(
      ofType(DocumentDetailActions.reloadPagesForCdkCollection),
      switchMap(({ uuid, cdkCollection }) =>
        loadPagesWithSourceFallback(
          code => this.solr.getChildrenByModel(uuid, 'rels_ext_index.sort asc', null, false, [], [], {}, undefined, code),
          cdkCollection,
        ).pipe(
          map(pages => DocumentDetailActions.reloadPagesForCdkCollectionSuccess({ pages })),
          catchError(error => {
            return of(DocumentDetailActions.reloadPagesForCdkCollectionSuccess({ pages: [] }));
          })
        )
      )
    );
  });

  loadArticleDetail$ = createEffect(() => {
    return this.actions$.pipe(
      ofType(DocumentDetailActions.loadArticleDetail),
      switchMap(({ articleUuid }) => {
        return this.solr.getDetailItem(articleUuid).pipe(
          map(articleDetail => {
            return DocumentDetailActions.loadArticleDetailSuccess({ articleDetail });
          }),
          catchError(error => {
            return of(DocumentDetailActions.loadArticleDetailFailure({ error }));
          })
        );
      })
    );
  });
}
