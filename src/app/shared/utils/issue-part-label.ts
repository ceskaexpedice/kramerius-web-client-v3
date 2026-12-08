/**
 * Label for an issue/supplement of a periodical: "<prefix> <partNumber>" when the
 * record has a number, otherwise its `<partName>` (special issue, volume
 * supplement such as "Obsah ročníku", …) per NDK standard (web-client #138).
 *
 * A mutational edition (#131) keeps its number AND shows its `<partName>` — the
 * edition mark ("★", "**", "neoznačené mutační vydání") — so editions of the same
 * issue are told apart: "<prefix> <partNumber> · <partName>".
 *
 * Returns '' when neither is filled.
 */
export function issuePartLabel(
  prefix: string,
  partNumber?: string | null,
  partName?: string | null,
  mutationalEdition = false,
): string {
  const number = (partNumber ?? '').trim();
  const name = (partName ?? '').trim();
  if (number) {
    return mutationalEdition && name ? `${prefix} ${number} · ${name}` : `${prefix} ${number}`;
  }
  return name;
}

/**
 * PIDs of issues that are mutational editions of one another (#131): two or more
 * issues of the list sharing date, number and issue type (morning/evening…).
 *
 * Solr does not index MODS `titleInfo/@otherType="mutational edition"`, so the
 * list itself is the only signal available without fetching every MODS record.
 * Pages and other non-issue models in the list are ignored.
 */
export function mutationalEditionPids(items: readonly any[] | null | undefined): Set<string> {
  const groups = new Map<string, string[]>();
  for (const item of items ?? []) {
    if (!item?.pid || item.model !== 'periodicalitem') continue;
    const key = [
      item['date.str'] ?? '',
      (item['part.number.str'] ?? '').trim(),
      item['issue.type.code'] ?? '',
    ].join('|');
    const pids = groups.get(key);
    if (pids) pids.push(item.pid);
    else groups.set(key, [item.pid]);
  }
  const result = new Set<string>();
  for (const pids of groups.values()) {
    if (pids.length > 1) pids.forEach(pid => result.add(pid));
  }
  return result;
}

const cache = new WeakMap<readonly any[], Set<string>>();

/** `mutationalEditionPids` memoised per list instance (lists are re-rendered per card). */
export function isMutationalEdition(item: any, items: readonly any[] | null | undefined): boolean {
  if (!item?.pid || !items) return false;
  let pids = cache.get(items);
  if (!pids) {
    pids = mutationalEditionPids(items);
    cache.set(items, pids);
  }
  return pids.has(item.pid);
}

/**
 * Parallel numbering (#130): the main number first, the alternative one after it
 * in parentheses — "18 (6)". The alternative alone when there is no main number;
 * not repeated when the main number already contains it (e.g. "6 (18)").
 */
export function withAlternativeNumber(main: string | null | undefined, alternative: string | null | undefined): string {
  const m = (main ?? '').trim();
  const a = (alternative ?? '').trim();
  if (!a) return m;
  if (!m) return a;
  if (m === a || m.includes(`(${a})`)) return m;
  return `${m} (${a})`;
}
