/**
 * Label for an issue/supplement of a periodical: "<prefix> <partNumber>" when the
 * record has a number, otherwise its `<partName>` (special issue, volume
 * supplement such as "Obsah ročníku", …) per NDK standard (web-client #138).
 * Returns '' when neither is filled.
 */
export function issuePartLabel(prefix: string, partNumber?: string | null, partName?: string | null): string {
  const number = (partNumber ?? '').trim();
  if (number) {
    return `${prefix} ${number}`;
  }
  return (partName ?? '').trim();
}
