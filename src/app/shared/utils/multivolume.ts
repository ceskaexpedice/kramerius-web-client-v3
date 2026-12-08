import { DocumentTypeEnum } from '../../modules/constants/document-type';

/**
 * Multi-volume works (NDK standard, web-client #136).
 *
 * A multi-volume book is stored as monograph → monographunit → page. Multi-volume
 * sheet music, maps and graphics reuse their own model for the volumes
 * (sheetmusic → sheetmusic → page, map → map → page, …), so a volume is recognised
 * by its parent having the same model.
 */
const SAME_MODEL_VOLUMES = new Set<string>([
  DocumentTypeEnum.sheetmusic,
  DocumentTypeEnum.map,
  DocumentTypeEnum.graphic,
]);

/** Models whose records may be the title of a multi-volume work. */
export function canHaveVolumes(model: string | null | undefined): boolean {
  return model === DocumentTypeEnum.monograph || SAME_MODEL_VOLUMES.has(model ?? '');
}

/** Model the volumes of a multi-volume `rootModel` work have, or null. */
export function volumeModelOf(rootModel: string | null | undefined): string | null {
  if (rootModel === DocumentTypeEnum.monograph) return DocumentTypeEnum.monographunit;
  return SAME_MODEL_VOLUMES.has(rootModel ?? '') ? rootModel! : null;
}

/** True when a record of `model` has volumes among its `children`. */
export function hasVolumes(model: string | null | undefined, children: readonly any[] | null | undefined): boolean {
  const volumeModel = volumeModelOf(model);
  return !!volumeModel && !!children?.some(child => child?.model === volumeModel);
}

/**
 * True for a volume of a multi-volume work: a monographunit, or a
 * sheetmusic/map/graphic record whose parent has the same model.
 */
export function isVolume(model: string | null | undefined, parentModel: string | null | undefined): boolean {
  if (model === DocumentTypeEnum.monographunit) return true;
  return !!model && SAME_MODEL_VOLUMES.has(model) && parentModel === model;
}

/**
 * Same as `isVolume`, decided from the record's root instead of its parent: a
 * monographunit under a monograph, or a non-root sheetmusic/map/graphic record
 * under a root of the same model.
 */
export function isVolumeOfRoot(
  model: string | null | undefined,
  rootModel: string | null | undefined,
  pid: string | null | undefined,
  rootPid: string | null | undefined,
): boolean {
  if (model === DocumentTypeEnum.monographunit) return rootModel === DocumentTypeEnum.monograph;
  return !!model && SAME_MODEL_VOLUMES.has(model) && rootModel === model && !!pid && !!rootPid && pid !== rootPid;
}
