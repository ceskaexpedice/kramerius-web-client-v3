/**
 * Splits a `facetKey:value` filter at its first colon. The value may contain
 * colons of its own (keywords, titles, "Praha: dějiny"), so `split(':')[1]`
 * would cut it short. A string without a colon has no facet key.
 */
export function splitFacetFilter(filter: string): { facetKey: string | null; value: string } {
  const colonIndex = filter.indexOf(':');
  if (colonIndex === -1) {
    return { facetKey: null, value: filter };
  }
  return { facetKey: filter.substring(0, colonIndex), value: filter.substring(colonIndex + 1) };
}
