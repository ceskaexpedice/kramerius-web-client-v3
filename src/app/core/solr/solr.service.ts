import { Injectable } from '@angular/core';
import { HttpClient, HttpContext, HttpParams } from '@angular/common/http';
import { forkJoin, Observable, of } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';
import { SolrResponseParser } from './solr-response-parser';
import { SolrQueryBuilder } from './solr-query-builder';
import { SolrOperators, SolrSortDirections, SolrSortFields } from './solr-helpers';
import { SearchResultResponse } from '../../modules/models/search-result-response';
import { FacetItem } from '../../modules/models/facet-item';
import {
  DEFAULT_FACET_FIELDS,
  DEFAULT_PERIODICAL_FACET_FIELDS,
} from '../../modules/search-results-page/const/facet-fields';
import { facetKeysEnum } from '../../modules/search-results-page/const/facets';
import { getOpenLicenses, getTerminalLicenses, getAfterLoginLicenses } from './solr-misc';
import { SEARCH_RETURN_FIELDS } from '../../modules/search-results-page/const/search-return-fields';
import { EnvironmentService } from '../../shared/services/environment.service';
import { SolrUtils } from './solr-utils';
import { DocumentTypeEnum } from '../../modules/constants/document-type';
import { SearchDocument } from '../../modules/models/search-document';
import { DocumentInfo } from '../../shared/models/document-info';
import { DisplayConfigService } from '../../shared/services/display-config.service';
import { CdkSourceService } from '../../shared/services/cdk-source.service';
import { ConfigService } from '../config/config.service';
import { SKIP_CACHE, SKIP_ERROR_INTERCEPTOR } from '../services/http-context-tokens';

/** A parent pid, or every volume of a periodical (see buildPeriodicalChildrenQuery). */
export type PeriodicalChildrenParent = string | { issuesOfRoot: string };

/** Models a volume of a multi-volume work can have (#136). */
const VOLUME_MODELS_CLAUSE = `(model:${DocumentTypeEnum.monographunit} OR model:${DocumentTypeEnum.sheetmusic} OR model:${DocumentTypeEnum.map} OR model:${DocumentTypeEnum.graphic})`;

@Injectable({ providedIn: 'root' })
export class SolrService {

  private IIIF_BASE_URL = 'https://iiif.digitalniknihovna.cz';

  constructor(
    private http: HttpClient,
    private env: EnvironmentService,
    private displayConfigService: DisplayConfigService,
    private configService: ConfigService,
    private cdkSource: CdkSourceService
  ) {
  }

  /**
   * Reads the optional `search.facetThreads` value from the library config
   * (config-main.json). Defaults to -1 (one thread per facet field) when unset
   * or invalid, so faceting is parallelized even without explicit config. Set a
   * positive cap to limit the thread count.
   */
  private static readonly DEFAULT_FACET_THREADS = -1;

  private getFacetThreads(): number {
    const raw = this.configService.getConfig().search?.facetThreads;
    if (raw === undefined || raw === null) {
      return SolrService.DEFAULT_FACET_THREADS;
    }
    const value = Number(raw);
    return Number.isFinite(value) ? value : SolrService.DEFAULT_FACET_THREADS;
  }

  private get API_URL(): string {
    const url = this.env.getApiUrl('search');
    if (!url) {
      console.warn('AuthService: API URL not available. Environment may not be loaded yet.');
      return '';
    }
    return url;
  }

  private get API_BASE_URL(): string {
    const url = this.env.getApiUrl();
    if (!url) {
      console.warn('AuthService: API URL not available. Environment may not be loaded yet.');
      return '';
    }
    return url;
  }

  private createHttpParams(rawParams: Record<string, any>): HttpParams {
    let params = new HttpParams();
    Object.entries(rawParams).forEach(([key, value]) => {
      if (Array.isArray(value)) {
        value.forEach(v => {
          params = params.append(key, v.toString());
        });
      } else if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        params = params.set(key, value.toString());
      }
    });
    return params;
  }

  private groupFiltersByField(filters: string[]): Map<string, string[]> {
    const filtersByField = new Map<string, string[]>();
    filters.forEach(filter => {
      const colonIndex = filter.indexOf(':');
      if (colonIndex === -1) {
        console.warn(`SolrService: Invalid filter format (missing colon): ${filter}`);
        return;
      }

      const field = filter.substring(0, colonIndex);
      const value = filter.substring(colonIndex + 1);

      if (!filtersByField.has(field)) {
        filtersByField.set(field, []);
      }
      filtersByField.get(field)?.push(value);
    });
    return filtersByField;
  }

  private createFacetBaseParams(options: any = {}): Record<string, any> {
    const params: Record<string, any> = {
      ...SolrQueryBuilder.baseParams(),
      ...SolrQueryBuilder.fieldsToReturn([]),
      ...SolrQueryBuilder.pagination(0, 0),
      facet: 'true',
      'facet.mincount': (options.minCount || 1).toString()
    };

    if (options.sortBy) Object.assign(params, SolrQueryBuilder.facetSortBy(options.sortBy));
    if (options.searchTerm) Object.assign(params, SolrQueryBuilder.facetContains(options.searchTerm, true));
    if (options.limit !== undefined) params['facet.limit'] = options.limit.toString();
    if (options.offset !== undefined) params['facet.offset'] = options.offset.toString();

    return params;
  }

  /**
   * Returns true if the query contains special Solr search operators that should be
   * passed directly to Solr without term-splitting or wildcard injection.
   * Supported: * ? AND OR NOT "phrase" ~n (proximity/fuzzy)
   */
  private hasSpecialOperators(query: string): boolean {
    if (/[*?~]/.test(query)) return true;
    if (/"[^"]+"/.test(query)) return true;
    if (/\b(AND|OR|NOT)\b/.test(query)) return true;
    return false;
  }

  private sanitizeSearchTerms(query: string): string {
    // Preserve quoted phrases
    if (query.startsWith('"') && query.endsWith('"')) {
      return query;
    }

    return query
      .replace(/[:\(\)\[\]\{\}~^\\\/;.!,]/g, ' ')  // Keep * ? " for wildcards/phrases
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Removes diacritics from a string (ASCII folding)
   */
  private removeDiacritics(str: string): string {
    return str.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  /**
   * Builds the scope clause for a folder/collection-style search. Default form is
   * a pid_paths subtree scope: `(pid_paths:<uuid\:...>* OR ...)` — each id's ':'
   * is escaped (matching the old client's `pid_paths:uuid\:...*` form) and the
   * trailing '*' stays a wildcard. With `exact` the clause matches only the listed
   * documents themselves: `(pid:"..." OR ...)` — the old client's folder listing
   * query. Returns null when there is nothing to scope, so callers can skip it.
   */
  private buildPidScopeClause(pidScope: string[], exact = false): string | null {
    if (!pidScope || pidScope.length === 0) {
      return null;
    }
    const clauses = pidScope.map(id => SolrService.pidScopeTerm(id, exact));
    return `(${clauses.join(' OR ')})`;
  }

  /**
   * One OR-term of the pid scope clause (see buildPidScopeClause). Public so the
   * folder search can size its scope chunks against the exact string sent.
   */
  static pidScopeTerm(id: string, exact = false): string {
    return exact ? `pid:"${SolrUtils.escapeSolrValue(id)}"` : `pid_paths:${id.replace(/:/g, '\\:')}*`;
  }

  private buildQParam(query: string, advancedQuery?: string, includePeriodicalItem: boolean = false, includePage: boolean = false, periodicalOnly = false, rootUuid: string | null = null, collectionUuid: string | null = null, includeSupplement: boolean = true, includeArticle: boolean = true, pidScope: string[] = [], pidScopeExact = false): string {
    const parts: string[] = [];

    const pidScopeClause = this.buildPidScopeClause(pidScope, pidScopeExact);
    if (pidScopeClause) {
      parts.push(pidScopeClause);
    }

    if (rootUuid) {
      parts.push(`root.pid:${SolrQueryBuilder.escapeSolrQuery(rootUuid)}`);
    }

    if (query?.trim()) {
      if (this.hasSpecialOperators(query)) {
        // Query uses special operators — pass directly to Solr without term-splitting or wildcard injection
        // If no explicit boolean operators, join multiple terms with AND so "Kar* Háj*" → "Kar* AND Háj*"
        const hasExplicitBooleans = /\b(AND|OR|NOT)\b/.test(query) || /"[^"]+"/.test(query);
        const normalizedQuery = !hasExplicitBooleans
          ? query.trim().split(/\s+/).join(' AND ')
          : query;
        const startsWithNot = /^\s*NOT\b/i.test(query);
        if (startsWithNot) {
          // Leading NOT: rewrite "NOT term" as exclusion from all docs
          const excluded = query.replace(/^\s*NOT\s+/i, '').trim();
          parts.push(`(*:* NOT (title.search:${excluded} OR titles.search:${excluded} OR text_ocr:${excluded}))`);
        } else if (collectionUuid) {
          const queryParts = [
            `title.search:(${normalizedQuery})^15`,
            `titles.search:(${normalizedQuery})^10`,
            `authors.search:(${normalizedQuery})^2`,
            `keywords.search:(${normalizedQuery})`,
            `publishers.search:(${normalizedQuery})`,
            `genres.search:(${normalizedQuery})`,
            `geographic_names.search:(${normalizedQuery})`,
            `text_ocr:(${normalizedQuery})^0.1`,
            `id_isbn:(${normalizedQuery})`,
            `shelf_locators:(${normalizedQuery})`
          ];
          parts.push(`(${queryParts.join(' OR ')})`);
        } else {
          // Simple (non-collection) search — shared with the saved-lists folder search.
          parts.push(SolrQueryBuilder.buildSearchClause(query));
        }
      } else {
        const sanitizedQuery = this.sanitizeSearchTerms(query);
        const terms = sanitizedQuery.split(/\s+/).filter(t => t.length > 0);

        if (terms.length === 0) {
          parts.push('*:*');
        } else {
          // Convert terms to lowercase and create ASCII-folded versions
          const lowerTerms = terms.map(t => t.toLowerCase());

          const q = lowerTerms.join(' AND ');
          const qAscii = lowerTerms.map(t => this.removeDiacritics(t)).join(' AND ');
          const hasDiacritics = q !== qAscii;

          if (collectionUuid) {
            // Collection search - include all searchable fields
            const queryParts = [
              `title.search:(${q})^15`,
              `titles.search:(${q})^10`,
              `authors.search:(${q})^2`,
              `keywords.search:(${q})`,
              `publishers.search:(${q})`,
              `genres.search:(${q})`,
              `geographic_names.search:(${q})`,
              `text_ocr:(${q})^0.1`,
              `id_isbn:(${q})`,
              `shelf_locators:(${q})`
            ];
            if (hasDiacritics) {
              queryParts.push(
                `title.search:(${qAscii})^11`,
                `titles.search:(${qAscii})^9`,
                `authors.search:(${qAscii})^1.5`,
                `text_ocr:(${qAscii})^0.05`
              );
            }
            parts.push(`(${queryParts.join(' OR ')})`);
          } else {
            // Simple search — title, author, keyword, genre, OCR, ISBN, shelf locator.
            // Shared with the saved-lists folder search.
            parts.push(SolrQueryBuilder.buildSearchClause(query));
          }
        }
      }
    } else {
      parts.push('*:*');
    }

    // Pages match only by their own text, not by metadata inherited from the title.
    // Skipped for an exact pid scope, where saved items are listed as they are.
    if (includePage && !pidScopeExact) {
      const pageGuard = SolrQueryBuilder.buildPageTextGuard(query);
      if (pageGuard) {
        parts.push(pageGuard);
      }
    }

    // Add boosted model query for proper ranking. Skipped for an exact pid scope:
    // the docs are explicitly enumerated (old client's folder listing has no model
    // clause), and the AND-ed model list would drop saved items of other models.
    if (!pidScopeExact) {
      const boostedModelQuery = SolrQueryBuilder.buildBoostedModelQuery(includePeriodicalItem, includePage, periodicalOnly, includeSupplement, includeArticle);
      parts.push(boostedModelQuery);
    }

    // Handle advanced query
    if (advancedQuery?.trim()) {
      let finalAdvancedQuery = '';
      if (advancedQuery.includes(SolrOperators.or)) {
        finalAdvancedQuery = advancedQuery;
      } else {
        finalAdvancedQuery = SolrUtils.removeBrackets(advancedQuery);
      }
      parts.push(`${finalAdvancedQuery}`);
    }

    return parts.length ? parts.join(' AND ') : '*:*';
  }

  /**
   * Builds the collection-scope filter as an fq.
   *
   * Titles are scoped by direct membership (`in_collections.direct`), matching
   * the old client's collection listing. Pages, articles and periodical items are
   * never direct members of a collection, so when they are part of the search
   * (fulltext query inside a collection) they are matched transitively via
   * `in_collections` — otherwise a query inside a collection finds nothing.
   */
  private buildCollectionScopeFq(collectionUuid: string, includePeriodicalItem = false, includePage = false): string {
    const escapedUuid = SolrUtils.escapeSolrValue(collectionUuid);
    const direct = `in_collections.direct:"${escapedUuid}"`;
    const models: string[] = [];
    if (includePage) {
      models.push('model:page', 'model:article');
      if (includePeriodicalItem) models.push('model:periodicalitem');
    }
    if (!models.length) return `(${direct})`;
    return `((${direct}) OR ((${models.join(' OR ')}) AND in_collections:"${escapedUuid}"))`;
  }

  /**
   * Builds a specific query for periodical children (volumes/items)
   */
  /**
   * `parent` is either a parent pid (its direct children) or `{ issuesOfRoot }`
   * - the direct children of EVERY volume of that periodical (issues across all
   * volumes, e.g. for a date filter on the years level). The latter avoids an
   * OR over hundreds of volume pids.
   */
  private buildPeriodicalChildrenQuery(parent: PeriodicalChildrenParent, model: string, advancedQuery?: string, cdkCollection?: string | null): string {
    const baseParts = typeof parent === 'string'
      ? [
        `!pid:${SolrQueryBuilder.escapeSolrQuery(parent)}`,
        `own_parent.pid:${SolrQueryBuilder.escapeSolrQuery(parent)}`,
        `(model:${model})`
      ]
      : [
        `root.pid:${SolrQueryBuilder.escapeSolrQuery(parent.issuesOfRoot)}`,
        `own_parent.model:${DocumentTypeEnum.periodicalvolume}`,
        `(model:${model})`
      ];

    // CDK: scope children to a specific member library so the grid/facets come from
    // the selected source. Omitted ⇒ aggregated (unscoped) view.
    if (cdkCollection) {
      baseParts.push(`cdk.collection:${cdkCollection}`);
    }

    // Handle advanced query like in buildQParam
    if (advancedQuery?.trim()) {
      let finalAdvancedQuery = '';
      if (advancedQuery.includes(SolrOperators.or)) {
        finalAdvancedQuery = advancedQuery;
      } else {
        finalAdvancedQuery = SolrUtils.removeBrackets(advancedQuery);
      }
      baseParts.push(`(${finalAdvancedQuery})`);
    }

    return SolrQueryBuilder.buildBooleanQuery(baseParts);
  }

  private buildFqParams(filters: string[], operators: Record<string, string> = {}): string[] {
    const fq: string[] = [];
    this.groupFiltersByField(filters).forEach((values, field) => {
      fq.push(this.buildFieldFq(field, values, operators[field] || SolrOperators.or));
    });
    return fq;
  }

  /**
   * Builds fq params from filter groups. Each group becomes separate fq params.
   * Within a group = OR, between groups = AND (Solr default for multiple fq params).
   */
  private buildFqParamsFromGroups(filterGroups: string[][], operators: Record<string, string> = {}): string[] {
    const fq: string[] = [];
    for (const group of filterGroups) {
      if (group.length === 0) continue;
      this.groupFiltersByField(group).forEach((values, field) => {
        fq.push(this.buildFieldFq(field, values, operators[field] || SolrOperators.or));
      });
    }
    return fq;
  }

  /**
   * Builds one fq clause for a field and its selected values.
   *
   * Document type "collection" is special: a document stored in a collection keeps
   * its own root (monograph, periodical, …), so `root.model:collection` alone only
   * matches the collection objects themselves — a query over all collections then
   * finds just collection titles, never their content or fulltext. It is therefore
   * widened with `in_collections:*`. Without a query the result is unchanged, because
   * the standalone-collections listing also applies `collection.is_standalone:true`,
   * which only collection objects carry.
   */
  private buildFieldFq(field: string, values: string[], op: string): string {
    // Don't quote range queries (values starting with [ or {)
    const clauses = values.map(v => {
      const trimmed = v.trim();
      const value = trimmed.startsWith('[') || trimmed.startsWith('{') ? trimmed : `"${v}"`;
      return `${field}:${value}`;
    });
    if (op === SolrOperators.or && field === facetKeysEnum.rootModel && values.includes(DocumentTypeEnum.collection)) {
      clauses.push('in_collections:*');
    }
    const tag = op === SolrOperators.or ? `{!tag=${field}}` : '';
    return tag + (clauses.length === 1 ? clauses[0] : `(${clauses.join(` ${op} `)})`);
  }

  private buildFacetFieldParams(fields: string[], filtersByField: Map<string, string[]>, operators: Record<string, string>): string[] {
    return fields.map(field => {
      const op = operators[field] || SolrOperators.or;
      const hasFilter = filtersByField.has(field) && filtersByField.get(field)!.length > 0;

      if (field === facetKeysEnum.model && filtersByField.has(facetKeysEnum.rootModel)) {
        // Exclude BOTH the root.model filter and the model filter so the model
        // facet counts stay independent of the active document-type selection.
        // Excluding only root.model leaves the base {!tag=model}(model:...) filter
        // applied, which strips page/article/supplement and zeroes their counts —
        // collapsing the where-to-search toggle whenever a doc-type filter is on.
        return `{!ex=${facetKeysEnum.rootModel},${facetKeysEnum.model}}${field}`;
      }

      return op === SolrOperators.or && hasFilter ? `{!ex=${field}}${field}` : field;
    });
  }

  search(query: string, filters: string[] = [], facetOperators: { [field: string]: SolrOperators } = {}, page = 0, pageCount = 60, sortBy: SolrSortFields, sortDirection: SolrSortDirections, advancedQuery?: string,
    includePeriodicalItem = false, includePage = false, facetFields: string[] = DEFAULT_FACET_FIELDS, filterGroups?: string[][], availabilityFilter?: { isActive: boolean, licenses: string[], userLicenses?: string[] }, includeSupplement = true, includeArticle = true, grouped = false, pidScope: string[] = [], pidScopeExact = false): Observable<SearchResultResponse> {

    // Exact pid scope (folder listing): no model base fq — the old client lists the
    // saved items with a bare `pid:"..."` query, whatever their models are.
    const simpleBaseFilters = pidScopeExact ? {} : SolrQueryBuilder.baseFilters(includePeriodicalItem, includePage, includeSupplement, includeArticle);

    // Get fields to return: base fields + optional fields for visible columns
    const optionalFields = this.displayConfigService.getSolrFieldsForVisibleColumns();
    const fieldsToReturn = [...SEARCH_RETURN_FIELDS, ...optionalFields];

    let paramsObject = {
      ...simpleBaseFilters,
      ...SolrQueryBuilder.baseParams(),
      ...SolrQueryBuilder.fieldsToReturn(fieldsToReturn),
      ...SolrQueryBuilder.facetFields(facetFields, 1, this.getFacetThreads()),
      ...SolrQueryBuilder.sortBy(sortBy, sortDirection),
      ...SolrQueryBuilder.pagination(page, pageCount)
    };

    if (grouped) {
      paramsObject = {
        ...paramsObject,
        group: 'true',
        'group.field': 'root.pid',
        'group.ngroups': 'true',
        'group.sort': 'score desc',
        'group.truncate': 'true'
      };
    }

    if (includePage) {
      paramsObject = {
        ...paramsObject,
        ...SolrQueryBuilder.highlight()
      }
    }

    let params = this.createHttpParams(paramsObject).set('q', this.buildQParam(query, advancedQuery, includePeriodicalItem, includePage, false, null, null, includeSupplement, includeArticle, pidScope, pidScopeExact));

    // Use filterGroups if provided, otherwise fall back to flat filters
    if (filterGroups && filterGroups.length > 0) {
      this.buildFqParamsFromGroups(filterGroups, facetOperators).forEach(fq => params = params.append('fq', fq));
    } else {
      this.buildFqParams(filters, facetOperators).forEach(fq => params = params.append('fq', fq));
    }

    // Restrict model:collection counts to standalone collections only.
    // When the user has already selected a collection filter, search.service.ts
    // already adds `collection.is_standalone:true`, so skip to avoid double-constraint.
    // Also skip when the user is running a text query — non-standalone collections
    // matching the query by title/description should still surface in results.
    const collectionAlreadyConstrained = [
      ...(filters ?? []),
      ...((filterGroups ?? []).flat()),
    ].some(f => f.includes('model:collection'));
    const hasTextQuery = !!query?.trim();
    // Also skip in folder scope (pidScope): the old client never constrains the
    // folder search this way, and it would hide saved non-standalone collections.
    if (!collectionAlreadyConstrained && !hasTextQuery && pidScope.length === 0) {
      params = params.append('fq', '((*:* -model:collection) OR collection.is_standalone:true)');
    }

    // Add availability filter with tag if active
    if (availabilityFilter?.isActive && availabilityFilter.licenses.length > 0) {
      const licenseClauses = availabilityFilter.licenses.map(lic => `${facetKeysEnum.license}:"${lic}"`).join(' OR ');
      params = params.append('fq', `{!tag=avail}(${licenseClauses})`);
    }

    return this.http.get<SearchResultResponse>(this.API_URL, { params });
  }

  /**
   * Resolves a document's `own_pid_path` (e.g. `uuid:root/uuid:volume`), used to
   * scope a search to that document's subtree. Falls back to the pid itself, which
   * is also the path of a root document.
   */
  getOwnPidPath(pid: string): Observable<string> {
    const params = this.createHttpParams({
      q: `pid:"${SolrUtils.escapeSolrValue(pid)}"`,
      fl: 'own_pid_path',
      rows: 1,
      wt: 'json'
    });
    return this.http.get<SearchResultResponse>(this.API_URL, { params }).pipe(
      map(res => (res.response?.docs?.[0] as any)?.['own_pid_path'] || pid),
      catchError(() => of(pid))
    );
  }

  /**
   * Search within a periodical subtree. `scopePidPath` is the scoped document's
   * own_pid_path: a root periodical (path == pid) is scoped by `root.pid`; a volume
   * or issue by a `pid_paths:<path>*` prefix, since its pages carry the periodical's
   * root.pid, not the volume's.
   */
  searchPeriodicals(scopePidPath: string, query: string, filters: string[] = [], facetOperators: { [field: string]: SolrOperators } = {}, page = 0, pageCount = 180, sortBy: SolrSortFields, sortDirection: SolrSortDirections, advancedQuery?: string,
    includePeriodicalItem = false, includePage = false, includeFacets = true, availabilityFilter?: { isActive: boolean, licenses: string[], userLicenses?: string[] }): Observable<SearchResultResponse> {

    const simpleBaseFilters = SolrQueryBuilder.pageFilter();

    // Get fields to return: base fields + optional fields for visible columns
    const optionalFields = this.displayConfigService.getSolrFieldsForVisibleColumns();
    const fieldsToReturn = [...SEARCH_RETURN_FIELDS, ...optionalFields];

    let paramsObject = {
      ...SolrQueryBuilder.baseParams(),
      ...SolrQueryBuilder.fieldsToReturn(fieldsToReturn),
      ...SolrQueryBuilder.sortBy(sortBy, sortDirection),
      ...SolrQueryBuilder.pagination(page, pageCount),
      ...simpleBaseFilters
    };

    if (includeFacets) {
      paramsObject = {
        ...paramsObject,
        ...SolrQueryBuilder.facetFields(DEFAULT_PERIODICAL_FACET_FIELDS)
      };
    }

    if (includePage) {
      paramsObject = {
        ...paramsObject,
        ...SolrQueryBuilder.highlight()
      }
    }

    const isRootScope = !scopePidPath.includes('/');
    const q = isRootScope
      ? this.buildQParam(query, advancedQuery, false, includePage, true, scopePidPath)
      : this.buildQParam(query, advancedQuery, false, includePage, true, null, null, true, true, [scopePidPath]);
    let params = this.createHttpParams(paramsObject).set('q', q);
    this.buildFqParams(filters, facetOperators).forEach(fq => params = params.append('fq', fq));

    // Add availability filter with tag if active
    if (availabilityFilter?.isActive && availabilityFilter.licenses.length > 0) {
      const licenseClauses = availabilityFilter.licenses.map(lic => `${facetKeysEnum.license}:"${lic}"`).join(' OR ');
      params = params.append('fq', `{!tag=avail}(${licenseClauses})`);
    }

    return this.http.get<SearchResultResponse>(this.API_URL, { params });
  }

  /**
   * Search within a (multi-volume) monograph — mirrors the old client's
   * in-monograph search: the term matches pages (OCR) and monograph units
   * (titles etc.) under the given root, with OCR highlighting for snippets.
   */
  searchMonographVolumes(rootUuid: string, query: string, filters: string[] = [], facetOperators: { [field: string]: SolrOperators } = {}, page = 0, pageCount = 60, sortBy: SolrSortFields = SolrSortFields.relevance, sortDirection: SolrSortDirections = SolrSortDirections.desc,
    availabilityFilter?: { isActive: boolean, licenses: string[], userLicenses?: string[] }): Observable<SearchResultResponse> {

    // Get fields to return: base fields + optional fields for visible columns
    const optionalFields = this.displayConfigService.getSolrFieldsForVisibleColumns();
    const fieldsToReturn = [...SEARCH_RETURN_FIELDS, ...optionalFields];

    const paramsObject = {
      ...SolrQueryBuilder.baseParams(),
      ...SolrQueryBuilder.fieldsToReturn(fieldsToReturn),
      ...SolrQueryBuilder.sortBy(sortBy, sortDirection),
      ...SolrQueryBuilder.pagination(page, pageCount),
      ...SolrQueryBuilder.highlight(),
      // Volumes are monograph units, or sheetmusic/map/graphic records under a
      // root of the same model (#136) — the root itself is excluded below.
      fq: `(model:${DocumentTypeEnum.page} OR ${VOLUME_MODELS_CLAUSE})`
    };

    const escapedRoot = SolrQueryBuilder.escapeSolrQuery(rootUuid);
    const q = [
      `root.pid:${escapedRoot}`,
      SolrQueryBuilder.buildSearchClause(query),
      SolrQueryBuilder.buildPageTextGuard(query),
      // Boost units (title matches) over individual pages, like the periodical search.
      `(${VOLUME_MODELS_CLAUSE}^2 OR model:${DocumentTypeEnum.page}^0.001)`
    ].filter(Boolean).join(' AND ');

    let params = this.createHttpParams(paramsObject).set('q', q);
    params = params.append('fq', `-pid:${escapedRoot}`);
    this.buildFqParams(filters, facetOperators).forEach(fq => params = params.append('fq', fq));

    // Add availability filter with tag if active
    if (availabilityFilter?.isActive && availabilityFilter.licenses.length > 0) {
      const licenseClauses = availabilityFilter.licenses.map(lic => `${facetKeysEnum.license}:"${lic}"`).join(' OR ');
      params = params.append('fq', `{!tag=avail}(${licenseClauses})`);
    }

    return this.http.get<SearchResultResponse>(this.API_URL, { params });
  }

  searchInCollection(
    collectionUuid: string,
    query: string,
    filters: string[] = [],
    facetOperators: { [field: string]: SolrOperators } = {},
    page = 0,
    pageCount = 60,
    sortBy: SolrSortFields,
    sortDirection: SolrSortDirections,
    advancedQuery?: string,
    includePeriodicalItem = false,
    includePage = false,
    facetFields: string[] = DEFAULT_FACET_FIELDS,
    availabilityFilter?: { isActive: boolean, licenses: string[], userLicenses?: string[] }
  ): Observable<SearchResultResponse> {
    // Get fields to return: base fields + optional fields for visible columns
    const optionalFields = this.displayConfigService.getSolrFieldsForVisibleColumns();
    const fieldsToReturn = [...SEARCH_RETURN_FIELDS, ...optionalFields];

    let paramsObject = {
      ...SolrQueryBuilder.baseParams(),
      ...SolrQueryBuilder.fieldsToReturn(fieldsToReturn),
      ...SolrQueryBuilder.facetFields(facetFields, 1, this.getFacetThreads()),
      ...SolrQueryBuilder.sortBy(sortBy, sortDirection),
      ...SolrQueryBuilder.pagination(page, pageCount)
    };

    if (includePage) {
      paramsObject = {
        ...paramsObject,
        ...SolrQueryBuilder.highlight()
      }
    }

    let params = this.createHttpParams(paramsObject)
      .set('q', this.buildQParam(query, advancedQuery, includePeriodicalItem, includePage, false, null, collectionUuid))
      .append('fq', this.buildCollectionScopeFq(collectionUuid, includePeriodicalItem, includePage));

    this.buildFqParams(filters, facetOperators).forEach(fq => params = params.append('fq', fq));

    // Add availability filter with tag if active
    if (availabilityFilter?.isActive && availabilityFilter.licenses.length > 0) {
      const licenseClauses = availabilityFilter.licenses.map(lic => `${facetKeysEnum.license}:"${lic}"`).join(' OR ');
      params = params.append('fq', `{!tag=avail}(${licenseClauses})`);
    }

    return this.http.get<SearchResultResponse>(this.API_URL, { params });
  }

  getFacetsInCollection(
    collectionUuid: string,
    query: string,
    filters: string[],
    facetFields: string[] = DEFAULT_FACET_FIELDS,
    facetOperators: { [field: string]: SolrOperators } = {},
    advancedQuery?: string,
    includePeriodicalItem = false,
    includePage = false,
    availabilityFilter?: { isActive: boolean, licenses: string[], userLicenses?: string[] }
  ): Observable<SearchResultResponse> {
    const filtersByField = this.groupFiltersByField(filters);

    const paramsObject = {
      ...this.createFacetBaseParams({})
    };

    let params = this.createHttpParams(paramsObject)
      .set('q', this.buildQParam(query, advancedQuery, includePeriodicalItem, includePage, false, null, collectionUuid))
      .append('fq', this.buildCollectionScopeFq(collectionUuid, includePeriodicalItem, includePage));

    this.buildFacetFieldParams(facetFields, filtersByField, facetOperators).forEach(field => {
      params = params.append('facet.field', field);
    });

    // Accessibility facet.query counts (same pattern as getFacetsWithOperators).
    params = this.appendAccessibilityFacetQueries(params, availabilityFilter);

    this.buildFqParams(filters, facetOperators).forEach(fq => params = params.append('fq', fq));

    // Add availability filter with tag if active
    if (availabilityFilter?.isActive && availabilityFilter.licenses.length > 0) {
      const licenseClauses = availabilityFilter.licenses.map(lic => `${facetKeysEnum.license}:"${lic}"`).join(' OR ');
      params = params.append('fq', `{!tag=avail}(${licenseClauses})`);
    }

    return this.http.get<SearchResultResponse>(this.API_URL, { params });
  }

  getFacetsWithOperators(query: string, filters: string[], facetFields: string[] = DEFAULT_FACET_FIELDS, facetOperators: { [field: string]: SolrOperators } = {}, advancedQuery?: string,
    includePeriodicalItem = false, includePage = false, rootPid: string | null = null, filterGroups?: string[][], availabilityFilter?: { isActive: boolean, licenses: string[], userLicenses?: string[] }, grouped = false, pidScope: string[] = [], pidScopeExact = false, groupTruncate = true): Observable<SearchResultResponse> {

    let baseFilters;
    if (rootPid) {
      baseFilters = SolrQueryBuilder.basePeriodicalFilters(includePeriodicalItem, includePage, rootPid);
    } else if (pidScopeExact) {
      // Exact pid scope (folder listing): no model base fq — facet counts must
      // cover every saved item, whatever its model.
      baseFilters = {};
    } else {
      baseFilters = SolrQueryBuilder.baseFilters(includePeriodicalItem, includePage);
    }

    const filtersByField = this.groupFiltersByField(filters);
    const paramsObject = {
      ...this.createFacetBaseParams({}),
      ...baseFilters
    };

    let params = this.createHttpParams(paramsObject).set('q', this.buildQParam(query, advancedQuery, includePeriodicalItem, includePage, !!rootPid, rootPid, null, true, true, pidScope, pidScopeExact));

    if (grouped) {
      params = params
        .set('group', 'true')
        .set('group.field', 'root.pid')
        .set('group.facet', 'true')
        .set('group.ngroups', 'true');
      // group.truncate counts facets over each group's head doc in the filtered
      // result only, so {!ex=...} exclusions can't bring excluded values back
      // (e.g. model:page selected → the model facet shows only `page`). It is
      // needed for grouped facet.query counts (group.facet doesn't cover them);
      // pass groupTruncate=false for facet.field counts that honor exclusions.
      if (groupTruncate) {
        params = params.set('group.truncate', 'true');
      }
    }

    this.buildFacetFieldParams(facetFields, filtersByField, facetOperators).forEach(field => {
      params = params.append('facet.field', field);
    });

    // Accessibility facet.query counts (All / Available / Open / Terminal / After-Login).
    params = this.appendAccessibilityFacetQueries(params, availabilityFilter);

    // Use filterGroups if provided, otherwise fall back to flat filters
    if (filterGroups && filterGroups.length > 0) {
      this.buildFqParamsFromGroups(filterGroups, facetOperators).forEach(fq => params = params.append('fq', fq));
    } else {
      this.buildFqParams(filters, facetOperators).forEach(fq => params = params.append('fq', fq));
    }

    // Restrict model:collection counts to standalone collections only.
    // When the user has already selected a collection filter, search.service.ts
    // already adds `collection.is_standalone:true`, so skip to avoid double-constraint.
    // Also skip when the user is running a text query — non-standalone collections
    // matching the query by title/description should still surface in results.
    const collectionAlreadyConstrained = [
      ...(filters ?? []),
      ...((filterGroups ?? []).flat()),
    ].some(f => f.includes('model:collection'));
    const hasTextQuery = !!query?.trim();
    // Also skip in folder scope (pidScope): the old client never constrains the
    // folder search this way, and it would hide saved non-standalone collections.
    if (!collectionAlreadyConstrained && !hasTextQuery && pidScope.length === 0) {
      params = params.append('fq', '((*:* -model:collection) OR collection.is_standalone:true)');
    }

    // Add availability filter with tag if active
    if (availabilityFilter?.isActive && availabilityFilter.licenses.length > 0) {
      const licenseClauses = availabilityFilter.licenses.map(lic => `${facetKeysEnum.license}:"${lic}"`).join(' OR ');
      params = params.append('fq', `{!tag=avail}(${licenseClauses})`);
    }

    return this.http.get<SearchResultResponse>(this.API_URL, { params });
  }

  /**
   * Gets facets specifically for periodical children (volumes or items)
   */
  getPeriodicalChildrenFacets(
    parentPid: PeriodicalChildrenParent,
    model: string,
    filters: string[],
    facetFields: string[] = DEFAULT_PERIODICAL_FACET_FIELDS,
    facetOperators: { [field: string]: SolrOperators } = {},
    advancedQuery?: string,
    availabilityFilter?: { isActive: boolean, licenses: string[], userLicenses?: string[] },
    cdkCollection?: string | null
  ): Observable<SearchResultResponse> {

    const query = this.buildPeriodicalChildrenQuery(parentPid, model, advancedQuery, cdkCollection);
    const filtersByField = this.groupFiltersByField(filters);
    const paramsObject = this.createFacetBaseParams({});

    let params = this.createHttpParams(paramsObject).set('q', query);

    // Add facet fields
    this.buildFacetFieldParams(facetFields, filtersByField, facetOperators).forEach(field => {
      params = params.append('facet.field', field);
    });

    // Add facet.query for accessibility counts (same pattern as getFacetsWithOperators)
    // 1. "All" count - excludes availability filter (tagged with avail), respects user-selected license filters
    params = params.append('facet.query', '{!ex=avail}*:*');

    // 2. "Available only" count - query for user's accessible licenses
    if (availabilityFilter?.userLicenses && availabilityFilter.userLicenses.length > 0) {
      const licenseClauses = availabilityFilter.userLicenses.map(lic => `${facetKeysEnum.license}:"${lic}"`).join(' OR ');
      params = params.append('facet.query', `{!ex=avail}(${licenseClauses})`);
    }

    // 3. "Open" count - query for getOpenLicenses()
    if (getOpenLicenses().length > 0) {
      const openLicenseClauses = getOpenLicenses().map(lic => `${facetKeysEnum.license}:"${lic}"`).join(' OR ');
      params = params.append('facet.query', `{!ex=avail}(${openLicenseClauses})`);
    }

    // 4. "Terminal" count - query for getTerminalLicenses()
    if (getTerminalLicenses().length > 0) {
      const terminalLicenseClauses = getTerminalLicenses().map(lic => `${facetKeysEnum.license}:"${lic}"`).join(' OR ');
      params = params.append('facet.query', `{!ex=avail}(${terminalLicenseClauses})`);
    }

    // 5. "After Login" count - query for getAfterLoginLicenses()
    if (getAfterLoginLicenses().length > 0) {
      const afterLoginLicenseClauses = getAfterLoginLicenses().map(lic => `${facetKeysEnum.license}:"${lic}"`).join(' OR ');
      params = params.append('facet.query', `{!ex=avail}(${afterLoginLicenseClauses})`);
    }

    if (filters.length > 0) {
      // Add filter queries
      this.buildFqParams(filters, facetOperators).forEach(fq => params = params.append('fq', fq));
    }

    // Add availability filter with tag if active
    if (availabilityFilter?.isActive && availabilityFilter.licenses.length > 0) {
      const licenseClauses = availabilityFilter.licenses.map(lic => `${facetKeysEnum.license}:"${lic}"`).join(' OR ');
      params = params.append('fq', `{!tag=avail}(${licenseClauses})`);
    }

    return this.http.get<SearchResultResponse>(this.API_URL, { params });
  }

  /**
   * Appends the accessibility facet.query counts (All / Available / Open / Terminal
   * / After-Login), each tagged {!ex=avail} so they ignore the availability toggle
   * while respecting selected license filters. Shared by every facet query so the
   * accessibility counts are computed identically.
   */
  private appendAccessibilityFacetQueries(params: HttpParams, availabilityFilter?: { userLicenses?: string[] }): HttpParams {
    params = params.append('facet.query', '{!ex=avail}*:*');
    const licenseGroups = [
      availabilityFilter?.userLicenses ?? [],
      getOpenLicenses(),
      getTerminalLicenses(),
      getAfterLoginLicenses()
    ];
    for (const licenses of licenseGroups) {
      if (licenses.length > 0) {
        const clauses = licenses.map(lic => `${facetKeysEnum.license}:"${lic}"`).join(' OR ');
        params = params.append('facet.query', `{!ex=avail}(${clauses})`);
      }
    }
    return params;
  }

  loadFacetWithPendingChanges(query: string, allFilters: string[], currentFacet: string, pendingSelections: Set<string>, pendingOperator: SolrOperators, otherOperators: Record<string, string> = {}, options: any = {}): Observable<any> {
    const {
      advancedQuery, collectionUuid = null, rootPid = null,
      includePeriodicalItem = false, includePage = false, extraQueryClause = null,
      filterGroups = null, availabilityFilter = null
    } = options;

    let qParam = this.buildQParam(query, advancedQuery, includePeriodicalItem, includePage, !!rootPid, rootPid, collectionUuid);
    // Scope clause for sub-index pages (e.g. monograph own_parent.pid) that aren't
    // expressed via collectionUuid / rootPid — AND-appended to q.
    if (extraQueryClause) {
      qParam = `(${qParam}) AND (${extraQueryClause})`;
    }

    // Base filters (page/periodicalitem doc-type scoping, periodical root) must match
    // the page's facet query so counts line up.
    const baseFilters = rootPid
      ? SolrQueryBuilder.basePeriodicalFilters(includePeriodicalItem, includePage, rootPid)
      : SolrQueryBuilder.baseFilters(includePeriodicalItem, includePage);
    const paramsObject = { ...this.createFacetBaseParams(options), ...baseFilters };
    let params = this.createHttpParams(paramsObject).set('q', qParam);

    // Collection scoping is applied via fq (see buildCollectionScopeFq), matching
    // the page's searchInCollection/getFacetsInCollection so counts line up.
    if (collectionUuid) {
      params = params.append('fq', this.buildCollectionScopeFq(collectionUuid, includePeriodicalItem, includePage));
    }

    const otherFilters = allFilters.filter(f => !f.startsWith(`${currentFacet}:`));
    const isOrWithSelection = pendingOperator === SolrOperators.or && pendingSelections.size > 0;
    params = params.append('facet.field', isOrWithSelection ? `{!ex=${currentFacet}}${currentFacet}` : currentFacet);

    // Accessibility counts, matching the page's getFacets* methods.
    params = this.appendAccessibilityFacetQueries(params, availabilityFilter ?? undefined);

    // Other-facet filters (excluding the current facet): use filterGroups if the
    // page provided them (AND-between-groups), else the flat list.
    if (filterGroups && filterGroups.length > 0) {
      const otherGroups = filterGroups
        .map((g: string[]) => g.filter(f => !f.startsWith(`${currentFacet}:`)))
        .filter((g: string[]) => g.length > 0);
      this.buildFqParamsFromGroups(otherGroups, otherOperators).forEach(fq => params = params.append('fq', fq));
    } else {
      params = this.addFilterQueries(params, otherFilters, otherOperators);
    }

    // Availability ({!tag=avail}) fq so the accessibility facet.query counts above
    // can exclude it via {!ex=avail}.
    if (availabilityFilter?.isActive && availabilityFilter.licenses?.length > 0) {
      const licenseClauses = availabilityFilter.licenses.map((lic: string) => `${facetKeysEnum.license}:"${lic}"`).join(' OR ');
      params = params.append('fq', `{!tag=avail}(${licenseClauses})`);
    }

    if (pendingSelections.size > 0) {
      const values = Array.from(pendingSelections);
      const escaped = values.map(v => `"${v}"`);
      let fqParam = isOrWithSelection ? `{!tag=${currentFacet}}` : '';
      fqParam += values.length === 1 ? `${currentFacet}:${escaped[0]}` : `(${escaped.map(val => `${currentFacet}:${val}`).join(` ${pendingOperator} `)})`;
      params = params.append('fq', fqParam);
    }

    return this.http.get<any>(this.API_URL, { params });
  }

  loadFacet(query: string, filters: string[], facetField: string, contains?: string, ignoreCase?: boolean, facetLimit?: number, facetOffset?: number, sortBy?: SolrSortFields, minCount: number = 1, existingOperators?: Record<string, string>, pidScope: string[] = []): Observable<any> {
    const paramsObject = this.createFacetBaseParams({
      searchTerm: contains,
      limit: facetLimit,
      offset: facetOffset,
      sortBy,
      minCount
    });
    let params = this.createHttpParams(paramsObject).set('q', query || '*:*').append('facet.field', facetField);
    const loadFacetScope = this.buildPidScopeClause(pidScope);
    if (loadFacetScope) {
      params = params.set('q', `(${params.get('q')}) AND ${loadFacetScope}`);
    }
    const otherFilters = filters.filter(f => !f.startsWith(`${facetField}:`));
    params = this.addFilterQueries(params, otherFilters, existingOperators);
    return this.http.get<any>(this.API_URL, { params });
  }

  getSuggestionsByFacetKey(solrField: string, term: string, facetLimit = 20): Observable<string[]> {
    return this.loadFacet('*:* AND level:0', [], solrField, term, true, facetLimit, 0, SolrSortFields.count, 1).pipe(
      map(res => SolrResponseParser.parseFacet(res.facet_counts.facet_fields?.[solrField] || []).map(f => f.name))
    );
  }

  getAutocompleteSuggestions(term: string): Observable<string[]> {
    const sanitized = this.sanitizeSearchTerms(term)
      .replace(/\b(AND|OR|NOT)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    let wildcardTerm: string;
    if (!sanitized) {
      wildcardTerm = '*';
    } else {
      const words = sanitized.split(/\s+/);
      words[words.length - 1] = words[words.length - 1] + '*';
      wildcardTerm = words.join(' AND ');
    }
    const paramsObject = {
      q: `title.search:(${wildcardTerm})`,
      fl: 'pid,title.search',
      fq: ['level:0'],
      rows: '50',
      wt: 'json',
    };
    const params = this.createHttpParams(paramsObject);
    return this.http.get<any>(this.API_URL, {
      params,
      context: new HttpContext().set(SKIP_ERROR_INTERCEPTOR, true)
    }).pipe(
      map(res => res.response?.docs?.map((doc: any) => doc['title.search']) ?? [])
    );
  }

  /**
   * Licenses an object inherits from its ancestors (Solr `licenses_of_ancestors`).
   * Used by the admin license dialog, which otherwise only sees the object's own licenses.
   * Not cached: after an admin change and reindex the dialog must show the new state.
   */
  getLicensesOfAncestors(pid: string): Observable<string[]> {
    const params = this.createHttpParams({
      q: `pid:"${pid}"`,
      fl: 'pid,licenses_of_ancestors',
      rows: '1',
      wt: 'json',
    });
    return this.http.get<any>(this.API_URL, {
      params,
      context: new HttpContext().set(SKIP_ERROR_INTERCEPTOR, true).set(SKIP_CACHE, true)
    }).pipe(
      map(res => res.response?.docs?.[0]?.['licenses_of_ancestors'] ?? [])
    );
  }

  getPeriodicals(): Observable<SearchDocument[]> {
    const paramsObject = {
      ...SolrQueryBuilder.baseParams(),
      fq: ['accessibility:public', 'level:0', `model:${DocumentTypeEnum.periodical}`],
      ...SolrQueryBuilder.fieldsToReturn(SEARCH_RETURN_FIELDS),
      ...SolrQueryBuilder.sortBy(),
      ...SolrQueryBuilder.rows(100),
      ...SolrQueryBuilder.start(0)
    };
    const params = new HttpParams({ fromObject: paramsObject });
    return this.http.get<any>(this.API_URL, { params }).pipe(
      map(res => res.response.docs)
    );
  }

  getBooks(): Observable<SearchDocument[]> {
    const paramsObject = {
      ...SolrQueryBuilder.baseParams(),
      fq: ['accessibility:public', 'level:0', `model:${DocumentTypeEnum.monograph}`],
      ...SolrQueryBuilder.fieldsToReturn(SEARCH_RETURN_FIELDS),
      ...SolrQueryBuilder.sortBy(),
      ...SolrQueryBuilder.rows(100)
    };
    const params = new HttpParams({ fromObject: paramsObject });
    return this.http.get<any>(this.API_URL, { params }).pipe(
      map(res => res.response.docs)
    );
  }

  getGenres(): Observable<FacetItem[]> {
    const params = new HttpParams({ fromObject: SolrQueryBuilder.facetByField('genres.facet') });
    return this.http.get<any>(this.API_URL, { params }).pipe(
      map(res => SolrResponseParser.parseFacetField<FacetItem>(res, 'genres.facet', SolrResponseParser.mapToGenreItem))
    );
  }

  getDocumentTypes(): Observable<FacetItem[]> {
    const params = new HttpParams({ fromObject: SolrQueryBuilder.facetByModel() });
    return this.http.get<any>(this.API_URL, { params }).pipe(
      map(res => SolrResponseParser.parseFacetField<FacetItem>(res, 'model', (value, count) => ({ name: value, count })))
    );
  }


  getDetailItem(pid: string): Observable<any> {
    const params = new HttpParams({ fromObject: { q: `pid:"${SolrUtils.escapeSolrValue(pid)}"`, ...SolrQueryBuilder.rows(1) } });
    return this.http.get<any>(this.API_URL, { params }).pipe(
      map(res => res.response?.docs[0] ?? null)
    );
  }

  /**
   * Gets pages that are foster children of the given article PID.
   * Used to find the page to display when navigating to an article.
   */
  getPagesByFosterParent(articlePid: string): Observable<any[]> {
    const params = new HttpParams({
      fromObject: {
        q: `foster_parents.pids:"${SolrUtils.escapeSolrValue(articlePid)}"`,
        fl: 'pid,accessibility,model,title.search,licenses,contains_licenses,licenses_of_ancestors,page.type,page.number,page.placement',
        sort: 'rels_ext_index.sort asc',
        rows: '4000',
      }
    });
    return this.http.get<any>(this.API_URL, { params }).pipe(
      map(res => res.response?.docs ?? [])
    );
  }

  getDocumentsByPids(pids: string[]): Observable<any[]> {
    if (!pids || pids.length === 0) {
      return new Observable(obs => {
        obs.next([]);
        obs.complete();
      });
    }
    const query = `pid:(${pids.map(pid => `"${SolrUtils.escapeSolrValue(pid)}"`).join(' OR ')})`;
    const params = new HttpParams({
      fromObject: {
        q: query,
        ...SolrQueryBuilder.rows(pids.length),
        ...SolrQueryBuilder.fieldsToReturn(SEARCH_RETURN_FIELDS)
      }
    });
    return this.http.get<any>(this.API_URL, { params }).pipe(
      map(res => res.response?.docs ?? [])
    );
  }

  /**
   * Earliest and latest publication date (YYYY-MM-DD) among the issues of a
   * periodical volume. The volume's own date.min/date.max span the whole year
   * (e.g. 1897-01-01..1897-12-31) even when its issues only start on 16.12., so
   * the real bounds come from the children. Nulls when no child carries a date.
   */
  getPeriodicalVolumeIssueDateBounds(volumePid: string, cdkCollection?: string | null): Observable<{ min: string | null; max: string | null }> {
    const query = this.buildPeriodicalChildrenQuery(
      volumePid,
      `${DocumentTypeEnum.periodicalitem} OR model:${DocumentTypeEnum.supplement}`,
      undefined,
      cdkCollection
    );
    const fetchEdge = (field: 'date.min' | 'date.max', direction: 'asc' | 'desc') => {
      const params = this.createHttpParams({
        q: query,
        fq: `${field}:[* TO *]`,
        fl: field,
        rows: 1,
        sort: `${field} ${direction}`,
        wt: 'json'
      });
      return this.http.get<any>(this.API_URL, { params }).pipe(
        map(res => {
          const value: string | undefined = res.response?.docs?.[0]?.[field];
          return value ? value.slice(0, 10) : null;
        })
      );
    };
    return forkJoin({ min: fetchEdge('date.min', 'asc'), max: fetchEdge('date.max', 'desc') });
  }

  getPeriodicalVolumes(pid: string,
    filters: string[] = [], facetOperators: { [field: string]: SolrOperators } = {}, page = 0, pageCount = 10000, sortBy: SolrSortFields = SolrSortFields.dateMin, sortDirection: SolrSortDirections = SolrSortDirections.asc,
    advancedQuery?: string, availabilityFilter?: { isActive: boolean, licenses: string[], userLicenses?: string[] }, cdkCollection?: string | null
  ): Observable<any[]> {
    const query = this.buildPeriodicalChildrenQuery(pid, DocumentTypeEnum.periodicalvolume, advancedQuery, cdkCollection);

    let params = this.createHttpParams({
      q: query,
      fl: 'date.str, pid, accessibility, model, part.number.str,issue.type.code,date_range_start.day,date_range_start.month,date_range_start.year,date_range_end.day,date_range_end.month,date_range_end.year,licenses,contains_licenses,licenses.facet,own_parent.pid',
      rows: pageCount,
      sort: `${sortBy} ${sortDirection}`,
      wt: 'json'
    });

    this.buildFqParams(filters, facetOperators).forEach(fq => params = params.append('fq', fq));

    // Add availability filter with tag if active
    if (availabilityFilter?.isActive && availabilityFilter.licenses.length > 0) {
      const licenseClauses = availabilityFilter.licenses.map(lic => `${facetKeysEnum.license}:"${lic}"`).join(' OR ');
      params = params.append('fq', `{!tag=avail}(${licenseClauses})`);
    }

    return this.http.get<any>(this.API_URL, { params }).pipe(
      map(res => res.response?.docs ?? [])
    );
  }

  /**
   * One page of the issues (+ supplements) of EVERY volume of a periodical -
   * the years-level list for a date filter. Unlike getPeriodicalItems (which
   * loads a whole volume for the calendar) this is paged and returns numFound.
   */
  getPeriodicalIssuesAcrossVolumesPage(
    rootPid: string,
    filters: string[],
    start: number,
    rows: number,
    sortDirection: SolrSortDirections = SolrSortDirections.asc,
    advancedQuery?: string,
    availabilityFilter?: { isActive: boolean, licenses: string[], userLicenses?: string[] },
    cdkCollection?: string | null
  ): Observable<{ docs: any[]; numFound: number }> {
    const query = this.buildPeriodicalChildrenQuery(
      { issuesOfRoot: rootPid },
      `${DocumentTypeEnum.periodicalitem} OR model:${DocumentTypeEnum.supplement}`,
      advancedQuery,
      cdkCollection
    );
    const dir = sortDirection === SolrSortDirections.desc ? 'desc' : 'asc';

    let params = new HttpParams()
      .set('q', query)
      .set('fl', 'date.str, pid, accessibility,model,part.number.str,part.name,issue.type.code,date_range_start.day,date_range_start.month,date_range_start.year,date_range_end.day,date_range_end.month,date_range_end.year,licenses,contains_licenses,licenses.facet, root.pid, own_parent.pid')
      .set('start', String(Math.max(0, start)))
      .set('rows', String(Math.max(1, rows)))
      .set('sort', `date.min ${dir}, part.number.sort ${dir}, model asc, issue.type.sort asc`)
      .set('wt', 'json');

    this.buildFqParams(filters, {}).forEach(fq => params = params.append('fq', fq));

    if (availabilityFilter?.isActive && availabilityFilter.licenses.length > 0) {
      const licenseClauses = availabilityFilter.licenses.map(lic => `${facetKeysEnum.license}:"${lic}"`).join(' OR ');
      params = params.append('fq', `{!tag=avail}(${licenseClauses})`);
    }

    return this.http.get<any>(this.API_URL, { params }).pipe(
      map(res => ({ docs: res.response?.docs ?? [], numFound: res.response?.numFound ?? 0 }))
    );
  }

  getPeriodicalItems(
    pid: string,
    filters: string[] = [],
    page = 0,
    pageCount = 10000,
    sortBy: SolrSortFields = SolrSortFields.dateMin,
    sortDirection: SolrSortDirections = SolrSortDirections.asc,
    advancedQuery?: string,
    availabilityFilter?: { isActive: boolean, licenses: string[], userLicenses?: string[] },
    cdkCollection?: string | null
  ): Observable<any[]> {
    const query = this.buildPeriodicalChildrenQuery(
      pid,
      `${DocumentTypeEnum.periodicalitem} OR model:${DocumentTypeEnum.supplement} OR model:${DocumentTypeEnum.page}`,
      advancedQuery,
      cdkCollection
    );

    // Build HttpParams so we can safely add repeated `fq` keys
    let params = new HttpParams()
      .set('q', query)
      .set('fl', 'date.str, pid, accessibility,model,part.number.str,part.name,issue.type.code,date_range_start.day,date_range_start.month,date_range_start.year,date_range_end.day,date_range_end.month,date_range_end.year,licenses,contains_licenses,licenses.facet, root.pid, own_parent.pid')
      .set('rows', '10000')
      .set('sort', 'date.min asc, part.number.sort asc, model asc, issue.type.sort asc')
      .set('wt', 'json');

    this.buildFqParams(filters, {}).forEach(fq => params = params.append('fq', fq));

    // Add availability filter with tag if active
    if (availabilityFilter?.isActive && availabilityFilter.licenses.length > 0) {
      const licenseClauses = availabilityFilter.licenses.map(lic => `${facetKeysEnum.license}:"${lic}"`).join(' OR ');
      params = params.append('fq', `{!tag=avail}(${licenseClauses})`);
    }

    return this.http.get<any>(this.API_URL, { params }).pipe(
      map(res => res.response?.docs ?? [])
    );
  }

  getChildrenByModel(parentPid: string, sort = 'date.min asc', model: string | null = null, includeFacets = false, facetFields: string[] = [], filters: string[] = [], facetOperators: Record<string, string> = {}, availabilityFilter?: { isActive: boolean, licenses: string[], userLicenses?: string[] }, cdkCollection?: string | null): Observable<any> {
    let query = `!pid:${SolrQueryBuilder.escapeSolrQuery(parentPid)} AND own_parent.pid:${SolrQueryBuilder.escapeSolrQuery(parentPid)}`;

    if (model) {
      query += ` AND model:${model}`;
    }

    // CDK: scope children to a specific member library so pages come from the selected source.
    if (cdkCollection) {
      query += ` AND cdk.collection:${cdkCollection}`;
    }

    let httpParams = new HttpParams({
      fromObject: {
        q: query,
        fl: 'pid,accessibility,model,title.search,date.str,licenses,contains_licenses,licenses_of_ancestors,page.type,page.number,page.placement,track.length,root.pid,root.title,authors,ds.img_full.mime,part.number.sort,own_parent.pid,own_parent.model',
        rows: '10000',
        sort
      }
    });

    if (includeFacets && facetFields.length > 0) {
      httpParams = httpParams.set('facet', 'true');
      httpParams = httpParams.set('facet.mincount', '1');
      facetFields.forEach(field => {
        httpParams = httpParams.append('facet.field', field);
      });

      // Add facet.query for accessibility counts (same pattern as getFacetsWithOperators)
      // 1. "All" count - excludes availability filter (tagged with avail), respects user-selected license filters
      httpParams = httpParams.append('facet.query', '{!ex=avail}*:*');

      // 2. "Available only" count - query for user's accessible licenses
        if (availabilityFilter?.userLicenses && availabilityFilter.userLicenses.length > 0) {
          const licenseClauses = availabilityFilter.userLicenses.map(lic => `${facetKeysEnum.license}:"${lic}"`).join(' OR ');
          httpParams = httpParams.append('facet.query', `{!ex=avail}(${licenseClauses})`);
        }

        // 3. "Open" count - query for getOpenLicenses()
        if (getOpenLicenses().length > 0) {
          const openLicenseClauses = getOpenLicenses().map(lic => `${facetKeysEnum.license}:"${lic}"`).join(' OR ');
          httpParams = httpParams.append('facet.query', `{!ex=avail}(${openLicenseClauses})`);
        }

        // 4. "Terminal" count - query for getTerminalLicenses()
        if (getTerminalLicenses().length > 0) {
          const terminalLicenseClauses = getTerminalLicenses().map(lic => `${facetKeysEnum.license}:"${lic}"`).join(' OR ');
          httpParams = httpParams.append('facet.query', `{!ex=avail}(${terminalLicenseClauses})`);
        }

        // 5. "After Login" count - query for getAfterLoginLicenses()
        if (getAfterLoginLicenses().length > 0) {
          const afterLoginLicenseClauses = getAfterLoginLicenses().map(lic => `${facetKeysEnum.license}:"${lic}"`).join(' OR ');
          httpParams = httpParams.append('facet.query', `{!ex=avail}(${afterLoginLicenseClauses})`);
        }
    }

    // Add filter queries
    this.buildFqParams(filters, facetOperators).forEach(fq => {
      httpParams = httpParams.append('fq', fq);
    });

    // Add availability filter with tag if active
    if (availabilityFilter?.isActive && availabilityFilter.licenses.length > 0) {
      const licenseClauses = availabilityFilter.licenses.map(lic => `${facetKeysEnum.license}:"${lic}"`).join(' OR ');
      httpParams = httpParams.append('fq', `{!tag=avail}(${licenseClauses})`);
    }

    return this.http.get<any>(this.API_URL, { params: httpParams }).pipe(
      map(res => {
        if (includeFacets) {
          // Return full response with both docs and facets
          return {
            docs: res.response?.docs ?? [],
            facets: res.facet_counts?.facet_fields ?? {},
            facetQueries: res.facet_counts?.facet_queries ?? {},
            numFound: res.response?.numFound ?? 0
          };
        }
        // Return just docs for backward compatibility
        return res.response?.docs ?? [];
      })
    );
  }

  /**
   * Pages of a whole convolute, in binding order.
   *
   * A convolute binds independent works (sheetmusic, monograph, graphic …) and
   * holds no pages itself — each bound work holds its own. The reader shows the
   * convolute as ONE continuous sequence, so its pages are the concatenation of
   * each work's pages, in the works' binding order.
   *
   * This cannot be done with a single `root.pid` query: `rels_ext_index.sort`
   * restarts at 0 inside every work, so a global sort interleaves them, and
   * `own_pid_path` orders by uuid rather than binding order. Like the legacy
   * client we therefore fetch the works, then each work's pages, and concatenate
   * — which keeps `rels_ext_index.sort` meaningful within each work.
   */
  getConvolutePages(convolutePid: string, cdkCollection?: string | null): Observable<any[]> {
    const sort = 'rels_ext_index.sort asc';
    return this.getChildrenByModel(convolutePid, sort, null, false, [], [], {}, undefined, cdkCollection).pipe(
      switchMap((works: any[]) => {
        const safeWorks = works ?? [];
        if (safeWorks.length === 0) {
          return of([]);
        }
        return forkJoin(
          safeWorks.map(work =>
            // A page directly under the convolute is already a leaf — keep it as is.
            work?.model === DocumentTypeEnum.page
              ? of([work])
              : this.getChildrenByModel(work.pid, sort, null, false, [], [], {}, undefined, cdkCollection).pipe(
                  // Stamp each page with the work it belongs to, so the sidebar can
                  // list the bound works ("parts") without re-fetching them.
                  map((pages: any[]) => (pages ?? []).map(p => ({
                    ...p,
                    'convolute.part.pid': work.pid,
                    'convolute.part.title': work['title.search'] ?? '',
                  }))),
                  // One unreadable work must not blank out the whole reader.
                  catchError(() => of([])),
                )
          )
        ).pipe(map(groups => groups.flat()));
      })
    );
  }

  /**
   * Replaces each supplement among a document's children with the supplement's
   * pages, so they follow the document's own pages in binding order (#222).
   *
   * A supplement of a monograph has its own metadata record but is bound with
   * the work: the legacy client reads its pages straight after the work's, the
   * same way it reads the works of a convolute. Left as a child it was simply
   * dropped by the viewer, which only shows `page` records.
   *
   * When there is a supplement, every page is stamped with the work it belongs
   * to — the document itself or the supplement — exactly as `getConvolutePages`
   * does, so the sidebar's "parts" tab lists both and lets the reader jump to
   * the supplement. Without one the children come back untouched.
   */
  expandSupplementPages(children: any[] | null | undefined, parent: any, cdkCollection?: string | null): Observable<any[]> {
    const safeChildren = children ?? [];
    if (!safeChildren.some(child => child?.model === DocumentTypeEnum.supplement)) {
      return of(safeChildren);
    }
    const sort = 'rels_ext_index.sort asc';
    const stamp = (pages: any[], work: any) => pages.map(p => ({
      ...p,
      'convolute.part.pid': work?.pid,
      'convolute.part.title': work?.['title.search'] ?? '',
    }));
    return forkJoin(
      safeChildren.map(child =>
        child?.model === DocumentTypeEnum.supplement
          ? this.getChildrenByModel(child.pid, sort, null, false, [], [], {}, undefined, cdkCollection).pipe(
              map((pages: any[]) => stamp((pages ?? []).filter(p => p?.model === DocumentTypeEnum.page), child)),
              // An unreadable supplement must not blank out the work itself.
              catchError(() => of([])),
            )
          : of(child?.model === DocumentTypeEnum.page ? stamp([child], parent) : [child])
      )
    ).pipe(map(groups => groups.flat()));
  }

  getAudioTrackMp3Url(pid: string): string {
    return `${this.API_BASE_URL}items` + this.cdkSource.prefixedItemPath(pid, 'audio/mp3');
  }

  getImageThumbnailUrl(pid: string): string {
    return `${this.API_BASE_URL}items` + this.cdkSource.prefixedItemPath(pid, 'image/thumb');
  }

  /**
   * Gets page/item info from Kramerius API
   * @param uuid - Page/item identifier
   * @returns Observable with page info including available data formats and licenses
   */
  getPageInfo(uuid: string): Observable<DocumentInfo> {
    const url = `${this.API_BASE_URL}items` + this.cdkSource.prefixedItemPath(uuid, 'info');
    return this.http.get<DocumentInfo>(url, {
      context: new HttpContext().set(SKIP_ERROR_INTERCEPTOR, true)
    });
  }

  /**
   * Searches within a specific document's OCR text and returns highlighted results
   * @param parentPid - Parent document PID
   * @param searchTerm - Search term (supports wildcards like "text*")
   * @param rows - Number of results to return (default: 20)
   * @returns Observable with search results including highlighting information
   */
  searchInDocument(
    parentPid: string,
    searchTerm: string,
    rows: number = 300,
    forAutocomplete: boolean = false,
    caseSensitive: boolean = false,
    cdkCollection?: string | null,
  ): Observable<any> {
    const ocrSearchTerm = searchTerm;

    // CDK: scope the search to the selected member library so returned page pids
    // come from the same source copy as the pages loaded in the viewer.
    let fq = `(own_parent.pid:"${parentPid}") AND model:page`;
    if (cdkCollection) {
      fq += ` AND cdk.collection:${cdkCollection}`;
    }

    const paramsObject = {
      fl: 'pid,root.pid',
      hl: 'true',
      q: '',
      'hl.fl': 'text_ocr',
      'hl.fragsize': forAutocomplete ? '1' : '120',
      'hl.method': 'original',
      'hl.simple.post': forAutocomplete ? '<<' : '</strong>',
      'hl.simple.pre': forAutocomplete ? '>>' : '<strong>',
      'hl.snippets': forAutocomplete ? '10' : '1',
      fq,
      rows: rows.toString(),
      wt: 'json'
    };

    if (caseSensitive) {
      paramsObject['q'] = `text_ocr.exact:(${ocrSearchTerm})`;
    } else {
      paramsObject['q'] = `text_ocr:(${ocrSearchTerm})`;
    }

    const params = this.createHttpParams(paramsObject);
    return this.http.get<any>(this.API_URL, { params });
  }

  /**
   * Gets autocomplete suggestions for in-document search
   * @param parentPid - Parent document PID
   * @param searchTerm - Partial search term
   * @param rows - Number of suggestions to return (default: 10)
   * @returns Observable with array of suggestion objects containing pid and highlighted text
   */
  getInDocumentSuggestions(parentPid: string, searchTerm: string, rows: number = 10, cdkCollection?: string | null): Observable<Array<{ pid: string, highlights: string[] }>> {
    if (!searchTerm || searchTerm.trim().length < 2) {
      return new Observable(observer => {
        observer.next([]);
        observer.complete();
      });
    }

    return this.searchInDocument(parentPid, searchTerm, rows, true, false, cdkCollection).pipe(
      map(response => {
        const results: Array<{ pid: string, highlights: string[] }> = [];

        if (response.highlighting) {
          Object.entries(response.highlighting).forEach(([pid, highlightData]: [string, any]) => {
            if (highlightData.text_ocr && highlightData.text_ocr.length > 0) {
              results.push({
                pid: pid,
                highlights: highlightData.text_ocr
              });
            }
          });
        }

        return results;
      })
    );
  }

  /**
   * Gets full search results with highlighted snippets for displaying in search results list
   * @param parentPid - Parent document PID
   * @param searchTerm - Search term
   * @returns Observable with array of search results including highlighted text snippets
   */
  getInDocumentSearchResults(parentPid: string, searchTerm: string, caseSensitive = false, cdkCollection?: string | null): Observable<Array<{ pid: string, highlightedText: string }>> {
    if (!searchTerm || searchTerm.trim().length < 2) {
      return new Observable(observer => {
        observer.next([]);
        observer.complete();
      });
    }

    return this.searchInDocument(parentPid, searchTerm, 300, false, caseSensitive, cdkCollection).pipe(
      map(response => {
        const results: Array<{ pid: string, highlightedText: string }> = [];

        if (response.highlighting) {
          Object.entries(response.highlighting).forEach(([pid, highlightData]: [string, any]) => {
            if (highlightData.text_ocr && highlightData.text_ocr.length > 0) {

              const extractedPid = pid.includes('!') ? pid.split('!')[1] : pid;
              results.push({
                pid: extractedPid,
                highlightedText: highlightData.text_ocr[0] // Get first snippet
              });
            }
          });
        }

        return results;
      })
    );
  }

  private addFilterQueries(params: HttpParams, filters: string[], operators: Record<string, string> = {}): HttpParams {
    this.buildFqParams(filters, operators).forEach(fq => params = params.append('fq', fq));
    return params;
  }

  searchByBoundingBox(
    north: number, south: number, east: number, west: number,
    query: string = '',
    filters: string[] = [],
    facetOperators: { [field: string]: SolrOperators } = {},
    page = 0,
    rows = 100,
    advancedQuery?: string,
    facetFields: string[] = [],
    sortBy: SolrSortFields = SolrSortFields.relevance,
    sortDirection: SolrSortDirections = SolrSortDirections.desc,
    availabilityFilter?: { isActive: boolean, licenses: string[], userLicenses?: string[] }
  ): Observable<SearchResultResponse> {
    // Geographic filter goes in q= (not fq=), per API behavior
    const geoQuery = `{!field f=coords.bbox score=overlapRatio}Intersects(ENVELOPE(${west},${east},${north},${south}))`;

    const mapDocFields = [
      'pid', 'accessibility', 'model', 'authors', 'title.search',
      'root.title', 'date.str', 'licenses', 'contains_licenses',
      'licenses.facet', 'own_parent.pid', 'root.model', 'root.pid',
      'coords.bbox.corner_ne', 'coords.bbox.corner_sw', 'geographic_names.facet'
    ];

    const paramsObject = {
      ...SolrQueryBuilder.baseParams(),
      ...SolrQueryBuilder.fieldsToReturn(mapDocFields),
      ...SolrQueryBuilder.pagination(page, rows),
      ...SolrQueryBuilder.sortBy(sortBy, sortDirection),
    };

    let params = this.createHttpParams(paramsObject)
      .set('q', geoQuery);

    // Add text query as fq filter (q is used for geo query)
    if (query && query.trim().length > 0) {
      params = params.append('fq', `titles.search:(${query.trim()}) OR text_ocr:(${query.trim()})`);
    }
    if (advancedQuery && advancedQuery.trim().length > 0) {
      params = params.append('fq', advancedQuery.trim());
    }

    this.buildFqParams(filters, facetOperators).forEach(fq => params = params.append('fq', fq));

    if (facetFields.length > 0) {
      params = params.set('facet', 'true').set('facet.mincount', '1');
      const filtersByField = this.groupFiltersByField(filters);
      this.buildFacetFieldParams(facetFields, filtersByField, facetOperators).forEach(field => {
        params = params.append('facet.field', field);
      });

      // Add facet.query for accessibility counts
      params = params.append('facet.query', '{!ex=avail}*:*');

      if (availabilityFilter?.userLicenses && availabilityFilter.userLicenses.length > 0) {
          const licenseClauses = availabilityFilter.userLicenses.map(lic => `${facetKeysEnum.license}:"${lic}"`).join(' OR ');
          params = params.append('facet.query', `{!ex=avail}(${licenseClauses})`);
        }

        if (getOpenLicenses().length > 0) {
          const openLicenseClauses = getOpenLicenses().map(lic => `${facetKeysEnum.license}:"${lic}"`).join(' OR ');
          params = params.append('facet.query', `{!ex=avail}(${openLicenseClauses})`);
        }

        if (getTerminalLicenses().length > 0) {
          const terminalLicenseClauses = getTerminalLicenses().map(lic => `${facetKeysEnum.license}:"${lic}"`).join(' OR ');
          params = params.append('facet.query', `{!ex=avail}(${terminalLicenseClauses})`);
        }

        if (getAfterLoginLicenses().length > 0) {
          const afterLoginLicenseClauses = getAfterLoginLicenses().map(lic => `${facetKeysEnum.license}:"${lic}"`).join(' OR ');
          params = params.append('facet.query', `{!ex=avail}(${afterLoginLicenseClauses})`);
        }
    }

    // Add availability filter with tag if active
    if (availabilityFilter?.isActive && availabilityFilter.licenses.length > 0) {
      const licenseClauses = availabilityFilter.licenses.map(lic => `${facetKeysEnum.license}:"${lic}"`).join(' OR ');
      params = params.append('fq', `{!tag=avail}(${licenseClauses})`);
    }

    return this.http.get<SearchResultResponse>(this.API_URL, { params });
  }

  getIiifBaseUrl(uuid: string): string {
    let baseUrl = this.env.getPureApiUrl();
    return baseUrl + 'search/iiif/' + uuid;
  }

  imageManifest(url: string): string {
    return `${url}/info.json`;
  }

  getIiifPresentationUrl(uuid: string): string {
    return `${this.IIIF_BASE_URL}/${this.env.getKrameriusId()}/${uuid}`;
  }
}
