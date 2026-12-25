/*
 * A copied arrangement as clipboard text, and back. The text is JSON that names itself, so a paste
 * can tell a copy from the editor apart from any other text; what comes back is untrusted and is
 * checked field by field before an arrangement is built from it (EDIT-62).
 *
 * Wire shape (append-only; `v` is the oldest version that reads the text, so a copy of objects stays
 * version 1 and an older release still pastes it):
 *   { "petitmaker": "objects", "v": 1 | 2,
 *     "members": [{ "id": <catalog id>, "x", "y", "r": 0|90|180|270, "z": <rise>, "span"?, "corners"? }],
 *     "at"?: { "x", "y" },
 *     "group"?: { "blueprint": <id>, "name", "origin": <name> | null, "base", "w", "h", "cells" },
 *     "footprints"?: { <catalog id>: [w, h] } }
 * `at` is where the outline's top-left stood on the map it was copied from; `footprints` are the
 * members' footprints as a map file records them (`save/admission/footprints.ts`). `group`, from version 2,
 * marks a placed blueprint copied whole: its frame is `w` by `h`, `cells` are its terrain cells as a
 * blueprint file writes a body's, `base` the layer its rises stood on, and members stand relative to
 * the frame's top-left with rises over that layer.
 */
import type { CornerTrim, Corners, MacroCoord, Rotation } from '../../core/model/types';
import { clampText } from '../../core/base/text';
import { ID_MAX_LENGTH, isRecord, isValidId } from '../../core/base/guards';
import { currentCatalogId } from '../../config/catalog/retired-ids';
import { getCatalogItem } from '../../state/catalog/catalog';
import type { Arrangement, CopiedGroup, CopiedMember } from '../../state/selection/clipboard';
import { arrangementOf } from '../../tools/objects';
import { admitBlueprintBody } from '../blueprint/codec';
import { isValidCorners, isValidRotation } from '../save/admission/admission';
import { recordFootprints, standAtWrittenFootprint, writtenFootprints, type WrittenFootprints } from '../save/admission/footprints';
import { SPAN_MAX_LENGTH } from '../save/admission/limits';
import { isValidElevation } from '../../core/model/terrain-text';
import { BLUEPRINT_NAME_MAX } from '../blueprint/facts';
import { PLANET_MAX_CELLS } from '../../core/model/planet/planet';

const MARK = 'objects';
/** The newest version this release reads; version 2 adds `group`. */
const VERSION = 2;
/** The most members a pasted copy may hold: one for every cell of the largest planet, more than any
 *  map people build stands, so a copy of a whole map always fits and a hostile one is bounded. */
const MAX_MEMBERS = PLANET_MAX_CELLS * PLANET_MAX_CELLS;
/** The widest offset a member may sit at, in placement cells. */
const MAX_OFFSET = 1024;

interface WireMember { id: string; x: number; y: number; r: Rotation; z: number; span?: number; corners?: CornerTrim[] }

/** The clipboard text for `a`. */
export function encodeArrangement(a: Arrangement): string {
  const members = a.members.map((m): WireMember => ({
    id: m.catalogId, x: m.x, y: m.y, r: m.rotation, z: m.rise,
    ...(m.spanLength ? { span: m.spanLength } : null),
    ...(m.corners ? { corners: [...m.corners] } : null),
  }));
  const g = a.group;
  const group = g ? { blueprint: g.seed.blueprint, name: g.seed.name, origin: g.seed.origin, base: g.base, w: a.w, h: a.h, cells: g.cells } : null;
  const footprints = recordFootprints(members.map((m) => m.id));
  return JSON.stringify({
    petitmaker: MARK, v: group ? 2 : 1, members, ...(a.origin ? { at: { x: a.origin.x, y: a.origin.y } } : null), ...(group ? { group } : null),
    ...(footprints ? { footprints } : null),
  });
}

/** What reading clipboard text came to. `not-a-copy`: the text is not from the editor and a paste
 *  ignores it. `future`: a newer release wrote it. `too-large`: it holds more members than a copy may.
 *  `ok`: the arrangement, with the members naming an item this release does not know left out and counted. */
type DecodedCopy =
  | { kind: 'not-a-copy' }
  | { kind: 'future' }
  | { kind: 'too-large' }
  | { kind: 'malformed' }
  | { kind: 'ok'; arrangement: Arrangement | null; unknown: number };

/** A coordinate on the half-cell grid within reach. */
const isOffset = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= MAX_OFFSET && Number.isInteger(v * 2);

/** The wire's `at` as a map cell, or null when it is malformed. */
function readOrigin(v: unknown): MacroCoord | null {
  if (!isRecord(v) || !Number.isInteger(v.x) || !Number.isInteger(v.y)) return null;
  const x = v.x as number, y = v.y as number;
  return x >= 0 && y >= 0 && x <= MAX_OFFSET && y <= MAX_OFFSET ? { x, y } : null;
}

/** One wire member as a copied member, or null when any field is malformed; a member `written`
 *  names another footprint for stands where it stood at that one. */
function readMember(v: unknown, written: WrittenFootprints): CopiedMember | null {
  if (!isRecord(v) || typeof v.id !== 'string' || v.id.length === 0 || v.id.length > ID_MAX_LENGTH) return null;
  if (!isOffset(v.x) || !isOffset(v.y) || !isValidElevation(v.z) || !isValidRotation(v.r)) return null;
  if (v.span !== undefined && !(Number.isInteger(v.span) && (v.span as number) > 0 && (v.span as number) <= SPAN_MAX_LENGTH)) return null;
  if (v.corners !== undefined && !isValidCorners(v.corners)) return null;
  const member: CopiedMember = {
    catalogId: currentCatalogId(v.id), x: v.x, y: v.y, rotation: v.r, rise: v.z,
    ...(v.span !== undefined ? { spanLength: v.span as number } : null),
    ...(v.corners !== undefined ? { corners: [...v.corners] as Corners } : null),
  };
  const at = standAtWrittenFootprint({ ...member, writtenId: v.id, position: { x: member.x, y: member.y } }, written, (p) => isOffset(p.x) && isOffset(p.y));
  return { ...member, x: at.x, y: at.y };
}

/** The wire's `group` as a copied group and its frame, or null when any part is malformed: its
 *  frame and cells by a blueprint file's rules, its names as a map file admits a group's. */
function readGroup(v: unknown): { group: CopiedGroup; w: number; h: number } | null {
  if (!isRecord(v) || !isValidId(v.blueprint) || !isValidElevation(v.base)) return null;
  const name = clampText(v.name, BLUEPRINT_NAME_MAX);
  if (name === null || (v.origin !== null && typeof v.origin !== 'string')) return null;
  const body = admitBlueprintBody({ w: v.w, h: v.h, cells: v.cells, objects: [] });
  if (!body) return null;
  const seed = { blueprint: v.blueprint, name, origin: v.origin === null ? null : clampText(v.origin, BLUEPRINT_NAME_MAX) };
  return { group: { cells: body.cells, base: v.base, seed }, w: body.w, h: body.h };
}

/** Reads clipboard `text`. A copy whose envelope, any member or its group is malformed is refused
 *  whole, since a partial arrangement is not what was copied. */
export function decodeArrangement(text: string): DecodedCopy {
  if (!text.trimStart().startsWith('{')) return { kind: 'not-a-copy' };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { kind: 'not-a-copy' }; }
  if (!isRecord(raw) || raw.petitmaker !== MARK) return { kind: 'not-a-copy' };
  if (typeof raw.v === 'number' && Number.isInteger(raw.v) && raw.v > VERSION) return { kind: 'future' };
  if ((raw.v !== 1 && raw.v !== 2) || !Array.isArray(raw.members)) return { kind: 'malformed' };
  if (raw.members.length > MAX_MEMBERS) return { kind: 'too-large' };
  const members: CopiedMember[] = [];
  const written = writtenFootprints(raw.footprints);
  for (const entry of raw.members) {
    const member = readMember(entry, written);
    if (!member) return { kind: 'malformed' };
    members.push(member);
  }
  const origin = raw.at === undefined ? undefined : readOrigin(raw.at);
  if (origin === null) return { kind: 'malformed' };
  const group = raw.v >= 2 && raw.group !== undefined ? readGroup(raw.group) : undefined;
  if (group === null) return { kind: 'malformed' };
  const known = members.filter((m) => getCatalogItem(m.catalogId));
  const unknown = members.length - known.length;
  // A placed blueprint keeps its members where its frame holds them.
  if (group) return { kind: 'ok', arrangement: { members: known, w: group.w, h: group.h, ...(origin ? { origin } : null), group: group.group }, unknown };
  // The outline is the members' own, never the text's: a forged size could only mislead the grab.
  return { kind: 'ok', arrangement: arrangementOf(known, origin), unknown };
}
