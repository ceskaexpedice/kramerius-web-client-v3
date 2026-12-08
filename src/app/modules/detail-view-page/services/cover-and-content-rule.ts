import { CoverAndContentRuleConfig } from '../../../core/config';

/**
 * Pages of a locked document that the backend's "cover and content" runtime license
 * opens, computed from the configured rule (issue #121). The backend evaluates that
 * license per page, so without this the reader only learns a cover or table of
 * contents is open after opening it.
 *
 * @param rule     configured rule, or null when the backend does not open covers
 * @param doc      the document (its root model and CDK source libraries)
 * @param pages    the document's pages with their Solr `page.type`
 * @param source   member library selected by the reader, or null
 */
export function coverAndContentUnlockedPids(
  rule: CoverAndContentRuleConfig | null,
  doc: { rootModel?: string; cdkCollections?: string[] } | null,
  pages: { pid: string; 'page.type'?: string }[],
  source: string | null,
): Set<string> {
  if (!rule || !doc?.rootModel || !rule.rootModels.includes(doc.rootModel)) return new Set();

  // The source in use is the selected member library; without one, the document's
  // only source. With several and none selected, any excluded one rules it out,
  // since it is the backend that then picks the copy to serve.
  const excluded = rule.excludedSources ?? [];
  const collections = doc.cdkCollections ?? [];
  const effectiveSource = source ?? (collections.length === 1 ? collections[0] : null);
  const sourceExcluded = effectiveSource
    ? excluded.includes(effectiveSource)
    : collections.some(c => excluded.includes(c));
  if (sourceExcluded) return new Set();

  // Libraries spell page types differently ('TitlePage' vs 'titlePage'); the backend
  // rule matches them either way, so the comparison ignores case.
  const pageTypes = new Set(rule.pageTypes.map(t => t.toLowerCase()));
  return new Set(
    pages
      .filter(p => !!p['page.type'] && pageTypes.has(p['page.type'].toLowerCase()))
      .map(p => p.pid),
  );
}
