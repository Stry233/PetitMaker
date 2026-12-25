import { attributedNotes } from '../../state/map/notes-attribution';
import { readImageAttribution } from './sections/image-attribution';
import { ImportError } from './admission/import-error';
import { rleDecode } from './admission/rle';
import { rleEncode } from '../../core/base/rle';
import { serializeTemplate } from './planet-codec';
import type { ParsedSave } from './parse';
import { isCustomTemplate } from '../../core/model/planet/planet';
import { clampNotes } from '../../core/model/notes';
import { admitDesignNotes } from './admission/design-notes';
import { type GridState, type PlacedObject, type Rotation } from '../../core/model/types';
import { CellZone } from '../../core/game/zones';
import { createGrid } from '../../core/model/grid-model';
import { templateLandmarkObjects } from '../../core/model/planet/landmarks';
import { generateObjectId } from '../../core/model/object-id';
import { admitSaveObject, namesUnknownItem, standingKey } from './admission/admission';
import { recordFootprints, writtenFootprints } from './admission/footprints';
import { isValidId } from '../../core/base/guards';
import { MAX_OBJECTS_PER_CELL } from './admission/limits';
import { CURRENT_VERSION, type SaveFile, type SaveObject, type PersistedCamera } from './format';
import { serializeProvenance, deserializeProvenance, markLegacyUnknown } from './sections/provenance-codec';
import { cellToToken, tokenToCell } from './records/terrain-token';
import { decodeCorners, NO_TERRAIN_TOKEN } from '../../core/model/terrain-text';
import { objectRecord } from './records/object-record';
import { decodeAnnotations } from './sections/annotations-codec';
import { decodeGroups, encodeGroups } from './sections/groups-codec';
import { APP_VERSION } from '../../platform/build/build-info';

/* Save files are migrated to the schema in ./format/types before decoding. */

/** The map itself as a save writes it: its cells as terrain text and its objects as records, the
 *  landmarks left out (the template recreates them on load). The canonical map reads the same two. */
export function saveCellsAndObjects(state: Pick<GridState, 'template' | 'cells' | 'objects'>): Pick<SaveFile, 'cells' | 'objects'> {
  const { template, cells, objects } = state;
  const tokens: string[] = [];
  for (let y = 0; y < template.height; y++) {
    const row = cells[y];
    if (!row) continue;
    for (let x = 0; x < template.width; x++) {
      const cell = row[x];
      tokens.push(cell ? cellToToken(cell) : NO_TERRAIN_TOKEN);
    }
  }

  const objectList: SaveObject[] = [];
  for (const obj of objects.values()) {
    if (obj.locked) continue; // immutable structures (the landmarks) are recreated from the template on load
    const saved: SaveObject = { id: obj.id, ...objectRecord({ ...obj, x: obj.position.x, y: obj.position.y }, 'elevation', obj.elevation) };
    if (obj.patchOnly) saved.patchOnly = true;
    objectList.push(saved);
  }
  return { cells: rleEncode(tokens), objects: objectList };
}

/** Serializes map state with optional camera session data supplied by the caller. */
export function buildSaveFile(state: GridState, camera?: PersistedCamera): SaveFile {
  const { template, objects } = state;
  const notes = clampNotes(attributedNotes(state));
  const { cells, objects: objectList } = saveCellsAndObjects(state);
  const groups = encodeGroups(state);
  const footprints = recordFootprints(objectList.map((o) => o.catalogId));
  const saveFile: SaveFile = {
    version: CURRENT_VERSION,
    templateId: template.id,
    cells,
    objects: objectList,
    ...(footprints ? { footprints } : {}),
    metadata: { savedAt: new Date().toISOString() },
    ...(isCustomTemplate(template) ? { template: serializeTemplate(template) } : {}),
    // Taint kept for an object a load took off the map (for its return) is not the map's to save.
    ...(state.provenance ? { provenance: serializeProvenance(state.provenance, (id) => objects.has(id)) } : {}),
    ...(notes ? { notes } : {}),
    ...(state.imageAttribution ? { imageAttribution: state.imageAttribution } : {}),
    ...(state.designNotes ? { designNotes: { jobs: state.designNotes.jobs } } : {}),
    // An empty annotation layer has no persisted visibility or lock state.
    ...(state.annotations && (state.annotations.items.length > 0 || state.annotations.customTags?.length) ? { annotations: state.annotations } : {}),
    ...(groups ? { groups } : {}),
    ...(camera && (camera.view2d || camera.view3d) ? { camera } : {}),
  };

  return saveFile;
}

export function serialize(state: GridState, camera?: PersistedCamera): string {
  return JSON.stringify(buildSaveFile(state, camera));
}

/** What a decode left out: records of items this build does not know (`admission.ts:namesUnknownItem`)
 *  and records standing exactly as an earlier one (`standingKey`). */
export interface DecodeTally { unknownItems: number; repeated: number }

/** Decodes a parsed save into the map as saved; a load path installs it only through
 *  `open-save.ts:loadParsedSave`, which clears under its landmarks. The ids of objects
 *  written at another footprint than their item's today are added to `resized`, and what was left
 *  out is counted in `tally`. A record standing exactly as one before it (`standingKey`) is read once. */
export function decodeSave(parsed: ParsedSave, resized?: Set<string>, tally?: DecodeTally): GridState {
  const { file: save, template } = parsed;
  const area = template.width * template.height;
  const tokens = rleDecode(save.cells, area);
  if (tokens.length !== area) {
    throw new ImportError('malformed', 'Invalid cell data: the save does not cover the map template.');
  }
  const cells = createGrid(template);

  let idx = 0;
  for (let y = 0; y < template.height; y++) {
    const row = cells[y];
    if (!row) continue;
    for (let x = 0; x < template.width; x++) {
      const token = tokens[idx++];
      if (token) row[x] = tokenToCell(token, row[x]?.zone ?? CellZone.Grass);
    }
  }

  if (save.objects.length > area * MAX_OBJECTS_PER_CELL) {
    throw new ImportError('malformed', 'Invalid object data: more objects than the map can hold.');
  }

  const objects = new Map<string, PlacedObject>();
  // Provenance keys follow object IDs that are replaced during validation.
  const reIdedObjects = new Map<string, string>();
  const written = writtenFootprints(save.footprints);
  const standing = new Set<string>();
  for (const obj of save.objects) {
    // A landmark is recreated from the template below; catalog ids can enter model context, so
    // only registered ones load.
    const admitted = admitSaveObject(obj, template, written);
    if (!admitted) {
      if (tally && namesUnknownItem(obj)) tally.unknownItems++;
      continue;
    }
    const { catalogId, position } = admitted;
    const { rotation, elevation, spanLength, corners, patchOnly } = obj;
    const key = standingKey({ catalogId, ...position, rotation, elevation, spanLength, corners, patchOnly });
    if (standing.has(key)) {
      if (tally) tally.repeated++;
      continue;
    }
    standing.add(key);
    // Object IDs can enter model context; replace values outside the app's emitted alphabet.
    const id = isValidId(obj.id) ? obj.id : generateObjectId();
    if (id !== obj.id && typeof obj.id === 'string') reIdedObjects.set(obj.id, id);
    const placed: PlacedObject = {
      id,
      catalogId,
      position,
      rotation: obj.rotation as Rotation,
      elevation: obj.elevation ?? 0,
    };
    if (obj.spanLength !== undefined) placed.spanLength = obj.spanLength;
    if (obj.corners) {
      placed.corners = decodeCorners(obj.corners);
    }
    if (obj.patchOnly) placed.patchOnly = true;
    objects.set(id, placed);
    if (admitted.resized) resized?.add(id);
  }

  for (const o of templateLandmarkObjects(template)) objects.set(o.id, o);

  const result: GridState = {
    template,
    cells,
    objects,
    objectsVersion: 0,
    cellsVersion: 0,
    lockedLayers: new Set(),
  };
  if (save.provenance) {
    result.provenance = deserializeProvenance(save.provenance, template.width, template.height);
    // Keep provenance aligned with replaced and discarded object IDs.
    const taint = result.provenance.objectTaint;
    for (const [oldId, newId] of reIdedObjects) {
      const t = taint.get(oldId);
      if (t) { taint.delete(oldId); taint.set(newId, t); }
    }
    for (const id of [...taint.keys()]) {
      if (!objects.has(id)) taint.delete(id);
    }
  } else {
    markLegacyUnknown(result, APP_VERSION); // legacy / pre-provenance map → existing content is Unknown
  }
  // Notes are untrusted; the clamp also drops the author field older saves carried.
  const notes = clampNotes(save.notes);
  if (notes) result.notes = notes;
  if (save.imageAttribution !== undefined) {
    result.imageAttribution = readImageAttribution(save.imageAttribution, result, area * (1 + MAX_OBJECTS_PER_CELL));
    if (!result.imageAttribution) throw new ImportError('malformed', 'Invalid image attribution record.');
    result.notes = attributedNotes(result);
  }
  // Text from outside: bounded here, and checked before a surface shows it or a model reads it.
  const designNotes = admitDesignNotes(save.designNotes);
  if (designNotes) result.designNotes = designNotes;
  const annotations = decodeAnnotations(save.annotations);
  if (annotations) result.annotations = annotations;
  const groups = decodeGroups(save.groups, result);
  if (groups) result.groups = groups;
  return result;
}

