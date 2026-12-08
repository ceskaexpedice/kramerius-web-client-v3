/**
 * Member libraries the CDK backend reports as switched off (`GET sources`, plus
 * any `503 source_disabled` seen since). Module-level and dependency-free so plain
 * mappers such as `parseMetadata` can filter without DI - the same pattern as
 * `initLicenseConfig`. Written only by `CdkSourceStatusService`.
 */
let disabledSources: ReadonlySet<string> = new Set();

export function setDisabledCdkSources(codes: ReadonlySet<string>): void {
  disabledSources = codes;
}

/** Drops switched-off member libraries from a `cdk.collection` list. */
export function enabledCdkCollections(collections: string[] | null | undefined): string[] {
  const list = collections ?? [];
  if (!disabledSources.size) return list;
  return list.filter(code => !disabledSources.has(code));
}

export function isCdkSourceDisabled(code: string | null | undefined): boolean {
  return !!code && disabledSources.has(code);
}
