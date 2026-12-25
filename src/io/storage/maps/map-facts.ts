// What a list of stored maps shows of a map without opening it: the facts read from the map as it
// is saved, and the entry the library keeps beside the save text.
import { isRecord } from '../../../core/base/guards';
import { clampNotes, NOTE_LIMITS } from '../../../core/model/notes';
import { isLaidLandmark } from '../../../core/model/planet/landmarks';
import { isCustomTemplate } from '../../../core/model/planet/planet';
import { baseTerrain } from '../../../core/model/planet/template';
import { NO_TERRAIN_TOKEN, terrainToken } from '../../../core/model/terrain-text';
import type { GridState, MapTemplate } from '../../../core/model/types';
import { attributedNotes, protectedImageNotes } from '../../../state/map/notes-attribution';
import { PLANET_NAME_MAX, clampName } from '../../save/planet-codec';

/** A map's facts as a save of it would say them. */
export interface MapFacts {
  /** The map's title as its save writes it, '' when it has none. Text from an opened file has not
   *  passed the text check. */
  title: string;
  templateId: string;
  /** A custom planet's own name as its template holds it, which has not passed the text check; null
   *  for a built-in planet, named by `templateId`. */
  planetName: string | null;
  /** The objects on the map besides the landmarks its planet lays. */
  objects: number;
  /** The cells holding something other than the base its planet lays there. */
  terrainCells: number;
  /** The title is an imported picture's own, which nothing renames until the map has changed enough. */
  titleHeld?: true;
}

/** A stored map as the library lists it. */
export interface MapEntry extends MapFacts {
  id: string;
  /** When the record was made and when its save text last changed, in epoch ms. */
  createdAt: number;
  changedAt: number;
  /** The map's small picture as a data URL, once one was drawn, and the `changedAt` of the save it
   *  shows: a picture of an earlier save is owed again. */
  thumb?: string;
  thumbAt?: number;
  /** For a record taken in from outside the library (the slot of earlier releases), the digest of
   *  what was found there, so the same find is never taken in twice. */
  source?: string;
  /** Where the record stands (`platform/storage/maps-db.ts:MapStamp`): the count of the tabs that took
   *  the map to edit it and the count of its saves, which every write is judged against. Absent on
   *  an entry written before stamps were kept, which reads as zero. */
  bind?: number;
  seq?: number;
  /** The binding that stored the save the record holds (`platform/storage/maps-db.ts:savedBy`); absent
   *  on an entry written before it was kept, which reads as the binding that holds the record. */
  by?: number;
  /** The record's entry or save text is one this build cannot read; set by the library, never stored. */
  unreadable?: true;
}

/** The base each planet lays, as cell tokens in row order: a cache keyed by the template. */
const BASE_TOKENS = new WeakMap<MapTemplate, readonly string[]>();

function baseTokens(template: MapTemplate): readonly string[] {
  let tokens = BASE_TOKENS.get(template);
  if (!tokens) {
    tokens = baseTerrain(template).map((cell) => (cell ? terrainToken(cell) : NO_TERRAIN_TOKEN));
    BASE_TOKENS.set(template, tokens);
  }
  return tokens;
}

/** The facts of `state`, read as a save of it is written. */
export function mapFacts(state: GridState): MapFacts {
  const { template } = state;
  let objects = 0;
  for (const o of state.objects.values()) if (!isLaidLandmark(o)) objects++;
  const base = baseTokens(template);
  let terrainCells = 0;
  state.cells.forEach((row, y) => row?.forEach((cell, x) => {
    if (cell && (cell.terrain ? terrainToken(cell.terrain) : NO_TERRAIN_TOKEN) !== base[y * template.width + x]) terrainCells++;
  }));
  return {
    title: clampNotes(attributedNotes(state))?.title ?? '',
    templateId: template.id,
    planetName: isCustomTemplate(template) ? clampName(template.name.en) : null,
    objects,
    terrainCells,
    ...(protectedImageNotes(state)?.title ? { titleHeld: true as const } : {}),
  };
}

const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const time = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** The longest planet id an entry may hold: a built-in's id or a custom planet's prefixed digest. */
const TEMPLATE_ID_MAX = 200;
/** The longest `source` an entry may hold: a SHA-256 digest in hex. */
const SOURCE_MAX = 64;
/** The longest small picture an entry may hold, in characters of its data URL. */
export const THUMB_MAX = 400_000;

/** A stored value as the entry of record `id`, or null when it is not one this build reads. */
export function admitMapEntry(id: string, value: unknown): MapEntry | null {
  if (!isRecord(value)) return null;
  const { title, templateId, planetName, objects, terrainCells, createdAt, changedAt, thumb, thumbAt } = value;
  const source = entrySource(value);
  if (typeof title !== 'string' || [...title].length > NOTE_LIMITS.title) return null;
  if (typeof templateId !== 'string' || templateId === '' || templateId.length > TEMPLATE_ID_MAX) return null;
  if (planetName !== null && (typeof planetName !== 'string' || planetName.length > PLANET_NAME_MAX)) return null;
  if (!count(objects) || !count(terrainCells) || !time(createdAt) || !time(changedAt)) return null;
  if (thumb !== undefined && (typeof thumb !== 'string' || !thumb.startsWith('data:image/') || thumb.length > THUMB_MAX)) return null;
  if (thumbAt !== undefined && !time(thumbAt)) return null;
  if (value.source !== undefined && source === undefined) return null;
  if (value.titleHeld !== undefined && value.titleHeld !== true) return null;
  if ([value.bind, value.seq, value.by].some((n) => n !== undefined && !count(n))) return null;
  return {
    id, title, templateId, planetName, objects, terrainCells, createdAt, changedAt,
    ...(count(value.bind) ? { bind: value.bind } : {}), ...(count(value.seq) ? { seq: value.seq } : {}), ...(count(value.by) ? { by: value.by } : {}),
    ...(value.titleHeld === true ? { titleHeld: true as const } : {}),
    ...(thumb !== undefined ? { thumb } : {}), ...(thumb !== undefined && thumbAt !== undefined ? { thumbAt } : {}),
    ...(source !== undefined ? { source } : {}),
  };
}

/** The `source` a stored entry carries, read from one this build admits and one it does not alike. */
export function entrySource(value: unknown): string | undefined {
  const source = isRecord(value) ? value.source : undefined;
  return typeof source === 'string' && source !== '' && source.length <= SOURCE_MAX ? source : undefined;
}

/** `entry` as it is stored: every field but the id it is stored under and the library's own mark. */
export function storedMapEntry(entry: MapEntry): Omit<MapEntry, 'id' | 'unreadable'> {
  const { id: _id, unreadable: _mark, ...stored } = entry;
  return stored;
}
