/*
 * Copy and paste as map edits: an arrangement taken off the map, planned where it would stand and
 * placed whole, and the nearest open ground it fits on. Validates through the registry and never
 * toasts; `editor/editing/clipboard.ts` reports.
 *
 * A copy keeps its members' heights relative to one another (EDIT-58): each member stands on the
 * ground under it, and the copy fits only where that ground keeps the differences the originals
 * had, so an arrangement from one layer never splits across a cliff.
 *
 * A member that would stand exactly as an object already standing there is merged into it (EDIT-57):
 * it is not placed again and the paste answers with the standing object. A plan looking for open
 * ground merges nothing, since ground a same object covers is not open, so merging never makes a
 * place a search chooses fit.
 */
import { TOOL_REFUSALS, type ToolRefusalId } from '../../rules/messages';
import type { Stroke } from '../../core/commands/command-executor';
import type { CommandSink } from '../../core/model/command-sink';
import type { RuleDispatcher } from '../../core/model/rule-dispatcher';
import { type Command, type GridState, type MacroCoord, type PlacedObject, type Refusal, type ValidationError } from '../../core/model/types';
import { generateObjectId } from '../../core/model/object-id';
import { getFootprint } from '../../core/grid/footprint';
import { sameCorners } from '../../core/model/corners';
import { cellKey } from '../../core/grid/rect';
import { evidenceOn } from '../../core/grid/grids';
import { PLACEMENT_GRID } from '../../core/game/profile';
import { isCoatingItem } from '../../core/model/traits';
import { getCatalogItem } from '../../state/catalog';
import { getObjectIndex, entriesNear } from '../../state/object-index';
import { isSelfSized, laidElevation, objectElevation, objectRect, snapsOwnPlacement, surfaceElevationAt } from '../../state/object-geometry';
import { groupBounds, groupMembers } from '../../state/selection';
import { ridersAmong, withRiders } from '../../state/table-top';
import type { Arrangement, CopiedMember } from '../../state/clipboard';
import { coatingStripFor, strippableRefusal } from '../placement/coatings';
import { viewWith } from '../placement/probe';
import { placeObjectCommand, removeObjectCommand } from '../../core/model/command-build';

/** How far, in placement cells, a paste that does not fit where it was asked looks for open ground. */
const PASTE_REACH = 10;

/** What a copy took: the arrangement (null when nothing could be copied), where its outline's
 *  top-left stood on the map, and how many selected objects it left out. */
export interface CopyResult {
  arrangement: Arrangement | null;
  origin: MacroCoord;
  leftOut: number;
}

/**
 * The objects `ids` as an arrangement, with everything standing on a table among them. An object whose
 * shape belongs to its map (a self-sized landmark) or whose item is unknown is left out. Heights are
 * read live (`objectElevation`), so a stale stored elevation never skews the copy.
 */
export function copyArrangement(state: GridState, ids: readonly string[]): CopyResult {
  const all = withRiders(state, groupMembers(state, ids));
  const kept = all.filter((obj) => !isSelfSized(obj) && getCatalogItem(obj.catalogId));
  if (kept.length === 0) return { arrangement: null, origin: { x: 0, y: 0 }, leftOut: all.length };
  const { minX, minY, maxX, maxY } = groupBounds(kept);
  const origin = { x: Math.floor(minX), y: Math.floor(minY) };
  const heights = kept.map((obj) => objectElevation(state, obj));
  const floor = Math.min(...heights);
  const members = kept.map((obj, i): CopiedMember => ({
    catalogId: obj.catalogId,
    x: obj.position.x - origin.x,
    y: obj.position.y - origin.y,
    rotation: obj.rotation,
    rise: heights[i]! - floor,
    ...(obj.spanLength ? { spanLength: obj.spanLength } : null),
    ...(obj.corners ? { corners: [...obj.corners] as CopiedMember['corners'] } : null),
  }));
  return {
    arrangement: { members, w: Math.ceil(maxX) - origin.x, h: Math.ceil(maxY) - origin.y, origin },
    origin,
    leftOut: all.length - kept.length,
  };
}

/** `members` moved so their outline starts at the origin, with the whole cells it covers; null
 *  for no members. `origin`, where the members' own origin stood on the map, moves with them. */
export function arrangementOf(members: readonly CopiedMember[], origin?: MacroCoord): Arrangement | null {
  if (members.length === 0) return null;
  const { minX, minY, maxX, maxY } = groupBounds(members.map((m, i) => memberAt(m, { x: 0, y: 0 }, `m${i}`)));
  const ox = Math.floor(minX), oy = Math.floor(minY);
  return {
    members: members.map((m) => ({ ...m, x: m.x - ox, y: m.y - oy })),
    w: Math.ceil(maxX) - ox, h: Math.ceil(maxY) - oy,
    ...(origin ? { origin: { x: origin.x + ox, y: origin.y + oy } } : null),
  };
}

/** A member as an object standing with its anchor at `at` plus its offset; `elevation` is filled by
 *  the plan. */
function memberAt(m: CopiedMember, at: MacroCoord, id: string): PlacedObject {
  return {
    id, catalogId: m.catalogId, position: { x: at.x + m.x, y: at.y + m.y }, rotation: m.rotation, elevation: 0,
    ...(m.spanLength ? { spanLength: m.spanLength } : null),
    ...(m.corners ? { corners: [...m.corners] as PlacedObject['corners'] } : null),
  };
}

/** A copy planned at one place: the objects it would place, the standing objects it merges into,
 *  whether the rules take all of them, and what refused it. */
interface PastePlan {
  /** The outline's top-left on the map. */
  at: MacroCoord;
  /** The members that would be placed, standing where the plan puts them. */
  objects: PlacedObject[];
  /** The objects already standing exactly as a member would, which the copy merges into. */
  merged: PlacedObject[];
  valid: boolean;
  /** The first refused command and its errors, for the caller to report. */
  refusal: Refusal | null;
  /** Members left out because the map holds as many of their item as it may (EDIT-59). */
  capped: number;
  /** The layer the copy's lowest member stands on, or null where the ground disagrees. */
  level: number | null;
}

/** The refusal of members whose ground breaks the copy's height differences (`TOOL_REFUSALS`). */
function groundRefusal(objects: readonly PlacedObject[]): ValidationError {
  const cells = objects.flatMap((obj) => {
    const r = objectRect(obj);
    return getFootprint(r.x, r.y, r.w, r.h);
  });
  const ruleId: ToolRefusalId = 'V-PASTE-GROUND';
  return { ruleId, message: TOOL_REFUSALS[ruleId], ...evidenceOn(PLACEMENT_GRID, cells) };
}

/** Whether any object covers part of `obj`'s footprint. */
function coversObject(state: GridState, obj: PlacedObject): boolean {
  const r = objectRect(obj);
  return entriesNear(getObjectIndex(state), r).some(({ rect: o }) =>
    o.x < r.x + r.w && r.x < o.x + o.w && o.y < r.y + r.h && r.y < o.y + o.h);
}

/** The object on `state` that `obj`, laid at its planned height, would stand exactly as: the same
 *  item at the same place, facing, span and corners, at the same height. A spanning item's height is
 *  its span's over the same ground, so its place and span settle it. Null when none does. */
function sameStanding(state: GridState, obj: PlacedObject): PlacedObject | null {
  const spans = snapsOwnPlacement(getCatalogItem(obj.catalogId));
  for (const { obj: o } of entriesNear(getObjectIndex(state), objectRect(obj))) {
    if (o.catalogId !== obj.catalogId || o.position.x !== obj.position.x || o.position.y !== obj.position.y) continue;
    if (o.rotation !== obj.rotation || (o.spanLength ?? 0) !== (obj.spanLength ?? 0)) continue;
    if ((o.corners || obj.corners) && !(o.corners && obj.corners && sameCorners(o.corners, obj.corners))) continue;
    if (!spans && objectElevation(state, o) !== obj.elevation) continue;
    return o;
  }
  return null;
}

/** `ids` names the objects a commit lays; a preview passes none and gets throwaway ids. */
interface PlanOptions {
  ids?: () => string;
  /** Refuse a place where any member covers an object, a road included: the open ground a paste
   *  that did not fit looks for (EDIT-57). Such a plan merges nothing. */
  openGround?: boolean;
}

/**
 * Plan `a` with its outline's top-left at `at`, validating without executing. Members that would
 * stand exactly as an object already there are merged into it, then members past their item's
 * limit are left out; every other member must be accepted by the rules where it stands (a coating
 * it would strip, as a placement does, counts as accepted), a bridge or ramp must resolve to
 * exactly the span it was copied with, and every member's ground, the merged ones' included, must
 * sit at the copy's height differences.
 */
export function planPaste(
  rules: RuleDispatcher, state: GridState, a: Arrangement, at: MacroCoord, opts: PlanOptions = {},
): PastePlan {
  const room = new Map<string, number>();
  const counts = getObjectIndex(state).countByCatalog;
  let capped = 0;
  let n = 0;
  const nextId = opts.ids ?? (() => `paste-ghost-${n++}`);
  const placing: { member: CopiedMember; obj: PlacedObject }[] = [];
  const merged: { member: CopiedMember; obj: PlacedObject }[] = [];
  for (const member of a.members) {
    const item = getCatalogItem(member.catalogId);
    if (!item) continue;
    const ghost = memberAt(member, at, '');
    const laid = { ...ghost, elevation: laidElevation(state, ghost) };
    const same = opts.openGround ? null : sameStanding(state, laid);
    if (same) { merged.push({ member, obj: same }); continue; }
    if (item.maxCount !== undefined) {
      const left = room.get(item.id) ?? Math.max(0, item.maxCount - (counts.get(item.id) ?? 0));
      if (left === 0) { capped++; continue; }
      room.set(item.id, left - 1);
    }
    placing.push({ member, obj: { ...laid, id: nextId() } });
  }
  const plan = (objects: PlacedObject[], refusal: Refusal | null, level: number | null): PastePlan => ({
    at, objects, merged: merged.map(({ obj }) => obj), valid: objects.length + merged.length > 0 && refusal === null, refusal, capped, level,
  });
  if (placing.length === 0 && merged.length === 0) return plan([], null, null);

  // A member standing on a copied table is judged with the copy's other members already laid.
  const riders = ridersAmong(placing.map(({ obj }) => obj));
  const tops = riders.size > 0 ? viewWith(state, placing.filter(({ obj }) => !riders.has(obj.id)).map(({ obj }) => obj)) : state;
  let refusal: Refusal | null = null;
  const objects = placing.map(({ member, obj }) => {
    const item = getCatalogItem(obj.catalogId)!;
    const requested = placeObjectCommand(obj);
    const landed = snapsOwnPlacement(item) ? rules.resolve(requested, state) : requested;
    const stands = landed.object;
    if (refusal) return stands;
    if (opts.openGround && coversObject(state, stands)) {
      refusal = { cmd: landed, errors: [groundRefusal([stands])] };
      return stands;
    }
    const errors = rules.validatePreCommand(landed, riders.has(obj.id) ? tops : state);
    if (errors.length > 0 && !(isCoatingItem(item) && strippableRefusal(state, stands, errors))) {
      refusal = { cmd: landed, errors };
    } else if (stands.position.x !== obj.position.x || stands.position.y !== obj.position.y
      || stands.rotation !== member.rotation || (stands.spanLength ?? 0) !== (member.spanLength ?? 0)) {
      refusal = { cmd: landed, errors: [groundRefusal([obj])] };
    }
    return stands;
  });
  if (refusal) return plan(objects, refusal, null);

  // Every member, merged or placed, must agree on the layer the copy's lowest member stands on.
  const standing = [
    ...objects.map((obj, i) => ({ obj, level: obj.elevation - placing[i]!.member.rise })),
    ...merged.map(({ member, obj }) => ({ obj, level: objectElevation(state, obj) - member.rise })),
  ];
  const level = standing[0]!.level;
  const off = standing.filter((m) => m.level !== level).map(({ obj }) => obj);
  if (off.length > 0) {
    const cmd: Command = placeObjectCommand(off[0]!);
    return plan(objects, { cmd, errors: [groundRefusal(off)] }, null);
  }
  return plan(objects, null, level);
}

/** How far a paste aimed by `aim` that does not fit there looks for room: the whole of `state`'s
 *  map for `near`, which asks for the nearest open ground anywhere, else `PASTE_REACH`. */
export function pasteReach(state: GridState, aim: PasteAim): number {
  const { width, height } = state.template;
  return aim.kind === 'near' ? Math.ceil(Math.hypot(width, height)) : PASTE_REACH;
}

/** The largest integer whose square is at most `n` (n >= 0). */
function isqrt(n: number): number {
  let r = Math.floor(Math.sqrt(n));
  while (r * r > n) r--;
  while ((r + 1) * (r + 1) <= n) r++;
  return r;
}

/** The top-lefts within `reach` of `at`, the nearest first with ties in reading order and `at` itself
 *  left out, whose `w` by `h` outline stays on `state`'s map: where a paste that did not fit looks for
 *  room, in order. Walked one ring of whole-cell distance at a time over the map's own rows, so a
 *  search that ends early lists nothing past its ring. */
export function* roomAround(state: GridState, at: MacroCoord, w: number, h: number, reach: number): Generator<MacroCoord> {
  const { width, height } = state.template;
  // Offsets whose outline stays on the map.
  const xLo = -at.x, xHi = width - w - at.x, yLo = -at.y, yHi = height - h - at.y;
  if (xLo > xHi || yLo > yHi) return;
  const limit = Math.min(reach * reach, Math.max(xLo * xLo, xHi * xHi) + Math.max(yLo * yLo, yHi * yHi));
  // Ring k holds the offsets whose squared distance lies in ((k - 1)^2, k^2].
  for (let k = 1; (k - 1) * (k - 1) < limit; k++) {
    const inner = (k - 1) * (k - 1), outer = Math.min(k * k, limit);
    const ring: MacroCoord[] = [];
    for (let dy = Math.max(yLo, -k); dy <= Math.min(yHi, k); dy++) {
      const dy2 = dy * dy;
      if (dy2 > outer) continue;
      const near = inner - dy2 < 0 ? 0 : isqrt(inner - dy2) + 1, far = isqrt(outer - dy2);
      for (let a = near; a <= far; a++) {
        if (a !== 0 && -a >= xLo && -a <= xHi) ring.push({ x: -a, y: dy });
        if (a >= xLo && a <= xHi) ring.push({ x: a, y: dy });
      }
    }
    ring.sort((p, q) => (p.x * p.x + p.y * p.y) - (q.x * q.x + q.y * q.y) || p.y - q.y || p.x - q.x);
    for (const d of ring) yield { x: at.x + d.x, y: at.y + d.y };
  }
}

/** How much farther than the nearest room on another layer a paste goes on looking for room on its own. */
const OWN_LAYER_REACH = PASTE_REACH;

/**
 * The first of `places` (`roomAround` of `from`, nearest first) where `fit` finds room on `level`,
 * else the nearest where it finds room on another layer: room on another layer ends the search
 * once the places run `OWN_LAYER_REACH` cells farther from `from` than it. Null when nothing fits.
 */
export function nearestRoom<T extends { readonly level: number | null }>(
  places: Iterable<MacroCoord>, from: MacroCoord, level: number, fit: (place: MacroCoord) => T | null,
): T | null {
  let other: T | null = null, until = Infinity;
  for (const place of places) {
    const away = Math.hypot(place.x - from.x, place.y - from.y);
    if (away > until) break;
    const found = fit(place);
    if (!found) continue;
    if (found.level === level) return found;
    if (!other) { other = found; until = away + OWN_LAYER_REACH; }
  }
  return other;
}

/**
 * The nearest place within `reach` of `at` where `a` fits on ground no object covers (EDIT-57),
 * preferring one whose copy stands on `level` (the asked cell's height) as `nearestRoom` does.
 * Null when nothing fits.
 */
function findOpenPaste(
  rules: RuleDispatcher, state: GridState, a: Arrangement, at: MacroCoord, { level, reach }: { level: number; reach: number },
): PastePlan | null {
  return nearestRoom(roomAround(state, at, a.w, a.h, reach), at, level, (place) => {
    const plan = planPaste(rules, state, a, place, { openGround: true });
    return plan.valid ? plan : null;
  });
}

/** Called once per member right before its placement runs, so a view can play the landing. */
type PasteHook = (obj: PlacedObject) => void;

/** What a placed paste came to: the ids it placed and of the standing objects it merged into, or
 *  the refusal that left the map unchanged. */
export interface PasteResult {
  placed: string[];
  merged: string[];
  refusal: Refusal | null;
}

/** The doors a paste lands through: a tool's context, or the editor's executor wrapped as one. */
export interface PasteDoor extends CommandSink {
  readonly registry: RuleDispatcher;
  beginStroke(): Stroke;
  /** Runs `body` as one executor transaction, so everything it places and removes reaches the map's
   *  listeners as one change of objects rather than one per command; a door without it announces
   *  each command as it runs. */
  hold?<T>(body: () => T): T;
}

/**
 * Place `a` with its outline at `at` whole, as one undo step, when the plan there is valid: road and
 * other surface members first, so a plant copied standing on a road it may stand on finds the road
 * there, and what stands on a copied table last, so it finds the table there, each member stripping
 * the coatings it replaces as a placement does. Members merged into the same standing objects are
 * not placed, and a copy merged whole changes nothing and takes no undo step. A refusal or a
 * post-stroke violation takes everything back.
 */
export function pasteArrangement(door: PasteDoor, a: Arrangement, at: MacroCoord, onWillPlace?: PasteHook): PasteResult {
  const { state } = door;
  const plan = planPaste(door.registry, state, a, at, { ids: generateObjectId });
  if (!plan.valid) return { placed: [], merged: [], refusal: plan.refusal };
  const merged = plan.merged.map((obj) => obj.id);
  if (plan.objects.length === 0) return { placed: [], merged, refusal: null };
  const riders = ridersAmong(plan.objects);
  const rank = (obj: PlacedObject): number => (isCoatingItem(getCatalogItem(obj.catalogId)) ? 0 : riders.has(obj.id) ? 2 : 1);
  const order = [...plan.objects].sort((p, q) => rank(p) - rank(q));
  const stroke = door.beginStroke();
  try {
    for (const obj of order) {
      for (const coating of coatingStripFor(state, obj)) door.execute(removeObjectCommand(coating));
      onWillPlace?.(obj);
      const cmd = placeObjectCommand(obj);
      const res = door.execute(cmd);
      if (!res.success) { stroke.rollback(); return { placed: [], merged: [], refusal: { cmd, errors: res.errors } }; }
    }
  } catch (err) {
    stroke.rollback();
    throw err;
  }
  const violations = stroke.commit({ atomic: true });
  if (violations.length > 0) return { placed: [], merged: [], refusal: { cmd: placeObjectCommand(order[order.length - 1]!), errors: violations } };
  return { placed: order.map((obj) => obj.id), merged, refusal: null };
}

/** What placing a copy came to, for the caller to report. */
export interface PasteOutcome extends PasteResult {
  /** The copy did not fit where it was aimed and was placed on open ground nearby. */
  nearby: boolean;
  /** Nothing fit where it was aimed or within reach. */
  noRoom: boolean;
  /** Members left out at their item's limit. */
  capped: number;
}

/**
 * Where a paste is aimed (EDIT-54, EDIT-56): a cell the copy's outline takes as its top-left, the
 * painted region the copy keeps inside, or the top-left the copy looks for the nearest open ground
 * from anywhere on the map (`near`, the copy's own origin).
 */
export type PasteAim =
  | { kind: 'cell'; cell: MacroCoord }
  | { kind: 'region'; cells: readonly MacroCoord[] }
  | { kind: 'near'; origin: MacroCoord };

const clampTo = (v: number, hi: number): number => Math.min(Math.max(v, 0), Math.max(hi, 0));

/**
 * Where the paste key aims (EDIT-54), never at the pointer: the picked block as the copy's top-left
 * when one is picked, else inside the painted region when one is painted, else the open ground
 * nearest the copy's own origin, held on the map `template` frames, so a copy from another map lands
 * where it stood there; a copy with no origin starts from the map's middle.
 */
export function pasteKeyAim(
  a: Arrangement,
  { pickedCell, region, template }: { pickedCell: MacroCoord | null; region: readonly MacroCoord[]; template: { width: number; height: number } },
): PasteAim {
  if (pickedCell) return { kind: 'cell', cell: pickedCell };
  if (region.length > 0) return { kind: 'region', cells: region };
  const from = a.origin ?? { x: Math.floor((template.width - a.w) / 2), y: Math.floor((template.height - a.h) / 2) };
  return { kind: 'near', origin: { x: clampTo(from.x, template.width - a.w), y: clampTo(from.y, template.height - a.h) } };
}

/** `cells` in reading order: the order a paste into a region tries its cells as top-lefts. */
export const readingOrder = (cells: readonly MacroCoord[]): MacroCoord[] => [...cells].sort((p, q) => p.y - q.y || p.x - q.x);

/** Whether every member of `a` with its outline at `at` covers only cells of `inside`, keyed by
 *  `cellKey` on the placement grid, as a planting keeps to a painted region. */
function fitsInside(a: Arrangement, at: MacroCoord, inside: ReadonlySet<string>): boolean {
  return a.members.every((m, i) => {
    const r = objectRect(memberAt(m, at, `m${i}`));
    return getFootprint(r.x, r.y, r.w, r.h).every((c) => inside.has(cellKey(c.x, c.y)));
  });
}

/** The plan `aim` asks for before any search, and the top-left a search starts from: the cell
 *  itself, merging into the same objects there; the region's first top-left in reading order whose
 *  copy fits inside it, where one that fits only by merging is taken when none fits without, and
 *  one merging the whole copy only when nothing else fits; or open ground at the origin itself. */
function aimedPlan(rules: RuleDispatcher, state: GridState, a: Arrangement, aim: PasteAim): { plan: PastePlan; from: MacroCoord } {
  if (aim.kind === 'cell') return { plan: planPaste(rules, state, a, aim.cell), from: aim.cell };
  if (aim.kind === 'near') return { plan: planPaste(rules, state, a, aim.origin, { openGround: true }), from: aim.origin };
  const inside = new Set(aim.cells.map((c) => cellKey(c.x, c.y)));
  const order = readingOrder(aim.cells);
  const from = order[0]!;
  let merging: PastePlan | null = null, whole: PastePlan | null = null;
  for (const at of order) {
    if (!fitsInside(a, at, inside)) continue;
    const plan = planPaste(rules, state, a, at);
    if (!plan.valid) continue;
    if (plan.merged.length === 0) return { plan, from };
    if (plan.objects.length > 0) merging ??= plan;
    else whole ??= plan;
  }
  const found = merging ?? whole;
  if (found) return { plan: found, from };
  const first = planPaste(rules, state, a, from);
  return { plan: first.valid ? { ...first, valid: false } : first, from };
}

/**
 * Place one copy of `a` where `aim` asks (`aimedPlan`), merging into the same objects there, else
 * whole on the nearest open ground at the height under the aim's top-left first (`findOpenPaste`),
 * within a few cells of a cell or region and anywhere on the map for `near`, else nowhere.
 * `onWillPlace` plays each member's landing. A `near` copy, which asks for the nearest open ground,
 * is never said to be nearby.
 */
export function pasteAt(door: PasteDoor, a: Arrangement, aim: PasteAim, onWillPlace?: PasteHook): PasteOutcome {
  const { state, registry } = door;
  if (aim.kind === 'region' && aim.cells.length === 0) return { placed: [], merged: [], refusal: null, nearby: false, noRoom: true, capped: 0 };
  const { plan: here, from } = aimedPlan(registry, state, a, aim);
  if (here.objects.length === 0 && here.merged.length === 0) {
    return { placed: [], merged: [], refusal: null, nearby: false, noRoom: false, capped: here.capped };
  }
  const plan = here.valid ? here : findOpenPaste(registry, state, a, from, { level: surfaceElevationAt(state, from.x, from.y), reach: pasteReach(state, aim) });
  if (!plan) return { placed: [], merged: [], refusal: here.refusal, nearby: false, noRoom: true, capped: here.capped };
  const result = pasteArrangement(door, a, plan.at, onWillPlace);
  return { ...result, nearby: plan !== here && aim.kind !== 'near', noRoom: false, capped: plan.capped };
}
