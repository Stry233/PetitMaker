import type { GridState, MapTemplate } from '../../core/model/types';
import type { AnnotationsState } from '../../core/model/annotation/annotations';
import { saveCellsAndObjects } from './json-codec';
import { CURRENT_VERSION, type SaveFile, type SaveObject } from './format';
import type { RecordedFootprints } from './admission/footprints';
import { hashJSON32 } from '../../core/base/hash';
import { isCustomTemplate } from '../../core/model/planet/planet';

// The canonical map is template + cells + objects only. Provenance and annotations use separate
// payload fields, leaving one deterministic byte representation for map integrity checks.
export interface CanonicalSave {
  version: number;
  templateId: string;
  cells: string;
  objects: SaveObject[];
}

/** Deterministic object sort key independent of runtime ids. Its text orders the canonical bytes the
 *  content hash covers, so it never changes; `admission/admission.ts:standingKey` joins the same
 *  fields to find two records that stand as one. */
function objKey(o: SaveObject): string {
  return [o.x, o.y, o.catalogId, o.rotation, o.elevation ?? '', o.spanLength ?? '', o.corners ?? '', o.patchOnly ? 1 : 0].join('|');
}

/** An object in the canonical field set and JSON key order, under `id`. */
function canonicalObject(o: SaveObject, id: string): SaveObject {
  const r: SaveObject = { id, catalogId: o.catalogId, x: o.x, y: o.y, rotation: o.rotation };
  if (o.elevation !== undefined) r.elevation = o.elevation;
  if (o.spanLength !== undefined) r.spanLength = o.spanLength;
  if (o.corners !== undefined) r.corners = o.corners;
  if (o.patchOnly) r.patchOnly = true;
  return r;
}

/** `objects` in canonical order, by `objKey`; a new array. */
export function sortCanonicalObjects<T extends SaveObject>(objects: readonly T[]): T[] {
  // Cache sort keys because dense maps contain thousands of objects.
  const keyed = objects.map((o) => ({ o, k: objKey(o) }));
  keyed.sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
  return keyed.map((e) => e.o);
}

/** Deterministic save view with sorted objects, normalized ids, and no timestamp. */
export function canonicalize(state: GridState): CanonicalSave {
  const { cells, objects } = saveCellsAndObjects(state);
  return {
    version: CURRENT_VERSION,
    templateId: state.template.id,
    cells,
    objects: sortCanonicalObjects(objects).map((o, i) => canonicalObject(o, `o${i}`)),
  };
}

/** Stable JSON with a fixed key order for hashing and encoding. */
function stable(c: CanonicalSave): string {
  return JSON.stringify({
    version: c.version,
    templateId: c.templateId,
    cells: c.cells,
    objects: c.objects.map((o) => canonicalObject(o, o.id)),
  });
}

export function canonicalBytes(c: CanonicalSave): Uint8Array { return new TextEncoder().encode(stable(c)); }

/** The save file the shared save loader reads `c` and `annotations` from, recording `footprints`, the
 *  footprints `c`'s objects were written at (a decoded share code's, or `admission/footprints.ts:recordFootprints`
 *  for a map made here); it shares their objects. */
export function toSaveFile(c: CanonicalSave, annotations: AnnotationsState | undefined, footprints: RecordedFootprints | undefined): SaveFile {
  return {
    version: c.version,
    templateId: c.templateId,
    cells: c.cells,
    objects: c.objects,
    ...(footprints ? { footprints } : {}),
    metadata: { savedAt: '' },
    ...(annotations ? { annotations } : {}),
  };
}

/** The template signature a save or share code records, for the drift check on import. A built-in
 *  template returns the signature it carries, so a correction to its ground leaves the codes made
 *  before it signed as they were. */
export function templateHash(t: MapTemplate): number {
  if (!isCustomTemplate(t) && t.signature !== undefined) return t.signature;
  return hashJSON32({ id: t.id, w: t.width, h: t.height, zones: t.zones, landmarks: t.landmarks });
}
